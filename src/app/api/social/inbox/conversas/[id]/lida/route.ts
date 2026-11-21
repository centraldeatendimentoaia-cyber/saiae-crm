import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAuthenticatedUser, isAdmin } from "@/lib/api-auth";
import { buscarConversaAutorizada } from "@/modules/social/inbox/enviar";

/** POST — marca a conversa como lida (zera naoLidas). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const user = await getAuthenticatedUser(request);
    if (!user) return NextResponse.json({ status: false, message: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    if (!(await buscarConversaAutorizada(id, user.id, isAdmin(user.role)))) return NextResponse.json({ status: false, message: "Not found" }, { status: 404 });
    await prisma.socialConversa.update({ where: { id }, data: { naoLidas: 0 } });
    return NextResponse.json({ status: true });
}
