# Varredura da aba de conversas

Escopo: `src/app/dashboard/chat`, `src/components/chat`, `src/modules/whatsapp/chat.service.ts`, `chat-lista.ts` e a
emissão de `message.update`. **Leitura de código, sem executar o app e sem consultar o banco**: tudo abaixo é o que o
código faz, não o que foi observado em produção. Onde digo "provável", falta confirmar com dados reais.

## Defeitos que explicam "desatualizada e bagunçada"

| # | Sintoma na tela | Causa no código | Confiança |
|---|---|---|---|
| 1 | "No messages yet" em conversa com 19 não lidas (Silenir) | `getMessagePreview` (`chat-list-parts.tsx`) devolve "No messages yet" quando `content` é nulo, **antes** de olhar o tipo. Áudio, figurinha e imagem sem legenda têm `content` nulo, então nunca chegam ao ramo `📎 Tipo` | Alta (leitura direta) |
| 2 | Contadores gigantes (44, 99+) em conversas "Ok", "Boa Noite" | Não lidas = mensagens recebidas depois de `ChatRead.lastReadAt`, **só** gravado ao abrir a conversa no painel. Responder pelo celular não zera. Sem registro vale `UNREAD_BASELINE` (padrão `2026-10-06`), então tudo recebido desde essa data e nunca aberto no painel soma | Alta (a lógica); a data do padrão é de 2 meses atrás |
| 3 | "Conversas (50)" | `chats.length` é o tamanho da página carregada, não o total | Alta |
| 4 | Lista parada até recarregar | O socket só atualiza linhas já carregadas. Ao reconectar, `onConnect` só entra na sala; **não refaz a consulta**, então o que chegou durante a queda, aba em segundo plano ou suspensão do notebook não aparece | Média (depende de reconexões reais) |
| 5 | Conversa antiga sobe ao topo ou ganha +1 | `message.update` também é emitido ao **reeditar/apagar** (`process-message.ts`, modo anti-apagar). O handler da lista trata como mensagem nova: troca `lastMessage` pela mensagem antiga, reordena e soma não lida | Média (só com anti-apagar ligado) |
| 6 | Prévia/tipo trocados | `ultimasPorJid` agrupa por `(remoteJid, timestamp)` e usa `MAX(content)` e `MAX(type)` **independentes**: duas mensagens no mesmo segundo podem misturar texto de uma com tipo de outra | Média (precisa de duas mensagens no mesmo segundo, comum com IA) |
| 7 | Textos em inglês e datas no idioma do navegador | "No messages yet", "Yesterday", "Label removed/assigned"; `toLocaleTimeString([])` sem locale | Alta |
| 8 | Grupos, avisos e canais misturados com clientes | `ultimasPorJid` não filtra `@g.us`, `@broadcast`, `@newsletter`. Outros módulos (`metricas/calcular.ts`, `resultados/carregar.ts`) já excluem esses JIDs; a lista não | Média (confirmar se `status@broadcast` chega a ser salvo; `process-message.ts:269` indica que é tratado à parte) |
| 9 | Lista sem como organizar | Sem filtro (não lidas, grupos, minhas, IA x humano, etiqueta), sem fixar, sem responsável. A etiqueta aparece só como bolinha | Alta |
| 10 | Peso da consulta de não lidas | `groupBy(remoteJid, timestamp)` em todas as mensagens recebidas desde o marco, para todos os JIDs da página, a cada carga e a cada recarga do socket | Média (medir) |

O que **não** é problema: a ordenação por última mensagem e a junção telefone/`@lid` em uma conversa só (`chat-lista.ts`)
estão corretas e têm teste.

## Correções propostas (sem mudar schema)

1. Prévia por tipo (`📎 Áudio`, `🖼️ Foto`, `Figurinha`) e "Sem mensagens" só quando não há mensagem. Trivial, com teste.
2. Não lida passa a contar só o que veio **depois da última mensagem enviada por nós** (`fromMe`), além do `ChatRead`.
   Responder pelo celular passa a limpar. Reduz também o item 10 (menos linhas).
