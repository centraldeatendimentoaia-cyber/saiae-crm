import { verifyMetaSignature } from "@/lib/whatsapp-webhook";
import type { EventoMensagem } from "./ingest";

/** Valida o X-Hub-Signature-256 (HMAC-SHA256 do corpo bruto, comparação em tempo constante). */
export const verificarAssinatura = (corpoBruto: string | Buffer, cabecalho: string | null, segredo: string): boolean =>
    verifyMetaSignature(Buffer.isBuffer(corpoBruto) ? corpoBruto : Buffer.from(corpoBruto, "utf8"), cabecalho, segredo);

interface Msg {
    sender?: { id?: string };
    recipient?: { id?: string };
    timestamp?: number;
    message?: { mid?: string; text?: string; is_echo?: boolean; attachments?: { type?: string; payload?: { url?: string } }[] };
}

/** Converte o payload da Meta (Messenger ou Instagram) em eventos de mensagem; ignora entrega, leitura e anexos que não são imagem. */
export function extrairEventos(payload: unknown): EventoMensagem[] {
    const p = payload as { object?: string; entry?: { id?: string; messaging?: Msg[] }[] } | null;
    if (!p || (p.object !== "page" && p.object !== "instagram") || !Array.isArray(p.entry)) return [];
    const eventos: EventoMensagem[] = [];
    for (const entry of p.entry) {
        for (const m of Array.isArray(entry?.messaging) ? entry.messaging : []) {
            const msg = m?.message;
            if (!msg?.mid) continue;
            const eco = msg.is_echo === true;
            const contatoId = eco ? m.recipient?.id : m.sender?.id;
            const texto = msg.text || undefined;
            const mediaUrl = msg.attachments?.find((a) => a.type === "image")?.payload?.url;
            if (!contatoId || !entry.id || (!texto && !mediaUrl)) continue;
            eventos.push({ pageOuIgId: entry.id, contatoId, idExterno: msg.mid, texto, mediaUrl, eco, timestamp: new Date(m.timestamp ?? Date.now()) });
        }
    }
    return eventos;
}
