import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ ordem: [] as string[], falhaPausa: false }));
vi.mock("@/lib/prisma", () => ({ prisma: { session: { findUnique: vi.fn(async () => ({ id: "db-1" })) } } }));
vi.mock("@/lib/server-action-auth", () => ({ getAuthenticatedUserForAction: vi.fn(async () => ({ id: "u1", role: "OWNER" })) }));
vi.mock("@/lib/api-auth", () => ({ canAccessSession: vi.fn(async () => true) }));
vi.mock("@/modules/agente-salao/assumir", () => ({
    registrarRespostaDaEquipe: vi.fn(async (s: string, jids: string[]) => {
        if (h.falhaPausa) throw new Error("banco fora");
        h.ordem.push(`pausa ${s} ${jids.join(",")}`);
    }),
}));
vi.mock("@/modules/whatsapp/chat.service", () => ({
    ChatService: {
        jidsEquivalentes: vi.fn(async (_id: string, jid: string) => [jid, "99@lid"]),
        sendTextMessage: vi.fn(async () => { h.ordem.push("envio texto"); return { key: { id: "k1" } }; }),
        sendMediaMessage: vi.fn(async () => { h.ordem.push("envio midia"); }),
    },
}));

import { sendChatMessage, sendMediaMessage } from "./actions";

const JID = "5561999990001@s.whatsapp.net";
const midia = () => {
    const f = new FormData();
    f.set("sessionId", "s1");
    f.set("jid", JID);
    f.set("type", "image");
    f.set("file", new File(["x"], "x.png", { type: "image/png" }));
    return f;
};

beforeEach(() => { h.ordem = []; h.falhaPausa = false; });

describe("envio pela tela de conversa pausa a IA", () => {
    it("texto e mídia: pausa os dois endereços antes de enviar", async () => {
        await sendChatMessage("s1", JID, "oi");
        await sendMediaMessage(midia());
        expect(h.ordem).toEqual([`pausa s1 ${JID},99@lid`, "envio texto", `pausa s1 ${JID},99@lid`, "envio midia"]);
    });
    it("se não der para pausar, a mensagem não sai", async () => {
        h.falhaPausa = true;
        await expect(sendChatMessage("s1", JID, "oi")).rejects.toThrow("Falha ao enviar");
        await expect(sendMediaMessage(midia())).rejects.toThrow("Falha ao enviar");
        expect(h.ordem).toEqual([]);
    });
});
