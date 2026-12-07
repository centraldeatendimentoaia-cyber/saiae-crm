import { PrismaClient } from "@prisma/client";

const globalForPrisma = global as unknown as { prisma: PrismaClient };

// Sem limite, o Prisma abre CPUs*2+1 conexões por cliente (97 num host de 48 CPUs) e estoura o max_connections do MySQL.
const LIMITE_CONEXOES = process.env.DB_CONNECTION_LIMIT || "10";

function urlComLimite(): string | undefined {
  const url = process.env.DATABASE_URL;
  if (!url || /[?&]connection_limit=/.test(url)) return url;
  return url + (url.includes("?") ? "&" : "?") + "connection_limit=" + LIMITE_CONEXOES;
}

export const prisma =
  globalForPrisma.prisma ||
  new PrismaClient({
    log: ["warn", "error"],
    ...(urlComLimite() ? { datasources: { db: { url: urlComLimite() as string } } } : {}),
  });

// Também em produção: o Next e o servidor customizado carregam este módulo mais de uma vez, e cada cópia abriria um pool novo
globalForPrisma.prisma = prisma;
