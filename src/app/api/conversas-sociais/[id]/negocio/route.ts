import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { lerCorpo } from "@/lib/validate";
import { podeVerConta } from "@/modules/conversas/social-acesso";
import { autorizarSocial, naoEncontrada } from "@/modules/conversas/social-rota";
import { autorizar, responder } from "@/modules/pipeline/rota";
import { criarNegocio } from "@/modules/pipeline/servico";
import { criarNegocioSchema } from "@/modules/pipeline/tipos";

export const dynamic = "force-dynamic";

/** `sessionId` escolhe o número cujo funil recebe o negócio (o funil é por número; a conta social não tem funil próprio). */
const corpoSchema = criarNegocioSchema.omit({ conversaId: true, conversaChave: true }).extend({ sessionId: z.string().min(1) });

/**
 * POST /api/conversas-sociais/:id/negocio { sessionId, titulo, pipelineId?, etapaId?, valorCentavos?, ... }
 * Exige acesso à conta social (STAFF só nas atribuídas) E acesso ao número escolhido. Um STAFF fica como responsável
 * do negócio e só o enxerga assim, como em qualquer negócio.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const s = await autorizarSocial(request);
    if ("resposta" in s) return s.resposta;
    const { id } = await params;
    const conversa = await prisma.conversa.findUnique({ where: { id }, select: { id: true, contaSocialId: true } });
    if (!conversa?.contaSocialId || !(await podeVerConta(prisma, s.usuario, conversa.contaSocialId))) return naoEncontrada();

    const lido = await lerCorpo(request, corpoSchema);
    if (!lido.ok) return lido.response;
    const { sessionId, ...dados } = lido.data;
    const a = await autorizar(request, sessionId);
    if ("resposta" in a) return a.resposta;
    return responder(await criarNegocio({ ...a.ctx, conversaSocialId: conversa.id }, { ...dados, conversaId: conversa.id }), 201);
}

