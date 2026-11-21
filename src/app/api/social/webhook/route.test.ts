import { createHmac } from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ gravar: vi.fn(), emit: vi.fn() }));
vi.mock("@/modules/social/inbox/ingest", () => ({ gravarEventoParaContas: h.gravar }));

import { GET, POST } from "./route";
import { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";

const SEG = "segredo-app";
const corpo = JSON.stringify({
    object: "page",
    entry: [{ id: "PG1", messaging: [{ sender: { id: "C1" }, recipient: { id: "PG1" }, timestamp: 1700000000000, message: { mid: "m1", text: "oi" } }] }],
});
const assina = (c: string) => "sha256=" + createHmac("sha256", SEG).update(c).digest("hex");
const post = (c: string, sig?: string) =>
    POST(new NextRequest("http://x/api/social/webhook", { method: "POST", body: c, headers: sig ? { "x-hub-signature-256": sig } : {} }));

beforeEach(() => {
    vi.clearAllMocks();
    process.env.SOCIAL_META_APP_SECRET = SEG;
    process.env.SOCIAL_META_WEBHOOK_VERIFY_TOKEN = "tok";
    (globalThis as unknown as { io?: unknown }).io = { to: vi.fn(() => ({ emit: h.emit })) };
});

describe("GET /api/social/webhook", () => {
    const get = (q: string) => GET(new NextRequest(`http://x/api/social/webhook?${q}`));
    it("token correto devolve o challenge", async () => {
        const r = await get("hub.mode=subscribe&hub.verify_token=tok&hub.challenge=abc");
        expect(r.status).toBe(200);
        expect(await r.text()).toBe("abc");
    });
    it("token errado dá 403", async () => {
        expect((await get("hub.mode=subscribe&hub.verify_token=errado&hub.challenge=abc")).status).toBe(403);
    });
});

describe("POST /api/social/webhook", () => {
    it("sem assinatura: 401 e nada gravado", async () => {
        expect((await post(corpo)).status).toBe(401);
        expect(h.gravar).not.toHaveBeenCalled();
    });
    it("assinatura de outro corpo: 401", async () => {
        expect((await post(corpo, assina("outro"))).status).toBe(401);
        expect(h.gravar).not.toHaveBeenCalled();
    });
    it("válido grava e emite social.message para a sala do usuário", async () => {
        h.gravar.mockResolvedValue({ resultados: [{ conversaId: "cv", mensagemId: "mg", nova: true, userId: "u1" }], erros: [] });
        expect((await post(corpo, assina(corpo))).status).toBe(200);
        expect(h.gravar).toHaveBeenCalledWith(expect.objectContaining({ pageOuIgId: "PG1", contatoId: "C1", idExterno: "m1" }), expect.objectContaining({ pularPerfil: expect.any(Function) }));
        expect(((globalThis as unknown) as { io: { to: ReturnType<typeof vi.fn> } }).io.to).toHaveBeenCalledWith("social:u1");
        expect(h.emit).toHaveBeenCalledWith("social.message", { conversaId: "cv", mensagemId: "mg" });
    });
    it("reentrega (nova: false) não emite", async () => {
        h.gravar.mockResolvedValue({ resultados: [{ conversaId: "cv", mensagemId: "mg", nova: false, userId: "u1" }], erros: [] });
        expect((await post(corpo, assina(corpo))).status).toBe(200);
        expect(h.emit).not.toHaveBeenCalled();
    });
    it("vários usuários na mesma conta: emite para a sala de cada um", async () => {
        h.gravar.mockResolvedValue({ resultados: [{ conversaId: "c1", mensagemId: "m1", nova: true, userId: "u1" }, { conversaId: "c2", mensagemId: "m2", nova: true, userId: "u2" }], erros: [] });
        expect((await post(corpo, assina(corpo))).status).toBe(200);
        const to = (globalThis as unknown as { io: { to: ReturnType<typeof vi.fn> } }).io.to;
        expect(to).toHaveBeenCalledWith("social:u1");
        expect(to).toHaveBeenCalledWith("social:u2");
        expect(h.emit).toHaveBeenCalledTimes(2);
    });
    it("falha transitória em uma conta: emite a que gravou e responde 500", async () => {
        h.gravar.mockResolvedValue({ resultados: [{ conversaId: "c2", mensagemId: "m2", nova: true, userId: "u2" }], erros: [new Prisma.PrismaClientKnownRequestError("x", { code: "P1001", clientVersion: "x" })] });
        expect((await post(corpo, assina(corpo))).status).toBe(500);
        expect(h.emit).toHaveBeenCalledTimes(1);
    });
    it("exceção no emit não perde o 500 do erro transitório", async () => {
        h.gravar.mockResolvedValue({ resultados: [{ conversaId: "c2", mensagemId: "m2", nova: true, userId: "u2" }], erros: [new Prisma.PrismaClientKnownRequestError("x", { code: "P1001", clientVersion: "x" })] });
        h.emit.mockImplementationOnce(() => { throw new Error("socket"); });
        expect((await post(corpo, assina(corpo))).status).toBe(500);
    });
    it("sem conta correspondente: 200", async () => {
        h.gravar.mockResolvedValueOnce({ resultados: [], erros: [] });
        expect((await post(corpo, assina(corpo))).status).toBe(200);
        expect(h.emit).not.toHaveBeenCalled();
    });
    it("erro transitório ao gravar: 500 retry, depois de processar o lote todo", async () => {
        const dois = JSON.stringify({
            object: "page",
            entry: [{ id: "PG1", messaging: [1, 2].map((n) => ({ sender: { id: "C1" }, recipient: { id: "PG1" }, timestamp: 1700000000000, message: { mid: "m" + n, text: "oi" } })) }],
        });
        h.gravar.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError("texto da mensagem do usuário", { code: "P1001", clientVersion: "x" })).mockResolvedValueOnce({ resultados: [{ conversaId: "cv", mensagemId: "mg", nova: true, userId: "u1" }], erros: [] });
        const r = await post(dois, assina(dois));
        expect(r.status).toBe(500);
        expect(await r.json()).toEqual({ error: "retry" });
        expect(h.gravar).toHaveBeenCalledTimes(2);
        expect(h.emit).toHaveBeenCalledTimes(1);
    });
    it("evento venenoso (validação do Prisma) é descartado: 200", async () => {
        h.gravar.mockRejectedValueOnce(new Prisma.PrismaClientValidationError("x", { clientVersion: "x" }));
        expect((await post(corpo, assina(corpo))).status).toBe(200);
    });
    it("erro determinístico (P2000 valor longo demais) é descartado: 200, sem retry", async () => {
        h.gravar.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError("texto da mensagem do usuário", { code: "P2000", clientVersion: "x" }));
        const r = await post(corpo, assina(corpo));
        expect(r.status).toBe(200);
        expect(await r.json()).toEqual({ received: true });
    });
    it("erro comum (TypeError) também é descartado: 200", async () => {
        h.gravar.mockRejectedValueOnce(new TypeError("bug"));
        expect((await post(corpo, assina(corpo))).status).toBe(200);
    });
    it("segredo e token com espaços/quebra de linha nas pontas continuam valendo", async () => {
        process.env.SOCIAL_META_APP_SECRET = SEG + "\n";
        process.env.SOCIAL_META_WEBHOOK_VERIFY_TOKEN = " tok\n";
        h.gravar.mockResolvedValue({ resultados: [], erros: [] });
        expect((await post(corpo, assina(corpo))).status).toBe(200);
        expect((await GET(new NextRequest("http://x/api/social/webhook?hub.mode=subscribe&hub.verify_token=tok&hub.challenge=abc"))).status).toBe(200);
    });
    it("sem Content-Length, o corpo é cortado ao passar do limite durante a leitura", async () => {
        let enviados = 0;
        const stream = new ReadableStream<Uint8Array>({
            pull(c) {
                enviados++;
                c.enqueue(new Uint8Array(400_000));
                if (enviados >= 50) c.close();
            },
        });
        const req = new NextRequest("http://x/api/social/webhook", { method: "POST", body: stream, duplex: "half" } as never);
        expect((await POST(req)).status).toBe(413);
        expect(enviados).toBeLessThan(10);
    });
});
