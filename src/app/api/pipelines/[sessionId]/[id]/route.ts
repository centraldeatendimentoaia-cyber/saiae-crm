import { NextRequest } from "next/server";
import { lerCorpo } from "@/lib/validate";
import { autorizar, responder } from "@/modules/pipeline/rota";
import { apagarFunil, atualizarFunil } from "@/modules/pipeline/servico";
import { atualizarFunilSchema } from "@/modules/pipeline/tipos";

/** PATCH { nome?, padrao?, etapas? }: renomeia, define como padrão e/ou reordena/cria/remove etapas. Só o dono do número. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ sessionId: string; id: string }> }) {
    const { sessionId, id } = await params;
    const a = await autorizar(request, sessionId);
    if ("resposta" in a) return a.resposta;
    const lido = await lerCorpo(request, atualizarFunilSchema);
    if (!lido.ok) return lido.response;
    return responder(await atualizarFunil(a.ctx, id, lido.data));
}

/** DELETE: apaga o funil, só se não tiver negócios. Só o dono do número. */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ sessionId: string; id: string }> }) {
    const { sessionId, id } = await params;
    const a = await autorizar(request, sessionId);
    if ("resposta" in a) return a.resposta;
    return responder(await apagarFunil(a.ctx, id));
}
