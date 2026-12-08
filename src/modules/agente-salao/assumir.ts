import { prisma } from "@/lib/prisma";
import { dadosPausar, dadosRetomar } from "@/modules/atendimento-comum/pausa";
import { ehComandoDevolver } from "./estado";

/**
 * A equipe respondeu pelo painel do CRM. Esse envio sai com ID "do CRM", então o agente não o distingue de uma integração:
 * quem pausa a IA é este caminho, chamado só pelas ações da tela de conversa. "#lavinia" devolve a IA.
 * `jids` traz os endereços da mesma pessoa (telefone e @lid), porque a conversa da IA pode estar em qualquer um.
 */
export async function registrarRespostaDaEquipe(sessionId: string, jids: string[], texto = ""): Promise<void> {
    const cfg = await prisma.agenteConfig.findUnique({ where: { sessionId }, select: { ativo: true, pausaHoras: true } });
    if (!cfg?.ativo) return;
    const dados = ehComandoDevolver(texto)
        ? dadosRetomar({ motivoPausa: null })
        : { ...dadosPausar(new Date(Date.now() + cfg.pausaHoras * 3_600_000), { motivoPausa: "pessoa_assumiu" }), ultimaHumanoAt: new Date() };
    for (const jid of jids.filter((j) => j.endsWith("@s.whatsapp.net") || j.endsWith("@lid"))) {
        await prisma.agenteConversa.upsert({ where: { sessionId_jid: { sessionId, jid } }, create: { sessionId, jid, ...dados }, update: dados });
    }
}
