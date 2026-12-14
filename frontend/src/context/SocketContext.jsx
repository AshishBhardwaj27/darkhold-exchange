import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { useAuth } from './AuthContext.jsx';
import { useToast } from './ToastContext.jsx';
import { tokenStore } from '../utils/tokenStore.js';

// Default value: "no connection", so components still render (for example in tests).
export const SocketContext = createContext({ socket: null, connected: false });

/** One authenticated connection for the whole app: opens when you sign in, closes when you sign out. */
export function SocketProvider({ children }) {
  const { status } = useAuth();
  const toast = useToast();
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (status !== 'authenticated') return undefined;

    const url = import.meta.env.VITE_SOCKET_URL; // unset in development: same origin, through the Vite proxy
    const options = { auth: { token: tokenStore.get() }, transports: ['websocket'] };
    const instance = url ? io(url, options) : io(options);

    instance.on('connect', () => setConnected(true));
    instance.on('disconnect', () => setConnected(false));
    instance.on('notification', (notification) => toast.success(notification.message));

    setSocket(instance);
    return () => {
      instance.close();
      setSocket(null);
      setConnected(false);
    };
  }, [status, toast]);

  return <SocketContext.Provider value={{ socket, connected }}>{children}</SocketContext.Provider>;
}

export const useSocket = () => useContext(SocketContext);

/** Runs `handler` whenever the server sends `event`. The handler may change freely between renders. */
export function useSocketEvent(event, handler) {
  const { socket } = useSocket();
  const latest = useRef(handler);

  useEffect(() => {
    latest.current = handler;
  });

  useEffect(() => {
    if (!socket) return undefined;
    const listener = (...args) => latest.current(...args);
    socket.on(event, listener);
    return () => socket.off(event, listener);
  }, [socket, event]);
}