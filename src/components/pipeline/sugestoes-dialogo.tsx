"use client";

import { useCallback, useEffect, useState } from "react";
import { Lightbulb, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { formatarValor } from "@/modules/pipeline/quadro";
import * as api from "./api";

/**
 * Negócios que a atendente de IA sugeriu. Só o dono vê (para os demais a consulta responde 403 e o botão some).
 * Aceitar cria o cartão na etapa de entrada do funil padrão; recusar faz a IA esperar uma semana para essa conversa.
 */
export function SugestoesDialogo({ sessionId, aoAceitar }: { sessionId: string; aoAceitar: () => void }) {
    const [lista, setLista] = useState<api.Sugestao[] | null>(null);
    const [ocupada, setOcupada] = useState<string | null>(null);

    const carregar = useCallback(async () => {
        try { setLista(await api.listarSugestoes(sessionId)); } catch { setLista(null); }
    }, [sessionId]);
    useEffect(() => { if (sessionId) void carregar(); }, [sessionId, carregar]);

    if (!lista || lista.length === 0) return null;

    const decidir = async (id: string, acao: "aceitar" | "recusar") => {
        setOcupada(id);
        try {
            await api.decidirSugestao(sessionId, id, acao);
            if (acao === "aceitar") { toast.success("Negócio criado no pipeline."); aoAceitar(); }
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "Não foi possível concluir.");
        } finally {
            setOcupada(null);
            await carregar();
        }
    };

    return (
        <Dialog>
            <DialogTrigger asChild>
                <Button variant="outline"><Lightbulb className="mr-2 h-4 w-4" aria-hidden="true" />Sugestões da IA ({lista.length})</Button>
            </DialogTrigger>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Sugestões da atendente de IA</DialogTitle>
                    <DialogDescription>Conversas em que a IA percebeu interesse ou registrou uma venda e ainda não há negócio aberto.</DialogDescription>
                </DialogHeader>
                <ul className="max-h-96 space-y-3 overflow-y-auto">
                    {lista.map((s) => (
                        <li key={s.id} className="space-y-2 rounded-md border p-3">
                            <div>
                                <p className="text-sm font-medium">{s.titulo}{s.valorCentavos ? <span className="text-muted-foreground font-normal"> · {formatarValor(s.valorCentavos)}</span> : null}</p>
                                {s.detalhe && <p className="text-muted-foreground text-xs">{s.detalhe}</p>}
                            </div>
                            <div className="flex gap-2">
                                <Button size="sm" disabled={ocupada === s.id} onClick={() => decidir(s.id, "aceitar")}>{ocupada === s.id && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}Criar negócio</Button>
                                <Button size="sm" variant="outline" disabled={ocupada === s.id} onClick={() => decidir(s.id, "recusar")}>Recusar</Button>
                            </div>
                        </li>
                    ))}
                </ul>
            </DialogContent>
        </Dialog>
    );
}
