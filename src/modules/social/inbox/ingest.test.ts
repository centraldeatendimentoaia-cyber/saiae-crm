import { describe, it, expect, vi, beforeEach } from "vitest";

// Banco em memória que imita só o necessário do Prisma: P2002 de unicidade, falhas injetáveis e rollback de transação.
const db = vi.hoisted(() => ({
    conversas: [] as any[],
    mensagens: [] as any[],
    contas: [] as any[],
    corridaNaConversa: false, // outro evento cria a conversa entre o select e o insert do upsert
    falhaUpdate: false,
    falhaUpdateNaConta: null as string | null, // falha o update só das conversas dessa conta
}));

const perfil = vi.hoisted(() => ({ buscar: vi.fn() }));
vi.mock("../graph", () => ({ buscarPerfilContato: perfil.buscar }));
vi.mock("../crypto", () => ({ decryptToken: (t: string) => "dec:" + t }));

vi.mock("@/lib/prisma", () => {
    const p2002 = () => Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    const prisma: any = {
        socialAccount: {
            findMany: async ({ where }: any) => {
                const [campo, valor] = Object.entries(where)[0] as [string, string];
                return db.contas.filter((c) => c[campo] === valor).sort((a, b) => a.createdAt - b.createdAt);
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
                if (db.falhaUpdate || db.conversas.find((x) => x.id === where.id)?.socialAccountId === db.falhaUpdateNaConta) throw new Error("falha no update");
                const c = db.conversas.find((x) => x.id === where.id);
                const { naoLidas, ...resto } = data;
                Object.assign(c, resto);
                if (naoLidas?.increment) c.naoLidas += naoLidas.increment;
                return c;
            },
            // Só os filtros usados pelo ingest: ultimaMensagemEm <= x e (ultimaEntradaEm nula ou < x).
            updateMany: async ({ where, data }: any) => {
                if (db.falhaUpdate || db.conversas.find((x) => x.id === where.id)?.socialAccountId === db.falhaUpdateNaConta) throw new Error("falha no update");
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

import { gravarEventoParaContas } from "./ingest";

// Atalho para o caso de uma conta só: primeiro resultado, null sem conta, relança o primeiro erro.
async function gravarEvento(e: Parameters<typeof gravarEventoParaContas>[0]) {
    const { resultados, erros } = await gravarEventoParaContas(e);
    if (erros.length) throw erros[0];
    return resultados[0] ?? null;
}

const base = { pageOuIgId: "pagina-1", contatoId: "psid-9", idExterno: "mid.1", texto: "oi", eco: false, timestamp: new Date("2026-11-21T10:00:00Z") };
const conta = (o: object) => ({ id: "acc1", accessToken: "tok", userId: "user1", provider: "instagram", externalId: "pagina-1", pageId: "pg", createdAt: 1, ...o });

beforeEach(() => {
    perfil.buscar.mockReset().mockResolvedValue(null);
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
    it("prefere externalId a pageId: só cai no pageId se nenhuma conta bater por externalId", async () => {
        db.contas.splice(0, Infinity,
            conta({ id: "fb", userId: "uFb", provider: "facebook", externalId: "pg", pageId: "pg", createdAt: 1 }),
            conta({ id: "ig", userId: "uIg", externalId: "ig", pageId: "pg", createdAt: 2 }));
        expect(await gravarEvento({ ...base, pageOuIgId: "ig" })).toMatchObject({ userId: "uIg" });
        expect(await gravarEvento({ ...base, pageOuIgId: "pg", idExterno: "mid.9" })).toMatchObject({ userId: "uFb" });
    });
});

describe("gravarEventoParaContas: mesma conta conectada por vários usuários", () => {
    const duas = () =>
        db.contas.splice(0, Infinity,
            conta({ id: "a1", userId: "u1", createdAt: 1 }),
            conta({ id: "a2", userId: "u2", createdAt: 2 }));

    it("todos os usuários recebem a mensagem, cada um com conversa e contador próprios", async () => {
        duas();
        const { resultados, erros } = await gravarEventoParaContas(base);
        expect(erros).toEqual([]);
        expect(resultados.map((r) => [r.userId, r.nova])).toEqual([["u1", true], ["u2", true]]);
        expect(db.conversas.map((c) => [c.socialAccountId, c.naoLidas])).toEqual([["a1", 1], ["a2", 1]]);
        expect(db.mensagens).toHaveLength(2);
    });
    it("reentrega não duplica nem conta de novo em nenhuma conta", async () => {
        duas();
        await gravarEventoParaContas(base);
        const { resultados } = await gravarEventoParaContas(base);
        expect(resultados.every((r) => !r.nova)).toBe(true);
        expect(db.conversas.map((c) => c.naoLidas)).toEqual([1, 1]);
        expect(db.mensagens).toHaveLength(2);
    });
    it("falha transitória em uma conta não impede a outra; a reentrega completa só a que faltou", async () => {
        duas();
        db.falhaUpdateNaConta = "a1";
        const r1 = await gravarEventoParaContas(base);
        expect(r1.erros).toHaveLength(1);
        expect(r1.resultados.map((r) => r.userId)).toEqual(["u2"]);
        db.falhaUpdateNaConta = null;
        const r2 = await gravarEventoParaContas(base);
        expect(r2.resultados.map((r) => [r.userId, r.nova])).toEqual([["u1", true], ["u2", false]]);
        expect(db.conversas.map((c) => c.naoLidas)).toEqual([1, 1]);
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

describe("gravarEventoParaContas: perfil do contato", () => {
    it("Instagram: busca com o token descriptografado e grava nome e avatar", async () => {
        perfil.buscar.mockResolvedValue({ nome: "Ana Souza", avatar: "https://cdn/ana.jpg" });
        await gravarEvento({ ...base, objeto: "instagram" });
        expect(perfil.buscar).toHaveBeenCalledWith(expect.objectContaining({ contatoId: "psid-9", pageToken: "dec:tok", canal: "instagram" }));
        expect(db.conversas[0]).toMatchObject({ contatoNome: "Ana Souza", contatoAvatar: "https://cdn/ana.jpg" });
    });
    it("Facebook: usa o canal facebook", async () => {
        perfil.buscar.mockResolvedValue({ nome: "Bia Lima" });
        await gravarEvento({ ...base, objeto: "page" });
        expect(perfil.buscar).toHaveBeenCalledWith(expect.objectContaining({ canal: "facebook" }));
        expect(db.conversas[0].contatoNome).toBe("Bia Lima");
    });
    it("eco como primeiro evento busca o perfil do destinatário (contatoId)", async () => {
        perfil.buscar.mockResolvedValue({ nome: "Caio" });
        await gravarEvento({ ...base, eco: true });
        expect(perfil.buscar).toHaveBeenCalledWith(expect.objectContaining({ contatoId: "psid-9" }));
        expect(db.conversas[0].contatoNome).toBe("Caio");
    });
    it("falha na busca (null): mensagem gravada, conversa sem nome, próxima mensagem tenta de novo", async () => {
        const r = await gravarEvento(base);
        expect(r).toMatchObject({ nova: true });
        expect(db.conversas[0].contatoNome).toBeUndefined();
        perfil.buscar.mockResolvedValue({ nome: "Dani" });
        await gravarEvento({ ...base, idExterno: "mid.2" });
        expect(db.conversas[0].contatoNome).toBe("Dani");
    });
    it("busca que explode não derruba a ingestão", async () => {
        perfil.buscar.mockRejectedValue(new Error("boom"));
        expect(await gravarEvento(base)).toMatchObject({ nova: true });
    });
    it("conversa já com nome: não busca de novo", async () => {
        await gravarEvento(base);
        db.conversas[0].contatoNome = "Eva";
        perfil.buscar.mockClear();
        await gravarEvento({ ...base, idExterno: "mid.2" });
        expect(perfil.buscar).not.toHaveBeenCalled();
    });
    it("duas contas: perfis em paralelo, uma pendurada não atrasa além de 3 s e a outra grava o nome", async () => {
        vi.useFakeTimers();
        try {
            db.contas.splice(0, Infinity, conta({ id: "a1", userId: "u1", createdAt: 1 }), conta({ id: "a2", userId: "u2", createdAt: 2 }));
            perfil.buscar.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce({ nome: "Fabi" });
            const p = gravarEventoParaContas(base);
            await vi.advanceTimersByTimeAsync(3000);
            const r = await p;
            expect(r.resultados).toHaveLength(2);
            expect(db.conversas.map((c) => c.contatoNome)).toEqual([undefined, "Fabi"]);
        } finally {
            vi.useRealTimers();
        }
    });
    it("orçamento esgotado (pularPerfil): grava sem buscar perfil", async () => {
        const r = await gravarEventoParaContas(base, { pularPerfil: () => true });
        expect(r.resultados).toHaveLength(1);
        expect(perfil.buscar).not.toHaveBeenCalled();
    });
    it("timeout: busca pendurada é abandonada em 3 s e a mensagem segue gravada", async () => {
        vi.useFakeTimers();
        try {
            perfil.buscar.mockReturnValue(new Promise(() => {}));
            const p = gravarEvento(base);
            await vi.advanceTimersByTimeAsync(3000);
            expect(await p).toMatchObject({ nova: true });
            expect(db.conversas[0].contatoNome).toBeUndefined();
        } finally {
            vi.useRealTimers();
        }
    });
});
