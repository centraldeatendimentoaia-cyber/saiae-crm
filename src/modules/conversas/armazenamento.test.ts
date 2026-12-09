import { describe, expect, it } from "vitest";
import type { ConversaDb } from "./armazenamento";
import { cortarTexto, deveIgnorarJid, fundirConversaLid, limparTextoAntigo, marcarConversaLida, registrarMensagem, type EventoMensagem } from "./armazenamento";

interface Linha { id: string; sessionId: string; chaveExterna: string; ultimaMensagemEm: Date; ultimaTexto: string | null; ultimaTipo: string; ultimaDirecao: string; naoLidas: number }
type Cond = { lte?: Date; lt?: Date; gt?: number; not?: null; in?: string[] };

/** Banco falso em memória que entende só o que armazenamento.ts usa. */
function bancoFalso(inicial: Linha[] = []) {
    const linhas = [...inicial];
    let seq = 100;
    const casa = (l: Linha, where: Record<string, unknown>) => Object.entries(where).every(([k, v]) => {
        const val = (l as unknown as Record<string, unknown>)[k];
        if (v && typeof v === "object" && !(v instanceof Date)) {
            const c = v as Cond;
            if (c.lte) return (val as Date) <= c.lte;
            if (c.lt) return (val as Date) < c.lt;
            if (c.gt !== undefined) return (val as number) > c.gt;
            if (c.in) return c.in.includes(val as string);
            if ("not" in c) return val !== c.not;
        }
        return val === v;
    });
    const aplica = (l: Linha, data: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(data)) {
            const atual = (l as unknown as Record<string, unknown>)[k];
            (l as unknown as Record<string, unknown>)[k] = v && typeof v === "object" && "increment" in (v as object) ? (atual as number) + (v as { increment: number }).increment : v;
        }
    };
    const db = {
        conversa: {
            create: async ({ data }: { data: Omit<Linha, "id"> }) => {
                if (linhas.some((l) => l.sessionId === data.sessionId && l.chaveExterna === data.chaveExterna)) throw Object.assign(new Error("dup"), { code: "P2002" });
                linhas.push({ id: `c${seq++}`, ...data });
            },
            updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
                const alvo = linhas.filter((l) => casa(l, where));
                alvo.forEach((l) => aplica(l, data));
                return { count: alvo.length };
            },
            findUnique: async ({ where }: { where: { sessionId_chaveExterna: { sessionId: string; chaveExterna: string } } }) =>
                linhas.find((l) => l.sessionId === where.sessionId_chaveExterna.sessionId && l.chaveExterna === where.sessionId_chaveExterna.chaveExterna) ?? null,
            update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { aplica(linhas.find((l) => l.id === where.id)!, data); },
            delete: async ({ where }: { where: { id: string } }) => { linhas.splice(linhas.findIndex((l) => l.id === where.id), 1); },
        },
    };
    return { db: db as unknown as ConversaDb, linhas };
}

const S = "sess1";
const TEL = "5561999990000@s.whatsapp.net";
const LID = "123456789@lid";
const t = (min: number) => new Date(Date.UTC(2026, 11, 8, 12, min));
const ev = (extra: Partial<EventoMensagem> = {}): EventoMensagem => ({ sessionId: S, chave: TEL, fromMe: false, tipo: "TEXT", texto: "oi", timestamp: t(0), aoVivo: true, ...extra });
const linha = (extra: Partial<Linha>): Linha => ({ id: "c1", sessionId: S, chaveExterna: TEL, ultimaMensagemEm: t(0), ultimaTexto: "oi", ultimaTipo: "TEXT", ultimaDirecao: "in", naoLidas: 0, ...extra });

describe("registrarMensagem", () => {
    it("conversa nova recebida ao vivo nasce com 1 não lida", async () => {
        const { db, linhas } = bancoFalso();
        await registrarMensagem(db, ev());
        expect(linhas).toHaveLength(1);
        expect(linhas[0]).toMatchObject({ chaveExterna: TEL, naoLidas: 1, ultimaDirecao: "in", ultimaTexto: "oi" });
    });
    it("conversa nova enviada por nós ou vinda do histórico nasce sem não lidas", async () => {
        const a = bancoFalso(); await registrarMensagem(a.db, ev({ fromMe: true }));
        const b = bancoFalso(); await registrarMensagem(b.db, ev({ aoVivo: false }));
        expect(a.linhas[0]).toMatchObject({ naoLidas: 0, ultimaDirecao: "out" });
        expect(b.linhas[0].naoLidas).toBe(0);
    });
    it("recebida soma, enviada zera", async () => {
        const { db, linhas } = bancoFalso([linha({ naoLidas: 2 })]);
        await registrarMensagem(db, ev({ timestamp: t(5), texto: "outra" }));
        expect(linhas[0]).toMatchObject({ naoLidas: 3, ultimaTexto: "outra" });
        await registrarMensagem(db, ev({ timestamp: t(6), fromMe: true, texto: "respondi" }));
        expect(linhas[0]).toMatchObject({ naoLidas: 0, ultimaDirecao: "out", ultimaTexto: "respondi" });
    });
    it("mensagem mais antiga que a última não volta o resumo nem soma não lida", async () => {
        const { db, linhas } = bancoFalso([linha({ ultimaMensagemEm: t(10), ultimaTexto: "atual", naoLidas: 1 })]);
        await registrarMensagem(db, ev({ timestamp: t(2), texto: "velha" }));
        expect(linhas[0]).toMatchObject({ ultimaTexto: "atual", naoLidas: 1 });
    });
    it("histórico mais novo atualiza o resumo mas não mexe nas não lidas", async () => {
        const { db, linhas } = bancoFalso([linha({ naoLidas: 4 })]);
        await registrarMensagem(db, ev({ timestamp: t(9), aoVivo: false, texto: "sync" }));
        expect(linhas[0]).toMatchObject({ ultimaTexto: "sync", naoLidas: 4 });
    });
    it("mídia sem legenda guarda tipo e texto vazio", async () => {
        const { db, linhas } = bancoFalso();
        await registrarMensagem(db, ev({ tipo: "AUDIO", texto: "" }));
        expect(linhas[0]).toMatchObject({ ultimaTipo: "AUDIO", ultimaTexto: null });
    });
    it("avisos e canais não viram conversa", async () => {
        const { db, linhas } = bancoFalso();
        await registrarMensagem(db, ev({ chave: "status@broadcast" }));
        await registrarMensagem(db, ev({ chave: "120363@newsletter" }));
        expect(linhas).toHaveLength(0);
    });
    it("erro do banco que não é chave duplicada sobe para quem chamou tratar", async () => {
        const db = { conversa: { findUnique: async () => null, create: async () => { throw new Error("banco fora"); } } } as unknown as ConversaDb;
        await expect(registrarMensagem(db, ev())).rejects.toThrow("banco fora");
    });
});

