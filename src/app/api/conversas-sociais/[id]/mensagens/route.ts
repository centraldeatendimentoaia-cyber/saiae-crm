import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { listarMensagensSociais } from "@/modules/conversas/social-lista";
import { autorizarSocial, lerCursor, lerLimite, naoEncontrada } from "@/modules/conversas/social-rota";

export const dynamic = "force-dynamic";

/** GET /api/conversas-sociais/:id/mensagens?antes=&limite= */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const a = await autorizarSocial(request);
    if ("resposta" in a) return a.resposta;
    const { id } = await params;
    const p = request.nextUrl.searchParams;
    const dados = await listarMensagensSociais(prisma, a.usuario, id, { antes: lerCursor(p.get("antes")), limite: lerLimite(p.get("limite")) });
    return dados ? NextResponse.json({ status: true, data: dados }) : naoEncontrada();
}
