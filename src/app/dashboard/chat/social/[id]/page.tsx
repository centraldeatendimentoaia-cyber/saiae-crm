import { auth } from "@/lib/auth";
import { ChatInterface } from "@/components/chat/chat-interface";
import { ChatLayoutClient } from "@/components/chat/chat-layout-client";
import { cookies } from "next/headers";
import { canAccessSession } from "@/lib/api-auth";
import { SessionGuard } from "@/components/dashboard/session-guard";

/** Abre a inbox unificada já com uma conversa de Instagram/Facebook selecionada. */
export default async function ChatSocialPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    const session = await auth();

    if (!session?.user?.id) return <div>Não autorizado</div>;

    const cookieStore = await cookies();
    const sessionId = cookieStore.get("sessionId")?.value;
    const validSessionId = sessionId && (await canAccessSession(session.user.id, session.user.role, sessionId)) ? sessionId : null;

    if (!validSessionId) {
        return (
            <SessionGuard>
                <ChatInterface sessionId={null} />
            </SessionGuard>
        );
    }

    return (
        <div className="h-[calc(100vh-6.5rem)] sm:h-[calc(100vh-6rem)]">
            <ChatLayoutClient key={`${validSessionId}-social-${id}`} sessionId={validSessionId} initialSocialId={id} />
        </div>
    );
}
