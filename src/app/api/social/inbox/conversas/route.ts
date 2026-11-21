import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAuthenticatedUser } from "@/lib/api-auth";

export const dynamic = "force-dynamic";

/** GET /api/social/inbox/conversas — conversas de Instagram e Facebook das contas do usuário (inclusive para administrador: a lista é só do próprio usuário). */
export async function GET(request: NextRequest) {
    const user = await getAuthenticatedUser(request);
    if (!user) return NextResponse.json({ status: false, message: "Unauthorized" }, { status: 401 });

    const rows = await prisma.socialConversa.findMany({
        where: { socialAccount: { userId: user.id } },
        include: { socialAccount: { select: { name: true, nickname: true } } },
        orderBy: { ultimaMensagemEm: "desc" },
        take: 200,
    });
    const data = rows.map(({ socialAccount, ...c }) => ({ ...c, contaNome: socialAccount.nickname || socialAccount.name }));
    return NextResponse.json({ status: true, data });
}
