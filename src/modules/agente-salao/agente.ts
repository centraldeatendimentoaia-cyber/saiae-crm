import type { WASocket, WAMessage } from "@whiskeysockets/baileys";
import { downloadMediaMessage, normalizeMessageContent } from "@whiskeysockets/baileys";
import { sendMail } from "@/lib/mailer";
import { MAX_SEGUNDOS_AUDIO, transcreverComGemini } from "./transcricao";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { canonicalPhone, formatPhoneBr } from "@/lib/phone";
import { isOptedOut, isOptInText, isOptOutText } from "@/lib/optout";
import { LlmAnthropic, descreverErro, type Llm } from "@/modules/ia-atendimento/llm";
import { MAX_TEXTO } from "@/modules/atendimento-comum/constantes";
import { CONHECIMENTO_LAVINIA_PADRAO } from "./conhecimento-lavinia";
import { foiEnviadaPeloCrm, foiRespondidaPorRegra, jaRecebida } from "./enviados";
import { registrarTokensIa } from "./consumo-sessao";
import { sessaoEhDeBarraca } from "./barraca";
import { registrarOrigem } from "./origem";
import { origemDaMensagem } from "@/modules/metricas/anuncio";
import { dadosPausar, dadosRetomar } from "@/modules/atendimento-comum/pausa";
import { quemPodeEnviar } from "@/modules/atendimento-comum/precedencia";
import { ehComandoDevolver, iaPausada, pessoaAssumiu, primeiroNome, salaoAberto } from "./estado";
import { ETIQUETAS_INTERESSE_PADRAO, MSG_AUDIO, MSG_SO_TEXTO, MSG_TRANSFERENCIA, responderSalao, type MotivoRecepcao, type PedidoRecepcao } from "./motor";
import { responderComTreino, sessaoUsaMotorLegado, usarAtendenteNovo } from "@/modules/atendente/integracao";
import { registrarCorrecaoHumana } from "@/modules/atendente/sugestoes";

/**
 * Liga o agente do salão ao socket do WhatsApp (QR/Baileys) de UMA sessão.
 * - Só responde a quem escreveu (evento de mensagem recebida); nunca puxa conversa.
 * - Espera alguns segundos para juntar mensagens seguidas e responde uma vez.
 * - Quando uma pessoa escreve pelo celular/WhatsApp Web (mensagem "fromMe" que não saiu do CRM), cala por `pausaHoras`.
 * - "#lavinia" digitado na conversa devolve a IA na hora.
 */

const TAG = "AgenteSalao";
const DEBOUNCE_MS = 7000;
export const IDADE_MAX_MS = 15 * 60_000; // mensagem recebida há mais que isso (servidor ficou fora) não é respondida
const MAX_RESPOSTAS_HORA = 10; // por contato: trava contra conversa entre dois robôs
const CACHE_CONFIG_MS = 20_000;

export interface ConfigAgente {
    sessionId: string;
    ativo: boolean;
    nome: string;
    nomeNegocio: string | null;
    etiquetasInteresse: string[];
    etiquetaAguardando: string | null;
    etiquetaFollowUp: string | null;
    etiquetaAnuncio: string | null;
    conhecimento: string;
    promocoes: string | null;
    linkAgendamento: string | null;
    grupoRecepcaoJid: string | null;
    emailAviso: string | null;
    followUpTexto: string | null;
    numerosIgnorados: string[];
    followUpHoras: number;
    pausaHoras: number;
    diasAbertos: string;
    horaAbre: number;
    horaFecha: number;
}

const cache = new Map<string, { em: number; cfg: ConfigAgente | null }>();

export function limparCacheConfigAgente(sessionId?: string): void {
    if (sessionId) cache.delete(sessionId);
    else cache.clear();
}

