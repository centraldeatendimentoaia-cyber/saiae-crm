import { prisma } from "@/lib/prisma";
import type { EtapaGravada } from "./regras";
import type { DadosMovimento, DadosNovoNegocio, PipelineStore } from "./servico";
import { REGRAS_DESLIGADAS, type EtapaDto, type FunilDto, type ModoIa, type NegocioDto, type RegrasDto, type SugestaoDto } from "./tipos";

/**
 * Armazenamento do pipeline no Prisma. Camada fina: as regras ficam em `servico.ts`.
 * Toda escrita repete `sessionId` no where, como segunda barreira de isolamento além da checagem do serviço.
 */

type EtapaRow = { id: string; pipelineId: string; nome: string; posicao: number; cor: string; fecha: "ABERTO" | "GANHO" | "PERDIDO" | null; etiquetaId: string | null; gatilho: string | null };
type FunilRow = { id: string; sessionId: string; nome: string; padrao: boolean; etapas: EtapaRow[] };

const etapaDto = (e: EtapaRow): EtapaDto => ({ id: e.id, pipelineId: e.pipelineId, nome: e.nome, posicao: e.posicao, cor: e.cor, fecha: e.fecha === "GANHO" || e.fecha === "PERDIDO" ? e.fecha : null, etiquetaId: e.etiquetaId, gatilho: e.gatilho === "conversa" || e.gatilho === "agendado" ? e.gatilho : null });
const funilDto = (f: FunilRow): FunilDto => ({ id: f.id, sessionId: f.sessionId, nome: f.nome, padrao: f.padrao, etapas: f.etapas.map(etapaDto) });
const incluirEtapas = { etapas: { orderBy: { posicao: "asc" as const } } };

const LIMITE_LISTA = 2000;
const modoIa = (v: string): ModoIa => (v === "sugerir" || v === "criar" ? v : "desligado");
const TTL_REGRAS_MS = 30_000;
const LIMITE_RELATORIO = 5000;
const cacheRegras = new Map<string, { em: number; regras: RegrasDto }>();

