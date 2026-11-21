import { afterEach, describe, expect, it, vi } from "vitest";
import { buscarPerfilContato } from "./graph";

const resposta = (corpo: unknown, ok = true) => vi.fn().mockResolvedValue({ ok, status: ok ? 200 : 400, json: async () => corpo });

afterEach(() => vi.unstubAllGlobals());

describe("buscarPerfilContato", () => {
    it("Instagram: pede name,username,profile_pic e usa name", async () => {
        const f = resposta({ name: " Ana Souza ", username: "ana", profile_pic: "https://cdn/ana.jpg" });
        vi.stubGlobal("fetch", f);
        const r = await buscarPerfilContato({ contatoId: "123", pageToken: "TOK", canal: "instagram" });
        expect(r).toEqual({ nome: "Ana Souza", avatar: "https://cdn/ana.jpg" });
        const url = String(f.mock.calls[0][0]);
        expect(url).toContain("/123?");
        expect(url).toContain("fields=name%2Cusername%2Cprofile_pic");
        expect(url).not.toContain("TOK");
        expect(f.mock.calls[0][1].headers).toEqual({ Authorization: "Bearer TOK" });
    });
    it("Instagram sem name cai para @username", async () => {
        vi.stubGlobal("fetch", resposta({ username: "ana" }));
        expect(await buscarPerfilContato({ contatoId: "1", pageToken: "T", canal: "instagram" })).toEqual({ nome: "@ana", avatar: undefined });
    });
    it("Facebook: junta first_name e last_name; avatar http é descartado", async () => {
        const f = resposta({ first_name: "Bia", last_name: "Lima", profile_pic: "http://inseguro/x.jpg" });
        vi.stubGlobal("fetch", f);
        expect(await buscarPerfilContato({ contatoId: "9", pageToken: "T", canal: "facebook" })).toEqual({ nome: "Bia Lima", avatar: undefined });
        expect(String(f.mock.calls[0][0])).toContain("fields=first_name%2Clast_name%2Cprofile_pic");
    });
    it("erro da Graph devolve null sem lançar", async () => {
        vi.stubGlobal("fetch", resposta({ error: { message: "sem permissão", code: 200 } }, false));
        expect(await buscarPerfilContato({ contatoId: "1", pageToken: "T", canal: "instagram" })).toBeNull();
    });
    it("fetch abortado (timeout) devolve null", async () => {
        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(Object.assign(new Error("abortado"), { name: "AbortError" })));
        expect(await buscarPerfilContato({ contatoId: "1", pageToken: "T", canal: "facebook" })).toBeNull();
    });
});
