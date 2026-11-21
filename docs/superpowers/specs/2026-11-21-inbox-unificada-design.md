# Caixa de entrada unificada (WhatsApp + Instagram + Facebook) — design

## Intenção

João quer responder todas as conversas dos canais já conectados (WhatsApp, Instagram DM, Facebook Messenger) em um único chat do CRM, em tempo real e com confiabilidade. Hoje o chat (`src/app/dashboard/chat`) atende só o WhatsApp; Instagram e Facebook são usados apenas para publicar posts (`src/modules/social`).

## Objetivos

- Lista única de conversas com os três canais, ordenada por última mensagem, com não lidas.
- Receber e enviar mensagem de IG DM e Messenger pelo CRM, usando as contas já cadastradas em `SocialAccount`.
- Tempo real sem duplicata, sem perda após reconexão e sem vazamento entre clientes.

## Não objetivos

- Migrar o WhatsApp para um modelo novo (risco em produção).
- Análise de app da Meta para contas de terceiros: só as contas já conectadas pelo João (app em modo desenvolvimento).
- IA/atendente automático, campanhas e etiquetas nos canais IG/FB (fase posterior).
- Mídia além de texto e imagem na primeira entrega.

## Anti-objetivos

- Qualquer regressão na ingestão, auto-resposta, atendente de IA ou métricas do WhatsApp.
- Um cliente ler conversa de outro.

## Restrições

- Next.js 16 + servidor Node customizado (`src/server/index.ts`), socket.io 4.8, Prisma 5.22 + MySQL com `db:push` (sem migrations): só adicionar tabelas, nunca alterar as existentes.
- Graph API `v25.0` (`src/modules/social/graph.ts`). IG DM tem janela de 24 h para resposta.
- Webhook Meta precisa de URL pública e assinatura `x-hub-signature-256`.
- Push/merge/deploy e mudanças no app Meta só com OK explícito do João.

## Abordagens consideradas

- **A) Modelo único (Conversa/Canal/Mensagem) migrando o WhatsApp:** base limpa, mas mexe no WhatsApp em produção. Descartada.
- **B) Camada de adaptadores sem tocar no WhatsApp (escolhida pelo João):** tabelas novas só para IG/FB, lista unificada por formato comum.
- **C) Aba separada para IG/FB:** não entrega "um chat só". Descartada.

## Design (B)

1. **Socket seguro:** autenticar na conexão (sessão NextAuth); `join-session` confere `SessionAccess`; `join-user-room` só o próprio usuário; remover CORS `*`. Eventos com `eventId` e `seq` por sala; um único evento por mensagem (fim do duplo `upsert`/`update`); cliente deduplica por id e, ao reconectar, busca o que passou do último `seq`/timestamp.
2. **Dados novos:** `SocialConversa` (socialAccountId, canal ig|fb, idExterno do contato, nome, avatar, ultimaMensagemEm, naoLidas) e `SocialMensagem` (conversaId, idExterno único, deMim, tipo, conteudo, mediaUrl, status, timestamp). Único `[conversaId, idExterno]` para idempotência.
3. **Webhook:** `/api/social/webhook` (GET verificação, POST com HMAC); assinar a página/IG com `subscribed_apps` ao conectar; grava de forma idempotente e emite no socket. Eco de mensagem enviada pelo CRM não duplica.
4. **Envio:** adaptador por canal chamando Send API com page token; trata janela de 24 h e erros da Graph com mensagem clara na UI e status `falhou` com reenvio.
5. **OAuth:** acrescentar `instagram_manage_messages`, `pages_messaging`, `pages_manage_metadata`; contas existentes precisam reconectar.
6. **UI:** lista unificada com ícone de canal; janela de chat escolhe o adaptador; WhatsApp continua usando suas rotas atuais.
7. **Testes:** socket (auth, sala, dedupe, catch-up), webhook (HMAC, idempotência, eco), adaptadores de envio, lista unificada.
8. **Revisão:** `revisor-codigo` por parte e Codex antes de qualquer merge.

## Entrega em partes independentes

P1 socket seguro e confiável · P2 schema + webhook + ingestão · P3 envio IG/FB · P4 lista/janela unificada · P5 revisão (revisor + Codex).

## Fica para quem constrói

Nomes de campos, formato exato do `seq`, paginação, tratamento de mídia, textos de erro.

## Manual do João

Reconectar contas IG/FB com os escopos novos; configurar o webhook e o verify token no app Meta; testar com contas reais.
