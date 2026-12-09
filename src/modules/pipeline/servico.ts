import { logger } from "@/lib/logger";
import { consolidarPipeline, type NegocioRelatorio, type RelatorioPipeline } from "./relatorio";
import {
    ETAPAS_PADRAO, atorUsuario, decidirMovimento, etapaInicial, etiquetaRepetida, etiquetasParaTrocar, planejarEtapas, podeAgirNoNegocio, reposicionar, type EtapaGravada,
} from "./regras";
import type {
    AtualizarNegocioEntrada, AtualizarRegrasEntrada, CriarNegocioEntrada, EtapaDto, EtapaEntrada, FiltroNegocios, FunilDto, DecidirSugestaoEntrada, MoverNegocioEntrada, NegocioDto, RegrasDto, StatusNegocio, SugestaoDto, Visao,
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
    /** Chave externa (jid) da conversa, ou null se não existir nesta sessão. */
    chaveDaConversa(sessaoId: string, conversaId: string): Promise<string | null>;
    /** Dos ids dados, os que são etiquetas desta sessão (`Label.sessionId` é o nome Baileys da sessão). */
    etiquetasDaSessao(sessaoNome: string, ids: string[]): Promise<string[]>;
    /** Cria (ou reaproveita, pelo nome) etiquetas da sessão e devolve os ids na mesma ordem. */
    nomeDoContato(sessaoId: string, chave: string): Promise<string | null>;
    criarSugestao(d: Omit<SugestaoDto, "id" | "estado" | "negocioId" | "criadoEm" | "decididoEm">): Promise<SugestaoDto>;
    listarSugestoes(sessaoId: string, estado: SugestaoDto["estado"]): Promise<SugestaoDto[]>;
    obterSugestao(sessaoId: string, id: string): Promise<SugestaoDto | null>;
    /** Decide só se ainda estiver pendente; false = outra pessoa decidiu antes. */
    decidirSugestao(sessaoId: string, id: string, estado: "aceita" | "recusada", por: string, negocioId: string | null): Promise<boolean>;
    /** Depois de criar o negócio de uma sugestão aceita, liga os dois. */
    vincularSugestao(sessaoId: string, id: string, negocioId: string): Promise<void>;
    /** Criação do negócio falhou: a sugestão volta a pendente. */
    reabrirSugestao(sessaoId: string, id: string): Promise<void>;
    /** Há sugestão pendente para a conversa, ou recusada desde `recusadasDesde`? (a IA não insiste) */
    sugestaoRecente(sessaoId: string, conversaId: string, recusadasDesde: Date): Promise<boolean>;
    nomeDaSessao(sessaoId: string): Promise<string | null>;
    /** Espelha o ganho como `ResultEvent` de venda (idempotente por negócio). Só o painel de Resultados lê. */
    registrarVenda(sessaoId: string, venda: { negocioId: string; contactKey: string; valorCentavos: number; ocorridoEm: Date }): Promise<void>;
    removerVenda(sessaoId: string, negocioId: string): Promise<void>;
    /** Negócios do funil com o histórico, para o relatório: os mexidos no período e os abertos hoje (filtrados por `responsavelId` se vier). */
    negociosParaRelatorio(sessaoId: string, funilId: string, inicio: Date, fim: Date, responsavelId?: string): Promise<NegocioRelatorio[]>;
    regras(sessaoId: string): Promise<RegrasDto>;
    salvarRegras(sessaoId: string, dados: Partial<RegrasDto>): Promise<RegrasDto>;
    negociosDaConversa(sessaoId: string, conversaId: string): Promise<NegocioDto[]>;
    /** Já mandamos alguma mensagem nesta conversa antes de `antesDe`? */
    enviouAntes(sessaoId: string, chave: string, antesDe: Date): Promise<boolean>;
    criarEtiquetas(sessaoNome: string, itens: { nome: string; cor: string }[]): Promise<string[]>;
    /** Tira `remover` e põe `adicionar` no chat; só mexe em etiquetas da sessão e só nas listadas. */
    trocarEtiquetasDoChat(sessaoNome: string, chatJid: string, remover: string[], adicionar: string | null): Promise<void>;
    /** Id da `Conversa` da sessão com essa chave externa (jid), ou null se ainda não foi registrada. */
    conversaPorChave(sessaoId: string, chave: string): Promise<string | null>;
    negocioAbertoDaConversa(sessaoId: string, pipelineId: string, conversaId: string): Promise<{ id: string } | null>;
    /** O usuário é dono da sessão ou tem acesso compartilhado a ela (pode ser responsável). */
    usuarioTemAcesso(sessaoId: string, usuarioId: string): Promise<boolean>;
}

