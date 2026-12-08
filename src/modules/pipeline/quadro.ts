/**
 * Lógica pura do quadro (kanban): agrupar, mover localmente (otimista) e formatar valores.
 * Sem React nem servidor, para testar fácil. As datas chegam como texto (JSON).
 */

export interface CartaoNegocio {
    id: string;
    pipelineId: string;
    etapaId: string;
    conversaId: string | null;
    titulo: string;
    valorCentavos: number;
    status: "ABERTO" | "GANHO" | "PERDIDO";
    motivoPerda: string | null;
    responsavelId: string | null;
    previsaoFechamento: string | null;
    posicao: number;
    notas: string | null;
    contato?: { chave: string; nome: string | null } | null;
}

export type Colunas = Record<string, CartaoNegocio[]>;

/** Uma coluna por etapa (mesmo vazia), cada uma ordenada por posição e depois por id. */
export function agruparPorEtapa(etapaIds: readonly string[], negocios: readonly CartaoNegocio[]): Colunas {
    const colunas: Colunas = {};
    for (const id of etapaIds) colunas[id] = [];
    for (const n of negocios) colunas[n.etapaId]?.push(n);
    for (const id of etapaIds) colunas[id].sort((a, b) => a.posicao - b.posicao || a.id.localeCompare(b.id));
    return colunas;
}

/** Onde o cartão cai ao soltar sobre `alvoId`: uma coluna (vai para o fim) ou outro cartão (entra antes dele). */
export function destinoDoSoltar(colunas: Colunas, alvoId: string): { etapaId: string; indice: number } | null {
    if (alvoId in colunas) return { etapaId: alvoId, indice: colunas[alvoId].length };
    for (const [etapaId, lista] of Object.entries(colunas)) {
        const i = lista.findIndex((c) => c.id === alvoId);
        if (i >= 0) return { etapaId, indice: i };
    }
    return null;
}

/**
 * Move o cartão no estado local. `indice` é o lugar final na coluna de destino (como o servidor entende `posicao`).
 * Devolve as colunas novas (sem mexer nas antigas) e a posição efetiva; null se o cartão ou a coluna não existe.
 */
export function moverLocal(colunas: Colunas, negocioId: string, paraEtapaId: string, indice: number): { colunas: Colunas; posicao: number } | null {
    if (!(paraEtapaId in colunas)) return null;
    let cartao: CartaoNegocio | undefined;
    const novas: Colunas = {};
    for (const [id, lista] of Object.entries(colunas)) {
        const achou = lista.find((c) => c.id === negocioId);
        if (achou) cartao = achou;
        novas[id] = lista.filter((c) => c.id !== negocioId);
    }
    if (!cartao) return null;
    const alvo = Math.max(0, Math.min(indice, novas[paraEtapaId].length));
    novas[paraEtapaId].splice(alvo, 0, { ...cartao, etapaId: paraEtapaId });
    novas[paraEtapaId] = novas[paraEtapaId].map((c, i) => ({ ...c, posicao: i }));
    return { colunas: novas, posicao: alvo };
}

/** Ao soltar sobre um cartão da MESMA coluna, mais abaixo, o índice final é o do cartão alvo (a remoção já o puxa uma casa). */
export function indiceFinal(colunas: Colunas, negocioId: string, destino: { etapaId: string; indice: number }): number {
    const atual = colunas[destino.etapaId]?.findIndex((c) => c.id === negocioId) ?? -1;
    return atual >= 0 && atual < destino.indice ? destino.indice - 1 : destino.indice;
}

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const formatarValor = (centavos: number) => BRL.format(centavos / 100);

export const totalDaColuna = (lista: readonly CartaoNegocio[]) => lista.reduce((s, c) => s + c.valorCentavos, 0);

/** "1.234,50" / "1234,5" / "1234.50" / "R$ 10" → centavos; vazio vira 0; lixo vira null. */
export function valorParaCentavos(texto: string): number | null {
    const t = texto.replace(/R\$|\s/g, "");
    if (t === "") return 0;
    const normal = /,/.test(t) ? t.replace(/\./g, "").replace(",", ".") : /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, "") : t;
    if (!/^\d+(\.\d{1,2})?$/.test(normal)) return null;
    return Math.round(Number(normal) * 100);
}

/** Valor em centavos como texto editável ("1234,50"; vazio para zero). */
export const centavosParaTexto = (centavos: number) => (centavos === 0 ? "" : (centavos / 100).toFixed(2).replace(".", ","));
