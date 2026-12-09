import { logger } from "@/lib/logger";
import { resolverSessao } from "@/modules/resultados/sessao";
import { pipelineStore } from "./armazenamento";
import { aplicarMensagem, aplicarResultados, type MensagemRecebida, type ResultadoRecebido } from "./eventos";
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
