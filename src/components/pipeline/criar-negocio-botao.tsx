"use client";

import { useEffect, useState } from "react";
import { Kanban } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import * as api from "./api";
import { NegocioDialogo } from "./negocio-dialogo";

/**
 * Botão do cabeçalho do chat. Só aparece se o pipeline estiver ativo e houver funil neste número
 * (a consulta de funis responde 404 com a flag desligada). Não aparece em grupos.
 */
export function CriarNegocioBotao({ sessionId, jid, nome }: { sessionId: string; jid: string; nome: string }) {
    const [carregado, setCarregado] = useState<{ sessionId: string; funil: api.Funil | null } | null>(null);
    const [aberto, setAberto] = useState(false);

    useEffect(() => {
        let ativo = true;
        if (!sessionId || jid.endsWith("@g.us")) return;
        api.listarFunis(sessionId)
            .then((lista) => { if (ativo) setCarregado({ sessionId, funil: lista.find((f) => f.padrao) ?? lista[0] ?? null }); })
            .catch(() => { /* flag desligada, sem acesso ou falha: o botão simplesmente não aparece */ });
        return () => { ativo = false; };
    }, [sessionId, jid]);

    // Funil de outro número (troca de sessão antes da resposta chegar) não vale.
    const funil = carregado?.sessionId === sessionId && !jid.endsWith("@g.us") ? carregado.funil : null;
    if (!funil) return null;
    const abertas = funil.etapas.filter((e) => !e.fecha);

    return (
        <>
            <Button variant="outline" size="sm" className="shrink-0 gap-1.5" onClick={() => setAberto(true)}>
                <Kanban className="h-4 w-4" aria-hidden="true" /><span className="hidden sm:inline">Criar negócio</span><span className="sr-only sm:hidden">Criar negócio</span>
            </Button>
            <NegocioDialogo
                aberto={aberto}
                onFechar={() => setAberto(false)}
                etapasAbertas={abertas}
                tituloInicial={nome}
                onSalvar={async (dados, etapaId) => {
                    await api.criarNegocio(sessionId, { ...dados, pipelineId: funil.id, etapaId, conversaChave: jid });
                    toast.success("Negócio criado no pipeline.");
                }}
            />
        </>
    );
}
