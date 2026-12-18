import { DEFAULT_STUN_SERVERS } from '@shared/constants.js';

function parseList(raw) {
  return String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function getSignalingServerUrl() {
  const configured = String(import.meta.env.VITE_SIGNALING_SERVER_URL || '').trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  // When self-hosted together (or via Vite dev proxy), default to same origin.
  return window.location.origin;
}

export function getClientEnvIceConfig() {
  const envStun = parseList(import.meta.env.VITE_STUN_SERVERS);
  const stunUrls = envStun.length > 0 ? envStun : DEFAULT_STUN_SERVERS;
  const iceServers = [{ urls: stunUrls }];

  const turnUrl = String(import.meta.env.VITE_TURN_URL || '').trim();
  const turnUsername = String(import.meta.env.VITE_TURN_USERNAME || '').trim();
  const turnCredential = String(import.meta.env.VITE_TURN_CREDENTIAL || '').trim();
  const turnEnabled = Boolean(turnUrl);

  if (turnEnabled) {
    const entry = { urls: turnUrl };
    if (turnUsername) entry.username = turnUsername;
    if (turnCredential) entry.credential = turnCredential;
    iceServers.push(entry);
  }

  return { iceServers, turnEnabled };
}

let cachedIceConfig = null;

export async function loadIceConfig() {
  if (cachedIceConfig) return cachedIceConfig;

  const envConfig = getClientEnvIceConfig();
  if (envConfig.turnEnabled) {
    cachedIceConfig = envConfig;
    return cachedIceConfig;
  }

  try {
    const base = getSignalingServerUrl();
    const res = await fetch(`${base}/api/ice-config`, {
      cache: 'no-store',
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.iceServers) && data.iceServers.length > 0) {
        cachedIceConfig = {
          iceServers: data.iceServers,
          turnEnabled: Boolean(data.turnEnabled),
        };
        return cachedIceConfig;
      }
    }
  } catch {
    // Signaling server may be waking up; safely fall back to client STUN list
  }

  return envConfig;
}
