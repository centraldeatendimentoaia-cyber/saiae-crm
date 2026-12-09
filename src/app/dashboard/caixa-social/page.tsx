"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, MessageCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ConversaSocialDto, MensagemSocialDto } from "@/modules/conversas/social-lista";

type Resposta<T> = { status: boolean; message?: string; data?: T };

async function pegar<T>(url: string, init?: RequestInit): Promise<{ ok: true; dados: T } | { ok: false; status: number; mensagem: string }> {
    try {
        const res = await fetch(url, init);
        const json = (await res.json().catch(() => ({}))) as Resposta<T>;
        if (!res.ok || !json.status) return { ok: false, status: res.status, mensagem: json.message || "Não foi possível carregar." };
        return { ok: true, dados: json.data as T };
    } catch {
        return { ok: false, status: 0, mensagem: "Sem conexão." };
    }
}

const hora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const rotuloCanal = (c: string) => (c === "instagram" ? "Instagram" : "Messenger");

function janelaAberta(c: ConversaSocialDto, agora: number) {
    return c.janelaAte !== null && new Date(c.janelaAte).getTime() > agora;
}

export default function CaixaSocialPage() {
    const [conversas, setConversas] = useState<ConversaSocialDto[]>([]);
    const [temMais, setTemMais] = useState(false);
    const [contaId, setContaId] = useState("todas");
    const [carregando, setCarregando] = useState(true);
    const [erro, setErro] = useState<{ mensagem: string; desativado: boolean } | null>(null);
    const [aberta, setAberta] = useState<ConversaSocialDto | null>(null);
    const [mensagens, setMensagens] = useState<MensagemSocialDto[]>([]);
    const [carregandoMsgs, setCarregandoMsgs] = useState(false);
    const [agora, setAgora] = useState(() => Date.now());

    const query = useCallback((antes?: string) => {
        const p = new URLSearchParams();
        if (contaId !== "todas") p.set("contaId", contaId);
        if (antes) p.set("antes", antes);
        return `/api/conversas-sociais?${p.toString()}`;
    }, [contaId]);

    const carregar = useCallback(async () => {
        setCarregando(true);
        setErro(null);
        const r = await pegar<{ conversas: ConversaSocialDto[]; temMais: boolean }>(query());
        if (r.ok) { setConversas(r.dados.conversas); setTemMais(r.dados.temMais); setAgora(Date.now()); }
        else setErro({ mensagem: r.status === 404 ? "A caixa de Instagram e Messenger ainda não está ativada neste ambiente." : r.mensagem, desativado: r.status === 404 });
        setCarregando(false);
    }, [query]);

    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial e a cada troca de conta
    useEffect(() => { void carregar(); }, [carregar]);

    const maisAntigas = async () => {
        const ultima = conversas[conversas.length - 1];
        if (!ultima) return;
        const r = await pegar<{ conversas: ConversaSocialDto[]; temMais: boolean }>(query(ultima.ultimaMensagemEm));
        if (r.ok) { setConversas((atual) => [...atual, ...r.dados.conversas]); setTemMais(r.dados.temMais); }
    };

    const abrir = async (c: ConversaSocialDto) => {
        setAberta(c);
        setMensagens([]);
        setCarregandoMsgs(true);
        const r = await pegar<{ mensagens: MensagemSocialDto[] }>(`/api/conversas-sociais/${encodeURIComponent(c.id)}/mensagens`);
        setCarregandoMsgs(false);
        if (r.ok) setMensagens(r.dados.mensagens);
        if (c.naoLidas > 0) {
            void pegar(`/api/conversas-sociais/${encodeURIComponent(c.id)}/lida`, { method: "POST" });
            setConversas((atual) => atual.map((x) => (x.id === c.id ? { ...x, naoLidas: 0 } : x)));
        }
    };

    const contas = useMemo(() => {
        const m = new Map<string, string>();
        conversas.forEach((c) => m.set(c.contaId, c.contaNome));
        return [...m.entries()];
    }, [conversas]);

    if (erro?.desativado) return <p className="text-sm text-muted-foreground">{erro.mensagem}</p>;

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="flex items-center gap-2 text-xl font-bold sm:text-2xl"><MessageCircle className="h-5 w-5 sm:h-6 sm:w-6" /> Instagram e Messenger</h1>
                    <p className="text-sm text-muted-foreground">Mensagens recebidas nas contas que você pode ver. Por enquanto só leitura.</p>
                </div>
                <div className="flex items-center gap-2">
                    {(contas.length > 1 || contaId !== "todas") && (
                        <Select value={contaId} onValueChange={setContaId}>
                            <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="todas">Todas as contas</SelectItem>
                                {contas.map(([id, nome]) => <SelectItem key={id} value={id}>{nome}</SelectItem>)}
                            </SelectContent>
                        </Select>
                    )}
                    <Button variant="outline" size="icon" onClick={() => void carregar()} aria-label="Atualizar"><RefreshCw className="h-4 w-4" /></Button>
                </div>
            </div>

            {erro && <p className="text-sm text-destructive">{erro.mensagem}</p>}

            <div className="grid gap-4 md:grid-cols-[22rem_1fr]">
                <div className="rounded-lg border">
                    {carregando && conversas.length === 0 ? (
                        <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin" /></div>
                    ) : conversas.length === 0 ? (
                        <p className="p-6 text-sm text-muted-foreground">Nenhuma conversa ainda. Quando alguém escrever para uma conta atribuída a você, ela aparece aqui.</p>
                    ) : (
                        <ul className="divide-y">
                            {conversas.map((c) => (
                                <li key={c.id}>
                                    <button type="button" onClick={() => void abrir(c)} className={`w-full px-3 py-2.5 text-left hover:bg-muted/50 ${aberta?.id === c.id ? "bg-muted" : ""}`}>
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="truncate text-sm font-medium">{c.nome || c.chave}</span>
                                            <span className="shrink-0 text-xs text-muted-foreground">{hora(c.ultimaMensagemEm)}</span>
                                        </div>
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="truncate text-xs text-muted-foreground">{c.ultimaDirecao === "out" ? "Você: " : ""}{c.ultimaTexto ?? "Mensagem"}</span>
                                            {c.naoLidas > 0 && <span className="shrink-0 rounded-full bg-primary px-1.5 text-xs text-primary-foreground">{c.naoLidas}</span>}
                                        </div>
                                        <div className="text-xs text-muted-foreground">{rotuloCanal(c.canal)} · {c.contaNome}</div>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                    {temMais && <div className="border-t p-2"><Button variant="ghost" size="sm" className="w-full" onClick={() => void maisAntigas()}>Carregar mais</Button></div>}
                </div>

                <div className="min-h-64 rounded-lg border p-4">
                    {!aberta ? (
                        <p className="text-sm text-muted-foreground">Escolha uma conversa.</p>
                    ) : (
                        <div className="space-y-3">
                            <div>
                                <h2 className="font-semibold">{aberta.nome || aberta.chave}</h2>
                                <p className="text-xs text-muted-foreground">
                                    {rotuloCanal(aberta.canal)} · {aberta.contaNome} ·{" "}
                                    {janelaAberta(aberta, agora) ? `dá para responder até ${hora(aberta.janelaAte as string)}` : "janela de 24 h encerrada"}
                                </p>
                            </div>
                            {carregandoMsgs ? <Loader2 className="h-5 w-5 animate-spin" /> : (
                                <ul className="space-y-2">
                                    {mensagens.map((m) => (
                                        <li key={m.id} className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${m.direcao === "out" ? "ml-auto bg-primary text-primary-foreground" : "bg-muted"}`}>
                                            <p className="whitespace-pre-wrap break-words">{m.texto ?? "(sem texto)"}</p>
                                            <p className="mt-1 text-[10px] opacity-70">{hora(m.ocorridoEm)}</p>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
