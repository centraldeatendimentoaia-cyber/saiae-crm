import { describe, it, expect, vi, beforeEach } from "vitest";

// Banco em memória que imita só o necessário do Prisma: P2002 de unicidade, falhas injetáveis e rollback de transação.
const db = vi.hoisted(() => ({
    conversas: [] as any[],
    mensagens: [] as any[],
    contas: [] as any[],
    corridaNaConversa: false, // outro evento cria a conversa entre o select e o insert do upsert
    falhaUpdate: false,
}));

vi.mock("@/lib/prisma", () => {
    const p2002 = () => Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    const prisma: any = {
        socialAccount: {
            findFirst: async ({ where }: any) => {
                const [campo, valor] = Object.entries(where)[0] as [string, string];
                return db.contas.filter((c) => c[campo] === valor).sort((a, b) => a.createdAt - b.createdAt)[0] ?? null;
            },
        },
        socialConversa: {
            upsert: async ({ where, create }: any) => {
                const k = where.socialAccountId_contatoId;
                if (db.corridaNaConversa) {
                    db.corridaNaConversa = false;
                    db.conversas.push({ id: "conv-corrida", naoLidas: 0, ...create });
                    throw p2002();
                }
                let c = db.conversas.find((x) => x.socialAccountId === k.socialAccountId && x.contatoId === k.contatoId);
                if (!c) db.conversas.push((c = { id: "conv" + (db.conversas.length + 1), naoLidas: 0, ...create }));
                return c;
            },
            findUnique: async ({ where }: any) => {
                const k = where.socialAccountId_contatoId;
                return db.conversas.find((c) => c.socialAccountId === k.socialAccountId && c.contatoId === k.contatoId) ?? null;
            },
            update: async ({ where, data }: any) => {
                if (db.falhaUpdate) throw new Error("falha no update");
                const c = db.conversas.find((x) => x.id === where.id);
                const { naoLidas, ...resto } = data;
                Object.assign(c, resto);
                if (naoLidas?.increment) c.naoLidas += naoLidas.increment;
                return c;
            },
            // Só os filtros usados pelo ingest: ultimaMensagemEm <= x e (ultimaEntradaEm nula ou < x).
            updateMany: async ({ where, data }: any) => {
                if (db.falhaUpdate) throw new Error("falha no update");
                const c = db.conversas.find((x) => x.id === where.id);
                if (!c) return { count: 0 };
                if (where.ultimaMensagemEm?.lte && !(c.ultimaMensagemEm <= where.ultimaMensagemEm.lte)) return { count: 0 };
                if (where.OR && !(c.ultimaEntradaEm == null || c.ultimaEntradaEm < where.OR[1].ultimaEntradaEm.lt)) return { count: 0 };
                Object.assign(c, data);
                return { count: 1 };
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
        $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
            const snap = structuredClone({ c: db.conversas, m: db.mensagens });
            try {
                return await fn(prisma);
            } catch (e) {
                db.conversas.splice(0, Infinity, ...snap.c);
                db.mensagens.splice(0, Infinity, ...snap.m);
                throw e;
            }
        },
    };
    return { prisma };
});

import { gravarEvento } from "./ingest";

const base = { pageOuIgId: "pagina-1", contatoId: "psid-9", idExterno: "mid.1", texto: "oi", eco: false, timestamp: new Date("2026-11-21T10:00:00Z") };
const conta = (o: object) => ({ id: "acc1", userId: "user1", provider: "instagram", externalId: "pagina-1", pageId: "pg", createdAt: 1, ...o });

beforeEach(() => {
    db.conversas.length = 0;
    db.mensagens.length = 0;
    db.contas.splice(0, Infinity, conta({}));
    db.corridaNaConversa = false;
    db.falhaUpdate = false;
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

    it("corrida no primeiro evento (P2002 no upsert da conversa) não lança e grava uma mensagem", async () => {
        db.corridaNaConversa = true;
        const r = await gravarEvento(base);
        expect(r).toMatchObject({ nova: true, conversaId: "conv-corrida" });
        expect(db.conversas).toHaveLength(1);
        expect(db.mensagens).toHaveLength(1);
        expect(db.conversas[0].naoLidas).toBe(1);
    });
    it("falha no update desfaz a mensagem e a reentrega ainda incrementa", async () => {
        db.falhaUpdate = true;
        await expect(gravarEvento(base)).rejects.toThrow("falha no update");
        expect(db.mensagens).toHaveLength(0);
        db.falhaUpdate = false;
        const r = await gravarEvento(base);
        expect(r).toMatchObject({ nova: true });
        expect(db.conversas[0].naoLidas).toBe(1);
    });
    it("acha a conta pelo pageId quando externalId não bate", async () => {
        const r = await gravarEvento({ ...base, pageOuIgId: "pg" });
        expect(r).toMatchObject({ nova: true, userId: "user1" });
    });
    it("prefere externalId a pageId e, entre iguais, a conta mais antiga", async () => {
        db.contas.splice(0, Infinity,
            conta({ id: "fb", userId: "uFb", provider: "facebook", externalId: "pg", pageId: "pg", createdAt: 1 }),
            conta({ id: "ig-novo", userId: "uNovo", externalId: "ig", pageId: "pg", createdAt: 3 }),
            conta({ id: "ig-velho", userId: "uVelho", externalId: "ig", pageId: "pg", createdAt: 2 }));
        expect(await gravarEvento({ ...base, pageOuIgId: "ig" })).toMatchObject({ userId: "uVelho" });
        expect(await gravarEvento({ ...base, pageOuIgId: "pg", idExterno: "mid.9" })).toMatchObject({ userId: "uFb" });
    });
});

describe("gravarEvento: canal e eventos fora de ordem", () => {
    it("canal vem do objeto do payload, não do provider da conta", async () => {
        await gravarEvento({ ...base, objeto: "page" });
        expect(db.conversas[0].canal).toBe("facebook");
        await gravarEvento({ ...base, contatoId: "psid-2", idExterno: "mid.2", objeto: "instagram" });
        expect(db.conversas[1].canal).toBe("instagram");
        await gravarEvento({ ...base, contatoId: "psid-3", idExterno: "mid.3" });
        expect(db.conversas[2].canal).toBe("instagram"); // sem objeto: cai no provider da conta
    });

    it("evento atrasado não retrocede ultima* mas ainda conta como não lida", async () => {
        const novo = new Date("2026-11-21T11:00:00Z");
        const velho = new Date("2026-11-21T09:00:00Z");
        await gravarEvento({ ...base, idExterno: "mid.novo", texto: "recente", timestamp: novo });
        await gravarEvento({ ...base, idExterno: "mid.velho", texto: "antiga", timestamp: velho });
        expect(db.conversas[0]).toMatchObject({ ultimaMensagemEm: novo, ultimaPrevia: "recente", ultimaEntradaEm: novo, naoLidas: 2 });
        expect(db.mensagens).toHaveLength(2);
    });

    it("eco atrasado não retrocede a prévia", async () => {
        const novo = new Date("2026-11-21T11:00:00Z");
        await gravarEvento({ ...base, idExterno: "mid.novo", texto: "recente", timestamp: novo });
        await gravarEvento({ ...base, idExterno: "mid.eco", texto: "eco", eco: true, timestamp: new Date("2026-11-21T09:00:00Z") });
        expect(db.conversas[0]).toMatchObject({ ultimaMensagemEm: novo, ultimaPrevia: "recente" });
    });
});
