# Etapa 2: isolamento do treino e das conversas por empresa

Base: `7614745` (`main`). Branch: `feat/plano-etapa2-isolamento`. Nada desta etapa foi publicado.

## Problema confirmado no treino

Uma sessão sem treino publicado, ou com falha na primeira carga, respondia pelo atendente antigo, com a persona e a base
de conhecimento do salão Lavi. O lembrete automático usava o texto do salão. Uma publicação que deixasse de ser válida
também caía nesse caminho, mesmo depois de ter sido carregada com sucesso.

## Comportamento novo

| Situação | Sessão comercial (padrão) | Sessão em `AGENTE_SESSOES_LEGADO` |
|---|---|---|
| Treino publicado | Responde pelo treino da própria sessão | Igual |
| Falha ou publicação inválida, com versão já carregada | Usa a última versão válida da própria sessão | Igual |
| Sem treino disponível | IA não responde; avisa a equipe, pausa a conversa e etiqueta | Atendente antigo, como antes |
| Sem treino e o aviso falha | IA não responde; etiqueta; não pausa | Não se aplica |
| Lembrete automático sem treino | Não envia | Texto antigo |
| Ligar a IA | Exige treino publicado e grupo ou e-mail | Exige grupo ou e-mail e link |
| Número do bot de pedidos (barraca) | A IA não atua, como antes | Igual |

Sinais verificáveis da parada: aviso "Atendente sem treino publicado válido" no grupo ou e-mail, etiqueta de aguardando
resposta e log de erro `IA parada na sessão <id>`.

A última versão válida fica só em memória. Depois de reiniciar o servidor, uma publicação quebrada para a IA.

O link de agendamento deixou de ser exigido na sessão comercial porque o atendente com treino não lê
`AgenteConfig.linkAgendamento`: o desfecho (link ou pessoa) e o link vêm do treino publicado.

## Isolamento entre empresas

`src/app/api/isolamento-sessoes.test.ts` chama todo método de toda rota com `[sessionId]`, com a autorização real, nos
dois sentidos entre as empresas A e B e pelo identificador interno. Nenhuma rota leu dado ou usou o WhatsApp da empresa
alheia. Não houve correção de código neste item.

Limite do teste: a validação de entrada é simulada para que a checagem de acesso seja alcançada, e o banco é falso.

Conferidos por leitura do código: registros de outra empresa usados com a própria sessão (respostas automáticas,
agendamentos, webhooks, histórico de disparos, etiquetas, download de mídia) e arquivos em `/api/media`. O canal em tempo
real já tinha teste entre duas sessões (`src/server/socket.test.ts`). A publicação do treino continua restrita ao
superadministrador.

## Estado da produção (consulta somente leitura em 07/12/2026)

- Nenhuma sessão está com a IA ligada. A publicação desta etapa não muda respostas no momento.
- A sessão `1` tem treino publicado (versão 1).
- A sessão `ATENDENTEIA` não tem treino. Para ligá-la, publique um treino ou inclua-a em `AGENTE_SESSOES_LEGADO`.
- A sessão `saiae-a6ca…` é do bot de pedidos.

## Validação

```bash
npx tsc --noEmit
npx vitest run
```

Resultado: `tsc` sem erros; 2598 de 2602 testes passaram. As 4 falhas são de
`src/modules/automacoes/deps-reais.test.ts` e já existiam antes da Etapa 1.

Teste manual ainda não feito: com um número de teste autorizado, ligar a IA em uma sessão com treino, conversar, e
conferir o aviso no grupo.

## Reversão

Não há mudança de esquema. Reverta os commits da branch ou volte ao deploy anterior no Railway. Para devolver o
comportamento antigo a uma sessão sem reverter código, inclua o identificador dela em `AGENTE_SESSOES_LEGADO`.

## Pendências

| Pendência | Impacto |
|---|---|
| Decidir se a sessão `1` entra em `AGENTE_SESSOES_LEGADO` | Fora da lista, uma falha do treino publicado logo após um reinício para a IA em vez de usar o atendente antigo |
| A tela do agente ainda mostra o campo de link e a base do salão para toda sessão | Pode confundir a implantação de um cliente novo (Etapa 4) |
| A lista de `/api/media` não inclui sessões compartilhadas | A equipe convidada não vê a galeria; não há vazamento |
| Depois de publicar o treino que faltava, a conversa parada continua pausada pelo prazo configurado | A equipe responde ou usa `#lavinia` para devolver a IA |
