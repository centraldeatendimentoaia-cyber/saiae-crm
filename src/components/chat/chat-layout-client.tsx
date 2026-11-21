"use client";

import { useState, useEffect } from "react";
import { ChatList } from "./chat-list";
import { ChatWindow } from "./chat-window";
import { SocialChatWindow } from "./social-chat-window";
import { MessageCircle } from "lucide-react";
import { jidDoTelefone } from "@/lib/telefone-br";

interface ChatLayoutClientProps {
    /** Nulo quando o usuário só tem contas de Instagram/Facebook (sem sessão WhatsApp). */
    sessionId: string | null;
    initialJid?: string;
    /** Conversa de Instagram/Facebook aberta pela rota /dashboard/chat/social/[id]. */
    initialSocialId?: string;
}

interface SelectedChat {
    jid: string;
    name?: string;
}

export function ChatLayoutClient({ sessionId, initialJid, initialSocialId }: ChatLayoutClientProps) {
    const [socialId, setSocialId] = useState<string | null>(initialSocialId ?? null);
    const [selectedChat, setSelectedChat] = useState<SelectedChat | null>(
        initialJid ? { jid: initialJid } : null
    );

    // Sync selected chat to URL pathname
    useEffect(() => {
        if (typeof window === "undefined") return;
        const base = "/dashboard/chat";
        if (socialId) {
            const newPath = `${base}/social/${socialId}`;
            if (window.location.pathname !== newPath) window.history.replaceState(null, "", newPath);
        } else if (selectedChat) {
            const number = selectedChat.jid.split("@")[0];
            const newPath = `${base}/${number}`;
            if (window.location.pathname !== newPath) {
                window.history.replaceState(null, "", newPath);
            }
        } else {
            if (window.location.pathname !== base) {
                window.history.replaceState(null, "", base);
            }
        }
    }, [selectedChat, socialId]);

    // Handle browser back/forward
    useEffect(() => {
        const handlePopState = () => {
            const path = window.location.pathname;
            if (path.startsWith("/dashboard/chat/social/")) {
                setSocialId(path.replace("/dashboard/chat/social/", "").split("/")[0] || null);
                setSelectedChat(null);
            } else if (path.startsWith("/dashboard/chat/")) {
                setSocialId(null);
                const rawJid = path.replace("/dashboard/chat/", "");
                let clean = rawJid.replace(/\D/g, "");
                if (clean.startsWith("0")) clean = "62" + clean.substring(1);
                setSelectedChat({ jid: `${clean}@s.whatsapp.net` });
            } else {
                setSelectedChat(null);
                setSocialId(null);
            }
        };
        window.addEventListener("popstate", handlePopState);
        return () => window.removeEventListener("popstate", handlePopState);
    }, []);

    const handleSelectSocial = (id: string) => {
        setSelectedChat(null);
        setSocialId(id);
    };

    const handleSelectChat = (jid: string, name?: string) => {
        setSocialId(null);
        setSelectedChat({ jid, name });
    };

    const handleBack = () => {
        setSelectedChat(null);
        setSocialId(null);
        if (typeof window !== "undefined") {
            window.history.replaceState(null, "", "/dashboard/chat");
        }
    };

    return (
        // Outer: flex row, full height, overflow hidden — containment chain root
        <div className="flex h-full bg-background rounded-xl border border-border/40 shadow-sm overflow-hidden min-h-0">
            {/* Chat List Panel */}
            <div className={`w-full md:w-80 lg:w-[340px] border-r border-border/30 overflow-hidden shrink-0 flex flex-col
                ${selectedChat || socialId ? "hidden md:flex" : "flex"}`}
            >
                {/* Inner flex-col: header fixed + virtuoso fills rest */}
                <ChatList
                    sessionId={sessionId}
                    onSelectChat={handleSelectChat}
                    selectedJid={selectedChat?.jid}
                    onSelectSocial={handleSelectSocial}
                    selectedSocialId={socialId ?? undefined}
                />
            </div>

            {/* Chat Window Panel */}
            <div className={`flex-1 overflow-hidden flex flex-col min-w-0
                ${!selectedChat && !socialId ? "hidden md:flex" : "flex"}`}
            >
                {socialId ? (
                    <SocialChatWindow key={socialId} conversaId={socialId} onBack={handleBack} />
                ) : selectedChat && sessionId ? (
                    <ChatWindow
                        sessionId={sessionId}
                        jid={selectedChat.jid}
                        name={selectedChat.name}
                        onBack={handleBack}
                    />
                ) : (
                    <div className="flex-1 flex items-center justify-center min-w-0 min-h-0">
                        <div className="text-center p-6">
                            <div className="h-16 w-16 rounded-2xl bg-muted/50 flex items-center justify-center mx-auto mb-4">
                                <MessageCircle className="h-8 w-8 text-muted-foreground/40" />
                            </div>
                            <p className="text-sm text-muted-foreground">
                                
                                Selecione uma conversa para começar
                            </p>
                        </div>
                    </div>
                )}
            </div>
        </div>
    )
}
