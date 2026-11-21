"use client";

import { logger } from "@/lib/logger";
import { useCallback, useEffect, useRef, useState } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { AlertTriangle, ArrowLeft, RotateCw, Send } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { classificarRespostaEnvio, removerReenviada, foraDaJanela, imagemSegura, margemCatchUp, mesclarMensagens, proximaPaginaCatchUp, substituirReenvio, type ItemInbox, type MensagemSocial } from "@/lib/inbox-unificada";
import { useSocket } from "./socket-context";
import { CanalIcone } from "./canal-icone";

interface ConversaSocial {
    id: string;
    canal: ItemInbox["canal"];
    contatoNome: string | null;
    contatoId: string;
    contaNome: string;
    ultimaEntradaEm: string | null;
}

const base = (id: string) => `/api/social/inbox/conversas/${id}`;

export function SocialChatWindow({ conversaId, onBack }: { conversaId: string; onBack?: () => void }) {
    const [conversa, setConversa] = useState<ConversaSocial | null>(null);
    const [mensagens, setMensagens] = useState<MensagemSocial[]>([]);
    const [carregando, setCarregando] = useState(true);
    const [erroCarga, setErroCarga] = useState(false);
    const [texto, setTexto] = useState("");
    const [enviando, setEnviando] = useState(false);
    // Texto da última chegada, para o leitor de tela anunciar (aria-live) só mensagens recebidas.
    const [anuncio, setAnuncio] = useState("");
    const fimRef = useRef<HTMLDivElement>(null);
    const mensagensRef = useRef<MensagemSocial[]>([]);
    mensagensRef.current = mensagens;
    const { getSocket, reconnectCount } = useSocket();

    const carregarConversa = useCallback(async () => {
        const res = await fetch(base(conversaId));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        setConversa(json.data as ConversaSocial);
    }, [conversaId]);

    const marcarLida = useCallback(() => {
        fetch(`${base(conversaId)}/lida`, { method: "POST" }).catch(() => {});
    }, [conversaId]);

    /**
     * Sem `depois`: carga completa. Com `depois`: o que veio depois dele (recuado por margem, ver margemCatchUp),
     * mesclado sem duplicar, e segue pedindo páginas enquanto vierem cheias (mais de 200 mensagens offline).
     */
    const carregarMensagens = useCallback(async (depois?: string) => {
        const buscar = async (cursor?: string) => {
            const res = await fetch(`${base(conversaId)}/mensagens${cursor ? `?depois=${encodeURIComponent(cursor)}` : ""}`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return ((await res.json()).data as MensagemSocial[]);
        };
        if (!depois) {
            const todas = await buscar();
            setMensagens(mesclarMensagens([], todas));
            return todas;
        }
        const todas: MensagemSocial[] = [];
        let cursor: string | null | undefined = margemCatchUp(depois) ?? depois;
        // Teto de 20 páginas (4000 mensagens) contra laço em caso de resposta inesperada.
        for (let i = 0; cursor && i < 20; i++) {
            const pagina = await buscar(cursor);
            todas.push(...pagina);
            setMensagens(prev => mesclarMensagens(prev, pagina));
            cursor = proximaPaginaCatchUp(pagina, cursor);
        }
        return todas;
    }, [conversaId]);

    const carregarTudo = useCallback(() => {
        let ativo = true;
        setCarregando(true);
        setErroCarga(false);
        Promise.all([carregarConversa(), carregarMensagens()])
            .then(marcarLida)
            .catch(e => { logger.error("SocialChatWindow", "Falha ao carregar a conversa", e); if (ativo) setErroCarga(true); })
            .finally(() => { if (ativo) setCarregando(false); });
        return () => { ativo = false; };
    }, [carregarConversa, carregarMensagens, marcarLida]);

    useEffect(() => {
        setMensagens([]);
        return carregarTudo();
    }, [carregarTudo]);

    // Voltou do offline: busca o que chegou sem o socket, a partir da última mensagem local.
    useEffect(() => {
        if (reconnectCount === 0) return;
        carregarMensagens(mensagensRef.current.at(-1)?.timestamp)
            .then(() => { carregarConversa().catch(() => {}); marcarLida(); })
            .catch(e => logger.error("SocialChatWindow", "Falha no catch-up", e));
    }, [reconnectCount, carregarMensagens, carregarConversa, marcarLida]);

    useEffect(() => {
        const socket = getSocket();
        if (!socket) return;
        const aoReceber = (p: { conversaId: string; mensagemId: string }) => {
            if (p.conversaId !== conversaId) return;
            // O evento só traz ids: busca a partir da última mensagem local. O mesmo evento pode chegar duas vezes; a mescla deduplica.
            const conhecidas = new Set(mensagensRef.current.map(m => m.id));
            carregarMensagens(mensagensRef.current.at(-1)?.timestamp)
                .then(novas => {
                    const entrada = novas.filter(m => !m.deMim && !conhecidas.has(m.id));
                    if (entrada.length) { setAnuncio(entrada[entrada.length - 1].conteudo || "Nova mensagem"); marcarLida(); }
                    carregarConversa().catch(() => {});
                })
                .catch(e => logger.error("SocialChatWindow", "Falha ao buscar mensagem nova", e));
        };
        socket.on("social.message", aoReceber);
        return () => { socket.off("social.message", aoReceber); };
    }, [getSocket, conversaId, carregarMensagens, carregarConversa, marcarLida]);

    useEffect(() => { fimRef.current?.scrollIntoView({ block: "end" }); }, [mensagens]);

    // Ref (não só estado): bloqueia duplo clique antes do próximo render.
    const enviandoRef = useRef(false);

    const enviar = async (conteudo: string, idReenviado?: string) => {
        if (!conteudo.trim() || enviandoRef.current) return false;
        enviandoRef.current = true;
        setEnviando(true);
        try {
            const res = await fetch(`${base(conversaId)}/mensagens`, {
                method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ texto: conteudo }),
            });
            const json = await res.json().catch(() => null);
            const nova = json?.data?.id ? (json.data as MensagemSocial) : null;
            setMensagens(prev => substituirReenvio(prev, idReenviado, nova));
            // Entregue mas não registrada: não é falha (reenviar duplicaria). Tira a bolha reenviada; o eco do webhook traz a real via socket/catch-up.
            if (res.ok && classificarRespostaEnvio(json) === "entregue-sem-registro") {
                setMensagens(prev => removerReenviada(prev, idReenviado));
                toast.info(json.message || "Mensagem enviada; ela aparecerá em instantes.");
                return true;
            }
            // Falha de envio volta HTTP 200 com status:false: checar o corpo, não só res.ok.
            if (!res.ok || classificarRespostaEnvio(json) !== "ok") { toast.error(json?.message || "Não foi possível enviar a mensagem."); return false; }
            return true;
        } catch (e) {
            logger.error("SocialChatWindow", "Falha ao enviar", e);
            toast.error("Não foi possível enviar a mensagem. Verifique sua conexão.");
            return false;
        } finally {
            enviandoRef.current = false;
            setEnviando(false);
        }
    };

    const aoEnviar = async () => { if (await enviar(texto)) setTexto(""); };

    const nome = conversa?.contatoNome || (conversa ? (conversa.canal === "facebook" ? "Contato do Facebook" : "Contato do Instagram") : "Conversa");
    const fora = !!conversa && foraDaJanela(conversa.ultimaEntradaEm);

    return (
        <div className="flex flex-col h-full min-h-0 bg-background">
            <div className="shrink-0 px-3 py-2.5 border-b bg-background/80 flex items-center gap-3">
                {onBack && (
                    <Button variant="ghost" size="icon" className="h-8 w-8 md:hidden shrink-0" onClick={onBack} aria-label="Voltar para a lista">
                        <ArrowLeft className="h-4 w-4" />
                    </Button>
                )}
                <Avatar className="h-9 w-9 shrink-0">
                    <AvatarFallback className="text-xs font-medium bg-gradient-to-br from-primary/20 to-zinc-500/20 text-primary">{nome.slice(0, 2).toUpperCase()}</AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                    <h3 className="text-sm font-semibold text-foreground truncate">{nome}</h3>
                    {conversa && (
                        <p className="text-[10px] text-muted-foreground truncate flex items-center gap-1">
                            <CanalIcone canal={conversa.canal} className="h-3 w-3" /> {conversa.contaNome}
                        </p>
                    )}
                </div>
            </div>

            <div className="flex-1 overflow-y-auto px-3 sm:px-4 py-3 min-h-0 styled-scrollbar space-y-1.5">
                {carregando && <p className="text-sm text-muted-foreground text-center py-8">Carregando mensagens...</p>}
                {erroCarga && (
                    <div role="alert" className="text-sm text-center py-8 space-y-2">
                        <p className="text-destructive">Não foi possível carregar a conversa.</p>
                        <Button variant="outline" size="sm" onClick={carregarTudo}>Tentar de novo</Button>
                    </div>
                )}
                {!carregando && !erroCarga && mensagens.length === 0 && <p className="text-sm text-muted-foreground text-center py-8">Nenhuma mensagem ainda.</p>}
                {mensagens.map(m => (
                    <div key={m.id} className={cn("flex", m.deMim ? "justify-end" : "justify-start")}>
                        <div className={cn("max-w-[80%] rounded-2xl px-3 py-1.5 text-sm break-words whitespace-pre-wrap",
                            m.deMim ? "bg-brand text-brand-foreground" : "bg-muted text-foreground", m.status === "falhou" && "opacity-80 ring-1 ring-destructive")}>
                            {m.mediaUrl && imagemSegura(m.mediaUrl) ? (
                                // eslint-disable-next-line @next/next/no-img-element -- URL externa da Meta, sem domínio fixo para o next/image
                                <img src={imagemSegura(m.mediaUrl)!} alt={`Imagem enviada por ${m.deMim ? "você" : nome}`} loading="lazy" referrerPolicy="no-referrer"
                                    className="rounded-lg max-h-64 max-w-full mb-1" />
                            ) : null}
                            {m.conteudo || (m.mediaUrl && !imagemSegura(m.mediaUrl) ? "[Anexo]" : m.mediaUrl ? "" : `[${m.tipo}]`)}
                            <div className="text-[10px] opacity-80 mt-0.5 flex items-center gap-1.5 justify-end">
                                {new Date(m.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                                {m.status === "falhou" && (
                                    <>
                                        <span className="font-medium">Não enviada</span>
                                        <button type="button" onClick={() => enviar(m.conteudo || "", m.id)} disabled={enviando || fora}
                                            className="inline-flex items-center gap-1 underline rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 disabled:no-underline">
                                            <RotateCw className="h-3 w-3" aria-hidden="true" /> Reenviar
                                        </button>
                                    </>
                                )}
                            </div>
                        </div>
                    </div>
                ))}
                <div ref={fimRef} />
            </div>

            {/* Região viva: só a mensagem recebida mais recente é anunciada. */}
            <div aria-live="polite" className="sr-only">{anuncio && `Nova mensagem de ${nome}: ${anuncio}`}</div>

            <div className="shrink-0 p-2.5 border-t bg-background space-y-2">
                {fora && (
                    <div id="aviso-janela" role="status" className="flex items-start gap-2 rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-xs text-foreground">
                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                        <span>Passaram mais de 24 horas desde a última mensagem do contato. A Meta não permite responder por aqui até que ele escreva de novo.</span>
                    </div>
                )}
                <form className="flex items-end gap-2" onSubmit={e => { e.preventDefault(); aoEnviar(); }}>
                    <textarea value={texto} onChange={e => setTexto(e.target.value)} disabled={fora}
                        onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); aoEnviar(); } }}
                        aria-label="Mensagem" aria-describedby={fora ? "aviso-janela" : undefined} maxLength={2000}
                        placeholder={fora ? "Fora da janela de 24 horas" : "Digite uma mensagem..."} rows={1}
                        className="flex-1 resize-none rounded-2xl border border-border/30 bg-background px-3 py-2 text-sm leading-normal placeholder-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60 max-h-[120px]" />
                    <Button type="submit" disabled={fora || enviando || !texto.trim()} aria-label="Enviar mensagem" size="icon" className="h-9 w-9 rounded-full shrink-0">
                        <Send className="h-4 w-4" />
                    </Button>
                </form>
            </div>
        </div>
    );
}
