import { TZ_SAO_PAULO } from "@/modules/atendimento-comum/tempo";
import { limparMidiasAntigas } from "@/lib/media-retention";
import { withJobLock } from "@/lib/job-lock";
import cron from "node-cron";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { limparTextoAntigo } from "@/modules/conversas/armazenamento";
import { limparMensagensAntigas } from "@/modules/ia-atendimento/store";
import { limparLeadsAntigos } from "@/modules/ia-atendimento/vendas/lead-store";

/**
 * Limpeza diária (03:30, Brasília) para o banco não crescer sem parar e o custo ficar baixo:
 *  - mensagens com mais de MESSAGE_RETENTION_DAYS dias (padrão 90; 0 desliga);
 *  - logs de webhook com mais de WEBHOOK_LOG_RETENTION_DAYS dias (padrão 14; 0 desliga).
 * Antes de apagar, guarda em cada contato a data da última mensagem recebida,
 * para o filtro "só quem já interagiu" continuar valendo.
 */
const days = (name: string, def: number) => {
    const n = parseInt(process.env[name] || "", 10);
    return Number.isFinite(n) && n >= 0 ? n : def;
};

let running = false;

export async function runRetention(): Promise<void> {
    if (running) return;
    running = true;
    try {
        const msgDays = days("MESSAGE_RETENTION_DAYS", 90);
        if (msgDays > 0) {
            const cutoff = new Date(Date.now() - msgDays * 86_400_000);

            // 1) preserva "quem já falou com a gente"
            const last = await prisma.message.groupBy({
                by: ["sessionId", "remoteJid"],
                where: { fromMe: false, timestamp: { lt: cutoff }, NOT: [{ remoteJid: { endsWith: "@g.us" } }, { remoteJid: { endsWith: "@broadcast" } }] },
                _max: { timestamp: true },
            });
            for (const g of last) {
                const t = g._max.timestamp;
                if (!t) continue;
                await prisma.contact.updateMany({
                    where: {
                        sessionId: g.sessionId,
                        OR: [{ jid: g.remoteJid }, { lid: g.remoteJid }],
                        AND: [{ OR: [{ lastInboundAt: null }, { lastInboundAt: { lt: t } }] }],
                    },
                    data: { lastInboundAt: t },
                });
            }

            // 2) apaga em lotes
            let total = 0;
            for (;;) {
                const ids = await prisma.message.findMany({ where: { timestamp: { lt: cutoff } }, select: { id: true }, take: 5000 });
                if (ids.length === 0) break;
                await prisma.message.deleteMany({ where: { id: { in: ids.map(i => i.id) } } });
                total += ids.length;
            }
            if (total) logger.info("Retention", `${total} mensagens com mais de ${msgDays} dias apagadas`);

            // O resumo da conversa guarda o começo do texto da última mensagem: sai junto com as mensagens apagadas.
            try {
                const limpas = await limparTextoAntigo(prisma, cutoff);
                if (limpas) logger.info("Retention", `${limpas} resumos de conversa com mais de ${msgDays} dias sem texto`);
            } catch (e) {
                logger.warn("Retention", `limpeza do texto das conversas falhou: ${e instanceof Error ? e.name : "erro"}`);
            }
        }

        // Conversas da IA no WhatsApp: retenção fixa de 30 dias (spec da fase 1).
        try {
            const iaApagadas = await limparMensagensAntigas();
            if (iaApagadas) logger.info("Retention", `${iaApagadas} mensagens da IA com mais de 30 dias apagadas`);
        } catch (e) {
            // tabela ainda não criada ou banco indisponível: nunca derruba a limpeza das outras tabelas
            logger.warn("Retention", `limpeza das mensagens da IA falhou: ${e instanceof Error ? e.name : "erro"}`);
        }

        // Leads do panfleto: 12 meses sem contato (Política de Privacidade).

        try {

            const leads = await limparLeadsAntigos();

            if (leads) logger.info("Retention", `${leads} leads com mais de 12 meses sem contato apagados`);

        } catch (e) {

            logger.warn("Retention", `limpeza dos leads falhou: ${e instanceof Error ? e.name : "erro"}`);

        }

        

        // Imagens enviadas pelo painel (ficam no banco): apaga as antigas que nada pendente usa. 0 desliga.
        try {
            const midias = await limparMidiasAntigas(days("MEDIA_RETENTION_DAYS", 180));
            if (midias) logger.info("Retention", `${midias} imagens antigas sem uso apagadas`);
        } catch (e) {
            logger.warn("Retention", `limpeza das imagens falhou: ${e instanceof Error ? e.name : "erro"}`);
        }

        // Eventos de resultado importados (agenda/vendas, contêm telefone): retenção própria, padrão 365 dias após a data do evento; 0 desliga.
        try {
            const resDias = days("RESULT_EVENT_RETENTION_DAYS", 365);
            if (resDias > 0) {
                const r = await prisma.resultEvent.deleteMany({ where: { ocorridoEm: { lt: new Date(Date.now() - resDias * 86_400_000) } } });
                if (r.count) logger.info("Retention", `${r.count} eventos de resultado com mais de ${resDias} dias apagados`);
            }
        } catch (e) {
            logger.warn("Retention", `limpeza dos eventos de resultado falhou: ${e instanceof Error ? e.name : "erro"}`);
        }

        // Origem das mensagens enviadas (métricas): some junto com as mensagens.
        try {
            const origemDias = days("MESSAGE_RETENTION_DAYS", 90);
            if (origemDias > 0) {
                const r = await prisma.mensagemOrigem.deleteMany({ where: { criadoEm: { lt: new Date(Date.now() - origemDias * 86_400_000) } } });
                if (r.count) logger.info("Retention", `${r.count} origens de mensagem com mais de ${origemDias} dias apagadas`);
            }
        } catch (e) {
            logger.warn("Retention", `limpeza das origens de mensagem falhou: ${e instanceof Error ? e.name : "erro"}`);
        }

        // Tentativas do agendador (podem guardar trecho de erro): mesmo prazo das mensagens (MESSAGE_RETENTION_DAYS, padrão 90).
        try {
            const tentativasDias = days("MESSAGE_RETENTION_DAYS", 90);
            if (tentativasDias > 0) {
                const r = await prisma.scheduledMessageAttempt.deleteMany({ where: { claimedAt: { lt: new Date(Date.now() - tentativasDias * 86_400_000) }, status: { not: "claimed" } } });
                if (r.count) logger.info("Retention", `${r.count} tentativas de mensagem agendada com mais de ${tentativasDias} dias apagadas`);
            }
        } catch (e) {
            logger.warn("Retention", `limpeza das tentativas de mensagem agendada falhou: ${e instanceof Error ? e.name : "erro"}`);
        }

        const logDays = days("WEBHOOK_LOG_RETENTION_DAYS", 14);
        if (logDays > 0) {
            const r = await prisma.webhookLog.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - logDays * 86_400_000) } } });
            if (r.count) logger.info("Retention", `${r.count} logs de webhook apagados`);
        }
    } catch (e) {
        logger.error("Retention", "Falha na limpeza:", e);
    } finally {
        running = false;
    }
}

export function startRetention(): void {
    cron.schedule("30 3 * * *", () => { void withJobLock("cron:retencao", 60 * 60_000, runRetention); }, { timezone: TZ_SAO_PAULO });
}
