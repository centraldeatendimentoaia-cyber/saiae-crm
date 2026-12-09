import type { PrismaClient } from "@prisma/client";
import { contasVisiveis, podeVerConta, type UsuarioRef } from "./social-acesso";

/**
 * Leitura das conversas de Instagram/Messenger (fase D). Toda consulta passa por `contasVisiveis`/`podeVerConta`:
 * dono e SUPERADMIN veem tudo, STAFF só as contas atribuídas. Conversa fora da visão responde como inexistente.
 */

export type SocialListaDb = Pick<PrismaClient, "conversa" | "conversaMensagem" | "socialAccount" | "socialAccountAccess">;

export const LIMITE_PADRAO = 30;
export const LIMITE_MAXIMO = 100;

export interface ConversaSocialDto {
    id: string;
    canal: string;
    contaId: string;
    contaNome: string;
    chave: string;
    nome: string | null;
    ultimaTexto: string | null;
    ultimaMensagemEm: string;
    ultimaDirecao: string;
    naoLidas: number;
    janelaAte: string | null;
}

export interface MensagemSocialDto { id: string; direcao: string; tipo: string; texto: string | null; ocorridoEm: string }

const limitar = (n: number | undefined) => Math.min(Math.max(Math.trunc(n ?? LIMITE_PADRAO) || LIMITE_PADRAO, 1), LIMITE_MAXIMO);

/** Conversas das contas visíveis, da mais recente para a mais antiga. `antes` é o cursor (ultimaMensagemEm da última recebida). */
export async function listarConversasSociais(
    db: SocialListaDb,
    usuario: UsuarioRef,
    opcoes: { contaId?: string; antes?: Date; limite?: number } = {},
): Promise<{ conversas: ConversaSocialDto[]; temMais: boolean }> {
    const visiveis = await contasVisiveis(db, usuario);
    const ids = opcoes.contaId ? visiveis.filter((id) => id === opcoes.contaId) : visiveis;
    if (ids.length === 0) return { conversas: [], temMais: false };
    const limite = limitar(opcoes.limite);
    const linhas = await db.conversa.findMany({
        where: { contaSocialId: { in: ids }, ...(opcoes.antes ? { ultimaMensagemEm: { lt: opcoes.antes } } : {}) },
        orderBy: { ultimaMensagemEm: "desc" },
        take: limite + 1,
        include: { contaSocial: { select: { name: true, username: true, nickname: true } } },
    });
    const conversas = linhas.slice(0, limite).map((c): ConversaSocialDto => ({
        id: c.id,
        canal: c.canal,
        contaId: c.contaSocialId as string,
        contaNome: c.contaSocial?.nickname || c.contaSocial?.name || c.contaSocial?.username || "Conta",
        chave: c.chaveExterna,
        nome: c.nome,
        ultimaTexto: c.ultimaTexto,
        ultimaMensagemEm: c.ultimaMensagemEm.toISOString(),
        ultimaDirecao: c.ultimaDirecao,
        naoLidas: c.naoLidas,
        janelaAte: c.janelaAte?.toISOString() ?? null,
    }));
    return { conversas, temMais: linhas.length > limite };
}

/** Conversa social visível ao usuário, ou null (inexistente e sem permissão são indistinguíveis de propósito). */
async function conversaVisivel(db: SocialListaDb, usuario: UsuarioRef, conversaId: string) {
    const c = await db.conversa.findUnique({ where: { id: conversaId }, select: { id: true, contaSocialId: true } });
    if (!c?.contaSocialId) return null;
    return (await podeVerConta(db, usuario, c.contaSocialId)) ? c : null;
}

/** Mensagens em ordem cronológica. `antes` pagina para trás. Null = conversa inexistente ou fora da visão. */
export async function listarMensagensSociais(
    db: SocialListaDb,
    usuario: UsuarioRef,
    conversaId: string,
    opcoes: { antes?: Date; limite?: number } = {},
): Promise<{ mensagens: MensagemSocialDto[]; temMais: boolean } | null> {
    if (!(await conversaVisivel(db, usuario, conversaId))) return null;
    const limite = limitar(opcoes.limite);
    const linhas = await db.conversaMensagem.findMany({
        where: { conversaId, ...(opcoes.antes ? { ocorridoEm: { lt: opcoes.antes } } : {}) },
        orderBy: { ocorridoEm: "desc" },
        take: limite + 1,
    });
    const mensagens = linhas.slice(0, limite).reverse().map((m): MensagemSocialDto => ({ id: m.id, direcao: m.direcao, tipo: m.tipo, texto: m.texto, ocorridoEm: m.ocorridoEm.toISOString() }));
    return { mensagens, temMais: linhas.length > limite };
}

/** Zera as não lidas. false = conversa inexistente ou fora da visão. */
export async function marcarSocialLida(db: SocialListaDb, usuario: UsuarioRef, conversaId: string): Promise<boolean> {
    if (!(await conversaVisivel(db, usuario, conversaId))) return false;
    await db.conversa.updateMany({ where: { id: conversaId, naoLidas: { gt: 0 } }, data: { naoLidas: 0 } });
    return true;
}
