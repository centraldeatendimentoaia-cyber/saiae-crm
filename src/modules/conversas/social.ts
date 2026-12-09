import type { PrismaClient } from "@prisma/client";
import { isOptOutText } from "@/lib/optout";
import { cortarTexto } from "./armazenamento";

/**
 * Fase D, base: grava DMs de Instagram/Messenger como conversa. Só entrada de texto por enquanto (o parser do webhook já
 * descarta eco e mensagem sem texto). A mensagem entra idempotente por `mid`: a Meta reentrega, e a reentrega não
 * pode somar não lida de novo. Tudo é best effort e quem chama não deve deixar uma falha daqui afetar as automações.
 */

export type SocialConversaDb = Pick<PrismaClient, "socialAccount" | "conversa" | "conversaMensagem" | "optOut">;

export type CanalSocial = "instagram" | "messenger";

/** Valor de `SocialAccount.provider` para cada canal (a Página do Facebook atende o Messenger). */
export const PROVEDOR_DO_CANAL: Record<CanalSocial, string> = { instagram: "instagram", messenger: "facebook" };

/** Janela para responder uma DM: 24 h depois da última mensagem do cliente. */
export const JANELA_RESPOSTA_MS = 24 * 60 * 60 * 1000;

export interface DmRecebida {
    canal: CanalSocial;
    /** Id do perfil IG ou da Página (`SocialAccount.externalId`). */
    contaExternaId: string;
    /** IGSID ou PSID de quem escreveu. */
    remetenteId: string;
    /** `mid` da Meta. */
    mid: string;
    texto: string;
    emMs: number;
}

const ehChaveDuplicada = (e: unknown) => typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";

/** Grava a DM em cada conta social que corresponde ao id externo. Devolve em quantas contas a mensagem era nova. */
export async function registrarDmSocial(db: SocialConversaDb, ev: DmRecebida): Promise<number> {
    if (!ev.mid || !ev.remetenteId) return 0;
    const contas = await db.socialAccount.findMany({
        where: { provider: PROVEDOR_DO_CANAL[ev.canal], externalId: ev.contaExternaId },
        select: { id: true },
    });
    const quando = new Date(ev.emMs);
    let novas = 0;
    for (const conta of contas) {
        const conversaId = await obterOuCriarConversa(db, conta.id, ev.remetenteId, quando, ev.canal);
        try {
            await db.conversaMensagem.create({
                data: { conversaId, idExterno: ev.mid, direcao: "in", tipo: "texto", texto: ev.texto, ocorridoEm: quando },
            });
        } catch (e) {
            if (ehChaveDuplicada(e)) continue;
            throw e;
        }
        novas++;
        // "SAIR"/"PARAR" vale mesmo sem automação ligada: depois disso a caixa não responde a essa pessoa.
        if (isOptOutText(ev.texto)) await db.optOut.upsert({ where: { sessionId_phoneKey: { sessionId: `social:${conta.id}`, phoneKey: ev.remetenteId } }, create: { sessionId: `social:${conta.id}`, phoneKey: ev.remetenteId, jid: ev.remetenteId }, update: {} });
        // O resumo só avança no tempo; a não lida soma sempre (a mensagem é nova, mesmo que fora de ordem).
        await db.conversa.updateMany({
            where: { id: conversaId, ultimaMensagemEm: { lte: quando } },
            data: { ultimaMensagemEm: quando, ultimaTexto: cortarTexto(ev.texto), ultimaTipo: "TEXT", ultimaDirecao: "in", janelaAte: new Date(ev.emMs + JANELA_RESPOSTA_MS) },
        });
        await db.conversa.update({ where: { id: conversaId }, data: { naoLidas: { increment: 1 } } });
    }
    return novas;
}

async function obterOuCriarConversa(db: SocialConversaDb, contaSocialId: string, chave: string, quando: Date, canal: CanalSocial): Promise<string> {
    const existente = await db.conversa.findUnique({ where: { contaSocialId_chaveExterna: { contaSocialId, chaveExterna: chave } }, select: { id: true } });
    if (existente) return existente.id;
    try {
        const nova = await db.conversa.create({ data: { canal, contaSocialId, chaveExterna: chave, ultimaMensagemEm: quando, ultimaDirecao: "in" }, select: { id: true } });
        return nova.id;
    } catch (e) {
        if (!ehChaveDuplicada(e)) throw e;
        const outra = await db.conversa.findUnique({ where: { contaSocialId_chaveExterna: { contaSocialId, chaveExterna: chave } }, select: { id: true } });
        if (!outra) throw e;
        return outra.id;
    }
}
