import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');

function loadDotEnvIfPresent() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch (err) {
    console.warn('[config] Failed to read .env:', err.message);
  }
}

loadDotEnvIfPresent();

function parsePositiveInt(value, fallback) {
  const num = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

function parseList(value) {
  return String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const rawOrigins = parseList(process.env.CORS_ORIGINS).map((o) =>
  o === '*' ? '*' : o.replace(/\/+$/, '')
);

export const CONFIG = {
  PORT: parsePositiveInt(process.env.PORT, 3000),
  HOST: (process.env.HOST || '0.0.0.0').trim() || '0.0.0.0',
  DIST_DIR: path.join(ROOT_DIR, 'dist'),
  NODE_ENV: process.env.NODE_ENV || 'production',

  // CORS allowlist for cross-origin static frontend (e.g. https://localdrop.pages.dev)
  // Empty or "*" allows all origins so quick self-hosting works cleanly.
  CORS_ORIGINS: rawOrigins.length > 0 ? rawOrigins : ['*'],

  // Signaling safety & room lifecycle
  ROOM_TTL_MS: parsePositiveInt(process.env.ROOM_TTL_MS, 2 * 60 * 60 * 1000), // 2 hours
  MAX_ROOM_PEERS: parsePositiveInt(process.env.MAX_ROOM_PEERS, 16),
  MAX_ROOMS: parsePositiveInt(process.env.MAX_ROOMS, 5000),
  MAX_SDP_BYTES: 64 * 1024,
  MAX_ICE_BYTES: 4 * 1024,
  MAX_SIGNAL_JSON_BYTES: 128 * 1024, // Hard cap — prevents abusing signaling for file bytes!

  // Optional ICE server configuration exposed to clients via GET /api/ice-config
  STUN_URLS: parseList(process.env.STUN_URLS),
  TURN_URL: (process.env.TURN_URL || '').trim(),
  TURN_USERNAME: (process.env.TURN_USERNAME || '').trim(),
  TURN_CREDENTIAL: (process.env.TURN_CREDENTIAL || '').trim(),

  // Trust proxy headers (Render, Koyeb, Railway, Cloudflare) for accurate nearby grouping
  TRUST_PROXY: process.env.TRUST_PROXY !== 'false',
};
