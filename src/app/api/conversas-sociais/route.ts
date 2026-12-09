import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { listarConversasSociais } from "@/modules/conversas/social-lista";
import { autorizarSocial, lerCursor, lerLimite } from "@/modules/conversas/social-rota";

export const dynamic = "force-dynamic";

/** GET /api/conversas-sociais?contaId=&antes=&limite=: conversas de Instagram/Messenger das contas que o usuário vê. */
export async function GET(request: NextRequest) {
    const a = await autorizarSocial(request);
    if ("resposta" in a) return a.resposta;
    const p = request.nextUrl.searchParams;
    const dados = await listarConversasSociais(prisma, a.usuario, { contaId: p.get("contaId") || undefined, antes: lerCursor(p.get("antes")), limite: lerLimite(p.get("limite")) });
    return NextResponse.json({ status: true, data: dados });
}
