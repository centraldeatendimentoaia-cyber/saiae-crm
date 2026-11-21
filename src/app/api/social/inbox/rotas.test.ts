import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
    user: null as any,
    conversa: null as any,
    enviar: vi.fn(),
}));

vi.mock("@/lib/api-auth", () => ({
    getAuthenticatedUser: async () => h.user,
    isAdmin: (r: string) => r === "SUPERADMIN",
}));
vi.mock("@/lib/prisma", () => ({
    prisma: {
        socialConversa: { findMany: async () => [], update: async () => ({}) },
        socialMensagem: { findMany: async () => [] },
    },
}));
vi.mock("@/modules/social/inbox/enviar", () => {
    class ConversaNaoEncontrada extends Error {}
    return {
        ConversaNaoEncontrada,
        buscarConversaAutorizada: async (_id: string, userId: string) => (h.conversa && h.conversa.userId === userId ? h.conversa : null),
        enviarMensagemSocial: h.enviar,
    };
});

import { GET as listar } from "./conversas/route";
import { GET as mensagens, POST as enviar } from "./conversas/[id]/mensagens/route";
import { POST as lida } from "./conversas/[id]/lida/route";

const ctx = { params: Promise.resolve({ id: "c1" }) };
const req = (url: string, corpo?: unknown) =>
    new NextRequest(`http://x${url}`, corpo === undefined ? undefined : { method: "POST", body: JSON.stringify(corpo), headers: { "content-type": "application/json" } });

beforeEach(() => {
    h.user = { id: "u1", role: "OWNER" };
    h.conversa = { id: "c1", userId: "u1" };
    h.enviar.mockReset();
});

describe("rotas da inbox social", () => {
    it("401 sem login em todas", async () => {
        h.user = null;
        expect((await listar(req("/api/social/inbox/conversas"))).status).toBe(401);
        expect((await mensagens(req("/m"), ctx)).status).toBe(401);
        expect((await enviar(req("/m", { texto: "oi" }), ctx)).status).toBe(401);
        expect((await lida(req("/l", {}), ctx)).status).toBe(401);
    });

    it("404 para conversa de outro usuário", async () => {
        h.user = { id: "u2", role: "OWNER" };
        expect((await mensagens(req("/m"), ctx)).status).toBe(404);
        expect((await lida(req("/l", {}), ctx)).status).toBe(404);
    });

    it("POST com erro de acesso do módulo vira 404", async () => {
        const { ConversaNaoEncontrada } = await import("@/modules/social/inbox/enviar");
        h.enviar.mockRejectedValue(new ConversaNaoEncontrada());
        expect((await enviar(req("/m", { texto: "oi" }), ctx)).status).toBe(404);
    });

    it("400 para texto vazio, longo demais ou corpo ausente", async () => {
        expect((await enviar(req("/m", { texto: "   " }), ctx)).status).toBe(400);
        expect((await enviar(req("/m", { texto: "a".repeat(2001) }), ctx)).status).toBe(400);
        expect((await enviar(new NextRequest("http://x/m", { method: "POST" }), ctx)).status).toBe(400);
        expect(h.enviar).not.toHaveBeenCalled();
    });

    it("falha de envio devolve 200 com a mensagem falhou e o erro", async () => {
        h.enviar.mockResolvedValue({ mensagem: { id: "m1", status: "falhou" }, erro: "Passaram mais de 24 horas" });
        const res = await enviar(req("/m", { texto: "oi" }), ctx);
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ status: false, message: "Passaram mais de 24 horas", data: { status: "falhou" } });
    });

    it("400 para 'depois' inválido", async () => {
        expect((await mensagens(req("/m?depois=ontem-ou-hoje"), ctx)).status).toBe(400);
    });
});
