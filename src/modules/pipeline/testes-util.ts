import type { EtapaGravada } from "./regras";
import type { DadosMovimento, DadosNovoNegocio, PipelineStore } from "./servico";
import { REGRAS_DESLIGADAS, type EtapaDto, type FunilDto, type NegocioDto, type RegrasDto, type SugestaoDto } from "./tipos";

/** Armazenamento em memória para testes: filtra por `sessionId` como o de produção, então vaza igual se o serviço errar. */
export function criarStoreFalso() {
    let seq = 1;
    const novoId = (p: string) => `${p}${seq++}`;
    const dados = {
        funis: [] as { id: string; sessionId: string; nome: string; padrao: boolean }[],
        etapas: [] as EtapaDto[],
        negocios: [] as NegocioDto[],
        movimentos: [] as { negocioId: string; deEtapaId: string | null; paraEtapaId: string; ator: string; criadoEm?: Date }[],
        conversas: [] as { id: string; sessionId: string; chave?: string }[],
        etiquetas: [] as { id: string; sessaoNome: string; nome: string }[],
        chatLabels: [] as { labelId: string; chatJid: string }[],
        regras: new Map<string, RegrasDto>(),
        sugestoes: [] as SugestaoDto[],
        nomes: new Map<string, string>(), // `${sessaoId}|${chave}` -> nome do contato
        vendas: [] as { sessaoId: string; negocioId: string; contactKey: string; valorCentavos: number; ocorridoEm: Date }[],
        mensagensEnviadas: [] as { sessaoId: string; chave: string; em: Date }[],
        acessos: [] as { sessionId: string; usuarioId: string }[],
        donos: new Map<string, string>(), // sessionId -> userId
    };
    const funilCom = (f: { id: string; sessionId: string; nome: string; padrao: boolean }): FunilDto => ({
        ...f, etapas: dados.etapas.filter((e) => e.pipelineId === f.id).sort((a, b) => a.posicao - b.posicao),
    });

    const store: PipelineStore = {
        async listarFunis(sessaoId) { return dados.funis.filter((f) => f.sessionId === sessaoId).map(funilCom); },
        async obterFunil(sessaoId, id) { const f = dados.funis.find((x) => x.id === id && x.sessionId === sessaoId); return f ? funilCom(f) : null; },
        async criarFunil(sessaoId, nome, padrao, etapas: EtapaGravada[]) {
            if (dados.funis.some((f) => f.sessionId === sessaoId && f.nome === nome)) throw Object.assign(new Error("dup"), { code: "P2002" });
            const f = { id: novoId("f"), sessionId: sessaoId, nome, padrao };
            dados.funis.push(f);
            etapas.forEach((e) => dados.etapas.push({ id: novoId("e"), pipelineId: f.id, ...e }));
            return funilCom(f);
        },
        async atualizarFunil(sessaoId, funilId, d) {
            const f = dados.funis.find((x) => x.id === funilId && x.sessionId === sessaoId);
            if (!f) return;
            if (d.nome) {
                if (dados.funis.some((x) => x.sessionId === sessaoId && x.nome === d.nome && x.id !== funilId)) throw Object.assign(new Error("dup"), { code: "P2002" });
                f.nome = d.nome;
            }
            dados.etapas = dados.etapas.filter((e) => !(e.pipelineId === funilId && d.remover.includes(e.id)));
            for (const u of d.atualizar) {
                const e = dados.etapas.find((x) => x.id === u.id && x.pipelineId === funilId);
                if (e) Object.assign(e, { nome: u.nome, cor: u.cor, fecha: u.fecha, etiquetaId: u.etiquetaId, posicao: u.posicao });
            }
            d.criar.forEach((e) => dados.etapas.push({ id: novoId("e"), pipelineId: funilId, ...e }));
        },
        async definirPadrao(sessaoId, funilId) { dados.funis.filter((f) => f.sessionId === sessaoId).forEach((f) => { f.padrao = f.id === funilId; }); },
        async apagarFunil(sessaoId, funilId) {
            dados.funis = dados.funis.filter((f) => !(f.id === funilId && f.sessionId === sessaoId));
            dados.etapas = dados.etapas.filter((e) => e.pipelineId !== funilId);
        },
        async contarNegociosPorEtapa(sessaoId, funilId) {
            const m = new Map<string, number>();
            dados.negocios.filter((n) => n.sessionId === sessaoId && n.pipelineId === funilId).forEach((n) => m.set(n.etapaId, (m.get(n.etapaId) ?? 0) + 1));
            return m;
        },
        async listarNegocios(sessaoId, filtro) {
            return dados.negocios
                .filter((n) => n.sessionId === sessaoId
                    && (!filtro.pipelineId || n.pipelineId === filtro.pipelineId) && (!filtro.etapaId || n.etapaId === filtro.etapaId)
                    && (!filtro.status || n.status === filtro.status) && (!filtro.responsavelId || n.responsavelId === filtro.responsavelId))
                .sort((a, b) => a.posicao - b.posicao);
        },
        async obterNegocio(sessaoId, id) { return dados.negocios.find((n) => n.id === id && n.sessionId === sessaoId) ?? null; },
        async idsDaEtapa(sessaoId, etapaId) {
            return dados.negocios.filter((n) => n.sessionId === sessaoId && n.etapaId === etapaId).sort((a, b) => a.posicao - b.posicao || a.id.localeCompare(b.id)).map((n) => n.id);
        },
        async criarNegocio(d: DadosNovoNegocio) {
            const topo = Math.max(-1, ...dados.negocios.filter((n) => n.etapaId === d.etapaId).map((n) => n.posicao));
            const agora = new Date("2026-12-08T12:00:00Z");
            const n: NegocioDto = {
                id: novoId("n"), sessionId: d.sessionId, pipelineId: d.pipelineId, etapaId: d.etapaId, conversaId: d.conversaId, titulo: d.titulo,
                valorCentavos: d.valorCentavos, status: "ABERTO", motivoPerda: null, responsavelId: d.responsavelId, previsaoFechamento: d.previsaoFechamento,
                fechadoEm: null, posicao: topo + 1, origem: d.origem, notas: d.notas, criadoEm: agora, atualizadoEm: agora,
            };
            dados.negocios.push(n);
            dados.movimentos.push({ negocioId: n.id, deEtapaId: null, paraEtapaId: d.etapaId, ator: d.ator });
            return n;
        },
        async editarNegocio(sessaoId, id, d) {
            const n = dados.negocios.find((x) => x.id === id && x.sessionId === sessaoId)!;
            Object.assign(n, d);
            return n;
        },
        async gravarMovimento(d: DadosMovimento) {
            d.ordemDestino.forEach((id, i) => { const n = dados.negocios.find((x) => x.id === id && x.sessionId === d.sessionId); if (n) n.posicao = i; });
            const n = dados.negocios.find((x) => x.id === d.negocioId && x.sessionId === d.sessionId)!;
            Object.assign(n, { etapaId: d.paraEtapaId, status: d.status, fechadoEm: d.fechadoEm, motivoPerda: d.motivoPerda });
            dados.movimentos.push({ negocioId: d.negocioId, deEtapaId: d.deEtapaId, paraEtapaId: d.paraEtapaId, ator: d.ator });
            return n;
        },
        async conversaDaSessao(sessaoId, conversaId) { return dados.conversas.some((c) => c.id === conversaId && c.sessionId === sessaoId); },
        async conversaPorChave(sessaoId, chave) { return dados.conversas.find((c) => c.sessionId === sessaoId && c.chave === chave)?.id ?? null; },
        async negociosParaRelatorio(sessaoId, funilId, inicio, fim, responsavelId) {
            return dados.negocios.filter((n) => n.sessionId === sessaoId && n.pipelineId === funilId && (!responsavelId || n.responsavelId === responsavelId)).map((n) => ({
                id: n.id, etapaId: n.etapaId, status: n.status, valorCentavos: n.valorCentavos, motivoPerda: n.motivoPerda, criadoEm: n.criadoEm, fechadoEm: n.fechadoEm,
                movimentos: dados.movimentos.filter((m) => m.negocioId === n.id).map((m) => ({ paraEtapaId: m.paraEtapaId, ator: m.ator, criadoEm: m.criadoEm ?? n.criadoEm })),
            })).filter((n) => n.status === "ABERTO" || (n.criadoEm >= inicio && n.criadoEm <= fim) || (n.fechadoEm && n.fechadoEm >= inicio && n.fechadoEm <= fim) || n.movimentos.some((m) => m.criadoEm >= inicio && m.criadoEm <= fim));
        },
        async registrarVenda(sessaoId, v) {
            dados.vendas = dados.vendas.filter((x) => !(x.sessaoId === sessaoId && x.negocioId === v.negocioId));
            dados.vendas.push({ sessaoId, ...v });
        },
        async removerVenda(sessaoId, negocioId) { dados.vendas = dados.vendas.filter((x) => !(x.sessaoId === sessaoId && x.negocioId === negocioId)); },
        async nomeDoContato(sessaoId, chave) { return dados.nomes.get(`${sessaoId}|${chave}`) ?? null; },
        async criarSugestao(d) {
            const s: SugestaoDto = { id: novoId("s"), estado: "pendente", negocioId: null, criadoEm: new Date("2026-12-09T12:00:00Z"), decididoEm: null, ...d };
            dados.sugestoes.push(s);
            return s;
        },
        async listarSugestoes(sessaoId, estado) { return dados.sugestoes.filter((s) => s.sessionId === sessaoId && s.estado === estado); },
        async obterSugestao(sessaoId, id) { return dados.sugestoes.find((s) => s.id === id && s.sessionId === sessaoId) ?? null; },
        async decidirSugestao(sessaoId, id, estado, _por, negocioId) {
            const s = dados.sugestoes.find((x) => x.id === id && x.sessionId === sessaoId && x.estado === "pendente");
            if (!s) return false;
            Object.assign(s, { estado, negocioId, decididoEm: new Date("2026-12-09T13:00:00Z") });
            return true;
        },
        async vincularSugestao(sessaoId, id, negocioId) { const s = dados.sugestoes.find((x) => x.id === id && x.sessionId === sessaoId); if (s) s.negocioId = negocioId; },
        async reabrirSugestao(sessaoId, id) { const s = dados.sugestoes.find((x) => x.id === id && x.sessionId === sessaoId); if (s) Object.assign(s, { estado: "pendente", decididoEm: null, negocioId: null }); },
        async sugestaoRecente(sessaoId, conversaId, recusadasDesde) {
            return dados.sugestoes.some((s) => s.sessionId === sessaoId && s.conversaId === conversaId && (s.estado === "pendente" || (s.estado === "recusada" && !!s.decididoEm && s.decididoEm >= recusadasDesde)));
        },
        async nomeDaSessao(sessaoId) { return `nome-${sessaoId}`; },
        async regras(sessaoId) { return dados.regras.get(sessaoId) ?? { ...REGRAS_DESLIGADAS }; },
        async salvarRegras(sessaoId, d) { const r = { ...(dados.regras.get(sessaoId) ?? REGRAS_DESLIGADAS), ...d }; dados.regras.set(sessaoId, r); return r; },
        async negociosDaConversa(sessaoId, conversaId) { return dados.negocios.filter((n) => n.sessionId === sessaoId && n.conversaId === conversaId); },
        async enviouAntes(sessaoId, chave, antesDe) { return dados.mensagensEnviadas.some((m) => m.sessaoId === sessaoId && m.chave === chave && m.em < antesDe); },
        async chaveDaConversa(sessaoId, conversaId) { return dados.conversas.find((c) => c.id === conversaId && c.sessionId === sessaoId)?.chave ?? null; },
        async etiquetasDaSessao(sessaoNome, ids) { return dados.etiquetas.filter((e) => e.sessaoNome === sessaoNome && ids.includes(e.id)).map((e) => e.id); },
        async criarEtiquetas(sessaoNome, itens) {
            return itens.map((i) => {
                let e = dados.etiquetas.find((x) => x.sessaoNome === sessaoNome && x.nome === i.nome);
                if (!e) { e = { id: novoId("l"), sessaoNome, nome: i.nome }; dados.etiquetas.push(e); }
                return e.id;
            });
        },
        async trocarEtiquetasDoChat(sessaoNome, chatJid, remover, adicionar) {
            const daSessao = new Set(dados.etiquetas.filter((e) => e.sessaoNome === sessaoNome).map((e) => e.id));
            dados.chatLabels = dados.chatLabels.filter((l) => !(l.chatJid === chatJid && remover.includes(l.labelId) && daSessao.has(l.labelId)));
            if (adicionar && daSessao.has(adicionar) && !dados.chatLabels.some((l) => l.labelId === adicionar && l.chatJid === chatJid)) dados.chatLabels.push({ labelId: adicionar, chatJid });
        },
        async negocioAbertoDaConversa(sessaoId, pipelineId, conversaId) {
            const n = dados.negocios.find((x) => x.sessionId === sessaoId && x.pipelineId === pipelineId && x.conversaId === conversaId && x.status === "ABERTO");
            return n ? { id: n.id } : null;
        },
        async usuarioTemAcesso(sessaoId, usuarioId) { return dados.donos.get(sessaoId) === usuarioId || dados.acessos.some((a) => a.sessionId === sessaoId && a.usuarioId === usuarioId); },
    };
    return { store, dados };
}
