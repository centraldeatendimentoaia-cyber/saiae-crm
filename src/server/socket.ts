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

    // Handle joining room for specific WA session
    socket.on("join-session", async (sessionId: string) => {
        if (!(await podeEntrarNaSala(user, sessionId))) return;
        socket.join(sessionId);
        logger.debug("Socket", `Socket ${socket.id} joined session room: ${sessionId}`);
    });

    // Handle joining user-specific room for notifications
    socket.on("join-user-room", async (userId: string) => {
        const sala = `user:${userId}`;
        if (!(await podeEntrarNaSala(user, sala))) return;
        socket.join(sala);
        logger.debug("Socket", `Socket ${socket.id} joined user room: ${sala}`);
    });
  });
}
