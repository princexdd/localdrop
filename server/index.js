import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { Server as SocketIOServer } from 'socket.io';
import { CONFIG } from './config.js';
import { APP_NAME, DEFAULT_STUN_SERVERS } from '../shared/constants.js';
import { registerSignalingHandlers } from './socket/handlers.js';
import { roomStore } from './services/roomStore.js';

const app = express();
app.disable('x-powered-by');
if (CONFIG.TRUST_PROXY) {
  app.set('trust proxy', true);
}

const allowAllOrigins = CONFIG.CORS_ORIGINS.includes('*');

function isOriginAllowed(origin) {
  if (!origin || allowAllOrigins) return true;
  return CONFIG.CORS_ORIGINS.includes(origin);
}

// Security headers + CORS for cross-origin static frontend (e.g., Cloudflare Pages)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  const origin = req.headers.origin;
  if (origin && isOriginAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', allowAllOrigins ? '*' : origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  next();
});

// Pure health check (used by Render / Railway / Koyeb / uptime checks)
app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: `${APP_NAME} Signaling Server`,
    mode: 'webrtc-signaling-only',
    fileRelay: false,
    fileStorage: false,
    uptimeSeconds: Math.round(process.uptime()),
    ...roomStore.getStats(),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: `${APP_NAME} Signaling Server`,
    mode: 'webrtc-signaling-only',
    fileRelay: false,
    fileStorage: false,
    uptimeSeconds: Math.round(process.uptime()),
    ...roomStore.getStats(),
    timestamp: new Date().toISOString(),
  });
});

// Optional ICE server configuration (STUN + optional TURN from env vars)
app.get('/api/ice-config', (_req, res) => {
  const stunUrls =
    CONFIG.STUN_URLS.length > 0 ? CONFIG.STUN_URLS : DEFAULT_STUN_SERVERS;
  const iceServers = [{ urls: stunUrls }];
  const turnEnabled = Boolean(CONFIG.TURN_URL);
  if (turnEnabled) {
    const turnEntry = { urls: CONFIG.TURN_URL };
    if (CONFIG.TURN_USERNAME) turnEntry.username = CONFIG.TURN_USERNAME;
    if (CONFIG.TURN_CREDENTIAL) turnEntry.credential = CONFIG.TURN_CREDENTIAL;
    iceServers.push(turnEntry);
  }
  res.json({
    iceServers,
    turnEnabled,
  });
});

// Optionally serve built static frontend when self-hosting on one server
const indexHtmlPath = path.join(CONFIG.DIST_DIR, 'index.html');
if (fs.existsSync(indexHtmlPath)) {
  app.use(
    express.static(CONFIG.DIST_DIR, {
      index: false,
      maxAge: '1d',
      etag: true,
    })
  );
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
      return next();
    }
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(indexHtmlPath);
  });
} else {
  app.get('/', (_req, res) => {
    res.json({
      service: `${APP_NAME} Signaling Server`,
      mode: 'webrtc-signaling-only',
      note: 'This server only exchanges WebRTC SDP/ICE signaling messages. File bytes travel directly peer-to-peer.',
      health: '/health',
    });
  });
}

// Reject any upload/storage endpoints — server NEVER accepts files
app.use((req, res) => {
  res.status(404).json({
    error: 'NOT_FOUND',
    message: 'LocalDrop signaling server does not store or accept uploaded files.',
  });
});

const server = http.createServer(app);
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

const io = new SocketIOServer(server, {
  cors: {
    origin: (origin, callback) => {
      if (isOriginAllowed(origin)) callback(null, true);
      else callback(new Error('CORS origin not allowed'));
    },
    methods: ['GET', 'POST'],
  },
  // Hard message cap: signaling only exchanges tiny JSON SDP/ICE metadata!
  maxHttpBufferSize: CONFIG.MAX_SIGNAL_JSON_BYTES,
  pingInterval: 20_000,
  pingTimeout: 25_000,
  perMessageDeflate: false,
});

registerSignalingHandlers(io);

const pruneTimer = setInterval(() => {
  roomStore.pruneExpiredRooms();
}, 10 * 60 * 1000);
pruneTimer.unref();

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[error] Port ${CONFIG.PORT} is already in use.`);
    process.exit(1);
  }
  console.error('[error] Server failed:', err);
  process.exit(1);
});

server.listen(CONFIG.PORT, CONFIG.HOST, () => {
  console.log('\n====================================================');
  console.log(`  ${APP_NAME} v2.0 — WebRTC Signaling Server`);
  console.log('====================================================');
  console.log(`  Listening:   http://${CONFIG.HOST}:${CONFIG.PORT}`);
  console.log(`  CORS:        ${CONFIG.CORS_ORIGINS.join(', ')}`);
  console.log(`  STUN/TURN:   ${CONFIG.TURN_URL ? 'STUN + TURN enabled' : 'STUN only (direct P2P)'}`);
  console.log('  File relay:  DISABLED (peer-to-peer DataChannel only)');
  console.log('  File disk:   DISABLED (zero server storage)\n');
});

function shutdown(signal) {
  console.log(`[shutdown] Received ${signal}, closing signaling server...`);
  clearInterval(pruneTimer);
  io.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2500).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => console.error('[error] unhandledRejection:', reason));
process.on('uncaughtException', (err) => console.error('[error] uncaughtException:', err));
