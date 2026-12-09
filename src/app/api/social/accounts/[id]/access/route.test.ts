import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
    usuario: null as { id: string; role: string } | null,
    contas: [{ id: "a", userId: "dono" }] as { id: string; userId: string }[],
    usuarios: [] as { id: string; email: string; name: string | null; role: string }[],
    acessos: [] as { id: string; accountId: string; userId: string; createdAt: Date }[],
}));

vi.mock("@/lib/api-auth", () => ({ getAuthenticatedUser: vi.fn(async () => h.usuario) }));
vi.mock("@/lib/prisma", () => ({
    prisma: {
        socialAccount: { findUnique: async ({ where }: { where: { id: string } }) => h.contas.find((c) => c.id === where.id) ?? null },
        user: { findUnique: async ({ where }: { where: { email: string } }) => h.usuarios.find((u) => u.email === where.email) ?? null },
        socialAccountAccess: {
            findMany: async ({ where }: { where: { accountId: string } }) => h.acessos.filter((x) => x.accountId === where.accountId).map((x) => ({ ...x, user: h.usuarios.find((u) => u.id === x.userId) })),
            findUnique: async ({ where }: { where: { accountId_userId: { accountId: string; userId: string } } }) => h.acessos.find((x) => x.accountId === where.accountId_userId.accountId && x.userId === where.accountId_userId.userId) ?? null,
            create: async ({ data }: { data: { accountId: string; userId: string } }) => { const a = { id: `x${h.acessos.length + 1}`, createdAt: new Date(), ...data }; h.acessos.push(a); return a; },
            deleteMany: async ({ where }: { where: { accountId: string; userId: string } }) => { const antes = h.acessos.length; h.acessos = h.acessos.filter((x) => !(x.accountId === where.accountId && x.userId === where.userId)); return { count: antes - h.acessos.length }; },
        },
    },
}));

import { DELETE, GET, POST } from "./route";

const req = (metodo: string, corpo?: unknown) => new NextRequest("http://localhost/x", { method: metodo, headers: { "content-type": "application/json" }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
const ctx = (id = "a") => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
    h.usuario = { id: "dono", role: "OWNER" };
    h.contas = [{ id: "a", userId: "dono" }];
    h.usuarios = [
        { id: "dono", email: "dono@x.com", name: "Dono", role: "OWNER" },
        { id: "staff", email: "staff@x.com", name: "Staff", role: "STAFF" },
        { id: "adm", email: "adm@x.com", name: "Adm", role: "SUPERADMIN" },
    ];
    h.acessos = [];
});

describe("acesso às contas sociais (rota)", () => {
    it("sem login 401; quem não é dono da conta recebe 404, também no POST e DELETE", async () => {
        h.usuario = null;
        expect((await GET(req("GET"), ctx())).status).toBe(401);
        h.usuario = { id: "staff", role: "STAFF" };
        expect((await GET(req("GET"), ctx())).status).toBe(404);
        expect((await POST(req("POST", { email: "staff@x.com" }), ctx())).status).toBe(404);
        expect((await DELETE(req("DELETE", { userId: "staff" }), ctx())).status).toBe(404);
        expect(h.acessos).toHaveLength(0);
    });

    it("dono atribui, lista e retira; repetir dá 409", async () => {
        const r = await POST(req("POST", { email: "staff@x.com" }), ctx());
        expect(r.status).toBe(201);
        expect(h.acessos).toHaveLength(1);
        expect((await POST(req("POST", { email: "staff@x.com" }), ctx())).status).toBe(409);
        const lista = await (await GET(req("GET"), ctx())).json();
        expect(lista.data).toHaveLength(1);
        expect((await DELETE(req("DELETE", { userId: "staff" }), ctx())).status).toBe(200);
        expect((await DELETE(req("DELETE", { userId: "staff" }), ctx())).status).toBe(404);
    });

    it("recusa e-mail inexistente, o próprio dono e SUPERADMIN; e-mail inválido é 400", async () => {
        expect((await POST(req("POST", { email: "nao@x.com" }), ctx())).status).toBe(404);
        expect((await POST(req("POST", { email: "dono@x.com" }), ctx())).status).toBe(400);
        expect((await POST(req("POST", { email: "adm@x.com" }), ctx())).status).toBe(400);
        expect((await POST(req("POST", { email: "lixo" }), ctx())).status).toBe(400);
    });

    it("SUPERADMIN gerencia conta de qualquer dono", async () => {
        h.usuario = { id: "adm", role: "SUPERADMIN" };
        expect((await POST(req("POST", { email: "staff@x.com" }), ctx())).status).toBe(201);
    });
});
