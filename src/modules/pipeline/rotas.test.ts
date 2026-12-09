import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { criarStoreFalso } from "./testes-util";

const h = vi.hoisted(() => ({
    usuario: null as { id: string; role: string } | null,
    acesso: true,
    sessoes: [] as { id: string; sessionId: string; userId: string }[],
    store: null as unknown,
}));

vi.mock("@/lib/api-auth", () => ({
    getAuthenticatedUser: vi.fn(async () => h.usuario),
    canAccessSession: vi.fn(async () => h.acesso),
}));
vi.mock("@/modules/resultados/sessao", () => ({
    resolverSessao: vi.fn(async (ref: string) => h.sessoes.find((s) => s.id === ref || s.sessionId === ref) ?? null),
}));
vi.mock("./armazenamento", () => ({ get pipelineStore() { return h.store; } }));

import { POST as criarFunilRota, GET as listarFunisRota } from "@/app/api/pipelines/[sessionId]/route";
import { POST as criarNegocioRota, GET as listarNegociosRota } from "@/app/api/negocios/[sessionId]/route";
import { POST as moverRota } from "@/app/api/negocios/[sessionId]/[id]/mover/route";
import { GET as lerRegrasRota, PUT as salvarRegrasRota } from "@/app/api/pipelines/[sessionId]/regras/route";

let f: ReturnType<typeof criarStoreFalso>;
const req = (url: string, corpo?: unknown) => new NextRequest(`http://localhost${url}`, corpo === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) });
const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) });
const json = async (r: Response) => r.json() as Promise<{ status: boolean; message?: string; data?: any }>; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeEach(() => {
    process.env.PIPELINE_ATIVO = "true";
    f = criarStoreFalso();
    h.store = f.store;
    h.usuario = { id: "dono", role: "OWNER" };
    h.acesso = true;
    h.sessoes = [{ id: "A", sessionId: "loja-a", userId: "dono" }, { id: "B", sessionId: "loja-b", userId: "outro" }];
    f.dados.donos.set("A", "dono");
    f.dados.acessos.push({ sessionId: "A", usuarioId: "staff1" });
});

describe("porta de entrada", () => {
    it("recurso desligado responde 404; sem login 401; sem acesso ao número 403; número inexistente 404", async () => {
        process.env.PIPELINE_ATIVO = "false";
        expect((await listarFunisRota(req("/x"), params({ sessionId: "loja-a" }))).status).toBe(404);
        process.env.PIPELINE_ATIVO = "true";
        h.usuario = null;
        expect((await listarFunisRota(req("/x"), params({ sessionId: "loja-a" }))).status).toBe(401);
        h.usuario = { id: "dono", role: "OWNER" };
        h.acesso = false;
        expect((await listarFunisRota(req("/x"), params({ sessionId: "loja-a" }))).status).toBe(403);
        h.acesso = true;
        expect((await listarFunisRota(req("/x"), params({ sessionId: "nao-existe" }))).status).toBe(404);
    });
    it("a flag só liga com o valor exato 'true'", async () => {
        process.env.PIPELINE_ATIVO = "1";
        expect((await listarFunisRota(req("/x"), params({ sessionId: "loja-a" }))).status).toBe(404);
    });
});

describe("fluxo pelas rotas", () => {
    it("cria funil (201), cria negócio (201) e move para Ganho", async () => {
        const funil = (await json(await criarFunilRota(req("/x", { nome: "Vendas" }), params({ sessionId: "loja-a" })))).data;
        const novo = await criarNegocioRota(req("/x", { titulo: "Ana", valorCentavos: 25000 }), params({ sessionId: "loja-a" }));
        expect(novo.status).toBe(201);
        const negocio = (await json(novo)).data;
        const ganho = funil.etapas.find((e: { nome: string }) => e.nome === "Ganho");
        const r = await moverRota(req("/x", { etapaId: ganho.id }), params({ sessionId: "loja-a", id: negocio.id }));
        expect(r.status).toBe(200);
        expect((await json(r)).data).toMatchObject({ status: "GANHO", valorCentavos: 25000 });
    });
    it("corpo inválido é 400 com mensagem; perdido sem motivo é 400", async () => {
        const funil = (await json(await criarFunilRota(req("/x", { nome: "Vendas" }), params({ sessionId: "loja-a" })))).data;
        const vazio = await criarFunilRota(req("/x", { nome: "   " }), params({ sessionId: "loja-a" }));
        expect(vazio.status).toBe(400);
        expect((await json(vazio)).message).toBeTruthy();
        const negocio = (await json(await criarNegocioRota(req("/x", { titulo: "Ana" }), params({ sessionId: "loja-a" })))).data;
        const perdido = funil.etapas.find((e: { nome: string }) => e.nome === "Perdido");
        expect((await moverRota(req("/x", { etapaId: perdido.id }), params({ sessionId: "loja-a", id: negocio.id }))).status).toBe(400);
        expect((await criarNegocioRota(req("/x", { titulo: "Ana", valorCentavos: -5 }), params({ sessionId: "loja-a" }))).status).toBe(400);
    });
});