export async function carregarConfigAgente(sessionId: string): Promise<ConfigAgente | null> {
    const hit = cache.get(sessionId);
    if (hit && Date.now() - hit.em < CACHE_CONFIG_MS) return hit.cfg;
    const r = await prisma.agenteConfig.findUnique({ where: { sessionId } });
    const cfg: ConfigAgente | null = r
        ? {
              sessionId,
              ativo: r.ativo,
              nome: r.nome,
              nomeNegocio: r.nomeNegocio?.trim() || null,
              etiquetasInteresse: Array.isArray(r.etiquetasInteresse) ? (r.etiquetasInteresse as unknown[]).map(String).filter(Boolean) : [...ETIQUETAS_INTERESSE_PADRAO],
              etiquetaAguardando: r.etiquetaAguardando?.trim() || null,
              etiquetaFollowUp: r.etiquetaFollowUp?.trim() || null,
              etiquetaAnuncio: r.etiquetaAnuncio?.trim() || null,
              conhecimento: r.conhecimento?.trim() || CONHECIMENTO_LAVINIA_PADRAO,
              promocoes: r.promocoes,
              linkAgendamento: r.linkAgendamento,
              grupoRecepcaoJid: r.grupoRecepcaoJid,
              emailAviso: r.emailAviso?.trim() || null,
              followUpTexto: r.followUpTexto?.trim() || null,
              numerosIgnorados: Array.isArray(r.numerosIgnorados) ? (r.numerosIgnorados as unknown[]).map(String) : [],
              followUpHoras: r.followUpHoras,
              pausaHoras: r.pausaHoras,
              diasAbertos: r.diasAbertos,
              horaAbre: r.horaAbre,
              horaFecha: r.horaFecha,
          }
        : null;
    cache.set(sessionId, { em: Date.now(), cfg });
    return cfg;
}

// ------------------------------------------------------------------ mensagem recebida

interface ConteudoMensagem {
    texto: string;
    audio: boolean;
    naoTexto: boolean;
    ignorar: boolean;
}

export function lerConteudo(msg: WAMessage): ConteudoMensagem {
    const c = normalizeMessageContent(msg.message);
    if (!c) return { texto: "", audio: false, naoTexto: false, ignorar: true };
    if (c.protocolMessage || c.reactionMessage || c.pollUpdateMessage || c.senderKeyDistributionMessage || c.editedMessage) return { texto: "", audio: false, naoTexto: false, ignorar: true };
    // respostas de botão/lista (anúncio com perguntas rápidas) trazem o texto escolhido em outro campo
    const texto: string =
        c.conversation || c.extendedTextMessage?.text || c.imageMessage?.caption || c.videoMessage?.caption || c.documentMessage?.caption ||
        c.buttonsResponseMessage?.selectedDisplayText || c.templateButtonReplyMessage?.selectedDisplayText || c.listResponseMessage?.title || "";
    if (c.audioMessage) return { texto: "", audio: true, naoTexto: false, ignorar: false };
    if (texto) return { texto: texto.slice(0, MAX_TEXTO), audio: false, naoTexto: false, ignorar: false };
    return { texto: "", audio: false, naoTexto: true, ignorar: false };
}

/** Mensagem que veio de um anúncio de "clique para WhatsApp" do Meta. */
export const veioDeAnuncioMeta = (msg: WAMessage): boolean => origemDaMensagem(msg) === "anuncio";

export const telefoneDe = (jid: string, alt?: string | null): string | null => {
    const j = jid.endsWith("@s.whatsapp.net") ? jid : alt && alt.endsWith("@s.whatsapp.net") ? alt : null;
    return j ? j.split("@")[0].split(":")[0].replace(/\D/g, "") || null : null;
};

// ------------------------------------------------------------------ estado no banco

async function garantirConversa(sessionId: string, jid: string, extra: { telefone?: string | null; nomePerfil?: string | null } = {}) {
    return prisma.agenteConversa.upsert({
        where: { sessionId_jid: { sessionId, jid } },
        create: { sessionId, jid, telefone: extra.telefone ?? null, nomePerfil: extra.nomePerfil ?? null },
        update: { ...(extra.telefone ? { telefone: extra.telefone } : {}), ...(extra.nomePerfil ? { nomePerfil: extra.nomePerfil } : {}) },
    });
}

// ------------------------------------------------------------------ etiquetas e aviso à recepção

