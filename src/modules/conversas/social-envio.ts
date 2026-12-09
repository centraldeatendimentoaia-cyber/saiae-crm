import type { PrismaClient } from "@prisma/client";
import { enviarTextoSocial, ErroEnvioSocial, type EnvioSocial } from "@/modules/automacoes/canais/meta-social";
import type { Canal } from "@/modules/automacoes/gatilhos/catalogo";
import { cortarTexto } from "./armazenamento";
import { podeVerConta, type UsuarioRef } from "./social-acesso";
import type { MensagemSocialDto } from "./social-lista";

/**
 * Resposta manual a uma conversa de Instagram/Messenger (fase D). Ordem das barreiras, todas ANTES de falar com a Meta:
 * acesso à conta, opt-out ("SAIR"/"PARAR" da pessoa), janela de 24 h. O envio em si (limite de texto, classificação de
 * erro) é o `enviarTextoSocial` das automações. A mensagem só é gravada se a Meta aceitou; em dúvida (rede, 5xx) NADA é
 * gravado nem reenviado, e a resposta pede para conferir na conversa.
 */

export type SocialEnvioDb = Pick<PrismaClient, "conversa" | "conversaMensagem" | "socialAccount" | "socialAccountAccess" | "optOut">;

export interface EnvioDeps {
    db: SocialEnvioDb;
    enviar: (i: EnvioSocial) => Promise<{ messageId: string | null; privada: boolean }>;
    descriptografar: (cifrado: string) => string;
    agoraMs: () => number;
}

export type MotivoRecusa = "nao_encontrada" | "optout" | "fora_da_janela" | "texto_invalido" | "reconectar" | "tente_depois" | "resultado_desconhecido" | "recusado";
export type ResultadoEnvio = { ok: true; mensagem: MensagemSocialDto } | { ok: false; status: number; motivo: MotivoRecusa; mensagem: string };

const recusa = (status: number, motivo: MotivoRecusa, mensagem: string): ResultadoEnvio => ({ ok: false, status, motivo, mensagem });

export async function responderSocial(deps: EnvioDeps, usuario: UsuarioRef, conversaId: string, texto: string): Promise<ResultadoEnvio> {
    const { db } = deps;
    const conversa = await db.conversa.findUnique({ where: { id: conversaId }, select: { id: true, canal: true, contaSocialId: true, chaveExterna: true, janelaAte: true } });
    if (!conversa?.contaSocialId || !(await podeVerConta(db, usuario, conversa.contaSocialId))) return recusa(404, "nao_encontrada", "Conversa não encontrada");
    if (conversa.canal !== "instagram" && conversa.canal !== "messenger") return recusa(404, "nao_encontrada", "Conversa não encontrada");

    const conta = await db.socialAccount.findUnique({ where: { id: conversa.contaSocialId }, select: { pageId: true, accessToken: true } });
    if (!conta) return recusa(404, "nao_encontrada", "Conversa não encontrada");

    const opt = await db.optOut.findUnique({ where: { sessionId_phoneKey: { sessionId: `social:${conversa.contaSocialId}`, phoneKey: conversa.chaveExterna } }, select: { id: true } });
    if (opt) return recusa(409, "optout", "Essa pessoa pediu para não receber mais mensagens (SAIR).");

    const agora = deps.agoraMs();
    if (!conversa.janelaAte || conversa.janelaAte.getTime() < agora) return recusa(409, "fora_da_janela", "A janela de 24 h para responder esta conversa fechou. Só dá para responder depois que a pessoa escrever de novo.");

    let token: string | undefined;
    try { token = conta.accessToken ? deps.descriptografar(conta.accessToken) : undefined; } catch { token = undefined; }

    let messageId: string | null;
    try {
        ({ messageId } = await deps.enviar({ canal: conversa.canal as Canal, pageId: conta.pageId, token, texto, destinatarioId: conversa.chaveExterna, janelaAteMs: conversa.janelaAte.getTime(), agoraMs: agora }));
    } catch (e) {
        if (!(e instanceof ErroEnvioSocial)) return recusa(502, "resultado_desconhecido", "Falha ao enviar. A mensagem pode ter saído; confira na conta antes de tentar de novo.");
        if (e.reconectar) return recusa(409, "reconectar", "A conta precisa ser reconectada em Redes Sociais > Contas.");
        if (e.motivo === "texto_invalido") return recusa(400, "texto_invalido", e.message);
        if (e.motivo === "fora_da_janela") return recusa(409, "fora_da_janela", e.message);
        if (e.classe === "transient" && e.motivo !== "indisponivel") return recusa(429, "tente_depois", "Limite de envio da Meta atingido. Tente de novo em alguns minutos.");
        if (e.motivo === "resultado_desconhecido" || e.classe === "unknown") return recusa(502, "resultado_desconhecido", e.message);
        return recusa(502, "recusado", e.message);
    }

    // A Meta aceitou. Gravar é best effort: se falhar, a pessoa recebeu a resposta e o retorno continua sendo sucesso.
    const quando = new Date(agora);
    const id = messageId ?? `local:${conversa.id}:${agora}`;
    let gravada: { id: string } = { id };
    try {
        gravada = await db.conversaMensagem.create({ data: { conversaId: conversa.id, idExterno: id, direcao: "out", tipo: "texto", texto, ocorridoEm: quando }, select: { id: true } });
        await db.conversa.updateMany({ where: { id: conversa.id, ultimaMensagemEm: { lte: quando } }, data: { ultimaMensagemEm: quando, ultimaTexto: cortarTexto(texto), ultimaTipo: "TEXT", ultimaDirecao: "out", naoLidas: 0 } });
    } catch { /* o envio já aconteceu */ }
    return { ok: true, mensagem: { id: gravada.id, direcao: "out", tipo: "texto", texto, ocorridoEm: quando.toISOString() } };
}

export { enviarTextoSocial };
