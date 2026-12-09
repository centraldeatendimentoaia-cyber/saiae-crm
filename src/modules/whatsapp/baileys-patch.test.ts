import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Baileys 7.0.0-rc.9 não confirma (ack) o <status> de topo; ~50 min depois o WhatsApp derruba a conexão
// ("Stream Errored (ack)") e as sessões param de receber. A correção vive em patches/ (Baileys#2858).
// Este teste falha se o patch deixar de ser aplicado (npm install sem patch-package, troca de versão).
describe("patch do Baileys", () => {
    it("confirma o <status> de topo", () => {
        const fonte = readFileSync(join(process.cwd(), "node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js"), "utf8");
        expect(fonte).toContain("ws.on('CB:status'");
        expect(fonte).toContain("['status', handleStatus]");
    });
});