3. `UNREAD_BASELINE` fora do código: mover para config e subir para a data de implantação do piloto; avisar o dono.
4. Socket: ao reconectar e ao voltar o foco da aba, refazer a primeira página (com o atraso que já existe).
5. Handler: ignorar `message.update` de mensagem já conhecida (mesmo `keyId`) para não reordenar nem somar.
6. Trocar `MAX(content)/MAX(type)` por seleção da linha mais recente (desempate por `id`, como já é feito em `getMessages`).
7. Mostrar o total real (ou esconder o número) e traduzir os textos.
8. Filtros no topo: Todas, Não lidas, Clientes, Grupos, IA, Humano. Excluir `@broadcast`/`@newsletter` por padrão.

Itens 1, 3, 5 e 7 são pequenos e independentes. Os itens 2, 4 e 6 pedem teste de regressão.

## Outras redes: o que o código tem hoje

- `SocialAccount` guarda Instagram e Página do Facebook **por usuário** (`userId`), não por sessão, com token cifrado.
- Mensagens recebidas por Instagram/Messenger hoje só alimentam **automações** (`src/modules/automacoes/canais/meta-social.ts`,
  `/api/social/webhook`). **Nenhuma DM é gravada como conversa**: não existe tabela de mensagens de outro canal.
- `Message` é específico do WhatsApp: `keyId`, `remoteJid` (JID) e o enum `MessageType`. `Contact` idem
  (`jid`, `lid`). A lista, o envio, as não lidas, a pausa da IA e o isolamento são todos por `(sessionId, jid)`.
- Existem regras do canal já resolvidas e documentadas em `docs/automacoes-instagram-messenger.md`: janela de 24 h para DM,
  resposta privada a comentário só uma vez em até 7 dias, "SAIR"/"PARAR" como opt-out. A caixa de entrada precisa respeitá-las.

## Desenho: caixa de entrada multicanal

Não alterar `Message`/`Contact` (milhares de linhas e muito código dependem deles). Criar uma camada **ao lado**, só
acréscimo, que a lista unificada consome.

```prisma
/// Uma conversa por (canal, pessoa). WhatsApp entra por backfill/espelho; Instagram e Messenger nascem aqui.
model Conversa {
  id               String   @id @default(cuid())
  userId           String
  canal            String   // whatsapp | instagram | messenger
  contaId          String   // Session.id (whatsapp) ou SocialAccount.id
  chaveExterna     String   // jid canônico (whatsapp) | IGSID / PSID (meta)
  nome             String?
  fotoUrl          String?  @db.Text
  ultimaMensagemEm DateTime
  ultimaPrevia     String?  // já formatada ("📎 Áudio"), sem consulta extra
  ultimaDirecao    String?  // in | out
  naoLidas         Int      @default(0)
  estado           String   @default("ia") // ia | humano, como IaConversa
  responsavelId    String?
  janelaAte        DateTime? // fim da janela de resposta (24 h Meta); null no WhatsApp
  criadoEm         DateTime @default(now())

  mensagens ConversaMensagem[]

  @@unique([canal, contaId, chaveExterna])
  @@index([userId, ultimaMensagemEm])
  @@index([contaId, ultimaMensagemEm])
}

model ConversaMensagem {
  id          String   @id @default(cuid())
  conversaId  String
  idExterno   String   // mid da Meta; idempotência do webhook
  direcao     String   // in | out
  tipo        String   // texto | imagem | audio | video | documento | figurinha | outro
  texto       String?  @db.Text
  midiaUrl    String?  @db.Text
  status      String   @default("enviada")
  ocorridoEm  DateTime
  conversa    Conversa @relation(fields: [conversaId], references: [id], onDelete: Cascade)

  @@unique([conversaId, idExterno])
  @@index([conversaId, ocorridoEm])
}
```

- **Por que uma linha por conversa (`ultimaPrevia`, `naoLidas`)**: a lista deixa de varrer `Message` com `GROUP BY` e
  `groupBy` de não lidas. Resolve os itens 1, 2, 6 e 10 na raiz para qualquer canal.
- **WhatsApp**: o `process-message` passa a também atualizar `Conversa` (escrita dupla). Backfill por script a partir de
  `Message`. A tela do WhatsApp atual continua funcionando até a nova lista ser validada.
- **Instagram/Messenger**: o `/api/social/webhook` grava `ConversaMensagem` (hoje só dispara automação). Envio pelo
  `meta-social.ts` existente, respeitando `janelaAte`.
