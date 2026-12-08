"use client";

import { useState } from "react";
import {
    DndContext, DragOverlay, KeyboardSensor, PointerSensor, closestCorners, pointerWithin, useDraggable, useDroppable, useSensor, useSensors,
    type CollisionDetection, type DragEndEvent, type DragStartEvent,
} from "@dnd-kit/core";
import { CalendarDays, Pencil, User } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { destinoDoSoltar, formatarValor, totalDaColuna, type CartaoNegocio, type Colunas } from "@/modules/pipeline/quadro";
import type { EtapaFunil } from "./api";

const dataCurta = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "UTC" });
const numeroDoJid = (chave: string) => `+${chave.split("@")[0]}`;

function ConteudoCartao({ cartao, aoEditar }: { cartao: CartaoNegocio; aoEditar?: () => void }) {
    const nome = cartao.contato ? (cartao.contato.nome ?? numeroDoJid(cartao.contato.chave)) : null;
    return (
        <>
            <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-medium break-words">{cartao.titulo}</p>
                {aoEditar && (
                    <button type="button" onClick={aoEditar} aria-label={`Editar ${cartao.titulo}`} className="text-muted-foreground hover:text-foreground shrink-0 rounded p-1">
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                )}
            </div>
            {nome && <p className="text-muted-foreground mt-1 flex items-center gap-1 text-xs"><User className="h-3 w-3" aria-hidden="true" />{nome}</p>}
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                {cartao.valorCentavos > 0 && <span className="font-semibold">{formatarValor(cartao.valorCentavos)}</span>}
                {cartao.previsaoFechamento && <span className="text-muted-foreground flex items-center gap-1"><CalendarDays className="h-3 w-3" aria-hidden="true" />{dataCurta(cartao.previsaoFechamento)}</span>}
                {cartao.status === "GANHO" && <Badge variant="secondary">Ganho</Badge>}
                {cartao.status === "PERDIDO" && <Badge variant="destructive">Perdido</Badge>}
            </div>
            {cartao.status === "PERDIDO" && cartao.motivoPerda && <p className="text-muted-foreground mt-1 text-xs">Motivo: {cartao.motivoPerda}</p>}
        </>
    );
}

/** O cartão é arrastável e também alvo: soltar sobre ele coloca o outro cartão antes dele. */
function Cartao({ cartao, aoEditar }: { cartao: CartaoNegocio; aoEditar: () => void }) {
    const arrastar = useDraggable({ id: cartao.id });
    const alvo = useDroppable({ id: cartao.id });
    return (
        <div
            ref={(el) => { arrastar.setNodeRef(el); alvo.setNodeRef(el); }}
            {...arrastar.listeners}
            {...arrastar.attributes}
            className={cn(
                "bg-card cursor-grab rounded-md border p-3 shadow-sm touch-none select-none",
                arrastar.isDragging && "opacity-40",
                alvo.isOver && !arrastar.isDragging && "ring-primary ring-2",
            )}
        >
            <ConteudoCartao cartao={cartao} aoEditar={aoEditar} />
        </div>
    );
}

function Coluna({ etapa, cartoes, aoEditar }: { etapa: EtapaFunil; cartoes: CartaoNegocio[]; aoEditar: (c: CartaoNegocio) => void }) {
    const { setNodeRef, isOver } = useDroppable({ id: etapa.id });
    const total = totalDaColuna(cartoes);
    return (
        <section aria-label={etapa.nome} className="flex w-72 shrink-0 flex-col">
            <header className="mb-2 flex items-center justify-between gap-2 px-1">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: etapa.cor }} aria-hidden="true" />
                    {etapa.nome}
                    <span className="text-muted-foreground font-normal">{cartoes.length}</span>
                </h3>
                {total > 0 && <span className="text-muted-foreground text-xs">{formatarValor(total)}</span>}
            </header>
            <div ref={setNodeRef} className={cn("bg-muted/40 flex min-h-32 flex-1 flex-col gap-2 rounded-lg p-2", isOver && "bg-muted")}>
                {cartoes.map((c) => <Cartao key={c.id} cartao={c} aoEditar={() => aoEditar(c)} />)}
                {cartoes.length === 0 && <p className="text-muted-foreground px-1 py-4 text-center text-xs">Arraste um negócio para cá</p>}
            </div>
        </section>
    );
}

/** Ponteiro dentro de um alvo decide; se não houver, o mais próximo (ajuda no teclado e em colunas vazias). */
const deteccao: CollisionDetection = (args) => {
    const dentro = pointerWithin(args);
    return dentro.length > 0 ? dentro : closestCorners(args);
};

interface Props {
    etapas: EtapaFunil[];
    colunas: Colunas;
    aoEditar: (c: CartaoNegocio) => void;
    /** `alvoId` é a coluna ou o cartão sobre o qual se soltou. */
    aoSoltar: (negocioId: string, alvoId: string) => void;
}

export function QuadroKanban({ etapas, colunas, aoEditar, aoSoltar }: Props) {
    const [ativo, setAtivo] = useState<CartaoNegocio | null>(null);
    const sensores = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
        useSensor(KeyboardSensor),
    );
    const iniciar = (e: DragStartEvent) => {
        const id = String(e.active.id);
        setAtivo(Object.values(colunas).flat().find((c) => c.id === id) ?? null);
    };
    const terminar = (e: DragEndEvent) => {
        setAtivo(null);
        const alvo = e.over ? String(e.over.id) : null;
        if (alvo && alvo !== String(e.active.id) && destinoDoSoltar(colunas, alvo)) aoSoltar(String(e.active.id), alvo);
    };
    return (
        <DndContext sensors={sensores} collisionDetection={deteccao} onDragStart={iniciar} onDragEnd={terminar} onDragCancel={() => setAtivo(null)}>
            <div className="flex gap-4 overflow-x-auto pb-4">
                {etapas.map((e) => <Coluna key={e.id} etapa={e} cartoes={colunas[e.id] ?? []} aoEditar={aoEditar} />)}
            </div>
            <DragOverlay>{ativo && <div className="bg-card w-72 rounded-md border p-3 shadow-lg"><ConteudoCartao cartao={ativo} /></div>}</DragOverlay>
        </DndContext>
    );
}
