import { describe, it, expect } from "vitest";
import { agruparJidsEquivalentes } from "@/lib/jid-utils";
import { combinarUltimas, contarNaoLidas, juntarConversas, type LinhaConversa, type RecebidaPorHora } from "./chat-lista";

const TEL = "5561999990000@s.whatsapp.net";
const LID = "123456789@lid";
const linha = (remoteJid: string, seg: number, content = "x"): LinhaConversa => ({ remoteJid, content, timestamp: new Date(seg * 1000), type: "TEXT" });

describe("juntarConversas", () => {
    it("junta a conversa do telefone (IA envia) com a do LID (cliente responde)", () => {
        const classes = agruparJidsEquivalentes([{ jid: TEL, lid: LID }]);
        const r = juntarConversas([linha(LID, 20, "resposta da cliente"), linha(TEL, 10, "msg da IA")], classes);
        expect(r).toHaveLength(1);
        expect(r[0].jid).toBe(TEL);
        expect(r[0].jids.sort()).toEqual([LID, TEL].sort());
        expect(r[0].ultima.content).toBe("resposta da cliente");
    });
    it("sem ligação conhecida, mantém as conversas separadas", () => {
        const r = juntarConversas([linha(LID, 20), linha(TEL, 10)], new Map());
        expect(r.map((c) => c.jid)).toEqual([LID, TEL]);
    });
    it("ordena da mais recente para a mais antiga depois de juntar", () => {
        const classes = agruparJidsEquivalentes([{ jid: TEL, lid: LID }]);
        const r = juntarConversas([linha("a@s.whatsapp.net", 30), linha(LID, 20), linha(TEL, 10), linha("b@s.whatsapp.net", 5)], classes);
        expect(r.map((c) => c.jid)).toEqual(["a@s.whatsapp.net", TEL, "b@s.whatsapp.net"]);
    });
});

describe("contarNaoLidas", () => {
    const marco = new Date("2026-10-06T00:00:00Z");
    const t = (dia: number, hora = 12) => new Date(Date.UTC(2026, 11, dia, hora));
    const rec = (remoteJid: string, timestamp: Date, quantidade = 1): RecebidaPorHora => ({ remoteJid, timestamp, quantidade });
    const conversa = { jid: TEL, jids: [TEL, LID] };

    it("sem leitura nem resposta, conta tudo desde o marco", () => {
        const r = contarNaoLidas([conversa], [rec(TEL, t(1)), rec(LID, t(2), 3)], new Map(), new Map(), marco);
        expect(r.get(TEL)).toBe(4);
    });
    it("responder pelo celular encerra o aviso: só contam as recebidas DEPOIS da última enviada", () => {
        const r = contarNaoLidas([conversa], [rec(TEL, t(1)), rec(TEL, t(2)), rec(TEL, t(5), 2)], new Map(), new Map([[TEL, t(3)]]), marco);
        expect(r.get(TEL)).toBe(2);
    });
    it("a última enviada vale para o telefone e para o LID da mesma pessoa", () => {
        const r = contarNaoLidas([conversa], [rec(LID, t(2), 5)], new Map(), new Map([[TEL, t(3)]]), marco);
        expect(r.get(TEL)).toBe(0);
    });
    it("vale a mais recente entre marco, leitura no painel e resposta", () => {
        const recebidas = [rec(TEL, t(2)), rec(TEL, t(4)), rec(TEL, t(6))];
        expect(contarNaoLidas([conversa], recebidas, new Map([[TEL, t(5)]]), new Map([[TEL, t(3)]]), marco).get(TEL)).toBe(1);
        expect(contarNaoLidas([conversa], recebidas, new Map([[TEL, t(3)]]), new Map([[TEL, t(5)]]), marco).get(TEL)).toBe(1);
    });
    it("recebida mais antiga que o marco não conta", () => {
        const r = contarNaoLidas([conversa], [rec(TEL, new Date("2026-09-01T00:00:00Z"))], new Map(), new Map(), marco);
        expect(r.get(TEL)).toBe(0);
    });
    it("conversas diferentes não se misturam", () => {
        const outra = { jid: "b@s.whatsapp.net", jids: ["b@s.whatsapp.net"] };
        const r = contarNaoLidas([conversa, outra], [rec(TEL, t(2)), rec("b@s.whatsapp.net", t(2), 7)], new Map(), new Map([[TEL, t(3)]]), marco);
        expect(r.get(TEL)).toBe(0);
        expect(r.get("b@s.whatsapp.net")).toBe(7);
    });
});

describe("combinarUltimas", () => {
    it("texto e tipo vêm da MESMA mensagem escolhida pelo id", () => {
        const ts = new Date(1000);
        const r = combinarUltimas(
            [{ remoteJid: TEL, timestamp: ts, id: "m2" }],
            [{ id: "m1", content: "texto antigo", type: "TEXT" }, { id: "m2", content: null, type: "AUDIO" }],
        );
        expect(r).toEqual([{ remoteJid: TEL, timestamp: ts, content: null, type: "AUDIO" }]);
    });
    it("leva junto quem enviou a última mensagem", () => {
        const r = combinarUltimas([{ remoteJid: TEL, timestamp: new Date(1000), id: "m" }], [{ id: "m", content: "oi", type: "TEXT", fromMe: true }]);
        expect(r[0].fromMe).toBe(true);
    });
    it("id que sumiu entre as duas consultas não derruba a lista", () => {
        const r = combinarUltimas([{ remoteJid: TEL, timestamp: new Date(1000), id: "x" }], []);
        expect(r).toHaveLength(1);
        expect(r[0].type).toBe("TEXT");
    });
});
