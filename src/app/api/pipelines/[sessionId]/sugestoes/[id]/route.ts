import { NextRequest } from "next/server";
import { lerCorpo } from "@/lib/validate";
import { autorizar, responder } from "@/modules/pipeline/rota";
import { decidirSugestao } from "@/modules/pipeline/servico";
import { decidirSugestaoSchema } from "@/modules/pipeline/tipos";

/** POST { acao: "aceitar" | "recusar", pipelineId?, etapaId? }: aceitar cria o negócio; recusar guarda a decisão. Só o dono. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ sessionId: string; id: string }> }) {
    const { sessionId, id } = await params;
    const a = await autorizar(request, sessionId);
    if ("resposta" in a) return a.resposta;
    const lido = await lerCorpo(request, decidirSugestaoSchema);
    if (!lido.ok) return lido.response;
    return responder(await decidirSugestao(a.ctx, id, lido.data));
}
