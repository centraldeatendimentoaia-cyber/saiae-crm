import type { CartaoNegocio } from "@/modules/pipeline/quadro";

export interface EtapaFunil { id: string; nome: string; posicao: number; cor: string; fecha: "GANHO" | "PERDIDO" | null }
export interface Funil { id: string; nome: string; padrao: boolean; etapas: EtapaFunil[] }

/** Erro de API com o status HTTP, para a tela distinguir "recurso desativado" (404) de falha comum. */
export class ErroApi extends Error {
    constructor(message: string, readonly status: number) { super(message); }
}

async function chamar<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.status) throw new ErroApi(json.message || "Não foi possível concluir a operação.", res.status);
    return json.data as T;
}

const base = (sessionId: string) => encodeURIComponent(sessionId);

export interface Regras { contatoNovo: boolean; clienteRespondeu: boolean; agendamento: boolean; venda: boolean }
export const lerRegras = (sid: string) => chamar<Regras>(`/api/pipelines/${base(sid)}/regras`);
export const salvarRegras = (sid: string, d: Partial<Regras>) => chamar<Regras>(`/api/pipelines/${base(sid)}/regras`, { method: "PUT", body: JSON.stringify(d) });

export const listarFunis = (sid: string) => chamar<Funil[]>(`/api/pipelines/${base(sid)}`);
export const criarFunil = (sid: string, nome: string) => chamar<Funil>(`/api/pipelines/${base(sid)}`, { method: "POST", body: JSON.stringify({ nome }) });
export const listarNegocios = (sid: string, pipelineId: string) => chamar<CartaoNegocio[]>(`/api/negocios/${base(sid)}?pipelineId=${encodeURIComponent(pipelineId)}`);

export interface DadosNegocio { titulo: string; valorCentavos: number; previsaoFechamento: string | null; notas: string | null }
export const criarNegocio = (sid: string, d: DadosNegocio & { pipelineId: string; etapaId: string; conversaChave?: string }) =>
    chamar<CartaoNegocio>(`/api/negocios/${base(sid)}`, { method: "POST", body: JSON.stringify(d) });
export const editarNegocio = (sid: string, id: string, d: DadosNegocio) =>
    chamar<CartaoNegocio>(`/api/negocios/${base(sid)}/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(d) });
export const moverNegocio = (sid: string, id: string, d: { etapaId: string; posicao: number; motivoPerda?: string }) =>
    chamar<CartaoNegocio>(`/api/negocios/${base(sid)}/${encodeURIComponent(id)}/mover`, { method: "POST", body: JSON.stringify(d) });
