import { contexto, emFila, funilPadrao } from "./eventos";
import { criarNegocio, type PipelineStore } from "./servico";

/**
 * Atendente de IA e pipeline (P5). Por número, `PipelineRegras.ia` decide o que um sinal da IA faz:
 *  - `desligado` (padrão): nada;
 *  - `sugerir`: grava uma sugestão (fora do quadro) para o dono aceitar ou recusar;
 *  - `criar`: cria o negócio na etapa de entrada, origem `ia`, sem responsável. Conta como "desconhecido" no relatório,
 *    porque quem agiu foi a IA, não uma pessoa.
 * Em nenhum modo a IA move etapa, fecha, perde ou envia algo ao cliente. Só olham o funil padrão do número.
 */

export interface SinalIA {
    /** Session.id (cuid). */
    sessaoId: string;
    /** JID da conversa, como a IA o conhece. */
    chave: string;
    tipo: "interesse" | "venda";
    /** O que a IA percebeu: o interesse (etiqueta) ou a descrição da venda. Texto curto, vira nota/detalhe. */
    detalhe: string;
    valorCentavos?: number | null;
}

export type DesfechoSinal = "criado" | "sugerido" | "ignorado";

/** Depois de uma sugestão recusada, a IA espera isto antes de sugerir de novo para a mesma conversa. */
export const DIAS_SEM_INSISTIR = 7;

const MAX_DETALHE = 500;
const corta = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
const tituloPadrao = (nome: string | null, chave: string) => nome?.trim() || `+${chave.split("@")[0]}`;

export function aplicarSinalIA(store: PipelineStore, s: SinalIA, agora: () => Date = () => new Date()): Promise<DesfechoSinal> {
    if (s.chave.endsWith("@g.us")) return Promise.resolve("ignorado");
    return emFila(`${s.sessaoId}:${s.chave}`, async (): Promise<DesfechoSinal> => {
        const { ia } = await store.regras(s.sessaoId);
        if (ia === "desligado") return "ignorado";
        const funil = await funilPadrao(store, s.sessaoId);
        if (!funil) return "ignorado";
        const conversaId = await store.conversaPorChave(s.sessaoId, s.chave);
        if (!conversaId) return "ignorado";
        // Já está no quadro: a IA não duplica o que alguém já acompanha.
        const negocios = await store.negociosDaConversa(s.sessaoId, conversaId);
        if (negocios.some((n) => n.pipelineId === funil.id && n.status === "ABERTO")) return "ignorado";

        const titulo = tituloPadrao(await store.nomeDoContato(s.sessaoId, s.chave), s.chave);
        const detalhe = corta(s.tipo === "venda" ? `Venda registrada pela IA: ${s.detalhe}` : `Interesse identificado pela IA: ${s.detalhe}`, MAX_DETALHE);
        const valorCentavos = s.valorCentavos ?? undefined;

        if (ia === "criar") {
            const c = await contexto(store, s.sessaoId, agora);
            if (!c) return "ignorado";
            const r = await criarNegocio(c, { titulo, pipelineId: funil.id, conversaId, valorCentavos, notas: detalhe }, "ia");
            return r.ok ? "criado" : "ignorado";
        }
        const desde = new Date(agora().getTime() - DIAS_SEM_INSISTIR * 86_400_000);
        if (await store.sugestaoRecente(s.sessaoId, conversaId, desde)) return "ignorado";
        await store.criarSugestao({ sessionId: s.sessaoId, conversaId, chave: s.chave, titulo, motivo: s.tipo, detalhe, valorCentavos: valorCentavos ?? null });
        return "sugerido";
    });
}
