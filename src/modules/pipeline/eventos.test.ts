import { beforeEach, describe, expect, it } from "vitest";
import { aplicarMensagem, aplicarResultados, type MensagemRecebida } from "./eventos";
import { criarFunil, criarNegocio, moverNegocio, type Contexto } from "./servico";
import { criarStoreFalso } from "./testes-util";
import type { FunilDto, NegocioDto } from "./tipos";

const DONO = { todos: true, usuarioId: "dono" };
const CHAT = "5511@s.whatsapp.net";
const T0 = new Date("2026-12-09T12:00:00Z");

let f: ReturnType<typeof criarStoreFalso>;
let funil: FunilDto;
const ctx = (): Contexto => ({ store: f.store, sessaoId: "A", sessaoNome: "nome-A", visao: DONO });
const msg = (extra: Partial<MensagemRecebida> = {}): MensagemRecebida => ({ sessaoId: "A", chave: CHAT, fromMe: false, aoVivo: true, timestamp: T0, nome: "Ana", ...extra });
const etapa = (nome: string) => funil.etapas.find((e) => e.nome === nome)!;
const negocios = () => f.dados.negocios.filter((n) => n.sessionId === "A");
const ultimoAtor = () => f.dados.movimentos.at(-1)?.ator;
const ligar = (r: Partial<{ contatoNovo: boolean; clienteRespondeu: boolean; agendamento: boolean; venda: boolean }>) => f.store.salvarRegras("A", r);
const novoNegocio = async (): Promise<NegocioDto> => {
    const r = await criarNegocio(ctx(), { titulo: "Ana", conversaId: "conv-1" });
    if (!r.ok) throw new Error(r.mensagem);
    return r.data;
};
const atual = (id: string) => f.dados.negocios.find((n) => n.id === id)!;

beforeEach(async () => {
    f = criarStoreFalso();
    f.dados.donos.set("A", "dono");
    f.dados.conversas.push({ id: "conv-1", sessionId: "A", chave: CHAT });
    const r = await criarFunil(ctx(), "Vendas");
    if (!r.ok) throw new Error(r.mensagem);
    funil = r.data;
});

describe("contato novo", () => {
    it("com a regra desligada (padrão) não cria nada", async () => {
        await aplicarMensagem(f.store, msg());
        expect(negocios()).toHaveLength(0);
    });
    it("cria o negócio na etapa de entrada, com o nome do contato e o autor da regra", async () => {
        await ligar({ contatoNovo: true });
        await aplicarMensagem(f.store, msg());
        expect(negocios()).toHaveLength(1);
        expect(negocios()[0]).toMatchObject({ titulo: "Ana", etapaId: etapa("Novo contato").id, conversaId: "conv-1", origem: "regra:contato_novo" });
        expect(ultimoAtor()).toBe("regra:contato_novo");
    });
    it("sem nome, usa o número", async () => {
        await ligar({ contatoNovo: true });
        await aplicarMensagem(f.store, msg({ nome: null }));
        expect(negocios()[0].titulo).toBe("+5511");
    });
    it("mensagens seguidas (até simultâneas) não duplicam o negócio", async () => {
        await ligar({ contatoNovo: true });
        await Promise.all([aplicarMensagem(f.store, msg()), aplicarMensagem(f.store, msg()), aplicarMensagem(f.store, msg())]);
        expect(negocios()).toHaveLength(1);
    });
    it("quem já teve negócio (mesmo fechado) não ganha outro sozinho", async () => {
        await ligar({ contatoNovo: true });
        const n = await novoNegocio();
        await moverNegocio(ctx(), n.id, { etapaId: etapa("Ganho").id });
        await aplicarMensagem(f.store, msg());
        expect(negocios()).toHaveLength(1);
    });
    it("ignora mensagem enviada por nós, histórico, grupo e conversa ainda não registrada", async () => {
        await ligar({ contatoNovo: true });
        await aplicarMensagem(f.store, msg({ fromMe: true }));
        await aplicarMensagem(f.store, msg({ aoVivo: false }));
        await aplicarMensagem(f.store, msg({ chave: "1203@g.us" }));
        await aplicarMensagem(f.store, msg({ chave: "9999@s.whatsapp.net" }));
        expect(negocios()).toHaveLength(0);
    });
    it("não mexe em outro número", async () => {
        await ligar({ contatoNovo: true });
        await aplicarMensagem(f.store, msg({ sessaoId: "B" }));
        expect(negocios()).toHaveLength(0);
    });
});

