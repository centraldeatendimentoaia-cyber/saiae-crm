import { describe, it, expect, vi, beforeEach } from "vitest";

// Banco em memória que imita só o necessário do Prisma (inclui a violação P2002 de unicidade).
const db = vi.hoisted(() => ({ conversas: [] as any[], mensagens: [] as any[] }));

vi.mock("@/lib/prisma", () => {
    const p2002 = () => Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    return {
        prisma: {
            socialAccount: {
                findFirst: async ({ where }: any) => {
                    const id = where.OR[0].externalId;
                    return id === "pagina-1" ? { id: "acc1", userId: "user1", provider: "instagram" } : null;
                },
            },
            socialConversa: {
                upsert: async ({ where, create }: any) => {
                    const k = where.socialAccountId_contatoId;
                    let c = db.conversas.find((x) => x.socialAccountId === k.socialAccountId && x.contatoId === k.contatoId);
                    if (!c) db.conversas.push((c = { id: "conv" + (db.conversas.length + 1), naoLidas: 0, ...create }));
                    return c;
                },
                update: async ({ where, data }: any) => {
                    const c = db.conversas.find((x) => x.id === where.id);
                    const { naoLidas, ...resto } = data;
                    Object.assign(c, resto);
                    if (naoLidas?.increment) c.naoLidas += naoLidas.increment;
                    return c;
                },
            },
            socialMensagem: {
                create: async ({ data }: any) => {
                    if (db.mensagens.some((m) => m.conversaId === data.conversaId && m.idExterno === data.idExterno)) throw p2002();
                    const m = { id: "msg" + (db.mensagens.length + 1), ...data };
                    db.mensagens.push(m);
                    return m;
                },
                findUnique: async ({ where }: any) => {
                    const k = where.conversaId_idExterno;
                    return db.mensagens.find((m) => m.conversaId === k.conversaId && m.idExterno === k.idExterno) ?? null;
                },
            },
        },
    };
});

import { gravarEvento } from "./ingest";

const base = { pageOuIgId: "pagina-1", contatoId: "psid-9", idExterno: "mid.1", texto: "oi", eco: false, timestamp: new Date("2026-11-21T10:00:00Z") };

beforeEach(() => {
    db.conversas.length = 0;
    db.mensagens.length = 0;
});

describe("gravarEvento", () => {
    it("primeira gravação é nova e conta 1 não lida", async () => {
        const r = await gravarEvento(base);
        expect(r).toMatchObject({ nova: true, userId: "user1" });
        expect(db.conversas[0].naoLidas).toBe(1);
        expect(db.conversas[0].ultimaEntradaEm).toEqual(base.timestamp);
        expect(db.mensagens[0]).toMatchObject({ deMim: false, status: "recebida", tipo: "text" });
    });
    it("reentrega da mesma idExterno não é nova e não soma", async () => {
        const a = await gravarEvento(base);
        const b = await gravarEvento(base);
        expect(b).toMatchObject({ nova: false, mensagemId: a!.mensagemId, conversaId: a!.conversaId });
        expect(db.conversas[0].naoLidas).toBe(1);
        expect(db.mensagens).toHaveLength(1);
    });
    it("eco grava deMim sem subir naoLidas nem ultimaEntradaEm", async () => {
        await gravarEvento({ ...base, idExterno: "mid.2", eco: true });
        expect(db.mensagens[0]).toMatchObject({ deMim: true, status: "enviada" });
        expect(db.conversas[0].naoLidas).toBe(0);
        expect(db.conversas[0].ultimaEntradaEm).toBeUndefined();
    });
    it("conta inexistente devolve null", async () => {
        expect(await gravarEvento({ ...base, pageOuIgId: "outra" })).toBeNull();
        expect(db.conversas).toHaveLength(0);
    });
    it("mídia sem texto vira image", async () => {
        await gravarEvento({ ...base, texto: undefined, mediaUrl: "https://x/y.jpg" });
        expect(db.mensagens[0]).toMatchObject({ tipo: "image", mediaUrl: "https://x/y.jpg" });
    });
});
