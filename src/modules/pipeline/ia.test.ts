import { beforeEach, describe, expect, it } from "vitest";
import { aplicarSinalIA, type SinalIA } from "./ia";
import { criarFunil, criarNegocio, decidirSugestao, listarSugestoes, moverNegocio, type Contexto } from "./servico";
import { criarStoreFalso } from "./testes-util";
import type { FunilDto, ModoIa, NegocioDto } from "./tipos";

const DONO = { todos: true, usuarioId: "dono" };
const STAFF = { todos: false, usuarioId: "staff1" };
const CHAT = "5511@s.whatsapp.net";
const AGORA = new Date("2026-12-09T12:00:00Z");

let f: ReturnType<typeof criarStoreFalso>;
let funil: FunilDto;
const ctx = (visao = DONO): Contexto => ({ store: f.store, sessaoId: "A", sessaoNome: "nome-A", visao, agora: () => AGORA });
const sinal = (extra: Partial<SinalIA> = {}): SinalIA => ({ sessaoId: "A", chave: CHAT, tipo: "interesse", detalhe: "Corte", ...extra });
const modo = (ia: ModoIa) => f.store.salvarRegras("A", { ia });
const negocios = () => f.dados.negocios.filter((n) => n.sessionId === "A");
const etapa = (nome: string) => funil.etapas.find((e) => e.nome === nome)!.id;

beforeEach(async () => {
    f = criarStoreFalso();
    f.dados.donos.set("A", "dono");
    f.dados.acessos.push({ sessionId: "A", usuarioId: "staff1" });
    f.dados.conversas.push({ id: "conv-1", sessionId: "A", chave: CHAT });
    f.dados.nomes.set(`A|${CHAT}`, "Ana");
    const r = await criarFunil(ctx(), "Vendas");
    if (!r.ok) throw new Error(r.mensagem);
    funil = r.data;
});

describe("sinal da IA", () => {
    it("desligado (padrão): não cria nem sugere nada", async () => {
        expect(await aplicarSinalIA(f.store, sinal(), () => AGORA)).toBe("ignorado");
        expect(negocios()).toHaveLength(0);
        expect(f.dados.sugestoes).toHaveLength(0);
    });
    it("sugerir: grava a sugestão fora do quadro, com nome do contato e o que a IA percebeu", async () => {
        await modo("sugerir");
        expect(await aplicarSinalIA(f.store, sinal(), () => AGORA)).toBe("sugerido");
        expect(negocios()).toHaveLength(0);
        expect(f.dados.sugestoes[0]).toMatchObject({ titulo: "Ana", motivo: "interesse", conversaId: "conv-1", estado: "pendente" });
        expect(f.dados.sugestoes[0].detalhe).toContain("Corte");
    });
    it("criar: cria o negócio na entrada, origem ia, sem responsável, com valor e nota; histórico com autor ia", async () => {
        await modo("criar");
        expect(await aplicarSinalIA(f.store, sinal({ tipo: "venda", detalhe: "Corte e barba", valorCentavos: 8000 }), () => AGORA)).toBe("criado");
        expect(negocios()[0]).toMatchObject({ titulo: "Ana", origem: "ia", responsavelId: null, valorCentavos: 8000, etapaId: etapa("Novo contato") });
        expect(negocios()[0].notas).toContain("Venda registrada pela IA");
        expect(f.dados.movimentos.at(-1)?.ator).toBe("ia");
    });
    it("nunca duplica: conversa com negócio aberto é ignorada; fechado não impede", async () => {
        await modo("criar");
        const n = (await criarNegocio(ctx(), { titulo: "Manual", conversaId: "conv-1" })) as { ok: true; data: NegocioDto };
        expect(await aplicarSinalIA(f.store, sinal(), () => AGORA)).toBe("ignorado");
        await moverNegocio(ctx(), n.data.id, { etapaId: etapa("Ganho") });
        expect(await aplicarSinalIA(f.store, sinal(), () => AGORA)).toBe("criado");
        expect(negocios()).toHaveLength(2);
    });
    it("sinais simultâneos geram uma só sugestão", async () => {
        await modo("sugerir");
        await Promise.all([aplicarSinalIA(f.store, sinal(), () => AGORA), aplicarSinalIA(f.store, sinal({ tipo: "venda" }), () => AGORA)]);
        expect(f.dados.sugestoes).toHaveLength(1);
    });
    it("recusada: a IA espera 7 dias antes de sugerir de novo", async () => {
        await modo("sugerir");
        await aplicarSinalIA(f.store, sinal(), () => AGORA);
        await decidirSugestao(ctx(), f.dados.sugestoes[0].id, { acao: "recusar" });
        f.dados.sugestoes[0].decididoEm = AGORA;
        expect(await aplicarSinalIA(f.store, sinal(), () => new Date("2026-12-12T12:00:00Z"))).toBe("ignorado");
        expect(await aplicarSinalIA(f.store, sinal(), () => new Date("2026-12-20T12:00:00Z"))).toBe("sugerido");
    });
    it("ignora grupo, conversa não registrada, funil ausente e outro número", async () => {
        await modo("criar");
        expect(await aplicarSinalIA(f.store, sinal({ chave: "1203@g.us" }), () => AGORA)).toBe("ignorado");
        expect(await aplicarSinalIA(f.store, sinal({ chave: "999@s.whatsapp.net" }), () => AGORA)).toBe("ignorado");
        expect(await aplicarSinalIA(f.store, sinal({ sessaoId: "B" }), () => AGORA)).toBe("ignorado");
        expect(negocios()).toHaveLength(0);
    });
    it("a IA nunca move, fecha nem perde: depois de criar, outro sinal não muda a etapa", async () => {
        await modo("criar");
        await aplicarSinalIA(f.store, sinal(), () => AGORA);
        await aplicarSinalIA(f.store, sinal({ tipo: "venda" }), () => AGORA);
        expect(negocios()).toHaveLength(1);
        expect(negocios()[0].status).toBe("ABERTO");
        expect(negocios()[0].etapaId).toBe(etapa("Novo contato"));
    });
});

