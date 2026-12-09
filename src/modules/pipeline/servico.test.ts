import { beforeEach, describe, expect, it } from "vitest";
import { criarStoreFalso } from "./testes-util";
import { apagarFunil, atualizarFunil, criarFunil, criarNegocio, editarNegocio, listarFunis, listarNegocios, moverNegocio, type Contexto } from "./servico";
import type { FunilDto, NegocioDto } from "./tipos";

const DONO = { todos: true, usuarioId: "dono" };
const STAFF1 = { todos: false, usuarioId: "staff1" };
const STAFF2 = { todos: false, usuarioId: "staff2" };

let f: ReturnType<typeof criarStoreFalso>;
const ctx = (sessaoId: string, visao = DONO): Contexto => ({ store: f.store, sessaoId, sessaoNome: `nome-${sessaoId}`, visao, agora: () => new Date("2026-12-08T15:00:00Z") });
const dados = <T>(r: { ok: boolean } & Partial<{ data: T }>): T => { if (!r.ok) throw new Error(`esperava ok: ${JSON.stringify(r)}`); return (r as { data: T }).data; };
const etapaPor = (funil: FunilDto, nome: string) => funil.etapas.find((e) => e.nome === nome)!;

beforeEach(() => {
    f = criarStoreFalso();
    f.dados.donos.set("A", "dono");
    f.dados.donos.set("B", "outro-dono");
    f.dados.acessos.push({ sessionId: "A", usuarioId: "staff1" }, { sessionId: "A", usuarioId: "staff2" });
    f.dados.conversas.push({ id: "conv-A1", sessionId: "A" }, { id: "conv-A2", sessionId: "A" }, { id: "conv-B1", sessionId: "B" });
});

describe("funis", () => {
    it("o primeiro funil nasce como padrão, com as etapas padrão em ordem; o segundo não", async () => {
        const f1 = dados<FunilDto>(await criarFunil(ctx("A"), "Vendas"));
        const f2 = dados<FunilDto>(await criarFunil(ctx("A"), "Pós-venda"));
        expect(f1.padrao).toBe(true);
        expect(f2.padrao).toBe(false);
        expect(f1.etapas.map((e) => e.nome)).toEqual(["Novo contato", "Em conversa", "Agendado", "Proposta", "Ganho", "Perdido"]);
    });
    it("nome repetido no mesmo número é 409; em outro número é permitido", async () => {
        await criarFunil(ctx("A"), "Vendas");
        expect(await criarFunil(ctx("A"), "Vendas")).toMatchObject({ ok: false, status: 409 });
        expect((await criarFunil(ctx("B", { todos: true, usuarioId: "outro-dono" }), "Vendas")).ok).toBe(true);
    });
    it("quem não vê tudo não cria, edita nem apaga funil", async () => {
        const funil = dados<FunilDto>(await criarFunil(ctx("A"), "Vendas"));
        expect(await criarFunil(ctx("A", STAFF1), "X")).toMatchObject({ ok: false, status: 403 });
        expect(await atualizarFunil(ctx("A", STAFF1), funil.id, { nome: "Y" })).toMatchObject({ ok: false, status: 403 });
        expect(await apagarFunil(ctx("A", STAFF1), funil.id)).toMatchObject({ ok: false, status: 403 });
    });
    it("lista só os funis do número pedido", async () => {
        await criarFunil(ctx("A"), "Vendas");
        await criarFunil(ctx("B", { todos: true, usuarioId: "outro-dono" }), "Do B");
        expect(dados<FunilDto[]>(await listarFunis(ctx("A"))).map((x) => x.nome)).toEqual(["Vendas"]);
    });
    it("reordena e renomeia etapas; recusa remover etapa com negócio; só apaga funil vazio", async () => {
        const funil = dados<FunilDto>(await criarFunil(ctx("A"), "Vendas"));
        dados(await criarNegocio(ctx("A"), { titulo: "Cliente" }));
        const novas = [...funil.etapas].reverse().map((e) => ({ id: e.id, nome: e.nome, fecha: e.fecha, etiquetaId: null }));
        const r = dados<FunilDto>(await atualizarFunil(ctx("A"), funil.id, { etapas: novas }));
        expect(r.etapas[0].nome).toBe("Perdido");
        const semNovoContato = novas.filter((e) => e.nome !== "Novo contato");
        expect(await atualizarFunil(ctx("A"), funil.id, { etapas: semNovoContato })).toMatchObject({ ok: false, status: 409 });
        expect(await apagarFunil(ctx("A"), funil.id)).toMatchObject({ ok: false, status: 409 });
    });
    it("define outro funil como padrão", async () => {
        const f1 = dados<FunilDto>(await criarFunil(ctx("A"), "Vendas"));
        const f2 = dados<FunilDto>(await criarFunil(ctx("A"), "Pós"));
        await atualizarFunil(ctx("A"), f2.id, { padrao: true });
        const lista = dados<FunilDto[]>(await listarFunis(ctx("A")));
        expect(lista.find((x) => x.id === f1.id)?.padrao).toBe(false);
        expect(lista.find((x) => x.id === f2.id)?.padrao).toBe(true);
    });
});

