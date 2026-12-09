"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, MessageCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CriarNegocioSocialBotao } from "@/components/pipeline/criar-negocio-social-botao";
import { Textarea } from "@/components/ui/textarea";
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
    const [texto, setTexto] = useState("");
    const [enviando, setEnviando] = useState(false);
    const [erroEnvio, setErroEnvio] = useState<string | null>(null);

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
        setTexto("");
        setErroEnvio(null);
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

    const enviar = async () => {
        if (!aberta || enviando || !texto.trim()) return;
        setEnviando(true);
        setErroEnvio(null);
        const r = await pegar<MensagemSocialDto>(`/api/conversas-sociais/${encodeURIComponent(aberta.id)}/responder`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ texto }),
        });
        setEnviando(false);
        if (!r.ok) { setErroEnvio(r.mensagem); return; }
        setMensagens((atual) => [...atual, r.dados]);
        setTexto("");
        const resumo = { ultimaTexto: r.dados.texto, ultimaDirecao: "out", ultimaMensagemEm: r.dados.ocorridoEm, naoLidas: 0 };
        setConversas((atual) => atual.map((x) => (x.id === aberta.id ? { ...x, ...resumo } : x)));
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
                    <p className="text-sm text-muted-foreground">Mensagens das contas que você pode ver. Responda dentro da janela de 24 h.</p>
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
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <h2 className="font-semibold">{aberta.nome || aberta.chave}</h2>
                                <p className="text-xs text-muted-foreground">
                                    {rotuloCanal(aberta.canal)} · {aberta.contaNome} ·{" "}
                                    {janelaAberta(aberta, agora) ? `dá para responder até ${hora(aberta.janelaAte as string)}` : "janela de 24 h encerrada"}
                                </p>
                              </div>
                              <CriarNegocioSocialBotao conversaId={aberta.id} nome={`${rotuloCanal(aberta.canal)} · ${aberta.nome || aberta.chave}`} />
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
                            {janelaAberta(aberta, agora) ? (
                                <div className="space-y-2 border-t pt-3">
                                    <Textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={3} maxLength={aberta.canal === "instagram" ? 330 : 2000} placeholder="Escreva a resposta" disabled={enviando} />
                                    {erroEnvio && <p className="text-sm text-destructive">{erroEnvio}</p>}
                                    <div className="flex justify-end">
                                        <Button size="sm" onClick={() => void enviar()} disabled={enviando || !texto.trim()}>{enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : "Enviar"}</Button>
                                    </div>
                                </div>
                            ) : (
                                <p className="border-t pt-3 text-sm text-muted-foreground">Não dá para responder: a janela de 24 h fechou. Quando a pessoa escrever de novo, o campo volta.</p>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
