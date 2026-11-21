import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAuthenticatedUser, isAdmin } from "@/lib/api-auth";

export const dynamic = "force-dynamic";

/** GET /api/social/inbox/conversas — conversas de Instagram e Facebook das contas do usuário (administrador vê todas). */
export async function GET(request: NextRequest) {
    const user = await getAuthenticatedUser(request);
    if (!user) return NextResponse.json({ status: false, message: "Unauthorized" }, { status: 401 });

    const rows = await prisma.socialConversa.findMany({
        where: isAdmin(user.role) ? {} : { socialAccount: { userId: user.id } },
        include: { socialAccount: { select: { name: true, nickname: true } } },
        orderBy: { ultimaMensagemEm: "desc" },
        take: 200,
    });
    const data = rows.map(({ socialAccount, ...c }) => ({ ...c, contaNome: socialAccount.nickname || socialAccount.name }));
    return NextResponse.json({ status: true, data });
}