describe("criar negócio", () => {
    let funil: FunilDto;
    beforeEach(async () => { funil = dados<FunilDto>(await criarFunil(ctx("A"), "Vendas")); });

    it("entra na primeira etapa aberta, no fim da coluna, com histórico de criação", async () => {
        const n1 = dados<NegocioDto>(await criarNegocio(ctx("A"), { titulo: "Ana" }));
        const n2 = dados<NegocioDto>(await criarNegocio(ctx("A"), { titulo: "Bia" }));
        expect(n1.etapaId).toBe(etapaPor(funil, "Novo contato").id);
        expect([n1.posicao, n2.posicao]).toEqual([0, 1]);
        expect(f.dados.movimentos[0]).toMatchObject({ negocioId: n1.id, deEtapaId: null, ator: "usuario:dono" });
    });
    it("sem funil, pede para criar um; funil ou etapa de outro número é 404", async () => {
        expect(await criarNegocio(ctx("B", { todos: true, usuarioId: "outro-dono" }), { titulo: "X" })).toMatchObject({ ok: false, status: 400 });
        expect(await criarNegocio(ctx("B", { todos: true, usuarioId: "outro-dono" }), { titulo: "X", pipelineId: funil.id })).toMatchObject({ ok: false, status: 404 });
        expect(await criarNegocio(ctx("A"), { titulo: "X", etapaId: "etapa-inexistente" })).toMatchObject({ ok: false, status: 404 });
    });
    it("não cria direto numa etapa terminal", async () => {
        expect(await criarNegocio(ctx("A"), { titulo: "X", etapaId: etapaPor(funil, "Ganho").id })).toMatchObject({ ok: false, status: 400 });
    });
    it("conversa de outro número é recusada; segunda conversa aberta no mesmo funil é 409", async () => {
        expect(await criarNegocio(ctx("A"), { titulo: "X", conversaId: "conv-B1" })).toMatchObject({ ok: false, status: 400 });
        dados(await criarNegocio(ctx("A"), { titulo: "Ana", conversaId: "conv-A1" }));
        expect(await criarNegocio(ctx("A"), { titulo: "Ana de novo", conversaId: "conv-A1" })).toMatchObject({ ok: false, status: 409 });
        expect((await criarNegocio(ctx("A"), { titulo: "Outra", conversaId: "conv-A2" })).ok).toBe(true);
    });
    it("cria pelo jid do chat (conversaChave): resolve na própria sessão e recusa chave de outro número ou desconhecida", async () => {
        f.dados.conversas.push({ id: "conv-A3", sessionId: "A", chave: "5511@s.whatsapp.net" }, { id: "conv-B3", sessionId: "B", chave: "5522@s.whatsapp.net" });
        const n = dados<NegocioDto>(await criarNegocio(ctx("A"), { titulo: "Pelo chat", conversaChave: "5511@s.whatsapp.net" }));
        expect(n.conversaId).toBe("conv-A3");
        expect(await criarNegocio(ctx("A"), { titulo: "X", conversaChave: "5522@s.whatsapp.net" })).toMatchObject({ ok: false, status: 400 });
        expect(await criarNegocio(ctx("A"), { titulo: "X", conversaChave: "5511@s.whatsapp.net" })).toMatchObject({ ok: false, status: 409 });
    });
    it("STAFF vira responsável do que cria, mesmo pedindo outro; o dono escolhe quem tem acesso", async () => {
        const dele = dados<NegocioDto>(await criarNegocio(ctx("A", STAFF1), { titulo: "Do staff", responsavelId: "staff2" }));
        expect(dele.responsavelId).toBe("staff1");
        expect(dados<NegocioDto>(await criarNegocio(ctx("A"), { titulo: "Atribuído", responsavelId: "staff2" })).responsavelId).toBe("staff2");
        expect(await criarNegocio(ctx("A"), { titulo: "Sem acesso", responsavelId: "estranho" })).toMatchObject({ ok: false, status: 400 });
        expect(dados<NegocioDto>(await criarNegocio(ctx("A"), { titulo: "Sem dono" })).responsavelId).toBeNull();
    });
});