async function aplicarEtiqueta(sock: WASocket, sessionId: string, chatJid: string, nome: string): Promise<boolean> {
    try {
        const label = await prisma.label.findFirst({ where: { sessionId, name: nome } });
        if (!label) {
            logger.warn(TAG, `etiqueta "${nome}" não existe nesta sessão (sincronize as etiquetas)`);
            return false;
        }
        const waId = label.id.startsWith(`${sessionId}:`) ? label.id.slice(sessionId.length + 1) : label.id;
        await sock.addChatLabel(chatJid, waId);
        await prisma.chatLabel.upsert({ where: { labelId_chatJid: { labelId: label.id, chatJid } }, update: {}, create: { labelId: label.id, chatJid } });
        return true;
    } catch (e) {
        logger.warn(TAG, `não consegui etiquetar: ${(e as { name?: string })?.name ?? "erro"}`);
        return false;
    }
}

const TEXTO_MOTIVO: Record<MotivoRecepcao, string> = {
    audio: "áudio",
    agendamento: "agendamento",
    maquiagem_penteado: "maquiagem/penteado",
    clube_tati: "Clube Tati",
    reclamacao: "reclamação",
    desconto: "desconto/condição especial",
    duvida: "dúvida",
    pediu_humano: "pediu humano",
    saude: "questão de saúde",
};

export function montarAvisoRecepcao(p: PedidoRecepcao & { telefone: string | null; nomePerfil: string | null }): string {
    const nome = p.nome || primeiroNome(p.nomePerfil) || "(sem nome)";
    return [
        "Cliente aguardando resposta - bot",
        `Nome: ${nome}`,
        `Telefone: ${p.telefone ? formatPhoneBr(p.telefone) : "número oculto (responda pela conversa no WhatsApp)"}`,
        `Motivo: ${TEXTO_MOTIVO[p.motivo]}`,
        `Serviço: ${p.servico || "-"}`,
        `Dia/horário desejado: ${p.diaHorario || "-"}`,
        `Resumo: ${p.resumo || "-"}`,
    ].join("\n");
}

// ------------------------------------------------------------------ o agente

interface Pendente {
    textos: string[];
    audio: boolean;
    naoTexto: boolean;
    msg: WAMessage;
    ids: string[]; // ids das mensagens recebidas neste lote
    timer: ReturnType<typeof setTimeout> | null;
    processando: boolean;
}

const estaLigado = new WeakSet<object>();
const llmPorSessao = new Map<string, Llm | null>(); // um por sessão, para atribuir os tokens a cada cliente

function obterLlm(sessionId: string): Llm | null {
    const existente = llmPorSessao.get(sessionId);
    if (existente !== undefined) return existente;
    let llm: Llm | null = null;
    const modelo = (process.env.IA_MODELO_SALAO ?? process.env.IA_MODELO ?? "").trim();
    if (!modelo || !process.env.ANTHROPIC_API_KEY?.trim()) {
        logger.warn(TAG, "IA_MODELO (ou IA_MODELO_SALAO) ou ANTHROPIC_API_KEY ausente: o agente do salão não vai responder");
    } else {
        llm = new LlmAnthropic({ modelo, onUso: (uso) => void registrarTokensIa(sessionId, uso) });
    }
    llmPorSessao.set(sessionId, llm);
    return llm;
}

const dormir = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const MAX_AUDIOS_DIA = Number.parseInt(process.env.AGENTE_MAX_AUDIOS_DIA ?? "", 10) || 200;
const MAX_RESPOSTAS_DIA = Number.parseInt(process.env.AGENTE_MAX_RESPOSTAS_DIA ?? "", 10) || 400;

/** Contador simples por dia (memória do servidor): trava de custo, sem tabela. */
function contadorDiario() {
    let dia = "";
    let n = 0;
    return (limite: number): boolean => {
        const hoje = new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
        if (hoje !== dia) { dia = hoje; n = 0; }
        if (n >= limite) return false;
        n++;
        return true;
    };
}

/** Baixa o áudio do WhatsApp e transcreve com o Gemini. null = não deu (o agente avisa que não ouve e chama a recepção). */
async function transcreverAudio(sock: WASocket, msg: WAMessage): Promise<string | null> {
    if (process.env.AGENTE_AUDIO?.trim().toLowerCase() === "off" || !process.env.GEMINI_API_KEY?.trim()) return null;
    const a = normalizeMessageContent(msg.message)?.audioMessage;
    if (!a || (typeof a.seconds === "number" && a.seconds > MAX_SEGUNDOS_AUDIO)) return null;
    try {
        const buf = (await downloadMediaMessage(msg, "buffer", {}, { logger: undefined as never, reuploadRequest: sock.updateMediaMessage })) as Buffer;
        return await transcreverComGemini(buf, a.mimetype);
    } catch (e) {
        logger.warn(TAG, `não consegui baixar o áudio: ${(e as { name?: string })?.name ?? "erro"}`);
        return null;
    }
}