describe("cliente respondeu", () => {
    beforeEach(() => ligar({ clienteRespondeu: true }));

    it("sai da entrada para Em conversa quando já tínhamos escrito antes", async () => {
        const n = await novoNegocio();
        f.dados.mensagensEnviadas.push({ sessaoId: "A", chave: CHAT, em: new Date("2026-12-09T11:00:00Z") });
        await aplicarMensagem(f.store, msg());
        expect(atual(n.id).etapaId).toBe(etapa("Em conversa").id);
        expect(ultimoAtor()).toBe("regra:cliente_respondeu");
    });
    it("se nunca escrevemos antes, fica na entrada", async () => {
        const n = await novoNegocio();
        await aplicarMensagem(f.store, msg());
        expect(atual(n.id).etapaId).toBe(etapa("Novo contato").id);
    });
    it("mensagem nossa depois da resposta não conta como 'antes'", async () => {
        const n = await novoNegocio();
        f.dados.mensagensEnviadas.push({ sessaoId: "A", chave: CHAT, em: new Date("2026-12-09T13:00:00Z") });
        await aplicarMensagem(f.store, msg());
        expect(atual(n.id).etapaId).toBe(etapa("Novo contato").id);
    });
    it("negócio que já passou da entrada nunca volta nem muda", async () => {
        const n = await novoNegocio();
        await moverNegocio(ctx(), n.id, { etapaId: etapa("Proposta").id });
        f.dados.mensagensEnviadas.push({ sessaoId: "A", chave: CHAT, em: new Date("2026-12-09T11:00:00Z") });
        await aplicarMensagem(f.store, msg());
        expect(atual(n.id).etapaId).toBe(etapa("Proposta").id);
    });
    it("com a regra de contato novo desligada, não cria negócio", async () => {
        await aplicarMensagem(f.store, msg());
        expect(negocios()).toHaveLength(0);
    });
});

describe("resultados (agenda e caixa)", () => {
    beforeEach(() => ligar({ agendamento: true, venda: true }));

    it("agendamento leva para Agendado; venda fecha como ganho com data de fechamento", async () => {
        const n = await novoNegocio();
        expect(await aplicarResultados(f.store, "A", [{ contactKey: CHAT, tipo: "agendamento_confirmado" }], () => T0)).toBe(1);
        expect(atual(n.id).etapaId).toBe(etapa("Agendado").id);
        expect(ultimoAtor()).toBe("regra:agendamento");
        await aplicarResultados(f.store, "A", [{ contactKey: CHAT, tipo: "venda" }], () => T0);
        expect(atual(n.id)).toMatchObject({ etapaId: etapa("Ganho").id, status: "GANHO", fechadoEm: T0 });
    });
    it("comparecimento também fecha; no mesmo lote, venda vale mais que agendamento, em qualquer ordem", async () => {
        const n = await novoNegocio();
        await aplicarResultados(f.store, "A", [{ contactKey: CHAT, tipo: "comparecimento" }, { contactKey: CHAT, tipo: "agendamento_solicitado" }]);
        expect(atual(n.id).status).toBe("GANHO");
    });
    it("agendamento não recua um negócio que já está adiante, nem mexe em fechado", async () => {
        const n = await novoNegocio();
        await moverNegocio(ctx(), n.id, { etapaId: etapa("Proposta").id });
        expect(await aplicarResultados(f.store, "A", [{ contactKey: CHAT, tipo: "agendamento_confirmado" }])).toBe(0);
        expect(atual(n.id).etapaId).toBe(etapa("Proposta").id);
        await moverNegocio(ctx(), n.id, { etapaId: etapa("Perdido").id, motivoPerda: "caro" });
        expect(await aplicarResultados(f.store, "A", [{ contactKey: CHAT, tipo: "venda" }])).toBe(0);
        expect(atual(n.id).status).toBe("PERDIDO");
    });
    it("cada regra liga sozinha: com venda desligada, só o agendamento age", async () => {
        await ligar({ venda: false });
        const n = await novoNegocio();
        await aplicarResultados(f.store, "A", [{ contactKey: CHAT, tipo: "venda" }]);
        expect(atual(n.id).etapaId).toBe(etapa("Novo contato").id);
        await aplicarResultados(f.store, "A", [{ contactKey: CHAT, tipo: "agendamento_confirmado" }]);
        expect(atual(n.id).etapaId).toBe(etapa("Agendado").id);
    });
    it("tipos desconhecidos e contatos sem negócio são ignorados (nunca cria negócio)", async () => {
        await novoNegocio();
        expect(await aplicarResultados(f.store, "A", [{ contactKey: CHAT, tipo: "outro" }, { contactKey: "7777@s.whatsapp.net", tipo: "venda" }])).toBe(0);
        expect(negocios()).toHaveLength(1);
    });
    it("a etiqueta do chat acompanha o movimento da regra", async () => {
        await novoNegocio();
        await aplicarResultados(f.store, "A", [{ contactKey: CHAT, tipo: "agendamento_confirmado" }]);
        const nomes = f.dados.chatLabels.filter((l) => l.chatJid === CHAT).map((l) => f.dados.etiquetas.find((e) => e.id === l.labelId)!.nome);
        expect(nomes).toEqual(["Vendas · Agendado"]);
    });
});
