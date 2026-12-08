import {
    ETAPAS_PADRAO, atorUsuario, decidirMovimento, etapaInicial, planejarEtapas, podeAgirNoNegocio, reposicionar, type EtapaGravada,
} from "./regras";
import type {
    AtualizarNegocioEntrada, CriarNegocioEntrada, EtapaDto, EtapaEntrada, FiltroNegocios, FunilDto, MoverNegocioEntrada, NegocioDto, StatusNegocio, Visao,
} from "./tipos";

/**
 * Regras do pipeline sobre um armazenamento abstrato (`PipelineStore`). Toda consulta leva o `sessaoId` (Session.id):
 * é ele que isola um número do outro, então id de funil/negócio/etapa de OUTRA sessão nunca é encontrado (vira 404).
 */

export type Resultado<T> = { ok: true; data: T } | { ok: false; status: 400 | 403 | 404 | 409; mensagem: string };
const ok = <T>(data: T): Resultado<T> => ({ ok: true, data });
const falha = (status: 400 | 403 | 404 | 409, mensagem: string): { ok: false; status: 400 | 403 | 404 | 409; mensagem: string } => ({ ok: false, status, mensagem });

export interface DadosNovoNegocio {
    sessionId: string;
    pipelineId: string;
    etapaId: string;
    conversaId: string | null;
    titulo: string;
    valorCentavos: number;
    responsavelId: string | null;
    previsaoFechamento: Date | null;
    notas: string | null;
    origem: string;
    ator: string;
}

export interface DadosMovimento {
    sessionId: string;
    negocioId: string;
    deEtapaId: string;
    paraEtapaId: string;
    /** Ids da coluna de destino, já na ordem final (inclui o negócio movido). */
    ordemDestino: string[];
    status: StatusNegocio;
    fechadoEm: Date | null;
    motivoPerda: string | null;
    ator: string;
}

export interface PipelineStore {
    listarFunis(sessaoId: string): Promise<FunilDto[]>;
    obterFunil(sessaoId: string, funilId: string): Promise<FunilDto | null>;
    criarFunil(sessaoId: string, nome: string, padrao: boolean, etapas: EtapaGravada[]): Promise<FunilDto>;
    /** Renomeia e aplica as etapas (criar/atualizar/remover) numa transação. */
    atualizarFunil(sessaoId: string, funilId: string, dados: { nome?: string; criar: EtapaGravada[]; atualizar: (EtapaGravada & { id: string })[]; remover: string[] }): Promise<void>;
    definirPadrao(sessaoId: string, funilId: string): Promise<void>;
    apagarFunil(sessaoId: string, funilId: string): Promise<void>;
    contarNegociosPorEtapa(sessaoId: string, funilId: string): Promise<Map<string, number>>;

    listarNegocios(sessaoId: string, filtro: FiltroNegocios): Promise<NegocioDto[]>;
    obterNegocio(sessaoId: string, negocioId: string): Promise<NegocioDto | null>;
    /** Ids da coluna, na ordem atual (posição e depois id). */
    idsDaEtapa(sessaoId: string, etapaId: string): Promise<string[]>;
    criarNegocio(dados: DadosNovoNegocio): Promise<NegocioDto>;
    editarNegocio(sessaoId: string, negocioId: string, dados: Partial<Pick<NegocioDto, "titulo" | "valorCentavos" | "responsavelId" | "previsaoFechamento" | "notas">>): Promise<NegocioDto>;
    /** Grava posições, campos do negócio e a linha de histórico numa transação. */
    gravarMovimento(dados: DadosMovimento): Promise<NegocioDto>;

    conversaDaSessao(sessaoId: string, conversaId: string): Promise<boolean>;
    /** Id da `Conversa` da sessão com essa chave externa (jid), ou null se ainda não foi registrada. */
    conversaPorChave(sessaoId: string, chave: string): Promise<string | null>;
    negocioAbertoDaConversa(sessaoId: string, pipelineId: string, conversaId: string): Promise<{ id: string } | null>;
    /** O usuário é dono da sessão ou tem acesso compartilhado a ela (pode ser responsável). */
    usuarioTemAcesso(sessaoId: string, usuarioId: string): Promise<boolean>;
}

export interface Contexto {
    store: PipelineStore;
    sessaoId: string;
    visao: Visao;
    agora?: () => Date;
}

const ehChaveDuplicada = (e: unknown) => typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";
const SO_DONO = "Só o dono do número gerencia os funis.";

// ---------------------------------------------------------------------------------------------
// Funis
// ---------------------------------------------------------------------------------------------

export async function listarFunis(c: Contexto): Promise<Resultado<FunilDto[]>> {
    return ok(await c.store.listarFunis(c.sessaoId));
}

