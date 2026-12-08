import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { mesSaoPaulo } from "@/modules/ia-atendimento/consumo";
import type { UsoLlm } from "@/modules/ia-atendimento/llm";

/**
 * Tokens de IA de cada sessão no mês, para atribuir custo por cliente. Reaproveita IaConsumo sem mudar o schema, como o bot
 * de pedidos: lojaCodigo "ia:<sessionId>", mes "tokens-<tipo>:AAAA-MM" e o total em `conversas`. Nunca lança.
 */
export async function registrarTokensIa(sessionId: string, uso: UsoLlm, agora = new Date()): Promise<void> {
    const lojaCodigo = `ia:${sessionId}`;
    try {
        for (const [tipo, n] of Object.entries(uso) as [string, number][]) {
            if (!(n > 0)) continue;
            const mes = `tokens-${tipo}:${mesSaoPaulo(agora)}`;
            await prisma.iaConsumo.upsert({
                where: { lojaCodigo_mes: { lojaCodigo, mes } },
                create: { lojaCodigo, mes, conversas: n },
                update: { conversas: { increment: n } },
            });
        }
    } catch (e) {
        logger.warn("ConsumoIA", `não consegui registrar o consumo: ${(e as { name?: string })?.name ?? "erro"}`);
    }
}
