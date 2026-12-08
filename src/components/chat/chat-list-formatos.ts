import type { ChatContact } from "./chat-list-parts";

type UltimaMensagem = NonNullable<ChatContact["lastMessage"]>;

/** Rótulo de cada tipo de mídia na prévia. Tipos fora da tabela caem em "Mensagem". */
const ROTULO_TIPO: Record<string, string> = {
    IMAGE: "📷 Foto",
    VIDEO: "🎥 Vídeo",
    AUDIO: "🎤 Áudio",
    DOCUMENT: "📄 Documento",
    STICKER: "Figurinha",
    LOCATION: "📍 Localização",
    CONTACT: "👤 Contato",
};

const LIMITE_PREVIA = 40;

const cortar = (texto: string) => (texto.length > LIMITE_PREVIA ? `${texto.slice(0, LIMITE_PREVIA)}…` : texto);

/**
 * Texto da linha da conversa. O tipo decide: áudio, figurinha e imagem sem legenda têm conteúdo vazio
 * e antes caíam em "No messages yet" mesmo com mensagens não lidas.
 */
export function previaDaMensagem(ultima: UltimaMensagem | undefined | null): string {
    if (!ultima) return "Sem mensagens";
    const conteudo = ultima.content?.trim() ?? "";
    if (ultima.type === "TEXT") return conteudo ? cortar(conteudo) : "Mensagem";
    const rotulo = ROTULO_TIPO[ultima.type] ?? "Mensagem";
    // Mídia com legenda mostra o tipo e a legenda; sem legenda, só o tipo.
    return conteudo ? cortar(`${rotulo} ${conteudo}`) : rotulo;
}

const DIAS_ABREVIADOS = ["dom.", "seg.", "ter.", "qua.", "qui.", "sex.", "sáb."];

const inicioDoDia = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/**
 * Hora da última mensagem no formato da lista: hora hoje, "Ontem", dia da semana nos últimos 7 dias, data depois.
 * Conta dias de calendário (uma mensagem de ontem às 22h não vira "hora" às 10h de hoje) e fixa o idioma em pt-BR.
 */
export function rotuloDeHora(timestamp: string, agora: Date = new Date()): string {
    const data = new Date(timestamp);
    if (Number.isNaN(data.getTime())) return "";
    const dias = Math.round((inicioDoDia(agora) - inicioDoDia(data)) / 86_400_000);
    if (dias <= 0) return data.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", hour12: false });
    if (dias === 1) return "Ontem";
    if (dias < 7) return DIAS_ABREVIADOS[data.getDay()];
    return data.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

/** Mensagem recebida pelo socket (evento `message.update`). `keyId` vem da linha completa do banco. */
export interface MensagemSocket {
    remoteJid: string;
    fromMe: boolean;
    content: string | null;
    timestamp: string;
    type: string;
    keyId?: string;
}

const instante = (iso: string | undefined) => (iso ? new Date(iso).getTime() : 0);

/**
 * Aplica uma mensagem do socket a uma conversa da lista.
 *
 * - Mensagem nova: vira a última. Recebida e conversa fechada: soma não lida. Enviada por nós (celular, painel, IA):
 *   zera, porque o cliente já foi atendido (mesma regra do servidor em `contarNaoLidas`).
 * - Reenvio de mensagem já vista (edição ou anti-apagar reemitem a linha): só atualiza o texto se for a última;
 *   não reordena e não soma não lida.
 * - Mensagem mais antiga que a última da lista (reemissão de mensagem velha): ignorada.
 */
export function aplicarMensagemNaConversa(chat: ChatContact, msg: MensagemSocket, conversaAberta: boolean, jaVista: boolean): ChatContact {
    const ultima = chat.lastMessage;
    const tMsg = instante(msg.timestamp);
    const tUltima = instante(ultima?.timestamp);
    if (ultima && tMsg < tUltima) return chat;
    if (jaVista) {
        if (ultima && tMsg === tUltima) return { ...chat, lastMessage: { ...ultima, content: msg.content, type: msg.type } };
        return chat;
    }
    const recebida = !msg.fromMe;
    return {
        ...chat,
        unread: recebida && !conversaAberta ? (chat.unread || 0) + 1 : 0,
        lastMessage: { content: msg.content, timestamp: msg.timestamp, type: msg.type },
    };
}

/** Número mostrado ao lado de "Conversas": com mais páginas por carregar, o total real é desconhecido ("50+"). */
export function contagemDaLista(carregadas: number, haMais: boolean): string {
    if (carregadas === 0) return "";
    return haMais ? `${carregadas}+` : String(carregadas);
}

/** Recorte da lista na tela. "Não lidas" é filtrado sobre o que já foi carregado; os outros vão para o servidor. */
export type FiltroDaLista = "todas" | "nao_lidas" | "clientes" | "grupos";

export const FILTROS_DA_LISTA: { valor: FiltroDaLista; rotulo: string }[] = [
    { valor: "todas", rotulo: "Todas" },
    { valor: "nao_lidas", rotulo: "Não lidas" },
    { valor: "clientes", rotulo: "Clientes" },
    { valor: "grupos", rotulo: "Grupos" },
];

/** Filtro enviado ao servidor: "Não lidas" busca tudo e filtra na tela. */
export function filtroDoServidor(f: FiltroDaLista): "todas" | "clientes" | "grupos" {
    return f === "clientes" || f === "grupos" ? f : "todas";
}

export function aplicarFiltroNaoLidas(chats: ChatContact[], f: FiltroDaLista): ChatContact[] {
    return f === "nao_lidas" ? chats.filter((c) => (c.unread ?? 0) > 0) : chats;
}