/** Cria um funil com as etapas padrão. O primeiro funil da sessão já nasce como o padrão. */
export async function criarFunil(c: Contexto, nome: string): Promise<Resultado<FunilDto>> {
    if (!c.visao.todos) return falha(403, SO_DONO);
    const existentes = await c.store.listarFunis(c.sessaoId);
    try {
        return ok(await c.store.criarFunil(c.sessaoId, nome, existentes.length === 0, ETAPAS_PADRAO.map((e, i) => ({ ...e, etiquetaId: null, posicao: i }))));
    } catch (e) {
        if (ehChaveDuplicada(e)) return falha(409, "Já existe um funil com esse nome neste número.");
        throw e;
    }
}

export async function atualizarFunil(c: Contexto, funilId: string, dados: { nome?: string; padrao?: true; etapas?: EtapaEntrada[] }): Promise<Resultado<FunilDto>> {
    if (!c.visao.todos) return falha(403, SO_DONO);
    const funil = await c.store.obterFunil(c.sessaoId, funilId);
    if (!funil) return falha(404, "Funil não encontrado.");
    let plano = { criar: [] as EtapaGravada[], atualizar: [] as (EtapaGravada & { id: string })[], remover: [] as string[] };
    if (dados.etapas) {
        const p = planejarEtapas(funil.etapas, dados.etapas, await c.store.contarNegociosPorEtapa(c.sessaoId, funilId));
        if (!p.ok) return falha(409, p.mensagem);
        plano = p;
    }
    try {
        await c.store.atualizarFunil(c.sessaoId, funilId, { nome: dados.nome, ...plano });
    } catch (e) {
        if (ehChaveDuplicada(e)) return falha(409, "Já existe um funil com esse nome neste número.");
        throw e;
    }
    if (dados.padrao) await c.store.definirPadrao(c.sessaoId, funilId);
    const atual = await c.store.obterFunil(c.sessaoId, funilId);
    return atual ? ok(atual) : falha(404, "Funil não encontrado.");
}

/** Só apaga funil sem negócios: apagar levaria o histórico junto. */
export async function apagarFunil(c: Contexto, funilId: string): Promise<Resultado<{ apagado: true }>> {
    if (!c.visao.todos) return falha(403, SO_DONO);
    const funil = await c.store.obterFunil(c.sessaoId, funilId);
    if (!funil) return falha(404, "Funil não encontrado.");
    const total = [...(await c.store.contarNegociosPorEtapa(c.sessaoId, funilId)).values()].reduce((s, n) => s + n, 0);
    if (total > 0) return falha(409, `O funil tem ${total} negócio(s). Mova ou conclua todos antes de apagá-lo.`);
    await c.store.apagarFunil(c.sessaoId, funilId);
    return ok({ apagado: true });
}

// ---------------------------------------------------------------------------------------------
// Negócios
// ---------------------------------------------------------------------------------------------

/** Quem não vê tudo só recebe os próprios, mesmo que peça outro responsável no filtro. */
export async function listarNegocios(c: Contexto, filtro: FiltroNegocios): Promise<Resultado<NegocioDto[]>> {
    const efetivo: FiltroNegocios = c.visao.todos ? filtro : { ...filtro, responsavelId: c.visao.usuarioId };
    return ok(await c.store.listarNegocios(c.sessaoId, efetivo));
}

async function resolverEtapaDoFunil(c: Contexto, pipelineId: string | undefined, etapaId: string | undefined): Promise<Resultado<{ funil: FunilDto; etapa: EtapaDto }>> {
    const funis = await c.store.listarFunis(c.sessaoId);
    const funil = pipelineId ? funis.find((f) => f.id === pipelineId) : (funis.find((f) => f.padrao) ?? funis[0]);
    if (!funil) return falha(pipelineId ? 404 : 400, pipelineId ? "Funil não encontrado." : "Crie um funil antes de criar negócios.");
    const etapa = etapaId ? funil.etapas.find((e) => e.id === etapaId) : etapaInicial(funil.etapas);
    if (!etapa) return falha(etapaId ? 404 : 400, etapaId ? "Etapa não encontrada neste funil." : "O funil não tem etapa de entrada.");
    return ok({ funil, etapa });
}

