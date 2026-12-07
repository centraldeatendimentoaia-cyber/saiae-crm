import { createRequire } from "module";
import { describe, expect, it, vi } from "vitest";
import { ocultarChavesNoConsole } from "./ocultar-chaves";

const require = createRequire(import.meta.url);

describe("ocultarChavesNoConsole", () => {
    it("a libsignal de verdade fecha e reabre uma sessão sem expor as chaves", () => {
        const SessionRecord = require("libsignal/src/session_record.js");
        const saidas: unknown[][] = [];
        const originais = { log: console.log, info: console.info, warn: console.warn, error: console.error };
        for (const n of ["log", "info", "warn", "error"] as const) console[n] = vi.fn((...a: unknown[]) => void saidas.push(a));
        try {
            ocultarChavesNoConsole();
            const sessao = SessionRecord.createEntry();
            sessao.currentRatchet = { ephemeralKeyPair: { privKey: Buffer.from("SEGREDO") } };
            sessao.indexInfo = { closed: -1 };
            const registro = new SessionRecord();
            registro.closeSession(sessao);
            registro.closeSession(sessao); // já fechada
            registro.openSession(sessao);
        } finally {
            Object.assign(console, originais);
        }
        expect(saidas.map((a) => a[0])).toEqual(["Closing session:", "Session already closed", "Opening session:"]);
        expect(saidas.every((a) => a[1] === "[sessão omitida]")).toBe(true);
    });

    it("não mexe nos outros argumentos", () => {
        const info = vi.fn();
        const alvo = { log: vi.fn(), info, warn: vi.fn(), error: vi.fn() } as unknown as Console;
        ocultarChavesNoConsole(alvo);
        const erro = new Error("x");
        alvo.info("a", 1, null, erro, { b: 2 });
        expect(info).toHaveBeenCalledWith("a", 1, null, erro, { b: 2 });
    });
});
