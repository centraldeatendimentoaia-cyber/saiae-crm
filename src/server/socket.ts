import { Server } from "socket.io";
import { logger } from "../lib/logger";
import { autenticarSocket, podeEntrarNaSala } from "./socket-auth";

type UsuarioSocket = { userId: string; role: string };

export function setupSocket(io: Server) {
  // Só entra quem tem sessão válida do NextAuth.
  io.use(async (socket, next) => {
    const user = await autenticarSocket(socket.handshake.headers.cookie);
    if (!user) return next(new Error("unauthorized"));
    socket.data.user = user;
    next();
  });

  io.on("connection", (socket) => {
    const user = socket.data.user as UsuarioSocket;
    logger.info("Socket", "Client connected:", socket.id);

    // Eventos das redes sociais chegam nesta sala.
    socket.join(`social:${user.userId}`);

    socket.on("disconnect", () => {
      logger.info("Socket", "Client disconnected:", socket.id);
    });

    // Entra na sala só se permitido; erro na checagem (ex.: banco fora do ar) nega e não derruba o processo.
    const entrar = async (sala: string) => {
      try {
        if (!(await podeEntrarNaSala(user, sala))) return;
        socket.join(sala);
        logger.debug("Socket", `Socket ${socket.id} entrou em uma sala (${sala.length} caracteres)`);
      } catch (err) {
        // A sala vem do cliente: não vai para o log.
        logger.error("Socket", "Falha ao validar entrada na sala:", err);
      }
    };

    // Handle joining room for specific WA session
    socket.on("join-session", (sessionId: string) => entrar(sessionId));

    // Handle joining user-specific room for notifications
    socket.on("join-user-room", (userId: string) => entrar(`user:${userId}`));
  });
}
