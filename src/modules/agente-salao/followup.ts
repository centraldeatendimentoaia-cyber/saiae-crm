import { TZ_SAO_PAULO } from "@/modules/atendimento-comum/tempo";
import { withJobLock, type PosseTrava } from "@/lib/job-lock";
import cron from "node-cron";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { isOptedOut } from "@/lib/optout";
import { waManager } from "@/modules/whatsapp/manager";
import { aplicarEtiquetaNaSessao, carregarConfigAgente } from "./agente";
import { devidoFollowUp, FOLLOWUP_MAX_HORAS, primeiroNome, salaoAberto, textoFollowUp } from "./estado";
import { sessaoUsaMotorLegado, usarAtendenteNovo } from "@/modules/atendente/integracao";
import { intervaloEfetivo, proximoFollowUp } from "@/modules/atendente/followup";
import type { Treino } from "@/modules/atendente/treino";

/**
 * Follow-up do agente do salão: UMA mensagem, `followUpHoras` depois da última resposta da IA, só para quem escreveu e
 * não respondeu, nunca quando uma pessoa assumiu, só no horário de atendimento, no máximo MAX_POR_RODADA por rodada
 * e MAX_POR_DIA por sessão, com intervalo aleatório entre envios. Nunca registra telefone nem texto em log.
 */

const TAG = "AgenteFollowUp";
const MAX_POR_RODADA = 5;
const MAX_POR_DIA = 40;
let rodando = false;

const dormir = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function rodarFollowUps(agora: Date = new Date(), posse?: PosseTrava): Promise<number> {
    if (rodando) return 0;
    rodando = true;
    let enviados = 0;
    try {
        const configs = await prisma.agenteConfig.findMany({ where: { ativo: true }, select: { sessionId: true } });
        for (const { sessionId } of configs) {
            if (posse && !posse.ativa()) break; // perdeu a trava: outra instância pode estar enviando
            const cfg = await carregarConfigAgente(sessionId);
            const sock = waManager.getInstance(sessionId)?.socket;
            if (!cfg?.ativo || !sock) continue;

            const desde = new Date(agora.getTime() - FOLLOWUP_MAX_HORAS * 3_600_000);
            const hojeInicio = new Date(agora.getTime() - 24 * 3_600_000);
            const feitosHoje = await prisma.agenteConversa.count({ where: { sessionId, followUpEm: { gte: hojeInicio } } });
            let restante = Math.min(MAX_POR_RODADA, MAX_POR_DIA - feitosHoje);
            if (restante <= 0) continue;

            // Sessão com treino publicado segue o follow-up do dono; sem treino (ou erro), só sessão legada usa o caminho abaixo.
            const treino = await usarAtendenteNovo(sessionId).catch(() => null);
            if (treino) {
                try {
                    enviados += await rodarComTreino(sessionId, sock, cfg, treino, agora, restante, posse);
                } catch (e) {
                    logger.warn(TAG, `follow-up com treino falhou na sessão: ${(e as { name?: string })?.name ?? "erro"}`);
                }
                continue;
            }
            if (!sessaoUsaMotorLegado(sessionId)) continue; // o texto padrão abaixo é do salão

            const candidatas = await prisma.agenteConversa.findMany({
                where: { sessionId, followUpEm: null, ultimaIaPerguntou: true, ultimaIaAt: { gte: desde, lte: new Date(agora.getTime() - cfg.followUpHoras * 3_600_000) } },
                orderBy: { ultimaIaAt: "asc" },
                take: 30,
            });
            for (const c of candidatas) {
                if (restante <= 0 || (posse && !posse.ativa())) break;
                if (!devidoFollowUp(c, cfg, agora)) continue;
                if (c.telefone && (await isOptedOut(sessionId, `${c.telefone}@s.whatsapp.net`))) continue;
                // a rodada espera entre os envios: uma pessoa pode ter assumido depois da consulta acima
                const atual = await prisma.agenteConversa.findUnique({ where: { id: c.id } });
                if (!atual || !devidoFollowUp(atual, cfg, agora)) continue;
                try {
                    await sock.sendMessage(c.jid, { text: textoFollowUp(primeiroNome(c.nomePerfil), c.servico, cfg.followUpTexto) });
                    await prisma.agenteConversa.update({ where: { id: c.id }, data: { followUpEm: new Date(), ultimaIaPerguntou: false } });
                    if (cfg.etiquetaFollowUp) await aplicarEtiquetaNaSessao(sock, sessionId, c.jid, cfg.etiquetaFollowUp);
                    enviados++;
                    restante--;
                } catch (e) {
                    logger.warn(TAG, `follow-up falhou: ${(e as { name?: string })?.name ?? "erro"}`);
                }
                await dormir(20_000 + Math.floor(Math.random() * 40_000));
            }
        }
    } catch (e) {
        logger.warn(TAG, `rodada falhou: ${(e as { name?: string })?.name ?? "erro"}`);
    } finally {
        rodando = false;
    }
    if (enviados) logger.info(TAG, `${enviados} follow-up(s) enviado(s)`);
    return enviados;
}

