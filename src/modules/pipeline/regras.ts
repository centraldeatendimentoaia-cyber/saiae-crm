import type { EtapaDto, EtapaEntrada, Fecha, Gatilho, StatusNegocio, Visao } from "./tipos";

/** Etapas criadas com o funil. As duas últimas são terminais: cair nelas fecha o negócio. */
export const ETAPAS_PADRAO: { nome: string; cor: string; fecha: Fecha | null; gatilho: Gatilho | null }[] = [
    { nome: "Novo contato", cor: "#3b82f6", fecha: null, gatilho: null },
    { nome: "Em conversa", cor: "#8b5cf6", fecha: null, gatilho: "conversa" },
    { nome: "Agendado", cor: "#f59e0b", fecha: null, gatilho: "agendado" },
    { nome: "Proposta", cor: "#06b6d4", fecha: null, gatilho: null },
    { nome: "Ganho", cor: "#22c55e", fecha: "GANHO", gatilho: null },
    { nome: "Perdido", cor: "#ef4444", fecha: "PERDIDO", gatilho: null },
];

export const COR_PADRAO_ETAPA = "#3b82f6";

// ---------------------------------------------------------------------------------------------
// Visibilidade: o dono da sessão e o SUPERADMIN veem tudo; os demais (STAFF ou acesso compartilhado) só os negócios
// em que são o responsável. Aplicada no servidor em toda listagem, edição e movimento.
// ---------------------------------------------------------------------------------------------

export function visaoDoUsuario(usuario: { id: string; role: string }, sessao: { userId: string }): Visao {
    return { usuarioId: usuario.id, todos: usuario.role === "SUPERADMIN" || sessao.userId === usuario.id };
}

export const podeAgirNoNegocio = (negocio: { responsavelId: string | null }, visao: Visao) =>
    visao.todos || negocio.responsavelId === visao.usuarioId;

export const atorUsuario = (usuarioId: string) => `usuario:${usuarioId}`;

// ---------------------------------------------------------------------------------------------
// Etiqueta de estado (P3): a etiqueta da etapa acompanha o negócio no chat, sem tocar nas outras etiquetas do contato.
// ---------------------------------------------------------------------------------------------

/** Só as etiquetas ligadas às etapas DESTE funil saem; as demais (interesse, IA, outros funis) ficam como estão. */
export function etiquetasParaTrocar(etapas: readonly { id: string; etiquetaId: string | null }[], etapaNova: { id: string; etiquetaId: string | null }): { remover: string[]; adicionar: string | null } {
    const doFunil = new Set(etapas.map((e) => e.etiquetaId).filter((x): x is string => !!x));
    if (etapaNova.etiquetaId) doFunil.delete(etapaNova.etiquetaId);
    return { remover: [...doFunil], adicionar: etapaNova.etiquetaId };
}

/** A mesma etiqueta em duas etapas do funil não deixa saber em que estado o cliente está. */
export function etiquetaRepetida(etapas: readonly { etiquetaId?: string | null }[]): string | null {
    const vistas = new Set<string>();
    for (const e of etapas) {
        if (!e.etiquetaId) continue;
        if (vistas.has(e.etiquetaId)) return e.etiquetaId;
        vistas.add(e.etiquetaId);
    }
    return null;
}

// ---------------------------------------------------------------------------------------------
// Movimento entre etapas
// ---------------------------------------------------------------------------------------------

export type DecisaoMovimento =
    | { ok: true; status: StatusNegocio; fechadoEm: Date | null; motivoPerda: string | null }
    | { ok: false; mensagem: string };

/**
 * Efeito de cair numa etapa: etapa terminal fecha o negócio, etapa comum (re)abre.
 * Perdido exige motivo. Ganho que já estava ganho mantém a data do fechamento original.
 */
export function decidirMovimento(
    destino: { fecha: Fecha | null },
    atual: { status: StatusNegocio; fechadoEm: Date | null },
    motivoPerda: string | null | undefined,
    agora: Date = new Date(),
): DecisaoMovimento {
    if (destino.fecha === "GANHO") {
        return { ok: true, status: "GANHO", fechadoEm: atual.status === "GANHO" && atual.fechadoEm ? atual.fechadoEm : agora, motivoPerda: null };
    }
    if (destino.fecha === "PERDIDO") {
        const motivo = motivoPerda?.trim();
        if (!motivo) return { ok: false, mensagem: "Informe o motivo da perda." };
        return { ok: true, status: "PERDIDO", fechadoEm: atual.status === "PERDIDO" && atual.fechadoEm ? atual.fechadoEm : agora, motivoPerda: motivo };
    }
    return { ok: true, status: "ABERTO", fechadoEm: null, motivoPerda: null };
}

