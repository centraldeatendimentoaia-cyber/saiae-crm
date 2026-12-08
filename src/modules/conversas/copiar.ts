import { cortarTexto, gravarResumoCompleto, type ConversaDb } from "./armazenamento";

/** Pedaço da lista de conversas que a cópia precisa (o mesmo formato de `ChatService.getChatsPage`). */
export interface ChatParaCopiar {
    jid: string;
    unread: number;
    lastMessage: { content: string | null; timestamp: string; type: string; fromMe?: boolean };
}

export interface PaginaDeChats {
    chats: ChatParaCopiar[];
    hasMore: boolean;
    proximoCursor: string | null;
}

export interface ResultadoCopia { lidas: number; gravadas: number }

/**
 * Copia as conversas que já existem (em `Message`) para a tabela `Conversa`. Reaproveita a mesma leitura da lista
 * atual, então a cópia nasce com a mesma junção telefone/LID, a mesma regra de não lidas e a mesma última mensagem
 * que o usuário vê hoje. É idempotente: pode rodar de novo sem duplicar nem voltar o resumo no tempo.
 * Sem `aplicar`, só conta (simulação).
 */
export async function copiarConversas(
    lerPagina: (cursor?: string) => Promise<PaginaDeChats>,
    db: ConversaDb,
    sessionId: string,
    aplicar: boolean,
): Promise<ResultadoCopia> {
    const r: ResultadoCopia = { lidas: 0, gravadas: 0 };
    let cursor: string | undefined;
    for (let paginas = 0; paginas < 10_000; paginas++) {
        const pagina = await lerPagina(cursor);
        for (const chat of pagina.chats) {
            r.lidas++;
            if (!aplicar) continue;
            const ok = await gravarResumoCompleto(
                db,
                sessionId,
                chat.jid,
                {
                    ultimaMensagemEm: new Date(chat.lastMessage.timestamp),
                    ultimaTexto: cortarTexto(chat.lastMessage.content),
                    ultimaTipo: chat.lastMessage.type,
                    ultimaDirecao: chat.lastMessage.fromMe ? "out" : "in",
                },
                chat.unread,
            );
            if (ok) r.gravadas++;
        }
        if (!pagina.hasMore || !pagina.proximoCursor || pagina.proximoCursor === cursor) break;
        cursor = pagina.proximoCursor;
    }
    return r;
}
