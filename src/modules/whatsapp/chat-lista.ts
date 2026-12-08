import { jidCanonico } from "@/lib/jid-utils";

/** Última mensagem de um JID, como vem do banco. */
export interface LinhaConversa {
    remoteJid: string;
    content: string | null;
    timestamp: Date;
    type: string;
    /** Quem enviou a última mensagem (nós = true). Ausente em linhas antigas/testes. */
    fromMe?: boolean;
}

export interface ConversaJuntada {
    /** JID canônico (telefone quando se conhece). */
    jid: string;
    /** Todos os JIDs da mesma pessoa que têm mensagens (telefone e LID). */
    jids: string[];
    ultima: LinhaConversa;
}

/**
 * Junta as linhas de JIDs equivalentes numa só conversa: a mais recente vence como "última mensagem".
 * `classes` vem de agruparJidsEquivalentes. O resultado sai da mais recente para a mais antiga.
 */
export function juntarConversas(linhas: LinhaConversa[], classes: Map<string, Set<string>>): ConversaJuntada[] {
    const porChave = new Map<string, ConversaJuntada>();
    for (const l of linhas) {
        const classe = classes.get(l.remoteJid);
        const jid = classe ? jidCanonico(classe) : l.remoteJid;
        const atual = porChave.get(jid);
        if (!atual) {
            porChave.set(jid, { jid, jids: [l.remoteJid], ultima: l });
            continue;
        }
        if (!atual.jids.includes(l.remoteJid)) atual.jids.push(l.remoteJid);
        if (l.timestamp > atual.ultima.timestamp) atual.ultima = l;
    }
    return [...porChave.values()].sort((a, b) => b.ultima.timestamp.getTime() - a.ultima.timestamp.getTime());
}

/** Quantas mensagens recebidas de um JID chegaram num mesmo instante (já agrupadas pelo banco). */
export interface RecebidaPorHora { remoteJid: string; timestamp: Date; quantidade: number }

/**
 * Não lidas por conversa. Uma mensagem recebida conta como não lida quando é mais nova que TUDO isto:
 *  - o marco inicial;
 *  - a última leitura registrada no painel (de qualquer JID da conversa);
 *  - a última mensagem que NÓS enviamos na conversa (por celular, painel, IA ou automação): se alguém já respondeu,
 *    o cliente foi atendido e a conversa não fica com o contador antigo.
 * Telefone e LID da mesma pessoa são uma conversa só, então leitura e envio de qualquer um deles valem para todos.
 */
export function contarNaoLidas(
    conversas: { jid: string; jids: string[] }[],
    recebidas: RecebidaPorHora[],
    leituras: Map<string, Date>,
    ultimasEnviadas: Map<string, Date>,
    marco: Date,
): Map<string, number> {
    const porJid = new Map<string, RecebidaPorHora[]>();
    for (const r of recebidas) {
        const lista = porJid.get(r.remoteJid);
        if (lista) lista.push(r); else porJid.set(r.remoteJid, [r]);
    }
    const resultado = new Map<string, number>();
    for (const c of conversas) {
        let desde = marco.getTime();
        for (const j of c.jids) {
            desde = Math.max(desde, leituras.get(j)?.getTime() ?? 0, ultimasEnviadas.get(j)?.getTime() ?? 0);
        }
        let total = 0;
        for (const j of c.jids) for (const r of porJid.get(j) ?? []) if (r.timestamp.getTime() > desde) total += r.quantidade;
        resultado.set(c.jid, total);
    }
    return resultado;
}

/** Linha "última mensagem" como o banco devolve no primeiro passo: qual id venceu em cada (JID, instante). */
export interface UltimaId { remoteJid: string; timestamp: Date; id: string }

/**
 * Monta a última mensagem de cada JID a partir do id escolhido. O texto e o tipo vêm da MESMA linha (antes vinham de
 * `MAX(content)` e `MAX(type)` separados, e duas mensagens no mesmo segundo podiam misturar texto de uma com tipo de outra).
 * Linha cujo id não foi encontrado (apagada entre as duas consultas) fica com texto vazio e tipo TEXT.
 */
export function combinarUltimas(ids: UltimaId[], mensagens: { id: string; content: string | null; type: string; fromMe?: boolean }[]): LinhaConversa[] {
    const porId = new Map(mensagens.map((m) => [m.id, m]));
    return ids.map((u) => {
        const m = porId.get(u.id);
        return { remoteJid: u.remoteJid, timestamp: u.timestamp, content: m?.content ?? null, type: m?.type ?? "TEXT", ...(m?.fromMe === undefined ? {} : { fromMe: m.fromMe }) };
    });
}
