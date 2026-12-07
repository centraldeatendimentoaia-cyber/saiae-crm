import { loadEnvConfig } from "@next/env";
// Load environment variables before any other imports/logic
loadEnvConfig(process.cwd());

import { createServer } from "http";
import { parse } from "url";
import next from "next";
import { Server } from "socket.io";
import { setupSocket, allowedOrigins, originAllowed } from "./socket";
import { waManager } from "../modules/whatsapp/manager";
import { logger } from "../lib/logger";
import { iniciarWorkerAvisos } from "../modules/integracao/comanda/aviso-worker";
import { iniciarWorkerCampanhas } from "../modules/disparos/worker";
import { iniciarWorkerAvaliacoes } from "../modules/disparos/avaliacao";
import pkg from "../../package.json";
import { ocultarChavesNoConsole } from "../lib/ocultar-chaves";

ocultarChavesNoConsole();

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOSTNAME || "localhost";
const port = parseInt(process.env.PORT || "3030", 10);

if (!process.env.AUTH_SECRET) {
  logger.error("Server", "AUTH_SECRET is not set. Generate one with: openssl rand -base64 32");
  process.exit(1);
}

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const server = createServer(async (req, res) => {
    try {
      if (!req.url) return;
      const parsedUrl = parse(req.url, true);
      await handle(req, res, parsedUrl);
    } catch (err) {
      logger.error("Server", "Error handling", req.url, err);
      res.statusCode = 500;
      res.end("internal server error");
    }
  });

  const io = new Server(server, {
    path: "/api/socket/io",
    addTrailingSlash: false,
    cors: {
      origin: allowedOrigins(),
      methods: ["GET", "POST"],
      credentials: true
    },
    allowRequest: (req, cb) => cb(null, originAllowed(req.headers.origin, req.headers.host, allowedOrigins()))
  });

  setupSocket(io);
  // Optional: Global instance for Baileys to emit events
  global.io = io;

  // Initialize WhatsApp Manager
  waManager.setup(io);
  waManager.loadSessions();
  waManager.startReviver();
  // Envia os avisos de pedido que ficaram pendentes (inclusive de antes de um reinício)
  iniciarWorkerAvisos();
  // Envia as campanhas de disparo que ficaram na fila (inclusive de antes de um reinício)
  iniciarWorkerCampanhas();
  // Envia os pedidos de avaliação pós-entrega que ficaram agendados
  iniciarWorkerAvaliacoes();

  // Cloudflare 520 Fix: increase keep-alive timeout so Node doesn't kill idle connections that Cloudflare expects to reuse
  // See: https://github.com/vercel/next.js/issues/48962
  server.keepAliveTimeout = 120 * 1000; // 120 seconds
  server.headersTimeout = 120 * 1000; // 120 seconds

  server.listen(port, () => {
    logger.banner(pkg.name.toUpperCase(), pkg.version, port);

  });
});