describe("visão do STAFF", () => {
    let funil: FunilDto;
    let doStaff1: NegocioDto, doStaff2: NegocioDto, semDono: NegocioDto;
    beforeEach(async () => {
        funil = dados<FunilDto>(await criarFunil(ctx("A"), "Vendas"));
        doStaff1 = dados<NegocioDto>(await criarNegocio(ctx("A"), { titulo: "S1", responsavelId: "staff1" }));
        doStaff2 = dados<NegocioDto>(await criarNegocio(ctx("A"), { titulo: "S2", responsavelId: "staff2" }));
        semDono = dados<NegocioDto>(await criarNegocio(ctx("A"), { titulo: "Sem dono" }));
    });
    it("lista só os dele, mesmo pedindo o responsável de outro", async () => {
        expect(dados<NegocioDto[]>(await listarNegocios(ctx("A", STAFF1), {})).map((n) => n.titulo)).toEqual(["S1"]);
        expect(dados<NegocioDto[]>(await listarNegocios(ctx("A", STAFF1), { responsavelId: "staff2" })).map((n) => n.titulo)).toEqual(["S1"]);
        expect(dados<NegocioDto[]>(await listarNegocios(ctx("A"), {})).map((n) => n.titulo).sort()).toEqual(["S1", "S2", "Sem dono"]);
    });
    it("negócio de outro, ou sem responsável, responde 404 para editar e mover (não revela que existe)", async () => {
        const destino = etapaPor(funil, "Em conversa").id;
        for (const alvo of [doStaff2, semDono]) {
            expect(await editarNegocio(ctx("A", STAFF1), alvo.id, { titulo: "x" })).toMatchObject({ ok: false, status: 404 });
            expect(await moverNegocio(ctx("A", STAFF1), alvo.id, { etapaId: destino })).toMatchObject({ ok: false, status: 404 });
        }
        expect((await moverNegocio(ctx("A", STAFF1), doStaff1.id, { etapaId: destino })).ok).toBe(true);
    });
    it("não muda o responsável nem passa o negócio para outro; o dono pode", async () => {
        expect(await editarNegocio(ctx("A", STAFF1), doStaff1.id, { responsavelId: "staff2" })).toMatchObject({ ok: false, status: 403 });
        expect(await editarNegocio(ctx("A", STAFF1), doStaff1.id, { responsavelId: null })).toMatchObject({ ok: false, status: 403 });
        expect(dados<NegocioDto>(await editarNegocio(ctx("A"), doStaff1.id, { responsavelId: "staff2" })).responsavelId).toBe("staff2");
        expect((await editarNegocio(ctx("A", STAFF1), doStaff2.id, { titulo: "agora é meu?" }))).toMatchObject({ ok: false, status: 404 });
    });
    it("edição sem responsável (título, valor, notas) funciona para o dono do negócio", async () => {
        const r = dados<NegocioDto>(await editarNegocio(ctx("A", STAFF2), doStaff2.id, { titulo: "Novo título", valorCentavos: 15000 }));
        expect(r).toMatchObject({ titulo: "Novo título", valorCentavos: 15000, responsavelId: "staff2" });
    });
});

