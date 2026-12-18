import { io } from 'socket.io-client';
import { getSignalingServerUrl } from './iceConfig.js';

let socketInstance = null;

export function getSocket() {
  if (socketInstance) return socketInstance;
  const serverUrl = getSignalingServerUrl();
  socketInstance = io(serverUrl, {
    autoConnect: true,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 6000,
    timeout: 65_000, // Generous for free-tier cold starts (Render/Koyeb ~30–60s wake-up)
    transports: ['websocket', 'polling'],
  });
  return socketInstance;
}

export function disconnectSocket() {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
}