export const pipelineStore: PipelineStore = {
    async listarFunis(sessaoId) {
        const rows = await prisma.pipeline.findMany({ where: { sessionId: sessaoId }, orderBy: [{ padrao: "desc" }, { criadoEm: "asc" }], include: incluirEtapas });
        return rows.map(funilDto);
    },

    async obterFunil(sessaoId, funilId) {
        const row = await prisma.pipeline.findFirst({ where: { id: funilId, sessionId: sessaoId }, include: incluirEtapas });
        return row ? funilDto(row) : null;
    },

    async criarFunil(sessaoId, nome, padrao, etapas: EtapaGravada[]) {
        const row = await prisma.pipeline.create({
            data: { sessionId: sessaoId, nome, padrao, etapas: { create: etapas.map((e) => ({ nome: e.nome, cor: e.cor, fecha: e.fecha, etiquetaId: e.etiquetaId, gatilho: e.gatilho, posicao: e.posicao })) } },
            include: incluirEtapas,
        });
        return funilDto(row);
    },

    async atualizarFunil(sessaoId, funilId, dados) {
        await prisma.$transaction([
            ...(dados.nome ? [prisma.pipeline.updateMany({ where: { id: funilId, sessionId: sessaoId }, data: { nome: dados.nome } })] : []),
            prisma.pipelineEtapa.deleteMany({ where: { id: { in: dados.remover }, pipelineId: funilId } }),
            ...dados.atualizar.map((e) => prisma.pipelineEtapa.updateMany({ where: { id: e.id, pipelineId: funilId }, data: { nome: e.nome, cor: e.cor, fecha: e.fecha, etiquetaId: e.etiquetaId, gatilho: e.gatilho, posicao: e.posicao } })),
            ...dados.criar.map((e) => prisma.pipelineEtapa.create({ data: { pipelineId: funilId, nome: e.nome, cor: e.cor, fecha: e.fecha, etiquetaId: e.etiquetaId, gatilho: e.gatilho, posicao: e.posicao } })),
        ]);
    },

    async definirPadrao(sessaoId, funilId) {
        await prisma.$transaction([
            prisma.pipeline.updateMany({ where: { sessionId: sessaoId }, data: { padrao: false } }),
            prisma.pipeline.updateMany({ where: { id: funilId, sessionId: sessaoId }, data: { padrao: true } }),
        ]);
    },

    async apagarFunil(sessaoId, funilId) {
        await prisma.pipeline.deleteMany({ where: { id: funilId, sessionId: sessaoId } });
    },

    async contarNegociosPorEtapa(sessaoId, funilId) {
        const rows = await prisma.negocio.groupBy({ by: ["etapaId"], where: { sessionId: sessaoId, pipelineId: funilId }, _count: { _all: true } });
        return new Map(rows.map((r) => [r.etapaId, r._count._all]));
    },

    async listarNegocios(sessaoId, filtro) {
        const negocios = await prisma.negocio.findMany({
            where: { sessionId: sessaoId, ...filtro },
            orderBy: [{ etapaId: "asc" }, { posicao: "asc" }, { id: "asc" }],
            take: LIMITE_LISTA,
        });
        const ids = [...new Set(negocios.map((n) => n.conversaId).filter((x): x is string => !!x))];
        if (ids.length === 0) return negocios.map((n) => ({ ...n, contato: null }));
        // Conversas do número e, vindas da fase D, as de Instagram/Messenger ligadas por quem tinha acesso à conta social.
        const conversas = await prisma.conversa.findMany({ where: { id: { in: ids }, OR: [{ sessionId: sessaoId }, { contaSocialId: { not: null } }] }, select: { id: true, chaveExterna: true, nome: true, contaSocialId: true } });
        const contatos = await prisma.contact.findMany({
            where: { sessionId: sessaoId, jid: { in: conversas.filter((c) => !c.contaSocialId).map((c) => c.chaveExterna) } },
            select: { jid: true, name: true, notify: true, verifiedName: true },
        });
        const nomes = new Map(contatos.map((c) => [c.jid, c.name || c.notify || c.verifiedName || null]));
        const porId = new Map(conversas.map((c) => [c.id, { chave: c.chaveExterna, nome: c.contaSocialId ? c.nome : (nomes.get(c.chaveExterna) ?? null) }]));
        return negocios.map((n) => ({ ...n, contato: n.conversaId ? (porId.get(n.conversaId) ?? null) : null }));
    },

    async obterNegocio(sessaoId, negocioId) {
        return prisma.negocio.findFirst({ where: { id: negocioId, sessionId: sessaoId } });
    },

    async idsDaEtapa(sessaoId, etapaId) {
        const rows = await prisma.negocio.findMany({ where: { sessionId: sessaoId, etapaId }, select: { id: true }, orderBy: [{ posicao: "asc" }, { id: "asc" }] });
        return rows.map((r) => r.id);
    },

    async criarNegocio(d: DadosNovoNegocio): Promise<NegocioDto> {
        const [criado] = await prisma.$transaction(async (tx) => {
            const topo = await tx.negocio.aggregate({ where: { sessionId: d.sessionId, etapaId: d.etapaId }, _max: { posicao: true } });
            const negocio = await tx.negocio.create({
                data: {
                    sessionId: d.sessionId, pipelineId: d.pipelineId, etapaId: d.etapaId, conversaId: d.conversaId, titulo: d.titulo,
                    valorCentavos: d.valorCentavos, responsavelId: d.responsavelId, previsaoFechamento: d.previsaoFechamento, notas: d.notas,
                    origem: d.origem, posicao: (topo._max.posicao ?? -1) + 1,
                },
            });
            await tx.negocioMovimento.create({ data: { negocioId: negocio.id, deEtapaId: null, paraEtapaId: d.etapaId, ator: d.ator } });
            return [negocio];
        });
        return criado;
    },

    async editarNegocio(sessaoId, negocioId, dados) {
        return prisma.negocio.update({ where: { id: negocioId, sessionId: sessaoId }, data: dados });
    },

    async gravarMovimento(d: DadosMovimento): Promise<NegocioDto> {
        const operacoes = d.ordemDestino.map((id, i) =>
            id === d.negocioId
                ? prisma.negocio.update({ where: { id, sessionId: d.sessionId }, data: { posicao: i, etapaId: d.paraEtapaId, status: d.status, fechadoEm: d.fechadoEm, motivoPerda: d.motivoPerda } })
                : prisma.negocio.updateMany({ where: { id, sessionId: d.sessionId }, data: { posicao: i } }),
        );
        const resultados = await prisma.$transaction([
            ...operacoes,
            prisma.negocioMovimento.create({ data: { negocioId: d.negocioId, deEtapaId: d.deEtapaId, paraEtapaId: d.paraEtapaId, ator: d.ator } }),
        ]);
        return resultados[d.ordemDestino.indexOf(d.negocioId)] as NegocioDto;
    },

    async conversaDaSessao(sessaoId, conversaId) {
        return !!(await prisma.conversa.findFirst({ where: { id: conversaId, sessionId: sessaoId }, select: { id: true } }));
    },

    async conversaPorChave(sessaoId, chave) {
        return (await prisma.conversa.findFirst({ where: { sessionId: sessaoId, chaveExterna: chave }, select: { id: true } }))?.id ?? null;
    },

    async negociosParaRelatorio(sessaoId, funilId, inicio, fim, responsavelId) {
        const rows = await prisma.negocio.findMany({
            where: {
                sessionId: sessaoId, pipelineId: funilId, ...(responsavelId ? { responsavelId } : {}),
                OR: [
                    { criadoEm: { gte: inicio, lte: fim } },
                    { fechadoEm: { gte: inicio, lte: fim } },
                    { historico: { some: { criadoEm: { gte: inicio, lte: fim } } } },
                    { status: "ABERTO" },
                ],
            },
            select: {
                id: true, etapaId: true, status: true, valorCentavos: true, motivoPerda: true, criadoEm: true, fechadoEm: true,
                historico: { select: { paraEtapaId: true, ator: true, criadoEm: true }, orderBy: { criadoEm: "asc" } },
            },
            take: LIMITE_RELATORIO,
        });
        return rows.map(({ historico, ...n }) => ({ ...n, movimentos: historico }));
    },

    async registrarVenda(sessaoId, v) {
        const sessao = await prisma.session.findUnique({ where: { id: sessaoId }, select: { userId: true, sessionId: true } });
        if (!sessao) return;
        const dedupKey = `venda:pipeline:${v.negocioId}`;
        const dados = { valorCentavos: v.valorCentavos, ocorridoEm: v.ocorridoEm, contactKey: v.contactKey };
        await prisma.resultEvent.upsert({
            where: { userId_sessionId_dedupKey: { userId: sessao.userId, sessionId: sessao.sessionId, dedupKey } },
            update: dados,
            create: { userId: sessao.userId, sessionId: sessao.sessionId, tipo: "venda", confianca: "confirmado", fonte: "pipeline", refExterna: v.negocioId, dedupKey, ...dados },
        });
    },

    async removerVenda(sessaoId, negocioId) {
        const sessao = await prisma.session.findUnique({ where: { id: sessaoId }, select: { userId: true, sessionId: true } });
        if (!sessao) return;
        await prisma.resultEvent.deleteMany({ where: { userId: sessao.userId, sessionId: sessao.sessionId, dedupKey: `venda:pipeline:${negocioId}` } });
    },

    async nomeDoContato(sessaoId, chave) {
        const c = await prisma.contact.findFirst({ where: { sessionId: sessaoId, jid: chave }, select: { name: true, notify: true, verifiedName: true } });
        return c?.name || c?.notify || c?.verifiedName || null;
    },

    async criarSugestao(d) {
        return (await prisma.sugestaoNegocio.create({ data: d })) as SugestaoDto;
    },

    async listarSugestoes(sessaoId, estado) {
        return (await prisma.sugestaoNegocio.findMany({ where: { sessionId: sessaoId, estado }, orderBy: { criadoEm: "desc" }, take: 200 })) as SugestaoDto[];
    },

    async obterSugestao(sessaoId, id) {
        return (await prisma.sugestaoNegocio.findFirst({ where: { id, sessionId: sessaoId } })) as SugestaoDto | null;
    },

    /** Só decide uma sugestão ainda pendente (duas pessoas aceitando ao mesmo tempo: a segunda recebe false). */
    async decidirSugestao(sessaoId, id, estado, por, negocioId) {
        const r = await prisma.sugestaoNegocio.updateMany({ where: { id, sessionId: sessaoId, estado: "pendente" }, data: { estado, decididoEm: new Date(), decididoPor: por, negocioId } });
        return r.count === 1;
    },

    async vincularSugestao(sessaoId, id, negocioId) {
        await prisma.sugestaoNegocio.updateMany({ where: { id, sessionId: sessaoId }, data: { negocioId } });
    },

    async reabrirSugestao(sessaoId, id) {
        await prisma.sugestaoNegocio.updateMany({ where: { id, sessionId: sessaoId }, data: { estado: "pendente", decididoEm: null, decididoPor: null, negocioId: null } });
    },

    async sugestaoRecente(sessaoId, conversaId, recusadasDesde) {
        return !!(await prisma.sugestaoNegocio.findFirst({
            where: { sessionId: sessaoId, conversaId, OR: [{ estado: "pendente" }, { estado: "recusada", decididoEm: { gte: recusadasDesde } }] },
            select: { id: true },
        }));
    },

    async nomeDaSessao(sessaoId) {
        return (await prisma.session.findUnique({ where: { id: sessaoId }, select: { sessionId: true } }))?.sessionId ?? null;
    },

    /** Lida a cada mensagem recebida: cache curto em memória (a mudança feita neste processo invalida na hora). */
    async regras(sessaoId) {
        const guardada = cacheRegras.get(sessaoId);
        if (guardada && Date.now() - guardada.em < TTL_REGRAS_MS) return guardada.regras;
        const r = await prisma.pipelineRegras.findUnique({ where: { sessionId: sessaoId } });
        const regras: RegrasDto = r ? { ia: modoIa(r.ia), contatoNovo: r.contatoNovo, clienteRespondeu: r.clienteRespondeu, agendamento: r.agendamento, venda: r.venda } : { ...REGRAS_DESLIGADAS };
        cacheRegras.set(sessaoId, { em: Date.now(), regras });
        return regras;
    },

    async salvarRegras(sessaoId, dados) {
        const r = await prisma.pipelineRegras.upsert({ where: { sessionId: sessaoId }, create: { sessionId: sessaoId, ...dados }, update: dados });
        cacheRegras.delete(sessaoId);
        return { ia: modoIa(r.ia), contatoNovo: r.contatoNovo, clienteRespondeu: r.clienteRespondeu, agendamento: r.agendamento, venda: r.venda };
    },

    async negociosDaConversa(sessaoId, conversaId) {
        return prisma.negocio.findMany({ where: { sessionId: sessaoId, conversaId }, orderBy: { criadoEm: "desc" }, take: 50 });
    },

    async enviouAntes(sessaoId, chave, antesDe) {
        return !!(await prisma.message.findFirst({ where: { sessionId: sessaoId, remoteJid: chave, fromMe: true, timestamp: { lt: antesDe } }, select: { id: true } }));
    },

    async chaveDaConversa(sessaoId, conversaId) {
        return (await prisma.conversa.findFirst({ where: { id: conversaId, sessionId: sessaoId }, select: { chaveExterna: true } }))?.chaveExterna ?? null;
    },

    async etiquetasDaSessao(sessaoNome, ids) {
        const rows = await prisma.label.findMany({ where: { sessionId: sessaoNome, id: { in: ids } }, select: { id: true } });
        return rows.map((r) => r.id);
    },

    async criarEtiquetas(sessaoNome, itens) {
        const ids: string[] = [];
        for (const i of itens) {
            const l = await prisma.label.upsert({
                where: { sessionId_name: { sessionId: sessaoNome, name: i.nome } },
                create: { sessionId: sessaoNome, name: i.nome, colorHex: i.cor },
                update: {},
                select: { id: true },
            });
            ids.push(l.id);
        }
        return ids;
    },

    async trocarEtiquetasDoChat(sessaoNome, chatJid, remover, adicionar) {
        if (remover.length > 0) await prisma.chatLabel.deleteMany({ where: { chatJid, labelId: { in: remover }, label: { sessionId: sessaoNome } } });
        if (adicionar && (await prisma.label.findFirst({ where: { id: adicionar, sessionId: sessaoNome }, select: { id: true } }))) {
            await prisma.chatLabel.upsert({ where: { labelId_chatJid: { labelId: adicionar, chatJid } }, update: {}, create: { labelId: adicionar, chatJid } });
        }
    },

    async negocioAbertoDaConversa(sessaoId, pipelineId, conversaId) {
        return prisma.negocio.findFirst({ where: { sessionId: sessaoId, pipelineId, conversaId, status: "ABERTO" }, select: { id: true } });
    },

    async usuarioTemAcesso(sessaoId, usuarioId) {
        return !!(await prisma.session.findFirst({
            where: { id: sessaoId, OR: [{ userId: usuarioId }, { sessionAccesses: { some: { userId: usuarioId } } }] },
            select: { id: true },
        }));
    },
};
