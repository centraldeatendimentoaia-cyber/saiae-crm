import { Prisma } from "@prisma/client";
import { verifyMetaSignature } from "@/lib/whatsapp-webhook";
import type { EventoMensagem } from "./ingest";

/** Valida o X-Hub-Signature-256 (HMAC-SHA256 do corpo bruto, comparação em tempo constante). */
export const verificarAssinatura = (corpoBruto: string | Buffer, cabecalho: string | null, segredo: string): boolean =>
    verifyMetaSignature(Buffer.isBuffer(corpoBruto) ? corpoBruto : Buffer.from(corpoBruto, "utf8"), cabecalho, segredo);

type Anexo = { type?: string; payload?: { url?: string } };

/** Timestamp da Meta em ms; qualquer valor que não vire data válida usa o momento atual. */
function dataDoEvento(valor: unknown): Date {
    const d = typeof valor === "number" ? new Date(valor) : null;
    return d && !Number.isNaN(d.getTime()) ? d : new Date();
}

interface Msg {
    sender?: { id?: string };
    recipient?: { id?: string };
    timestamp?: unknown;
    message?: { mid?: string; text?: string; is_echo?: boolean; attachments?: unknown };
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
            const anexos = Array.isArray(msg.attachments) ? (msg.attachments as Anexo[]) : [];
            const mediaUrl = anexos.find((a) => a?.type === "image")?.payload?.url;
            if (!contatoId || !entry.id || (!texto && !mediaUrl)) continue;
            eventos.push({ pageOuIgId: entry.id, contatoId, idExterno: msg.mid, texto, mediaUrl, eco, timestamp: dataDoEvento(m.timestamp), objeto: p.object });
        }
    }
    return eventos;
}

const CODIGOS_TRANSITORIOS = new Set(["P1001", "P1002", "P1008", "P1017", "P2024", "P2034"]);

/**
 * Só falha de infraestrutura (banco fora, timeout, conexão esgotada, conflito de transação) merece reentrega da Meta.
 * Qualquer outro erro é determinístico: reentregar daria o mesmo erro para sempre e a Meta poderia desativar a assinatura.
 */
export function erroTransitorio(err: unknown): boolean {
    if (err instanceof Prisma.PrismaClientInitializationError || err instanceof Prisma.PrismaClientRustPanicError) return true;
    return err instanceof Prisma.PrismaClientKnownRequestError && CODIGOS_TRANSITORIOS.has(err.code);
}
