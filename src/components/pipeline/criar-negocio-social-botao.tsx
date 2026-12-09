"use client";

import { useEffect, useState } from "react";
import { Kanban } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useSession } from "@/components/dashboard/session-provider";
import * as api from "./api";
import { NegocioDialogo } from "./negocio-dialogo";

/**
 * Botão "Criar negócio" de uma conversa de Instagram/Messenger. O funil é por número: o negócio entra no funil padrão
 * do número que está selecionado no painel (a conta social não tem funil próprio). Some se o pipeline estiver desativado
 * ou se não houver funil nesse número.
 */
export function CriarNegocioSocialBotao({ conversaId, nome }: { conversaId: string; nome: string }) {
    const { sessionId } = useSession();
    const [carregado, setCarregado] = useState<{ sessionId: string; funil: api.Funil | null } | null>(null);
    const [aberto, setAberto] = useState(false);

    useEffect(() => {
        let ativo = true;
        if (!sessionId) return;
        api.listarFunis(sessionId)
            .then((lista) => { if (ativo) setCarregado({ sessionId, funil: lista.find((f) => f.padrao) ?? lista[0] ?? null }); })
            .catch(() => { /* flag desligada, sem acesso ao número ou falha: o botão não aparece */ });
        return () => { ativo = false; };
    }, [sessionId]);

    const funil = carregado?.sessionId === sessionId ? carregado.funil : null;
    if (!sessionId || !funil) return null;

    return (
        <>
            <Button variant="outline" size="sm" className="shrink-0 gap-1.5" onClick={() => setAberto(true)} title="O negócio entra no funil do número selecionado">
                <Kanban className="h-4 w-4" aria-hidden="true" />Criar negócio
            </Button>
            <NegocioDialogo
                aberto={aberto}
                onFechar={() => setAberto(false)}
                etapasAbertas={funil.etapas.filter((e) => !e.fecha)}
                tituloInicial={nome}
                onSalvar={async (dados, etapaId) => {
                    await api.criarNegocioDeConversaSocial(conversaId, { ...dados, sessionId, pipelineId: funil.id, etapaId });
                    toast.success(`Negócio criado no funil "${funil.nome}".`);
                }}
            />
        </>
    );
}
