# Caixa de entrada unificada Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Responder WhatsApp, Instagram DM e Facebook Messenger num chat único do CRM, em tempo real e com confiabilidade.

**Architecture:** O WhatsApp não é tocado. IG/FB ganham tabelas próprias (`SocialConversa`, `SocialMensagem`), um webhook da Meta que grava e emite no socket, e adaptadores de envio. Uma lista unificada junta os dois mundos num formato comum. O socket passa a exigir login e dono da sala.

**Tech Stack:** Next.js 16 + servidor Node customizado, socket.io 4.8, Prisma 5.22 (MySQL, `db:push`), NextAuth v5 (JWT), Graph API v25.0, vitest.

**Spec:** `docs/superpowers/specs/2026-11-21-inbox-unificada-design.md`

## Global Constraints

- Só adicionar modelos Prisma; nunca alterar modelos existentes (sem migrations, `db:push`).
- Nenhuma mudança em `src/modules/whatsapp/**` além de ler suas funções; WhatsApp não pode regredir.
- Graph API `v25.0` (`GRAPH_VERSION` em `src/modules/social/graph.ts`); tokens de página só via `decrypt` de `src/modules/social/crypto.ts`, nunca logados.
- Webhook valida `x-hub-signature-256` (HMAC SHA-256 do corpo bruto com `SOCIAL_META_APP_SECRET`); verificação GET usa `SOCIAL_META_WEBHOOK_VERIFY_TOKEN`.
- Janela de resposta IG/Messenger: 24 h desde a última mensagem recebida do contato.
- Código, comentários e commits em português normal e completo. Testes com vitest (`npx vitest run <arquivo>`).
- Sem push, merge, deploy nem mudança no app Meta sem OK explícito do João. Branch: `feat/inbox-unificada`.

## Review Focus

- Webhook reentregue pela Meta (mesmo `mid` duas vezes): grava uma só vez.
- Eco da mensagem enviada pelo CRM (`is_echo`) não vira mensagem recebida nem duplica.
- Corpo sem assinatura ou com assinatura errada: 401, nada gravado.
- Evento de página/IG sem `SocialAccount` correspondente: ignorado com 200, sem erro.
- Usuário A tenta ler ou enviar em conversa da conta de B: 404/403.
- Envio fora da janela de 24 h ou token expirado: status `falhou` com texto claro, sem estourar 500.
- Socket sem cookie de sessão válido: conexão recusada; `join-session` de sessão alheia: ignorado.
- Queda e volta do socket: UI recarrega as mensagens da conversa aberta e a lista.

---

### Task 1: Socket autenticado e com dono da sala

**Files:**
- Create: `src/server/socket-auth.ts`, `src/server/socket-auth.test.ts`
- Modify: `src/server/socket.ts`, `src/server/index.ts:48-54` (CORS)
- Modify: `src/components/chat/socket-context.tsx` (expor `reconnectCount`)

**Interfaces:**
- Produces:
  - `autenticarSocket(cookieHeader: string | undefined): Promise<{ userId: string; role: string } | null>` — decodifica o JWT do NextAuth (cookie `authjs.session-token` ou `__Secure-authjs.session-token`, salt = nome do cookie, segredo `AUTH_SECRET`; ver `src/auth.config.ts` para onde ficam `id`/`role` no token).
  - `podeEntrarNaSala(user: {userId: string; role: string}, sala: string): Promise<boolean>` — `sala` de sessão WhatsApp usa `canAccessSession` (`src/lib/api-auth.ts:98`); `user:<id>` só o próprio id.
  - Hook do cliente: `useSocket()` passa a retornar também `reconnectCount: number` (incrementa a cada `connect` depois do primeiro).

