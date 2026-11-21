import { createHmac } from "crypto";
import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { erroTransitorio, extrairEventos, verificarAssinatura } from "./webhook";

const assina = (corpo: string, segredo: string) => "sha256=" + createHmac("sha256", segredo).update(corpo).digest("hex");

describe("verificarAssinatura", () => {
    const corpo = '{"a":1}';
    it("aceita assinatura válida", () => expect(verificarAssinatura(corpo, assina(corpo, "s"), "s")).toBe(true));
    it("recusa assinatura inválida, de outro segredo ou ausente", () => {
        expect(verificarAssinatura(corpo, assina(corpo, "x"), "s")).toBe(false);
        expect(verificarAssinatura(corpo + " ", assina(corpo, "s"), "s")).toBe(false);
        expect(verificarAssinatura(corpo, null, "s")).toBe(false);
    });
});

const msg = (extra: object, object = "page") => ({
    object,
    entry: [{ id: "PG1", time: 1700000000000, messaging: [{ sender: { id: "C1" }, recipient: { id: "PG1" }, timestamp: 1700000000000, ...extra }] }],
});

describe("extrairEventos", () => {
    it("mensagem de texto do Messenger", () => {
        expect(extrairEventos(msg({ message: { mid: "m1", text: "oi" } }))).toEqual([
            { pageOuIgId: "PG1", contatoId: "C1", idExterno: "m1", texto: "oi", mediaUrl: undefined, eco: false, objeto: "page", timestamp: new Date(1700000000000) },
        ]);
    });
    it("payload do Instagram", () => {
        const r = extrairEventos(msg({ message: { mid: "m2", text: "ola" } }, "instagram"));
        expect(r).toHaveLength(1);
        expect(r[0].texto).toBe("ola");
        expect(r[0].objeto).toBe("instagram");
    });
    it("attachments que não é array não derruba a extração", () => {
        expect(extrairEventos(msg({ message: { mid: "m6", text: "oi", attachments: { type: "image" } } }))).toHaveLength(1);
        expect(extrairEventos(msg({ message: { mid: "m7", attachments: "x" } }))).toEqual([]);
    });
    it("timestamp inválido cai para a data atual", () => {
        for (const timestamp of ["abc", Number.NaN, 1e20, null]) {
            const r = extrairEventos(msg({ timestamp, message: { mid: "m8", text: "oi" } }));
            expect(Number.isNaN(r[0].timestamp.getTime())).toBe(false);
        }
    });
    it("eco usa o destinatário como contato", () => {
        const r = extrairEventos(msg({ sender: { id: "PG1" }, recipient: { id: "C9" }, message: { mid: "m3", text: "resp", is_echo: true } }));
        expect(r[0]).toMatchObject({ eco: true, contatoId: "C9", pageOuIgId: "PG1" });
    });
    it("ignora delivery e read", () => {
        expect(extrairEventos(msg({ delivery: { mids: ["m1"] } }))).toEqual([]);
        expect(extrairEventos(msg({ read: { watermark: 1 } }))).toEqual([]);
    });
    it("anexo de imagem vira mediaUrl; outros anexos sem texto são ignorados", () => {
        const r = extrairEventos(msg({ message: { mid: "m4", attachments: [{ type: "image", payload: { url: "https://x/y.jpg" } }] } }));
        expect(r[0]).toMatchObject({ mediaUrl: "https://x/y.jpg", texto: undefined });
        expect(extrairEventos(msg({ message: { mid: "m5", attachments: [{ type: "audio", payload: { url: "https://x/a" } }] } }))).toEqual([]);
    });
    it("lixo não lança erro", () => {
        expect(extrairEventos(null)).toEqual([]);
        expect(extrairEventos({ object: "whatsapp_business_account" })).toEqual([]);
    });
});

describe("erroTransitorio", () => {
    const conhecido = (code: string) => new Prisma.PrismaClientKnownRequestError("x", { code, clientVersion: "x" });
    it.each(["P1001", "P1002", "P1008", "P1017", "P2024", "P2034"])("código %s é transitório", (code) => {
        expect(erroTransitorio(conhecido(code))).toBe(true);
    });
    it("falha de inicialização e pânico do motor são transitórios", () => {
        expect(erroTransitorio(new Prisma.PrismaClientInitializationError("x", "x"))).toBe(true);
        expect(erroTransitorio(new Prisma.PrismaClientRustPanicError("x", "x"))).toBe(true);
    });
    it.each(["P2000", "P2003", "P2002"])("código %s é determinístico", (code) => {
        expect(erroTransitorio(conhecido(code))).toBe(false);
    });
    it("TypeError, validação e valores estranhos não são transitórios", () => {
        expect(erroTransitorio(new TypeError("x"))).toBe(false);
        expect(erroTransitorio(new Prisma.PrismaClientValidationError("x", { clientVersion: "x" }))).toBe(false);
        expect(erroTransitorio(Object.assign(new Error("x"), { code: "P1001" }))).toBe(false);
        expect(erroTransitorio("texto")).toBe(false);
    });
});