describe("isolamento entre números", () => {
    it("id de negócio ou etapa de outro número nunca é encontrado, nem pelo dono do outro número", async () => {
        const funilA = dados<FunilDto>(await criarFunil(ctx("A"), "Vendas"));
        const negA = dados<NegocioDto>(await criarNegocio(ctx("A"), { titulo: "Segredo" }));
        const donoB = { todos: true, usuarioId: "outro-dono" };
        const funilB = dados<FunilDto>(await criarFunil(ctx("B", donoB), "Vendas"));

        expect(await editarNegocio(ctx("B", donoB), negA.id, { titulo: "invadido" })).toMatchObject({ ok: false, status: 404 });
        expect(await moverNegocio(ctx("B", donoB), negA.id, { etapaId: etapaPor(funilB, "Em conversa").id })).toMatchObject({ ok: false, status: 404 });
        expect(dados<NegocioDto[]>(await listarNegocios(ctx("B", donoB), {}))).toEqual([]);
        // mover um negócio de A para etapa de um funil de B (se o chamador de A tentar) também falha
        expect(await moverNegocio(ctx("A"), negA.id, { etapaId: etapaPor(funilB, "Em conversa").id })).toMatchObject({ ok: false, status: 404 });
        expect(await atualizarFunil(ctx("B", donoB), funilA.id, { nome: "invadido" })).toMatchObject({ ok: false, status: 404 });
        expect(await apagarFunil(ctx("B", donoB), funilA.id)).toMatchObject({ ok: false, status: 404 });
        expect(f.dados.negocios.find((n) => n.id === negA.id)?.titulo).toBe("Segredo");
    });
});

describe("mover negócio", () => {
    let funil: FunilDto;
    beforeEach(async () => { funil = dados<FunilDto>(await criarFunil(ctx("A"), "Vendas")); });
    const novo = async (titulo: string, extra = {}) => dados<NegocioDto>(await criarNegocio(ctx("A"), { titulo, ...extra }));

    it("muda de etapa, vai para o fim da coluna e grava o histórico com o autor", async () => {
        const a = await novo("A"), b = await novo("B");
        const emConversa = etapaPor(funil, "Em conversa").id;
        dados(await moverNegocio(ctx("A"), a.id, { etapaId: emConversa }));
        const r = dados<NegocioDto>(await moverNegocio(ctx("A"), b.id, { etapaId: emConversa }));
        expect(r).toMatchObject({ etapaId: emConversa, posicao: 1, status: "ABERTO" });
        expect(f.dados.movimentos.at(-1)).toMatchObject({ negocioId: b.id, deEtapaId: etapaPor(funil, "Novo contato").id, paraEtapaId: emConversa, ator: "usuario:dono" });
    });
    it("respeita a posição pedida e reordena os vizinhos", async () => {
        const emConversa = etapaPor(funil, "Em conversa").id;
        const [a, b, c] = [await novo("A"), await novo("B"), await novo("C")];
        for (const n of [a, b, c]) await moverNegocio(ctx("A"), n.id, { etapaId: emConversa });
        dados(await moverNegocio(ctx("A"), c.id, { etapaId: emConversa, posicao: 0 }));
        expect(await f.store.idsDaEtapa("A", emConversa)).toEqual([c.id, a.id, b.id]);
    });
    it("mesma etapa sem posição não faz nada e não grava histórico", async () => {
        const a = await novo("A");
        const antes = f.dados.movimentos.length;
        dados(await moverNegocio(ctx("A"), a.id, { etapaId: a.etapaId }));
        expect(f.dados.movimentos.length).toBe(antes);
    });
    it("ganho fecha; perdido sem motivo é 400 e com motivo fecha; voltar a uma etapa aberta reabre", async () => {
        const a = await novo("A");
        const ganho = dados<NegocioDto>(await moverNegocio(ctx("A"), a.id, { etapaId: etapaPor(funil, "Ganho").id }));
        expect(ganho).toMatchObject({ status: "GANHO", motivoPerda: null });
        expect(ganho.fechadoEm).toEqual(new Date("2026-12-08T15:00:00Z"));

        const b = await novo("B");
        expect(await moverNegocio(ctx("A"), b.id, { etapaId: etapaPor(funil, "Perdido").id })).toMatchObject({ ok: false, status: 400 });
        const perdido = dados<NegocioDto>(await moverNegocio(ctx("A"), b.id, { etapaId: etapaPor(funil, "Perdido").id, motivoPerda: "Preço" }));
        expect(perdido).toMatchObject({ status: "PERDIDO", motivoPerda: "Preço" });

        const reaberto = dados<NegocioDto>(await moverNegocio(ctx("A"), b.id, { etapaId: etapaPor(funil, "Proposta").id }));
        expect(reaberto).toMatchObject({ status: "ABERTO", fechadoEm: null, motivoPerda: null });
    });
    it("não reabre um negócio se a conversa já tem outro aberto no funil", async () => {
        const antigo = await novo("Antigo", { conversaId: "conv-A1" });
        dados(await moverNegocio(ctx("A"), antigo.id, { etapaId: etapaPor(funil, "Ganho").id }));
        await novo("Novo da mesma conversa", { conversaId: "conv-A1" });
        expect(await moverNegocio(ctx("A"), antigo.id, { etapaId: etapaPor(funil, "Proposta").id })).toMatchObject({ ok: false, status: 409 });
    });
    it("etapa de outro funil do mesmo número é recusada (negócio não troca de funil por aqui)", async () => {
        const outro = dados<FunilDto>(await criarFunil(ctx("A"), "Pós-venda"));
        const a = await novo("A");
        expect(await moverNegocio(ctx("A"), a.id, { etapaId: etapaPor(outro, "Em conversa").id })).toMatchObject({ ok: false, status: 404 });
    });
});