export interface OpcoesAgente {
    /** Só para testes: transcrição falsa. */
    transcrever?: (msg: WAMessage) => Promise<string | null>;
    /** Só para testes: modelo falso. */
    llm?: Llm;
    debounceMs?: number;
    /** Só para testes: sem "digitando..." nem pausas entre mensagens. */
    rapido?: boolean;
}

export function bindAgenteSalao(sock: WASocket, sessionId: string, over: OpcoesAgente = {}): void {
    if (process.env.AGENTE_SALAO?.trim().toLowerCase() === "off") return;
    if (estaLigado.has(sock)) return;
    estaLigado.add(sock);

    const podeTranscrever = contadorDiario();
    const podeResponder = contadorDiario();
    const pendentes = new Map<string, Pendente>();
    const respostasHora = new Map<string, number[]>();
    let dbSessionId: string | null = null;

    const idDaSessao = async () => {
        if (!dbSessionId) dbSessionId = (await prisma.session.findUnique({ where: { sessionId }, select: { id: true } }))?.id ?? null;
        return dbSessionId;
    };

    const passouLimiteHora = (jid: string): boolean => {
        const agora = Date.now();
        const lista = (respostasHora.get(jid) ?? []).filter((t) => agora - t < 3_600_000);
        respostasHora.set(jid, lista);
        return lista.length >= MAX_RESPOSTAS_HORA;
    };

    /** false = uma pessoa entrou na conversa depois de `desde` (inclusive durante o "digitando..."): nada foi enviado. */
    const enviar = async (jid: string, texto: string, convId: string, desde: Date): Promise<boolean> => {
        if (!over.rapido) {
            try {
                await sock.sendPresenceUpdate("composing", jid);
                await dormir(Math.min(6000, 1200 + texto.length * 25));
                await sock.sendPresenceUpdate("paused", jid);
            } catch { /* presença é só efeito visual */ }
        }
        const atual = await prisma.agenteConversa.findUnique({ where: { id: convId } });
        if (atual?.ultimaHumanoAt && atual.ultimaHumanoAt >= desde) return false;
        registrarOrigem(sessionId, (await sock.sendMessage(jid, { text: texto }))?.key?.id, "ia");
        return true;
    };

    const processar = async (jid: string, p: Pendente) => {
        const cfg = await carregarConfigAgente(sessionId);
        if (!cfg?.ativo) return;
        if (await sessaoEhDeBarraca(sessionId)) return; // número de restaurante do Sai aê: quem responde é o bot de pedidos
        const llm = over.llm ?? obterLlm(sessionId);
        if (!llm) return;
        // resposta automática por palavra-chave já respondeu todo o lote: a IA não responde de novo
        // shortcut: só pula quando TODAS as mensagens do lote foram respondidas pela regra; lote misto a IA responde inteiro
        if (p.ids.length > 0 && p.ids.every((id) => foiRespondidaPorRegra(id))) {
            logger.info(TAG, "sem resposta da IA: a resposta automática por palavra-chave já respondeu");
            return;
        }
        const agora = new Date();
        const msg = p.msg;
        const telefone = telefoneDe(jid, (msg.key as { remoteJidAlt?: string }).remoteJidAlt);
        const nomePerfil = msg.pushName ?? null;

        let conv = await garantirConversa(sessionId, jid, { telefone, nomePerfil });
        const decisao = quemPodeEnviar(conv, agora);
        if (!decisao.pode) {
            logger.info(TAG, `sem resposta da IA: conversa pausada (${conv.motivoPausa ?? "sem motivo"}) até ${conv.pausadaAte?.toISOString()}`);
            return; // uma pessoa assumiu ou a recepção foi chamada
        }
        if (decisao.retomar) conv = await prisma.agenteConversa.update({ where: { id: conv.id }, data: dadosRetomar({ motivoPausa: null }) });
        if (!podeResponder(MAX_RESPOSTAS_DIA)) {
            logger.warn(TAG, "teto diário de respostas do agente atingido: não responde mais hoje");
            return;
        }
        if (passouLimiteHora(jid)) {
            logger.warn(TAG, "limite de respostas por hora neste contato: ignorando");
            return;
        }

        const chamarRecepcao = async (pedido: PedidoRecepcao): Promise<boolean> => {
            const aviso = montarAvisoRecepcao({ ...pedido, telefone, nomePerfil });
            let avisou = false;
            if (cfg.grupoRecepcaoJid) {
                try {
                    await sock.sendMessage(cfg.grupoRecepcaoJid, { text: aviso });
                    avisou = true;
                } catch (e) {
                    logger.warn(TAG, `aviso ao grupo falhou: ${(e as { name?: string })?.name ?? "erro"}`);
                }
            }
            if (cfg.emailAviso) {
                const html = `<pre style="font-family:inherit;white-space:pre-wrap">${aviso.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre>`;
                if (await sendMail({ to: cfg.emailAviso, subject: "Cliente aguardando resposta - bot", text: aviso, html }).catch(() => false)) avisou = true;
            }
            if (!avisou) {
                logger.warn(TAG, "nenhum canal de aviso funcionou (grupo/e-mail): não foi possível avisar a recepção");
                // não pausa (ninguém foi avisado), mas a etiqueta deixa a conversa visível para a equipe
                if (cfg.etiquetaAguardando) await aplicarEtiqueta(sock, sessionId, jid, cfg.etiquetaAguardando);
                return false;
            }
            await prisma.agenteConversa.update({
                where: { id: conv.id },
                data: { ...dadosPausar(new Date(Date.now() + cfg.pausaHoras * 3_600_000), { motivoPausa: pedido.motivo }), ...(pedido.servico ? { servico: pedido.servico } : {}) },
            });
            if (cfg.etiquetaAguardando) await aplicarEtiqueta(sock, sessionId, jid, cfg.etiquetaAguardando);
            return true;
        };

        const treino = await usarAtendenteNovo(sessionId);
        if (!treino && !sessaoUsaMotorLegado(sessionId)) {
            // Nunca responder um negócio com a persona e a base de outro: a IA para e a conversa fica com a equipe.
            logger.error(TAG, `IA parada na sessão ${sessionId}: sem treino publicado válido`);
            await chamarRecepcao({ motivo: "duvida", resumo: "Atendente sem treino publicado válido: a IA não respondeu esta conversa." });
            return;
        }

        let mensagens: string[];
        let chamou = false;
        if (p.audio) {
            chamou = await chamarRecepcao({ motivo: "audio", resumo: "A cliente mandou um áudio" });
            mensagens = [MSG_AUDIO];
        } else if (p.textos.length === 0) {
            mensagens = [MSG_SO_TEXTO];
        } else {
            const dbId = await idDaSessao();
            const hist = dbId
                ? await prisma.message.findMany({ where: { sessionId: dbId, remoteJid: jid, content: { not: null } }, orderBy: { timestamp: "desc" }, take: 14, select: { fromMe: true, content: true } })
                : [];
            const ordem = hist.reverse();
            // mensagens recebidas depois da última resposta fazem parte do lote atual (já vêm de `p.textos`)
            while (ordem.length && !ordem[ordem.length - 1].fromMe) ordem.pop();
            const historico = ordem.map((m) => ({ direcao: (m.fromMe ? "out" : "in") as "in" | "out", texto: m.content ?? "" }));

            // treino publicado: motor neutro; sem treino (só sessão legada chega aqui): o motor legado abaixo, igual a antes
            const r = treino
                ? await responderComTreino({ llm, treino, sessionId, jid, historico, textos: p.textos, nomePerfil, agora, atendimentoHumanoAberto: salaoAberto(cfg, agora), etiquetas: cfg.etiquetasInteresse, chamarRecepcao, etiquetar: (e: string) => aplicarEtiqueta(sock, sessionId, jid, e) })
                : await responderSalao(
                { llm, historico, logger },
                {
                    conhecimento: cfg.conhecimento,
                    nome: cfg.nome,
                    negocio: cfg.nomeNegocio,
                    promocoes: cfg.promocoes,
                    nomePerfil,
                    salaoAberto: salaoAberto(cfg, agora),
                    agora,
                    textoCliente: p.textos.join("\n").slice(0, MAX_TEXTO * 2),
                    acoes: {
                        linkAgendamento: cfg.linkAgendamento,
                        chamarRecepcao,
                        etiquetasPermitidas: cfg.etiquetasInteresse,
                        etiquetar: (e: string) => aplicarEtiqueta(sock, sessionId, jid, e),
                    },
                }
            );
            mensagens = r.mensagens;
            chamou = r.chamouRecepcao;
            if (r.falhou) {
                // A cliente nunca recebe "não consegui responder": a recepção é avisada (e a IA pausa) e só a frase de
                // transferência vai. Se nenhum aviso funcionou, fica calada e a conversa segue sem resposta automática.
                logger.warn(TAG, "o modelo falhou: chamando a recepção em vez de responder com erro");
                chamou = await chamarRecepcao({ motivo: "duvida", nome: nomePerfil ?? undefined, resumo: "A IA teve um problema técnico e não conseguiu responder esta conversa." });
                mensagens = chamou ? [MSG_TRANSFERENCIA] : [];
            }
        }
        if (mensagens.length === 0) {
            logger.warn(TAG, "sem resposta da IA: nenhuma mensagem para enviar");
            return;
        }

        // uma pessoa pode ter assumido enquanto a IA pensava: nesse caso não manda nada (exceto o aviso de transferência)
        if (!chamou) {
            const atual = await prisma.agenteConversa.findUnique({ where: { id: conv.id } });
            if (atual && iaPausada(atual, new Date())) {
                logger.info(TAG, "sem resposta da IA: uma pessoa assumiu enquanto ela pensava");
                return;
            }
        }

        const lista = respostasHora.get(jid) ?? [];
        lista.push(Date.now());
        respostasHora.set(jid, lista);

        for (const [i, texto] of mensagens.entries()) {
            if (i > 0 && !over.rapido) await dormir(1500 + Math.floor(Math.random() * 1500));
            if (!(await enviar(jid, texto, conv.id, agora))) {
                logger.info(TAG, "resposta da IA interrompida: uma pessoa assumiu");
                return; // sem gravar ultimaIaAt: o lembrete não pode contar a partir de uma resposta cortada
            }
        }
        await prisma.agenteConversa.update({
            where: { id: conv.id },
            data: { ultimaIaAt: new Date(), ultimaIaPerguntou: mensagens[mensagens.length - 1].includes("?") && !chamou },
        });
    };

    const agendar = (jid: string, p: Pendente) => {
        if (p.timer) clearTimeout(p.timer);
        p.timer = setTimeout(async () => {
            if (p.processando) return agendar(jid, p);
            p.processando = true;
            pendentes.delete(jid);
            try {
                await processar(jid, p);
            } catch (e) {
                logger.warn(TAG, `falha ao responder: ${descreverErro(e)}`);
            }
        }, over.debounceMs ?? DEBOUNCE_MS);
    };

    sock.ev.on("messages.upsert", async ({ messages, type }) => {
        for (const msg of messages) {
            try {
                const jid = msg.key.remoteJid;
                if (!jid || !msg.message) continue;
                if (!(jid.endsWith("@s.whatsapp.net") || jid.endsWith("@lid"))) continue; // grupos, status, listas e canais ficam de fora
                const c = lerConteudo(msg);
                if (c.ignorar) continue;
                const criadaEm = new Date(Number(msg.messageTimestamp ?? 0) * 1000 || Date.now());

                // ---- mensagem que saiu do número
                if (msg.key.fromMe) {
                    const cfg = await carregarConfigAgente(sessionId);
                    if (!cfg?.ativo) continue;
                    if (c.texto && ehComandoDevolver(c.texto) && !foiEnviadaPeloCrm(msg.key.id)) {
                        await prisma.agenteConversa.upsert({
                            where: { sessionId_jid: { sessionId, jid } },
                            create: { sessionId, jid },
                            update: dadosRetomar({ motivoPausa: null }),
                        });
                        continue;
                    }
                    const anterior = await prisma.agenteConversa.findUnique({ where: { sessionId_jid: { sessionId, jid } }, select: { ultimaInboundAt: true } });
                    if (pessoaAssumiu({ fromMe: true, enviadaPeloCrm: foiEnviadaPeloCrm(msg.key.id), criadaEm, agora: new Date(), tipoEvento: type, ultimaInboundAt: anterior?.ultimaInboundAt })) {
                        logger.info(TAG, "mensagem do número fora do CRM: uma pessoa assumiu, a IA pausa nesta conversa");
                        const ate = new Date(Date.now() + cfg.pausaHoras * 3_600_000);
                        await prisma.agenteConversa.upsert({
                            where: { sessionId_jid: { sessionId, jid } },
                            create: { sessionId, jid, ...dadosPausar(ate, { motivoPausa: "pessoa_assumiu" }), ultimaHumanoAt: new Date() },
                            update: { ...dadosPausar(ate, { motivoPausa: "pessoa_assumiu" }), ultimaHumanoAt: new Date() },
                        });
                        const p = pendentes.get(jid);
                        if (p?.timer) clearTimeout(p.timer);
                        pendentes.delete(jid);
                        // sugestão de treino (só sessão com treino publicado); disparar-e-esquecer, nunca lança nem atrasa
                        if (c.texto) void registrarCorrecaoHumana(sessionId, jid, c.texto, criadaEm).catch(() => {});
                    }
                    continue;
                }

                // ---- mensagem recebida
                if (type !== "notify") continue;
                if (Date.now() - criadaEm.getTime() > IDADE_MAX_MS) continue;
                if (msg.key.id && jaRecebida(`${sessionId}|${jid}|${msg.key.id}`)) continue;
                const cfg = await carregarConfigAgente(sessionId);
                if (!cfg?.ativo) continue;
                if (await sessaoEhDeBarraca(sessionId)) continue;

                const telefone = telefoneDe(jid, (msg.key as { remoteJidAlt?: string }).remoteJidAlt);
                if (telefone && cfg.numerosIgnorados.some((n) => canonicalPhone(n) === canonicalPhone(telefone))) continue;
                if (c.texto && (isOptOutText(c.texto) || isOptInText(c.texto))) continue; // o descadastro responde por conta própria
                if (telefone && (await isOptedOut(sessionId, `${telefone}@s.whatsapp.net`))) continue;

                const primeira = !(await prisma.agenteConversa.findUnique({ where: { sessionId_jid: { sessionId, jid } }, select: { id: true } }));
                await garantirConversa(sessionId, jid, { telefone, nomePerfil: msg.pushName ?? null });
                await prisma.agenteConversa.update({ where: { sessionId_jid: { sessionId, jid } }, data: { ultimaInboundAt: new Date(), followUpEm: null } });
                if (primeira && cfg.etiquetaAnuncio && veioDeAnuncioMeta(msg)) void aplicarEtiqueta(sock, sessionId, jid, cfg.etiquetaAnuncio); // sem esperar: a sincronização da etiqueta pode levar até 60 s e a resposta não pode ficar presa nela

                const p = pendentes.get(jid) ?? { textos: [], audio: false, naoTexto: false, msg, ids: [], timer: null, processando: false };
                if (msg.key.id) p.ids.push(msg.key.id);
                if (c.texto) p.textos.push(c.texto);
                if (c.audio) {
                    const t = podeTranscrever(MAX_AUDIOS_DIA) ? await (over.transcrever ?? ((m: WAMessage) => transcreverAudio(sock, m)))(msg) : null;
                    if (t) p.textos.push(`[áudio transcrito] ${t}`);
                    else p.audio = true; // não deu para ouvir: avisa e chama a recepção
                }
                if (c.naoTexto) p.naoTexto = true;
                p.msg = msg;
                pendentes.set(jid, p);
                agendar(jid, p);
            } catch (e) {
                logger.warn(TAG, `falha ao tratar mensagem: ${descreverErro(e)}`);
            }
        }
    });

    logger.info(TAG, `agente do salão ligado ao socket da sessão (responde só a quem escreve)`);
}

// ------------------------------------------------------------------ envio do follow-up (usado pelo agendador)

export async function aplicarEtiquetaNaSessao(sock: WASocket, sessionId: string, chatJid: string, nome: string): Promise<boolean> {
    return aplicarEtiqueta(sock, sessionId, chatJid, nome);
}
