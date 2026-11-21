"use client";

import { logger } from "@/lib/logger";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Virtuoso } from "react-virtuoso";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MessageSquarePlus, Search, MessageCircle, X } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { unirConversas, rotuloContato, conversaCasaBusca, type ItemInbox } from "@/lib/inbox-unificada";
import { CanalIcone } from "./canal-icone";
import { getChatsStatus, markChatRead } from "@/app/dashboard/chat/actions";
import { useSocket } from "./socket-context";
import { jidDoTelefone } from "@/lib/telefone-br";
import { ChatContact, ChatListProps, PAGE_SIZE, ChatRow, SkeletonRow, getTimeLabel } from "./chat-list-parts";

/** Conversa de Instagram/Facebook como vem de /api/social/inbox/conversas. */
interface ConversaSocialApi {
    id: string;
    canal: "instagram" | "facebook";
    contatoNome: string | null;
    contatoId: string;
    ultimaMensagemEm: string;
    ultimaPrevia: string | null;
    naoLidas: number;
}

/** Mensagem recebida pelo socket (evento de novas mensagens). */
interface IncomingMessage {
    remoteJid: string;
    fromMe: boolean;
    content: string | null;
    timestamp: string;
    type: string;
}

/** Linha de uma conversa de Instagram/Facebook, no mesmo visual da linha do WhatsApp. */
function SocialRow({ item, isSelected, onSelect }: { item: ItemInbox; isSelected: boolean; onSelect?: (id: string) => void }) {
    const naoLida = item.naoLidas > 0;
    return (
        <button type="button" onClick={() => onSelect?.(item.id)} aria-current={isSelected ? "true" : undefined}
            className={cn("relative w-full flex items-center gap-3 px-3 py-2.5 text-left transition-colors duration-150 border-b border-border/10 border-l-2 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2",
                isSelected ? "bg-muted border-l-brand" : "hover:bg-muted/40 border-l-transparent")}>
            <div className="relative h-10 w-10 shrink-0 rounded-full bg-gradient-to-br from-primary/20 to-zinc-500/20 text-primary text-xs font-medium flex items-center justify-center">
                {item.nome.slice(0, 2).toUpperCase()}
                <span className="absolute -right-0.5 -bottom-0.5 rounded-full bg-background p-0.5"><CanalIcone canal={item.canal} className="h-3 w-3" /></span>
            </div>
            <div className="flex-1 min-w-0">
                <div className="flex justify-between items-baseline gap-2">
                    <h4 className={cn("text-sm truncate", isSelected || naoLida ? "font-bold" : "font-medium")}>{item.nome}</h4>
                    <span className={cn("text-[11px] shrink-0", naoLida ? "font-bold text-foreground" : "text-muted-foreground")}>{getTimeLabel(item.ultimaEm.toISOString())}</span>
                </div>
                <div className="flex items-center justify-between gap-2 mt-0.5">
                    <p className={cn("text-xs truncate", naoLida ? "font-semibold text-foreground" : "text-muted-foreground")}>{item.previa}</p>
                    {naoLida && (
                        <span className="shrink-0 min-w-5 h-5 px-1.5 rounded-full bg-brand text-brand-foreground text-[11px] font-bold flex items-center justify-center tabular-nums" aria-label={`${item.naoLidas} não lidas`}>
                            {item.naoLidas > 99 ? "99+" : item.naoLidas}
                        </span>
                    )}
                </div>
            </div>
        </button>
    );
}