describe("helpers", () => {
    it("cortarTexto limita em 200 caracteres e devolve null para vazio", () => {
        expect(cortarTexto("a".repeat(300))).toHaveLength(200);
        expect(cortarTexto("   ")).toBeNull();
        expect(cortarTexto(null)).toBeNull();
    });
    it("deveIgnorarJid", () => {
        expect(deveIgnorarJid("status@broadcast")).toBe(true);
        expect(deveIgnorarJid("")).toBe(true);
        expect(deveIgnorarJid(TEL)).toBe(false);
        expect(deveIgnorarJid("1203@g.us")).toBe(false);
    });
});

describe("marcarConversaLida", () => {
    it("zera as não lidas de todos os JIDs da pessoa e só dela", async () => {
        const { db, linhas } = bancoFalso([linha({ id: "a", naoLidas: 3 }), linha({ id: "b", chaveExterna: LID, naoLidas: 2 }), linha({ id: "c", chaveExterna: "outro@s.whatsapp.net", naoLidas: 9 })]);
        await marcarConversaLida(db, S, [TEL, LID]);
        expect(linhas.map((l) => l.naoLidas)).toEqual([0, 0, 9]);
    });
});

describe("fundirConversaLid", () => {
    it("só existe a do LID: passa a chave para o telefone", async () => {
        const { db, linhas } = bancoFalso([linha({ id: "l", chaveExterna: LID, naoLidas: 2 })]);
        await fundirConversaLid(db, S, LID, TEL);
        expect(linhas).toHaveLength(1);
        expect(linhas[0]).toMatchObject({ chaveExterna: TEL, naoLidas: 2 });
    });
    it("existem as duas: fica a do telefone com o resumo da mais recente e as não lidas somadas", async () => {
        const { db, linhas } = bancoFalso([
            linha({ id: "t", chaveExterna: TEL, ultimaMensagemEm: t(1), ultimaTexto: "msg da IA", ultimaDirecao: "out", naoLidas: 0 }),
            linha({ id: "l", chaveExterna: LID, ultimaMensagemEm: t(5), ultimaTexto: "resposta da cliente", ultimaDirecao: "in", naoLidas: 2 }),
        ]);
        await fundirConversaLid(db, S, LID, TEL);
        expect(linhas).toHaveLength(1);
        expect(linhas[0]).toMatchObject({ id: "t", ultimaTexto: "resposta da cliente", naoLidas: 2 });
    });
    it("se a última mensagem foi nossa, as não lidas ficam em zero", async () => {
        const { db, linhas } = bancoFalso([
            linha({ id: "t", ultimaMensagemEm: t(9), ultimaDirecao: "out", naoLidas: 0 }),
            linha({ id: "l", chaveExterna: LID, ultimaMensagemEm: t(5), naoLidas: 4 }),
        ]);
        await fundirConversaLid(db, S, LID, TEL);
        expect(linhas[0].naoLidas).toBe(0);
    });
    it("sem conversa do LID ou com os dois JIDs iguais, não faz nada", async () => {
        const { db, linhas } = bancoFalso([linha({})]);
        await fundirConversaLid(db, S, LID, TEL);
        await fundirConversaLid(db, S, TEL, TEL);
        expect(linhas).toHaveLength(1);
    });
});

describe("limparTextoAntigo", () => {
    it("tira o texto só das conversas cuja última mensagem passou do corte", async () => {
        const { db, linhas } = bancoFalso([linha({ id: "a", ultimaMensagemEm: t(1) }), linha({ id: "b", chaveExterna: LID, ultimaMensagemEm: t(30) })]);
        expect(await limparTextoAntigo(db, t(10))).toBe(1);
        expect(linhas.map((l) => l.ultimaTexto)).toEqual([null, "oi"]);
    });
});

describe("sem erro de chave duplicada no dia a dia", () => {
    it("conversa que já existe não tenta criar (o banco não recebe uma criação que vai falhar)", async () => {
        const { db } = bancoFalso([linha({})]);
        let criacoes = 0;
        const original = db.conversa.create.bind(db.conversa);
        (db.conversa as unknown as { create: unknown }).create = async (a: never) => { criacoes++; return original(a); };
        await registrarMensagem(db, ev({ timestamp: t(3) }));
        expect(criacoes).toBe(0);
    });
});
