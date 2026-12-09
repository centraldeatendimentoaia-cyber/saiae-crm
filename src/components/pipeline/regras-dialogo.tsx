"use client";

import { useEffect, useState } from "react";
import { Settings2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import * as api from "./api";

const REGRAS: { chave: Exclude<keyof api.Regras, "ia">; titulo: string; texto: string }[] = [
    { chave: "contatoNovo", titulo: "Contato novo vira negócio", texto: "Quando alguém que nunca teve negócio escreve, cria o cartão na primeira etapa." },
    { chave: "clienteRespondeu", titulo: "Cliente respondeu", texto: "Quando o cliente responde depois de uma mensagem nossa, sai da primeira etapa para \"Em conversa\"." },
    { chave: "agendamento", titulo: "Agendamento", texto: "Agendamento solicitado ou confirmado (importado em Resultados) leva o cartão para \"Agendado\"." },
    { chave: "venda", titulo: "Comparecimento ou venda", texto: "Comparecimento ou venda (importado em Resultados) fecha o cartão como ganho." },
];

/**
 * Liga e desliga as regras automáticas do número. Só o dono vê o botão: para os demais a consulta responde 403 e o botão some.
 * As regras só avançam o cartão de etapa e trocam a etiqueta; nunca voltam etapa nem enviam mensagem.
 */
export function RegrasDialogo({ sessionId }: { sessionId: string }) {
    const [regras, setRegras] = useState<api.Regras | null>(null);
    const [salvando, setSalvando] = useState<string | null>(null);

    useEffect(() => {
        let ativo = true;
        if (sessionId) api.lerRegras(sessionId).then((r) => { if (ativo) setRegras(r); }).catch(() => { /* sem permissão ou recurso desligado: sem botão */ });
        return () => { ativo = false; };
    }, [sessionId]);

    if (!regras) return null;

    const alternar = async (chave: Exclude<keyof api.Regras, "ia">, valor: boolean) => {
        setSalvando(chave);
        try {
            setRegras(await api.salvarRegras(sessionId, { [chave]: valor }));
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "Não foi possível salvar.");
        } finally {
            setSalvando(null);
        }
    };

    const definirIa = async (modo: api.ModoIa) => {
        setSalvando("ia");
        try {
            setRegras(await api.salvarRegras(sessionId, { ia: modo }));
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "Não foi possível salvar.");
        } finally {
            setSalvando(null);
        }
    };

    return (
        <Dialog>
            <DialogTrigger asChild>
                <Button variant="outline"><Settings2 className="mr-2 h-4 w-4" aria-hidden="true" />Regras automáticas</Button>
            </DialogTrigger>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Regras automáticas</DialogTitle>
                    <DialogDescription>Todas começam desligadas. Elas só avançam o cartão de etapa (nunca voltam) e trocam a etiqueta da conversa. Nenhuma envia mensagem ao cliente.</DialogDescription>
                </DialogHeader>
                <ul className="space-y-4">
                    {REGRAS.map((r) => (
                        <li key={r.chave} className="flex items-start justify-between gap-4">
                            <div>
                                <p className="text-sm font-medium" id={`regra-${r.chave}`}>{r.titulo}</p>
                                <p className="text-muted-foreground text-xs">{r.texto}</p>
                            </div>
                            <Switch aria-labelledby={`regra-${r.chave}`} checked={regras[r.chave] as boolean} disabled={salvando === r.chave} onCheckedChange={(v) => alternar(r.chave, v)} />
                        </li>
                    ))}
                </ul>
                <div className="space-y-1 border-t pt-4">
                    <label htmlFor="regra-ia" className="text-sm font-medium">Atendente de IA</label>
                    <select id="regra-ia" value={regras.ia} disabled={salvando === "ia"} onChange={(e) => definirIa(e.target.value as api.ModoIa)} className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm">
                        <option value="desligado">Não mexe no pipeline</option>
                        <option value="sugerir">Sugere negócios (você aceita ou recusa)</option>
                        <option value="criar">Cria negócios sozinha</option>
                    </select>
                    <p className="text-muted-foreground text-xs">Quando a IA etiqueta um interesse ou registra uma venda numa conversa sem negócio aberto. Ela nunca move, fecha nem perde um negócio. Os criados por ela aparecem como &ldquo;desconhecido&rdquo; no relatório.</p>
                </div>
                <p className="text-muted-foreground text-xs">Valem para o funil padrão deste número. Negócios criados por regra ficam sem responsável (só o dono os vê).</p>
            </DialogContent>
        </Dialog>
    );
}
