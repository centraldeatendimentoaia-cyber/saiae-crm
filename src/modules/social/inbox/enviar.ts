import { randomUUID } from "crypto";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { decryptToken } from "../crypto";
import { enviarTexto, GraphError } from "../graph";

const JANELA_MS = 24 * 60 * 60 * 1000;
const PREVIA_MAX = 120;

/** A Meta só permite responder até 24 h depois da última mensagem do contato. */
export function dentroDaJanela(ultimaEntradaEm: Date | null, agora: Date = new Date()): boolean {
    return !!ultimaEntradaEm && agora.getTime() - ultimaEntradaEm.getTime() <= JANELA_MS;
}

/** Conversa inexistente ou de outro usuário (indistinguíveis de propósito, para não revelar existência). */
export class ConversaNaoEncontrada extends Error {
    constructor() {
        super("Conversa não encontrada");
        this.name = "ConversaNaoEncontrada";
    }
}

/** Busca a conversa só se o usuário for o dono da conta conectada ou administrador. */
export async function buscarConversaAutorizada(conversaId: string, userId: string, admin = false) {
    return prisma.socialConversa.findFirst({
        where: { id: conversaId, ...(admin ? {} : { socialAccount: { userId } }) },
        include: { socialAccount: { select: { id: true, userId: true, pageId: true, accessToken: true, name: true, nickname: true } } },
    });
}

function erroEmPortugues(e: unknown): string {
    if (e instanceof GraphError) {
        return e.needsReconnect ? "A conexão com a conta expirou. Reconecte a conta em Redes sociais e tente de novo." : `A Meta recusou o envio: ${e.message}`;
    }
    return "Não foi possível enviar a mensagem agora. Tente novamente.";
}

/**
 * Envia um texto ao contato e grava a mensagem. Falha de envio (janela, token, Graph) não lança exceção:
 * a mensagem fica salva como "falhou" e o motivo volta em `erro`, para a tela oferecer nova tentativa.
 * Nunca registra o texto nem o token.
 */
export async function enviarMensagemSocial(opts: { conversaId: string; userId: string; texto: string; admin?: boolean }) {
    const conversa = await buscarConversaAutorizada(opts.conversaId, opts.userId, opts.admin);
    if (!conversa) throw new ConversaNaoEncontrada();

    const agora = new Date();
    let idExterno: string | undefined;
    let erro: string | undefined;
    if (!dentroDaJanela(conversa.ultimaEntradaEm, agora)) {
        erro = "Passaram mais de 24 horas desde a última mensagem do contato; a Meta não permite mais responder por aqui.";
    } else {
        try {
            ({ idExterno } = await enviarTexto({
                pageId: conversa.socialAccount.pageId,
                pageToken: decryptToken(conversa.socialAccount.accessToken),
                contatoId: conversa.contatoId,
                texto: opts.texto,
            }));
        } catch (e) {
            erro = erroEmPortugues(e);
        }
    }

    const base = { conversaId: conversa.id, deMim: true, tipo: "text", conteudo: opts.texto, timestamp: agora };
    let mensagem;
    if (erro || !idExterno) {
        mensagem = await prisma.socialMensagem.create({ data: { ...base, idExterno: `falhou-${randomUUID()}`, status: "falhou" } });
    } else {
        const meta = idExterno;
        // idExterno da Meta: o eco do webhook (is_echo) cai no unique [conversaId, idExterno] e é ignorado.
        try {
            mensagem = await prisma.$transaction(async (tx) => {
                const m = await tx.socialMensagem.create({ data: { ...base, idExterno: meta, status: "enviada" } });
                await tx.socialConversa.update({
                    where: { id: conversa.id },
                    data: { ultimaMensagemEm: agora, ultimaPrevia: opts.texto.slice(0, PREVIA_MAX) },
                });
                return m;
            });
        } catch (e) {
            // o eco chegou antes de gravarmos: a mensagem já existe
            const existente =
                (e as { code?: string }).code === "P2002"
                    ? await prisma.socialMensagem.findUnique({ where: { conversaId_idExterno: { conversaId: conversa.id, idExterno: meta } } })
                    : null;
            if (!existente) {
                // A Meta já entregou: lançar faria o usuário reenviar e duplicar. O eco do webhook grava a mensagem depois.
                logger.error("SocialInbox", `mensagem enviada, mas não gravada (código ${(e as { code?: string }).code ?? "desconhecido"})`);
                return { mensagem: null, erro: "Mensagem enviada, mas ainda não registrada; ela aparecerá em instantes." };
            }
            mensagem = existente;
        }
    }

    global.io?.to(`social:${conversa.socialAccount.userId}`).emit("social.message", { conversaId: conversa.id, mensagemId: mensagem.id });
    return { mensagem, erro };
}
