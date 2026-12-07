# Etapa 1: proteger comanda e agenda

Data: 07/12/2026. Branch: `feat/plano-etapa1-integracoes`. Commit-base: `c6b728b`.

## Versão em produção

- `c6b728b` é o último push para `main` e foi publicado no Railway (deploy `03ec139c`, `SUCCESS`).
- O plano cita `7f0ffbf` como referência. Entre os dois há um commit: limite do pool do Prisma e liberação do socket antigo na reconexão.
- No mesmo dia o MySQL de produção passou a rodar com `max_connections=50` e `innodb_buffer_pool_size=256M`.

## Fluxos rastreados

### Comanda para o WhatsApp

Código da origem: repositório `SAIAE-APP/saiae-app`, **sem acesso nesta etapa**. O que está abaixo é o lado do CRM.

| Fluxo | Rota (`/api/integracao/comanda/v1/…`) | Autenticação | Sessão | Envio | Repetição | Desconexão |
|---|---|---|---|---|---|---|
| Aviso de pedido (Baileys) | `eventos` | HMAC por barraca ou de plataforma, janela de 5 min | `BarracaSessao` mais antiga da barraca | `aviso-worker.ts` chama `provider.sendText` | Chave única `(barraca, pedido, tipo)` em `AvisoPedido`; sobrevive a reinício | Espera até a validade e vira `pulado_desconectado` |
| Aviso de pedido (Cloud API) | `eventos` | idem | `WHATSAPP_CLOUD_SESSION_ID` / mapa por barraca | `order-notifier.ts` chama `sendTemplate` | **Só em memória**: depois de um reinício pode repetir | Sem retentativa: o aviso se perde |
| Código de verificação | `codigo-verificacao` | HMAC de plataforma própria | primeira sessão Cloud | template de autenticação | Em memória (10 min); repetição envia o mesmo código | 503, nunca cai para o Baileys |
| Campanhas | `whatsapp-disparos` | HMAC `COMANDA_WHATSAPP_SEGREDO` | sessão da barraca | `disparos/worker.ts` | `requestId` único no banco | Adia; no fim da validade vira `pulado_desconectado` |
| Conexão do WhatsApp | `whatsapp-conexao` | HMAC `COMANDA_WHATSAPP_SEGREDO` | sessão da barraca | não envia | ação idempotente no vínculo | responde o estado atual |
| Estado da sessão (CRM para a Comanda) | `COMANDA_WHATSAPP_EVENTO_URL` | HMAC de plataforma | sessão vinculada à barraca | POST com 3 tentativas | `request_id` novo por aviso | melhor esforço |

Resposta ao evento: 200 (aceito, duplicado ou sequência antiga), 4xx para assinatura ou contrato inválido, 503 quando o banco falha ao registrar (a Comanda reenvia).

### Agenda do salão para o WhatsApp

Código da origem: **não localizado nem acessível**. A integração foi identificada pelos logs HTTP de produção (cliente `node`, sessão `ceva-salao`).

| Passo | Rota | Autenticação | Corpo | Retorno | Em falha |
|---|---|---|---|---|---|
| 1. Verificar o número | `POST /api/chat/{sessionId}/check` | `x-api-key` + acesso à sessão | `{numbers[]}` | `exists`, `jid` | 503 se a sessão não está conectada (corrigido nesta etapa) |
| 2. Enviar | `POST /api/messages/{sessionId}/{jid}/send` | idem | `{message, mentions?, quotedMessageId?}` | 200 com o resultado | 500 com a mensagem de erro |

**Não comprovado pelo CRM:** o que a agenda faz com 500 ou 503, se reenvia, e se guarda o que já enviou.

## Linha de base (antes das mudanças)

