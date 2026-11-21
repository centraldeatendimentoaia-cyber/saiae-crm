import { prisma } from "@/lib/prisma";

export type EventoMensagem = {
    pageOuIgId: string;
    contatoId: string;
    idExterno: string;
    texto?: string;
    mediaUrl?: string;
    /** true quando a mensagem foi enviada por nós (eco), não pelo contato. */
    eco: boolean;
    timestamp: Date;
};

const PREVIA_MAX = 120;

/**
 * Grava uma mensagem de IG/FB de forma idempotente (reentregas e concorrência).
 * Devolve null quando nenhuma conta conectada corresponde ao id.
 */
export async function gravarEvento(e: EventoMensagem) {
    const conta = await prisma.socialAccount.findFirst({
        where: { OR: [{ externalId: e.pageOuIgId }, { pageId: e.pageOuIgId }] },
        select: { id: true, userId: true, provider: true },
    });
    if (!conta) return null;

    const conversa = await prisma.socialConversa.upsert({
        where: { socialAccountId_contatoId: { socialAccountId: conta.id, contatoId: e.contatoId } },
        create: { socialAccountId: conta.id, canal: conta.provider, contatoId: e.contatoId, ultimaMensagemEm: e.timestamp },
        update: {},
    });

    const tipo = e.mediaUrl ? "image" : e.texto ? "text" : "other";
    let mensagem;
    try {
        mensagem = await prisma.socialMensagem.create({
            data: {
                conversaId: conversa.id,
                idExterno: e.idExterno,
                deMim: e.eco,
                tipo,
                conteudo: e.texto ?? null,
                mediaUrl: e.mediaUrl ?? null,
                status: e.eco ? "enviada" : "recebida",
                timestamp: e.timestamp,
            },
        });
    } catch (err) {
        // P2002: a mesma mensagem já foi gravada (reentrega ou corrida) — não contar de novo.
        if ((err as { code?: string }).code !== "P2002") throw err;
        const existente = await prisma.socialMensagem.findUnique({
            where: { conversaId_idExterno: { conversaId: conversa.id, idExterno: e.idExterno } },
        });
        if (!existente) throw err;
        return { conversaId: conversa.id, mensagemId: existente.id, nova: false, userId: conta.userId };
    }

    await prisma.socialConversa.update({
        where: { id: conversa.id },
        data: {
            ultimaMensagemEm: e.timestamp,
            ultimaPrevia: (e.texto ?? (e.mediaUrl ? "[imagem]" : "[mensagem]")).slice(0, PREVIA_MAX),
            ...(e.eco ? {} : { ultimaEntradaEm: e.timestamp, naoLidas: { increment: 1 } }),
        },
    });
    return { conversaId: conversa.id, mensagemId: mensagem.id, nova: true, userId: conta.userId };
}