- **Interface por canal**: um contrato `CanalConversa` (`listar`, `enviar`, `podeResponder`, `rotulo`) com uma
  implementação por canal. Quem decide "pode enviar agora?" (janela, opt-out) é o canal, não a tela.
- **Tela**: mesma lista, com ícone do canal em cada linha, filtro por canal e por conta, e o mesmo painel de conversa.
  O botão "criar negócio" e o pipeline (ver `desenho-pipeline.md`) passam a apontar para `Conversa`, não só `Contact`.
- **Isolamento**: `userId` + acesso à conta (`SessionAccess` para WhatsApp). Para Meta, `SocialAccount` é só por usuário.
  **Decisão do dono: `STAFF` vê só as contas Instagram/Messenger atribuídas a ele.** Isso exige uma tabela de atribuição
  (`SocialAccountAccess`: conta + usuário, no molde de `SessionAccess`, com cascata nas duas pontas) e uma tela em que o dono
  atribui e retira. Sem atribuição, `STAFF` não vê conversa, não responde e não cria negócio a partir dessa conta. O dono
  e o SUPERADMIN veem tudo. O isolamento vale na lista, no envio e nas rotas do pipeline ligadas a conversas Meta.

### Pontos de risco

- Escrita dupla no WhatsApp: se `Conversa` falhar, a mensagem **não pode** deixar de ser salva. Gravar `Message` primeiro e
  atualizar `Conversa` depois, com reparo por varredura.
- A Meta exige revisão do app para ler DMs de terceiros fora do modo de desenvolvimento (já descrito no doc de
  automações). Sem isso, só contas com função no app aparecem.
- Mídia recebida pela Meta vem por URL temporária: é preciso copiar para o `MediaFile` ao receber.
- Nunca enviar mensagem real em teste (AGENTS.md): usar conta Instagram/Página de teste.

## Andamento

- **Fase A feita (sem commit):** correções 1, 5 e 7 e o número de "Conversas" (parte do 3 do item da tabela de defeitos),
  em `src/components/chat/chat-list-formatos.ts` (com 15 testes), `chat-list.tsx` e `chat-list-parts.tsx`.
  `UNREAD_BASELINE` foi só documentado (`.env.example`, `ENVIRONMENT_VARIABLES.md`); **o valor padrão não mudou**,
  porque subir a data zera de uma vez os contadores antigos e isso é decisão do dono.

- **Fase B feita (sem commit de banco real):** correções 2, 4, 6 e 8.
  - Não lidas por conversa em `contarNaoLidas` (`chat-lista.ts`): só contam as recebidas depois da última leitura no
    painel **e** da última mensagem que enviamos (celular, painel, IA ou automação). Mensagem enviada pelo socket zera o
    contador na tela, igual ao servidor. Efeito colateral aceito: a resposta da IA também encerra o aviso.
  - Consulta da lista escolhe a linha por `MAX(id)` e busca texto e tipo da mesma linha (`combinarUltimas`).
  - Lista recarrega ao reconectar o socket e ao voltar à aba depois de 30 s.
  - Filtros Todas, Não lidas, Clientes e Grupos. Clientes e Grupos rodam no servidor; **"Não lidas" filtra só o que já
    foi carregado** (há botão "Carregar mais"). `@broadcast` e `@newsletter` saíram da lista em todos os filtros.
  - **Não testado contra MySQL real:** a consulta SQL nova (`ultimasPorJid`) e as consultas de não lidas só têm teste
    nas partes puras. Conferir a lista com dados reais antes de publicar.

