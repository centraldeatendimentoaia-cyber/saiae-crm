import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
    falha: false,
    avisos: vi.fn(async (_a: { data: { userId: string; message: string }[] }) => ({})),
    mail: vi.fn(async (_m: { to: string }) => true),
}));
vi.mock("@/lib/mailer", () => ({ sendMail: h.mail }));
vi.mock("@/lib/prisma", () => ({
    prisma: {
        session: { findUnique: vi.fn(async () => { if (h.falha) throw new Error("banco"); return { name: "Loja A", userId: "dono" }; }) },
        user: { findMany: vi.fn(async () => [{ id: "dono", email: "dono@exemplo.test" }, { id: "adm", email: "adm@exemplo.test" }]) },
        notification: { createMany: h.avisos },
    },
}));

import { alertarQueda, quedaResolvida } from "./alerta-queda";

beforeEach(() => { h.falha = false; h.avisos.mockClear(); h.mail.mockClear(); quedaResolvida("s1"); });

describe("alerta de queda de sessão", () => {
    it("avisa dono e superadministrador, no painel e por e-mail, e diz quando precisa de QR", async () => {
        await alertarQueda("s1", true);
        expect(h.avisos.mock.calls[0][0].data.map((d) => d.userId)).toEqual(["dono", "adm"]);
        expect(h.avisos.mock.calls[0][0].data[0].message).toContain("QR Code");
        expect(h.mail.mock.calls.map((c) => c[0].to)).toEqual(["dono@exemplo.test", "adm@exemplo.test"]);
    });
    it("um aviso por queda; volta a avisar depois de reconectar", async () => {
        await alertarQueda("s1", false);
        await alertarQueda("s1", false);
        expect(h.avisos).toHaveBeenCalledTimes(1);
        quedaResolvida("s1");
        await alertarQueda("s1", false);
        expect(h.avisos).toHaveBeenCalledTimes(2);
    });
    it("se não conseguir avisar, tenta na próxima", async () => {
        h.falha = true;
        await alertarQueda("s1", false);
        h.falha = false;
        await alertarQueda("s1", false);
        expect(h.avisos).toHaveBeenCalledTimes(1);
    });
});