export function ChatList({ sessionId, onSelectChat, selectedJid, onSelectSocial, selectedSocialId }: ChatListProps) {
    const [social, setSocial] = useState<ConversaSocialApi[]>([]);
    const [chats, setChats] = useState<ChatContact[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchInput, setSearchInput] = useState("");
    const [searchQuery, setSearchQuery] = useState("");
    const [isNewChatOpen, setIsNewChatOpen] = useState(false);
    const [newChatNumber, setNewChatNumber] = useState("");
    const [hasMore, setHasMore] = useState(true);
    // Label dots per JID — {colorHex}[]
    const [chatLabelMap, setChatLabelMap] = useState<Map<string, {colorHex: string}[]>>(new Map());

    const { getSocket, joinSession, reconnectCount } = useSocket();
    const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const cursorRef = useRef<string | undefined>(undefined);
    const chatsRef = useRef<ChatContact[]>(chats);
    chatsRef.current = chats;
    const fetchingRef = useRef(false);
    const recarregarRef = useRef<(() => void) | null>(null);
    const recarregarTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const selectedJidRef = useRef<string | undefined>(selectedJid);
    selectedJidRef.current = selectedJid;

    const selectedSocialIdRef = useRef<string | undefined>(selectedSocialId);
    selectedSocialIdRef.current = selectedSocialId;
    const socialTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Conversas sociais: falha aqui não derruba a lista do WhatsApp. A aberta aparece sempre como lida (a janela a marca no servidor).
    const fetchSocial = useCallback(async () => {
        try {
            const res = await fetch("/api/social/inbox/conversas");
            if (!res.ok) return;
            const json = await res.json();
            setSocial((json.data as ConversaSocialApi[]).map(c => (c.id === selectedSocialIdRef.current ? { ...c, naoLidas: 0 } : c)));
        } catch (e) {
            logger.error("ChatList", "Failed to load social conversations", e);
        }
    }, []);

    useEffect(() => { fetchSocial(); }, [fetchSocial]);
    useEffect(() => { if (reconnectCount > 0) fetchSocial(); }, [reconnectCount, fetchSocial]);
    useEffect(() => { if (selectedSocialId) setSocial(prev => prev.map(c => (c.id === selectedSocialId && c.naoLidas ? { ...c, naoLidas: 0 } : c))); }, [selectedSocialId]);

    // Mensagem nova de Instagram/Facebook (o servidor já põe o socket na sala do usuário): recarrega com atraso.
    useEffect(() => {
        const socket = getSocket();
        if (!socket) return;
        const aoReceber = () => {
            if (socialTimerRef.current) clearTimeout(socialTimerRef.current);
            socialTimerRef.current = setTimeout(fetchSocial, 400);
        };
        socket.on("social.message", aoReceber);
        return () => { socket.off("social.message", aoReceber); if (socialTimerRef.current) clearTimeout(socialTimerRef.current); };
    }, [getSocket, reconnectCount, fetchSocial]);

    // Abrir uma conversa a marca como lida e zera o contador
    useEffect(() => {
        if (!selectedJid || !sessionId) return;
        setChats(prev => prev.map(c => (c.jid === selectedJid && c.unread ? { ...c, unread: 0 } : c)));
        markChatRead(sessionId, selectedJid).catch(() => {});
    }, [selectedJid, sessionId]);

    const fetchChats = useCallback(async (cursor?: string, append = false) => {
        if (!sessionId) { setLoading(false); return; }
        if (fetchingRef.current) return;
        fetchingRef.current = true;
        try {
            if (!cursor) setLoading(true);
            const pagina = await getChatsStatus(sessionId, PAGE_SIZE, cursor || undefined, searchQuery || undefined);
            const rawChats: ChatContact[] = pagina.chats;
            cursorRef.current = pagina.proximoCursor ?? undefined;
            
            const processChats = (newChatsList: ChatContact[], existingChatsList: ChatContact[] = []) => {
                const merged = new Map(existingChatsList.map(c => [c.jid, c]));
                (newChatsList || []).forEach((c) => {
                    const existing = merged.get(c.jid);
                    if (!existing || (c.lastMessage?.timestamp && (!existing.lastMessage?.timestamp || new Date(c.lastMessage.timestamp) > new Date(existing.lastMessage.timestamp)))) {
                        merged.set(c.jid, c);
                    }
                });
                return Array.from(merged.values());
            };

            if (append) {
                setChats(prev => processChats(rawChats, prev));
            } else {
                setChats(processChats(rawChats));
            }
            setHasMore(pagina.hasMore);
        } catch (error) {
            logger.error("ChatList", "Failed to load chats", error);
        } finally {
            setLoading(false);
            fetchingRef.current = false;
        }
    }, [sessionId, searchQuery]);

    useEffect(() => { setChats([]); setHasMore(true); cursorRef.current = undefined; fetchChats(); }, [fetchChats]);

    // Recarga com atraso: várias mensagens seguidas viram uma consulta só.
    // Voltou do offline: recarrega a lista (mensagens podem ter chegado sem o socket).
    useEffect(() => { if (reconnectCount > 0) recarregarRef.current?.(); }, [reconnectCount]);

    useEffect(() => {
        recarregarRef.current = () => {
            if (recarregarTimerRef.current) clearTimeout(recarregarTimerRef.current);
            recarregarTimerRef.current = setTimeout(() => { fetchingRef.current = false; fetchChats(); }, 600);
        };
        return () => { if (recarregarTimerRef.current) clearTimeout(recarregarTimerRef.current); };
    }, [fetchChats]);

    useEffect(() => {
        const socket = getSocket();
        if (!socket || !sessionId) return;
        const onConnect = () => joinSession(sessionId);
        if (socket.connected) joinSession(sessionId);
        socket.on("connect", onConnect);
        const handler = async (newMessages: IncomingMessage[]) => {
            const donoDe = (c: ChatContact, jid: string) => c.jid === jid || !!c.jids?.includes(jid);
            // Mensagem de uma conversa que ainda não está na lista: recarrega (fora do updater, que o React pode repetir).
            const needsReload = newMessages.some(m => !chatsRef.current.some(c => donoDe(c, m.remoteJid)));
            setChats(prev => {
                const updated = [...prev];
                newMessages.forEach(msg => {
                    const jid = msg.remoteJid;
                    const idx = updated.findIndex(c => donoDe(c, jid));
                    if (idx !== -1) {
                        const isOpen = !!selectedJidRef.current && donoDe(updated[idx], selectedJidRef.current);
                        const isIncoming = !msg.fromMe;
                        updated[idx] = {
                            ...updated[idx],
                            unread: isIncoming && !isOpen ? (updated[idx].unread || 0) + 1 : (isOpen ? 0 : updated[idx].unread),
                            lastMessage: { content: msg.content, timestamp: msg.timestamp, type: msg.type }
                        };
                        if (isIncoming && isOpen) markChatRead(sessionId, jid).catch(() => {});
                    }
                });
                updated.sort((a, b) => {
                    const tA = a.lastMessage?.timestamp ? new Date(a.lastMessage.timestamp).getTime() : 0;
                    const tB = b.lastMessage?.timestamp ? new Date(b.lastMessage.timestamp).getTime() : 0;
                    return tB - tA;
                });
                return updated;
            });
            if (needsReload) recarregarRef.current?.();
        };
        socket.on("message.update", handler);
        return () => { socket.off("connect", onConnect); socket.off("message.update", handler); };
    }, [sessionId, getSocket, joinSession, fetchChats]);

    // Fetch label assignments for all chats
    useEffect(() => {
        if (!sessionId) return;
        (async () => {
            try {
                // Batch fetch all chat-label assignments in 1 call
                const res = await fetch(`/api/labels/${sessionId}/chats`);
                if (!res.ok) return;
                const data = await res.json();
                const map = new Map<string, { colorHex: string }[]>();
                for (const cl of (data.data || [])) {
                    const jid = cl.chatJid;
                    if (!map.has(jid)) map.set(jid, []);
                    map.get(jid)!.push({ colorHex: cl.colorHex });
                }
                setChatLabelMap(map);
            } catch (e) {
                logger.error("ChatList", "Failed to load label assignments", e);
            }
        })();
    }, [sessionId]);

    const handleSearchChange = (val: string) => {
        setSearchInput(val);
        if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
        searchTimerRef.current = setTimeout(() => {
            setSearchQuery(val);
        }, 300);
    };

    // A busca roda no banco (acha conversas antigas, fora da primeira página); a lista já vem filtrada.
    const itens = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        const doWhatsapp: ItemInbox[] = chats.map(c => ({
            canal: "whatsapp", id: c.jid, href: `/dashboard/chat/${c.jid.split("@")[0]}`, nome: c.name || c.notify || (c.phoneJid || c.jid).split("@")[0],
            previa: c.lastMessage?.content ?? "", ultimaEm: new Date(c.lastMessage?.timestamp ?? 0), naoLidas: c.unread ?? 0,
        }));
        const doSocial: ItemInbox[] = social
            .filter(c => conversaCasaBusca(rotuloContato(c.contatoNome, c.canal, c.contatoId), c.contatoId, q))
            .map(c => ({
                canal: c.canal, id: c.id, href: `/dashboard/chat/social/${c.id}`, nome: rotuloContato(c.contatoNome, c.canal, c.contatoId),
                previa: c.ultimaPrevia ?? "", ultimaEm: new Date(c.ultimaMensagemEm), naoLidas: c.naoLidas,
            }) satisfies ItemInbox)
            ;
        return unirConversas(doWhatsapp, doSocial);
    }, [chats, social, searchQuery]);
    const chatPorJid = useMemo(() => new Map(chats.map(c => [c.jid, c])), [chats]);

    const handleEndReached = useCallback(() => {
        if (hasMore && !loading && cursorRef.current) fetchChats(cursorRef.current, true);
    }, [hasMore, loading, fetchChats]);

    const itemContent = useCallback(
        (_: number, item: ItemInbox) => {
            if (item.canal === "whatsapp") {
                const chat = chatPorJid.get(item.id);
                if (!chat) return null;
                return (
                    <div className="relative">
                        <ChatRow key={chat.jid} chat={chat} isSelected={selectedJid === chat.jid && !selectedSocialId} onSelect={onSelectChat} sessionId={sessionId ?? ""} labelDots={chatLabelMap.get(chat.jid) || []} />
                        <span className="absolute left-[38px] bottom-2 rounded-full bg-background p-0.5 pointer-events-none"><CanalIcone canal="whatsapp" className="h-3 w-3" /></span>
                    </div>
                );
            }
            return <SocialRow item={item} isSelected={selectedSocialId === item.id} onSelect={onSelectSocial} />;
        },
        [chatPorJid, selectedJid, selectedSocialId, onSelectChat, onSelectSocial, sessionId, chatLabelMap]
    );

    const handleStartNewChat = () => {
        if (!newChatNumber) return;
        onSelectChat(jidDoTelefone(newChatNumber));
        setIsNewChatOpen(false);
        setNewChatNumber("");
    };

    if (loading && chats.length === 0) {
        return (
            <div className="flex flex-col h-full overflow-hidden">
                <div className="p-3 space-y-3">
                    <Skeleton className="h-9 w-full rounded-lg" />
                    {[1, 2, 3, 4, 5].map(i => <SkeletonRow key={i} />)}
                </div>
            </div>
        );
    }

    return (
        <div className="flex flex-col h-full overflow-hidden bg-background">
            {/* Header */}
            <div className="shrink-0 px-3 pt-3 pb-2 space-y-2 border-b border-border/10">
                <div className="flex justify-between items-center">
                    <h3 className="font-semibold text-base text-foreground">
                        
                        Conversas
                        {itens.length > 0 && <span className="ml-1.5 text-xs font-normal text-muted-foreground">({itens.length})</span>}
                    </h3>
                    {sessionId && <Button variant="ghost" size="icon" className="h-8 w-8 rounded-lg"
                        onClick={() => setIsNewChatOpen(!isNewChatOpen)}>
                        {isNewChatOpen ? <X className="h-4 w-4" /> : <MessageSquarePlus className="h-4 w-4" />}
                    </Button>}
                </div>

                <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input placeholder="Buscar conversas..." value={searchInput}
                        onChange={(e) => handleSearchChange(e.target.value)}
                        className="h-8 pl-8 text-sm bg-muted/50 border-0 rounded-lg focus-visible:ring-1" />
                </div>

                {isNewChatOpen && (
                    <div className="p-2.5 bg-muted/30 rounded-lg space-y-2 border border-border/40">
                        <Label className="text-[10px] text-muted-foreground uppercase tracking-wider font-medium">Número de telefone</Label>
                        <div className="flex gap-1.5">
                            <Input placeholder="(61) 99999-0000" value={newChatNumber}
                                onChange={(e) => setNewChatNumber(e.target.value)}
                                onKeyDown={(e) => e.key === "Enter" && handleStartNewChat()}
                                className="h-8 text-sm" />
                            <Button size="sm" className="h-8 px-3" onClick={handleStartNewChat}>Ir</Button>
                        </div>
                    </div>
                )}
            </div>

            {/* Chat list */}
            <div className="flex-1 min-h-0">
                {itens.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
                        <div className="h-12 w-12 rounded-full bg-muted/50 flex items-center justify-center mb-3">
                            <MessageCircle className="h-6 w-6 text-muted-foreground/50" />
                        </div>
                        <p className="text-sm text-muted-foreground">{searchQuery ? "Nenhuma conversa corresponde à busca" : "Nenhuma conversa ainda"}</p>
                    </div>
                ) : (
                    <Virtuoso style={{ height: "100%" }} data={itens}
                        computeItemKey={(_: number, item: ItemInbox) => `${item.canal}:${item.id}`} itemContent={itemContent}
                        endReached={handleEndReached} increaseViewportBy={200}
                        components={{ Footer: () => hasMore && !loading ? (
                            <div className="py-4 text-center">
                                <span className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">Role para ver mais</span>
                            </div>
                        ) : null }} />
                )}
            </div>
        </div>
    );
}
