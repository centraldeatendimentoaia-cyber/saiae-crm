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
