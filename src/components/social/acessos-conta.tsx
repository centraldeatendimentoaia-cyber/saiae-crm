"use client";

import { useCallback, useEffect, useState } from "react";
import { Users, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, jsonInit } from "./types";

interface Acesso { id: string; user: { id: string; name: string | null; email: string; role: string } }

/**
 * Quem, além do dono, vê e responde as conversas desta conta na caixa "Instagram e Messenger". Sem atribuição, o STAFF
 * não vê nada. Só o dono da conta (e o SUPERADMIN) gerencia; se a lista não carregar, o bloco não aparece.
 */
export function AcessosConta({ contaId }: { contaId: string }) {
    const [acessos, setAcessos] = useState<Acesso[] | null>(null);
    const [email, setEmail] = useState("");
    const [ocupado, setOcupado] = useState(false);

    const carregar = useCallback(async () => {
        try { setAcessos((await api<{ data: Acesso[] }>(`/api/social/accounts/${contaId}/access`)).data); }
        catch { setAcessos(null); }
    }, [contaId]);

    useEffect(() => { void carregar(); }, [carregar]);

    if (acessos === null) return null;

    const atribuir = async () => {
        if (!email.trim() || ocupado) return;
        setOcupado(true);
        try {
            await api(`/api/social/accounts/${contaId}/access`, jsonInit("POST", { email: email.trim() }));
            setEmail("");
            toast.success("Acesso atribuído.");
            await carregar();
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "Falha ao atribuir");
        } finally {
            setOcupado(false);
        }
    };

    const retirar = async (a: Acesso) => {
        if (!confirm(`Retirar o acesso de ${a.user.email} a esta conta?`)) return;
        try {
            await api(`/api/social/accounts/${contaId}/access`, jsonInit("DELETE", { userId: a.user.id }));
            toast.success("Acesso retirado.");
            await carregar();
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "Falha ao retirar");
        }
    };

    return (
        <div className="space-y-1.5">
            <Label className="flex items-center gap-1.5"><Users className="h-4 w-4" />Quem vê as conversas desta conta</Label>
            <div className="flex flex-wrap items-center gap-2">
                {acessos.length === 0 && <span className="text-sm text-muted-foreground">Só você.</span>}
                {acessos.map((a) => (
                    <span key={a.id} className="flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-sm">
                        {a.user.name || a.user.email}
                        <button type="button" onClick={() => void retirar(a)} aria-label={`Retirar ${a.user.email}`}><X className="h-3 w-3" /></button>
                    </span>
                ))}
            </div>
            <div className="flex gap-2">
                <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="E-mail do usuário (precisa ter conta no CRM)" onKeyDown={(e) => e.key === "Enter" && void atribuir()} />
                <Button variant="outline" onClick={() => void atribuir()} disabled={ocupado || !email.trim()}>Atribuir</Button>
            </div>
            <p className="text-xs text-muted-foreground">Quem receber a conta vê e responde as conversas dela em Instagram e Messenger. Não vê as outras contas.</p>
        </div>
    );
}
