import { prisma } from "@/lib/prisma";
import { sendMail } from "@/lib/mailer";
import { logger } from "@/lib/logger";

/**
 * Sessão que caiu e não vai voltar sozinha de imediato (logout ou reconexões esgotadas): avisa o dono da sessão e os
 * superadministradores no painel e por e-mail. Um aviso por queda: só avisa de novo depois que a sessão reconectar.
 */
const avisadas = new Set<string>(); // em memória: um reinício do servidor pode repetir o aviso uma vez

export function quedaResolvida(sessionId: string): void {
    avisadas.delete(sessionId);
}

export async function alertarQueda(sessionId: string, precisaQr: boolean): Promise<void> {
    if (avisadas.has(sessionId)) return;
    avisadas.add(sessionId);
    try {
        const sessao = await prisma.session.findUnique({ where: { sessionId }, select: { name: true, userId: true } });
        if (!sessao) return;
        const usuarios = await prisma.user.findMany({ where: { OR: [{ id: sessao.userId }, { role: "SUPERADMIN" }] }, select: { id: true, email: true } });
        const titulo = "WhatsApp desconectado";
        const texto = precisaQr
            ? `A sessão "${sessao.name}" (${sessionId}) foi desconectada pelo WhatsApp. Abra Sessões no painel e leia o QR Code novamente.`
            : `A sessão "${sessao.name}" (${sessionId}) parou de reconectar. Confira em Sessões no painel se ela voltou; se não, reinicie.`;
        await prisma.notification.createMany({ data: usuarios.map((u) => ({ userId: u.id, type: "WARNING", title: titulo, message: texto })) });
        const html = `<p>${texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>`;
        for (const u of usuarios) await sendMail({ to: u.email, subject: titulo, text: texto, html });
    } catch (e) {
        avisadas.delete(sessionId); // não conseguiu avisar: a próxima queda tenta de novo
        logger.warn("AlertaQueda", `não consegui avisar a queda: ${(e as { name?: string })?.name ?? "erro"}`);
    }
}