- `npx vitest run src/modules/integracao src/app/api/integracao`: 413/413.
- Suíte completa em `c6b728b`: 4 falhas em `src/modules/automacoes/deps-reais.test.ts`, que também falham na `main` anterior às mudanças de 06/12.
- Falhas intermitentes sob carga, que passam isoladas: `estado-global.test.ts`, `sem-banco.test.ts`, `capability-routes.test.ts`, `codigo-verificacao/route.test.ts`.
- Cobertura que já existia para a comanda: evento repetido, repetição após reinício, entregas simultâneas, sessão desconectada, queda no meio do envio.
- Cobertura que não existia: as duas rotas usadas pela agenda.

## Defeitos confirmados e corrigidos (regressões distinguíveis)

1. **Verificação de número durante a reconexão** (defeito antigo): respondia 200 com `exists:false` e `"Invalid number format"`. A agenda poderia tratar o cliente como sem WhatsApp. Agora responde 503.
2. **`isConnected()` verdadeiro durante a reconexão** (defeito antigo, **agravado em 06/12**): o socket antigo continuava presente. O agendador tentava enviar, falhava e marcava a mensagem como `FAILED`. O aumento do tempo de reconexão (de ~10 s para ~5 min) ampliou a janela. Agora depende do estado `CONNECTED`; a mensagem segue `PENDING`. Afeta agendador, campanhas, avaliações, automações, disparo em massa e avisos de pedido.

**Enquanto esta branch não for publicada, o item 2 continua ativo em produção.**

Testes: `src/app/api/integracao-agenda.test.ts` (novo, 6 casos) e um caso em `provider.test.ts`. Os três casos de defeito falharam antes da correção.

Depois: `npx tsc --noEmit` limpo; suíte completa 2584/2588, restando as 4 falhas da linha de base.

## Repetição de eventos: onde é a responsabilidade

- **CRM:** avisos de pedido por Baileys e campanhas (persistido).
- **CRM, só em memória:** avisos por template da Cloud API e código de verificação.
- **Origem (agenda):** a rota de envio não recebe identificador de evento, então o CRM não tem como deduplicar. O teste "pedido repetido é enviado de novo" registra o comportamento atual.

**Proposta, não implementada:** aceitar um cabeçalho opcional `Idempotency-Key` na rota de envio, guardado em tabela com chave única por sessão. Sem o cabeçalho, nada muda. Só vale a pena se a agenda passar a enviá-lo, o que exige alterar o outro repositório. Exige mudança de esquema.

## Validação e reversão de uma versão

**Antes de publicar**
1. `npx tsc --noEmit` e `npx vitest run`.
2. Confirmar o backup do dia no serviço `backup`.

**Depois de publicar**
1. Logs: `Loaded N sessions` e `connected and synced successfully` para cada sessão esperada.
2. Enviar um pedido de teste na comanda e conferir o aviso e o registro em `AvisoPedido`.
3. Disparar um lembrete de teste pela agenda.

**Reverter**
- Pelo Railway: serviço `saiae-crm`, Deployments, redeploy da versão anterior.
- Pelo Git: `git revert` dos commits desta branch na `main` e push.
- Esta etapa **não muda o esquema do banco**. Mudanças futuras de esquema precisam ser aditivas (colunas opcionais ou tabelas novas), porque o `Dockerfile` roda `prisma db push` na subida e o código antigo precisa continuar lendo os dados.

## Pendências

| Pendência | Impacto |
|---|---|
| Sem acesso aos repositórios da comanda e da agenda | Retentativa e deduplicação na origem não comprovadas |
| Sem homologação com número de teste | Nada foi validado em WhatsApp real |
| O aviso `caiu` para a Comanda sai só depois das tentativas (~5 min, antes ~10 s) | O dono da barraca é avisado mais tarde |
| Idempotência em memória nos avisos por Cloud API | Possível aviso repetido após reinício |
| `docs/INTEGRACAO_COMANDA_EVENTOS.md` ainda diz que não há consumidor registrado | Documentação desatualizada |
| libsignal imprime chaves privadas de sessão nos logs | Segurança: quem lê os logs vê as chaves |
| Volume de mensagens muito baixo desde 05/12; `mvaidosa1` conectada sem receber | Causa não confirmada; precisa de teste com mensagem real |
