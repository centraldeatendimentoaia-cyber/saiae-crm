import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getAuthenticatedUser } from "@/lib/api-auth";
import { lerObjetoOpcional } from "@/lib/validate";
import { podeGerenciarConta } from "@/modules/conversas/social-acesso";

type Ctx = { params: Promise<{ id: string }> };

const concederSchema = z.object({ email: z.string().email("E-mail inválido") });
const retirarSchema = z.object({ userId: z.string().min(1) });

const erro = (message: string, status: number) => NextResponse.json({ status: false, message }, { status });

/** Autentica e confere que o usuário é o dono da conta (ou SUPERADMIN). Conta alheia responde 404, sem revelar que existe. */
async function autorizar(request: NextRequest, id: string): Promise<{ resposta: NextResponse } | { resposta?: undefined }> {
    const user = await getAuthenticatedUser(request);
    if (!user) return { resposta: erro("Unauthorized", 401) };
    if (!(await podeGerenciarConta(prisma, user, id))) return { resposta: erro("Conta não encontrada", 404) };
    return {};
}

/** GET /api/social/accounts/:id/access: quem tem acesso a esta conta além do dono. */
export async function GET(request: NextRequest, { params }: Ctx) {
    const { id } = await params;
    const a = await autorizar(request, id);
    if (a.resposta) return a.resposta;
    const acessos = await prisma.socialAccountAccess.findMany({
        where: { accountId: id },
        include: { user: { select: { id: true, name: true, email: true, role: true } } },
        orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ status: true, data: acessos });
}

/** POST /api/social/accounts/:id/access { email }: atribui a conta a um usuário. */
export async function POST(request: NextRequest, { params }: Ctx) {
    const { id } = await params;
    const a = await autorizar(request, id);
    if (a.resposta) return a.resposta;
    const lido = await lerObjetoOpcional(request);
    if (!lido.ok) return lido.response;
    const parsed = concederSchema.safeParse(lido.data);
    if (!parsed.success) return erro(parsed.error.issues[0]?.message ?? "Dados inválidos", 400);

    const [conta, alvo] = await Promise.all([
        prisma.socialAccount.findUnique({ where: { id }, select: { userId: true } }),
        prisma.user.findUnique({ where: { email: parsed.data.email }, select: { id: true, name: true, email: true, role: true } }),
    ]);
    if (!conta) return erro("Conta não encontrada", 404);
    if (!alvo) return erro("Nenhum usuário com esse e-mail", 404);
    if (alvo.id === conta.userId) return erro("O dono da conta já tem acesso", 400);
    if (alvo.role === "SUPERADMIN") return erro("SUPERADMIN já tem acesso a todas as contas", 400);

    const existente = await prisma.socialAccountAccess.findUnique({ where: { accountId_userId: { accountId: id, userId: alvo.id } }, select: { id: true } });
    if (existente) return erro("Esse usuário já tem acesso a esta conta", 409);
    const acesso = await prisma.socialAccountAccess.create({ data: { accountId: id, userId: alvo.id } });
    return NextResponse.json({ status: true, data: { ...acesso, user: alvo } }, { status: 201 });
}

/** DELETE /api/social/accounts/:id/access { userId }: retira a atribuição. */
export async function DELETE(request: NextRequest, { params }: Ctx) {
    const { id } = await params;
    const a = await autorizar(request, id);
    if (a.resposta) return a.resposta;
    const lido = await lerObjetoOpcional(request);
    if (!lido.ok) return lido.response;
    const parsed = retirarSchema.safeParse(lido.data);
    if (!parsed.success) return erro("userId obrigatório", 400);
    const r = await prisma.socialAccountAccess.deleteMany({ where: { accountId: id, userId: parsed.data.userId } });
    if (r.count === 0) return erro("Esse usuário não tinha acesso", 404);
    return NextResponse.json({ status: true });
}
