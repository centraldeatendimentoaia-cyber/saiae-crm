import { describe, expect, it } from "vitest";
import type { ChatContact } from "./chat-list-parts";
import { aplicarFiltroNaoLidas, aplicarMensagemNaConversa, contagemDaLista, filtroDoServidor, previaDaMensagem, rotuloDeHora, type MensagemSocket } from "./chat-list-formatos";

const ult = (type: string, content: string | null) => ({ type, content, timestamp: "2026-12-08T10:00:00.000Z" });

describe("previaDaMensagem", () => {
    it("áudio, figurinha e imagem sem legenda mostram o tipo, não 'No messages yet'", () => {
        expect(previaDaMensagem(ult("AUDIO", null))).toBe("🎤 Áudio");
        expect(previaDaMensagem(ult("STICKER", null))).toBe("Figurinha");
        expect(previaDaMensagem(ult("IMAGE", null))).toBe("📷 Foto");
        expect(previaDaMensagem(ult("DOCUMENT", ""))).toBe("📄 Documento");
    });
    it("mídia com legenda mostra o tipo e a legenda", () => {
        expect(previaDaMensagem(ult("IMAGE", "Olha o resultado"))).toBe("📷 Foto Olha o resultado");
    });
    it("texto é cortado em 40 caracteres e texto vazio não vira 'sem mensagens'", () => {
        expect(previaDaMensagem(ult("TEXT", "a".repeat(50)))).toBe(`${"a".repeat(40)}…`);
        expect(previaDaMensagem(ult("TEXT", null))).toBe("Mensagem");
    });
    it("sem última mensagem mostra 'Sem mensagens' e tipo desconhecido cai em 'Mensagem'", () => {
        expect(previaDaMensagem(undefined)).toBe("Sem mensagens");
        expect(previaDaMensagem(ult("POLL", null))).toBe("Mensagem");
    });
});

describe("rotuloDeHora", () => {
    const agora = new Date(2026, 11, 8, 10, 0, 0); // 8/12/2026 10:00 local
    it("hoje mostra a hora", () => {
        expect(rotuloDeHora(new Date(2026, 11, 8, 9, 5).toISOString(), agora)).toBe("09:05");
    });
    it("ontem às 22h é 'Ontem', mesmo com menos de 24 horas de diferença", () => {
        expect(rotuloDeHora(new Date(2026, 11, 7, 22, 0).toISOString(), agora)).toBe("Ontem");
    });
    it("até 6 dias mostra o dia da semana e depois a data", () => {
        expect(rotuloDeHora(new Date(2026, 11, 4, 12, 0).toISOString(), agora)).toBe("sex.");
        expect(rotuloDeHora(new Date(2026, 10, 20, 12, 0).toISOString(), agora)).toBe("20/11");
    });
    it("data inválida não quebra a linha", () => {
        expect(rotuloDeHora("lixo", agora)).toBe("");
    });
});

const base: ChatContact = {
    jid: "5561999990000@s.whatsapp.net", name: "Ana", notify: null, profilePic: null, unread: 2,
    lastMessage: { content: "oi", timestamp: "2026-12-08T10:00:00.000Z", type: "TEXT" },
};
const msg = (extra: Partial<MensagemSocket>): MensagemSocket => ({
    remoteJid: base.jid, fromMe: false, content: "nova", timestamp: "2026-12-08T10:05:00.000Z", type: "TEXT", keyId: "K1", ...extra,
});

describe("aplicarMensagemNaConversa", () => {
    it("mensagem recebida nova vira a última e soma uma não lida", () => {
        const r = aplicarMensagemNaConversa(base, msg({}), false, false);
        expect(r.unread).toBe(3);
        expect(r.lastMessage?.content).toBe("nova");
    });
    it("com a conversa aberta zera as não lidas", () => {
        expect(aplicarMensagemNaConversa(base, msg({}), true, false).unread).toBe(0);
    });
    it("mensagem enviada por nós (celular, painel ou IA) zera as não lidas", () => {
        const r = aplicarMensagemNaConversa(base, msg({ fromMe: true }), false, false);
        expect(r.unread).toBe(0);
        expect(r.lastMessage?.content).toBe("nova");
    });
    it("reemissão de mensagem antiga (anti-apagar) não troca a última nem soma não lida", () => {
        const r = aplicarMensagemNaConversa(base, msg({ timestamp: "2026-12-01T09:00:00.000Z", content: "velha" }), false, true);
        expect(r).toBe(base);
        expect(aplicarMensagemNaConversa(base, msg({ timestamp: "2026-12-01T09:00:00.000Z" }), false, false)).toBe(base);
    });
    it("edição da última mensagem já vista só troca o texto", () => {
        const r = aplicarMensagemNaConversa(base, msg({ timestamp: base.lastMessage!.timestamp, content: "oi (editado)" }), false, true);
        expect(r.unread).toBe(2);
        expect(r.lastMessage?.content).toBe("oi (editado)");
    });
    it("conversa sem última mensagem aceita a primeira", () => {
        const r = aplicarMensagemNaConversa({ ...base, lastMessage: undefined, unread: 0 }, msg({}), false, false);
        expect(r.unread).toBe(1);
    });
});

describe("contagemDaLista", () => {
    it("mostra '50+' enquanto há mais páginas e o número exato quando acabou", () => {
        expect(contagemDaLista(50, true)).toBe("50+");
        expect(contagemDaLista(37, false)).toBe("37");
        expect(contagemDaLista(0, false)).toBe("");
    });
});

describe("filtros da lista", () => {
    const a = { ...base, jid: "a@s.whatsapp.net", unread: 3 };
    const b = { ...base, jid: "b@s.whatsapp.net", unread: 0 };
    it("'Não lidas' mantém só quem tem contador; os outros filtros não mexem na lista", () => {
        expect(aplicarFiltroNaoLidas([a, b], "nao_lidas")).toEqual([a]);
        expect(aplicarFiltroNaoLidas([a, b], "todas")).toEqual([a, b]);
        expect(aplicarFiltroNaoLidas([a, b], "grupos")).toEqual([a, b]);
    });
    it("só clientes e grupos vão ao servidor; 'Não lidas' busca tudo", () => {
        expect(filtroDoServidor("clientes")).toBe("clientes");
        expect(filtroDoServidor("grupos")).toBe("grupos");
        expect(filtroDoServidor("nao_lidas")).toBe("todas");
        expect(filtroDoServidor("todas")).toBe("todas");
    });
});