- **Fase C implementada, ainda desligada:** tabela `Conversa`, gravação junto com cada mensagem, cópia das conversas
  atuais e a lista lendo dela atrás da flag `CONVERSAS_LISTA_UNIFICADA` (padrão desligada).
  Diferenças em relação ao desenho acima, de propósito:
  - `Conversa` usa `sessionId` com FK e cascata (o resumo some junto com a sessão) em vez de `userId`/`contaId`; não há
    `userId` porque `Message` e `Contact` também não têm. `estado`, `responsavelId`, `janelaAte` e `ConversaMensagem`
    ficam para a fase D, quando houver outros canais (adição simples).
  - O resumo guarda `ultimaTexto` (até 200 caracteres), `ultimaTipo`, `ultimaDirecao` e `naoLidas`. A prévia
    formatada continua sendo montada na tela (`previaDaMensagem`).
  - **Privacidade:** o texto do resumo é limpo pela retenção diária (`MESSAGE_RETENTION_DAYS`, padrão 90 dias), junto
    com as mensagens. A linha da conversa continua (JID e hora), então a lista passa a mostrar conversas com mais de
    90 dias, sem texto.
  - Gravação é best effort (`gancho.ts`): se a tabela não existir ou o banco falhar, a mensagem é salva do mesmo jeito e
    só sai um aviso por minuto no log.
  - LID e telefone: a conversa que existia sob o LID passa para o telefone quando a ligação fica conhecida
    (`fundirConversaLid`), tanto ao receber mensagem quanto em `unificarConversasLid`.

### Como ligar a fase C (nada disso foi executado)

1. `npm run db:push` no banco autorizado (cria só a tabela `Conversa`).
2. Para cada sessão: `npm run conversas:copiar -- --sessao <id>` (simulação) e depois
   `npm run conversas:copiar -- --sessao <id> --aplicar --confirmo-ambiente`. O script mostra o host do banco antes.
3. Conferir uma sessão pela lista com `CONVERSAS_LISTA_UNIFICADA=true` em ambiente de teste: ordem, prévias, não lidas e
   conversas de grupo.
4. Ligar em produção. Para voltar atrás, basta desligar a flag; `Message` nunca deixou de ser gravada.

Limitações conhecidas: a cópia usa a mesma paginação por hora da lista atual, então duas conversas com a mesma hora
exata na borda de uma página podem ficar de fora (rodar de novo não resolve; é a mesma limitação da lista de hoje).
Conversas com mensagem entre a cópia e o `db:push` ficam corretas porque o gancho grava desde o `db:push`.

## Ordem sugerida

Prioridade do dono: entregar resultado (cliente agendado/fechado) trabalhando no CRM, com etiquetas que mostram sozinhas
o estado de cada cliente. Por isso o multicanal fica por último. Plano único, com o pipeline em
[desenho-pipeline.md](desenho-pipeline.md):

| Ordem | Fase | Entrega | Mexe em |
|---|---|---|---|
| 1 | A | Correções 1, 3, 5, 7 (prévia, marco, duplicado no socket, textos) | só `components/chat` e config |
| 2 | B | Correções 2, 4, 6, 8 (não lidas após resposta, reconexão, consulta, filtros) com teste | `chat.service.ts`, lista |
| 3 | C | `Conversa`/`ConversaMensagem` + backfill + lista unificada só do WhatsApp | schema, `process-message`, lista |
| 4 | P1–P2 | Pipeline: schema, regras, API e tela kanban (apontando para `Conversa`) | ver `desenho-pipeline.md` |
| 5 | P3 | **Estados e etiquetas automáticos** (etapa <-> etiqueta, regras por evento) | ver `desenho-pipeline.md` |
| 6 | P4 | **Relatório de resultado** para entregar ao cliente | ver `desenho-pipeline.md` |
| 7 | P5 | IA cria/sugere negócio (flag por sessão, desligada por padrão) | ver `desenho-pipeline.md` |
| 8 | D | Instagram e Messenger recebendo e respondendo na caixa de entrada | webhook social, `meta-social.ts`, tela |

### Fase D, base (implementada, desligada)

Só a fundação, sem tela e sem envio. Atrás da flag `CONVERSAS_SOCIAL` (padrão desligada; só `true` liga).

- **Schema (só acréscimo):** `SocialAccountAccess` (conta + usuário, cascata nas duas pontas), `ConversaMensagem` e, em
  `Conversa`, `contaSocialId` (FK para `SocialAccount`, cascata), `nome` e `janelaAte`. `sessionId` fica nulo nas
  conversas sociais; a chave única passa a existir também em `(contaSocialId, chaveExterna)`. Exige `npm run db:push`.
- **Gravação:** o webhook `/api/social/webhook` chama `registrarDmSocialSegura` para cada DM de texto, em paralelo às
  automações (grava mesmo sem automação ligada). Idempotente por `mid`: a reentrega da Meta não soma não lida de novo.
  O resumo só avança no tempo; `janelaAte` = hora da DM + 24 h. A mesma conta ligada por dois usuários grava uma
  conversa em cada. Nunca lança: falha só gera aviso no log.
