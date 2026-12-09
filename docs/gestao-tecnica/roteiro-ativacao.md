# Roteiro de ativação: conversas, pipeline e caixa social

Tudo o que foi feito nas fases A a D e P1 a P5 está no código, **desligado por padrão**. Este roteiro liga por etapas, num
ambiente de teste primeiro. Regras de ouro: uma flag por vez, conferir antes de seguir, nunca mensagem real de teste
(usar número e conta de teste) e `db:push` só em banco que você autorizou.

Estado de referência: commits locais até `dcfa108`, não publicados. Código, testes (unitários, com banco simulado) e
tipos passam; **nenhuma tela foi aberta, nenhuma consulta rodou em MySQL real e nada foi testado com a Meta**.

## Flags e o que cada uma liga

| Flag (só vale a string `true`) | Liga | Depende de |
|---|---|---|
| `CONVERSAS_LISTA_UNIFICADA` | lista de conversas lida da tabela `Conversa` | `db:push` + `conversas:copiar` |
| `PIPELINE_ATIVO` | funis, negócios, regras, sugestões da IA, relatório | `db:push` |
| `RESULTADOS_ENABLED` | resultados e origem (já existia) | nada novo |
| `CONVERSAS_SOCIAL` | grava DMs de Instagram/Messenger e libera a caixa social | `db:push`, `SOCIAL_WEBHOOK_VERIFY_TOKEN`, `SOCIAL_META_APP_SECRET` |

Sem as flags, as correções das fases A e B (prévia, não lidas, reconexão, filtros) já valem assim que o código sobe.
`UNREAD_BASELINE` (padrão `2026-10-06T00:00:00Z`) define a partir de quando mensagens antigas contam como lidas: ajuste
para a data de entrada em produção antes de subir, ou conversas antigas aparecem como não lidas.

## Etapa 0: ambiente de teste

1. Banco MySQL de teste, cópia ou vazio, **nunca o de produção**. Aponte `DATABASE_URL` para ele.
2. Pelo menos uma sessão de WhatsApp de teste (número que não é de cliente). Para a caixa social: uma conta Instagram ou
   Página de teste ligada em Redes Sociais > Contas.
3. Confirme o destino: `echo` da `DATABASE_URL` sem expor a senha (host e nome do banco) antes de qualquer comando abaixo.

## Etapa 1: schema

```powershell
npm run db:push
```

Só acrescenta tabelas e colunas (`Conversa`, `ConversaMensagem`, `SocialAccountAccess`, tabelas do pipeline,
`PipelineRegras`, `SugestaoNegocio`, colunas `gatilho` e `ia`). Confira no log do Prisma que **nenhuma coluna ou tabela
existente será apagada**; se aparecer aviso de perda de dados, pare. Conferir: app sobe normalmente com as flags ainda
desligadas e o WhatsApp continua recebendo e enviando.

## Etapa 2: lista de conversas unificada (WhatsApp)

1. Simulação, por sessão (usa o ID da sessão do Baileys):
   ```powershell
   npx tsx scripts/copiar-conversas.ts --sessao <idDaSessao>
   ```
   Compare "lidas" com o número de conversas que você vê hoje na tela.
2. Gravar (confira o banco mostrado no cabeçalho do script antes):
   ```powershell
   npx tsx scripts/copiar-conversas.ts --sessao <idDaSessao> --aplicar --confirmo-ambiente
   ```
   É idempotente: pode repetir. Repita por sessão.
3. Ligue `CONVERSAS_LISTA_UNIFICADA=true` e reinicie.
4. Conferir na tela: ordem por última mensagem, prévias, contador de não lidas, filtros Todas/Não lidas/Clientes/Grupos,
   "Carregar mais", chegada de mensagem nova ao vivo, abrir conversa zera a não lida, conversa por LID e por telefone
   aparece uma vez só.
5. **Desligar**: `CONVERSAS_LISTA_UNIFICADA=false` e reiniciar. A lista volta a ler `Message`; a tabela `Conversa`
   pode ficar (continua sendo gravada).

