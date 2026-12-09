"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BarChart3, Kanban, Loader2, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SessionGuard } from "@/components/dashboard/session-guard";
import { useSession } from "@/components/dashboard/session-provider";
import * as api from "@/components/pipeline/api";
import { MotivoPerdaDialogo, NegocioDialogo } from "@/components/pipeline/negocio-dialogo";
import { QuadroKanban } from "@/components/pipeline/quadro-kanban";
import { RegrasDialogo } from "@/components/pipeline/regras-dialogo";
import { SugestoesDialogo } from "@/components/pipeline/sugestoes-dialogo";
import { agruparPorEtapa, destinoDoSoltar, indiceFinal, moverLocal, type CartaoNegocio } from "@/modules/pipeline/quadro";

interface PerdaPendente { negocioId: string; etapaId: string; posicao: number }

export default function PipelinePage() {
    const { sessionId } = useSession();
    const [funis, setFunis] = useState<api.Funil[]>([]);
    const [funilId, setFunilId] = useState<string>("");
    const [negocios, setNegocios] = useState<CartaoNegocio[]>([]);
    const [carregando, setCarregando] = useState(true);
    const [erro, setErro] = useState<{ mensagem: string; desativado: boolean } | null>(null);
    const [dialogo, setDialogo] = useState<{ cartao: CartaoNegocio | null } | null>(null);
    const [perda, setPerda] = useState<PerdaPendente | null>(null);
    const [criandoFunil, setCriandoFunil] = useState(false);

    const funil = funis.find((f) => f.id === funilId) ?? null;
    const colunas = useMemo(() => agruparPorEtapa(funil?.etapas.map((e) => e.id) ?? [], negocios), [funil, negocios]);

    const carregar = useCallback(async (preferido?: string) => {
        if (!sessionId) return;
        setCarregando(true);
        setErro(null);
        try {
            const lista = await api.listarFunis(sessionId);
            setFunis(lista);
            const escolhido = lista.find((f) => f.id === (preferido ?? funilId)) ?? lista.find((f) => f.padrao) ?? lista[0];
            setFunilId(escolhido?.id ?? "");
            setNegocios(escolhido ? await api.listarNegocios(sessionId, escolhido.id) : []);
        } catch (e) {
            const status = e instanceof api.ErroApi ? e.status : 0;
            setErro({ mensagem: status === 404 ? "O pipeline ainda não está ativado neste ambiente." : e instanceof Error ? e.message : "Não foi possível carregar o pipeline.", desativado: status === 404 });
        } finally {
            setCarregando(false);
        }
        // funilId fica de fora de propósito: só usamos como preferência inicial, sem recarregar a cada troca.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sessionId]);
    useEffect(() => { carregar(); }, [carregar]);

    const trocarFunil = async (id: string) => {
        setFunilId(id);
        setCarregando(true);
        try { setNegocios(await api.listarNegocios(sessionId, id)); } catch (e) { toast.error(e instanceof Error ? e.message : "Não foi possível carregar os negócios."); } finally { setCarregando(false); }
    };

    const criarFunilPadrao = async () => {
        setCriandoFunil(true);
        try {
            const novo = await api.criarFunil(sessionId, "Vendas");
            await carregar(novo.id);
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "Não foi possível criar o funil.");
        } finally {
            setCriandoFunil(false);
        }
    };

    /** Move no quadro na hora e confirma no servidor; se o servidor recusar, volta ao que ele tem. */
    const enviarMovimento = async (negocioId: string, etapaId: string, posicao: number, motivoPerda?: string) => {
        const anterior = negocios;
        const r = moverLocal(colunas, negocioId, etapaId, posicao);
        if (!r) return;
        setNegocios(Object.values(r.colunas).flat());
        try {
            const salvo = await api.moverNegocio(sessionId, negocioId, { etapaId, posicao: r.posicao, motivoPerda });
            setNegocios((atual) => atual.map((n) => (n.id === negocioId ? { ...n, ...salvo, contato: n.contato } : n)));
        } catch (e) {
            setNegocios(anterior);
            toast.error(e instanceof Error ? e.message : "Não foi possível mover o negócio.");
        }
    };

    const aoSoltar = (negocioId: string, alvoId: string) => {
        const destino = destinoDoSoltar(colunas, alvoId);
        if (!destino || !funil) return;
        const posicao = indiceFinal(colunas, negocioId, destino);
        const etapa = funil.etapas.find((e) => e.id === destino.etapaId);
        const atual = negocios.find((n) => n.id === negocioId);
        if (!etapa || !atual) return;
        if (etapa.fecha === "PERDIDO" && atual.etapaId !== etapa.id) return setPerda({ negocioId, etapaId: etapa.id, posicao });
        void enviarMovimento(negocioId, etapa.id, posicao);
    };

    const salvar = async (dados: api.DadosNegocio, etapaId: string) => {
        const editando = dialogo?.cartao;
        if (editando) {
            const salvo = await api.editarNegocio(sessionId, editando.id, dados);
            setNegocios((atual) => atual.map((n) => (n.id === editando.id ? { ...n, ...salvo, contato: n.contato } : n)));
        } else if (funil) {
            await api.criarNegocio(sessionId, { ...dados, pipelineId: funil.id, etapaId });
            await trocarFunil(funil.id);
        }
    };

    const abertas = useMemo(() => funil?.etapas.filter((e) => !e.fecha) ?? [], [funil]);
    const perdaNegocio = perda ? negocios.find((n) => n.id === perda.negocioId) : null;

    return (
        <SessionGuard>
            <div className="space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <h2 className="flex items-center gap-2 text-xl font-bold tracking-tight sm:text-3xl"><Kanban className="h-6 w-6 sm:h-8 sm:w-8" aria-hidden="true" />Pipeline</h2>
                        <p className="text-muted-foreground">Acompanhe cada cliente do primeiro contato ao fechamento. Arraste os cartões entre as etapas.</p>
                    </div>
                    {funil && (
                        <div className="flex items-center gap-2">
                            {funis.length > 1 && (
                                <select aria-label="Funil" value={funilId} onChange={(e) => trocarFunil(e.target.value)} className="border-input bg-background h-9 rounded-md border px-3 text-sm">
                                    {funis.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
                                </select>
                            )}
                            <Button asChild variant="outline"><Link href="/dashboard/pipeline/relatorio"><BarChart3 className="mr-2 h-4 w-4" aria-hidden="true" />Relatório</Link></Button>
                            <SugestoesDialogo sessionId={sessionId} aoAceitar={() => carregar()} />
                            <RegrasDialogo sessionId={sessionId} />
                            <Button variant="outline" size="icon" onClick={() => carregar()} disabled={carregando} aria-label="Atualizar"><RefreshCw className={`h-4 w-4 ${carregando ? "animate-spin" : ""}`} aria-hidden="true" /></Button>
                            <Button onClick={() => setDialogo({ cartao: null })}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Novo negócio</Button>
                        </div>
                    )}
                </div>

                {erro ? (
                    <div role="alert" className="rounded-lg border p-6 text-center">
                        <p className="font-medium">{erro.mensagem}</p>
                        {!erro.desativado && <Button className="mt-3" variant="outline" onClick={() => carregar()}>Tentar de novo</Button>}
                    </div>
                ) : carregando && funis.length === 0 ? (
                    <div className="text-muted-foreground flex items-center justify-center gap-2 py-16"><Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />Carregando…</div>
                ) : !funil ? (
                    <div className="rounded-lg border p-8 text-center">
                        <p className="font-medium">Este número ainda não tem um funil.</p>
                        <p className="text-muted-foreground mt-1 text-sm">Criamos um padrão: Novo contato, Em conversa, Agendado, Proposta, Ganho e Perdido.</p>
                        <Button className="mt-4" onClick={criarFunilPadrao} disabled={criandoFunil}>{criandoFunil && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}Criar funil padrão</Button>
                    </div>
                ) : (
                    <QuadroKanban etapas={funil.etapas} colunas={colunas} aoEditar={(c) => setDialogo({ cartao: c })} aoSoltar={aoSoltar} />
                )}
            </div>

            <NegocioDialogo aberto={!!dialogo} onFechar={() => setDialogo(null)} cartao={dialogo?.cartao} etapasAbertas={abertas} onSalvar={salvar} />
            <MotivoPerdaDialogo
                aberto={!!perda}
                titulo={perdaNegocio?.titulo ?? ""}
                onCancelar={() => setPerda(null)}
                onConfirmar={(motivo) => { if (perda) void enviarMovimento(perda.negocioId, perda.etapaId, perda.posicao, motivo); setPerda(null); }}
            />
        </SessionGuard>
    );
}
