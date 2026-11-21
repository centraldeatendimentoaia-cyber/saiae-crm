import { describe, expect, it } from "vitest";
import { classificarRespostaEnvio, removerReenviada, foraDaJanela, imagemSegura, margemCatchUp, proximaPaginaCatchUp, mesclarMensagens, substituirReenvio, unirConversas, type ItemInbox, type MensagemSocial , rotuloContato, conversaCasaBusca } from "./inbox-unificada";

const item = (canal: ItemInbox["canal"], id: string, iso: string): ItemInbox => ({
    canal, id, href: `/x/${id}`, nome: id, previa: "", ultimaEm: new Date(iso), naoLidas: 0,
});

describe("unirConversas", () => {
    it("ordena por ultimaEm decrescente misturando canais", () => {
        const r = unirConversas(
            [item("whatsapp", "w1", "2026-01-01T10:00:00Z"), item("whatsapp", "w2", "2026-01-03T10:00:00Z")],
            [item("instagram", "i1", "2026-01-02T10:00:00Z")],
        );
        expect(r.map(i => i.id)).toEqual(["w2", "i1", "w1"]);
    });

    it("empate mantém a ordem de entrada (WhatsApp antes de social)", () => {
        const r = unirConversas(
            [item("whatsapp", "w1", "2026-01-01T10:00:00Z"), item("whatsapp", "w2", "2026-01-01T10:00:00Z")],
            [item("facebook", "f1", "2026-01-01T10:00:00Z")],
        );
        expect(r.map(i => i.id)).toEqual(["w1", "w2", "f1"]);
    });

    it("aceita listas vazias", () => {
        expect(unirConversas([], [])).toEqual([]);
        expect(unirConversas([], [item("instagram", "i1", "2026-01-01T10:00:00Z")]).map(i => i.id)).toEqual(["i1"]);
    });

    it("não muta as entradas", () => {
        const w = [item("whatsapp", "w1", "2026-01-01T10:00:00Z"), item("whatsapp", "w2", "2026-01-05T10:00:00Z")];
        const s = [item("instagram", "i1", "2026-01-03T10:00:00Z")];
        const copiaW = [...w];
        const r = unirConversas(w, s);
        expect(w).toEqual(copiaW);
        expect(s).toHaveLength(1);
        expect(r).not.toBe(w);
    });
});

const msg = (id: string, iso: string, extra: Partial<MensagemSocial> = {}): MensagemSocial => ({
    id, deMim: false, tipo: "text", conteudo: id, mediaUrl: null, status: "recebida", timestamp: iso, ...extra,
});

describe("mesclarMensagens", () => {
    it("deduplica por id e ordena cronologicamente", () => {
        const r = mesclarMensagens(
            [msg("a", "2026-01-01T10:00:00Z"), msg("c", "2026-01-01T12:00:00Z")],
            [msg("b", "2026-01-01T11:00:00Z"), msg("c", "2026-01-01T12:00:00Z")],
        );
        expect(r.map(m => m.id)).toEqual(["a", "b", "c"]);
    });

    it("a versão nova substitui a antiga com o mesmo id (falhou -> enviada)", () => {
        const r = mesclarMensagens([msg("a", "2026-01-01T10:00:00Z", { status: "falhou" })], [msg("a", "2026-01-01T10:00:00Z", { status: "enviada" })]);
        expect(r).toHaveLength(1);
        expect(r[0].status).toBe("enviada");
    });

    it("não muta as entradas", () => {
        const atuais = [msg("b", "2026-01-01T11:00:00Z")];
        mesclarMensagens(atuais, [msg("a", "2026-01-01T10:00:00Z")]);
        expect(atuais.map(m => m.id)).toEqual(["b"]);
    });
});

describe("foraDaJanela", () => {
    const agora = new Date("2026-01-02T12:00:00Z");
    it("sem entrada do contato está fora", () => expect(foraDaJanela(null, agora)).toBe(true));
    it("23h59 está dentro", () => expect(foraDaJanela("2026-01-01T12:01:00Z", agora)).toBe(false));
    it("exatamente 24h está dentro (igual ao servidor)", () => expect(foraDaJanela("2026-01-01T12:00:00Z", agora)).toBe(false));
    it("mais de 24h está fora", () => expect(foraDaJanela("2026-01-01T11:59:59Z", agora)).toBe(true));
});

