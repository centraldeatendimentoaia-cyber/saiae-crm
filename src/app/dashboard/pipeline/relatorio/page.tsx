"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, BarChart3, Download, Loader2, Printer, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SessionGuard } from "@/components/dashboard/session-guard";
import { useSession } from "@/components/dashboard/session-provider";
import * as api from "@/components/pipeline/api";
import { dataBr, ultimosDias } from "@/modules/metricas/formato";
import { formatarValor } from "@/modules/pipeline/quadro";
import type { ContagemPipeline } from "@/modules/pipeline/relatorio";

/** Selo por número: texto e símbolo, nunca só cor. Mesmo vocabulário do painel de Resultados. */
function Selos({ c }: { c: ContagemPipeline }) {
    return (
        <span className="flex flex-wrap gap-1 text-xs">
            <span className="rounded border px-1.5 py-0.5">✔ {c.confirmado} confirmado{c.confirmado === 1 ? "" : "s"}</span>
            <span className="rounded border border-dashed px-1.5 py-0.5">≈ {c.inferido} inferido{c.inferido === 1 ? "" : "s"}</span>
            {c.desconhecido > 0 && <span className="rounded border px-1.5 py-0.5">? {c.desconhecido} desconhecido{c.desconhecido === 1 ? "" : "s"}</span>}
        </span>
    );
}

function Indicador({ titulo, c, extra }: { titulo: string; c: ContagemPipeline | null; extra?: React.ReactNode }) {
    return (
        <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm font-medium">{titulo}</CardTitle></CardHeader>
            <CardContent className="space-y-2">
                {c ? (
                    <>
                        <p className="text-3xl font-bold">{c.total}</p>
                        <Selos c={c} />
                        {extra}
                    </>
                ) : (
                    <p className="text-muted-foreground text-sm">Não configurado: este funil não tem etapa marcada como agendamento.</p>
                )}
            </CardContent>
        </Card>
    );
}

