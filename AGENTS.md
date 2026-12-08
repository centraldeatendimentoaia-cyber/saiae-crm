# Saiaê CRM

> Gateway/dashboard de WhatsApp com várias sessões, automações e atendente de IA. Instruções curtas; detalhes ficam nos documentos citados.

## Produto e stack

- Produto e documentação: `README.md`, `docs/README.md` (índice), `docs/upstream/PROJECT_DOCUMENTATION.md` (herdado).
- Stack observada: Next.js 16.1.1 (App Router), React 19, TypeScript, Prisma 5 com **MySQL**, Baileys (WhatsApp), Socket.IO, next-auth v5 beta, Zod, Pino, Vitest. Servidor customizado em `src/server/index.ts`.
- Runtime/gerenciador: Node 24 no CI, npm (`package-lock.json`). O CI instala com `--legacy-peer-deps`.
- Setup e evidências do toolkit: `docs/setup.md`. Checks e baseline: `docs/quality.md`.

## Comandos canônicos

- Instalar: `npm ci` (CI: `npm ci --legacy-peer-deps`); roda `patch-package` no postinstall.
- Cliente Prisma: `npx prisma generate` (obrigatório antes de typecheck/testes; não precisa de banco).
- Desenvolver: `npm run dev` (`tsx src/server/index.ts`; exige `.env` a partir de `.env.example`).
- Lint: `npm run lint` (hoje com erros antigos; ver `docs/quality.md`).
- Tipos: `npm run typecheck`
- Testes: `npm test`
- Build: `npm run build`
- Verificar fundação: `npx prisma generate && npm run typecheck && npm test`
- Banco: `npm run db:push` altera o banco apontado por `DATABASE_URL`; só com destino autorizado.

## Acordos de trabalho

- Ler instruções e código relevante antes de editar; separar observação, suposição e evidência.
- Menor mudança suficiente; reaproveitar padrões e dependências existentes.
- Preservar validação, tratamento de erro, segurança e testes. Não afrouxar regras para passar checks.
- Correção de bug precisa de reprodução e teste de regressão quando viável.
- Atualizar o documento responsável junto com mudanças de comportamento, comandos, schema ou configuração.
- Publicar, enviar mensagens a terceiros, custos e ações destrutivas exigem autorização específica. Nunca enviar mensagens reais de WhatsApp em testes; usar sessões e números de teste.
- Sem hooks de Git, bloqueios em `main` ou exigência de branch/worktree, salvo pedido.
- Segredos ficam fora do repositório (`.env*` é ignorado; só `.env.example` é versionado).

## Convenções

- Código de domínio em `src/modules/<área>` (whatsapp, ia-atendimento, automacoes, disparos, atendimento-comum, etc.); rotas em `src/app`; libs compartilhadas em `src/lib`; servidor/socket em `src/server`.
- Testes ao lado do código (`*.test.ts`). Estágios e decisões do piloto em `docs/gestao-tecnica/`.
- Nomes e textos de produto em português; preservar o idioma existente.
- Antes de mudar APIs de biblioteca, consultar documentação atual (Context7 ou fontes oficiais, quando disponíveis).
