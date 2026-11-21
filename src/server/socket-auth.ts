import { decode } from "next-auth/jwt";
import { prisma } from "@/lib/prisma";
import { canAccessSession } from "@/lib/api-auth";

const NOMES_COOKIE = ["__Secure-authjs.session-token", "authjs.session-token"];

function lerCookie(cabecalho: string, nome: string): string | undefined {
    for (const parte of cabecalho.split(";")) {
        const i = parte.indexOf("=");
        if (i > 0 && parte.slice(0, i).trim() === nome) return parte.slice(i + 1).trim();
    }
    return undefined;
}

/** Decodifica o JWT de sessão do NextAuth a partir do cookie do handshake e confere o usuário no banco (o role vem de lá). Retorna null se ausente, inválido ou usuário inexistente. */
export async function autenticarSocket(cookieHeader: string | undefined): Promise<{ userId: string; role: string } | null> {
    const secret = process.env.AUTH_SECRET;
    if (!cookieHeader || !secret) return null;
    for (const nome of NOMES_COOKIE) {
        const valor = lerCookie(cookieHeader, nome);
        if (!valor) continue;
        try {
            // No Auth.js v5 o salt do JWT é o próprio nome do cookie.
            const token = await decode({ token: decodeURIComponent(valor), secret, salt: nome });
            if (!token?.id) continue;
            const usuario = await prisma.user.findUnique({ where: { id: String(token.id) }, select: { role: true } });
            return usuario ? { userId: String(token.id), role: String(usuario.role) } : null;
        } catch {
            // token inválido ou banco indisponível: tenta o próximo nome (no fim, nega)
        }
    }
    return null;
}

/** Salas `user:`/`social:` só do próprio usuário; qualquer outra é sessão WhatsApp e segue canAccessSession. */
export async function podeEntrarNaSala(user: { userId: string; role: string }, sala: string): Promise<boolean> {
    if (typeof sala !== "string" || !sala) return false;
    for (const prefixo of ["user:", "social:"]) {
        if (sala.startsWith(prefixo)) return sala === `${prefixo}${user.userId}`;
    }
    return canAccessSession(user.userId, user.role, sala);
}
