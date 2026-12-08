# Roteiro de implantação de um cliente

Serve para o primeiro e para o segundo cliente: nada aqui exige mudar código.

## Antes de começar

- Número de WhatsApp do cliente em um celular disponível para ler o QR Code.
- Lista de serviços e preços, horário de atendimento, como o atendimento termina (pessoa ou link) e quem recebe os
  encaminhamentos.
- Pessoas da equipe que vão acessar as conversas, com e-mail.

## Implantação

1. **Sessão.** Em *Sessões / QR*, crie a sessão, clique em *Gerenciar* e *Iniciar sessão* e leia o QR Code. Espere o
   status `CONNECTED`. Use um identificador próprio do cliente; não reaproveite sessão de outro negócio.
2. **Equipe.** Crie os usuários em *Usuários* e, na sessão, use *Compartilhar* com o e-mail de cada um. Cada pessoa vê só
   as sessões próprias e as compartilhadas.
3. **Etiquetas.** Crie ou sincronize as etiquetas, incluindo a de aguardando resposta. Os nomes na tela do agente
   precisam ser iguais aos do WhatsApp.
4. **Encaminhamento.** Em *Agente IA*, informe o grupo da recepção (o número do cliente precisa estar nele) ou um e-mail
   de aviso. Informe também horário, dias, prazo da pausa e números da equipe que a IA deve ignorar.
5. **Treino.** Em *Treino da atendente* (somente superadministrador), escolha um modelo pronto, preencha identidade,
   serviços e preços, regras e desfecho. Salve o rascunho.
6. **Teste do rascunho.** Em *Testar o rascunho*, confira: preço conhecido, pergunta fora da base, pedido de horário e
   pedido para falar com uma pessoa.
7. **Publicação.** Clique em *Publicar*.
8. **Ligar.** Em *Agente IA*, ligue o agente. A tela recusa se faltar treino publicado ou destino do aviso.
9. **Conferência real.** De um telefone de teste autorizado: mande uma pergunta, peça uma pessoa, confira o aviso e a
   etiqueta, responda pelo painel e confirme que a IA ficou calada. Envie `#lavinia` para devolver a IA.

## Operação

| Situação | O que fazer |
|---|---|
| Desligar a IA do cliente | *Agente IA* → desligue o interruptor da sessão. Vale em até 20 segundos |
| Voltar o treino | *Treino da atendente* → *Versões publicadas* → *Voltar para esta* |
| Assumir uma conversa | Responder pelo painel, celular ou WhatsApp Web |
| Devolver a conversa à IA | Enviar `#lavinia` na conversa ou esperar o prazo da pausa |
| Aviso "WhatsApp desconectado" pedindo QR | *Sessões / QR* → sessão → *Iniciar sessão* → ler o QR no celular do cliente |
| Aviso de que parou de reconectar | O servidor tenta religar a cada 5 minutos. Se não voltar, reinicie a sessão |

## Desconexão

- Quem é avisado: o dono da sessão e todos os superadministradores, no painel (*Notificações*) e por e-mail. Um aviso por
  queda.
- Reconexão: até 8 tentativas com espera crescente. Queda de rede é religada a cada 5 minutos. Conflito com outro
  aparelho (código 440) e logout ficam parados até alguém agir.
- Mensagens agendadas continuam pendentes e saem quando a sessão voltar.
- Mensagens recebidas há mais de 15 minutos não são respondidas pela IA. **Depois de uma queda, a equipe deve olhar as
  conversas do período.**
- Uma resposta da IA que estava sendo preparada no momento da queda é perdida. A mesma mensagem reentregue não é
  respondida de novo (controle em memória: um reinício do servidor zera).

## Custos por cliente

| Item | Como medir | Limite que existe hoje |
|---|---|---|
| IA de texto | Tokens por sessão e mês, na tabela `IaConsumo` (consulta abaixo), multiplicados pelo preço vigente do modelo | 400 respostas por dia por sessão (`AGENTE_MAX_RESPOSTAS_DIA`); 10 por hora por contato |
| Transcrição de áudio | Sem medição no CRM; ver a fatura do provedor | 200 áudios por dia por sessão (`AGENTE_MAX_AUDIOS_DIA`) |
| Infraestrutura | Fatura do Railway dividida pelo número de sessões ativas (medição manual) | Nenhum por cliente |
| Suporte | Horas anotadas manualmente | Nenhum |

```sql
SELECT lojaCodigo AS sessao, mes AS tipo_e_mes, conversas AS tokens
FROM IaConsumo WHERE lojaCodigo LIKE 'ia:%' ORDER BY lojaCodigo, mes;
```

Os contadores diários ficam em memória e recomeçam quando o servidor ou a sessão reiniciam. **Não há limite mensal por
cliente**: não venda um plano com franquia de conversas sem acompanhar o consumo manualmente. O teste do treino e as
sugestões de treino usam IA e não entram na contagem por sessão.
