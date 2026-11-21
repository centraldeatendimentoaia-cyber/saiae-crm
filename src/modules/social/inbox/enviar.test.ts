import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
    conversa: null as any,
    mensagens: [] as any[],
    updates: [] as any[],
    emit: vi.fn(),
    enviarTexto: vi.fn(),
    falhaCriar: null as null | { code?: string },
}));

vi.mock("@/lib/prisma", () => {
    const criar = async ({ data }: any) => {
        if (h.falhaCriar && data.status === "enviada") throw Object.assign(new Error("conteudo secreto do banco"), h.falhaCriar);
        if (h.mensagens.some((m) => m.conversaId === data.conversaId && m.idExterno === data.idExterno)) {
            throw Object.assign(new Error("dup"), { code: "P2002" });
        }
        const m = { id: "m" + (h.mensagens.length + 1), ...data };
        h.mensagens.push(m);
        return m;
    };
    const prisma: any = {
        socialConversa: {
            findFirst: async ({ where }: any) => {
                const c = h.conversa;
                if (!c || c.id !== where.id) return null;
                const dono = where.socialAccount?.userId;
                return dono && dono !== c.socialAccount.userId ? null : c;
            },
            update: async (a: any) => void h.updates.push(a),
        },
        socialMensagem: {
            create: criar,
            findUnique: async ({ where }: any) => {
                const k = where.conversaId_idExterno;
                return h.mensagens.find((m) => m.conversaId === k.conversaId && m.idExterno === k.idExterno) ?? null;
            },
        },
        $transaction: async (fn: any) => fn(prisma),
    };
    return { prisma };
});
vi.mock("../crypto", () => ({ decryptToken: (s: string) => `claro:${s}` }));
vi.mock("../graph", async () => {
    class GraphError extends Error {
        constructor(m: string, public code?: number) {
            super(m);
        }
        get needsReconnect() {
            return this.code === 190;
        }
    }
    return { GraphError, enviarTexto: h.enviarTexto };
});

import { GraphError } from "../graph";
import { buscarConversaAutorizada, ConversaNaoEncontrada, dentroDaJanela, enviarMensagemSocial } from "./enviar";

const hora = 3600_000;

beforeEach(() => {
    h.mensagens = [];
    h.updates = [];
    h.emit.mockClear();
    h.enviarTexto.mockReset();
    h.falhaCriar = null;
    (global as any).io = { to: vi.fn(() => ({ emit: h.emit })) };
    h.conversa = {
        id: "c1",
        contatoId: "igsid1",
        ultimaEntradaEm: new Date(Date.now() - hora),
        socialAccount: { id: "a1", userId: "u1", pageId: "p1", accessToken: "cifrado" },
    };
});

describe("dentroDaJanela", () => {
    const agora = new Date("2026-11-21T12:00:00Z");
    it("23h59 dentro", () => expect(dentroDaJanela(new Date(agora.getTime() - 23 * hora - 59 * 60_000), agora)).toBe(true));
    it("24h01 fora", () => expect(dentroDaJanela(new Date(agora.getTime() - 24 * hora - 60_000), agora)).toBe(false));
    it("null fora", () => expect(dentroDaJanela(null, agora)).toBe(false));
});

describe("enviarMensagemSocial", () => {
    it("sucesso grava enviada com o id da Meta, atualiza a conversa e emite", async () => {
        h.enviarTexto.mockResolvedValue({ idExterno: "mid.1" });
        const r = await enviarMensagemSocial({ conversaId: "c1", userId: "u1", texto: "oi" });
        expect(r.erro).toBeUndefined();
        expect(r.mensagem).toMatchObject({ status: "enviada", deMim: true, idExterno: "mid.1", conteudo: "oi" });
        expect(h.enviarTexto).toHaveBeenCalledWith({ pageId: "p1", pageToken: "claro:cifrado", contatoId: "igsid1", texto: "oi" });
        expect(h.updates[0].data.ultimaPrevia).toBe("oi");
        expect(h.emit).toHaveBeenCalledWith("social.message", { conversaId: "c1", mensagemId: r.mensagem!.id });
    });

    it("o eco do webhook com o mesmo id externo colide no unique e não duplica", async () => {
        h.enviarTexto.mockResolvedValue({ idExterno: "mid.2" });
        await enviarMensagemSocial({ conversaId: "c1", userId: "u1", texto: "oi" });
        await expect(
            (await import("@/lib/prisma")).prisma.socialMensagem.create({ data: { conversaId: "c1", idExterno: "mid.2" } } as any),
        ).rejects.toMatchObject({ code: "P2002" });
        expect(h.mensagens).toHaveLength(1);
    });

    it("se o eco chegou antes, reaproveita a mensagem existente", async () => {
        h.enviarTexto.mockResolvedValue({ idExterno: "mid.3" });
        h.mensagens.push({ id: "eco", conversaId: "c1", idExterno: "mid.3", status: "enviada" });
        const r = await enviarMensagemSocial({ conversaId: "c1", userId: "u1", texto: "oi" });
        expect(r.mensagem!.id).toBe("eco");
        expect(h.mensagens).toHaveLength(1);
    });

    it("envio feito mas gravação falhou: não lança, devolve mensagem null e erro, sem emitir", async () => {
        h.enviarTexto.mockResolvedValue({ idExterno: "mid.5" });
        h.falhaCriar = { code: "P1001" };
        const r = await enviarMensagemSocial({ conversaId: "c1", userId: "u1", texto: "oi" });
        expect(r.mensagem).toBeNull();
        expect(r.erro).toMatch(/enviada, mas ainda não registrada/);
        expect(h.emit).not.toHaveBeenCalled();
        expect(h.mensagens).toHaveLength(0);
    });

    it("fora da janela grava falhou sem chamar a Graph", async () => {
        h.conversa.ultimaEntradaEm = new Date(Date.now() - 25 * hora);
        const r = await enviarMensagemSocial({ conversaId: "c1", userId: "u1", texto: "oi" });
        expect(h.enviarTexto).not.toHaveBeenCalled();
        expect(r.mensagem).toMatchObject({ status: "falhou", conteudo: "oi" });
        expect(r.erro).toMatch(/24 horas/);
        expect(h.updates).toHaveLength(0);
    });

    it("GraphError de token vira falhou com pedido de reconexão, sem lançar", async () => {
        h.enviarTexto.mockRejectedValue(new GraphError("token", 190));
        const r = await enviarMensagemSocial({ conversaId: "c1", userId: "u1", texto: "oi" });
        expect(r.mensagem!.status).toBe("falhou");
        expect(r.erro).toMatch(/Reconecte/);
        expect(h.emit).toHaveBeenCalled();
    });

    it("usuário errado recebe erro de acesso e nada é gravado", async () => {
        await expect(enviarMensagemSocial({ conversaId: "c1", userId: "outro", texto: "oi" })).rejects.toBeInstanceOf(ConversaNaoEncontrada);
        expect(h.mensagens).toHaveLength(0);
        expect(h.enviarTexto).not.toHaveBeenCalled();
    });

    it("administrador pode enviar em conversa alheia", async () => {
        h.enviarTexto.mockResolvedValue({ idExterno: "mid.4" });
        const r = await enviarMensagemSocial({ conversaId: "c1", userId: "admin", texto: "oi", admin: true });
        expect(r.mensagem!.status).toBe("enviada");
        expect(await buscarConversaAutorizada("c1", "admin", true)).not.toBeNull();
    });
});