describe("decidir sugestão", () => {
    beforeEach(async () => {
        await modo("sugerir");
        await aplicarSinalIA(f.store, sinal({ valorCentavos: 5000 }), () => AGORA);
    });

    it("aceitar cria o negócio (origem ia_sugestao, autor da pessoa) e fecha a sugestão", async () => {
        const id = f.dados.sugestoes[0].id;
        const r = await decidirSugestao(ctx(), id, { acao: "aceitar" });
        if (!r.ok) throw new Error(r.mensagem);
        expect(r.data.negocio).toMatchObject({ titulo: "Ana", origem: "ia_sugestao", conversaId: "conv-1", valorCentavos: 5000 });
        expect(f.dados.movimentos.at(-1)?.ator).toBe("usuario:dono");
        expect(f.dados.sugestoes[0]).toMatchObject({ estado: "aceita", negocioId: r.data.negocio!.id });
        expect((await listarSugestoes(ctx()))).toMatchObject({ ok: true, data: [] });
    });
    it("recusar não cria negócio; decidir de novo é 409", async () => {
        const id = f.dados.sugestoes[0].id;
        expect(await decidirSugestao(ctx(), id, { acao: "recusar" })).toMatchObject({ ok: true, data: { estado: "recusada" } });
        expect(negocios()).toHaveLength(0);
        expect(await decidirSugestao(ctx(), id, { acao: "aceitar" })).toMatchObject({ ok: false, status: 409 });
    });
    it("se a criação falha (conversa já tem negócio aberto), a sugestão volta a pendente", async () => {
        await criarNegocio(ctx(), { titulo: "Manual", conversaId: "conv-1" });
        const id = f.dados.sugestoes[0].id;
        expect(await decidirSugestao(ctx(), id, { acao: "aceitar" })).toMatchObject({ ok: false, status: 409 });
        expect(f.dados.sugestoes[0].estado).toBe("pendente");
    });
    it("só o dono vê e decide; sugestão de outro número é 404", async () => {
        const id = f.dados.sugestoes[0].id;
        expect(await listarSugestoes(ctx(STAFF))).toMatchObject({ ok: false, status: 403 });
        expect(await decidirSugestao(ctx(STAFF), id, { acao: "aceitar" })).toMatchObject({ ok: false, status: 403 });
        expect(await decidirSugestao({ ...ctx(), sessaoId: "B" }, id, { acao: "aceitar" })).toMatchObject({ ok: false, status: 404 });
    });
});
