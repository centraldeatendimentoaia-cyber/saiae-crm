import { describe, it, expect, vi } from "vitest";

const executar = vi.hoisted(() => vi.fn(async () => 0));
vi.mock("@/lib/prisma", () => ({ prisma: { $executeRawUnsafe: executar } }));

import { applyPlaceholders, backfillContactNames, extractNames, hasPlaceholders, ultimoNomePorContatoSql } from "./personalize";

describe("backfillContactNames", () => {
    it("não usa GROUP_CONCAT (estourava o limite do MySQL com muitas mensagens) e passa só a sessão", async () => {
        executar.mockClear();
        await backfillContactNames("sess-1");
        expect(executar).toHaveBeenCalledTimes(2);
        for (const chamada of executar.mock.calls as unknown as [string, string][]) {
            expect(chamada[0]).not.toMatch(/GROUP_CONCAT/i);
            expect(chamada[0].match(/\?/g)).toHaveLength(1);
            expect(chamada[1]).toBe("sess-1");
        }
    });
    it("só o INSERT limita a contatos de WhatsApp (@s.whatsapp.net)", () => {
        expect(ultimoNomePorContatoSql(true)).toContain("@s.whatsapp.net");
        expect(ultimoNomePorContatoSql(false)).not.toContain("@s.whatsapp.net");
    });
});

describe("extractNames", () => {
    it("normaliza caixa e partículas", () => {
        expect(extractNames("MARIA DA SILVA")).toEqual({ full: "Maria da Silva", first: "Maria" });
    });
    it("remove emojis das pontas", () => {
        expect(extractNames("🌸 Maria ✨")?.first).toBe("Maria");
    });
    it("ignora telefone e texto sem letras", () => {
        expect(extractNames("+55 61 99953-1848")).toBeNull();
        expect(extractNames("")).toBeNull();
        expect(extractNames(null)).toBeNull();
    });
});

describe("applyPlaceholders", () => {
    it("troca {primeironome} e {nome}", () => {
        expect(applyPlaceholders("Oi, {primeironome}!", "maria da silva")).toBe("Oi, Maria!");
        expect(applyPlaceholders("Sra. {nome}", "maria da silva")).toBe("Sra. Maria da Silva");
    });
    it("usa o texto reserva quando o nome é desconhecido", () => {
        expect(applyPlaceholders("Oi, {primeironome|cliente}!", null)).toBe("Oi, cliente!");
    });
    it("sem nome e sem reserva, a variável some junto com a vírgula", () => {
        expect(applyPlaceholders("Oi, {primeironome}!", null)).toBe("Oi!");
    });
    it("não mexe em texto sem variáveis", () => {
        expect(applyPlaceholders("Promoção hoje", "Maria")).toBe("Promoção hoje");
    });
});

describe("hasPlaceholders", () => {
    it("detecta variáveis, repetidamente (regex global não pode reter estado)", () => {
        expect(hasPlaceholders("Oi {nome}")).toBe(true);
        expect(hasPlaceholders("Oi {nome}")).toBe(true);
        expect(hasPlaceholders("Oi")).toBe(false);
    });
});
