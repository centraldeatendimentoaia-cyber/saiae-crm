# Setup do Vibe Coding Toolkit

Registro da adoção do toolkit neste projeto. Escopo escolhido: **núcleo enxuto** (instruções + baseline + documentação). Nada de código de produto foi alterado.

## Fonte

- Toolkit: <https://github.com/soumatheusgomes/vibe-coding-toolkit>, cópia local em `D:\PROJETOS\vibe-coding-toolkit`, revisão `7ef68dd`.
- Prompt: `docs/prompts/12-existing-project-setup.md`.
- Data: 2026-12-08. Repositório clonado de `centraldeatendimentoaia-cyber/saiae-crm`, base `9cbb206`.

## Entregue

| Item | Estado |
|---|---|
| `AGENTS.md` (comandos, acordos, convenções) | Criado |
| `CLAUDE.md` importando `AGENTS.md` | Criado |
| `docs/setup.md` (este arquivo) | Criado |
| `docs/quality.md` (baseline e comandos) | Criado |
| Dependências (`npm ci`) e `prisma generate` | Executados localmente |

## Matriz de cobertura (resumida)

| Componente | Decisão | Motivo / condição para retomar |
|---|---|---|
| AGENTS.md / CLAUDE.md | Instalado | — |
| docs/setup.md, docs/quality.md | Instalado | — |
| PRODUCT.md, architecture, design, onboarding | Adiado | Já existem `README.md` e `docs/` próprios; mapear em rodada completa. |
| Superpowers, Ponytail, Caveman, RTK | Não configurado | Fora do escopo escolhido; são ferramentas de cliente/máquina. |
| Context7, Graphify, agent-browser, Chrome DevTools MCP | Não configurado | Fora do escopo; retomar em rodada completa. |
| Vercel skills (React/Next), next-dev-loop, next-bundle-optimizer | Não instalado | Fora do escopo. Next 16 é compatível. |
| supabase-postgres-best-practices | Inaplicável | Banco é MySQL (Prisma `provider = "mysql"`), não PostgreSQL. |
| gh-fix-ci, differential-review, security review (prompt 13) | Não instalado | Fora do escopo; recomendado antes de mudanças sensíveis. |
| shadcn | Pendente de avaliação | Há `components.json`; avaliar em rodada completa. |
| Sentry MCP | Não aplicável agora | Sem conta/projeto autorizado. |
| Harness2 / avaliação de harness | Não executado | Sem falha concreta a comparar. |
| Quality gates (lint tipado, limite de linhas) | Adiado | Lint tem 186 erros herdados; ver `docs/quality.md`. |

Repetir o setup completo: ler o prompt 12 do toolkit e escolher o escopo "Completo"; as personalizações acima são preservadas.

## Pendências

- Decidir sobre limpar o lint herdado para tornar o job de lint do CI bloqueante.
- Não há `.env` local; criar a partir de `.env.example` com valores de teste antes de `npm run dev`.
