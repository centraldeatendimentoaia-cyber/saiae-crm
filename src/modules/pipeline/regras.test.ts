import { describe, expect, it } from "vitest";
import { ETAPAS_PADRAO, decidirMovimento, ehAvanco, etapaAlvo, etapaInicial, etiquetaRepetida, regraDoResultado, etiquetasParaTrocar, planejarEtapas, podeAgirNoNegocio, reposicionar, visaoDoUsuario } from "./regras";
import type { EtapaDto } from "./tipos";

const etapa = (id: string, posicao: number, extra: Partial<EtapaDto> = {}): EtapaDto => ({ id, pipelineId: "f1", nome: `Etapa ${id}`, posicao, cor: "#111111", fecha: null, etiquetaId: null, ...extra });

describe("visaoDoUsuario", () => {
    it("dono da sessão e SUPERADMIN veem tudo; STAFF e acesso compartilhado só os seus", () => {
        expect(visaoDoUsuario({ id: "u1", role: "OWNER" }, { userId: "u1" }).todos).toBe(true);
        expect(visaoDoUsuario({ id: "adm", role: "SUPERADMIN" }, { userId: "u1" }).todos).toBe(true);
        expect(visaoDoUsuario({ id: "s1", role: "STAFF" }, { userId: "u1" }).todos).toBe(false);
        // um OWNER de outra conta com acesso compartilhado também é restrito: não é o dono DESTE número
        expect(visaoDoUsuario({ id: "u2", role: "OWNER" }, { userId: "u1" }).todos).toBe(false);
    });
    it("podeAgirNoNegocio: restrito só no que é dele; negócio sem responsável é só de quem vê tudo", () => {
        const restrita = { todos: false, usuarioId: "s1" };
        expect(podeAgirNoNegocio({ responsavelId: "s1" }, restrita)).toBe(true);
        expect(podeAgirNoNegocio({ responsavelId: "s2" }, restrita)).toBe(false);
        expect(podeAgirNoNegocio({ responsavelId: null }, restrita)).toBe(false);
        expect(podeAgirNoNegocio({ responsavelId: null }, { todos: true, usuarioId: "u1" })).toBe(true);
    });
});

describe("decidirMovimento", () => {
    const aberto = { status: "ABERTO" as const, fechadoEm: null };
    const agora = new Date("2026-12-08T12:00:00Z");
    it("etapa comum (re)abre o negócio e limpa fechamento e motivo", () => {
        const r = decidirMovimento({ fecha: null }, { status: "PERDIDO", fechadoEm: agora }, undefined, agora);
        expect(r).toEqual({ ok: true, status: "ABERTO", fechadoEm: null, motivoPerda: null });
    });
    it("ganho fecha com a data de agora e não exige motivo", () => {
        expect(decidirMovimento({ fecha: "GANHO" }, aberto, undefined, agora)).toEqual({ ok: true, status: "GANHO", fechadoEm: agora, motivoPerda: null });
    });
    it("ganho que já era ganho mantém a data original", () => {
        const antes = new Date("2026-11-01T00:00:00Z");
        expect(decidirMovimento({ fecha: "GANHO" }, { status: "GANHO", fechadoEm: antes }, undefined, agora)).toMatchObject({ fechadoEm: antes });
    });
    it("perdido exige motivo (vazio ou só espaços é recusado) e guarda o motivo aparado", () => {
        expect(decidirMovimento({ fecha: "PERDIDO" }, aberto, "  ", agora)).toEqual({ ok: false, mensagem: "Informe o motivo da perda." });
        expect(decidirMovimento({ fecha: "PERDIDO" }, aberto, undefined, agora).ok).toBe(false);
        expect(decidirMovimento({ fecha: "PERDIDO" }, aberto, " sem retorno ", agora)).toEqual({ ok: true, status: "PERDIDO", fechadoEm: agora, motivoPerda: "sem retorno" });
    });
});

