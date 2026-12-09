import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { marcarSocialLida } from "@/modules/conversas/social-lista";
import { autorizarSocial, naoEncontrada } from "@/modules/conversas/social-rota";

/** POST /api/conversas-sociais/:id/lida: zera as não lidas ao abrir a conversa. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const a = await autorizarSocial(request);
    if ("resposta" in a) return a.resposta;
    const { id } = await params;
    return (await marcarSocialLida(prisma, a.usuario, id)) ? NextResponse.json({ status: true }) : naoEncontrada();
}