/**
 * Ramo da atendente neutra: mesmos limites (restante = MAX_POR_RODADA/MAX_POR_DIA), descadastro, intervalo aleatório e
 * etiqueta do legado; o texto e o ritmo vêm de `treino.followUp`. No máximo um envio por conversa por rodada.
 */
async function rodarComTreino(
    sessionId: string,
    sock: NonNullable<ReturnType<typeof waManager.getInstance>>["socket"],
    cfg: NonNullable<Awaited<ReturnType<typeof carregarConfigAgente>>>,
    treino: Treino,
    agora: Date,
    restante: number,
    posse?: PosseTrava,
): Promise<number> {
    const followUp = treino.followUp;
    const max = Math.min(followUp.maxMensagens, followUp.textos.length);
    if (max <= 0 || !sock) return 0;
    const ate = new Date(agora.getTime() - intervaloEfetivo(followUp) * 3_600_000);
    const desde = new Date(ate.getTime() - FOLLOWUP_MAX_HORAS * 3_600_000);
    const expedienteAberto = salaoAberto(cfg, agora);
    if (!expedienteAberto) return 0;
    // Janela maior que a rodada, já filtrada pela regra pura antes do corte, para as primeiras da fila não travarem as demais.
    const candidatas = (
        await prisma.agenteConversa.findMany({
            where: {
                sessionId,
                estado: { not: "humano" },
                telefone: { not: null },
                OR: [
                    { followUpEm: null, ultimaIaPerguntou: true, ultimaIaAt: { gte: desde, lte: ate } },
                    { followUpEm: { gte: desde, lte: ate }, followUpEnvios: { gte: 1, lt: max } },
                ],
            },
            orderBy: { ultimaIaAt: "asc" },
            take: 100,
        })
    ).filter((c) => proximoFollowUp({ conv: c, followUp, agora, expedienteAberto }).enviar);
    let enviados = 0;
    for (const c of candidatas) {
        if (restante <= 0 || (posse && !posse.ativa())) break;
        const p = proximoFollowUp({ conv: c, followUp, agora, expedienteAberto });
        // Sem telefone não dá para conferir o descadastro: não envia.
        if (!p.enviar || !p.texto || !c.telefone) continue;
        if (await isOptedOut(sessionId, `${c.telefone}@s.whatsapp.net`)) continue;
        // Reserva antes de enviar (só vence quem leu o mesmo estado): evita envio duplicado entre rodadas ou se o update falhar.
        // followUpEm nulo (a cliente respondeu) recomeça a sequência do zero.
        const reservadoEm = new Date();
        const antes = { followUpEm: c.followUpEm, followUpEnvios: c.followUpEnvios };
        const reserva = await prisma.agenteConversa.updateMany({
            where: { id: c.id, ...antes, ultimaHumanoAt: c.ultimaHumanoAt }, // pessoa assumiu durante a rodada: não reserva
            data: { followUpEm: reservadoEm, followUpEnvios: (antes.followUpEm ? antes.followUpEnvios : 0) + 1 },
        });
        if (reserva.count === 0) continue;
        try {
            await sock.sendMessage(c.jid, { text: p.texto });
        } catch (e) {
            logger.warn(TAG, `follow-up falhou: ${(e as { name?: string })?.name ?? "erro"}`);
            // Desfaz só se ninguém mexeu depois (ex.: a cliente respondeu e zerou followUpEm).
            await prisma.agenteConversa
                .updateMany({ where: { id: c.id, followUpEm: reservadoEm }, data: antes })
                .catch((e2) => logger.warn(TAG, `não consegui desfazer a reserva do follow-up: ${(e2 as { name?: string })?.name ?? "erro"}`));
            await dormir(20_000 + Math.floor(Math.random() * 40_000));
            continue;
        }
        enviados++;
        restante--;
        try {
            if (cfg.etiquetaFollowUp) await aplicarEtiquetaNaSessao(sock, sessionId, c.jid, cfg.etiquetaFollowUp);
        } catch (e) {
            logger.warn(TAG, `etiqueta do follow-up falhou: ${(e as { name?: string })?.name ?? "erro"}`);
        }
        await dormir(20_000 + Math.floor(Math.random() * 40_000));
    }
    return enviados;
}

export function startFollowUps(): void {
    if (process.env.AGENTE_SALAO?.trim().toLowerCase() === "off") return;
    cron.schedule("*/10 * * * *", () => { void withJobLock("cron:agente-followup", 30 * 60_000, (posse) => rodarFollowUps(new Date(), posse)); }, { timezone: TZ_SAO_PAULO });
}
