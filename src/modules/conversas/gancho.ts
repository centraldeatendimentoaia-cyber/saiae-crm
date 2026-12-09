import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { registrarDmSocial, type DmRecebida } from "./social";
import { fundirConversaLid, marcarConversaLida, registrarMensagem, type EventoMensagem } from "./armazenamento";

/**
 * Pontos de ligação com o resto do sistema. Nenhum deles pode quebrar o fluxo de quem chama: o resumo da conversa é
 * secundário (a mensagem já foi salva em `Message`). Sem a tabela `Conversa` (antes do `db:push`) ou com o banco fora,
 * só loga, no máximo uma vez por minuto, para não inundar o log com uma linha por mensagem.
 */
let ultimoAviso = 0;
function falhou(onde: string, e: unknown) {
    const agora = Date.now();
    if (agora - ultimoAviso < 60_000) return;
    ultimoAviso = agora;
    logger.warn("Conversas", `${onde} falhou: ${e instanceof Error ? e.name : "erro"}`);
}

/** Registra a mensagem no resumo. Nunca lança. */
export async function registrarMensagemSegura(ev: EventoMensagem): Promise<void> {
    try { await registrarMensagem(prisma, ev); } catch (e) { falhou("registrar mensagem", e); }
}

/** Zera as não lidas da pessoa (todos os JIDs). Nunca lança. */
export async function marcarLidaSegura(sessionId: string, jids: string[]): Promise<void> {
    try { await marcarConversaLida(prisma, sessionId, jids); } catch (e) { falhou("marcar lida", e); }
}

/** Funde a conversa do LID na do telefone. Nunca lança. */
export async function fundirLidSegura(sessionId: string, lid: string, telefone: string): Promise<void> {
    try { await fundirConversaLid(prisma, sessionId, lid, telefone); } catch (e) { falhou("fundir LID", e); }
}

/** Flag da gravação de DMs de Instagram/Messenger: só a string exata `true` liga. */
export const conversasSocialAtivo = () => process.env.CONVERSAS_SOCIAL === "true";

/** Grava a DM recebida como conversa. Desligado por padrão; nunca lança. */
export async function registrarDmSocialSegura(ev: DmRecebida): Promise<void> {
    if (!conversasSocialAtivo()) return;
    try { await registrarDmSocial(prisma, ev); } catch (e) { falhou("registrar DM social", e); }
}
