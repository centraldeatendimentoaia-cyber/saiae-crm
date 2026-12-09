import { describe, expect, it } from "vitest";
import { confiancaDoAtor, consolidarPipeline, type EtapaRelatorio, type NegocioRelatorio } from "./relatorio";

const ETAPAS: EtapaRelatorio[] = [
    { id: "novo", nome: "Novo contato", posicao: 0, fecha: null },
    { id: "conv", nome: "Em conversa", posicao: 1, fecha: null, gatilho: "conversa" },
    { id: "agend", nome: "Agendado", posicao: 2, fecha: null, gatilho: "agendado" },
    { id: "ganho", nome: "Ganho", posicao: 3, fecha: "GANHO" },
    { id: "perd", nome: "Perdido", posicao: 4, fecha: "PERDIDO" },
];
const d = (s: string) => new Date(`${s}T12:00:00Z`);
const INI = d("2026-12-01");
const FIM = d("2026-12-31");
const U = "usuario:u1";
const R = "regra:agendamento";

const neg = (id: string, extra: Partial<NegocioRelatorio> = {}): NegocioRelatorio => ({
    id, etapaId: "novo", status: "ABERTO", valorCentavos: 0, motivoPerda: null, criadoEm: d("2026-12-02"), fechadoEm: null,
    movimentos: [{ paraEtapaId: "novo", ator: U, criadoEm: d("2026-12-02") }], ...extra,
});

describe("confiancaDoAtor", () => {
    it.each([["usuario:x", "confirmado"], ["regra:venda", "inferido"], ["ia", "desconhecido"], ["", "desconhecido"], [null, "desconhecido"]])("%s -> %s", (a, c) => expect(confiancaDoAtor(a)).toBe(c));
});

describe("consolidarPipeline", () => {
    it("chegaram: só os criados no período, separando quem criou (pessoa x regra)", () => {
        const r = consolidarPipeline(ETAPAS, [
            neg("a"),
            neg("b", { movimentos: [{ paraEtapaId: "novo", ator: "regra:contato_novo", criadoEm: d("2026-12-03") }], criadoEm: d("2026-12-03") }),
            neg("antigo", { criadoEm: d("2026-11-10"), movimentos: [{ paraEtapaId: "novo", ator: U, criadoEm: d("2026-11-10") }] }),
        ], INI, FIM);
        expect(r.chegaram).toEqual({ confirmado: 1, inferido: 1, desconhecido: 0, total: 2 });
    });
    it("agendaram: conta quem entrou na etapa 'agendado' no período, uma vez, com a confiança mais forte", () => {
        const r = consolidarPipeline(ETAPAS, [
            neg("a", { etapaId: "agend", movimentos: [{ paraEtapaId: "novo", ator: U, criadoEm: d("2026-12-02") }, { paraEtapaId: "agend", ator: R, criadoEm: d("2026-12-04") }, { paraEtapaId: "agend", ator: U, criadoEm: d("2026-12-05") }] }),
            neg("b", { etapaId: "agend", movimentos: [{ paraEtapaId: "novo", ator: U, criadoEm: d("2026-12-02") }, { paraEtapaId: "agend", ator: R, criadoEm: d("2026-12-06") }] }),
            neg("fora", { etapaId: "agend", movimentos: [{ paraEtapaId: "agend", ator: U, criadoEm: d("2026-11-20") }] }),
            neg("nunca"),
        ], INI, FIM);
        expect(r.agendaram).toEqual({ confirmado: 1, inferido: 1, desconhecido: 0, total: 2 });
    });
    it("funil sem etapa 'agendado' não inventa número: agendaram é null", () => {
        expect(consolidarPipeline(ETAPAS.map((e) => ({ ...e, gatilho: null })), [neg("a")], INI, FIM).agendaram).toBeNull();
    });
    it("ganhos e valor ganho separados por quem fechou; fechamento fora do período não conta", () => {
        const fechado = (id: string, ator: string, valor: number, quando: string, criado = "2026-12-02") => neg(id, {
            etapaId: "ganho", status: "GANHO", valorCentavos: valor, criadoEm: d(criado), fechadoEm: d(quando),
            movimentos: [{ paraEtapaId: "novo", ator: U, criadoEm: d(criado) }, { paraEtapaId: "ganho", ator, criadoEm: d(quando) }],
        });
        const r = consolidarPipeline(ETAPAS, [fechado("a", U, 10000, "2026-12-10"), fechado("b", "regra:venda", 25000, "2026-12-12", "2026-12-04"), fechado("c", U, 99900, "2026-11-30", "2026-11-01")], INI, FIM);
        expect(r.ganhos).toEqual({ confirmado: 1, inferido: 1, desconhecido: 0, total: 2 });
        expect(r.valorGanho).toEqual({ confirmado: 10000, inferido: 25000, desconhecido: 0, total: 35000 });
        expect(r.diasMedianosParaGanhar).toBe(8);
    });
    it("perdidos agrupados por motivo, mais frequente primeiro; motivo vazio vira 'Sem motivo informado'", () => {
        const perdido = (id: string, motivo: string | null) => neg(id, {
            etapaId: "perd", status: "PERDIDO", motivoPerda: motivo, fechadoEm: d("2026-12-15"),
            movimentos: [{ paraEtapaId: "novo", ator: U, criadoEm: d("2026-12-02") }, { paraEtapaId: "perd", ator: U, criadoEm: d("2026-12-15") }],
        });
        const r = consolidarPipeline(ETAPAS, [perdido("a", "achou caro"), perdido("b", "Achou caro"), perdido("c", "sem resposta"), perdido("d", null)], INI, FIM);
        expect(r.perdidos.total).toBe(4);
        expect(r.perdasPorMotivo.map((m) => [m.motivo, m.contagem.total])).toEqual([["achou caro", 2], ["Sem motivo informado", 1], ["sem resposta", 1]]);
    });
    it("ganho reaberto e fechado de novo conta uma vez, pelo último fechamento", () => {
        const r = consolidarPipeline(ETAPAS, [neg("a", {
            etapaId: "ganho", status: "GANHO", fechadoEm: d("2026-12-20"),
            movimentos: [{ paraEtapaId: "novo", ator: U, criadoEm: d("2026-12-02") }, { paraEtapaId: "ganho", ator: "regra:venda", criadoEm: d("2026-12-10") }, { paraEtapaId: "novo", ator: U, criadoEm: d("2026-12-12") }, { paraEtapaId: "ganho", ator: U, criadoEm: d("2026-12-20") }],
        })], INI, FIM);
        expect(r.ganhos).toEqual({ confirmado: 1, inferido: 0, desconhecido: 0, total: 1 });
    });
    it("em aberto por etapa é a foto de hoje, só etapas abertas, na ordem do funil", () => {
        const r = consolidarPipeline(ETAPAS, [neg("a", { valorCentavos: 500 }), neg("b", { etapaId: "conv", valorCentavos: 700 }), neg("c", { etapaId: "conv" })], INI, FIM);
        expect(r.emAbertoPorEtapa.map((l) => [l.nome, l.negocios, l.valorCentavos])).toEqual([["Novo contato", 1, 500], ["Em conversa", 2, 700], ["Agendado", 0, 0]]);
    });
    it("sem dados: zeros, sem mediana", () => {
        const r = consolidarPipeline(ETAPAS, [], INI, FIM);
        expect(r.chegaram.total + r.ganhos.total + r.perdidos.total).toBe(0);
        expect(r.diasMedianosParaGanhar).toBeNull();
    });
});
