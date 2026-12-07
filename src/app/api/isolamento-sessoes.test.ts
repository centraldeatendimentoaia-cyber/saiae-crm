/// <reference types="vite/client" />
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Empresa A não lê nem altera a sessão da empresa B. Percorre TODA rota com [sessionId] usando o api-auth real:
 * o banco simulado só responde às consultas de autorização; qualquer outra consulta, ou uso do WhatsApp, é anotada.
 */
const h = vi.hoisted(() => {
    const SESSOES = [
        { id: "db-a", sessionId: "empresa-a", userId: "dono-a" },
        { id: "db-b", sessionId: "empresa-b", userId: "dono-b" },
    ];
    const ACESSOS = [{ sessionId: "db-b", userId: "equipe-compartilhada" }];
    const estado = { usuario: "dono-a", alvo: "", vazou: [] as string[] };
    const casa = (s: any, where: any): boolean =>
        where.OR ? where.OR.some((w: any) => casa(s, w)) : Object.entries(where).every(([k, v]) => (s as any)[k] === v);
    const buscarSessao = async ({ where }: any) => SESSOES.find((s) => casa(s, where)) ?? null;
    const autorizacao: Record<string, (a: any) => Promise<any>> = {
        "session.findFirst": buscarSessao,
        "session.findUnique": buscarSessao,
        "sessionAccess.findUnique": async ({ where }: any) =>
            ACESSOS.find((a) => a.sessionId === where.sessionId_userId.sessionId && a.userId === where.sessionId_userId.userId) ?? null,
        "user.findUnique": async () => ({ id: estado.usuario, email: "x@exemplo.test", name: "x", role: "OWNER" }),
        "user.findFirst": async () => null,
        "label.findUnique": async () => ({ id: "l1", sessionId: estado.alvo }),
    };
    const prisma: any = new Proxy({}, {
        get: (_t, modelo: string) =>
            new Proxy(async () => { estado.vazou.push(`prisma.${modelo}`); return []; }, {
                get: (_f, metodo: string) => async (args: any) => {
                    const conhecida = autorizacao[`${modelo}.${metodo}`];
                    if (conhecida) return conhecida(args);
                    estado.vazou.push(`prisma.${modelo}.${metodo}`);
                    return null;
                },
            }),
    });
    const waManager = new Proxy({}, { get: (_t, nome: string) => () => { estado.vazou.push(`waManager.${nome}`); return null; } });
    return { estado, prisma, waManager };
});

// A validação de entrada vem antes da checagem de acesso em várias rotas: aqui ela sempre aceita, para a checagem ser exercida.
vi.mock("@/lib/validate", async (orig) => {
    const real = await orig<typeof import("@/lib/validate")>();
    const aceito = () => ({
        ok: true as const,
        data: {
            numbers: ["5561999990001"], message: { text: "oi" }, text: "oi", name: "x", emoji: "x", jids: ["j"], toJids: ["j"], recipients: ["j"], participants: ["j"], action: "add",
            fromJid: "j", messageId: "m1", jid: "j", keyword: "k", response: "r", content: "oi", sendAt: "2030-01-01T10:00:00", triggerType: "EXACT", matchType: "EXACT",
            subject: "x", code: "x", url: "https://exemplo.test", events: ["x"], labelIds: ["l1"], labelId: "l1", archive: true, mute: true, pin: true, presence: "composing",
            duration: 0, setting: "announcement", latitude: 0, longitude: 0, contacts: [{ displayName: "x", vcard: "x" }], question: "q", options: ["a", "b"], sections: [{}], title: "t",
        },
    });
    return { ...real, lerCorpo: vi.fn(async () => aceito()), validar: vi.fn(() => aceito()), lerObjetoOpcional: vi.fn(async () => aceito()) };
});
vi.mock("@/lib/prisma", () => ({ prisma: h.prisma }));
vi.mock("@/lib/auth", () => ({ auth: async () => ({ user: { id: h.estado.usuario, role: "OWNER" } }) }));
vi.mock("@/modules/whatsapp/manager", () => ({ waManager: h.waManager }));

