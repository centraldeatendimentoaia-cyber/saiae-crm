import { describe, it, expect, vi, beforeEach } from "vitest";
import { encode } from "next-auth/jwt";

const h = vi.hoisted(() => ({ findUnique: vi.fn() }));
vi.mock("@/lib/api-auth", () => ({ canAccessSession: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { user: { findUnique: h.findUnique } } }));

import { canAccessSession } from "@/lib/api-auth";
import { autenticarSocket, podeEntrarNaSala } from "./socket-auth";

const SEGREDO = "segredo-de-teste-com-tamanho-suficiente";
const COOKIE = "authjs.session-token";

async function cookieAssinado(segredo: string, nome = COOKIE) {
    const jwt = await encode({ token: { id: "u1", role: "ADMIN" }, secret: segredo, salt: nome });
    return `outro=1; ${nome}=${jwt}`;
}

beforeEach(() => {
    process.env.AUTH_SECRET = SEGREDO;
    h.findUnique.mockReset();
    h.findUnique.mockResolvedValue({ role: "ADMIN" });
});

describe("autenticarSocket", () => {
    it("sem cookie retorna null", async () => {
        expect(await autenticarSocket(undefined)).toBeNull();
    });

    it("JWT assinado com outro segredo retorna null", async () => {
        expect(await autenticarSocket(await cookieAssinado("outro-segredo-qualquer-123456"))).toBeNull();
    });

    it("JWT válido retorna userId e role", async () => {
        expect(await autenticarSocket(await cookieAssinado(SEGREDO))).toEqual({ userId: "u1", role: "ADMIN" });
    });

    it("usa o role do banco, não o do JWT", async () => {
        h.findUnique.mockResolvedValue({ role: "USER" });
        expect(await autenticarSocket(await cookieAssinado(SEGREDO))).toEqual({ userId: "u1", role: "USER" });
        expect(h.findUnique).toHaveBeenCalledWith({ where: { id: "u1" }, select: { role: true } });
    });

    it("usuário removido do banco é recusado", async () => {
        h.findUnique.mockResolvedValue(null);
        expect(await autenticarSocket(await cookieAssinado(SEGREDO))).toBeNull();
    });

    it("aceita o cookie com prefixo __Secure-", async () => {
        const c = await cookieAssinado(SEGREDO, `__Secure-${COOKIE}`);
        expect(await autenticarSocket(c)).toEqual({ userId: "u1", role: "ADMIN" });
    });
});

describe("podeEntrarNaSala", () => {
    const user = { userId: "u1", role: "USER" };

    it("permite a própria sala user:<id> e social:<id>", async () => {
        expect(await podeEntrarNaSala(user, "user:u1")).toBe(true);
        expect(await podeEntrarNaSala(user, "social:u1")).toBe(true);
    });

    it("nega sala de outro usuário", async () => {
        expect(await podeEntrarNaSala(user, "user:outro")).toBe(false);
        expect(await podeEntrarNaSala(user, "social:outro")).toBe(false);
    });

    it("sessão WhatsApp segue canAccessSession", async () => {
        vi.mocked(canAccessSession).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
        expect(await podeEntrarNaSala(user, "sessao-a")).toBe(true);
        expect(await podeEntrarNaSala(user, "sessao-b")).toBe(false);
        expect(canAccessSession).toHaveBeenCalledWith("u1", "USER", "sessao-a");
    });
});
