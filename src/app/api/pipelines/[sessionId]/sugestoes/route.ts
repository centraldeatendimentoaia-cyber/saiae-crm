import { NextRequest } from "next/server";
import { autorizar, responder } from "@/modules/pipeline/rota";
import { listarSugestoes } from "@/modules/pipeline/servico";

/** GET: negócios que a atendente de IA sugeriu e ainda esperam decisão. Só o dono (os demais recebem 403). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ sessionId: string }> }) {
    const { sessionId } = await params;
    const a = await autorizar(request, sessionId);
    if ("resposta" in a) return a.resposta;
    return responder(await listarSugestoes(a.ctx));
}