describe("STAFF pelas rotas", () => {
    it("vê e move só o que é dele; não cria funil; o negócio dos outros responde 404", async () => {
        const funil = (await json(await criarFunilRota(req("/x", { nome: "Vendas" }), params({ sessionId: "loja-a" })))).data;
        const doDono = (await json(await criarNegocioRota(req("/x", { titulo: "Do dono" }), params({ sessionId: "loja-a" })))).data;

        h.usuario = { id: "staff1", role: "STAFF" };
        const meu = (await json(await criarNegocioRota(req("/x", { titulo: "Do staff" }), params({ sessionId: "loja-a" })))).data;
        expect(meu.responsavelId).toBe("staff1");

        const lista = (await json(await listarNegociosRota(req("/x?responsavelId=dono"), params({ sessionId: "loja-a" })))).data;
        expect(lista.map((n: { titulo: string }) => n.titulo)).toEqual(["Do staff"]);

        const emConversa = funil.etapas.find((e: { nome: string }) => e.nome === "Em conversa").id;
        expect((await moverRota(req("/x", { etapaId: emConversa }), params({ sessionId: "loja-a", id: doDono.id }))).status).toBe(404);
        expect((await moverRota(req("/x", { etapaId: emConversa }), params({ sessionId: "loja-a", id: meu.id }))).status).toBe(200);
        expect((await criarFunilRota(req("/x", { nome: "Outro" }), params({ sessionId: "loja-a" }))).status).toBe(403);
    });
    it("quem tem acesso ao número A não mexe em negócio do número B, mesmo conhecendo o id", async () => {
        await criarFunilRota(req("/x", { nome: "Vendas" }), params({ sessionId: "loja-a" }));
        const negA = (await json(await criarNegocioRota(req("/x", { titulo: "Do A" }), params({ sessionId: "loja-a" })))).data;
        // o mesmo usuário (com acesso concedido ao B, no mock) tenta mover o negócio do A pela URL do B
        const funilB = await f.store.criarFunil("B", "Vendas", true, [{ nome: "Em conversa", cor: "#000000", fecha: null, etiquetaId: null, gatilho: null, posicao: 0 }]);
        h.sessoes[1].userId = "dono";
        f.dados.donos.set("B", "dono");
        const r = await moverRota(req("/x", { etapaId: funilB.etapas[0].id }), params({ sessionId: "loja-b", id: negA.id }));
        expect(r.status).toBe(404);
        expect(f.dados.negocios.find((n) => n.id === negA.id)?.sessionId).toBe("A");
    });
});

describe("regras automáticas", () => {
    const put = (corpo: unknown) => new NextRequest("http://localhost/x", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) });

    it("nascem todas desligadas; o dono liga uma e as outras ficam como estavam", async () => {
        const antes = await json(await lerRegrasRota(req("/x"), params({ sessionId: "loja-a" })));
        expect(antes.data).toEqual({ ia: "desligado", contatoNovo: false, clienteRespondeu: false, agendamento: false, venda: false });
        const depois = await json(await salvarRegrasRota(put({ agendamento: true }), params({ sessionId: "loja-a" })));
        expect(depois.data).toEqual({ ia: "desligado", contatoNovo: false, clienteRespondeu: false, agendamento: true, venda: false });
        expect((await json(await salvarRegrasRota(put({ ia: "sugerir" }), params({ sessionId: "loja-a" })))).data.ia).toBe("sugerir");
        expect((await salvarRegrasRota(put({ ia: "faz-tudo" }), params({ sessionId: "loja-a" }))).status).toBe(400);
    });
    it("quem não é o dono do número não lê nem muda (403), e corpo inválido é 400", async () => {
        h.usuario = { id: "staff1", role: "STAFF" };
        expect((await lerRegrasRota(req("/x"), params({ sessionId: "loja-a" }))).status).toBe(403);
        expect((await salvarRegrasRota(put({ venda: true }), params({ sessionId: "loja-a" }))).status).toBe(403);
        h.usuario = { id: "dono", role: "OWNER" };
        expect((await salvarRegrasRota(put({ venda: "sim" }), params({ sessionId: "loja-a" }))).status).toBe(400);
    });
    it("a configuração de um número não vaza para outro", async () => {
        await salvarRegrasRota(put({ venda: true }), params({ sessionId: "loja-a" }));
        h.usuario = { id: "outro", role: "OWNER" };
        const b = await json(await lerRegrasRota(req("/x"), params({ sessionId: "loja-b" })));
        expect(b.data.venda).toBe(false);
    });
});
