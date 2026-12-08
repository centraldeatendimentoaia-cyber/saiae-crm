import { NextRequest } from "next/server";
import { lerCorpo } from "@/lib/validate";
import { autorizar, responder } from "@/modules/pipeline/rota";
import { criarFunil, listarFunis } from "@/modules/pipeline/servico";
import { criarFunilSchema } from "@/modules/pipeline/tipos";

/** GET /api/pipelines/[sessionId]: funis do número, cada um com as etapas na ordem. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ sessionId: string }> }) {
    const { sessionId } = await params;
    const a = await autorizar(request, sessionId);
    if ("resposta" in a) return a.resposta;
    return responder(await listarFunis(a.ctx));
}

/** POST { nome }: cria um funil com as etapas padrão. Só o dono do número. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ sessionId: string }> }) {
    const { sessionId } = await params;
    const a = await autorizar(request, sessionId);
    if ("resposta" in a) return a.resposta;
    const lido = await lerCorpo(request, criarFunilSchema);
    if (!lido.ok) return lido.response;
    return responder(await criarFunil(a.ctx, lido.data.nome), 201);
}
