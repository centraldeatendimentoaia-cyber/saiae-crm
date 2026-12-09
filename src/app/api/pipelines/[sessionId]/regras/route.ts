import { NextRequest } from "next/server";
import { lerCorpo } from "@/lib/validate";
import { autorizar, responder } from "@/modules/pipeline/rota";
import { lerRegras, salvarRegras } from "@/modules/pipeline/servico";
import { atualizarRegrasSchema } from "@/modules/pipeline/tipos";

/** GET: quais regras automáticas estão ligadas neste número. Só o dono (os demais recebem 403). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ sessionId: string }> }) {
    const { sessionId } = await params;
    const a = await autorizar(request, sessionId);
    if ("resposta" in a) return a.resposta;
    return responder(await lerRegras(a.ctx));
}

/** PUT { contatoNovo?, clienteRespondeu?, agendamento?, venda? }: liga ou desliga cada regra. Só o dono. */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ sessionId: string }> }) {
    const { sessionId } = await params;
    const a = await autorizar(request, sessionId);
    if ("resposta" in a) return a.resposta;
    const lido = await lerCorpo(request, atualizarRegrasSchema);
    if (!lido.ok) return lido.response;
    return responder(await salvarRegras(a.ctx, lido.data));
}