- [ ] **Step 1: Escrever os testes** em `socket-auth.test.ts`: `autenticarSocket(undefined)` → `null`; cookie com JWT assinado com outro segredo → `null`; JWT válido → `{userId, role}`; `podeEntrarNaSala` nega `user:outro` e sessão sem acesso (mockar `canAccessSession`), permite o próprio `user:<id>` e sessão com acesso.
- [ ] **Step 2: Rodar** `npx vitest run src/server/socket-auth.test.ts` — esperado: FAIL (módulo inexistente).
- [ ] **Step 3: Implementar** as duas funções em `socket-auth.ts`.
- [ ] **Step 4: Em `socket.ts`**, registrar `io.use` que chama `autenticarSocket(socket.handshake.headers.cookie)`, recusa com `next(new Error("unauthorized"))` e guarda o usuário em `socket.data.user`; `join-session` e `join-user-room` só entram se `podeEntrarNaSala` for `true`. Adicionar sala `social:<userId>` entrada automaticamente para o próprio usuário no connect.
- [ ] **Step 5: Em `index.ts`**, trocar `origin: "*"` por `process.env.BASE_URL || process.env.NEXTAUTH_URL` (fallback `false` em produção, `true` só em dev).
- [ ] **Step 6: Em `socket-context.tsx`**, contar reconexões (`reconnectCount`) e expor no contexto; `chat-list.tsx` e `chat-window.tsx` refazem o carregamento de dados (as mesmas funções de fetch inicial que já usam) quando `reconnectCount` muda.
- [ ] **Step 7: Rodar** `npx vitest run src/server` e `npx tsc -b` — esperado: PASS, sem erros de tipo.
- [ ] **Step 8: Commit** `feat(socket): exige login e dono da sala; recarrega dados ao reconectar`.

---

### Task 2: Schema e ingestão de mensagens IG/FB

**Files:**
- Modify: `prisma/schema.prisma` (somente adicionar)
- Create: `src/modules/social/inbox/ingest.ts`, `src/modules/social/inbox/ingest.test.ts`

**Interfaces:**
- Produces:
  - Modelos: `SocialConversa { id, socialAccountId, canal ("instagram"|"facebook"), contatoId (PSID/IGSID), contatoNome?, contatoAvatar?, ultimaMensagemEm, ultimaEntradaEm?, ultimaPrevia?, naoLidas Int @default(0) }` com `@@unique([socialAccountId, contatoId])`, e `SocialMensagem { id, conversaId, idExterno, deMim Boolean, tipo ("text"|"image"|"other"), conteudo? @db.Text, mediaUrl? @db.Text, status ("recebida"|"enviada"|"falhou"), timestamp }` com `@@unique([conversaId, idExterno])`, relação `onDelete: Cascade` com `SocialAccount` e `SocialConversa`.
  - `type EventoMensagem = { pageOuIgId: string; contatoId: string; idExterno: string; texto?: string; mediaUrl?: string; eco: boolean; timestamp: Date }`
  - `gravarEvento(e: EventoMensagem): Promise<{ conversaId: string; mensagemId: string; nova: boolean; userId: string } | null>` — resolve `SocialAccount` por `externalId === e.pageOuIgId || pageId === e.pageOuIgId`; sem conta → `null`; upsert idempotente de conversa e mensagem; `eco` grava `deMim: true` sem incrementar `naoLidas` nem atualizar `ultimaEntradaEm`; recebida incrementa `naoLidas` e atualiza `ultimaEntradaEm`; reentrega → `nova: false`.

- [ ] **Step 1: Testes** (prisma mockado como em `src/modules/social/social.test.ts`): primeira gravação → `nova: true`, `naoLidas` 1; mesma `idExterno` de novo → `nova: false`, `naoLidas` continua 1; eco → `deMim: true`, `naoLidas` não sobe; conta inexistente → `null`.
- [ ] **Step 2: Rodar** o teste — esperado: FAIL.
- [ ] **Step 3: Adicionar os modelos** ao schema e rodar `npx prisma generate` (o `db:push` no banco é manual do João; não rodar em produção).
- [ ] **Step 4: Implementar** `gravarEvento` com `upsert`/captura de erro P2002 para garantir idempotência sob concorrência.
- [ ] **Step 5: Rodar** o teste e `npx tsc -b` — esperado: PASS.
- [ ] **Step 6: Commit** `feat(inbox): modelos e ingestão idempotente de mensagens do Instagram e Facebook`.

---

### Task 3: Webhook da Meta + assinatura da página

**Files:**
- Create: `src/app/api/social/webhook/route.ts`, `src/app/api/social/webhook/route.test.ts`, `src/modules/social/inbox/webhook.ts`, `src/modules/social/inbox/webhook.test.ts`
- Modify: `src/modules/social/graph.ts` (nova função), `src/modules/social/oauth.ts:10` (SCOPES), `src/modules/social/salvar-contas.ts`

