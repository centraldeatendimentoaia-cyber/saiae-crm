"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";

type SocketContextValue = {
    getSocket: () => Socket | null;
    joinSession: (sessionId: string) => void;
    reconnectCount: number;
};

const SocketContext = createContext<SocketContextValue>({
    getSocket: () => null,
    joinSession: () => {},
    reconnectCount: 0,
});

export function useSocket() {
    return useContext(SocketContext);
}

export function SocketProvider({ children }: { children: React.ReactNode }) {
    const socketRef = useRef<Socket | null>(null);
    const [ready, setReady] = useState(false);
    // Conta reconexões (o primeiro connect não conta) para as telas recarregarem o que perderam offline.
    const [reconnectCount, setReconnectCount] = useState(0);
    const jaConectouRef = useRef(false);

    useEffect(() => {
        const socket = io({
            path: "/api/socket/io",
            addTrailingSlash: false,
            transports: ["websocket", "polling"],
        });

        socket.on("connect", () => {
            setReady(true);
            if (jaConectouRef.current) setReconnectCount(c => c + 1);
            jaConectouRef.current = true;
        });

        socket.on("disconnect", () => {
            setReady(false);
        });

        socketRef.current = socket;

        return () => {
            socket.disconnect();
            socketRef.current = null;
        };
    }, []);

    const getSocket = () => socketRef.current;

    const joinSession = (sessionId: string) => {
        const s = socketRef.current;
        if (s?.connected) {
            s.emit("join-session", sessionId);
        }
    };

    return (
        <SocketContext.Provider value={{ getSocket, joinSession, reconnectCount }}>
            {children}
        </SocketContext.Provider>
    );
}
