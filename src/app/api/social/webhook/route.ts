import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import { safeEqual } from "@/lib/whatsapp-webhook";
import { gravarEvento } from "@/modules/social/inbox/ingest";
import { extrairEventos, verificarAssinatura } from "@/modules/social/inbox/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 1_000_000;
const TAG = "SocialWebhook";

/**
 * Webhook de mensagens do Instagram e da Página (Meta). Rota pública (liberada em src/proxy.ts): a proteção é o token
 * de verificação (GET) e a assinatura HMAC do corpo (POST). Nunca registra conteúdo de mensagem.
 * Variáveis: SOCIAL_META_WEBHOOK_VERIFY_TOKEN e SOCIAL_META_APP_SECRET.
 */
export async function GET(request: NextRequest) {
    const esperado = process.env.SOCIAL_META_WEBHOOK_VERIFY_TOKEN;
    const q = request.nextUrl.searchParams;
    const token = q.get("hub.verify_token");
    const challenge = q.get("hub.challenge");
    if (esperado && q.get("hub.mode") === "subscribe" && token && challenge && challenge.length <= 200 && safeEqual(token, esperado)) {
        return new NextResponse(challenge, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" } });
    }
    logger.warn(TAG, "verificação recusada");
    return new NextResponse("Forbidden", { status: 403 });
}

export async function POST(request: NextRequest) {
    const segredo = process.env.SOCIAL_META_APP_SECRET;
    if (!segredo) {
        logger.error(TAG, "SOCIAL_META_APP_SECRET não configurada");
        return NextResponse.json({ error: "Webhook não configurado" }, { status: 503 });
    }
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
        return NextResponse.json({ error: "Corpo grande demais" }, { status: 413 });
    }
    const bruto = Buffer.from(await request.arrayBuffer());
    if (bruto.length > MAX_BODY_BYTES) return NextResponse.json({ error: "Corpo grande demais" }, { status: 413 });

    if (!verificarAssinatura(bruto, request.headers.get("x-hub-signature-256"), segredo)) {
        logger.warn(TAG, "assinatura inválida");
        return NextResponse.json({ error: "Assinatura inválida" }, { status: 401 });
    }

    let payload: unknown;
    try {
        payload = JSON.parse(bruto.toString("utf8"));
    } catch {
        return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
    }

    // Falha em um evento não vira erro para a Meta (ela reentregaria o lote inteiro; a gravação é idempotente).
    for (const evento of extrairEventos(payload)) {
        try {
            const r = await gravarEvento(evento);
            if (r?.nova) global.io?.to(`social:${r.userId}`).emit("social.message", { conversaId: r.conversaId, mensagemId: r.mensagemId });
        } catch (err) {
            logger.error(TAG, `falha ao gravar evento: ${err instanceof Error ? err.message : "erro"}`);
        }
    }
    return NextResponse.json({ received: true });
}
