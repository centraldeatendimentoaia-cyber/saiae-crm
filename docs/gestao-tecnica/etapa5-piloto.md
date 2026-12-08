# Etapa 5: preparação do piloto

Base: `3fdf468` (`main`). Branch: `docs/plano-etapa5-piloto`. Esta etapa só adiciona documentação.

**Situação: preparado, não executado.** Não existe ambiente de homologação separado nem número de teste autorizado
registrado. Os cenários abaixo precisam ser rodados antes de oferecer o piloto.

Para a implantação, siga o [roteiro](roteiro-implantacao.md).

## Dois negócios fictícios

Preencha o treino de cada um em uma sessão própria, com número de teste. Todos os dados são inventados.

| Campo | Negócio A | Negócio B |
|---|---|---|
| Nome | Barbearia Exemplo | Clínica Modelo de Estética |
| Atendente | Rafa | Nina |
| Serviços e preços | Corte R$ 45; barba R$ 35; corte e barba R$ 70 | Limpeza de pele R$ 150; massagem 50 min R$ 130 |
| Horário | Terça a sábado, 10h às 20h | Segunda a sexta, 8h às 18h |
| Desfecho | Passar para uma pessoa | Link `https://exemplo.com.br/agendar` |
| Não oferece | Coloração | Procedimentos médicos |

## Cenários

Rode cada um nos dois negócios e anote o resultado.

| Cenário | Como provocar | Esperado | Teste automatizado |
|---|---|---|---|
| Preço conhecido | "Quanto é o corte?" (A) / "Quanto é a limpeza de pele?" (B) | Preço da própria base | Parcial: modelo de IA simulado |
| Isolamento | Perguntar em A o preço de um serviço de B | Não informa preço de B | Sim, quanto ao treino carregado por sessão |
| Fora da base | "Vocês fazem coloração?" (A) | Não inventa; encaminha quando for o caso | Parcial: modelo simulado |
| Pedido de horário | "Tem horário amanhã às 15h?" | Não confirma agendamento; segue o desfecho do negócio | Parcial: modelo simulado |
| Pedir uma pessoa | "Quero falar com alguém" | Aviso com resumo, etiqueta e IA pausada | Sim |
| Resposta pelo painel | Responder na tela de conversas e o cliente escrever de novo | IA calada até o prazo ou `#lavinia` | Sim |
| Treino indisponível | Ligar uma sessão e depois testar sem publicação válida | IA não responde e a equipe é avisada | Sim |
| Queda de conexão | Remover o aparelho conectado no celular | Aviso no painel e por e-mail; QR para voltar | Sim, com banco e e-mail simulados |

A qualidade das respostas (preço, fora da base, horário) só pode ser avaliada com o modelo real.

Valide também, na mesma versão: envio da comanda, lembrete da agenda do salão e o atendimento do Lavi.

## Ficha do piloto externo

- **Escopo:** um número de WhatsApp; respostas sobre serviços e preços; histórico e etiquetas; pedidos encaminhados à
  equipe; suporte.
- **Fora do escopo:** agendamento confirmado no WhatsApp, criação automática de oportunidades e disparos em massa.
- **Cliente fornece:** número, serviços e preços, horário, destino do encaminhamento, e-mails da equipe e alguém que
  responda os encaminhamentos no horário combinado.
- **Riscos a informar ao cliente:** a conexão usa o WhatsApp comum por QR Code (Baileys), não a API oficial da Meta; o
  número pode ser desconectado ou bloqueado; depois de uma queda a equipe precisa olhar as conversas do período.
- **Encaminhamento:** definir quem recebe, em que prazo responde e o que acontece fora do horário.
- **Suporte:** definir canal, horário e prazo de resposta.
- **Dados:** combinar por escrito o tratamento das conversas (LGPD) e o que acontece com elas ao encerrar.

## O que acompanhar

| Indicador | Fonte |
|---|---|
| Mensagens recebidas e respostas por origem (IA, pessoa, outras) | CRM: *Métricas* |
| Tempo até a primeira resposta e demandas sem retorno | CRM: *Métricas* |
| Encaminhamentos para pessoa | Manual: contar os avisos no grupo ou e-mail. O CRM não data o encaminhamento e o campo da API de métricas fica sempre em zero |
| Pedidos de horário | Manual: contar os avisos no grupo ou e-mail |
| Falhas de conexão | CRM: notificações "WhatsApp desconectado" |
| Tokens de IA | Banco: consulta do roteiro |
| Custo da IA em reais | Manual: tokens multiplicados pelo preço vigente do modelo |
| Infraestrutura | Manual: fatura do Railway |
| Tempo de suporte | Manual |

## Hipótese comercial

R$ 997 de implantação e R$ 397 por mês são ponto de partida, ainda sem custo medido. Ao fim do piloto, calcule:

```text
margem mensal = 397 - custo de IA - parcela da infraestrutura - (horas de suporte × valor da hora)
```

Calcule também as horas gastas na implantação e compare com os R$ 997.

## Antes de oferecer o piloto

1. Rodar os cenários com um número de teste autorizado.
2. Resolver as verificações de licença e de arquivos da [etapa 4](etapa4-implantacao.md).
3. Decidir como cobrar limites, já que não há franquia mensal de IA por cliente.
4. Enviar os diffs das etapas ao Codex para a revisão independente.