**Interfaces:**
- Consumes: `gravarEvento`, `EventoMensagem` (Task 2); `global.io` (`src/server/index.ts`).
- Produces:
  - `verificarAssinatura(corpoBruto: string, cabecalho: string | null, segredo: string): boolean` (comparação em tempo constante). Se `src/app/api/whatsapp/webhook/route.ts` já tiver helper equivalente exportável, reutilizar em vez de duplicar.
  - `extrairEventos(payload: unknown): EventoMensagem[]` — aceita `object: "page"` e `object: "instagram"`, `entry[].messaging[]`; ignora eventos sem `message` (delivery, read) e sem texto/anexo imagem; `is_echo` → `eco: true` com `contatoId = recipient.id`.
  - `assinarPagina(pageId: string, pageToken: string): Promise<void>` em `graph.ts` — `POST /{pageId}/subscribed_apps` com `subscribed_fields=messages`.
  - Evento de socket: após `gravarEvento` com `nova: true`, `global.io?.to("social:"+userId).emit("social.message", { conversaId, mensagemId })`.
  - `SCOPES` acrescenta `instagram_manage_messages`, `pages_messaging`, `pages_manage_metadata`; `salvarContas` chama `assinarPagina` por conta, sem derrubar o salvamento se falhar (loga o erro).

- [ ] **Step 1: Testes de `webhook.test.ts`:** assinatura válida/ inválida/ ausente; `extrairEventos` com payload Messenger de texto, payload IG, eco, delivery (ignorado), anexo de imagem.
- [ ] **Step 2: Testes de `route.test.ts`:** GET com `hub.verify_token` correto devolve `hub.challenge`, errado → 403; POST sem assinatura → 401 e `gravarEvento` não chamado; POST válido chama `gravarEvento` e emite `social.message`; reentrega (`nova: false`) não emite; sempre 200 para eventos sem conta.
- [ ] **Step 3: Rodar** — esperado: FAIL.
- [ ] **Step 4: Implementar** `webhook.ts`, a rota (ler `request.text()` antes de `JSON.parse`) e `assinarPagina`; atualizar `SCOPES` e `salvarContas`.
- [ ] **Step 5: Rodar** `npx vitest run src/modules/social src/app/api/social` e `npx tsc -b` — esperado: PASS (inclui `oauth.test.ts` e `social.test.ts`; ajustar expectativa de escopos se existir).
- [ ] **Step 6: Documentar** em `docs/ENVIRONMENT_VARIABLES.md` a variável `SOCIAL_META_WEBHOOK_VERIFY_TOKEN` e os passos manuais do João (URL do webhook, campos `messages`, reconectar contas).
- [ ] **Step 7: Commit** `feat(inbox): webhook de mensagens da Meta e assinatura da página`.

---

### Task 4: Envio, leitura e API de conversas IG/FB

**Files:**
- Create: `src/modules/social/inbox/enviar.ts`, `src/modules/social/inbox/enviar.test.ts`
- Create: `src/app/api/social/inbox/conversas/route.ts`, `src/app/api/social/inbox/conversas/[id]/mensagens/route.ts`, `src/app/api/social/inbox/conversas/[id]/lida/route.ts`, `src/app/api/social/inbox/rotas.test.ts`
- Modify: `src/modules/social/graph.ts` (função de envio)

**Interfaces:**
- Consumes: modelos da Task 2; `getAuthenticatedUser` (`src/lib/api-auth.ts:51`); `decrypt` de `crypto.ts`.
- Produces:
  - `dentroDaJanela(ultimaEntradaEm: Date | null, agora?: Date): boolean` (24 h).
  - `enviarTexto(opts: { pageId: string; pageToken: string; contatoId: string; texto: string }): Promise<{ idExterno: string }>` em `graph.ts` — `POST /{pageId}/messages` com `recipient.id`, `message.text`, `messaging_type: "RESPONSE"`; erro da Graph vira `GraphError` existente.
  - `enviarMensagemSocial(opts: { conversaId: string; userId: string; texto: string }): Promise<SocialMensagem>` — confere dono (`conversa.socialAccount.userId`, admin passa), checa janela, grava mensagem `status: "enviada"` ou `"falhou"` (com `conteudo` preservado e erro retornado ao chamador sem exceção 500); depois emite `social.message`.
  - Rotas: `GET /api/social/inbox/conversas` → `ConversaUnificadaSocial[]` (campos de `SocialConversa` + `canal`, `contaNome`); `GET .../[id]/mensagens?depois=<ISO>` (paginação por timestamp, usada também no catch-up); `POST .../[id]/mensagens` `{ texto }` (zod, 1–2000 chars); `POST .../[id]/lida` zera `naoLidas`. Todas devolvem 401 sem login e 404 para conversa de outro usuário.

