import { logger } from "@/lib/logger";
import { resolverSessao } from "@/modules/resultados/sessao";
import { pipelineStore } from "./armazenamento";
import { aplicarMensagem, aplicarResultados, type MensagemRecebida, type ResultadoRecebido } from "./eventos";
import { aplicarSinalIA } from "./ia";
import { pipelineAtivo } from "./flag";

/**
 * Pontos de ligação das regras por evento com o resto do sistema. Nunca lançam: a regra é secundária à mensagem ou à
 * importação que a disparou. Com `PIPELINE_ATIVO` desligado não tocam no banco. Avisam no máximo uma vez por minuto.
 */
let ultimoAviso = 0;
function falhou(onde: string, e: unknown) {
    const agora = Date.now();
    if (agora - ultimoAviso < 60_000) return;
    ultimoAviso = agora;
    logger.warn("Pipeline", `Regra por evento (${onde}) falhou: ${e instanceof Error ? e.message : "erro"}`);
}

export async function aplicarMensagemSegura(ev: MensagemRecebida): Promise<void> {
    if (!pipelineAtivo()) return;
    try { await aplicarMensagem(pipelineStore, ev); } catch (e) { falhou("mensagem", e); }
}

/** `sessionRef`: nome ou id da sessão, como as rotas de resultado recebem. */
export async function aplicarResultadosSegura(sessionRef: string, eventos: readonly ResultadoRecebido[]): Promise<void> {
    if (!pipelineAtivo() || eventos.length === 0) return;
    try {
        const sessao = await resolverSessao(sessionRef);
        if (sessao) await aplicarResultados(pipelineStore, sessao.id, eventos);
    } catch (e) { falhou("resultado", e); }
}

/** Sinal da atendente de IA (interesse ou venda). `sessionRef` é o id do Baileys que a IA usa. Nunca lança. */
export async function aplicarSinalIASegura(sessionRef: string, s: { chave: string; tipo: "interesse" | "venda"; detalhe: string; valorCentavos?: number | null }): Promise<void> {
    if (!pipelineAtivo()) return;
    try {
        const sessao = await resolverSessao(sessionRef);
        if (sessao) await aplicarSinalIA(pipelineStore, { sessaoId: sessao.id, ...s });
    } catch (e) { falhou("IA", e); }
}
