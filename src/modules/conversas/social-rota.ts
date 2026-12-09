import { NextResponse, type NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/api-auth";
import { conversasSocialAtivo } from "./gancho";
import type { UsuarioRef } from "./social-acesso";

/** Porta de entrada das rotas de conversas sociais: flag e login. O acesso por conta é conferido no serviço. */
export async function autorizarSocial(request: NextRequest): Promise<{ usuario: UsuarioRef } | { resposta: NextResponse }> {
    if (!conversasSocialAtivo()) return { resposta: NextResponse.json({ status: false, message: "Recurso desativado." }, { status: 404 }) };
    const user = await getAuthenticatedUser(request);
    if (!user) return { resposta: NextResponse.json({ status: false, message: "Unauthorized" }, { status: 401 }) };
    return { usuario: { id: user.id, role: user.role } };
}

export const naoEncontrada = () => NextResponse.json({ status: false, message: "Conversa não encontrada" }, { status: 404 });

/** Data de cursor da query string; inválida vira undefined. */
export function lerCursor(valor: string | null): Date | undefined {
    if (!valor) return undefined;
    const d = new Date(valor);
    return Number.isNaN(d.getTime()) ? undefined : d;
}

export function lerLimite(valor: string | null): number | undefined {
    const n = Number(valor);
    return valor && Number.isFinite(n) ? n : undefined;
}
