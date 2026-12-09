import type { Fecha, Gatilho, StatusNegocio } from "./tipos";

/**
 * Relatório de resultado do pipeline (P4): "chegaram X, agendaram Y, fecharam Z" com número defensável.
 * Núcleo puro. Cada contagem separa quem foi o autor do fato: ação de pessoa no pipeline = confirmado; regra automática
 * (importação de agenda ou resposta do cliente) = inferido. Nunca há um total sem esse rótulo.
 *
 * Os números são EVENTOS DO PERÍODO (quantos chegaram, agendaram, fecharam nele), não uma coorte: quem chegou antes e
 * fechou agora conta em "fecharam" e não em "chegaram". Por isso não há percentual de conversão aqui.
 */

export type ConfiancaPipeline = "confirmado" | "inferido" | "desconhecido";

export interface ContagemPipeline { confirmado: number; inferido: number; desconhecido: number; total: number }
export interface ValorPipeline { confirmado: number; inferido: number; desconhecido: number; total: number }

export interface EtapaRelatorio { id: string; nome: string; posicao: number; fecha: Fecha | null; gatilho?: Gatilho | null; cor?: string }
export interface MovimentoRelatorio { paraEtapaId: string; ator: string; criadoEm: Date }
export interface NegocioRelatorio {
    id: string;
    etapaId: string;
    status: StatusNegocio;
    valorCentavos: number;
    motivoPerda: string | null;
    criadoEm: Date;
    fechadoEm: Date | null;
    /** Histórico de movimentos; a criação é o primeiro (sem etapa de origem). */
    movimentos: MovimentoRelatorio[];
    /** Quem criou, quando o histórico não traz o registro de criação (negócio antigo). */
    atorCriacao?: string;
}

export interface LinhaMotivo { motivo: string; contagem: ContagemPipeline }
export interface LinhaEtapaAgora { etapaId: string; nome: string; fecha: Fecha | null; negocios: number; valorCentavos: number }

export interface RelatorioPipeline {
    chegaram: ContagemPipeline;
    /** null = o funil não tem etapa com gatilho "agendado": não dá para contar (e o painel diz isso). */
    agendaram: ContagemPipeline | null;
    ganhos: ContagemPipeline;
    valorGanho: ValorPipeline;
    perdidos: ContagemPipeline;
    perdasPorMotivo: LinhaMotivo[];
    /** Mediana de dias entre criar e ganhar, só dos ganhos do período; null sem ganhos. */
    diasMedianosParaGanhar: number | null;
    /** Foto de hoje (não do período): negócios abertos por etapa. */
    emAbertoPorEtapa: LinhaEtapaAgora[];
}

const PESO: Record<ConfiancaPipeline, number> = { confirmado: 2, inferido: 1, desconhecido: 0 };
const vazia = (): ContagemPipeline => ({ confirmado: 0, inferido: 0, desconhecido: 0, total: 0 });

/** `usuario:<id>` = pessoa; `regra:<nome>` = regra automática; qualquer outro (ia, automação, vazio) não é conferido. */
export function confiancaDoAtor(ator: string | null | undefined): ConfiancaPipeline {
    if (ator?.startsWith("usuario:")) return "confirmado";
    if (ator?.startsWith("regra:")) return "inferido";
    return "desconhecido";
}

const soma = (c: ContagemPipeline, conf: ConfiancaPipeline, n = 1) => { c[conf] += n; c.total += n; };
const noPeriodo = (d: Date | null, ini: Date, fim: Date) => !!d && d >= ini && d <= fim;
const maisForte = (a: ConfiancaPipeline | null, b: ConfiancaPipeline) => (a === null || PESO[b] > PESO[a] ? b : a);

export function consolidarPipeline(etapas: readonly EtapaRelatorio[], negocios: readonly NegocioRelatorio[], inicio: Date, fim: Date): RelatorioPipeline {
    const porId = new Map(etapas.map((e) => [e.id, e]));
    const etapasAgendado = new Set(etapas.filter((e) => e.gatilho === "agendado").map((e) => e.id));

    const chegaram = vazia();
    const agendaram = vazia();
    const ganhos = vazia();
    const valorGanho: ValorPipeline = { confirmado: 0, inferido: 0, desconhecido: 0, total: 0 };
    const perdidos = vazia();
    const motivos = new Map<string, { motivo: string; contagem: ContagemPipeline }>();
    const diasParaGanhar: number[] = [];

    for (const n of negocios) {
        const ordenados = [...n.movimentos].sort((a, b) => a.criadoEm.getTime() - b.criadoEm.getTime());

        if (noPeriodo(n.criadoEm, inicio, fim)) soma(chegaram, confiancaDoAtor(ordenados[0]?.ator ?? n.atorCriacao));

        let confAgendou: ConfiancaPipeline | null = null;
        for (const m of ordenados) if (etapasAgendado.has(m.paraEtapaId) && noPeriodo(m.criadoEm, inicio, fim)) confAgendou = maisForte(confAgendou, confiancaDoAtor(m.ator));
        if (confAgendou) soma(agendaram, confAgendou);

        if (n.status === "ABERTO" || !noPeriodo(n.fechadoEm, inicio, fim)) continue;
        // Quem fechou: o último movimento para uma etapa que fecha com esse mesmo desfecho.
        const fechou = [...ordenados].reverse().find((m) => porId.get(m.paraEtapaId)?.fecha === n.status);
        const conf = confiancaDoAtor(fechou?.ator);
        if (n.status === "GANHO") {
            soma(ganhos, conf);
            valorGanho[conf] += n.valorCentavos;
            valorGanho.total += n.valorCentavos;
            diasParaGanhar.push((n.fechadoEm!.getTime() - n.criadoEm.getTime()) / 86_400_000);
        } else {
            soma(perdidos, conf);
            const motivo = n.motivoPerda?.trim() || "Sem motivo informado";
            // "Achou caro" e "achou caro" são o mesmo motivo; vale a grafia que apareceu primeiro.
            const linha = motivos.get(motivo.toLowerCase()) ?? { motivo, contagem: vazia() };
            soma(linha.contagem, conf);
            motivos.set(motivo.toLowerCase(), linha);
        }
    }

    const ordenadas = [...etapas].sort((a, b) => a.posicao - b.posicao);
    const abertos = negocios.filter((n) => n.status === "ABERTO");
    return {
        chegaram,
        agendaram: etapasAgendado.size > 0 ? agendaram : null,
        ganhos,
        valorGanho,
        perdidos,
        perdasPorMotivo: [...motivos.values()].sort((a, b) => b.contagem.total - a.contagem.total || a.motivo.localeCompare(b.motivo, "pt-BR")),
        diasMedianosParaGanhar: mediana(diasParaGanhar),
        emAbertoPorEtapa: ordenadas.filter((e) => !e.fecha).map((e) => {
            const aqui = abertos.filter((n) => n.etapaId === e.id);
            return { etapaId: e.id, nome: e.nome, fecha: e.fecha, negocios: aqui.length, valorCentavos: aqui.reduce((s, n) => s + n.valorCentavos, 0) };
        }),
    };
}

function mediana(valores: number[]): number | null {
    if (valores.length === 0) return null;
    const v = [...valores].sort((a, b) => a - b);
    const meio = Math.floor(v.length / 2);
    const m = v.length % 2 ? v[meio] : (v[meio - 1] + v[meio]) / 2;
    return Math.round(m * 10) / 10;
}
