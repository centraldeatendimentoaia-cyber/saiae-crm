import { z } from "zod";

export type StatusNegocio = "ABERTO" | "GANHO" | "PERDIDO";
export type Fecha = "GANHO" | "PERDIDO";
/** Papel da etapa nas regras por evento. */
export type Gatilho = "conversa" | "agendado";
export const GATILHOS: readonly Gatilho[] = ["conversa", "agendado"];

export interface EtapaDto {
    id: string;
    pipelineId: string;
    nome: string;
    posicao: number;
    cor: string;
    fecha: Fecha | null;
    etiquetaId: string | null;
    gatilho?: Gatilho | null;
}

export interface FunilDto {
    id: string;
    sessionId: string;
    nome: string;
    padrao: boolean;
    etapas: EtapaDto[];
}

export interface NegocioDto {
    id: string;
    sessionId: string;
    pipelineId: string;
    etapaId: string;
    conversaId: string | null;
    titulo: string;
    valorCentavos: number;
    status: StatusNegocio;
    motivoPerda: string | null;
    responsavelId: string | null;
    previsaoFechamento: Date | null;
    fechadoEm: Date | null;
    posicao: number;
    origem: string;
    notas: string | null;
    criadoEm: Date;
    atualizadoEm: Date;
    /** Contato da conversa ligada (só nas listagens); `chave` é o jid da conversa. */
    contato?: { chave: string; nome: string | null } | null;
}

/** Regras automáticas por número (P3). Todas desligadas por padrão. */
/** O que a atendente de IA pode fazer com negócios: nada, sugerir (uma pessoa aceita) ou criar sozinha. */
export const MODOS_IA = ["desligado", "sugerir", "criar"] as const;
export type ModoIa = (typeof MODOS_IA)[number];

export interface RegrasDto {
    ia: ModoIa;
    contatoNovo: boolean;
    clienteRespondeu: boolean;
    agendamento: boolean;
    venda: boolean;
}
export const REGRAS_DESLIGADAS: RegrasDto = { ia: "desligado", contatoNovo: false, clienteRespondeu: false, agendamento: false, venda: false };

export interface SugestaoDto {
    id: string;
    sessionId: string;
    conversaId: string | null;
    chave: string;
    titulo: string;
    motivo: string;
    detalhe: string | null;
    valorCentavos: number | null;
    estado: "pendente" | "aceita" | "recusada";
    negocioId: string | null;
    criadoEm: Date;
    decididoEm: Date | null;
}

/** Quem está agindo e o que enxerga. `todos` = dono da sessão ou SUPERADMIN; os demais só veem o que é deles. */
export interface Visao {
    todos: boolean;
    usuarioId: string;
}

// ---------------------------------------------------------------------------------------------
// Entrada das rotas (Zod). Origem do negócio NÃO é aceita do cliente: é "manual" nas rotas.
// ---------------------------------------------------------------------------------------------

const nome = z.string().trim().min(1, "Informe um nome.").max(80, "Nome com no máximo 80 caracteres.");
const cor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Cor no formato #RRGGBB.");
const centavos = z.number().int("Valor em centavos, inteiro.").min(0).max(2_000_000_000);
const data = z.coerce.date({ error: "Data inválida." });

export const etapaEntradaSchema = z.object({
    id: z.string().min(1).optional(),
    nome,
    cor: cor.optional(),
    fecha: z.enum(["GANHO", "PERDIDO"]).nullish(),
    etiquetaId: z.string().min(1).nullish(),
    gatilho: z.enum(GATILHOS as [Gatilho, ...Gatilho[]]).nullish(),
});
export type EtapaEntrada = z.infer<typeof etapaEntradaSchema>;

export const atualizarRegrasSchema = z.object({
    ia: z.enum(MODOS_IA).optional(),
    contatoNovo: z.boolean().optional(),
    clienteRespondeu: z.boolean().optional(),
    agendamento: z.boolean().optional(),
    venda: z.boolean().optional(),
});
export type AtualizarRegrasEntrada = z.infer<typeof atualizarRegrasSchema>;

export const decidirSugestaoSchema = z.object({
    acao: z.enum(["aceitar", "recusar"], { error: "Use aceitar ou recusar." }),
    pipelineId: z.string().min(1).optional(),
    etapaId: z.string().min(1).optional(),
});
export type DecidirSugestaoEntrada = z.infer<typeof decidirSugestaoSchema>;

export const criarFunilSchema = z.object({ nome });

export const atualizarFunilSchema = z.object({
    nome: nome.optional(),
    padrao: z.literal(true).optional(),
    etapas: z.array(etapaEntradaSchema).min(1, "O funil precisa de ao menos uma etapa.").max(20, "No máximo 20 etapas.").optional(),
});

export const criarNegocioSchema = z.object({
    titulo: z.string().trim().min(1, "Informe o título.").max(191),
    pipelineId: z.string().min(1).optional(),
    etapaId: z.string().min(1).optional(),
    conversaId: z.string().min(1).optional(),
    /** Alternativa ao `conversaId` para quem só conhece o jid do chat (ex.: botão no chat). */
    conversaChave: z.string().min(1).max(191).optional(),
    valorCentavos: centavos.optional(),
    responsavelId: z.string().min(1).nullish(),
    previsaoFechamento: data.nullish(),
    notas: z.string().max(5000).nullish(),
});
export type CriarNegocioEntrada = z.infer<typeof criarNegocioSchema>;

export const atualizarNegocioSchema = z.object({
    titulo: z.string().trim().min(1).max(191).optional(),
    valorCentavos: centavos.optional(),
    responsavelId: z.string().min(1).nullable().optional(),
    previsaoFechamento: data.nullable().optional(),
    notas: z.string().max(5000).nullable().optional(),
});
export type AtualizarNegocioEntrada = z.infer<typeof atualizarNegocioSchema>;

export const moverNegocioSchema = z.object({
    etapaId: z.string().min(1, "Informe a etapa."),
    posicao: z.number().int().min(0).max(100_000).optional(),
    motivoPerda: z.string().trim().max(255).nullish(),
});
export type MoverNegocioEntrada = z.infer<typeof moverNegocioSchema>;

export const filtroNegociosSchema = z.object({
    pipelineId: z.string().min(1).optional(),
    etapaId: z.string().min(1).optional(),
    status: z.enum(["ABERTO", "GANHO", "PERDIDO"]).optional(),
    responsavelId: z.string().min(1).optional(),
});
export type FiltroNegocios = z.infer<typeof filtroNegociosSchema>;