/** Nova ordem dos ids de uma coluna depois de colocar `id` na `posicao` (fim da coluna se ausente). */
export function reposicionar(ids: readonly string[], id: string, posicao?: number): string[] {
    const semEle = ids.filter((i) => i !== id);
    const alvo = posicao === undefined ? semEle.length : Math.max(0, Math.min(posicao, semEle.length));
    return [...semEle.slice(0, alvo), id, ...semEle.slice(alvo)];
}

// ---------------------------------------------------------------------------------------------
// Edição das etapas do funil
// ---------------------------------------------------------------------------------------------

export interface EtapaGravada { nome: string; cor: string; fecha: Fecha | null; etiquetaId: string | null; gatilho: Gatilho | null; posicao: number }
export type PlanoEtapas =
    | { ok: true; atualizar: (EtapaGravada & { id: string })[]; criar: EtapaGravada[]; remover: string[] }
    | { ok: false; mensagem: string };

/**
 * Compara as etapas atuais com a lista enviada pela tela (na ordem desejada):
 * ids conhecidos são atualizados, sem id são criadas, as que sumiram são removidas, e `posicao` vira o índice.
 * Remover etapa com negócios é recusado (mover antes); id desconhecido ou repetido é recusado.
 */
export function planejarEtapas(atuais: readonly EtapaDto[], enviadas: readonly EtapaEntrada[], negociosPorEtapa: ReadonlyMap<string, number>): PlanoEtapas {
    const conhecidas = new Map(atuais.map((e) => [e.id, e]));
    const vistos = new Set<string>();
    const atualizar: (EtapaGravada & { id: string })[] = [];
    const criar: EtapaGravada[] = [];
    for (const [i, e] of enviadas.entries()) {
        const base = { nome: e.nome, cor: e.cor ?? conhecidas.get(e.id ?? "")?.cor ?? COR_PADRAO_ETAPA, fecha: e.fecha ?? null, etiquetaId: e.etiquetaId ?? null, gatilho: e.gatilho === undefined ? (conhecidas.get(e.id ?? "")?.gatilho ?? null) : e.gatilho, posicao: i };
        if (!e.id) { criar.push(base); continue; }
        if (!conhecidas.has(e.id)) return { ok: false, mensagem: "Etapa inexistente neste funil." };
        if (vistos.has(e.id)) return { ok: false, mensagem: "Etapa repetida na lista." };
        vistos.add(e.id);
        atualizar.push({ id: e.id, ...base });
    }
    const remover: string[] = [];
    for (const a of atuais) {
        if (vistos.has(a.id)) continue;
        const n = negociosPorEtapa.get(a.id) ?? 0;
        if (n > 0) return { ok: false, mensagem: `A etapa "${a.nome}" tem ${n} negócio(s). Mova-os antes de removê-la.` };
        remover.push(a.id);
    }
    return { ok: true, atualizar, criar, remover };
}

// ---------------------------------------------------------------------------------------------
// Regras por evento (P3): só AVANÇAM o negócio (etapa de posição maior) e só os abertos. Voltar é decisão de pessoa.
// ---------------------------------------------------------------------------------------------

export type EventoRegra = "cliente_respondeu" | "agendamento" | "venda";

/** Etapa que o evento procura: a marcada com o gatilho, ou (venda) a primeira etapa que fecha como ganho. */
export function etapaAlvo(etapas: readonly EtapaDto[], evento: EventoRegra): EtapaDto | null {
    const ordenadas = [...etapas].sort((a, b) => a.posicao - b.posicao);
    if (evento === "venda") return ordenadas.find((e) => e.fecha === "GANHO") ?? null;
    const gatilho: Gatilho = evento === "agendamento" ? "agendado" : "conversa";
    return ordenadas.find((e) => e.gatilho === gatilho) ?? null;
}

export function ehAvanco(etapas: readonly EtapaDto[], negocio: { etapaId: string; status: StatusNegocio }, alvo: EtapaDto): boolean {
    if (negocio.status !== "ABERTO") return false;
    const atual = etapas.find((e) => e.id === negocio.etapaId);
    return !!atual && alvo.posicao > atual.posicao;
}

/** Evento de resultado (agenda/caixa) para a regra que ele aciona. Comparecimento e venda fecham; as demais agendam. */
export function regraDoResultado(tipo: string): "agendamento" | "venda" | null {
    if (tipo === "agendamento_solicitado" || tipo === "agendamento_confirmado") return "agendamento";
    if (tipo === "comparecimento" || tipo === "venda") return "venda";
    return null;
}

/** Etapa de entrada de um negócio novo: a primeira, por posição, que não fecha o negócio. */
export function etapaInicial(etapas: readonly EtapaDto[]): EtapaDto | null {
    return [...etapas].sort((a, b) => a.posicao - b.posicao).find((e) => e.fecha === null) ?? null;
}
