# Etapa 3: tomada de atendimento por uma pessoa

Base: `f888016` (`main`). Branch: `feat/plano-etapa3-humano`. Nada desta etapa foi publicado.

## Como o CRM distingue quem escreveu

| Origem | Identificação | Pausa a IA |
|---|---|---|
| Celular ou WhatsApp Web | Mensagem do número com ID que o CRM não registrou | Sim, só na conversa |
| Tela de conversa do CRM (texto e mídia) | Ação do servidor usada apenas pela tela | Sim, a partir desta etapa |
| IA, lembrete, comanda, agenda, API, disparo, resposta automática | ID registrado no envio | Não |

## Falhas confirmadas e corrigidas

1. **Resposta pelo painel não pausava a IA.** O envio saía com ID do CRM. Agora a tela pausa a conversa antes de enviar,
   nos endereços de telefone e `@lid`. Se a pausa não puder ser gravada, a mensagem não é enviada.
2. **IA continuava a resposta depois de uma pessoa assumir.** Com duas mensagens, a segunda saía mesmo assim. Agora cada
   mensagem confere a conversa imediatamente antes do envio.
3. **Lembrete enviado durante a tomada.** A rodada consultava as conversas uma vez e esperava de 20 a 60 segundos entre
   envios. Agora cada envio confere se uma pessoa assumiu nesse intervalo.
4. **Aviso à equipe que falhava não etiquetava a conversa no atendente antigo.** A etiqueta passou a ser aplicada em
   todos os caminhos.

A retomada continua igual: o prazo de `pausaHoras` vence ou alguém envia `#lavinia`. O comando agora também funciona pela
tela do CRM. Como já acontecia no celular, o texto `#lavinia` aparece para o cliente.

O resumo para a equipe e a etiqueta no encaminhamento já existiam e continuam cobertos por teste.

## Validação

```bash
npx tsc --noEmit
npx vitest run
```

Resultado: `tsc` sem erros; 2610 de 2614 testes passaram, incluindo os da comanda e da agenda. As 4 falhas são de
`src/modules/automacoes/deps-reais.test.ts` e já existiam antes da Etapa 1.

Teste manual ainda não feito, com número de teste autorizado: cliente escreve, a IA responde, a equipe responde pelo
painel, o cliente escreve de novo e a IA não responde; depois `#lavinia` devolve a IA.

## Reversão

Não há mudança de esquema. Reverta os commits da branch ou volte ao deploy anterior no Railway.

## Pendências

| Pendência | Impacto |
|---|---|
| Resposta pelo celular até 10 segundos depois do cliente é tratada como mensagem automática do WhatsApp Business | Uma pessoa muito rápida não pausa a IA |
| A fila anti-spam atrasa o envio depois da última conferência | Janela curta em que uma mensagem da IA ainda pode sair |
| Envio de figurinha pela página própria e envios pela API não pausam | São tratados como integração |
| Sessões da API oficial (Cloud) com a IA das lojas não foram revistas | O comportamento delas ao responder pelo painel não foi verificado |
