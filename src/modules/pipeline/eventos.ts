import { etapaAlvo, ehAvanco, etapaInicial, regraDoResultado, type EventoRegra } from "./regras";
import { criarNegocio, moverPorRegra, type Contexto, type PipelineStore } from "./servico";
import type { FunilDto, NegocioDto, Visao } from "./tipos";

/**
 * Regras por evento (P3). Cada uma é ligada por número em `PipelineRegras` (tudo desligado por padrão) e só faz duas
 * coisas: criar o negócio de um contato novo ou AVANÇAR um negócio aberto (o histórico grava `regra:<nome>`).
 * Nunca voltam etapa, nunca perdem negócio sozinhas e nunca enviam mensagem. Só olham o funil padrão do número.
 */

export const SISTEMA: Visao = { todos: true, usuarioId: "sistema" };

export interface MensagemRecebida {
    /** Session.id (cuid). */
    sessaoId: string;
    /** JID da conversa como está em `Conversa.chaveExterna`. */
    chave: string;
    fromMe: boolean;
    aoVivo: boolean;
    timestamp: Date;
    /** Nome para o título do negócio novo (nome salvo ou pushName). */
    nome: string | null;
}

export async function contexto(store: PipelineStore, sessaoId: string, agora?: () => Date): Promise<Contexto | null> {
    const sessaoNome = await store.nomeDaSessao(sessaoId);
    return sessaoNome ? { store, sessaoId, sessaoNome, visao: SISTEMA, agora } : null;
}

export const funilPadrao = async (store: PipelineStore, sessaoId: string): Promise<FunilDto | null> => {
    const funis = await store.listarFunis(sessaoId);
    return funis.find((f) => f.padrao) ?? funis[0] ?? null;
};

/** Mensagens da mesma conversa em sequência: sem isso, duas mensagens seguidas de um contato novo criariam dois negócios. */
const filas = new Map<string, Promise<unknown>>();
export function emFila<T>(chave: string, tarefa: () => Promise<T>): Promise<T> {
    const anterior = filas.get(chave) ?? Promise.resolve();
    const atual = anterior.then(tarefa, tarefa);
    const guarda = atual.catch(() => undefined);
    filas.set(chave, guarda);
    void guarda.then(() => { if (filas.get(chave) === guarda) filas.delete(chave); });
    return atual;
}

const tituloPadrao = (nome: string | null, chave: string) => nome?.trim() || `+${chave.split("@")[0]}`;

/** Mensagem recebida ao vivo: contato novo cria o negócio; cliente que responde depois de nós sai da entrada. */
export function aplicarMensagem(store: PipelineStore, ev: MensagemRecebida, agora?: () => Date): Promise<void> {
    if (ev.fromMe || !ev.aoVivo || ev.chave.endsWith("@g.us")) return Promise.resolve();
    return emFila(`${ev.sessaoId}:${ev.chave}`, async () => {
        const regras = await store.regras(ev.sessaoId);
        if (!regras.contatoNovo && !regras.clienteRespondeu) return;
        const funil = await funilPadrao(store, ev.sessaoId);
        if (!funil) return;
        const conversaId = await store.conversaPorChave(ev.sessaoId, ev.chave);
        if (!conversaId) return;
        const c = await contexto(store, ev.sessaoId, agora);
        if (!c) return;

        const doFunil = (await store.negociosDaConversa(ev.sessaoId, conversaId)).filter((n) => n.pipelineId === funil.id);
        const aberto = doFunil.find((n) => n.status === "ABERTO");
        if (!aberto) {
            // Só contato que nunca teve negócio: quem já fechou um e volta a escrever fica para decisão de pessoa.
            if (regras.contatoNovo && doFunil.length === 0) await criarNegocio(c, { titulo: tituloPadrao(ev.nome, ev.chave), pipelineId: funil.id, conversaId }, "regra:contato_novo");
            return;
        }
        if (!regras.clienteRespondeu) return;
        const alvo = etapaAlvo(funil.etapas, "cliente_respondeu");
        // Só sai da etapa de entrada, e só se já tínhamos mandado mensagem antes desta resposta.
        if (!alvo || aberto.etapaId !== etapaInicial(funil.etapas)?.id || !ehAvanco(funil.etapas, aberto, alvo)) return;
        if (!(await store.enviouAntes(ev.sessaoId, ev.chave, ev.timestamp))) return;
        await moverPorRegra(c, funil, aberto, alvo, "cliente_respondeu");
    });
}

export interface ResultadoRecebido { contactKey: string; tipo: string }

const LIMITE_RESULTADOS = 2000;

/** Eventos de resultado (agenda/caixa importados): agendamento leva a "agendado", comparecimento e venda fecham como ganho. */
export async function aplicarResultados(store: PipelineStore, sessaoId: string, eventos: readonly ResultadoRecebido[], agora?: () => Date): Promise<number> {
    const regras = await store.regras(sessaoId);
    if (!regras.agendamento && !regras.venda) return 0;
    const funil = await funilPadrao(store, sessaoId);
    const c = funil ? await contexto(store, sessaoId, agora) : null;
    if (!funil || !c) return 0;

    // Por contato vale a regra mais forte do lote: venda/comparecimento antes de agendamento.
    const porContato = new Map<string, EventoRegra>();
    for (const e of eventos.slice(0, LIMITE_RESULTADOS)) {
        const regra = regraDoResultado(e.tipo);
        if (!regra || !regras[regra]) continue;
        if (regra === "venda" || !porContato.has(e.contactKey)) porContato.set(e.contactKey, regra);
    }
    let movidos = 0;
    for (const [chave, evento] of porContato) {
        const conversaId = await store.conversaPorChave(sessaoId, chave);
        const aberto = conversaId ? (await store.negociosDaConversa(sessaoId, conversaId)).find((n: NegocioDto) => n.pipelineId === funil.id && n.status === "ABERTO") : undefined;
        const alvo = etapaAlvo(funil.etapas, evento);
        if (!aberto || !alvo || !ehAvanco(funil.etapas, aberto, alvo)) continue;
        if (await moverPorRegra(c, funil, aberto, alvo, evento)) movidos++;
    }
    return movidos;
}
