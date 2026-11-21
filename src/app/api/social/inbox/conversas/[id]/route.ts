import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, isAdmin } from "@/lib/api-auth";
import { buscarConversaAutorizada } from "@/modules/social/inbox/enviar";

export const dynamic = "force-dynamic";

/** GET — metadados de uma conversa (mesma autorização do envio; conversa alheia vira 404). Nunca devolve o token da conta. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const user = await getAuthenticatedUser(request);
    if (!user) return NextResponse.json({ status: false, message: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const c = await buscarConversaAutorizada(id, user.id, isAdmin(user.role));
    if (!c) return NextResponse.json({ status: false, message: "Not found" }, { status: 404 });
    const { socialAccount, canal, contatoNome, contatoId, ultimaEntradaEm, ultimaMensagemEm, naoLidas } = c;
    return NextResponse.json({
        status: true,
        data: { id: c.id, canal, contatoNome, contatoId, ultimaEntradaEm, ultimaMensagemEm, naoLidas, contaNome: socialAccount.nickname || socialAccount.name },
    });
}
