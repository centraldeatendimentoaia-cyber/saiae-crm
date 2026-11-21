import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/api-auth", () => ({ canAccessSession: vi.fn() }));

import { canAccessSession } from "@/lib/api-auth";
import { setupSocket } from "./socket";

function conectar() {
    let aoConectar: (s: unknown) => void = () => {};
    const io = { use: vi.fn(), on: (_: string, cb: (s: unknown) => void) => { aoConectar = cb; } };
    const handlers: Record<string, (arg: string) => Promise<void>> = {};
    const socket = {
        id: "s1",
        data: { user: { userId: "u1", role: "USER" } },
        join: vi.fn(),
        on: (evento: string, cb: (arg: string) => Promise<void>) => { handlers[evento] = cb; },
    };
    setupSocket(io as never);
    aoConectar(socket);
    return { socket, handlers };
}

describe("setupSocket", () => {
    it("entra sozinho na sala social do próprio usuário", () => {
        const { socket } = conectar();
        expect(socket.join).toHaveBeenCalledWith("social:u1");
    });

    it("join-session não lança nem entra na sala quando canAccessSession rejeita", async () => {
        vi.mocked(canAccessSession).mockRejectedValue(new Error("banco fora do ar"));
        const { socket, handlers } = conectar();
        socket.join.mockClear();
        await expect(handlers["join-session"]("sessao-x")).resolves.toBeUndefined();
        expect(socket.join).not.toHaveBeenCalled();
    });

    it("join-session entra na sala quando há acesso", async () => {
        vi.mocked(canAccessSession).mockResolvedValue(true);
        const { socket, handlers } = conectar();
        await handlers["join-session"]("sessao-x");
        expect(socket.join).toHaveBeenCalledWith("sessao-x");
    });
});
