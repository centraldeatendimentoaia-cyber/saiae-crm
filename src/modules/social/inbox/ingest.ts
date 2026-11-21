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

const ehP2002 = (err: unknown) => (err as { code?: string }).code === "P2002";

/** Limite: a mesma conta conectada por 2 usuários resolve para a mais antiga. */
async function acharConta(id: string) {
    const select = { id: true, userId: true, provider: true };
    const orderBy = { createdAt: "asc" as const };
    return (
        (await prisma.socialAccount.findFirst({ where: { externalId: id }, select, orderBy })) ??
        (await prisma.socialAccount.findFirst({ where: { pageId: id }, select, orderBy }))
    );
}

/**
 * Grava uma mensagem de IG/FB de forma idempotente (reentregas e concorrência).
 * Devolve null quando nenhuma conta conectada corresponde ao id.
 */
export async function gravarEvento(e: EventoMensagem) {
    const conta = await acharConta(e.pageOuIgId);
    if (!conta) return null;

    const chave = { socialAccountId: conta.id, contatoId: e.contatoId };
    let conversa;
    try {
        conversa = await prisma.socialConversa.upsert({
            where: { socialAccountId_contatoId: chave },
            create: { ...chave, canal: conta.provider, ultimaMensagemEm: e.timestamp },
            update: {},
        });
    } catch (err) {
        // No MySQL o upsert é select+insert: dois primeiros eventos simultâneos colidem em P2002.
        if (!ehP2002(err)) throw err;
        conversa = await prisma.socialConversa.findUnique({ where: { socialAccountId_contatoId: chave } });
        if (!conversa) throw err;
    }

    const tipo = e.mediaUrl ? "image" : e.texto ? "text" : "other";
    try {
        // Mensagem e contadores na mesma transação: falha do update desfaz a mensagem e a reentrega ainda conta.
        const mensagem = await prisma.$transaction(async (tx) => {
            const m = await tx.socialMensagem.create({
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
            await tx.socialConversa.update({
                where: { id: conversa.id },
                data: {
                    ultimaMensagemEm: e.timestamp,
                    ultimaPrevia: (e.texto ?? (e.mediaUrl ? "[imagem]" : "[mensagem]")).slice(0, PREVIA_MAX),
                    ...(e.eco ? {} : { ultimaEntradaEm: e.timestamp, naoLidas: { increment: 1 } }),
                },
            });
            return m;
        });
        return { conversaId: conversa.id, mensagemId: mensagem.id, nova: true, userId: conta.userId };
    } catch (err) {
        // P2002: a mesma mensagem já foi gravada (reentrega ou corrida) — não contar de novo.
        if (!ehP2002(err)) throw err;
        const existente = await prisma.socialMensagem.findUnique({
            where: { conversaId_idExterno: { conversaId: conversa.id, idExterno: e.idExterno } },
        });
        if (!existente) throw err;
        return { conversaId: conversa.id, mensagemId: existente.id, nova: false, userId: conta.userId };
    }
}
