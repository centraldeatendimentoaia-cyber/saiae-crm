import { describe, expect, it } from "vitest";
import { agruparPorEtapa, centavosParaTexto, destinoDoSoltar, indiceFinal, moverLocal, totalDaColuna, valorParaCentavos, type CartaoNegocio } from "./quadro";

const c = (id: string, etapaId: string, posicao: number, valorCentavos = 0): CartaoNegocio => ({
    id, pipelineId: "p", etapaId, conversaId: null, titulo: id, valorCentavos, status: "ABERTO", motivoPerda: null,
    responsavelId: null, previsaoFechamento: null, posicao, notas: null,
});
const ETAPAS = ["e1", "e2", "e3"];

describe("agruparPorEtapa", () => {
    it("cria coluna para toda etapa e ordena por posição", () => {
        const g = agruparPorEtapa(ETAPAS, [c("b", "e1", 1), c("a", "e1", 0), c("x", "e2", 0)]);
        expect(g.e1.map((n) => n.id)).toEqual(["a", "b"]);
        expect(g.e3).toEqual([]);
    });
    it("ignora negócio de etapa desconhecida", () => {
        expect(agruparPorEtapa(ETAPAS, [c("z", "outra", 0)])).toEqual({ e1: [], e2: [], e3: [] });
    });
});

describe("destinoDoSoltar", () => {
    const g = agruparPorEtapa(ETAPAS, [c("a", "e1", 0), c("b", "e1", 1), c("x", "e2", 0)]);
    it("sobre a coluna vai para o fim", () => expect(destinoDoSoltar(g, "e1")).toEqual({ etapaId: "e1", indice: 2 }));
    it("sobre um cartão entra antes dele", () => expect(destinoDoSoltar(g, "b")).toEqual({ etapaId: "e1", indice: 1 }));
    it("alvo desconhecido é null", () => expect(destinoDoSoltar(g, "nada")).toBeNull());
});

describe("moverLocal", () => {
    const g = agruparPorEtapa(ETAPAS, [c("a", "e1", 0), c("b", "e1", 1), c("x", "e2", 0)]);
    it("muda de coluna, reindexa e não altera o original", () => {
        const r = moverLocal(g, "a", "e2", 0)!;
        expect(r.colunas.e1.map((n) => n.id)).toEqual(["b"]);
        expect(r.colunas.e2.map((n) => [n.id, n.posicao, n.etapaId])).toEqual([["a", 0, "e2"], ["x", 1, "e2"]]);
        expect(r.posicao).toBe(0);
        expect(g.e1.map((n) => n.id)).toEqual(["a", "b"]);
    });
    it("limita o índice ao tamanho da coluna", () => expect(moverLocal(g, "a", "e3", 99)!.posicao).toBe(0));
    it("cartão ou coluna inexistente é null", () => {
        expect(moverLocal(g, "nada", "e2", 0)).toBeNull();
        expect(moverLocal(g, "a", "nada", 0)).toBeNull();
    });
});

describe("indiceFinal", () => {
    const g = agruparPorEtapa(ETAPAS, [c("a", "e1", 0), c("b", "e1", 1), c("d", "e1", 2)]);
    it("descendo na mesma coluna, compensa a remoção", () => expect(indiceFinal(g, "a", { etapaId: "e1", indice: 2 })).toBe(1));
    it("subindo na mesma coluna, mantém", () => expect(indiceFinal(g, "d", { etapaId: "e1", indice: 0 })).toBe(0));
    it("em outra coluna, mantém", () => expect(indiceFinal(g, "a", { etapaId: "e2", indice: 0 })).toBe(0));
    it("soltar no fim da própria coluna fica no último lugar", () => expect(indiceFinal(g, "a", { etapaId: "e1", indice: 3 })).toBe(2));
});

describe("valores", () => {
    it("soma da coluna", () => expect(totalDaColuna([c("a", "e1", 0, 1000), c("b", "e1", 1, 550)])).toBe(1550));
    it.each([
        ["", 0], ["10", 1000], ["1.234,50", 123450], ["1234,5", 123450], ["1234.50", 123450], ["R$ 10,00", 1000], ["1.234", 123400],
    ])("valorParaCentavos(%j) = %j", (txt, esperado) => expect(valorParaCentavos(txt)).toBe(esperado));
    it.each(["abc", "10,555", "-5", "1,2,3"])("recusa %j", (txt) => expect(valorParaCentavos(txt)).toBeNull());
    it("centavosParaTexto", () => {
        expect(centavosParaTexto(0)).toBe("");
        expect(centavosParaTexto(123450)).toBe("1234,50");
    });
});
