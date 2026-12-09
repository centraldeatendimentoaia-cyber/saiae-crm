import { NextResponse, type NextRequest } from "next/server";
import { canAccessSession, getAuthenticatedUser } from "@/lib/api-auth";
import { resolverSessao } from "@/modules/resultados/sessao";
import { pipelineStore } from "./armazenamento";
import { visaoDoUsuario } from "./regras";
import type { Contexto, Resultado } from "./servico";

/** O pipeline fica atrás de flag: desligado por padrão (PIPELINE_ATIVO=true liga). */
export const pipelineAtivo = () => process.env.PIPELINE_ATIVO === "true";

/**
 * Porta de entrada de toda rota do pipeline: flag, login, acesso ao número e visão do usuário.
 * Devolve o contexto do serviço (já com o Session.id e a visão) ou a resposta de erro pronta.
 */
export async function autorizar(request: NextRequest, sessionRef: string): Promise<{ ctx: Contexto } | { resposta: NextResponse }> {
    if (!pipelineAtivo()) return { resposta: NextResponse.json({ status: false, message: "Recurso desativado." }, { status: 404 }) };
    const user = await getAuthenticatedUser(request);
    if (!user) return { resposta: NextResponse.json({ status: false, message: "Unauthorized" }, { status: 401 }) };
    if (!(await canAccessSession(user.id, user.role, sessionRef))) return { resposta: NextResponse.json({ status: false, message: "Forbidden" }, { status: 403 }) };
    const sessao = await resolverSessao(sessionRef);
    if (!sessao) return { resposta: NextResponse.json({ status: false, message: "Session not found" }, { status: 404 }) };
    return { ctx: { store: pipelineStore, sessaoId: sessao.id, sessaoNome: sessao.sessionId, visao: visaoDoUsuario(user, sessao) } };
}

/** Resultado do serviço no formato de resposta que as rotas já usam: { status, data } ou { status: false, message }. */
export function responder<T>(r: Resultado<T>, statusOk = 200): NextResponse {
    return r.ok
        ? NextResponse.json({ status: true, data: r.data }, { status: statusOk })
        : NextResponse.json({ status: false, message: r.mensagem }, { status: r.status });
}
