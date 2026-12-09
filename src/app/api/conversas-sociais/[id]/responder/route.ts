import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { lerObjetoOpcional } from "@/lib/validate";
import { decryptToken } from "@/modules/social/crypto";
import { enviarTextoSocial, responderSocial } from "@/modules/conversas/social-envio";
import { autorizarSocial } from "@/modules/conversas/social-rota";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({ texto: z.string().trim().min(1, "Escreva a mensagem").max(2000, "Mensagem longa demais") });

/** POST /api/conversas-sociais/:id/responder { texto }: envia a resposta pela Meta (janela de 24 h e opt-out conferidos). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const a = await autorizarSocial(request);
    if ("resposta" in a) return a.resposta;
    const lido = await lerObjetoOpcional(request);
    if (!lido.ok) return lido.response;
    const parsed = corpoSchema.safeParse(lido.data);
    if (!parsed.success) return NextResponse.json({ status: false, message: parsed.error.issues[0]?.message ?? "Dados inválidos" }, { status: 400 });
    const { id } = await params;
    const r = await responderSocial({ db: prisma, enviar: enviarTextoSocial, descriptografar: decryptToken, agoraMs: () => Date.now() }, a.usuario, id, parsed.data.texto);
    return r.ok
        ? NextResponse.json({ status: true, data: r.mensagem }, { status: 201 })
        : NextResponse.json({ status: false, message: r.mensagem, motivo: r.motivo }, { status: r.status });
}
