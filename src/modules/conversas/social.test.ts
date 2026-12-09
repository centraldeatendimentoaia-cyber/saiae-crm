import { describe, expect, it } from "vitest";
import type { SocialConversaDb } from "./social";
import { JANELA_RESPOSTA_MS, registrarDmSocial, type DmRecebida } from "./social";
import { contasVisiveis, podeGerenciarConta, podeVerConta, type SocialAcessoDb } from "./social-acesso";

interface Conta { id: string; userId: string; provider: string; externalId: string }
interface Conv { id: string; contaSocialId: string; chaveExterna: string; ultimaMensagemEm: Date; ultimaTexto: string | null; ultimaDirecao: string; naoLidas: number; janelaAte: Date | null }
const dup = () => Object.assign(new Error("dup"), { code: "P2002" });

function banco(contas: Conta[]) {
    const convs: Conv[] = [];
    const msgs: { conversaId: string; idExterno: string; texto: string | null }[] = [];
    const optouts: { sessionId: string; phoneKey: string }[] = [];
    let seq = 0;
    const db = {
        socialAccount: { findMany: async ({ where }: { where: Partial<Conta> }) => contas.filter((c) => Object.entries(where).every(([k, v]) => (c as unknown as Record<string, unknown>)[k] === v)) },
        conversa: {
            findUnique: async ({ where }: { where: { contaSocialId_chaveExterna: { contaSocialId: string; chaveExterna: string } } }) => {
                const k = where.contaSocialId_chaveExterna;
                return convs.find((c) => c.contaSocialId === k.contaSocialId && c.chaveExterna === k.chaveExterna) ?? null;
            },
            create: async ({ data }: { data: Partial<Conv> & { contaSocialId: string; chaveExterna: string; ultimaMensagemEm: Date } }) => {
                if (convs.some((c) => c.contaSocialId === data.contaSocialId && c.chaveExterna === data.chaveExterna)) throw dup();
                const c: Conv = { id: `cv${++seq}`, ultimaTexto: null, ultimaDirecao: "in", naoLidas: 0, janelaAte: null, ...data };
                convs.push(c);
                return c;
            },
            updateMany: async ({ where, data }: { where: { id: string; ultimaMensagemEm: { lte: Date } }; data: Partial<Conv> }) => {
                const alvo = convs.filter((c) => c.id === where.id && c.ultimaMensagemEm <= where.ultimaMensagemEm.lte);
                alvo.forEach((c) => Object.assign(c, data));
                return { count: alvo.length };
            },
            update: async ({ where, data }: { where: { id: string }; data: { naoLidas: { increment: number } } }) => {
                const c = convs.find((x) => x.id === where.id)!;
                c.naoLidas += data.naoLidas.increment;
                return c;
            },
        },
        conversaMensagem: {
            create: async ({ data }: { data: { conversaId: string; idExterno: string; texto: string | null } }) => {
                if (msgs.some((m) => m.conversaId === data.conversaId && m.idExterno === data.idExterno)) throw dup();
                msgs.push(data);
                return data;
            },
        },
    };
    const dbCompleto = { ...db, optOut: { upsert: async ({ create }: { create: { sessionId: string; phoneKey: string } }) => { if (!optouts.some((o) => o.sessionId === create.sessionId && o.phoneKey === create.phoneKey)) optouts.push(create); return create; } } };
    return { db: dbCompleto as unknown as SocialConversaDb, convs, msgs, optouts };
}

const dm = (o: Partial<DmRecebida> = {}): DmRecebida => ({ canal: "instagram", contaExternaId: "ig1", remetenteId: "cliente1", mid: "m1", texto: "Oi, quero agendar", emMs: Date.UTC(2026, 11, 1, 12), ...o });
const conta = (o: Partial<Conta> = {}): Conta => ({ id: "c1", userId: "dono", provider: "instagram", externalId: "ig1", ...o });

