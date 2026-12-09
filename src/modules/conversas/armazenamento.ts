import type { PrismaClient } from "@prisma/client";

/**
 * Resumo de conversa por mensagem (fase C). `Message` continua sendo a fonte da verdade: tudo aqui é best effort e
 * quem chama NÃO deve deixar uma falha daqui impedir o salvamento da mensagem (ver `registrarMensagemSegura`).
 */

export type ConversaDb = Pick<PrismaClient, "conversa">;

export interface EventoMensagem {
    /** Session.id (cuid), não o ID do Baileys. */
    sessionId: string;
    /** JID como foi gravado em `Message.remoteJid`. */
    chave: string;
    fromMe: boolean;
    tipo: string;
    /** Texto ou legenda; vazio para mídia sem legenda. */
    texto: string | null;
    timestamp: Date;
    /** Mensagem nova (notify). Histórico sincronizado não mexe em não lidas. */
    aoVivo: boolean;
}

const LIMITE_TEXTO = 200;

/** Avisos (status/broadcast) e canais não são conversas de cliente: a lista também os esconde. */
export function deveIgnorarJid(jid: string | null | undefined): boolean {
    if (!jid) return true;
    return jid.endsWith("@broadcast") || jid.endsWith("@newsletter");
}

export function cortarTexto(texto: string | null | undefined): string | null {
    const t = texto?.trim();
    if (!t) return null;
    return t.length > LIMITE_TEXTO ? t.slice(0, LIMITE_TEXTO) : t;
}

/** Campos do resumo vindos de uma mensagem. */
export function resumoDaMensagem(ev: EventoMensagem) {
    return {
        ultimaMensagemEm: ev.timestamp,
        ultimaTexto: cortarTexto(ev.texto),
        ultimaTipo: ev.tipo,
        ultimaDirecao: ev.fromMe ? "out" : "in",
    };
}

async function existeConversa(db: ConversaDb, sessionId: string, chave: string): Promise<boolean> {
    return (await db.conversa.findUnique({ where: { sessionId_chaveExterna: { sessionId, chaveExterna: chave } }, select: { id: true } })) !== null;
}

const ehChaveDuplicada = (e: unknown) => typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";

/**
 * Registra uma mensagem no resumo da conversa.
 *  - Conversa nova: cria. Recebida ao vivo começa com 1 não lida.
 *  - Conversa existente: só avança se a mensagem for tão nova quanto a última (mensagem de histórico, fora de ordem,
 *    não volta o resumo no tempo). Ao vivo, recebida soma 1 não lida e enviada por nós (celular, painel, IA) zera,
 *    a mesma regra de `contarNaoLidas`. A condição vai no próprio UPDATE, então duas mensagens simultâneas não se atropelam.
 */
export async function registrarMensagem(db: ConversaDb, ev: EventoMensagem): Promise<void> {
    if (deveIgnorarJid(ev.chave)) return;
    const resumo = resumoDaMensagem(ev);
    // Só cria se não existe: criar às cegas fazia o banco recusar a cada mensagem de conversa antiga, e o Prisma
    // registra essa recusa como erro no log mesmo com o código tratando. A corrida entre duas mensagens simultâneas
    // continua coberta pelo P2002 abaixo.
    if (!(await existeConversa(db, ev.sessionId, ev.chave))) {
        try {
            await db.conversa.create({
                data: { canal: "whatsapp", sessionId: ev.sessionId, chaveExterna: ev.chave, ...resumo, naoLidas: ev.aoVivo && !ev.fromMe ? 1 : 0 },
            });
            return;
        } catch (e) {
            if (!ehChaveDuplicada(e)) throw e;
        }
    }
    await db.conversa.updateMany({
        where: { sessionId: ev.sessionId, chaveExterna: ev.chave, ultimaMensagemEm: { lte: ev.timestamp } },
        data: { ...resumo, ...(ev.aoVivo ? (ev.fromMe ? { naoLidas: 0 } : { naoLidas: { increment: 1 } }) : {}) },
    });
}

/**
 * Grava o resumo COMPLETO de uma conversa (usado pela cópia das conversas atuais, que já sabe as não lidas).
 * Cria se não existe; se existe, só sobrescreve quando o resumo não é mais antigo que o gravado, para a cópia não
 * desfazer uma mensagem que chegou ao vivo enquanto ela rodava. Devolve se gravou.
 */
export async function gravarResumoCompleto(
    db: ConversaDb,
    sessionId: string,
    chave: string,
    resumo: ReturnType<typeof resumoDaMensagem>,
    naoLidas: number,
): Promise<boolean> {
    if (deveIgnorarJid(chave)) return false;
    if (!(await existeConversa(db, sessionId, chave))) {
        try {
            await db.conversa.create({ data: { canal: "whatsapp", sessionId, chaveExterna: chave, ...resumo, naoLidas } });
            return true;
        } catch (e) {
            if (!ehChaveDuplicada(e)) throw e;
        }
    }
    const r = await db.conversa.updateMany({
        where: { sessionId, chaveExterna: chave, ultimaMensagemEm: { lte: resumo.ultimaMensagemEm } },
        data: { ...resumo, naoLidas },
    });
    return r.count > 0;
}

/** Zera as não lidas de uma pessoa (todos os JIDs dela): usado ao abrir a conversa no painel. */
export async function marcarConversaLida(db: ConversaDb, sessionId: string, jids: string[]): Promise<void> {
    if (jids.length === 0) return;
    await db.conversa.updateMany({ where: { sessionId, chaveExterna: { in: jids }, naoLidas: { gt: 0 } }, data: { naoLidas: 0 } });
}

/**
 * Passa a conversa do LID para o telefone quando a ligação entre os dois fica conhecida. Se as duas existem,
 * fica a do telefone com o resumo da mais recente e as não lidas somadas (zero se a última foi nossa).
 */
export async function fundirConversaLid(db: ConversaDb, sessionId: string, lid: string, telefone: string): Promise<void> {
    if (lid === telefone) return;
    const chave = (chaveExterna: string) => ({ sessionId_chaveExterna: { sessionId, chaveExterna } });
    const [daLid, doTelefone] = await Promise.all([
        db.conversa.findUnique({ where: chave(lid) }),
        db.conversa.findUnique({ where: chave(telefone) }),
    ]);
    if (!daLid) return;
    if (!doTelefone) {
        await db.conversa.update({ where: { id: daLid.id }, data: { chaveExterna: telefone } });
        return;
    }
    const maisNova = daLid.ultimaMensagemEm > doTelefone.ultimaMensagemEm ? daLid : doTelefone;
    await db.conversa.update({
        where: { id: doTelefone.id },
        data: {
            ultimaMensagemEm: maisNova.ultimaMensagemEm,
            ultimaTexto: maisNova.ultimaTexto,
            ultimaTipo: maisNova.ultimaTipo,
            ultimaDirecao: maisNova.ultimaDirecao,
            naoLidas: maisNova.ultimaDirecao === "out" ? 0 : daLid.naoLidas + doTelefone.naoLidas,
        },
    });
    await db.conversa.delete({ where: { id: daLid.id } });
}

/** Limpa o texto das conversas cuja última mensagem já passou da retenção (as mensagens foram apagadas). */
export async function limparTextoAntigo(db: ConversaDb, corte: Date): Promise<number> {
    const r = await db.conversa.updateMany({ where: { ultimaMensagemEm: { lt: corte }, ultimaTexto: { not: null } }, data: { ultimaTexto: null } });
    return r.count;
}
