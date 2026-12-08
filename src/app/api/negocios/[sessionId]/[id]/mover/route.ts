import { NextRequest } from "next/server";
import { lerCorpo } from "@/lib/validate";
import { autorizar, responder } from "@/modules/pipeline/rota";
import { moverNegocio } from "@/modules/pipeline/servico";
import { moverNegocioSchema } from "@/modules/pipeline/tipos";

/**
 * POST { etapaId, posicao?, motivoPerda? }: move o negócio (e reordena a coluna). Etapa terminal fecha o negócio;
 * "perdido" exige motivoPerda. Não envia mensagem a ninguém: só troca de etapa e grava o histórico.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ sessionId: string; id: string }> }) {
    const { sessionId, id } = await params;
    const a = await autorizar(request, sessionId);
    if ("resposta" in a) return a.resposta;
    const lido = await lerCorpo(request, moverNegocioSchema);
    if (!lido.ok) return lido.response;
    return responder(await moverNegocio(a.ctx, id, lido.data));
}