describe("reposicionar", () => {
    it("insere na posição pedida e tira o id da posição antiga", () => {
        expect(reposicionar(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
        expect(reposicionar(["a", "b", "c"], "a", 1)).toEqual(["b", "a", "c"]);
    });
    it("sem posição vai para o fim; posição fora do limite é ajustada", () => {
        expect(reposicionar(["a", "b"], "x")).toEqual(["a", "b", "x"]);
        expect(reposicionar(["a", "b"], "x", 99)).toEqual(["a", "b", "x"]);
        expect(reposicionar(["a", "b"], "x", 0)).toEqual(["x", "a", "b"]);
    });
    it("coluna vazia e id já presente não duplicam", () => {
        expect(reposicionar([], "x", 3)).toEqual(["x"]);
        expect(reposicionar(["a", "x", "b"], "x")).toEqual(["a", "b", "x"]);
    });
});

describe("planejarEtapas", () => {
    const atuais = [etapa("e1", 0), etapa("e2", 1), etapa("e3", 2)];
    const entrada = (id: string | undefined, nome: string, extra = {}) => ({ id, nome, fecha: null, etiquetaId: null, ...extra });
    it("reordena pelo índice, atualiza o que mudou e cria a que não tem id", () => {
        const p = planejarEtapas(atuais, [entrada("e3", "Terceira"), entrada("e1", "Primeira"), entrada("e2", "Segunda"), entrada(undefined, "Nova", { cor: "#ff0000" })], new Map());
        expect(p).toMatchObject({ ok: true, remover: [] });
        if (!p.ok) return;
        expect(p.atualizar.map((e) => [e.id, e.posicao])).toEqual([["e3", 0], ["e1", 1], ["e2", 2]]);
        expect(p.criar).toEqual([{ nome: "Nova", cor: "#ff0000", fecha: null, etiquetaId: null, gatilho: null, posicao: 3 }]);
    });
    it("etapa que sumiu da lista é removida quando está vazia", () => {
        const p = planejarEtapas(atuais, [entrada("e1", "A"), entrada("e2", "B")], new Map([["e1", 4]]));
        expect(p).toMatchObject({ ok: true, remover: ["e3"] });
    });
    it("recusa remover etapa com negócios, id desconhecido e id repetido", () => {
        const r1 = planejarEtapas(atuais, [entrada("e1", "A"), entrada("e2", "B")], new Map([["e3", 2]]));
        expect(r1).toEqual({ ok: false, mensagem: 'A etapa "Etapa e3" tem 2 negócio(s). Mova-os antes de removê-la.' });
        expect(planejarEtapas(atuais, [entrada("fora", "X")], new Map())).toMatchObject({ ok: false });
        expect(planejarEtapas(atuais, [entrada("e1", "A"), entrada("e1", "B"), entrada("e2", "C"), entrada("e3", "D")], new Map())).toMatchObject({ ok: false });
    });
    it("etapa existente sem cor na entrada mantém a cor que já tinha", () => {
        const p = planejarEtapas(atuais, [entrada("e1", "A"), entrada("e2", "B"), entrada("e3", "C")], new Map());
        if (!p.ok) throw new Error("esperava ok");
        expect(p.atualizar[0].cor).toBe("#111111");
    });
});

describe("etapaInicial e etapas padrão", () => {
    it("a etapa de entrada é a primeira por posição que não fecha o negócio", () => {
        expect(etapaInicial([etapa("b", 1), etapa("a", 0, { fecha: "GANHO" }), etapa("c", 2)])?.id).toBe("b");
        expect(etapaInicial([etapa("a", 0, { fecha: "GANHO" })])).toBeNull();
    });
    it("o funil padrão termina em Ganho e Perdido, as duas únicas etapas terminais", () => {
        expect(ETAPAS_PADRAO.filter((e) => e.fecha).map((e) => [e.nome, e.fecha])).toEqual([["Ganho", "GANHO"], ["Perdido", "PERDIDO"]]);
        expect(ETAPAS_PADRAO[ETAPAS_PADRAO.length - 1].fecha).toBe("PERDIDO");
    });
});

describe("etiquetasParaTrocar", () => {
    const etapas = [etapa("a", 0, { etiquetaId: "la" }), etapa("b", 1, { etiquetaId: "lb" }), etapa("c", 2, { etiquetaId: null })];
    it("tira as etiquetas das outras etapas do funil e põe a da nova", () => {
        expect(etiquetasParaTrocar(etapas, etapas[1])).toEqual({ remover: ["la"], adicionar: "lb" });
    });
    it("etapa sem etiqueta só limpa as do funil", () => {
        expect(etiquetasParaTrocar(etapas, etapas[2])).toEqual({ remover: ["la", "lb"], adicionar: null });
    });
    it("funil sem nenhuma etiqueta não faz nada", () => {
        expect(etiquetasParaTrocar([etapa("x", 0)], etapa("x", 0))).toEqual({ remover: [], adicionar: null });
    });
});

describe("etiquetaRepetida", () => {
    it("acha a repetida e ignora vazias", () => {
        expect(etiquetaRepetida([{ etiquetaId: "l1" }, { etiquetaId: null }, { etiquetaId: null }, { etiquetaId: "l1" }])).toBe("l1");
        expect(etiquetaRepetida([{ etiquetaId: "l1" }, { etiquetaId: "l2" }, {}])).toBeNull();
    });
});

describe("etapaAlvo e ehAvanco", () => {
    const etapas = [etapa("a", 0), etapa("b", 1, { gatilho: "conversa" }), etapa("c", 2, { gatilho: "agendado" }), etapa("g", 3, { fecha: "GANHO" }), etapa("p", 4, { fecha: "PERDIDO" })];
    it("acha a etapa pelo gatilho; venda vai à primeira etapa de ganho", () => {
        expect(etapaAlvo(etapas, "cliente_respondeu")?.id).toBe("b");
        expect(etapaAlvo(etapas, "agendamento")?.id).toBe("c");
        expect(etapaAlvo(etapas, "venda")?.id).toBe("g");
    });
    it("funil sem o gatilho não tem alvo", () => {
        expect(etapaAlvo([etapa("a", 0)], "agendamento")).toBeNull();
        expect(etapaAlvo([etapa("a", 0)], "venda")).toBeNull();
    });
    it("só avança, só para negócio aberto", () => {
        expect(ehAvanco(etapas, { etapaId: "a", status: "ABERTO" }, etapas[2])).toBe(true);
        expect(ehAvanco(etapas, { etapaId: "c", status: "ABERTO" }, etapas[1])).toBe(false);
        expect(ehAvanco(etapas, { etapaId: "c", status: "ABERTO" }, etapas[2])).toBe(false);
        expect(ehAvanco(etapas, { etapaId: "a", status: "PERDIDO" }, etapas[2])).toBe(false);
    });
});

describe("regraDoResultado", () => {
    it.each([["agendamento_solicitado", "agendamento"], ["agendamento_confirmado", "agendamento"], ["comparecimento", "venda"], ["venda", "venda"], ["lead_recebido", null]])("%s -> %s", (t, r) => expect(regraDoResultado(t)).toBe(r));
});
