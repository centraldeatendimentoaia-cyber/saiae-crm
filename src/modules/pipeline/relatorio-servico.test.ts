import { beforeEach, describe, expect, it } from "vitest";
import { csvRelatorioPipeline } from "./relatorio-csv";
import { criarFunil, criarNegocio, gerarRelatorio, moverNegocio, type Contexto } from "./servico";
import { criarStoreFalso } from "./testes-util";
import type { FunilDto, NegocioDto } from "./tipos";

const DONO = { todos: true, usuarioId: "dono" };
const STAFF1 = { todos: false, usuarioId: "staff1" };
const INI = new Date("2026-12-01T00:00:00Z");
const FIM = new Date("2026-12-31T23:59:59Z");

let f: ReturnType<typeof criarStoreFalso>;
let funil: FunilDto;
const ctx = (sessaoId = "A", visao = DONO): Contexto => ({ store: f.store, sessaoId, sessaoNome: `nome-${sessaoId}`, visao, agora: () => new Date("2026-12-08T15:00:00Z") });
const etapa = (nome: string) => funil.etapas.find((e) => e.nome === nome)!.id;
const criar = async (titulo: string, c = ctx(), valorCentavos = 0) => {
    const r = await criarNegocio(c, { titulo, valorCentavos });
    if (!r.ok) throw new Error(r.mensagem);
    return r.data as NegocioDto;
};

beforeEach(async () => {
    f = criarStoreFalso();
    f.dados.donos.set("A", "dono");
    f.dados.acessos.push({ sessionId: "A", usuarioId: "staff1" });
    const r = await criarFunil(ctx(), "Vendas");
    if (!r.ok) throw new Error(r.mensagem);
    funil = r.data;
});

describe("gerarRelatorio", () => {
    it("conta chegaram, agendaram, fecharam e perderam, e o valor ganho, sempre rotulado por quem agiu", async () => {
        const a = await criar("A", ctx(), 15000);
        const b = await criar("B");
        await criar("C");
        await moverNegocio(ctx(), a.id, { etapaId: etapa("Agendado") });
        await moverNegocio(ctx(), a.id, { etapaId: etapa("Ganho") });
        await moverNegocio(ctx(), b.id, { etapaId: etapa("Perdido"), motivoPerda: "achou caro" });
        const r = await gerarRelatorio(ctx(), INI, FIM);
        if (!r.ok) throw new Error(r.mensagem);
        const { relatorio } = r.data;
        expect(relatorio.chegaram).toMatchObject({ confirmado: 3, total: 3 });
        expect(relatorio.agendaram).toMatchObject({ confirmado: 1, total: 1 });
        expect(relatorio.ganhos).toMatchObject({ confirmado: 1, total: 1 });
        expect(relatorio.valorGanho.total).toBe(15000);
        expect(relatorio.perdidos.total).toBe(1);
        expect(relatorio.perdasPorMotivo[0].motivo).toBe("achou caro");
        expect(relatorio.emAbertoPorEtapa.find((e) => e.nome === "Novo contato")?.negocios).toBe(1);
    });
    it("negócio movido por regra aparece como inferido", async () => {
        const n = await criar("A");
        f.dados.movimentos.push({ negocioId: n.id, deEtapaId: null, paraEtapaId: etapa("Agendado"), ator: "regra:agendamento" });
        const r = await gerarRelatorio(ctx(), INI, FIM);
        if (!r.ok) throw new Error(r.mensagem);
        expect(r.data.relatorio.agendaram).toMatchObject({ confirmado: 0, inferido: 1, total: 1 });
    });
    it("quem não é o dono vê só os próprios negócios e a resposta avisa que a visão é parcial", async () => {
        await criar("Do dono");
        await criar("Do staff", ctx("A", STAFF1));
        const dono = await gerarRelatorio(ctx(), INI, FIM);
        const staff = await gerarRelatorio(ctx("A", STAFF1), INI, FIM);
        if (!dono.ok || !staff.ok) throw new Error("falhou");
        expect([dono.data.visaoTotal, dono.data.relatorio.chegaram.total]).toEqual([true, 2]);
        expect([staff.data.visaoTotal, staff.data.relatorio.chegaram.total]).toEqual([false, 1]);
    });
    it("não mistura números de outro número (sessão)", async () => {
        const outro = await criarFunil(ctx("B", { todos: true, usuarioId: "x" }), "Vendas");
        f.dados.donos.set("B", "x");
        if (!outro.ok) throw new Error(outro.mensagem);
        await criarNegocio(ctx("B", { todos: true, usuarioId: "x" }), { titulo: "De B" });
        await criar("De A");
        const r = await gerarRelatorio(ctx(), INI, FIM);
        if (!r.ok) throw new Error(r.mensagem);
        expect(r.data.relatorio.chegaram.total).toBe(1);
    });
    it("sem funil, pede para criar um; funil de outro número é 404", async () => {
        expect(await gerarRelatorio(ctx("B", { todos: true, usuarioId: "x" }), INI, FIM)).toMatchObject({ ok: false, status: 400 });
        expect(await gerarRelatorio(ctx(), INI, FIM, "inexistente")).toMatchObject({ ok: false, status: 404 });
    });
});

