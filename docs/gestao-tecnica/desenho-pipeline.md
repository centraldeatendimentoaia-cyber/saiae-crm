# Desenho: pipeline de negócios (kanban)

Estado: **proposta, nada implementado.** Referência de produto: pipeline do [wacrm](https://github.com/ArnasDon/wacrm)
(MIT). Foi lido o código do wacrm (migração `001`/`002`, `pipeline-board.tsx`, `deal-card.tsx`, `stage-sync.ts`);
**não** foi copiado código, só o modelo de dados e a ideia de tela.

## Problema

O Saiaê tem conversa, etiquetas, IA e funil de resultados, mas **não tem a entidade "negócio"**: nada diz em que etapa
de venda uma pessoa está, quanto vale, quem cuida ou por que se perdeu. O funil em `src/modules/resultados/funil.ts`
conta eventos importados (agenda/venda), não acompanha negócios em andamento.

## O que aproveitar do wacrm (e o que não)

| Ideia do wacrm | Decisão |
|---|---|
| Três tabelas: `pipelines`, `pipeline_stages`, `deals` | Aproveitar, com nomes em português e escopo por **sessão** |
| `deals.status` = `open`/`won`/`lost` | Aproveitar (`ABERTO`/`GANHO`/`PERDIDO`) e acrescentar motivo de perda |
| `deal.contact_id` + `conversation_id` | Só `contactId`: no Saiaê a conversa é `(sessionId, remoteJid)` e não tem tabela própria |
| Mover card = `update stage_id` | Aproveitar, mas gravar também um **histórico de movimentos** (o wacrm não grava; sem isso não há funil de conversão) |
| Ordem dos cards na coluna | O wacrm não guarda. Acrescentar `posicao` |
| RLS do Supabase | Não se aplica. O isolamento aqui é por `sessionId` + `SessionAccess` (ver etapa 2) |
| Cores por etapa, valor total por coluna, `@dnd-kit` com teclado | Aproveitar na tela |

## Modelo de dados (Prisma, só acréscimo)

Nomes em português, como `IaConversa` e `AutomationFlow`. Nenhum model existente é alterado, para o `db:push` ser aditivo
(como já se faz nos blocos "só acréscimo" do schema).

```prisma
enum StatusNegocio {
  ABERTO
  GANHO
  PERDIDO
}

/// Um funil por sessão (número). A sessão é a fronteira de isolamento, igual a Contact e Message.
model Pipeline {
  id        String   @id @default(cuid())
  sessionId String
  nome      String
  padrao    Boolean  @default(false) // o funil aberto por padrão na tela
  criadoEm  DateTime @default(now())

  session Session        @relation(fields: [sessionId], references: [id], onDelete: Cascade)
  etapas  PipelineEtapa[]
  negocios Negocio[]

  @@unique([sessionId, nome])
  @@index([sessionId])
}

model PipelineEtapa {
  id         String @id @default(cuid())
  pipelineId String
  nome       String
  posicao    Int
  cor        String @default("#3b82f6")
  /// Etapa terminal opcional: cair nela fecha o negócio como GANHO ou PERDIDO.
  fecha      StatusNegocio?
  /// Etiqueta de estado ligada à etapa (P3). Sem relação Prisma para não alterar `Label`; validada no servidor
  /// (mesma sessão) ao salvar.
  etiquetaId String?

  pipeline Pipeline  @relation(fields: [pipelineId], references: [id], onDelete: Cascade)
  negocios Negocio[]

  @@index([pipelineId, posicao])
}

model Negocio {
  id                String         @id @default(cuid())
  sessionId         String // redundante com pipeline.sessionId, de propósito: filtro e índice sem join
  pipelineId        String
  etapaId           String
  contactId         String?        // SetNull: apagar o contato não apaga o histórico do negócio
  titulo            String
  valorCentavos     Int            @default(0) // inteiro, como ResultEvent.valorCentavos (sem Decimal/float)
  status            StatusNegocio  @default(ABERTO)
  motivoPerda       String?
  responsavelId     String?        // User.id; null = sem dono
  previsaoFechamento DateTime?
  fechadoEm         DateTime?
  posicao           Int            @default(0) // ordem do card dentro da etapa
  origem            String         @default("manual") // manual | ia | automacao | importacao
  notas             String?        @db.Text
  criadoEm          DateTime       @default(now())
  atualizadoEm      DateTime       @updatedAt

  pipeline  Pipeline       @relation(fields: [pipelineId], references: [id], onDelete: Cascade)
  etapa     PipelineEtapa  @relation(fields: [etapaId], references: [id])
  contact   Contact?       @relation(fields: [contactId], references: [id], onDelete: SetNull)
  historico NegocioMovimento[]

  @@index([sessionId, pipelineId, etapaId, posicao])
  @@index([sessionId, contactId])
  @@index([sessionId, status])
}

/// Cada mudança de etapa/status. Alimenta o funil de conversão e a auditoria ("quem moveu").
model NegocioMovimento {
  id          String   @id @default(cuid())
  negocioId   String
  deEtapaId   String?
  paraEtapaId String
  ator        String // usuario:<id> | ia | automacao:<fluxoId> | sistema
  criadoEm    DateTime @default(now())

  negocio Negocio @relation(fields: [negocioId], references: [id], onDelete: Cascade)

  @@index([negocioId, criadoEm])
}
```

Relações inversas a acrescentar em `Session` (`pipelines Pipeline[]`) e `Contact` (`negocios Negocio[]`). É a única edição
em models existentes e é só uma linha de relação em cada, sem coluna nova.

Observações:

- `Pipeline.sessionId` referencia `Session.id` (cuid), igual a `Contact`. Já `ResultEvent` e `AgenteConfig` usam o
  `sessionId` do Baileys (string). **Decidir antes de implementar qual dos dois usar**; recomendo o `Session.id` com FK,
  porque dá `onDelete: Cascade` de graça.
- Valor em centavos inteiros, igual a `ResultEvent`, para evitar `Decimal` no Prisma/MySQL e erro de ponto flutuante.
- Etapas padrão ao criar o funil: Novo contato, Em conversa, Proposta, Negociação, Ganho (`fecha: GANHO`), Perdido
  (`fecha: PERDIDO`).

## Regras de negócio

1. Mover para etapa com `fecha` define `status`, `fechadoEm` e (se perdido) exige `motivoPerda`. Mover de volta para uma
   etapa sem `fecha` reabre o negócio.
2. Mover um negócio **nunca envia mensagem de WhatsApp.** Qualquer envio por mudança de etapa é uma automação explícita,
   ligada pelo dono (fora do escopo de P3, que só troca estado e etiqueta). Isso segue a regra do AGENTS.md sobre mensagens reais.
3. Um contato pode ter vários negócios, mas só **um aberto por funil** (índice lógico validado na criação), para o card
   não duplicar quando o cliente volta a escrever.
4. Contato com `@lid` e telefone: o negócio aponta para o `Contact` que existir; a deduplicação de `jid`/`lid` já é um
   problema conhecido do modelo atual (`remoteJidAlt`). Não resolver aqui, mas **testar** que duas identidades do mesmo
   contato não geram dois negócios abertos.
5. Todo acesso passa pela checagem de sessão já usada nas rotas (`src/lib/api-auth.ts`, `SessionAccess`). Trocar o
   `sessionId` na URL por outro que o usuário não vê tem de dar 403/404, com teste no estilo de
   `isolamento-sessao.test.ts`.

## API

Rotas novas, mesmo padrão de `src/app/api/<recurso>/[sessionId]`, corpo validado com Zod:

| Método | Rota | Para quê |
|---|---|---|
| `GET`/`POST` | `/api/pipelines/[sessionId]` | listar (com etapas) e criar funil |
| `PATCH`/`DELETE` | `/api/pipelines/[sessionId]/[id]` | renomear, reordenar etapas, apagar (só vazio) |
| `GET`/`POST` | `/api/negocios/[sessionId]` | listar por funil/etapa/responsável/status; criar |
| `PATCH` | `/api/negocios/[sessionId]/[id]` | editar campos |
| `POST` | `/api/negocios/[sessionId]/[id]/mover` | `{ etapaId, posicao, motivoPerda? }`, grava `NegocioMovimento` |

Lógica pura em `src/modules/pipeline/` (testável sem banco), como `resultados/funil.ts`:
`mover.ts` (regras 1 e 3), `ordenar.ts` (reposicionar cards e reconciliar etapas, inspirado em `stage-sync.ts`),
`conversao.ts` (funil de conversão a partir de `NegocioMovimento`).

## Tela

Rota `src/app/dashboard/pipeline/page.tsx`, item novo no menu do dashboard.

- Colunas por etapa com cor, contagem e **valor total** no topo; card com título, contato (nome/telefone), valor,
  responsável, previsão e selo ganho/perdido.
- Arrastar para mover (otimista, desfaz se a API falhar), com suporte a teclado.
- Clique no card abre o painel do negócio com **atalho para a conversa** (`/dashboard/inbox` com o contato) e o
  histórico de movimentos.
- Botão "Criar negócio" também dentro da conversa e na lista de contatos.
- Filtros: responsável, status, período. Configuração do funil: renomear, reordenar, cor, etapa terminal.
- `@dnd-kit/core` **não está** no `package.json`: é dependência nova (aprovar antes). Alternativa sem dependência: HTML5
  drag and drop, com pior acessibilidade.

## Fases

Ordem global (inclui as correções da aba de conversas) em [varredura-conversas.md](varredura-conversas.md): A, B, C
(conversa unificada), depois as fases abaixo, e o multicanal por último. Prioridade do dono: entregar resultado (cliente
agendado/fechado) com etiquetas que mostram o estado sozinhas.

| Fase | Entrega | Risco |
|---|---|---|
| P1 | Schema + `src/modules/pipeline` + rotas + testes (isolamento, mover, ordenar, visão `STAFF`) | baixo; só acréscimo |
| P2 | Tela do kanban + criar negócio a partir da conversa/contato | médio; UI e dependência nova |
| P3 | **Estados e etiquetas automáticos** (seção abaixo) | médio; escreve etiquetas e move cards sozinho, por isso cada regra liga por sessão |
| P4 | **Relatório de resultado** para o cliente (seção abaixo) e métricas: conversão por etapa, tempo por etapa, valor ganho, perdas por motivo | baixo; só leitura |
| P5 | IA cria/sugere negócio (decisão 3), flag por sessão desligada por padrão | alto; mexe na IA |

### P3: estados e etiquetas automáticos

Objetivo: olhar a lista de conversas e saber em que estado cada cliente está, sem ninguém etiquetar à mão.

- **Etapa <-> etiqueta.** Cada `PipelineEtapa` pode ter uma `Label` ligada (campo novo `etiquetaId`, opcional). Ao mover o
  negócio, a etiqueta da etapa antiga sai e a da nova entra no chat (`ChatLabel`), **sem tocar nas outras etiquetas** do
  contato (as de interesse da IA, por exemplo). Só mexe em etiquetas que estão ligadas a alguma etapa.
- **Sentido inverso.** Trocar a etiqueta de estado à mão na conversa move o negócio. Para não entrar em laço, toda troca
  grava o `ator` no `NegocioMovimento` e a sincronização ignora mudanças que ela mesma originou.
- **Regras por evento**, cada uma com chave liga/desliga por sessão e `ator = "regra:<nome>"` no histórico:

  | Evento | Estado destino | Origem do dado |
  |---|---|---|
  | Contato novo escreve | Novo contato | mensagem recebida (cria o negócio se não houver aberto) |
  | Cliente responde depois de nós | Em conversa | mensagem recebida |
  | Agendamento solicitado/confirmado | Agendado | `ResultEvent` (importação da agenda) ou ação manual |
  | Comparecimento ou venda | Fechado (ganho) | `ResultEvent` ou ação manual |
  | Sem resposta por N dias | Perdido, motivo "sem resposta" | tempo; **só sugere** até o dono ligar |

- **Só avança, nunca volta sozinho.** Uma regra só move para uma etapa de posição maior. Voltar é decisão de pessoa.
- **Nunca envia mensagem.** Regras trocam estado e etiqueta; qualquer aviso ao cliente continua sendo automação explícita.
- **Etiquetas padrão por funil:** criadas junto com as etapas padrão, com as mesmas cores do kanban.
- **Teste:** cada regra com caso positivo, caso "já estava adiante" e caso de duas identidades (telefone e `@lid`).

### P4: relatório de resultado

Objetivo: mostrar ao cliente "chegaram X, agendaram Y, fecharam Z" com números defensáveis.

- Página `/dashboard/resultados` estendida (ou aba "Pipeline"), com período, funil por etapa, agendados, fechados, valor
  ganho e perdas por motivo.
- **Confiança explícita**, como o painel atual: o que veio de ação humana no pipeline ou de `ResultEvent` confirmado
  conta como `confirmado`; o que foi inferido por regra automática aparece separado como `inferido`. Nunca um total sem
  rótulo.
- Exportação em CSV (já existe `resultados/csv.ts`) e versão para imprimir/PDF para enviar ao cliente.
- Ganho no pipeline passa a gerar `ResultEvent` do tipo `venda` (idempotente por `dedupKey`). **Decisão pendente:** o campo
  `fonte` hoje só prevê `importacao_csv`/`importacao_json`; criar a fonte `pipeline`.
- Relatório por `userId`/sessão, respeitando a regra de `STAFF` (vê só o dele; o relatório do cliente é do dono).

### Pontos a verificar antes de P3 e P5

Os gatilhos atuais de `src/modules/automacoes/gatilhos` são de Instagram/Messenger (`dm_palavra_chave`, `dm_qualquer`,
`comentario_post`); é preciso confirmar onde ficam os eventos de WhatsApp antes de ligar regras a eles. As regras de P3
podem ficar fora do motor de automações (chamadas direto do `process-message`), o que é mais simples e mais testável.
`ResultEvent` exige `dedupKey` e `confianca`.

## Fora de escopo

Orçamentos, faturas e pagamentos (o AgenticCRM tem; aqui a venda continua vindo da comanda/agenda), múltiplas moedas,
campos personalizados do negócio, e qualquer mudança no comportamento da IA sem flag.

## Andamento

- **P1 implementada, desligada (`PIPELINE_ATIVO`):** schema (`Pipeline`, `PipelineEtapa`, `Negocio`, `NegocioMovimento`,
  `StatusNegocio`), `src/modules/pipeline` (tipos Zod, regras puras, serviço, armazenamento Prisma) e as rotas
  `/api/pipelines/[sessionId]`, `/api/pipelines/[sessionId]/[id]`, `/api/negocios/[sessionId]`,
  `/api/negocios/[sessionId]/[id]` e `/api/negocios/[sessionId]/[id]/mover`.
- Diferenças em relação ao desenho acima, de propósito:
  - O negócio aponta para `Conversa` (`conversaId`, `SetNull`), **não** para `Contact`, como combinado na fase C.
  - `responsavelId` tem FK para `User` (`SetNull`).
  - Etapas padrão: Novo contato, Em conversa, Agendado, Proposta, Ganho, Perdido (Agendado no lugar de Negociação, por
    causa do uso diário: cliente agendado e fechado).
  - **Quem vê tudo** é o dono do número e o SUPERADMIN. Qualquer outro com acesso (STAFF, ou um OWNER de outra conta com
    acesso compartilhado) só vê e mexe nos negócios em que é o responsável. Negócio de outra pessoa responde 404, igual a
    um que não existe. Quem não vê tudo não cria nem edita funil e não troca o responsável.
  - "Um negócio aberto por conversa e funil" é checado antes de gravar. Não há índice único no banco (o MySQL não tem
    índice parcial), então duas requisições simultâneas ainda podem criar dois; baixo risco, a corrigir se aparecer.
  - Mover só dentro do mesmo funil; a ordem dos cards é regravada na coluna de destino a cada movimento.
  - Todo movimento grava `NegocioMovimento` com o autor (`usuario:<id>`); a criação grava o primeiro registro.
- **Não coberto por teste contra banco real:** o armazenamento Prisma (`armazenamento.ts`). O serviço e as rotas foram
  testados com um armazenamento em memória que filtra por sessão como o real; as consultas Prisma repetem `sessionId` em
  todo `where`, mas isso só se confirma com `db:push` num banco de teste.
- **P2 implementada, também atrás de `PIPELINE_ATIVO`:** tela `/dashboard/pipeline` (item "Pipeline" no menu, grupo
  Mensagens) com quadro kanban em `@dnd-kit/core`. Soltar sobre uma coluna manda o cartão para o fim; soltar sobre um
  cartão coloca antes dele. O movimento aparece na hora e volta atrás se o servidor recusar. Soltar em etapa de perda
  pede o motivo. Dá para arrastar pelo teclado (Espaço e setas). Sem funil, a tela oferece "Criar funil padrão" (só o dono
  consegue; os demais recebem 403). Com a flag desligada a tela mostra um aviso, não quebra.
  - Lógica do quadro sem React em `src/modules/pipeline/quadro.ts` (com testes); componentes em `src/components/pipeline`.
  - O cabeçalho do chat ganhou "Criar negócio" (não aparece em grupos nem com a flag desligada). A API aceita
    `conversaChave` (jid do chat) no lugar de `conversaId`; se a conversa ainda não foi gravada em `Conversa`, responde 400.
  - A listagem de negócios devolve `contato` (`chave` e nome) para o cartão mostrar quem é o cliente.
  - Fora do escopo da P2: escolher responsável na tela, editar etapas do funil pela interface (a API já permite) e filtros.
  - A tela não foi aberta num navegador com banco: foi verificada por tipos, lint e testes da lógica pura.
- **P3, parte 1 (etapa para etiqueta), atrás de `PIPELINE_ATIVO`:** a etiqueta da etapa acompanha o negócio no chat.
  - Criar o funil já cria uma etiqueta por etapa (`<funil> · <etapa>`, cor da etapa), reaproveitando pelo nome se existir.
  - Criar ou mover um negócio com conversa tira do chat só as etiquetas das etapas **do mesmo funil** e põe a da nova
    etapa. Etiquetas de interesse, da IA e de outros funis não são tocadas.
  - Ligar ou trocar a etiqueta de uma etapa ao editar o funil atualiza os negócios abertos que já estão nela. A etiqueta
    precisa ser do mesmo número e não pode repetir em duas etapas do funil (400).
  - Se a conversa tem **outro negócio aberto** no mesmo funil, mexer num negócio antigo não troca a etiqueta (o aberto manda).
  - Falha ao gravar a etiqueta não desfaz o movimento: vira aviso no log, porque a etiqueta é um espelho.
  - `Label.sessionId` guarda o nome Baileys da sessão (não o cuid), por isso o contexto do serviço ganhou `sessaoNome`.
    A etiqueta é gravada só no banco, como as demais rotas de etiqueta (não é enviada ao WhatsApp).
  - Etapas de funis criados antes desta parte ficam sem etiqueta até alguém ligar uma pela edição do funil.
- **P3, parte 2 (regras por evento), atrás de `PIPELINE_ATIVO` e de uma chave por regra e por número** (tabela nova
  `PipelineRegras`, tudo desligado; botão "Regras automáticas" na tela do pipeline, só para o dono; `GET/PUT
  /api/pipelines/[sessionId]/regras`). Coluna nova `PipelineEtapa.gatilho` (`conversa` ou `agendado`) diz qual etapa cada
  regra procura; o funil padrão já nasce com "Em conversa" e "Agendado" marcadas. Só olham o **funil padrão** do número.

  | Regra | Quando | O que faz |
  |---|---|---|
  | `contatoNovo` | mensagem recebida ao vivo, em conversa sem nenhum negócio (nem fechado) neste funil | cria o negócio na etapa de entrada, origem `regra:contato_novo`, sem responsável |
  | `clienteRespondeu` | mensagem recebida ao vivo, negócio aberto ainda na etapa de entrada, e já havíamos enviado algo antes | move para a etapa com gatilho `conversa` |
  | `agendamento` | importação de resultados com `agendamento_solicitado` ou `agendamento_confirmado` | move o negócio aberto do contato para a etapa com gatilho `agendado` |
  | `venda` | importação com `comparecimento` ou `venda` | move para a primeira etapa de ganho (fecha como GANHO) |

  - Só **avançam** (etapa de posição maior) e só negócio **aberto**; nunca voltam, nunca marcam perdido, nunca enviam
    mensagem, e não criam negócio a partir de importação. O histórico grava `regra:<nome>` e a etiqueta acompanha.
  - Grupos, mensagens enviadas por nós e histórico sincronizado são ignorados. Mensagens simultâneas da mesma conversa
    são enfileiradas, para o contato novo não gerar dois negócios.
  - Ligações: `process-message.ts` (depois de gravar o resumo da conversa) e a rota de importação de resultados;
    ambas só chamam `gancho.ts`, que nunca lança e não toca no banco com a flag desligada.
  - `ResultEvent` hoje só nasce por importação; quando a agenda ou o caixa gravarem eventos direto, basta chamar
    `aplicarResultadosSegura` no mesmo ponto.
  - **Ainda falta da P3:** "sem resposta por N dias" (só sugere; precisa de lugar para as sugestões) e o sentido inverso
    (trocar a etiqueta à mão na conversa move o negócio).
  - Não testado contra banco real: as consultas novas do armazenamento (`regras`, `negociosDaConversa`, `enviouAntes`).
    O `db:push` agora cria também `PipelineRegras` e a coluna `gatilho`.
- **P4 implementada, atrás de `PIPELINE_ATIVO`:** relatório do pipeline em `/dashboard/pipeline/relatorio` (botão
  "Relatório" na tela do pipeline), `GET /api/pipelines/[sessionId]/relatorio?de=&ate=[&pipelineId=][&formato=csv]`.
  - **Números do período:** chegaram (negócios criados), agendaram (entraram na etapa com gatilho `agendado`), fecharam
    (ganhos) com valor ganho, perdidos por motivo (sem diferenciar maiúsculas), mediana de dias até ganhar e, como foto
    de hoje, negócios e valor em aberto por etapa. São **eventos do período, não coorte**: por isso não há percentual de
    conversão (quem chegou antes e fechou agora conta em "fecharam").
  - **Confiança explícita em cada número:** ação de pessoa no pipeline (`usuario:<id>`) é `confirmado`; regra automática
    (`regra:<nome>`) é `inferido`; qualquer outro autor é `desconhecido`. A tela e o CSV sempre mostram as três colunas.
  - Funil sem etapa com gatilho `agendado`: "Agendaram" aparece como **não configurado**, não como zero.
  - **Visão:** quem não é o dono do número vê só os números dos próprios negócios e a tela avisa. Sem nome, telefone nem
    texto de mensagem na resposta.
  - **Entrega ao cliente:** exportar CSV (`;` e BOM, colunas de confiança separadas) e "Imprimir ou salvar em PDF"
    (a tela esconde os controles na impressão).
  - **Decisão pendente resolvida:** ganho feito **por pessoa** no pipeline passa a gravar um `ResultEvent` de venda
    (`fonte = "pipeline"`, `confianca = confirmado`, `dedupKey = venda:pipeline:<negócio>`, valor do negócio, idempotente);
    tirar o negócio do ganho remove o evento. Ganho por regra não grava (a regra já parte de um evento que existe), e
    negócio sem conversa não grava. Falha ao espelhar só gera aviso. O painel de Resultados passa a contar essas vendas
    (a leitura trata `pipeline` como fonte conferida, não como "importação antiga").
  - **Fora desta entrega:** relatório com origem (anúncio, campanha) por negócio e tempo médio por etapa.
  - Não testado contra banco real: `negociosParaRelatorio`, `registrarVenda` e `removerVenda`.
- **P5 implementada, atrás de `PIPELINE_ATIVO` e do modo da IA por número** (`PipelineRegras.ia`: `desligado` padrão,
  `sugerir`, `criar`; seletor "Atendente de IA" em "Regras automáticas", só o dono). Tabela nova `SugestaoNegocio`.
  - **Sinais que a IA dá hoje:** etiquetar um interesse (ferramenta `etiquetar` do motor novo) e registrar uma venda
    (`registrar_venda`). Ambos passam por `aplicarSinalIASegura`, chamada em `atendente/integracao.ts`, que nunca lança nem
    atrasa a resposta. **O agente legado do salão (`agente.ts`, `AGENTE_SESSOES_LEGADO`) não foi ligado**: só o motor novo.
  - **`sugerir`:** grava uma sugestão **fora do quadro** (não polui o kanban, o relatório nem a regra de um aberto por
    conversa). O dono vê "Sugestões da IA (n)" na tela do pipeline: **Criar negócio** cria o cartão na entrada do funil
    padrão (origem `ia_sugestao`, autor = quem aceitou, então conta como confirmado); **Recusar** guarda a decisão e a IA
    espera 7 dias para essa conversa. Duas pessoas aceitando juntas: só a primeira vence; se a criação falhar, a
    sugestão volta a pendente. Isto substitui a ideia inicial de "card com origem `ia_sugestao` numa coluna Sugestões".
  - **`criar`:** cria o negócio na entrada (origem `ia`, autor `ia`, sem responsável, valor e nota do que a IA percebeu).
    No relatório conta como **desconhecido**, porque quem agiu foi a IA, não uma pessoa.
  - **O que a IA nunca faz:** mover etapa, fechar, perder ou enviar mensagem. Não duplica: conversa com negócio aberto
    no funil padrão é ignorada (fechado não impede). Grupos e conversas ainda não registradas em `Conversa` são ignorados.
    Sinais simultâneos da mesma conversa são enfileirados.
  - **Só o dono** lista e decide sugestões (negócio sem responsável é dele, como os de regra).
  - Não testado contra banco real: as consultas de sugestão no armazenamento. O `db:push` cria também `SugestaoNegocio`
    e a coluna `ia`. Também não foi exercitado com uma conversa de IA de verdade.

## Decisões do dono

1. **Funil por número**, como proposto.
2. **`STAFF` vê só os negócios dele** (`responsavelId` = o próprio usuário). `OWNER`/`SUPERADMIN` veem todos da sessão.
   Consequência: negócio sem responsável fica visível só para o dono; a criação por `STAFF` já nasce com ele como
   responsável. Todo filtro de listagem e a rota de mover aplicam essa regra no servidor, com teste.
3. **A IA pode os dois**: criar negócio sozinha e sugerir card para confirmação. Precisa de uma flag por sessão com três
   modos (`desligado` padrão, `sugerir`, `criar`). Em `sugerir` o card nasce com `origem = "ia_sugestao"` e fica numa
   área "Sugestões" até alguém aceitar. Entra na fase P5, atrás de flag.
4. **`@dnd-kit/core` aprovado.**

Dependência registrada em [varredura-conversas.md](varredura-conversas.md): o pipeline deve apontar para a conversa
unificada (`Conversa`), não só para `Contact`, para funcionar também com Instagram e Messenger.
