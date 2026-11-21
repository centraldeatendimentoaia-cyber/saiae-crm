import { auth } from "@/lib/auth";
import { ChatLayoutClient } from "@/components/chat/chat-layout-client";
import { cookies } from "next/headers";
import { canAccessSession } from "@/lib/api-auth";

/**
 * Abre a inbox unificada já com uma conversa de Instagram/Facebook selecionada.
 * Não exige sessão WhatsApp: quem só tem Instagram/Facebook também usa a caixa de entrada.
 * A posse da conversa é conferida pelas rotas de /api/social/inbox.
 */
export default async function ChatSocialPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    const session = await auth();

    if (!session?.user?.id) return <div>Não autorizado</div>;

    const cookieStore = await cookies();
    const sessionId = cookieStore.get("sessionId")?.value;
    const validSessionId = sessionId && (await canAccessSession(session.user.id, session.user.role, sessionId)) ? sessionId : null;

    return (
        <div className="h-[calc(100vh-6.5rem)] sm:h-[calc(100vh-6rem)]">
            <ChatLayoutClient key={`${validSessionId ?? "sem-sessao"}-social-${id}`} sessionId={validSessionId} initialSocialId={id} />
        </div>
    );
}
