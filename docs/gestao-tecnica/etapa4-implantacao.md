# Etapa 4: implantação repetível

Base: `7aec88e` (`main`). Branch: `feat/plano-etapa4-implantacao`. Nada desta etapa foi publicado.

## Entregas

- [roteiro-implantacao.md](roteiro-implantacao.md): implantação, operação, desconexão e custos por cliente.
- Alerta de queda para o dono da sessão e superadministradores. Antes, só as sessões do bot de pedidos avisavam alguém.
- Tokens de IA somados por sessão e mês. Antes, iam só para o log, sem identificar o cliente.
- Mensagem reentregue depois de reconectar não é respondida de novo.
- Texto da tela de treino corrigido: dizia que a sessão sem publicação usava o agente padrão.

## Origem do código-base

| Item | O que foi encontrado |
|---|---|
| Licença do repositório | MIT, "Copyright (c) 2026 Aditya" (`LICENSE`). O aviso foi mantido |
| Projeto original | O histórico e o README citam `WA-AKG`. O endereço e o commit exatos do original não foram identificados: os links do README foram renomeados |
| Primeiro commit local | `1030c1d`, 10/01/2026, "First" |
| Versão em `package.json` | 1.6.4 |
| Documentação herdada | `docs/upstream/` |
| WhatsApp | `@whiskeysockets/baileys` 7.0.0-rc.9 (MIT), com correção local em `patches/` |
| Criptografia | `@whiskeysockets/libsignal-node` 2.0.1, usada pelo Baileys: **GPL-3.0** |
| Outras copyleft | `sharp-libvips` e `node-webpmux`: LGPL-3.0 |

## Para o João verificar antes do uso comercial

| Material | Motivo |
|---|---|
| Licença GPL-3.0 da `libsignal` | Confirmar com um advogado o efeito no modelo de serviço, principalmente se o software for entregue a terceiros |
| `public/media/aditya-ACBB….jpeg` e `public/media/test.txt` | Arquivos herdados, em pasta pública do site. Conferir o conteúdo e remover |
| `public/img/crm/*.webp` | Fotos adicionadas em 06/10/2026 sem origem ou licença registrada |
| `public/brand/saiae-*.svg` | Marca em uso; registrar a autoria |
| `public/{file,globe,next,vercel,window}.svg` | Arquivos do modelo inicial do Next.js, sem uso comercial próprio |
| Rodapé e selo do README | Crédito ao autor original (manter) e selo apontando para um pacote renomeado |

A lista de licenças vem do `package-lock.json`; não houve auditoria jurídica nem do conteúdo de cada dependência.

## Validação

```bash
npx tsc --noEmit
npx vitest run
```

Resultado: `tsc` sem erros; 2616 de 2620 testes passaram. As 4 falhas são de
`src/modules/automacoes/deps-reais.test.ts` e já existiam antes da Etapa 1.

Não validado: o roteiro não foi executado de ponta a ponta no painel, e o alerta de queda não foi testado com uma queda
real nem com e-mail real.

## Reversão

Não há mudança de esquema: o consumo reaproveita a tabela `IaConsumo`. Reverta os commits ou volte ao deploy anterior.

## Pendências

| Pendência | Impacto |
|---|---|
| Sem limite mensal de IA por cliente | O plano comercial precisa de acompanhamento manual |
| Transcrição de áudio sem medição | Custo de áudio não é atribuído por cliente |
| A tela *Agente IA* ainda mostra campos do atendente antigo (link, base do salão) | Pode confundir a implantação; o roteiro indica o que preencher |
| Sessões do bot de pedidos também geram o alerta novo ao dono | Conferir se o dono dessas sessões deve receber o e-mail |
