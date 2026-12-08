import { NextRequest } from "next/server";
import { lerCorpo, validar } from "@/lib/validate";
import { autorizar, responder } from "@/modules/pipeline/rota";
import { criarNegocio, listarNegocios } from "@/modules/pipeline/servico";
import { criarNegocioSchema, filtroNegociosSchema } from "@/modules/pipeline/tipos";

/**
 * GET /api/negocios/[sessionId]?pipelineId=&etapaId=&status=&responsavelId=
 * Quem não é o dono do número só recebe os negócios em que é o responsável (o filtro de responsável é ignorado).
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ sessionId: string }> }) {
    const { sessionId } = await params;
    const a = await autorizar(request, sessionId);
    if ("resposta" in a) return a.resposta;
    const q = request.nextUrl.searchParams;
    const filtro = validar(filtroNegociosSchema, {
        pipelineId: q.get("pipelineId") ?? undefined,
        etapaId: q.get("etapaId") ?? undefined,
        status: q.get("status") ?? undefined,
        responsavelId: q.get("responsavelId") ?? undefined,
    });
    if (!filtro.ok) return filtro.response;
    return responder(await listarNegocios(a.ctx, filtro.data));
}

/** POST { titulo, conversaId?, pipelineId?, etapaId?, valorCentavos?, responsavelId?, previsaoFechamento?, notas? } */
export async function POST(request: NextRequest, { params }: { params: Promise<{ sessionId: string }> }) {
    const { sessionId } = await params;
    const a = await autorizar(request, sessionId);
    if ("resposta" in a) return a.resposta;
    const lido = await lerCorpo(request, criarNegocioSchema);
    if (!lido.ok) return lido.response;
    return responder(await criarNegocio(a.ctx, lido.data), 201);
}
