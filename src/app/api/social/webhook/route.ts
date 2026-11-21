import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import { safeEqual } from "@/lib/whatsapp-webhook";
import { gravarEventoParaContas } from "@/modules/social/inbox/ingest";
import { erroTransitorio, extrairEventos, verificarAssinatura } from "@/modules/social/inbox/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 1_000_000;
/** Passado esse tempo desde o início do POST, não busca mais perfis (a Meta desiste de esperar em ~20 s). */
const ORCAMENTO_PERFIL_MS = 8000;
const TAG = "SocialWebhook";

/** Lê o corpo contando bytes e aborta ao passar do limite (não confia em Content-Length). Devolve null se estourou. */
async function lerCorpoLimitado(request: NextRequest): Promise<Buffer | null> {
    const leitor = request.body?.getReader();
    if (!leitor) return Buffer.alloc(0);
    const partes: Uint8Array[] = [];
    let total = 0;
    for (;;) {
        const { done, value } = await leitor.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_BODY_BYTES) {
            await leitor.cancel().catch(() => {});
            return null;
        }
        partes.push(value);
    }
    return Buffer.concat(partes);
}

/**
 * Webhook de mensagens do Instagram e da Página (Meta). Rota pública (liberada em src/proxy.ts): a proteção é o token
 * de verificação (GET) e a assinatura HMAC do corpo (POST). Nunca registra conteúdo de mensagem.
 * Variáveis: SOCIAL_META_WEBHOOK_VERIFY_TOKEN e SOCIAL_META_APP_SECRET.
 */
export async function GET(request: NextRequest) {
    const esperado = process.env.SOCIAL_META_WEBHOOK_VERIFY_TOKEN?.trim();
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
    const segredo = process.env.SOCIAL_META_APP_SECRET?.trim();
    if (!segredo) {
        logger.error(TAG, "SOCIAL_META_APP_SECRET não configurada");
        return NextResponse.json({ error: "Webhook não configurado" }, { status: 503 });
    }
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
        return NextResponse.json({ error: "Corpo grande demais" }, { status: 413 });
    }
    const bruto = await lerCorpoLimitado(request);
    if (!bruto) return NextResponse.json({ error: "Corpo grande demais" }, { status: 413 });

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

    // Payload malformado com assinatura válida: a Meta não deve reentregar.
    let eventos: ReturnType<typeof extrairEventos>;
    try {
        eventos = extrairEventos(payload);
    } catch (err) {
        logger.error(TAG, `payload não interpretável (${err instanceof Error ? err.name : "erro"})`);
        return NextResponse.json({ received: true });
    }

    // Processa o lote todo. Erro transitório (banco fora, timeout) vira 500 ao final para a Meta reenviar; a gravação é
    // idempotente, então os já gravados não duplicam. Qualquer outro erro é determinístico (reenviar não adianta): só loga e descarta.
    // Nunca loga err.message: pode conter o texto da mensagem do usuário.
    let transitorio = false;
    const inicio = Date.now();
    const registrarErro = (err: unknown) => {
        const retry = erroTransitorio(err);
        if (retry) transitorio = true;
        logger.error(TAG, `falha ao gravar evento (${retry ? "nova tentativa" : "descartado"}): ${err instanceof Error ? err.name : "erro"} ${(err as { code?: string })?.code ?? ""}`.trim());
    };
    for (const evento of eventos) {
        try {
            const { resultados, erros } = await gravarEventoParaContas(evento, { pularPerfil: () => Date.now() - inicio > ORCAMENTO_PERFIL_MS });
            // Erros primeiro: uma exceção no emit não pode perder o 500 de um erro transitório.
            for (const err of erros) registrarErro(err);
            for (const r of resultados) if (r.nova) global.io?.to(`social:${r.userId}`).emit("social.message", { conversaId: r.conversaId, mensagemId: r.mensagemId });
        } catch (err) {
            registrarErro(err);
        }
    }
    if (transitorio) return NextResponse.json({ error: "retry" }, { status: 500 });
    return NextResponse.json({ received: true });
}