describe("etiqueta de estado (P3)", () => {
    const CHAT = "5511@s.whatsapp.net";
    const rotulos = () => f.dados.chatLabels.filter((l) => l.chatJid === CHAT).map((l) => f.dados.etiquetas.find((e) => e.id === l.labelId)!.nome).sort();
    let funil: FunilDto;
    beforeEach(async () => {
        f.dados.conversas.push({ id: "conv-A9", sessionId: "A", chave: CHAT });
        funil = dados<FunilDto>(await criarFunil(ctx("A"), "Vendas"));
    });

    it("o funil nasce com uma etiqueta por etapa, prefixadas pelo nome do funil", () => {
        expect(funil.etapas.every((e) => e.etiquetaId)).toBe(true);
        expect(f.dados.etiquetas.map((e) => e.nome)).toContain("Vendas · Agendado");
    });
    it("negócio novo recebe a etiqueta da etapa de entrada; mover troca só a do funil e preserva as outras", async () => {
        const outra = { id: "l-ia", sessaoNome: "nome-A", nome: "Interesse: corte" };
        f.dados.etiquetas.push(outra);
        f.dados.chatLabels.push({ labelId: outra.id, chatJid: CHAT });
        const n = dados<NegocioDto>(await criarNegocio(ctx("A"), { titulo: "Ana", conversaId: "conv-A9" }));
        expect(rotulos()).toEqual(["Interesse: corte", "Vendas · Novo contato"]);
        dados(await moverNegocio(ctx("A"), n.id, { etapaId: etapaPor(funil, "Agendado").id }));
        expect(rotulos()).toEqual(["Interesse: corte", "Vendas · Agendado"]);
    });
    it("fechar como ganho troca para a etiqueta de Ganho", async () => {
        const n = dados<NegocioDto>(await criarNegocio(ctx("A"), { titulo: "Ana", conversaId: "conv-A9" }));
        dados(await moverNegocio(ctx("A"), n.id, { etapaId: etapaPor(funil, "Ganho").id }));
        expect(rotulos()).toEqual(["Vendas · Ganho"]);
    });
    it("negócio sem conversa não mexe em etiqueta nenhuma", async () => {
        dados(await criarNegocio(ctx("A"), { titulo: "Sem chat" }));
        expect(f.dados.chatLabels).toEqual([]);
    });
    it("falha ao gravar a etiqueta não desfaz o movimento", async () => {
        const n = dados<NegocioDto>(await criarNegocio(ctx("A"), { titulo: "Ana", conversaId: "conv-A9" }));
        f.store.trocarEtiquetasDoChat = async () => { throw new Error("banco fora"); };
        const r = await moverNegocio(ctx("A"), n.id, { etapaId: etapaPor(funil, "Agendado").id });
        expect(dados<NegocioDto>(r).etapaId).toBe(etapaPor(funil, "Agendado").id);
    });
    it("negócio antigo fechado não derruba a etiqueta do negócio aberto da mesma conversa", async () => {
        const velho = dados<NegocioDto>(await criarNegocio(ctx("A"), { titulo: "Velho", conversaId: "conv-A9" }));
        dados(await moverNegocio(ctx("A"), velho.id, { etapaId: etapaPor(funil, "Ganho").id }));
        const novo = dados<NegocioDto>(await criarNegocio(ctx("A"), { titulo: "Novo", conversaId: "conv-A9" }));
        dados(await moverNegocio(ctx("A"), novo.id, { etapaId: etapaPor(funil, "Proposta").id }));
        // editar/mover o velho dentro das etapas fechadas não pode tirar "Proposta"
        dados(await moverNegocio(ctx("A"), velho.id, { etapaId: etapaPor(funil, "Ganho").id, posicao: 0 }));
        expect(rotulos()).toEqual(["Vendas · Proposta"]);
    });
    it("etiqueta de outro número ou repetida em duas etapas é recusada ao editar etapas", async () => {
        f.dados.etiquetas.push({ id: "l-B", sessaoNome: "nome-B", nome: "de B" });
        const base = funil.etapas.map((e) => ({ id: e.id, nome: e.nome, fecha: e.fecha, etiquetaId: e.etiquetaId }));
        expect(await atualizarFunil(ctx("A"), funil.id, { etapas: base.map((e, i) => (i === 0 ? { ...e, etiquetaId: "l-B" } : e)) })).toMatchObject({ ok: false, status: 400 });
        expect(await atualizarFunil(ctx("A"), funil.id, { etapas: base.map((e, i) => (i === 1 ? { ...e, etiquetaId: base[0].etiquetaId } : e)) })).toMatchObject({ ok: false, status: 400 });
    });
    it("ligar uma etiqueta a uma etapa passa a valer para os negócios que já estão nela", async () => {
        const n = dados<NegocioDto>(await criarNegocio(ctx("A"), { titulo: "Ana", conversaId: "conv-A9" }));
        f.dados.etiquetas.push({ id: "l-nova", sessaoNome: "nome-A", nome: "Nova de entrada" });
        const base = funil.etapas.map((e) => ({ id: e.id, nome: e.nome, fecha: e.fecha, etiquetaId: e.etiquetaId }));
        dados(await atualizarFunil(ctx("A"), funil.id, { etapas: base.map((e, i) => (i === 0 ? { ...e, etiquetaId: "l-nova" } : e)) }));
        expect(n.etapaId).toBe(funil.etapas[0].id);
        expect(rotulos()).toEqual(["Nova de entrada"]);
    });
});

