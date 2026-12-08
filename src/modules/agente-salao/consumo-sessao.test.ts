import { describe, expect, it, vi } from "vitest";

const upsert = vi.hoisted(() => vi.fn(async (_a: any) => ({})));
vi.mock("@/lib/prisma", () => ({ prisma: { iaConsumo: { upsert } } }));

import { registrarTokensIa } from "./consumo-sessao";

describe("consumo de IA por sessão", () => {
    it("soma cada tipo de token na chave da sessão e do mês, e ignora zeros", async () => {
        await registrarTokensIa("empresa-a", { entrada: 100, saida: 20, leituraCache: 0, criacaoCache: 0 }, new Date("2026-12-07T12:00:00Z"));
        expect(upsert.mock.calls.map((c) => [c[0].create.lojaCodigo, c[0].create.mes, c[0].update.conversas.increment])).toEqual([
            ["ia:empresa-a", "tokens-entrada:2026-12", 100],
            ["ia:empresa-a", "tokens-saida:2026-12", 20],
        ]);
    });
    it("falha do banco não derruba o atendimento", async () => {
        upsert.mockRejectedValueOnce(new Error("banco"));
        await expect(registrarTokensIa("a", { entrada: 1, saida: 1, leituraCache: 0, criacaoCache: 0 })).resolves.toBeUndefined();
    });
});