export interface Contexto {
    store: PipelineStore;
    sessaoId: string;
    /** `Session.sessionId` (nome Baileys): é com ele que as etiquetas (`Label`) guardam a sessão. */
    sessaoNome: string;
    visao: Visao;
    agora?: () => Date;
    /**
     * Conversa de Instagram/Messenger que a ROTA já validou (acesso à conta social). Só ela pode ser ligada a um negócio
     * sem pertencer ao número; um `conversaId` vindo do cliente nunca ganha essa exceção.
     */
    conversaSocialId?: string;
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
    if (existentes.some((f) => f.nome === nome)) return falha(409, "Já existe um funil com esse nome neste número.");
    // Uma etiqueta por etapa, com o nome do funil na frente para não colidir com outro funil do mesmo número.
    const etiquetas = await c.store.criarEtiquetas(c.sessaoNome, ETAPAS_PADRAO.map((e) => ({ nome: `${nome} · ${e.nome}`, cor: e.cor })));
    try {
        return ok(await c.store.criarFunil(c.sessaoId, nome, existentes.length === 0, ETAPAS_PADRAO.map((e, i) => ({ ...e, etiquetaId: etiquetas[i] ?? null, posicao: i }))));
    } catch (e) {
        if (ehChaveDuplicada(e)) return falha(409, "Já existe um funil com esse nome neste número.");
        throw e;
    }
}