describe("substituirReenvio", () => {
    it("remove a falhada reenviada e põe a nova (sucesso)", () => {
        const r = substituirReenvio(
            [msg("a", "2026-01-01T10:00:00Z"), msg("f", "2026-01-01T11:00:00Z", { deMim: true, status: "falhou" })],
            "f",
            msg("n", "2026-01-01T12:00:00Z", { deMim: true, status: "enviada" }),
        );
        expect(r.map(m => m.id)).toEqual(["a", "n"]);
    });

    it("nova falha também substitui: fica só uma bolha falhada", () => {
        const r = substituirReenvio(
            [msg("f", "2026-01-01T11:00:00Z", { status: "falhou" })],
            "f",
            msg("f2", "2026-01-01T12:00:00Z", { status: "falhou" }),
        );
        expect(r.map(m => m.id)).toEqual(["f2"]);
    });

    it("sem mensagem nova (erro de rede) mantém a falhada", () => {
        const atuais = [msg("f", "2026-01-01T11:00:00Z", { status: "falhou" })];
        expect(substituirReenvio(atuais, "f", null)).toEqual(atuais);
    });

    it("sem id reenviado só acrescenta, sem mutar a entrada", () => {
        const atuais = [msg("a", "2026-01-01T10:00:00Z")];
        const r = substituirReenvio(atuais, undefined, msg("n", "2026-01-01T12:00:00Z"));
        expect(r.map(m => m.id)).toEqual(["a", "n"]);
        expect(atuais).toHaveLength(1);
    });
});

describe("catch-up", () => {
    it("margemCatchUp recua 10 minutos e preserva undefined", () => {
        expect(margemCatchUp("2026-01-01T10:00:00.000Z")).toBe("2026-01-01T09:50:00.000Z");
        expect(margemCatchUp(undefined)).toBeUndefined();
        expect(margemCatchUp("lixo")).toBeUndefined();
    });
    it("proximaPaginaCatchUp só continua com página cheia e cursor que avança", () => {
        const m = (n: number) => ({ id: "m" + n, timestamp: new Date(2026, 0, 1, 10, n).toISOString() }) as MensagemSocial;
        const cheia = Array.from({ length: 200 }, (_, i) => m(i % 60));
        expect(proximaPaginaCatchUp(cheia.slice(0, 199), undefined)).toBeNull();
        expect(proximaPaginaCatchUp(cheia, undefined)).toBe(cheia[199].timestamp);
        expect(proximaPaginaCatchUp(cheia, cheia[199].timestamp)).toBeNull(); // sem avanço: evita laço infinito
    });
});

describe("imagemSegura", () => {
    it("aceita só https", () => {
        expect(imagemSegura("https://cdn.exemplo.com/a.jpg")).toBe("https://cdn.exemplo.com/a.jpg");
        for (const u of ["http://x/a.jpg", "javascript:alert(1)", "data:image/png;base64,AA", "//x/a.jpg", "", null, undefined, "nao é url"]) {
            expect(imagemSegura(u)).toBeNull();
        }
    });
});

describe("classificarRespostaEnvio", () => {
    it("ok: status true", () => {
        expect(classificarRespostaEnvio({ status: true, message: null, data: { id: "m1" } })).toBe("ok");
    });
    it("entregue-sem-registro: entregue true com data null", () => {
        expect(classificarRespostaEnvio({ status: false, message: "enviada", data: null, entregue: true })).toBe("entregue-sem-registro");
    });
    it("falhou: status false com a mensagem falhou gravada", () => {
        expect(classificarRespostaEnvio({ status: false, message: "24 horas", data: { id: "m2", status: "falhou" } })).toBe("falhou");
    });
    it("erro: sem corpo, data null sem entregue, ou corpo sem formato", () => {
        expect(classificarRespostaEnvio(null)).toBe("erro");
        expect(classificarRespostaEnvio({ status: false, message: "Not found" })).toBe("erro");
        expect(classificarRespostaEnvio({ status: false, message: "x", data: null })).toBe("erro");
        expect(classificarRespostaEnvio({ status: false, entregue: "true", data: null })).toBe("erro");
        expect(classificarRespostaEnvio("lixo")).toBe("erro");
    });
});

describe("removerReenviada", () => {
    const m = (id: string) => ({ id, timestamp: "2026-01-01T10:00:00Z" }) as MensagemSocial;
    it("remove a bolha reenviada e não altera sem id", () => {
        const atuais = [m("a"), m("b")];
        expect(removerReenviada(atuais, "a").map(x => x.id)).toEqual(["b"]);
        expect(removerReenviada(atuais, undefined)).toBe(atuais);
    });
});

describe("rotuloContato e conversaCasaBusca", () => {
    it("usa o nome quando existe", () => expect(rotuloContato("Ana", "instagram", "1234567")).toBe("Ana"));
    it("sem nome, rotula pelo canal e pelos 4 últimos dígitos", () => {
        expect(rotuloContato(null, "instagram", "17841400000")).toBe("Contato do Instagram · 0000");
        expect(rotuloContato(null, "facebook", "9876543")).toBe("Contato do Facebook · 6543");
    });
    it("busca compara o rótulo e o id completo do contato", () => {
        expect(conversaCasaBusca("Ana", "17841400000", "ana")).toBe(true);
        expect(conversaCasaBusca("Contato do Instagram · 0000", "17841400000", "1784140")).toBe(true);
        expect(conversaCasaBusca("Ana", "1", "bia")).toBe(false);
        expect(conversaCasaBusca("Ana", "1", "  ")).toBe(true);
    });
});
