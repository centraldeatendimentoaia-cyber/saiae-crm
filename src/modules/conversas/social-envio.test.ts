import { describe, expect, it, vi } from "vitest";
import { ErroEnvioSocial } from "@/modules/automacoes/canais/meta-social";
import { responderSocial, type EnvioDeps, type SocialEnvioDb } from "./social-envio";

const AGORA = Date.UTC(2026, 11, 2, 12);
const H = 3_600_000;

function montar(o: { janelaAte?: Date | null; optOut?: boolean; canal?: string; enviar?: EnvioDeps["enviar"]; token?: string; falhaGravar?: boolean } = {}) {
    const conv = { id: "cv1", canal: o.canal ?? "instagram", contaSocialId: "a", chaveExterna: "cliente1", janelaAte: o.janelaAte === undefined ? new Date(AGORA + 2 * H) : o.janelaAte, ultimaMensagemEm: new Date(AGORA - H), ultimaTexto: "oi", ultimaDirecao: "in", naoLidas: 2 };
    const msgs: { idExterno: string; direcao: string; texto: string | null }[] = [];
    const optouts: string[] = o.optOut ? ["social:a|cliente1"] : [];
    const db = {
        conversa: {
            findUnique: async ({ where }: { where: { id: string } }) => (where.id === conv.id ? conv : null),
            updateMany: async ({ data }: { data: Partial<typeof conv> }) => { Object.assign(conv, data); return { count: 1 }; },
        },
        conversaMensagem: { create: async ({ data }: { data: { idExterno: string; direcao: string; texto: string | null } }) => { if (o.falhaGravar) throw new Error("db"); msgs.push(data); return { id: "msg1" }; } },
        socialAccount: {
            findUnique: async ({ where }: { where: { id: string } }) => (where.id === "a" ? { id: "a", userId: "dono", pageId: "pag1", accessToken: o.token ?? "cifrado" } : null),
        },
        socialAccountAccess: { findUnique: async ({ where }: { where: { accountId_userId: { accountId: string; userId: string } } }) => (where.accountId_userId.userId === "staff" && where.accountId_userId.accountId === "a" ? { id: "x" } : null) },
        optOut: { findUnique: async ({ where }: { where: { sessionId_phoneKey: { sessionId: string; phoneKey: string } } }) => (optouts.includes(`${where.sessionId_phoneKey.sessionId}|${where.sessionId_phoneKey.phoneKey}`) ? { id: "o" } : null) },
    } as unknown as SocialEnvioDb;
    const enviar = o.enviar ?? vi.fn(async () => ({ messageId: "mid.1", privada: false }));
    const deps: EnvioDeps = { db, enviar, descriptografar: (c) => (c === "quebrado" ? (() => { throw new Error("x"); })() : `tok:${c}`), agoraMs: () => AGORA };
    return { deps, conv, msgs, enviar };
}
const dono = { id: "dono", role: "OWNER" }, staff = { id: "staff", role: "STAFF" }, intruso = { id: "novo", role: "STAFF" };

describe("responderSocial", () => {
    it("envia pela Meta com a Página, o token e o destinatário certos e grava a resposta", async () => {
        const m = montar();
        const r = await responderSocial(m.deps, dono, "cv1", "Olá! Temos horário às 15h");
        expect(r.ok).toBe(true);
        expect(m.enviar).toHaveBeenCalledWith(expect.objectContaining({ canal: "instagram", pageId: "pag1", token: "tok:cifrado", destinatarioId: "cliente1", texto: "Olá! Temos horário às 15h", janelaAteMs: AGORA + 2 * H, agoraMs: AGORA }));
        expect(m.msgs).toEqual([{ conversaId: "cv1", idExterno: "mid.1", direcao: "out", tipo: "texto", texto: "Olá! Temos horário às 15h", ocorridoEm: new Date(AGORA) }]);
        expect(m.conv).toMatchObject({ ultimaDirecao: "out", naoLidas: 0, ultimaTexto: "Olá! Temos horário às 15h" });
    });

    it("STAFF atribuído responde; sem atribuição e conta alheia dão 404 e nada sai", async () => {
        expect((await responderSocial(montar().deps, staff, "cv1", "oi")).ok).toBe(true);
        const m = montar();
        const r = await responderSocial(m.deps, intruso, "cv1", "oi");
        expect(r).toMatchObject({ ok: false, status: 404 });
        expect(m.enviar).not.toHaveBeenCalled();
        expect(await responderSocial(m.deps, dono, "inexistente", "oi")).toMatchObject({ ok: false, status: 404 });
    });

    it("pessoa que pediu SAIR não recebe resposta", async () => {
        const m = montar({ optOut: true });
        expect(await responderSocial(m.deps, dono, "cv1", "oi")).toMatchObject({ ok: false, status: 409, motivo: "optout" });
        expect(m.enviar).not.toHaveBeenCalled();
    });

    it("janela fechada ou ausente não chega à Meta", async () => {
        for (const janelaAte of [new Date(AGORA - 1), null]) {
            const m = montar({ janelaAte });
            expect(await responderSocial(m.deps, dono, "cv1", "oi")).toMatchObject({ ok: false, status: 409, motivo: "fora_da_janela" });
            expect(m.enviar).not.toHaveBeenCalled();
        }
    });

    it("conta sem token legível pede reconexão", async () => {
        const m = montar({ token: "quebrado", enviar: async (i) => { if (!i.token) throw new ErroEnvioSocial("permanent", "sem_token", "sem token", true); return { messageId: "x", privada: false }; } });
        expect(await responderSocial(m.deps, dono, "cv1", "oi")).toMatchObject({ ok: false, status: 409, motivo: "reconectar" });
        expect(m.msgs).toHaveLength(0);
    });

    it.each([
        [new ErroEnvioSocial("transient", "limite_de_taxa", "taxa"), 429, "tente_depois"],
        [new ErroEnvioSocial("unknown", "resultado_desconhecido", "pode ter saído"), 502, "resultado_desconhecido"],
        [new ErroEnvioSocial("permanent", "texto_invalido", "grande"), 400, "texto_invalido"],
        [new ErroEnvioSocial("policy", "bloqueado", "bloqueado"), 502, "recusado"],
    ])("erro da Meta %#: não grava nada e responde o status certo", async (erro, status, motivo) => {
        const m = montar({ enviar: async () => { throw erro; } });
        expect(await responderSocial(m.deps, dono, "cv1", "oi")).toMatchObject({ ok: false, status, motivo });
        expect(m.msgs).toHaveLength(0);
        expect(m.conv.naoLidas).toBe(2);
    });

    it("erro inesperado não é tratado como não enviado", async () => {
        const m = montar({ enviar: async () => { throw new Error("boom"); } });
        expect(await responderSocial(m.deps, dono, "cv1", "oi")).toMatchObject({ ok: false, status: 502, motivo: "resultado_desconhecido" });
    });

    it("se gravar a resposta falhar depois do envio, ainda é sucesso (a pessoa recebeu)", async () => {
        const m = montar({ falhaGravar: true });
        expect((await responderSocial(m.deps, dono, "cv1", "oi")).ok).toBe(true);
    });
});