export default function RelatorioPipelinePage() {
    const { sessionId } = useSession();
    const [periodo, setPeriodo] = useState(() => ultimosDias(30));
    const [dados, setDados] = useState<api.RelatorioResposta | null>(null);
    const [erro, setErro] = useState<string | null>(null);
    const [carregando, setCarregando] = useState(false);

    const carregar = useCallback(async () => {
        if (!sessionId) return;
        setCarregando(true);
        setErro(null);
        try {
            setDados(await api.buscarRelatorio(sessionId, periodo.de, periodo.ate));
        } catch (e) {
            setDados(null);
            setErro(e instanceof api.ErroApi && e.status === 404 ? "O pipeline ainda não está ativado neste ambiente." : e instanceof Error ? e.message : "Não foi possível gerar o relatório.");
        } finally {
            setCarregando(false);
        }
    }, [sessionId, periodo]);
    useEffect(() => { carregar(); }, [carregar]);

    const r = dados?.relatorio;

    return (
        <SessionGuard>
            <div className="space-y-6">
                <div className="print:hidden">
                    <Button asChild variant="ghost" size="sm" className="mb-2 -ml-2"><Link href="/dashboard/pipeline"><ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />Voltar ao pipeline</Link></Button>
                    <h2 className="flex items-center gap-2 text-xl font-bold tracking-tight sm:text-3xl"><BarChart3 className="h-6 w-6 sm:h-8 sm:w-8" aria-hidden="true" />Relatório do pipeline</h2>
                    <p className="text-muted-foreground">Quantos chegaram, agendaram e fecharam no período. Cada número mostra quantos casos foram <strong>confirmados</strong> (alguém da equipe moveu o cartão) e quantos foram <strong>inferidos</strong> (uma regra automática moveu, a partir de mensagem ou de agenda importada).</p>
                </div>

                <Card className="print:hidden">
                    <CardContent className="pt-6">
                        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); carregar(); }}>
                            <div className="space-y-1"><Label htmlFor="rel-de">De</Label><Input id="rel-de" type="date" value={periodo.de} max={periodo.ate} onChange={(e) => setPeriodo({ ...periodo, de: e.target.value })} /></div>
                            <div className="space-y-1"><Label htmlFor="rel-ate">Até</Label><Input id="rel-ate" type="date" value={periodo.ate} min={periodo.de} onChange={(e) => setPeriodo({ ...periodo, ate: e.target.value })} /></div>
                            <Button type="submit" variant="outline" disabled={carregando}>{carregando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />}Atualizar</Button>
                            <Button asChild variant="outline"><a href={api.urlCsvRelatorio(sessionId, periodo.de, periodo.ate)}><Download className="mr-2 h-4 w-4" aria-hidden="true" />Exportar CSV</a></Button>
                            <Button type="button" variant="outline" onClick={() => window.print()} disabled={!r}><Printer className="mr-2 h-4 w-4" aria-hidden="true" />Imprimir ou salvar em PDF</Button>
                        </form>
                        <p className="text-muted-foreground mt-2 text-xs">Período máximo de 92 dias. Datas de São Paulo.</p>
                    </CardContent>
                </Card>

                <div aria-live="polite">
                    {carregando && !r && <p className="text-muted-foreground text-sm"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" aria-hidden="true" />Gerando o relatório...</p>}
                    {erro && <p role="alert" className="text-destructive text-sm">{erro}</p>}
                </div>

                {dados && r && (
                    <div className="space-y-6">
                        <div>
                            <p className="text-lg font-semibold">{dados.funil.nome}</p>
                            <p className="text-muted-foreground text-sm">Período: {dataBr(dados.periodo.de)} a {dataBr(dados.periodo.ate)}</p>
                            {!dados.visaoTotal && <p className="mt-1 rounded border border-dashed px-2 py-1 text-sm">Você vê só os negócios em que é o responsável. O relatório completo do número é do dono.</p>}
                        </div>

                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                            <Indicador titulo="Chegaram (negócios criados)" c={r.chegaram} />
                            <Indicador titulo="Agendaram" c={r.agendaram} />
                            <Indicador
                                titulo="Fecharam (ganhos)"
                                c={r.ganhos}
                                extra={<p className="text-sm">Valor: <strong>{formatarValor(r.valorGanho.total)}</strong>{r.valorGanho.inferido > 0 && <span className="text-muted-foreground"> ({formatarValor(r.valorGanho.confirmado)} confirmado, {formatarValor(r.valorGanho.inferido)} inferido)</span>}</p>}
                            />
                            <Indicador titulo="Perdidos" c={r.perdidos} />
                        </div>
                        {r.diasMedianosParaGanhar !== null && <p className="text-sm">Tempo típico até fechar (mediana): <strong>{String(r.diasMedianosParaGanhar).replace(".", ",")} dia(s)</strong>.</p>}

                        <div className="grid gap-4 lg:grid-cols-2">
                            <Card>
                                <CardHeader><CardTitle className="text-base">Perdas por motivo</CardTitle></CardHeader>
                                <CardContent>
                                    {r.perdasPorMotivo.length === 0 ? <p className="text-muted-foreground text-sm">Nenhuma perda no período.</p> : (
                                        <table className="w-full text-sm">
                                            <thead><tr className="text-muted-foreground text-left"><th scope="col" className="pb-1 font-medium">Motivo</th><th scope="col" className="pb-1 text-right font-medium">Total</th></tr></thead>
                                            <tbody>{r.perdasPorMotivo.map((m) => <tr key={m.motivo} className="border-t"><td className="py-1.5">{m.motivo}</td><td className="py-1.5 text-right">{m.contagem.total}</td></tr>)}</tbody>
                                        </table>
                                    )}
                                </CardContent>
                            </Card>
                            <Card>
                                <CardHeader><CardTitle className="text-base">Em aberto hoje</CardTitle></CardHeader>
                                <CardContent>
                                    <table className="w-full text-sm">
                                        <thead><tr className="text-muted-foreground text-left"><th scope="col" className="pb-1 font-medium">Etapa</th><th scope="col" className="pb-1 text-right font-medium">Negócios</th><th scope="col" className="pb-1 text-right font-medium">Valor</th></tr></thead>
                                        <tbody>{r.emAbertoPorEtapa.map((e) => <tr key={e.etapaId} className="border-t"><td className="py-1.5">{e.nome}</td><td className="py-1.5 text-right">{e.negocios}</td><td className="py-1.5 text-right">{formatarValor(e.valorCentavos)}</td></tr>)}</tbody>
                                    </table>
                                    <p className="text-muted-foreground mt-2 text-xs">Foto de hoje, não do período.</p>
                                </CardContent>
                            </Card>
                        </div>

                        <p className="text-muted-foreground text-xs">
                            Como ler: cada número conta o que aconteceu no período. Quem chegou antes e fechou agora aparece em &ldquo;Fecharam&rdquo; e não em &ldquo;Chegaram&rdquo;, por isso não calculamos percentual de conversão.
                            Valor ganho é o valor informado em cada negócio, sem conferência com o caixa.
                        </p>
                    </div>
                )}
            </div>
        </SessionGuard>
    );
}
