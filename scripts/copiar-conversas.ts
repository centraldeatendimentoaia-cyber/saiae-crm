/**
 * Copia as conversas existentes para a tabela `Conversa` (fase C). Uma sessão por vez.
 *   npx tsx scripts/copiar-conversas.ts --sessao <baileysSessionId>                                (simulação: só conta)
 *   npx tsx scripts/copiar-conversas.ts --sessao <id> --aplicar --confirmo-ambiente                (grava)
 * Antes: `npm run db:push` precisa ter criado a tabela `Conversa` no banco apontado por DATABASE_URL.
 * Só ESCREVE em `Conversa`; não altera `Message`, `Contact` nem nada existente. Pode rodar de novo (idempotente).
 * Rode com pouco movimento e só depois ligue CONVERSAS_LISTA_UNIFICADA=true.
 */
import { prisma } from "@/lib/prisma";
import { ChatService } from "@/modules/whatsapp/chat.service";
import { copiarConversas } from "@/modules/conversas/copiar";
import { hostDoBanco } from "@/modules/atendente/migrar-legado";

const TAMANHO_PAGINA = 300;

function argumentos(argv: string[]): { sessao: string; aplicar: boolean; confirmo: boolean } | { erro: string } {
    const i = argv.indexOf("--sessao");
    const sessao = i >= 0 ? argv[i + 1] : undefined;
    if (!sessao || sessao.startsWith("--")) return { erro: "informe --sessao <ID da sessão do Baileys>" };
    const aplicar = argv.includes("--aplicar");
    const confirmo = argv.includes("--confirmo-ambiente");
    if (aplicar && !confirmo) return { erro: "--aplicar exige --confirmo-ambiente (confira o banco mostrado abaixo antes)" };
    return { sessao, aplicar, confirmo };
}

async function main(): Promise<number> {
    const args = argumentos(process.argv.slice(2));
    if ("erro" in args) {
        console.error(`Erro: ${args.erro}`);
        return 1;
    }
    console.log(`Banco: ${hostDoBanco(process.env.DATABASE_URL)}`);
    const sessao = await prisma.session.findUnique({ where: { sessionId: args.sessao }, select: { id: true, name: true } });
    if (!sessao) {
        console.error(`Erro: sessão "${args.sessao}" não encontrada.`);
        return 1;
    }
    console.log(`Sessão: ${sessao.name}`);
    const r = await copiarConversas((cursor) => ChatService.getChatsPage(sessao.id, TAMANHO_PAGINA, cursor), prisma, sessao.id, args.aplicar);
    console.log(args.aplicar ? `Conversas lidas: ${r.lidas}. Gravadas ou atualizadas: ${r.gravadas}.` : `Simulação: ${r.lidas} conversas seriam copiadas. Nada foi gravado.`);
    return 0;
}

main()
    .then((c) => { process.exitCode = c; })
    .catch((e) => { console.error("Falha:", e instanceof Error ? e.message : e); process.exitCode = 1; })
    .finally(() => prisma.$disconnect());