export async function criarNegocio(c: Contexto, entrada: CriarNegocioEntrada, origem = "manual"): Promise<Resultado<NegocioDto>> {
    const alvo = await resolverEtapaDoFunil(c, entrada.pipelineId, entrada.etapaId);
    if (!alvo.ok) return alvo;
    const { funil, etapa } = alvo.data;
    if (etapa.fecha) return falha(400, "Crie o negócio numa etapa aberta e mova depois.");

    let conversaId = entrada.conversaId ?? null;
    if (!conversaId && entrada.conversaChave) {
        conversaId = await c.store.conversaPorChave(c.sessaoId, entrada.conversaChave);
        if (!conversaId) return falha(400, "Conversa ainda não registrada neste número.");
    }
    if (conversaId) {
        if (!(await c.store.conversaDaSessao(c.sessaoId, conversaId))) return falha(400, "Conversa não encontrada neste número.");
        if (await c.store.negocioAbertoDaConversa(c.sessaoId, funil.id, conversaId)) return falha(409, "Esta conversa já tem um negócio aberto neste funil.");
    }

    // Quem não vê tudo fica sempre como responsável do que cria; o dono pode escolher (ou deixar sem responsável).
    let responsavelId: string | null = c.visao.todos ? (entrada.responsavelId ?? null) : c.visao.usuarioId;
    if (c.visao.todos && responsavelId && !(await c.store.usuarioTemAcesso(c.sessaoId, responsavelId))) return falha(400, "Esse usuário não tem acesso a este número.");
    if (!c.visao.todos && entrada.responsavelId && entrada.responsavelId !== c.visao.usuarioId) responsavelId = c.visao.usuarioId;

    try {
        return ok(await c.store.criarNegocio({
            sessionId: c.sessaoId,
            pipelineId: funil.id,
            etapaId: etapa.id,
            conversaId,
            titulo: entrada.titulo,
            valorCentavos: entrada.valorCentavos ?? 0,
            responsavelId,
            previsaoFechamento: entrada.previsaoFechamento ?? null,
            notas: entrada.notas ?? null,
            origem,
            ator: origem === "manual" ? atorUsuario(c.visao.usuarioId) : origem,
        }));
    } catch (e) {
        if (ehChaveDuplicada(e)) return falha(409, "Esta conversa já tem um negócio aberto neste funil.");
        throw e;
    }
}

/** Negócio de outra pessoa (para quem só vê os próprios) responde 404, igual a um que não existe. */
async function negocioVisivel(c: Contexto, negocioId: string): Promise<Resultado<NegocioDto>> {
    const n = await c.store.obterNegocio(c.sessaoId, negocioId);
    if (!n || !podeAgirNoNegocio(n, c.visao)) return falha(404, "Negócio não encontrado.");
    return ok(n);
}

export async function editarNegocio(c: Contexto, negocioId: string, dados: AtualizarNegocioEntrada): Promise<Resultado<NegocioDto>> {
    const atual = await negocioVisivel(c, negocioId);
    if (!atual.ok) return atual;
    if (dados.responsavelId !== undefined) {
        if (!c.visao.todos) return falha(403, "Só o dono do número muda o responsável.");
        if (dados.responsavelId && !(await c.store.usuarioTemAcesso(c.sessaoId, dados.responsavelId))) return falha(400, "Esse usuário não tem acesso a este número.");
    }
    return ok(await c.store.editarNegocio(c.sessaoId, negocioId, dados));
}

export async function moverNegocio(c: Contexto, negocioId: string, entrada: MoverNegocioEntrada): Promise<Resultado<NegocioDto>> {
    const atual = await negocioVisivel(c, negocioId);
    if (!atual.ok) return atual;
    const negocio = atual.data;

    const funil = await c.store.obterFunil(c.sessaoId, negocio.pipelineId);
    const destino = funil?.etapas.find((e) => e.id === entrada.etapaId);
    if (!funil || !destino) return falha(404, "Etapa não encontrada neste funil.");

    const mesmaEtapa = destino.id === negocio.etapaId;
    if (mesmaEtapa && entrada.posicao === undefined) return ok(negocio);

    const decisao = mesmaEtapa
        ? ({ ok: true, status: negocio.status, fechadoEm: negocio.fechadoEm, motivoPerda: negocio.motivoPerda } as const)
        : decidirMovimento(destino, negocio, entrada.motivoPerda, c.agora?.() ?? new Date());
    if (!decisao.ok) return falha(400, decisao.mensagem);

    // Reabrir um negócio fechado não pode criar um segundo aberto para a mesma conversa.
    if (negocio.status !== "ABERTO" && decisao.status === "ABERTO" && negocio.conversaId) {
        const outro = await c.store.negocioAbertoDaConversa(c.sessaoId, negocio.pipelineId, negocio.conversaId);
        if (outro && outro.id !== negocio.id) return falha(409, "Esta conversa já tem outro negócio aberto neste funil.");
    }

    const naColuna = await c.store.idsDaEtapa(c.sessaoId, destino.id);
    return ok(await c.store.gravarMovimento({
        sessionId: c.sessaoId,
        negocioId,
        deEtapaId: negocio.etapaId,
        paraEtapaId: destino.id,
        ordemDestino: reposicionar(naColuna, negocioId, entrada.posicao),
        status: decisao.status,
        fechadoEm: decisao.fechadoEm,
        motivoPerda: decisao.motivoPerda,
        ator: atorUsuario(c.visao.usuarioId),
    }));
}
