import { celulaSegura } from "@/modules/resultados/csv";
import type { ContagemPipeline, RelatorioPipeline } from "./relatorio";

const linha = (rotulo: string, c: ContagemPipeline | null): string[] =>
    c ? [rotulo, String(c.confirmado), String(c.inferido), String(c.desconhecido), String(c.total)] : [rotulo, "", "", "", "não configurado"];

const reais = (centavos: number) => (centavos / 100).toFixed(2).replace(".", ",");

/** CSV do relatório. Separador ";" e BOM, como os outros CSVs. Confirmado, inferido e desconhecido ficam em colunas separadas. */
export function csvRelatorioPipeline(r: RelatorioPipeline): string {
    const linhas: string[][] = [
        ["indicador", "confirmado", "inferido", "desconhecido", "total"],
        linha("Chegaram (negócios criados)", r.chegaram),
        linha("Agendaram", r.agendaram),
        linha("Fecharam (ganhos)", r.ganhos),
        ["Valor ganho (R$)", reais(r.valorGanho.confirmado), reais(r.valorGanho.inferido), reais(r.valorGanho.desconhecido), reais(r.valorGanho.total)],
        linha("Perdidos", r.perdidos),
        ...r.perdasPorMotivo.map((m) => linha(`Perdidos: ${m.motivo}`, m.contagem)),
        ["Dias medianos até ganhar", "", "", "", r.diasMedianosParaGanhar === null ? "" : String(r.diasMedianosParaGanhar).replace(".", ",")],
        ...r.emAbertoPorEtapa.map((e) => [`Em aberto hoje: ${e.nome} (R$ ${reais(e.valorCentavos)})`, "", "", "", String(e.negocios)]),
    ];
    return "\uFEFF" + linhas.map((l) => l.map(celulaSegura).join(";")).join("\r\n") + "\r\n";
}