- **Acesso (`social-acesso.ts`):** dono da conta e SUPERADMIN veem tudo; STAFF só vê as contas atribuídas. Atribuir e
  retirar: `GET/POST/DELETE /api/social/accounts/:id/access` (só o dono ou SUPERADMIN; conta alheia responde 404).
  O envio e as rotas do pipeline ainda não consultam essa regra.
- **Lista (somente leitura):** tela `/dashboard/caixa-social` (menu "Instagram e Messenger") com filtro por conta,
  não lidas, aviso da janela de 24 h e painel de mensagens. Rotas, todas atrás de `CONVERSAS_SOCIAL` e de login:
  `GET /api/conversas-sociais` (cursor `antes`), `GET /api/conversas-sociais/:id/mensagens`,
  `POST /api/conversas-sociais/:id/lida`. Cada consulta passa por `contasVisiveis`/`podeVerConta` (`social-lista.ts`);
  conversa fora da visão responde 404, igual a inexistente. A tela nunca foi aberta num navegador, e o item do menu
  aparece mesmo com a flag desligada (a página avisa que não está ativada).
- **Resposta manual:** `POST /api/conversas-sociais/:id/responder { texto }` (campo na tela). Barreiras antes de falar
  com a Meta, nesta ordem: acesso à conta (STAFF atribuído pode responder), opt-out da pessoa (404/409 sem enviar) e
  janela de 24 h (`janelaAte`). O envio é o `enviarTextoSocial` das automações (limite de texto: 1000 bytes no
  Instagram, 2000 caracteres no Messenger; erros classificados). A resposta só é gravada se a Meta aceitou; em dúvida
  (rede, 5xx) nada é gravado nem reenviado e a mensagem pede para conferir na conta. Se gravar falhar depois do envio,
  continua sendo sucesso. "SAIR"/"PARAR" recebido agora grava o opt-out mesmo sem automação ligada. Sem trava contra
  duplo clique no servidor (o botão fica desabilitado durante o envio). **Nunca testado com a Meta**: usar só conta de
  teste.
- **Negócio a partir de conversa social:** botão "Criar negócio" no painel da conversa, `POST
  /api/conversas-sociais/:id/negocio { sessionId, titulo, ... }`. **Decisão de desenho:** o funil continua sendo por
  número (`Pipeline.sessionId`), e a conta social não tem funil próprio; o negócio entra no funil do número escolhido
  (na tela, o número selecionado no painel). Exige acesso à conta social (STAFF só nas atribuídas) **e** ao número. O
  negócio fica com o mesmo isolamento de qualquer outro (STAFF vira responsável e só vê os seus). A rota passa
  `conversaSocialId` no contexto do serviço, e só esse id escapa da checagem "a conversa é deste número"; um
  `conversaId` vindo do cliente continua recusado. Limites: quem só tem a conta social e nenhum número não consegue criar;
  etiqueta da etapa não se aplica (não há chat de WhatsApp), nem as regras por evento e a IA, que olham mensagens do
  WhatsApp. O cartão mostra o nome e o id da conversa social.
- **Tela de atribuição:** em Redes Sociais > Contas, cada conta tem o bloco "Quem vê as conversas desta conta" (e-mail do
  usuário, que precisa ter conta no CRM; chips para retirar). Aparece só para o dono da conta e o SUPERADMIN. Retirar
  o acesso tira a conta da lista do STAFF na hora, mas não apaga os negócios que ele já criou (ficam com ele como
  responsável).
- **Fora desta etapa:** comentário, mídia, eco de mensagem enviada pelo app da
  Meta, nome e foto do contato, lista com filtro por canal e conta, negócio a partir de conversa social, tela de
  atribuição. **Não testado contra MySQL nem contra a Meta real.**

A e B corrigem o que você vê hoje. C é o alicerce do pipeline e do multicanal: o pipeline aponta para `Conversa`, então
**C vem antes de P1**. Se for preciso entregar algo ao cliente antes de C ficar pronta, P1 pode apontar para `Contact`
(WhatsApp) e migrar para `Conversa` depois, ao custo de uma migração de chave.