- [ ] **Step 1: Testes:** `dentroDaJanela` (23h59 sim, 24h01 não, `null` não); `enviarMensagemSocial` com Graph mockada: sucesso → `enviada`; fora da janela → `falhou` sem chamar a Graph; `GraphError` de token → `falhou`; usuário errado → erro de acesso. Rotas: 401, 404 para conversa alheia, validação de corpo vazio.
- [ ] **Step 2: Rodar** — esperado: FAIL.
- [ ] **Step 3: Implementar** as funções e rotas seguindo o padrão das rotas existentes em `src/app/api/social/accounts`.
- [ ] **Step 4: Rodar** `npx vitest run src/modules/social src/app/api/social` e `npx tsc -b` — esperado: PASS.
- [ ] **Step 5: Commit** `feat(inbox): envio, leitura e rotas de conversas do Instagram e Facebook`.

---

### Task 5: UI unificada

**Files:**
- Create: `src/lib/inbox-unificada.ts`, `src/lib/inbox-unificada.test.ts`, `src/app/dashboard/chat/social/[id]/page.tsx`, `src/components/chat/social-chat-window.tsx`
- Modify: `src/components/chat/chat-list.tsx`, `src/components/chat/chat-layout-client.tsx`

**Interfaces:**
- Consumes: rotas da Task 4; evento `social.message` (Task 3); `reconnectCount` (Task 1); lista de conversas do WhatsApp já usada por `chat-list.tsx`.
- Produces:
  - `type ItemInbox = { canal: "whatsapp" | "instagram" | "facebook"; id: string; href: string; nome: string; previa: string; ultimaEm: Date; naoLidas: number }`
  - `unirConversas(whatsapp: ItemInbox[], social: ItemInbox[]): ItemInbox[]` — ordem por `ultimaEm` decrescente, estável, sem mutar entradas.
  - `SocialChatWindow({ conversaId })`: carrega mensagens, escuta `social.message` (deduplica por `idExterno`/`id`), envia texto, mostra aviso quando fora da janela de 24 h e botão de reenviar em mensagens `falhou`, recarrega em `reconnectCount`, marca como lida ao abrir.

- [ ] **Step 1: Teste** de `unirConversas`: ordenação, empate estável, listas vazias, não muta os arrays de entrada.
- [ ] **Step 2: Rodar** — esperado: FAIL.
- [ ] **Step 3: Implementar** `unirConversas` e a janela social; no `chat-list.tsx` buscar também `/api/social/inbox/conversas`, mapear para `ItemInbox` e mostrar ícone do canal; ouvir `social.message` para atualizar a lista.
- [ ] **Step 4: Rodar** `npx vitest run src/lib/inbox-unificada.test.ts`, `npx tsc -b` e `npm run lint` — esperado: PASS.
- [ ] **Step 5: Verificação manual** (registrar no relatório, sem rodar contra produção): `npm run dev`, abrir `/dashboard/chat`, confirmar que o WhatsApp lista e abre como antes e que a rota social renderiza com a API mockada.
- [ ] **Step 6: Commit** `feat(inbox): lista e janela de chat unificadas`.

---

### Task 6: Revisão e fechamento

**Files:** nenhum novo (apenas correções vindas da revisão)

- [ ] **Step 1:** `revisor-codigo` revisa o diff `main...feat/inbox-unificada` por parte (socket, webhook/ingestão, envio/rotas, UI) e reporta bugs e falhas de segurança.
- [ ] **Step 2:** Codex (`codex:codex-rescue`) faz segunda revisão independente do mesmo diff, com foco em: vazamento entre usuários, idempotência do webhook, corridas no socket, tratamento de erro da Graph.
- [ ] **Step 3:** Corrigir os achados confirmados, cada correção com teste de regressão; rodar `npx vitest run` completo e `npx tsc -b` — esperado: tudo PASS.
- [ ] **Step 4:** Entregar ao João o relatório "TERMINEI:" (OK/FALHOU/NÃO TESTADO) com a lista dos passos manuais: `db:push` no staging, `SOCIAL_META_WEBHOOK_VERIFY_TOKEN`, webhook no app Meta, reconectar contas, teste com contas reais. Sem push nem merge sem OK.
