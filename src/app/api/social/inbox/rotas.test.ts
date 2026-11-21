import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
    user: null as any,
    conversa: null as any,
    enviar: vi.fn(),
    findMany: vi.fn(async () => [] as unknown[]),
    update: vi.fn(async () => ({})),
}));

vi.mock("@/lib/api-auth", () => ({
    getAuthenticatedUser: async () => h.user,
    isAdmin: (r: string) => r === "SUPERADMIN",
}));
vi.mock("@/lib/prisma", () => ({
    prisma: {
        socialConversa: { findMany: h.findMany, update: h.update },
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
import { GET as detalhe } from "./conversas/[id]/route";

const ctx = { params: Promise.resolve({ id: "c1" }) };
const req = (url: string, corpo?: unknown) =>
    new NextRequest(`http://x${url}`, corpo === undefined ? undefined : { method: "POST", body: JSON.stringify(corpo), headers: { "content-type": "application/json" } });

beforeEach(() => {
    h.user = { id: "u1", role: "OWNER" };
    h.conversa = { id: "c1", userId: "u1", canal: "instagram", contatoNome: "Ana", contatoId: "ig1", ultimaEntradaEm: null, socialAccount: { userId: "u1", name: "Loja", nickname: null, accessToken: "segredo" } };
    h.enviar.mockReset();
    h.findMany.mockClear();
    h.update.mockClear();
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

    it("enviada mas não registrada devolve entregue: true", async () => {
        h.enviar.mockResolvedValue({ mensagem: null, erro: "Mensagem enviada, mas ainda não registrada" });
        const res = await enviar(req("/m", { texto: "oi" }), ctx);
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ status: false, message: "Mensagem enviada, mas ainda não registrada", data: null, entregue: true });
    });

    it("falha de envio devolve 200 com a mensagem falhou e o erro", async () => {
        h.enviar.mockResolvedValue({ mensagem: { id: "m1", status: "falhou" }, erro: "Passaram mais de 24 horas" });
        const res = await enviar(req("/m", { texto: "oi" }), ctx);
        expect(res.status).toBe(200);
        const json = await res.json();
        expect(json).toMatchObject({ status: false, message: "Passaram mais de 24 horas", data: { status: "falhou" } });
        expect(json).not.toHaveProperty("entregue");
    });

    it("lista só as contas do próprio usuário, inclusive para o administrador", async () => {
        h.user = { id: "adm", role: "SUPERADMIN" };
        await listar(req("/api/social/inbox/conversas"));
        expect(h.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { socialAccount: { userId: "adm" } } }));
    });

    it("lida: dono zera naoLidas; administrador em conversa alheia não altera", async () => {
        expect((await lida(req("/l", {}), ctx)).status).toBe(200);
        expect(h.update).toHaveBeenCalledTimes(1);
        h.update.mockClear();
        h.user = { id: "adm", role: "SUPERADMIN" };
        h.conversa = { ...h.conversa, userId: "adm" }; // autorizada pelo mock, mas a conta é do u1
        expect((await lida(req("/l", {}), ctx)).status).toBe(200);
        expect(h.update).not.toHaveBeenCalled();
    });

    it("GET da conversa: 401, 404 para alheia e 200 sem vazar o token", async () => {
        h.user = null;
        expect((await detalhe(req("/c"), ctx)).status).toBe(401);
        h.user = { id: "u2", role: "OWNER" };
        expect((await detalhe(req("/c"), ctx)).status).toBe(404);
        h.user = { id: "u1", role: "OWNER" };
        const res = await detalhe(req("/c"), ctx);
        expect(res.status).toBe(200);
        const json = await res.json();
        expect(json.data).toMatchObject({ id: "c1", canal: "instagram", contatoNome: "Ana", contaNome: "Loja" });
        expect(JSON.stringify(json)).not.toContain("segredo");
    });

    it("400 para 'depois' inválido", async () => {
        expect((await mensagens(req("/m?depois=ontem-ou-hoje"), ctx)).status).toBe(400);
    });
});
