import { describe, expect, it } from "vitest";
import type { ConversaDb } from "./armazenamento";
import { copiarConversas, type ChatParaCopiar, type PaginaDeChats } from "./copiar";

const TEL = "5561999990000@s.whatsapp.net";
const chat = (jid: string, min: number, extra: Partial<ChatParaCopiar> = {}): ChatParaCopiar => ({
    jid, unread: 0, lastMessage: { content: "oi", timestamp: new Date(Date.UTC(2026, 11, 8, 12, min)).toISOString(), type: "TEXT", fromMe: false }, ...extra,
});

function dbFalso() {
    const criadas: Record<string, unknown>[] = [];
    const atualizadas: Record<string, unknown>[] = [];
    const db = {
        conversa: {
            findUnique: async ({ where }: { where: { sessionId_chaveExterna: { chaveExterna: string } } }) =>
                criadas.some((c) => c.chaveExterna === where.sessionId_chaveExterna.chaveExterna) ? { id: "x" } : null,
            create: async ({ data }: { data: Record<string, unknown> }) => {
                if (criadas.some((c) => c.chaveExterna === data.chaveExterna)) throw Object.assign(new Error("dup"), { code: "P2002" });
                criadas.push(data);
            },
            updateMany: async ({ data }: { data: Record<string, unknown> }) => { atualizadas.push(data); return { count: 1 }; },
        },
    } as unknown as ConversaDb;
    return { db, criadas, atualizadas };
}

const paginas = (...ps: PaginaDeChats[]) => { let i = 0; return async () => ps[Math.min(i++, ps.length - 1)]; };

describe("copiarConversas", () => {
    it("simulação conta e não grava", async () => {
        const { db, criadas } = dbFalso();
        const r = await copiarConversas(paginas({ chats: [chat(TEL, 1), chat("b@s.whatsapp.net", 2)], hasMore: false, proximoCursor: null }), db, "s1", false);
        expect(r).toEqual({ lidas: 2, gravadas: 0 });
        expect(criadas).toHaveLength(0);
    });
    it("aplicar percorre todas as páginas e grava direção, não lidas e texto", async () => {
        const { db, criadas } = dbFalso();
        const lerPagina = paginas(
            { chats: [chat(TEL, 9, { unread: 4 })], hasMore: true, proximoCursor: "c1" },
            { chats: [chat("b@s.whatsapp.net", 1, { lastMessage: { content: null, timestamp: "2026-12-08T12:01:00.000Z", type: "AUDIO", fromMe: true } })], hasMore: false, proximoCursor: null },
        );
        const r = await copiarConversas(lerPagina, db, "s1", true);
        expect(r).toEqual({ lidas: 2, gravadas: 2 });
        expect(criadas[0]).toMatchObject({ canal: "whatsapp", sessionId: "s1", chaveExterna: TEL, naoLidas: 4, ultimaDirecao: "in", ultimaTexto: "oi" });
        expect(criadas[1]).toMatchObject({ ultimaTipo: "AUDIO", ultimaTexto: null, ultimaDirecao: "out" });
    });
    it("rodar de novo atualiza em vez de duplicar", async () => {
        const { db, criadas, atualizadas } = dbFalso();
        const pagina: PaginaDeChats = { chats: [chat(TEL, 1)], hasMore: false, proximoCursor: null };
        await copiarConversas(paginas(pagina), db, "s1", true);
        await copiarConversas(paginas(pagina), db, "s1", true);
        expect(criadas).toHaveLength(1);
        expect(atualizadas).toHaveLength(1);
    });
    it("cursor repetido ou sem próximo cursor encerra o laço em vez de rodar para sempre", async () => {
        const { db } = dbFalso();
        const sempre: PaginaDeChats = { chats: [chat(TEL, 1)], hasMore: true, proximoCursor: "igual" };
        const r = await copiarConversas(async () => sempre, db, "s1", false);
        expect(r.lidas).toBe(2); // 1ª página + 2ª com o mesmo cursor, e para
        const r2 = await copiarConversas(async () => ({ ...sempre, proximoCursor: null }), db, "s1", false);
        expect(r2.lidas).toBe(1);
    });
});