describe("csvRelatorioPipeline", () => {
    it("tem BOM, separador ;, colunas de confiança separadas e a célula do motivo nunca começa com sinal de fórmula", async () => {
        const b = await criar("B");
        await moverNegocio(ctx(), b.id, { etapaId: etapa("Perdido"), motivoPerda: "=HYPERLINK(\"x\")" });
        const r = await gerarRelatorio(ctx(), INI, FIM);
        if (!r.ok) throw new Error(r.mensagem);
        const csv = csvRelatorioPipeline(r.data.relatorio);
        expect(csv.startsWith("﻿indicador;confirmado;inferido;desconhecido;total")).toBe(true);
        expect(csv).toContain("Chegaram (negócios criados);1;0;0;1");
        expect(csv).toContain('"Perdidos: =HYPERLINK');
    });
    it("funil sem etapa 'agendado' sai como não configurado", () => {
        const csv = csvRelatorioPipeline({
            chegaram: { confirmado: 0, inferido: 0, desconhecido: 0, total: 0 }, agendaram: null, ganhos: { confirmado: 0, inferido: 0, desconhecido: 0, total: 0 },
            valorGanho: { confirmado: 0, inferido: 0, desconhecido: 0, total: 0 }, perdidos: { confirmado: 0, inferido: 0, desconhecido: 0, total: 0 },
            perdasPorMotivo: [], diasMedianosParaGanhar: null, emAbertoPorEtapa: [],
        });
        expect(csv).toContain("Agendaram;;;;não configurado");
    });
});

describe("venda espelhada nos resultados", () => {
    const CHAT = "5511@s.whatsapp.net";
    beforeEach(() => { f.dados.conversas.push({ id: "conv-1", sessionId: "A", chave: CHAT }); });
    const comConversa = async () => {
        const r = await criarNegocio(ctx(), { titulo: "Ana", conversaId: "conv-1", valorCentavos: 9000 });
        if (!r.ok) throw new Error(r.mensagem);
        return r.data;
    };

    it("ganho feito por pessoa vira venda do contato (uma só, com o valor); reabrir remove", async () => {
        const n = await comConversa();
        await moverNegocio(ctx(), n.id, { etapaId: etapa("Ganho") });
        expect(f.dados.vendas).toEqual([expect.objectContaining({ negocioId: n.id, contactKey: CHAT, valorCentavos: 9000 })]);
        await moverNegocio(ctx(), n.id, { etapaId: etapa("Proposta") });
        expect(f.dados.vendas).toEqual([]);
    });
    it("negócio sem conversa e perdido não geram venda", async () => {
        const sem = await criar("Sem chat");
        await moverNegocio(ctx(), sem.id, { etapaId: etapa("Ganho") });
        const n = await comConversa();
        await moverNegocio(ctx(), n.id, { etapaId: etapa("Perdido"), motivoPerda: "caro" });
        expect(f.dados.vendas).toEqual([]);
    });
    it("falha ao espelhar não desfaz o ganho", async () => {
        const n = await comConversa();
        f.store.registrarVenda = async () => { throw new Error("banco fora"); };
        const r = await moverNegocio(ctx(), n.id, { etapaId: etapa("Ganho") });
        expect(r.ok && r.data.status).toBe("GANHO");
    });
});