export async function atualizarFunil(c: Contexto, funilId: string, dados: { nome?: string; padrao?: true; etapas?: EtapaEntrada[] }): Promise<Resultado<FunilDto>> {
    if (!c.visao.todos) return falha(403, SO_DONO);
    const funil = await c.store.obterFunil(c.sessaoId, funilId);
    if (!funil) return falha(404, "Funil não encontrado.");
    const etiquetasAntes = funil.etapas.map((e) => ({ id: e.id, etiquetaId: e.etiquetaId })); // cópia: o armazenamento pode devolver os mesmos objetos
    let plano = { criar: [] as EtapaGravada[], atualizar: [] as (EtapaGravada & { id: string })[], remover: [] as string[] };
    if (dados.etapas) {
        const gat = dados.etapas.map((e) => e.gatilho).filter((g): g is NonNullable<typeof g> => !!g);
        if (new Set(gat).size !== gat.length) return falha(400, "Cada gatilho só pode ficar em uma etapa do funil.");
        if (etiquetaRepetida(dados.etapas)) return falha(400, "A mesma etiqueta não pode ser usada em duas etapas do funil.");
        const pedidas = [...new Set(dados.etapas.map((e) => e.etiquetaId).filter((x): x is string => !!x))];
        if (pedidas.length > 0 && (await c.store.etiquetasDaSessao(c.sessaoNome, pedidas)).length !== pedidas.length) return falha(400, "Etiqueta não encontrada neste número.");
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
    if (!atual) return falha(404, "Funil não encontrado.");
    // Etiqueta de etapa nova ou trocada: os negócios que já estão nela passam a carregá-la.
    const antes = new Map(etiquetasAntes.map((e) => [e.id, e.etiquetaId]));
    const mudou = new Set(atual.etapas.filter((e) => e.etiquetaId !== (antes.get(e.id) ?? null)).map((e) => e.id));
    if (mudou.size > 0) {
        const atuais = new Set(atual.etapas.map((e) => e.etiquetaId));
        const trocadas = [...new Set(etiquetasAntes.map((e) => e.etiquetaId).filter((x): x is string => !!x && !atuais.has(x)))];
        for (const n of await c.store.listarNegocios(c.sessaoId, { pipelineId: funilId, status: "ABERTO" })) {
            if (mudou.has(n.etapaId)) await sincronizarEtiqueta(c, atual, n, trocadas);
        }
    }
    return ok(atual);
}

/**
 * Mantém o painel de Resultados em dia: ganho feito por PESSOA vira um evento de venda (confirmado) do contato; sair do
 * ganho remove o evento. Espelho, como a etiqueta: falha só vira aviso e nunca desfaz o movimento.
 */
async function sincronizarVenda(c: Contexto, statusAntes: StatusNegocio, depois: NegocioDto, porPessoa: boolean): Promise<void> {
    try {
        if (statusAntes === "GANHO" && depois.status !== "GANHO") await c.store.removerVenda(c.sessaoId, depois.id);
        if (depois.status !== "GANHO" || statusAntes === "GANHO" || !porPessoa || !depois.conversaId) return;
        const chave = await c.store.chaveDaConversa(c.sessaoId, depois.conversaId);
        if (chave) await c.store.registrarVenda(c.sessaoId, { negocioId: depois.id, contactKey: chave, valorCentavos: depois.valorCentavos, ocorridoEm: depois.fechadoEm ?? new Date() });
    } catch (e) {
        logger.warn("Pipeline", `Não consegui espelhar a venda nos resultados (negócio ${depois.id}): ${e instanceof Error ? e.message : "erro"}`);
    }
}

/**
 * Faz a etiqueta do chat refletir a etapa do negócio. Falha aqui nunca desfaz o movimento (a etiqueta é um espelho):
 * vira aviso no log. Não mexe se a conversa tem OUTRO negócio aberto neste funil (o mais recente manda).
 */
async function sincronizarEtiqueta(c: Contexto, funil: FunilDto, negocio: NegocioDto, soltas: string[] = []): Promise<void> {
    if (!negocio.conversaId) return;
    const etapa = funil.etapas.find((e) => e.id === negocio.etapaId);
    if (!etapa) return;
    const trocar = etiquetasParaTrocar(funil.etapas, etapa);
    const remover = [...new Set([...trocar.remover, ...soltas])];
    const adicionar = trocar.adicionar;
    if (remover.length === 0 && !adicionar) return;
    try {
        const outro = await c.store.negocioAbertoDaConversa(c.sessaoId, funil.id, negocio.conversaId);
        if (outro && outro.id !== negocio.id) return;
        const chave = await c.store.chaveDaConversa(c.sessaoId, negocio.conversaId);
        if (chave) await c.store.trocarEtiquetasDoChat(c.sessaoNome, chave, remover, adicionar);
    } catch (e) {
        logger.warn("Pipeline", `Não consegui sincronizar a etiqueta do chat (negócio ${negocio.id}): ${e instanceof Error ? e.message : "erro"}`);
    }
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

/** `ator` só precisa vir quando quem age não é `origem` (ex.: pessoa aceitando uma sugestão da IA). */
export async function criarNegocio(c: Contexto, entrada: CriarNegocioEntrada, origem = "manual", ator?: string): Promise<Resultado<NegocioDto>> {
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
        if (conversaId !== c.conversaSocialId && !(await c.store.conversaDaSessao(c.sessaoId, conversaId))) return falha(400, "Conversa não encontrada neste número.");
        if (await c.store.negocioAbertoDaConversa(c.sessaoId, funil.id, conversaId)) return falha(409, "Esta conversa já tem um negócio aberto neste funil.");
    }

    // Quem não vê tudo fica sempre como responsável do que cria; o dono pode escolher (ou deixar sem responsável).
    let responsavelId: string | null = c.visao.todos ? (entrada.responsavelId ?? null) : c.visao.usuarioId;
    if (c.visao.todos && responsavelId && !(await c.store.usuarioTemAcesso(c.sessaoId, responsavelId))) return falha(400, "Esse usuário não tem acesso a este número.");
    if (!c.visao.todos && entrada.responsavelId && entrada.responsavelId !== c.visao.usuarioId) responsavelId = c.visao.usuarioId;

    try {
        const criado = await c.store.criarNegocio({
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
            ator: ator ?? (origem === "manual" ? atorUsuario(c.visao.usuarioId) : origem),
        });
        await sincronizarEtiqueta(c, funil, criado);
        return ok(criado);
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
    const statusAntes = negocio.status; // o armazenamento pode devolver o mesmo objeto, já alterado
    const movido = await c.store.gravarMovimento({
        sessionId: c.sessaoId,
        negocioId,
        deEtapaId: negocio.etapaId,
        paraEtapaId: destino.id,
        ordemDestino: reposicionar(naColuna, negocioId, entrada.posicao),
        status: decisao.status,
        fechadoEm: decisao.fechadoEm,
        motivoPerda: decisao.motivoPerda,
        ator: atorUsuario(c.visao.usuarioId),
    });
    if (!mesmaEtapa) {
        await sincronizarEtiqueta(c, funil, movido);
        await sincronizarVenda(c, statusAntes, movido, true);
    }
    return ok(movido);
}

// ---------------------------------------------------------------------------------------------
// Regras por evento (P3)
// ---------------------------------------------------------------------------------------------

export async function lerRegras(c: Contexto): Promise<Resultado<RegrasDto>> {
    if (!c.visao.todos) return falha(403, SO_DONO);
    return ok(await c.store.regras(c.sessaoId));
}

export async function salvarRegras(c: Contexto, dados: AtualizarRegrasEntrada): Promise<Resultado<RegrasDto>> {
    if (!c.visao.todos) return falha(403, SO_DONO);
    return ok(await c.store.salvarRegras(c.sessaoId, dados));
}

/**
 * Move um negócio ABERTO para uma etapa por causa de um evento. Não confere visão (quem age é o sistema) nem avanço:
 * quem chama já decidiu (ver `eventos.ts`). O histórico grava `regra:<nome>`. Nunca envia mensagem.
 */
export async function moverPorRegra(c: Contexto, funil: FunilDto, negocio: NegocioDto, destino: EtapaDto, regra: string): Promise<boolean> {
    const decisao = decidirMovimento(destino, negocio, null, c.agora?.() ?? new Date());
    if (!decisao.ok) return false;
    const naColuna = await c.store.idsDaEtapa(c.sessaoId, destino.id);
    const statusAntes = negocio.status;
    const movido = await c.store.gravarMovimento({
        sessionId: c.sessaoId,
        negocioId: negocio.id,
        deEtapaId: negocio.etapaId,
        paraEtapaId: destino.id,
        ordemDestino: reposicionar(naColuna, negocio.id),
        status: decisao.status,
        fechadoEm: decisao.fechadoEm,
        motivoPerda: decisao.motivoPerda,
        ator: `regra:${regra}`,
    });
    await sincronizarEtiqueta(c, funil, movido);
    // Regra de venda parte de um evento que já existe no painel: não duplica. Outras regras nunca ganham sozinhas.
    await sincronizarVenda(c, statusAntes, movido, false);
    return true;
}

// ---------------------------------------------------------------------------------------------
// Relatório de resultado (P4)
// ---------------------------------------------------------------------------------------------

export interface RelatorioPronto { funil: { id: string; nome: string }; visaoTotal: boolean; periodo: { inicio: Date; fim: Date }; relatorio: RelatorioPipeline }

/** Quem não vê tudo recebe só os números dos próprios negócios (`visaoTotal: false` avisa a tela). */
export async function gerarRelatorio(c: Contexto, inicio: Date, fim: Date, pipelineId?: string): Promise<Resultado<RelatorioPronto>> {
    const funis = await c.store.listarFunis(c.sessaoId);
    const funil = pipelineId ? funis.find((f) => f.id === pipelineId) : (funis.find((f) => f.padrao) ?? funis[0]);
    if (!funil) return falha(pipelineId ? 404 : 400, pipelineId ? "Funil não encontrado." : "Este número ainda não tem funil.");
    const negocios = await c.store.negociosParaRelatorio(c.sessaoId, funil.id, inicio, fim, c.visao.todos ? undefined : c.visao.usuarioId);
    return ok({
        funil: { id: funil.id, nome: funil.nome },
        visaoTotal: c.visao.todos,
        periodo: { inicio, fim },
        relatorio: consolidarPipeline(funil.etapas.map((e) => ({ id: e.id, nome: e.nome, posicao: e.posicao, fecha: e.fecha, gatilho: e.gatilho ?? null, cor: e.cor })), negocios, inicio, fim),
    });
}

// ---------------------------------------------------------------------------------------------
// Sugestões da atendente de IA (P5). Só o dono decide: negócio sem responsável é dele, como os de regra.
// ---------------------------------------------------------------------------------------------

export async function listarSugestoes(c: Contexto): Promise<Resultado<SugestaoDto[]>> {
    if (!c.visao.todos) return falha(403, SO_DONO);
    return ok(await c.store.listarSugestoes(c.sessaoId, "pendente"));
}

/** Aceitar cria o negócio (origem `ia_sugestao`, autor = quem aceitou: conta como confirmado); recusar só guarda a decisão. */
export async function decidirSugestao(c: Contexto, id: string, entrada: DecidirSugestaoEntrada): Promise<Resultado<{ estado: "aceita" | "recusada"; negocio: NegocioDto | null }>> {
    if (!c.visao.todos) return falha(403, SO_DONO);
    const s = await c.store.obterSugestao(c.sessaoId, id);
    if (!s) return falha(404, "Sugestão não encontrada.");
    if (s.estado !== "pendente") return falha(409, "Esta sugestão já foi decidida.");
    const por = atorUsuario(c.visao.usuarioId);

    if (entrada.acao === "recusar") {
        if (!(await c.store.decidirSugestao(c.sessaoId, id, "recusada", por, null))) return falha(409, "Esta sugestão já foi decidida.");
        return ok({ estado: "recusada", negocio: null });
    }
    // Reserva primeiro (só uma pessoa vence), cria depois; se a criação falhar, devolve a sugestão para pendente.
    if (!(await c.store.decidirSugestao(c.sessaoId, id, "aceita", por, null))) return falha(409, "Esta sugestão já foi decidida.");
    const criado = await criarNegocio(c, {
        titulo: s.titulo, pipelineId: entrada.pipelineId, etapaId: entrada.etapaId, conversaId: s.conversaId ?? undefined,
        valorCentavos: s.valorCentavos ?? undefined, notas: s.detalhe,
    }, "ia_sugestao", por);
    if (!criado.ok) {
        await c.store.reabrirSugestao(c.sessaoId, id);
        return criado;
    }
    await c.store.vincularSugestao(c.sessaoId, id, criado.data.id).catch(() => undefined);
    return ok({ estado: "aceita", negocio: criado.data });
}