## Etapa 3: pipeline

1. Ligue `PIPELINE_ATIVO=true` e reinicie.
2. Em Pipeline, como dono, crie um funil: nascem as etapas padrão e as etiquetas `<funil> · <etapa>`.
3. Conferir: criar negócio pelo botão do chat; arrastar entre etapas (a etiqueta do chat troca); mover para Perdido
   pede motivo; mover para Ganho como pessoa gera uma venda em Resultados; recarregar mantém a ordem.
4. Isolamento: entre como STAFF com acesso só ao número de teste. Ele deve ver apenas negócios dos quais é o
   responsável, e não deve conseguir abrir negócio de outra pessoa nem de outro número (resposta 404).
5. Regras automáticas (botão Regras, tudo desligado por padrão): ligue uma por vez, `contatoNovo` primeiro. Mande uma
   mensagem DE um número de teste PARA a sessão de teste e veja o negócio nascer. As regras só avançam, nunca
   voltam nem marcam perdido.
6. Relatório (`/dashboard/pipeline/relatorio`): período, totais, confirmado versus inferido, CSV e impressão.
7. Atendente de IA ("Atendente de IA" em Regras): comece em `sugerir`. Só vale se a atendente neutra estiver ativa na
   sessão; o agente legado não está ligado. Aceitar e recusar sugestões fica só com o dono.
8. **Desligar**: `PIPELINE_ATIVO=false`. As rotas respondem 404 e a tela mostra "não está ativado". Os dados ficam.

## Etapa 4: caixa de Instagram e Messenger

1. No app da Meta (conta de **teste**), o webhook deve apontar para `/api/social/webhook` com o mesmo
   `SOCIAL_WEBHOOK_VERIFY_TOKEN` e o `SOCIAL_META_APP_SECRET` do `.env`. Sem eles o webhook responde 403/503.
2. Ligue `CONVERSAS_SOCIAL=true` e reinicie.
3. Em Redes Sociais > Contas, atribua a conta a um STAFF de teste (bloco "Quem vê as conversas desta conta").
4. Mande uma DM para a conta de teste de OUTRA conta pessoal de teste. Conferir em "Instagram e Messenger": a conversa
   aparece, com não lida e "dá para responder até…". Reenvio do mesmo evento pela Meta não duplica.
5. Responder pela tela: a mensagem chega no celular de teste. Teste também: janela fechada (campo some), resposta de
   quem mandou "SAIR" (recusada) e texto acima do limite (1000 bytes no Instagram).
6. STAFF sem atribuição não vê nada; com atribuição vê só aquela conta. Retire a atribuição e confirme que some.
7. "Criar negócio" na conversa: entra no funil do número selecionado no painel.
8. **Desligar**: `CONVERSAS_SOCIAL=false`. O webhook para de gravar (as automações seguem normais) e as rotas
   respondem 404.

## Antes de publicar para clientes

- Rodar `npx prisma generate && npm run typecheck && npm test` no commit que vai subir.
- Combinar a ordem: `db:push` em produção (com backup do banco), depois o deploy, depois **uma flag por dia**, na ordem
  das etapas acima, começando por um único número piloto.
- Ajustar `UNREAD_BASELINE` para a data da virada.
- Definir quem acompanha o log nas primeiras horas: procure por `Conversas`, `Pipeline` e `SocialWebhook` (avisos
  de falha ao registrar aparecem no máximo uma vez por minuto).

## Limites conhecidos (não são bloqueio, mas conheça)

- Sem teste em MySQL real: as consultas SQL novas (lista, não lidas, relatório) só têm teste nas partes puras.
- Paginação por horário pode pular conversas do mesmo segundo.
- Não há índice único no banco para "um negócio aberto por conversa e funil"; uma fila em memória reduz o risco.
- A conversa social fica numa tela à parte, não dentro da lista do WhatsApp.
- Faltam comentários, mídia, nome e foto do contato e mensagens enviadas pelo app da Meta na caixa social.
- O agente legado (`AGENTE_SESSOES_LEGADO`) não alimenta o pipeline.