import { NextRequest } from "next/server";

type Handler = (r: NextRequest, c: { params: Promise<Record<string, string>> }) => Promise<Response>;
const modulos = import.meta.glob<Record<string, Handler>>("./**/route.ts");
const rotas = Object.keys(modulos).filter((p) => p.includes("[sessionId]")).sort();
const METODOS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

// Atende às rotas que validam com esquema próprio (sem @/lib/validate).
const CORPO_VALIDO = JSON.stringify({
    subject: "x", participants: ["5561999990001@s.whatsapp.net"], recipients: ["5561999990001@s.whatsapp.net"], message: "oi", name: "x", languageCode: "pt_BR",
});

async function chamar(caminho: string, metodo: string, handler: Handler, sessionId: string) {
    const params: Record<string, string> = {
        sessionId, jid: "5561999990001@s.whatsapp.net", messageId: "m1", replyId: "r1", scheduleId: "s1", labelId: "l1", logId: "g1", id: "i1", action: "restart",
    };
    const url = "http://crm.test/api/" + caminho.slice(2, -"/route.ts".length).replace(/\[(\w+)\]/g, (_, n) => encodeURIComponent(params[n] ?? "x"));
    const temCorpo = metodo !== "GET" && metodo !== "DELETE";
    const formulario = ["/media/route.ts", "/picture/route.ts", "/sticker/route.ts"].some((fim) => caminho.endsWith(fim));
    const corpo = new FormData();
    corpo.set("file", new File(["x"], "x.png", { type: "image/png" }));
    corpo.set("type", "image");
    const req = new NextRequest(`${url}?q=x&jid=j`, {
        method: metodo,
        ...(!temCorpo ? {} : formulario ? { body: corpo } : { body: CORPO_VALIDO, headers: { "content-type": "application/json" } }),
    });
    return handler(req, { params: Promise.resolve(params) });
}

async function acessosIndevidos(usuario: string, sessaoAlheia: string): Promise<string[]> {
    h.estado.usuario = usuario;
    h.estado.alvo = sessaoAlheia;
    const falhas: string[] = [];
    for (const caminho of rotas) {
        const modulo = await modulos[caminho]();
        for (const metodo of METODOS) {
            if (!modulo[metodo]) continue;
            h.estado.vazou = [];
            const status = await chamar(caminho, metodo, modulo[metodo], sessaoAlheia).then((r) => r.status, () => "erro");
            if (![401, 403, 404].includes(status as number) || h.estado.vazou.length) falhas.push(`${metodo} ${caminho} -> ${status} ${h.estado.vazou.join(",")}`);
        }
    }
    return falhas;
}

beforeEach(() => { h.estado.vazou = []; });

describe("isolamento entre empresas nas rotas de sessão", () => {
    it("encontra as rotas", () => {
        expect(rotas.length).toBeGreaterThan(50);
    });
    it("a equipe da empresa A não acessa a sessão da empresa B", async () => {
        expect(await acessosIndevidos("dono-a", "empresa-b")).toEqual([]);
    }, 120_000);
    it("a equipe da empresa B não acessa a sessão da empresa A (nem pelo id interno)", async () => {
        expect(await acessosIndevidos("dono-b", "empresa-a")).toEqual([]);
        expect(await acessosIndevidos("dono-b", "db-a")).toEqual([]);
    }, 120_000);
    it("quem recebeu acesso compartilhado à empresa B lê as conversas dela, e só dela", async () => {
        h.estado.usuario = "equipe-compartilhada";
        const caminho = "./chat/[sessionId]/route.ts";
        const { GET } = await modulos[caminho]();
        expect((await chamar(caminho, "GET", GET, "empresa-b")).status).not.toBe(403);
        expect((await chamar(caminho, "GET", GET, "empresa-a")).status).toBe(403);
    });
});
