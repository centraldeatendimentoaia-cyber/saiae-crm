import { NextRequest } from "next/server";
import { lerCorpo } from "@/lib/validate";
import { autorizar, responder } from "@/modules/pipeline/rota";
import { editarNegocio } from "@/modules/pipeline/servico";
import { atualizarNegocioSchema } from "@/modules/pipeline/tipos";

/** PATCH { titulo?, valorCentavos?, responsavelId?, previsaoFechamento?, notas? }. Mudar o responsável: só o dono do número. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ sessionId: string; id: string }> }) {
    const { sessionId, id } = await params;
    const a = await autorizar(request, sessionId);
    if ("resposta" in a) return a.resposta;
    const lido = await lerCorpo(request, atualizarNegocioSchema);
    if (!lido.ok) return lido.response;
    return responder(await editarNegocio(a.ctx, id, lido.data));
}
