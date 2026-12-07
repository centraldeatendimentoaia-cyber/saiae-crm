import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Rotas que o sistema de agenda do salão chama: verificar o número e enviar o texto (x-api-key).
const h = vi.hoisted(() => ({ getInstance: vi.fn() }));

vi.mock("@/modules/whatsapp/manager", () => ({ waManager: { getInstance: h.getInstance } }));
vi.mock("@/lib/api-auth", () => ({
    getAuthenticatedUser: vi.fn(async () => ({ id: "u1", role: "OWNER" })),
    canAccessSession: vi.fn(async () => true),
}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { POST as verificar } from "./chat/[sessionId]/check/route";
import { POST as enviar } from "./messages/[sessionId]/[jid]/send/route";

const JID = "5561999990001@s.whatsapp.net";
const pedido = (corpo: unknown) =>
    new NextRequest("http://crm.test/api", { method: "POST", body: JSON.stringify(corpo), headers: { "content-type": "application/json" } });

const chamarVerificar = () => verificar(pedido({ numbers: ["5561999990001"] }), { params: Promise.resolve({ sessionId: "salao" }) });
const chamarEnviar = () => enviar(pedido({ message: "Lembrete" }), { params: Promise.resolve({ sessionId: "salao", jid: JID }) });

const socket = () => ({
    onWhatsApp: vi.fn(async () => [{ exists: true, jid: JID }]),
    sendMessage: vi.fn(async () => ({ key: { id: "m1" } })),
});

beforeEach(() => h.getInstance.mockReset());

describe("verificação de número", () => {
    it("sessão conectada: responde se o número existe", async () => {
        h.getInstance.mockReturnValue({ status: "CONNECTED", socket: socket() });
        const res = await chamarVerificar();
        expect(res.status).toBe(200);
        expect((await res.json()).data.results[0]).toMatchObject({ exists: true, jid: JID });
    });

    it("reconectando (socket antigo ainda presente): 503, nunca 'número sem WhatsApp'", async () => {
        const s = socket();
        s.onWhatsApp.mockRejectedValue(new Error("Connection Closed"));
        h.getInstance.mockReturnValue({ status: "DISCONNECTED", socket: s });
        expect((await chamarVerificar()).status).toBe(503);
    });

    it("conexão cai no meio da consulta: 503", async () => {
        const instancia = { status: "CONNECTED", socket: socket() };
        instancia.socket.onWhatsApp.mockImplementation(async () => {
            instancia.status = "DISCONNECTED";
            throw new Error("Connection Closed");
        });
        h.getInstance.mockReturnValue(instancia);
        expect((await chamarVerificar()).status).toBe(503);
    });
});

describe("envio de texto", () => {
    it("sessão conectada: envia uma vez e devolve 200", async () => {
        const s = socket();
        h.getInstance.mockReturnValue({ status: "CONNECTED", socket: s });
        expect((await chamarEnviar()).status).toBe(200);
        expect(s.sendMessage).toHaveBeenCalledTimes(1);
    });

    it("sem sessão: devolve erro, para a origem saber que não saiu", async () => {
        h.getInstance.mockReturnValue(undefined);
        const res = await chamarEnviar();
        expect(res.status).toBe(500);
        expect((await res.json()).status).toBe(false);
    });

    // Comportamento atual, registrado de propósito: a rota não tem identificador de evento, então a
    // deduplicação é responsabilidade da agenda. Se o CRM passar a deduplicar, este teste muda.
    it("pedido repetido é enviado de novo (o CRM não deduplica esta rota)", async () => {
        const s = socket();
        h.getInstance.mockReturnValue({ status: "CONNECTED", socket: s });
        await chamarEnviar();
        await chamarEnviar();
        expect(s.sendMessage).toHaveBeenCalledTimes(2);
    });
});
