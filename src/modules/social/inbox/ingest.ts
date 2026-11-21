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
    /** Campo `object` do payload da Meta: "page" (Messenger) ou "instagram". Define o canal da conversa. */
    objeto?: "page" | "instagram";
};

const PREVIA_MAX = 120;

const ehP2002 = (err: unknown) => (err as { code?: string }).code === "P2002";

/** Todas as contas que recebem o evento: por externalId; só sem nenhuma, por pageId (a mesma conta pode estar em vários usuários). */
async function acharContas(id: string) {
    const select = { id: true, userId: true, provider: true };
    const orderBy = { createdAt: "asc" as const };
    const porExterno = await prisma.socialAccount.findMany({ where: { externalId: id }, select, orderBy });
    return porExterno.length ? porExterno : prisma.socialAccount.findMany({ where: { pageId: id }, select, orderBy });
}

export type ResultadoGravacao = { conversaId: string; mensagemId: string; nova: boolean; userId: string };

/**
 * Grava o evento em TODAS as contas conectadas que correspondem ao id (cada usuário com sua conversa e seu contador).
 * Falha de uma conta não impede as outras: os erros voltam em `erros` para o chamador classificar (transitório x venenoso).
 */
export async function gravarEventoParaContas(e: EventoMensagem): Promise<{ resultados: ResultadoGravacao[]; erros: unknown[] }> {
    const resultados: ResultadoGravacao[] = [];
    const erros: unknown[] = [];
    for (const conta of await acharContas(e.pageOuIgId)) {
        try {
            resultados.push(await gravarNaConta(e, conta));
        } catch (err) {
            erros.push(err);
        }
    }
    return { resultados, erros };
}

async function gravarNaConta(e: EventoMensagem, conta: { id: string; userId: string; provider: string }): Promise<ResultadoGravacao> {
    const chave = { socialAccountId: conta.id, contatoId: e.contatoId };
    let conversa;
    try {
        conversa = await prisma.socialConversa.upsert({
            where: { socialAccountId_contatoId: chave },
            create: { ...chave, canal: e.objeto === "page" ? "facebook" : e.objeto === "instagram" ? "instagram" : conta.provider, ultimaMensagemEm: e.timestamp },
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
            // Evento atrasado (reentrega fora de ordem) não retrocede ultima*: só avança se o timestamp for maior.
            await tx.socialConversa.updateMany({
                where: { id: conversa.id, ultimaMensagemEm: { lte: e.timestamp } },
                data: { ultimaMensagemEm: e.timestamp, ultimaPrevia: (e.texto ?? (e.mediaUrl ? "[imagem]" : "[mensagem]")).slice(0, PREVIA_MAX) },
            });
            if (!e.eco) {
                await tx.socialConversa.updateMany({
                    where: { id: conversa.id, OR: [{ ultimaEntradaEm: null }, { ultimaEntradaEm: { lt: e.timestamp } }] },
                    data: { ultimaEntradaEm: e.timestamp },
                });
                await tx.socialConversa.update({ where: { id: conversa.id }, data: { naoLidas: { increment: 1 } } });
            }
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
