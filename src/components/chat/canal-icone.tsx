import { Facebook, Instagram, MessageCircle } from "lucide-react";
import type { ItemInbox } from "@/lib/inbox-unificada";

const CANAIS = {
    whatsapp: { Icone: MessageCircle, nome: "WhatsApp", cor: "text-emerald-600" },
    instagram: { Icone: Instagram, nome: "Instagram", cor: "text-pink-600" },
    facebook: { Icone: Facebook, nome: "Facebook", cor: "text-blue-600" },
} as const;

/** Ícone do canal com alternativa em texto para leitores de tela. */
export function CanalIcone({ canal, className = "h-3.5 w-3.5" }: { canal: ItemInbox["canal"]; className?: string }) {
    const { Icone, nome, cor } = CANAIS[canal];
    return <Icone role="img" aria-label={nome} className={`${className} ${cor} shrink-0`} />;
}
