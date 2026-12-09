import type { PrismaClient } from "@prisma/client";

/**
 * Quem vê cada conta Instagram/Página (decisão do dono): o dono da conta e o SUPERADMIN veem tudo; STAFF só vê as
 * contas que o dono atribuiu a ele (`SocialAccountAccess`). Sem atribuição, o STAFF não vê nada.
 */

export type SocialAcessoDb = Pick<PrismaClient, "socialAccount" | "socialAccountAccess">;

export interface UsuarioRef { id: string; role: string }

/** Ids das contas sociais que o usuário pode ver. */
export async function contasVisiveis(db: SocialAcessoDb, usuario: UsuarioRef): Promise<string[]> {
    if (usuario.role === "SUPERADMIN") return (await db.socialAccount.findMany({ select: { id: true } })).map((c) => c.id);
    const [proprias, atribuidas] = await Promise.all([
        db.socialAccount.findMany({ where: { userId: usuario.id }, select: { id: true } }),
        db.socialAccountAccess.findMany({ where: { userId: usuario.id }, select: { accountId: true } }),
    ]);
    return [...new Set([...proprias.map((c) => c.id), ...atribuidas.map((a) => a.accountId)])];
}

export async function podeVerConta(db: SocialAcessoDb, usuario: UsuarioRef, contaId: string): Promise<boolean> {
    if (usuario.role === "SUPERADMIN") return (await db.socialAccount.findUnique({ where: { id: contaId }, select: { id: true } })) !== null;
    const conta = await db.socialAccount.findUnique({ where: { id: contaId }, select: { userId: true } });
    if (!conta) return false;
    if (conta.userId === usuario.id) return true;
    return (await db.socialAccountAccess.findUnique({ where: { accountId_userId: { accountId: contaId, userId: usuario.id } }, select: { id: true } })) !== null;
}

/** Só o dono da conta e o SUPERADMIN atribuem ou retiram acesso. */
export async function podeGerenciarConta(db: Pick<PrismaClient, "socialAccount">, usuario: UsuarioRef, contaId: string): Promise<boolean> {
    const conta = await db.socialAccount.findUnique({ where: { id: contaId }, select: { userId: true } });
    if (!conta) return false;
    return usuario.role === "SUPERADMIN" || conta.userId === usuario.id;
}
