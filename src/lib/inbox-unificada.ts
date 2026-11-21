/** Lógica pura da inbox unificada (WhatsApp + Instagram + Facebook). Sem React, para ser testável. */

export type ItemInbox = {
    canal: "whatsapp" | "instagram" | "facebook";
    id: string;
    href: string;
    nome: string;
    previa: string;
    ultimaEm: Date;
    naoLidas: number;
};

/** Mensagem social como vem da API (datas em ISO). */
export type MensagemSocial = {
    id: string;
    deMim: boolean;
    tipo: string;
    conteudo: string | null;
    mediaUrl: string | null;
    status: "recebida" | "enviada" | "falhou" | string;
    timestamp: string;
};

const JANELA_MS = 24 * 60 * 60 * 1000;

/** Junta as listas por `ultimaEm` decrescente. Ordenação estável: empate mantém a ordem de entrada (WhatsApp primeiro). */
export function unirConversas(whatsapp: ItemInbox[], social: ItemInbox[]): ItemInbox[] {
    return [...whatsapp, ...social].sort((a, b) => b.ultimaEm.getTime() - a.ultimaEm.getTime());
}

/** Junta mensagens deduplicando por id (a versão nova vence) em ordem cronológica. */
export function mesclarMensagens(atuais: MensagemSocial[], novas: MensagemSocial[]): MensagemSocial[] {
    const porId = new Map<string, MensagemSocial>();
    for (const m of [...atuais, ...novas]) porId.set(m.id, m);
    return [...porId.values()].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

/** A Meta só permite responder até 24 h depois da última mensagem do contato (mesma regra do servidor). */
export function foraDaJanela(ultimaEntradaEm: string | Date | null, agora: Date = new Date()): boolean {
    if (!ultimaEntradaEm) return true;
    return agora.getTime() - new Date(ultimaEntradaEm).getTime() > JANELA_MS;
}

/**
 * Aplica o resultado de um envio. Reenvio cria uma mensagem nova no servidor: a falhada reenviada
 * sai da tela (sucesso ou nova falha), para ficar uma bolha só por tentativa. Sem `nova` (erro de rede), nada muda.
 */
export function substituirReenvio(atuais: MensagemSocial[], idReenviado: string | undefined, nova: MensagemSocial | null): MensagemSocial[] {
    if (!nova) return atuais;
    return mesclarMensagens(idReenviado ? atuais.filter(m => m.id !== idReenviado) : atuais, [nova]);
}

/** Remove a bolha "falhou" que acabou de ser reenviada (o servidor entregou, mas não devolveu mensagem nova para a tela). */
export function removerReenviada(atuais: MensagemSocial[], idReenviado: string | undefined): MensagemSocial[] {
    return idReenviado ? atuais.filter(m => m.id !== idReenviado) : atuais;
}

export type ResultadoEnvio = "ok" | "entregue-sem-registro" | "falhou" | "erro";

/**
 * Classifica o corpo do POST de envio. "entregue-sem-registro": a Meta recebeu, mas o servidor não gravou (data null);
 * NÃO é erro, senão o usuário reenvia e o cliente recebe duas vezes. "falhou": envio recusado, com a bolha "falhou" gravada.
 */
export function classificarRespostaEnvio(json: unknown): ResultadoEnvio {
    const j = json as { status?: unknown; entregue?: unknown; data?: { id?: unknown } | null } | null;
    if (!j || typeof j !== "object") return "erro";
    if (j.status === true) return "ok";
    if (j.entregue === true) return "entregue-sem-registro";
    return j.data && typeof j.data === "object" && j.data.id ? "falhou" : "erro";
}

const MARGEM_CATCHUP_MS = 10 * 60 * 1000;
/** Tamanho de página da API de mensagens (deve acompanhar o `take` da rota). */
export const PAGINA_MENSAGENS = 200;

/**
 * Cursor do catch-up recuado em 10 min: a resposta do atendente grava com a hora do servidor e o eco/entrada
 * traz a hora da Meta, então `timestamp > última local` pode perder mensagem. A mescla por id deduplica.
 */
export function margemCatchUp(ultimoTimestamp: string | undefined): string | undefined {
    if (!ultimoTimestamp) return undefined;
    const t = new Date(ultimoTimestamp).getTime();
    return Number.isNaN(t) ? undefined : new Date(t - MARGEM_CATCHUP_MS).toISOString();
}

/** Cursor da página seguinte do catch-up (ordem asc): só existe se a página veio cheia e o cursor avançou. */
export function proximaPaginaCatchUp(pagina: MensagemSocial[], cursorAtual: string | undefined): string | null {
    if (pagina.length < PAGINA_MENSAGENS) return null;
    const ultimo = pagina[pagina.length - 1].timestamp;
    return !cursorAtual || new Date(ultimo).getTime() > new Date(cursorAtual).getTime() ? ultimo : null;
}

/** URL de imagem recebida só é exibida se for https; qualquer outro esquema vira null (a tela mostra "[Anexo]"). */
export function imagemSegura(url: string | null | undefined): string | null {
    if (!url) return null;
    try {
        return new URL(url).protocol === "https:" ? url : null;
    } catch {
        return null;
    }
}

/** Rótulo de contato sem nome: distingue conversas pelos 4 últimos dígitos do id. */
export function rotuloContato(nome: string | null | undefined, canal: string, contatoId: string): string {
    return nome || `Contato do ${canal === "facebook" ? "Facebook" : "Instagram"} · ${contatoId.slice(-4)}`;
}

/** Busca na lista: compara o rótulo exibido e também o id do contato. */
export function conversaCasaBusca(rotulo: string, contatoId: string, consulta: string): boolean {
    const q = consulta.trim().toLowerCase();
    return !q || rotulo.toLowerCase().includes(q) || contatoId.toLowerCase().includes(q);
}