describe("registrarDmSocial", () => {
    it("cria a conversa, guarda a mensagem, soma 1 não lida e abre a janela de 24 h", async () => {
        const { db, convs, msgs } = banco([conta()]);
        expect(await registrarDmSocial(db, dm())).toBe(1);
        expect(msgs).toHaveLength(1);
        expect(convs[0]).toMatchObject({ contaSocialId: "c1", chaveExterna: "cliente1", naoLidas: 1, ultimaTexto: "Oi, quero agendar", ultimaDirecao: "in" });
        expect(convs[0].janelaAte?.getTime()).toBe(dm().emMs + JANELA_RESPOSTA_MS);
    });

    it("a reentrega do mesmo mid não soma não lida de novo", async () => {
        const { db, convs, msgs } = banco([conta()]);
        await registrarDmSocial(db, dm());
        expect(await registrarDmSocial(db, dm())).toBe(0);
        expect(msgs).toHaveLength(1);
        expect(convs[0].naoLidas).toBe(1);
    });

    it("mensagem fora de ordem soma não lida mas não volta o resumo no tempo", async () => {
        const { db, convs } = banco([conta()]);
        await registrarDmSocial(db, dm({ mid: "m2", texto: "nova", emMs: dm().emMs + 60_000 }));
        await registrarDmSocial(db, dm({ mid: "m1", texto: "antiga" }));
        expect(convs[0].naoLidas).toBe(2);
        expect(convs[0].ultimaTexto).toBe("nova");
    });

    it("Messenger procura a conta de provedor facebook e ignora conta de outro canal", async () => {
        const { db, convs } = banco([conta({ id: "p1", provider: "facebook", externalId: "pag1" }), conta({ id: "c1" })]);
        await registrarDmSocial(db, dm({ canal: "messenger", contaExternaId: "pag1" }));
        expect(convs.map((c) => c.contaSocialId)).toEqual(["p1"]);
    });

    it("SAIR grava o opt-out da conta e da pessoa; texto comum não", async () => {
        const { db, optouts } = banco([conta()]);
        await registrarDmSocial(db, dm({ mid: "m1", texto: "oi" }));
        expect(optouts).toEqual([]);
        await registrarDmSocial(db, dm({ mid: "m2", texto: "Sair." }));
        expect(optouts).toEqual([expect.objectContaining({ sessionId: "social:c1", phoneKey: "cliente1" })]);
    });

    it("conta desconhecida não grava nada", async () => {
        const { db, convs } = banco([conta()]);
        expect(await registrarDmSocial(db, dm({ contaExternaId: "outra" }))).toBe(0);
        expect(convs).toHaveLength(0);
    });

    it("a mesma conta ligada por dois usuários grava uma conversa em cada", async () => {
        const { db, convs } = banco([conta(), conta({ id: "c2", userId: "outro" })]);
        expect(await registrarDmSocial(db, dm())).toBe(2);
        expect(convs.map((c) => c.contaSocialId).sort()).toEqual(["c1", "c2"]);
    });
});

function bancoAcesso(contas: { id: string; userId: string }[], acessos: { id: string; accountId: string; userId: string }[]) {
    return {
        socialAccount: {
            findMany: async (a?: { where?: { userId?: string } }) => contas.filter((c) => !a?.where?.userId || c.userId === a.where.userId),
            findUnique: async ({ where }: { where: { id: string } }) => contas.find((c) => c.id === where.id) ?? null,
        },
        socialAccountAccess: {
            findMany: async ({ where }: { where: { userId: string } }) => acessos.filter((x) => x.userId === where.userId),
            findUnique: async ({ where }: { where: { accountId_userId: { accountId: string; userId: string } } }) =>
                acessos.find((x) => x.accountId === where.accountId_userId.accountId && x.userId === where.accountId_userId.userId) ?? null,
        },
    } as unknown as SocialAcessoDb;
}

describe("acesso às contas sociais", () => {
    const contas = [{ id: "a", userId: "dono" }, { id: "b", userId: "dono" }, { id: "z", userId: "outroDono" }];
    const acessos = [{ id: "x1", accountId: "a", userId: "staff" }];
    const db = bancoAcesso(contas, acessos);

    it("dono vê as próprias contas, STAFF só as atribuídas, SUPERADMIN todas", async () => {
        expect((await contasVisiveis(db, { id: "dono", role: "OWNER" })).sort()).toEqual(["a", "b"]);
        expect(await contasVisiveis(db, { id: "staff", role: "STAFF" })).toEqual(["a"]);
        expect((await contasVisiveis(db, { id: "adm", role: "SUPERADMIN" })).sort()).toEqual(["a", "b", "z"]);
    });

    it("STAFF sem atribuição não vê nada, nem conta de outro dono", async () => {
        expect(await contasVisiveis(db, { id: "novo", role: "STAFF" })).toEqual([]);
        expect(await podeVerConta(db, { id: "staff", role: "STAFF" }, "b")).toBe(false);
        expect(await podeVerConta(db, { id: "staff", role: "STAFF" }, "a")).toBe(true);
        expect(await podeVerConta(db, { id: "dono", role: "OWNER" }, "z")).toBe(false);
        expect(await podeVerConta(db, { id: "dono", role: "OWNER" }, "inexistente")).toBe(false);
    });

    it("STAFF atribuído não gerencia atribuições; dono e SUPERADMIN gerenciam", async () => {
        expect(await podeGerenciarConta(db, { id: "staff", role: "STAFF" }, "a")).toBe(false);
        expect(await podeGerenciarConta(db, { id: "dono", role: "OWNER" }, "a")).toBe(true);
        expect(await podeGerenciarConta(db, { id: "dono", role: "OWNER" }, "z")).toBe(false);
        expect(await podeGerenciarConta(db, { id: "adm", role: "SUPERADMIN" }, "z")).toBe(true);
    });
});
