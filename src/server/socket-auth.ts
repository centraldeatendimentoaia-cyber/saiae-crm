import { decode } from "@auth/core/jwt";
import { canAccessSession } from "@/lib/api-auth";

const NOMES_COOKIE = ["__Secure-authjs.session-token", "authjs.session-token"];

function lerCookie(cabecalho: string, nome: string): string | undefined {
    for (const parte of cabecalho.split(";")) {
        const i = parte.indexOf("=");
        if (i > 0 && parte.slice(0, i).trim() === nome) return parte.slice(i + 1).trim();
    }
    return undefined;
}

/** Decodifica o JWT de sessão do NextAuth a partir do cookie do handshake. Retorna null se ausente ou inválido. */
export async function autenticarSocket(cookieHeader: string | undefined): Promise<{ userId: string; role: string } | null> {
    const secret = process.env.AUTH_SECRET;
    if (!cookieHeader || !secret) return null;
    for (const nome of NOMES_COOKIE) {
        const valor = lerCookie(cookieHeader, nome);
        if (!valor) continue;
        try {
            // No Auth.js v5 o salt do JWT é o próprio nome do cookie.
            const token = await decode({ token: decodeURIComponent(valor), secret, salt: nome });
            if (token?.id) return { userId: String(token.id), role: String(token.role ?? "") };
        } catch {
            // token inválido: tenta o próximo nome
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
