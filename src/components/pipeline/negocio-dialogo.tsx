"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { centavosParaTexto, valorParaCentavos, type CartaoNegocio } from "@/modules/pipeline/quadro";
import type { DadosNegocio, EtapaFunil } from "./api";

interface Props {
    aberto: boolean;
    onFechar: () => void;
    /** Cartão em edição; ausente = criar. */
    cartao?: CartaoNegocio | null;
    /** Etapas abertas onde um negócio novo pode nascer. */
    etapasAbertas: EtapaFunil[];
    tituloInicial?: string;
    onSalvar: (dados: DadosNegocio, etapaId: string) => Promise<void>;
}

export function NegocioDialogo(props: Props) {
    return (
        <Dialog open={props.aberto} onOpenChange={(o) => !o && props.onFechar()}>
            <DialogContent>{props.aberto && <Formulario {...props} />}</DialogContent>
        </Dialog>
    );
}

/** Montado só com o diálogo aberto: cada abertura começa do zero, sem efeito para "resetar" o estado. */
function Formulario({ onFechar, cartao, etapasAbertas, tituloInicial, onSalvar }: Props) {
    const [titulo, setTitulo] = useState(cartao?.titulo ?? tituloInicial ?? "");
    const [valor, setValor] = useState(cartao ? centavosParaTexto(cartao.valorCentavos) : "");
    const [previsao, setPrevisao] = useState(cartao?.previsaoFechamento ? cartao.previsaoFechamento.slice(0, 10) : "");
    const [notas, setNotas] = useState(cartao?.notas ?? "");
    const [etapaId, setEtapaId] = useState(etapasAbertas[0]?.id ?? "");
    const [erro, setErro] = useState<string | null>(null);
    const [salvando, setSalvando] = useState(false);

    const enviar = async (e: React.FormEvent) => {
        e.preventDefault();
        const centavos = valorParaCentavos(valor);
        if (!titulo.trim()) return setErro("Informe o título.");
        if (centavos === null) return setErro("Valor inválido. Exemplo: 1.500,00");
        setSalvando(true);
        setErro(null);
        try {
            await onSalvar({ titulo: titulo.trim(), valorCentavos: centavos, previsaoFechamento: previsao || null, notas: notas.trim() || null }, etapaId);
            onFechar();
        } catch (err) {
            setErro(err instanceof Error ? err.message : "Não foi possível salvar.");
        } finally {
            setSalvando(false);
        }
    };

    return (
                <form onSubmit={enviar} className="space-y-4">
                    <DialogHeader>
                        <DialogTitle>{cartao ? "Editar negócio" : "Novo negócio"}</DialogTitle>
                        <DialogDescription>{cartao ? "Para mudar de etapa, arraste o cartão no quadro." : "O negócio entra na etapa escolhida e pode ser arrastado depois."}</DialogDescription>
                    </DialogHeader>
                    <div className="space-y-2">
                        <Label htmlFor="neg-titulo">Título</Label>
                        <Input id="neg-titulo" value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={191} autoFocus />
                    </div>
                    {!cartao && (
                        <div className="space-y-2">
                            <Label htmlFor="neg-etapa">Etapa</Label>
                            <select id="neg-etapa" value={etapaId} onChange={(e) => setEtapaId(e.target.value)} className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm">
                                {etapasAbertas.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
                            </select>
                        </div>
                    )}
                    <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                            <Label htmlFor="neg-valor">Valor (R$)</Label>
                            <Input id="neg-valor" inputMode="decimal" placeholder="0,00" value={valor} onChange={(e) => setValor(e.target.value)} />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="neg-previsao">Previsão de fechamento</Label>
                            <Input id="neg-previsao" type="date" value={previsao} onChange={(e) => setPrevisao(e.target.value)} />
                        </div>
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="neg-notas">Notas</Label>
                        <Textarea id="neg-notas" value={notas} onChange={(e) => setNotas(e.target.value)} rows={3} maxLength={5000} />
                    </div>
                    {erro && <p role="alert" className="text-destructive text-sm">{erro}</p>}
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={onFechar} disabled={salvando}>Cancelar</Button>
                        <Button type="submit" disabled={salvando}>{salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}Salvar</Button>
                    </DialogFooter>
                </form>
    );
}

interface PerdidoProps { aberto: boolean; titulo: string; onConfirmar: (motivo: string) => void; onCancelar: () => void }

/** Pede o motivo antes de soltar um cartão numa etapa de perda. */
export function MotivoPerdaDialogo({ aberto, titulo, onConfirmar, onCancelar }: PerdidoProps) {
    return (
        <Dialog open={aberto} onOpenChange={(o) => !o && onCancelar()}>
            <DialogContent>{aberto && <FormularioPerda titulo={titulo} onConfirmar={onConfirmar} onCancelar={onCancelar} />}</DialogContent>
        </Dialog>
    );
}

function FormularioPerda({ titulo, onConfirmar, onCancelar }: Omit<PerdidoProps, "aberto">) {
    const [motivo, setMotivo] = useState("");
    return (
                <form onSubmit={(e) => { e.preventDefault(); if (motivo.trim()) onConfirmar(motivo.trim()); }} className="space-y-4">
                    <DialogHeader>
                        <DialogTitle>Por que perdeu este negócio?</DialogTitle>
                        <DialogDescription>{titulo}</DialogDescription>
                    </DialogHeader>
                    <div className="space-y-2">
                        <Label htmlFor="neg-motivo">Motivo da perda</Label>
                        <Input id="neg-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={255} autoFocus placeholder="Ex.: achou caro, sem resposta" />
                    </div>
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={onCancelar}>Cancelar</Button>
                        <Button type="submit" disabled={!motivo.trim()}>Marcar como perdido</Button>
                    </DialogFooter>
                </form>
    );
}