describe("negócio de conversa social (fase D)", () => {
    it("conversa que não é do número é recusada, a não ser a que a rota validou", async () => {
        const funil = dados<FunilDto>(await criarFunil(ctx("A"), "Vendas"));
        expect(await criarNegocio(ctx("A"), { titulo: "IG", conversaId: "social-1" })).toMatchObject({ ok: false, status: 400 });
        const comExcecao = { ...ctx("A"), conversaSocialId: "social-1" };
        const n = dados<NegocioDto>(await criarNegocio(comExcecao, { titulo: "IG", conversaId: "social-1" }));
        expect(n).toMatchObject({ conversaId: "social-1", pipelineId: funil.id, origem: "manual" });
        // a exceção vale só para o id validado, não para outra conversa qualquer
        expect(await criarNegocio(comExcecao, { titulo: "Outra", conversaId: "social-2" })).toMatchObject({ ok: false, status: 400 });
    });

    it("a mesma conversa social não ganha dois negócios abertos no funil", async () => {
        await criarFunil(ctx("A"), "Vendas");
        const c = { ...ctx("A"), conversaSocialId: "social-1" };
        dados(await criarNegocio(c, { titulo: "IG", conversaId: "social-1" }));
        expect(await criarNegocio(c, { titulo: "IG de novo", conversaId: "social-1" })).toMatchObject({ ok: false, status: 409 });
    });

    it("STAFF que cria a partir de conversa social fica como responsável", async () => {
        await criarFunil(ctx("A"), "Vendas");
        const n = dados<NegocioDto>(await criarNegocio({ ...ctx("A", STAFF1), conversaSocialId: "social-1" }, { titulo: "IG", conversaId: "social-1" }));
        expect(n.responsavelId).toBe("staff1");
    });
});
