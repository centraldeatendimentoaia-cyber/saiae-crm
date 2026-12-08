# Qualidade

## Comandos

| Check | Comando | Observação |
|---|---|---|
| Cliente Prisma | `npx prisma generate` | Necessário antes de tipos/testes. Sem ele, o typecheck falha em massa e 10 arquivos de teste falham. |
| Tipos | `npm run typecheck` | |
| Testes | `npm test` | Vitest, ~55 s. |
| Lint | `npm run lint` | Informativo no CI (`continue-on-error`). |
| Build | `npm run build` | CI usa variáveis falsas (`DATABASE_URL`, `AUTH_SECRET`, `NEXT_PUBLIC_*`). Passou no baseline. |

CI: `.github/workflows/ci.yml` (typecheck, testes, build bloqueantes; lint informativo).

## Baseline (2026-12-08, base `9cbb206`, Node v26.13.0, npm 11.20.0)

- **Typecheck:** passa (após `prisma generate`).
- **Testes:** no baseline, 2616 passavam e 4 falhavam em 1 arquivo de 161. Os 4 foram corrigidos depois (`T0 = Date.now()`); ver abaixo.
  - `src/modules/automacoes/deps-reais.test.ts`, bloco "achado 10: pausa humana da IA Cloud (IaConversa)". Os 4 casos esperam `cancelled`/`completed` e recebem `failed`. Causa: bug no teste, não no código. `T0` está fixo em `2026-11-13`; a execução criada ali tem prazo de 7 dias (`deadlineAt = T0 + 7d`, `testes-util.ts:56`), e o relógio do teste é a data real (`deps.agora = () => new Date()`). Desde 2026-11-20 o executor devolve `failed` por "tempo total da execução excedido" (`executor.ts:168`). Corrigido em 2026-12-08: `T0 = Date.now()` no teste.
- **Lint:** 186 erros e 162 avisos, todos anteriores ao setup. Erros por regra: `no-explicit-any` 118, `react/no-unescaped-entities` 34, `no-require-imports` 12, `ban-ts-comment` 9, `react-hooks/set-state-in-effect` 8, `no-unsafe-function-type` 3, `react-hooks/purity` 1, `react-hooks/rules-of-hooks` 1.
- **Build:** passa, com as variáveis falsas do CI (`DATABASE_URL`, `AUTH_SECRET`, `NEXT_PUBLIC_*`).

Observação: o Node local (v26) difere do CI (24); falhas só locais podem vir dessa diferença.

## Revisão de segurança

Ainda não adotada. O prompt reutilizável está em `D:\PROJETOS\vibe-coding-toolkit\docs\prompts\13-security-review.md` (revisão somente leitura, relatório privado). Recomendado dada a superfície: autenticação, chaves de API, webhooks e envio de WhatsApp.
