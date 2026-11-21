import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getAuthenticatedUser, isAdmin } from "@/lib/api-auth";
import { lerCorpo } from "@/lib/validate";
import { buscarConversaAutorizada, ConversaNaoEncontrada, enviarMensagemSocial } from "@/modules/social/inbox/enviar";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const naoEncontrada = () => NextResponse.json({ status: false, message: "Not found" }, { status: 404 });
const corpo = z.object({ texto: z.string().trim().min(1, "Escreva uma mensagem.").max(2000, "A mensagem pode ter no máximo 2000 caracteres.") });

/** GET ?depois=<ISO> — mensagens em ordem cronológica; com `depois`, só as posteriores (catch-up). */
export async function GET(request: NextRequest, { params }: Ctx) {
    const user = await getAuthenticatedUser(request);
    if (!user) return NextResponse.json({ status: false, message: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    if (!(await buscarConversaAutorizada(id, user.id, isAdmin(user.role)))) return naoEncontrada();

    const depoisBruto = request.nextUrl.searchParams.get("depois");
    const depois = depoisBruto ? new Date(depoisBruto) : null;
    if (depois && Number.isNaN(depois.getTime())) return NextResponse.json({ status: false, message: "Data inválida em 'depois'." }, { status: 400 });

    const rows = await prisma.socialMensagem.findMany({
        where: { conversaId: id, ...(depois ? { timestamp: { gt: depois } } : {}) },
        orderBy: { timestamp: depois ? "asc" : "desc" },
        take: 200,
    });
    return NextResponse.json({ status: true, data: depois ? rows : rows.reverse() });
}

/** POST { texto } — envia pela Meta. Falha de envio volta 200 com a mensagem "falhou" e o motivo em `message`; enviada mas não registrada volta `entregue: true`. */
export async function POST(request: NextRequest, { params }: Ctx) {
    const user = await getAuthenticatedUser(request);
    if (!user) return NextResponse.json({ status: false, message: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const lido = await lerCorpo(request, corpo);
    if (!lido.ok) return lido.response;

    try {
        const { mensagem, erro } = await enviarMensagemSocial({ conversaId: id, userId: user.id, texto: lido.data.texto, admin: isAdmin(user.role) });
        // Sem mensagem com erro = a Meta entregou, mas não gravamos: `entregue` evita que a tela trate como falha e duplique no reenvio.
        return NextResponse.json({ status: !erro, message: erro, data: mensagem, ...(!mensagem && erro ? { entregue: true } : {}) });
    } catch (e) {
        if (e instanceof ConversaNaoEncontrada) return naoEncontrada();
        throw e;
    }
}
