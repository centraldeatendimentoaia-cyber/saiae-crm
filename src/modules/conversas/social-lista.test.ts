import { describe, expect, it } from "vitest";
import { listarConversasSociais, listarMensagensSociais, marcarSocialLida, type SocialListaDb } from "./social-lista";

interface Conv { id: string; canal: string; contaSocialId: string; chaveExterna: string; nome: string | null; ultimaTexto: string | null; ultimaMensagemEm: Date; ultimaDirecao: string; naoLidas: number; janelaAte: Date | null }
const t = (h: number) => new Date(Date.UTC(2026, 11, 1, h));
const conv = (id: string, contaSocialId: string, h: number, naoLidas = 1): Conv => ({ id, canal: "instagram", contaSocialId, chaveExterna: `k${id}`, nome: null, ultimaTexto: `t${id}`, ultimaMensagemEm: t(h), ultimaDirecao: "in", naoLidas, janelaAte: null });

function banco() {
    const contas = [{ id: "a", userId: "dono", name: "Salão", username: "salao", nickname: null }, { id: "b", userId: "dono", name: "Loja", username: null, nickname: "Apelido" }, { id: "z", userId: "outro", name: "Alheia", username: null, nickname: null }];
    const acessos = [{ id: "x", accountId: "a", userId: "staff" }];
    const convs = [conv("1", "a", 10), conv("2", "b", 11), conv("3", "z", 12), conv("4", "a", 9)];
    const msgs = [1, 2, 3].map((h) => ({ id: `m${h}`, conversaId: "1", direcao: "in", tipo: "texto", texto: `msg${h}`, ocorridoEm: t(h) }));
    const db = {
        socialAccount: {
            findMany: async (a?: { where?: { userId?: string } }) => contas.filter((c) => !a?.where?.userId || c.userId === a.where.userId),
            findUnique: async ({ where }: { where: { id: string } }) => contas.find((c) => c.id === where.id) ?? null,
        },
        socialAccountAccess: {
            findMany: async ({ where }: { where: { userId: string } }) => acessos.filter((x) => x.userId === where.userId),
            findUnique: async ({ where }: { where: { accountId_userId: { accountId: string; userId: string } } }) => acessos.find((x) => x.accountId === where.accountId_userId.accountId && x.userId === where.accountId_userId.userId) ?? null,
        },
        conversa: {
            findMany: async ({ where, take }: { where: { contaSocialId: { in: string[] }; ultimaMensagemEm?: { lt: Date } }; take: number }) =>
                convs.filter((c) => where.contaSocialId.in.includes(c.contaSocialId) && (!where.ultimaMensagemEm || c.ultimaMensagemEm < where.ultimaMensagemEm.lt))
                    .sort((x, y) => y.ultimaMensagemEm.getTime() - x.ultimaMensagemEm.getTime()).slice(0, take)
                    .map((c) => ({ ...c, contaSocial: contas.find((k) => k.id === c.contaSocialId) })),
            findUnique: async ({ where }: { where: { id: string } }) => convs.find((c) => c.id === where.id) ?? null,
            updateMany: async ({ where, data }: { where: { id: string }; data: { naoLidas: number } }) => { const c = convs.find((x) => x.id === where.id)!; c.naoLidas = data.naoLidas; return { count: 1 }; },
        },
        conversaMensagem: {
            findMany: async ({ where, take }: { where: { conversaId: string; ocorridoEm?: { lt: Date } }; take: number }) =>
                msgs.filter((m) => m.conversaId === where.conversaId && (!where.ocorridoEm || m.ocorridoEm < where.ocorridoEm.lt)).sort((x, y) => y.ocorridoEm.getTime() - x.ocorridoEm.getTime()).slice(0, take),
        },
    };
    return { db: db as unknown as SocialListaDb, convs };
}
const dono = { id: "dono", role: "OWNER" }, staff = { id: "staff", role: "STAFF" }, semAcesso = { id: "novo", role: "STAFF" };

describe("listarConversasSociais", () => {
    it("dono vê as suas contas, da mais recente para a mais antiga, com o nome da conta", async () => {
        const r = await listarConversasSociais(banco().db, dono);
        expect(r.conversas.map((c) => c.id)).toEqual(["2", "1", "4"]);
        expect(r.conversas[0].contaNome).toBe("Apelido");
        expect(r.conversas[1].contaNome).toBe("Salão");
    });

    it("STAFF vê só as contas atribuídas; sem atribuição, lista vazia", async () => {
        expect((await listarConversasSociais(banco().db, staff)).conversas.map((c) => c.id)).toEqual(["1", "4"]);
        expect((await listarConversasSociais(banco().db, semAcesso)).conversas).toEqual([]);
    });

    it("filtro por conta fora da visão não vaza conversa", async () => {
        expect((await listarConversasSociais(banco().db, staff, { contaId: "b" })).conversas).toEqual([]);
        expect((await listarConversasSociais(banco().db, dono, { contaId: "z" })).conversas).toEqual([]);
        expect((await listarConversasSociais(banco().db, dono, { contaId: "a" })).conversas.map((c) => c.id)).toEqual(["1", "4"]);
    });

    it("pagina por cursor e avisa quando há mais", async () => {
        const p1 = await listarConversasSociais(banco().db, dono, { limite: 2 });
        expect(p1.conversas.map((c) => c.id)).toEqual(["2", "1"]);
        expect(p1.temMais).toBe(true);
        const p2 = await listarConversasSociais(banco().db, dono, { limite: 2, antes: new Date(p1.conversas[1].ultimaMensagemEm) });
        expect(p2.conversas.map((c) => c.id)).toEqual(["4"]);
        expect(p2.temMais).toBe(false);
    });
});

describe("mensagens e leitura", () => {
    it("devolve em ordem cronológica e respeita o acesso", async () => {
        const { db } = banco();
        const r = await listarMensagensSociais(db, staff, "1");
        expect(r?.mensagens.map((m) => m.texto)).toEqual(["msg1", "msg2", "msg3"]);
        expect(await listarMensagensSociais(db, staff, "2")).toBeNull();
        expect(await listarMensagensSociais(db, semAcesso, "1")).toBeNull();
        expect(await listarMensagensSociais(db, dono, "inexistente")).toBeNull();
    });

    it("pagina para trás", async () => {
        const r = await listarMensagensSociais(banco().db, dono, "1", { limite: 2 });
        expect(r?.mensagens.map((m) => m.texto)).toEqual(["msg2", "msg3"]);
        expect(r?.temMais).toBe(true);
    });

    it("marcar como lida zera só para quem vê a conversa", async () => {
        const { db, convs } = banco();
        expect(await marcarSocialLida(db, semAcesso, "1")).toBe(false);
        expect(convs[0].naoLidas).toBe(1);
        expect(await marcarSocialLida(db, staff, "1")).toBe(true);
        expect(convs[0].naoLidas).toBe(0);
    });
});
