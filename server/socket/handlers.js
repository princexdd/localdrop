import {
  SIGNALING_EVENTS,
  WEBRTC_DEFAULTS,
} from '../../shared/constants.js';
import { CONFIG } from '../config.js';
import {
  detectDeviceInfo,
  normalizeIp,
  sanitizeDeviceName,
} from '../utils/device.js';
import { roomStore } from '../services/roomStore.js';

function getClientIp(socket) {
  if (CONFIG.TRUST_PROXY) {
    const forwarded = socket.handshake.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      return normalizeIp(forwarded.split(',')[0].trim());
    }
    const cfIp = socket.handshake.headers['cf-connecting-ip'];
    if (typeof cfIp === 'string' && cfIp.trim()) {
      return normalizeIp(cfIp.trim());
    }
  }
  return normalizeIp(socket.handshake.address || socket.conn?.remoteAddress || '');
}

function isPlainObject(val) {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val) && !Buffer.isBuffer(val));
}

function byteLengthOf(val) {
  try {
    return Buffer.byteLength(JSON.stringify(val), 'utf8');
  } catch {
    return Infinity;
  }
}

function sanitizeFileMetadataList(files) {
  if (!Array.isArray(files) || files.length === 0 || files.length > 200) {
    return null;
  }
  const clean = [];
  for (const item of files) {
    if (!isPlainObject(item)) return null;
    const id = typeof item.id === 'string' ? item.id.slice(0, 64) : '';
    const name = typeof item.name === 'string' ? item.name.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 220) : '';
    const size = Number(item.size);
    const mimeType = typeof item.mimeType === 'string' ? item.mimeType.slice(0, 120) : 'application/octet-stream';
    if (!id || !name || !Number.isFinite(size) || size < 0) return null;
    clean.push({ id, name, size: Math.floor(size), mimeType });
  }
  return clean;
}

function createRateLimiter(maxPerWindow = 120, windowMs = 10_000) {
  let count = 0;
  let resetAt = Date.now() + windowMs;
  return () => {
    const now = Date.now();
    if (now > resetAt) {
      count = 0;
      resetAt = now + windowMs;
    }
    count += 1;
    return count <= maxPerWindow;
  };
}

function emitRoomPeers(io, roomId) {
  if (!roomId) return;
  io.to(roomId).emit(SIGNALING_EVENTS.ROOM_PEERS, {
    peers: roomStore.getRoomPeers(roomId),
  });
}

function replyAck(ack, payload) {
  if (typeof ack === 'function') {
    ack(payload);
  }
}

function sanitizeLane(rawLane) {
  const n = Number.parseInt(String(rawLane ?? 0), 10);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, WEBRTC_DEFAULTS.MAX_PARALLEL_LANES - 1);
}

function sanitizeLaneCount(rawCount) {
  const n = Number.parseInt(String(rawCount ?? 1), 10);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, WEBRTC_DEFAULTS.MAX_PARALLEL_LANES);
}

function validateSdp(sdp, expectedType) {
  if (!isPlainObject(sdp)) return null;
  if (sdp.type !== expectedType || typeof sdp.sdp !== 'string') return null;
  if (sdp.sdp.length === 0 || Buffer.byteLength(sdp.sdp, 'utf8') > CONFIG.MAX_SDP_BYTES) {
    return null;
  }
  return { type: sdp.type, sdp: sdp.sdp };
}

function validateIceCandidate(candidate) {
  if (candidate === null) return null;
  if (!isPlainObject(candidate)) return undefined;
  if (typeof candidate.candidate !== 'string') return undefined;
  if (byteLengthOf(candidate) > CONFIG.MAX_ICE_BYTES) return undefined;
  return {
    candidate: candidate.candidate,
    sdpMid: typeof candidate.sdpMid === 'string' ? candidate.sdpMid : null,
    sdpMLineIndex:
      typeof candidate.sdpMLineIndex === 'number' ? candidate.sdpMLineIndex : null,
    usernameFragment:
      typeof candidate.usernameFragment === 'string'
        ? candidate.usernameFragment
        : undefined,
  };
}

export function registerSignalingHandlers(io) {
  io.on('connection', (socket) => {
    const ua = socket.handshake.headers['user-agent'] || '';
    const clientIp = getClientIp(socket);
    const detected = detectDeviceInfo(ua);
    const allowEvent = createRateLimiter(180, 10_000);

    // Block binary payloads at the signaling layer — file bytes NEVER transit this server
    socket.use((packet, next) => {
      if (!allowEvent()) {
        return next(new Error('RATE_LIMIT_EXCEEDED'));
      }
      for (const arg of packet.slice(1)) {
        if (Buffer.isBuffer(arg) || arg instanceof ArrayBuffer || ArrayBuffer.isView(arg)) {
          return next(new Error('BINARY_NOT_ALLOWED_ON_SIGNALING'));
        }
      }
      if (byteLengthOf(packet.slice(1)) > CONFIG.MAX_SIGNAL_JSON_BYTES) {
        return next(new Error('PAYLOAD_TOO_LARGE'));
      }
      return next();
    });

    const initialPeer = roomStore.registerPeer(socket.id, {
      name: detected.defaultName,
      type: detected.type,
      os: detected.os,
      browser: detected.browser,
      label: detected.label,
    });

    // ---- Register ALL listeners synchronously ----

    socket.on(SIGNALING_EVENTS.SESSION_REGISTER, (payload, ack) => {
      if (!isPlainObject(payload)) return;
      const hint = detectDeviceInfo(ua, {
        isTouch: Boolean(payload.isTouch),
        maxTouchPoints: Number(payload.maxTouchPoints) || 0,
      });
      const current = roomStore.getPeer(socket.id);
      if (!current) return;
      const name = sanitizeDeviceName(
        payload.name,
        current.name,
        WEBRTC_DEFAULTS.MAX_DEVICE_NAME_LENGTH
      );
      const updated = roomStore.registerPeer(socket.id, {
        name,
        type: hint.type,
        os: hint.os,
        browser: hint.browser,
        label: hint.label,
      });
      const pub = roomStore.toPublicPeer(updated);
      socket.emit(SIGNALING_EVENTS.SESSION_WELCOME, pub);
      if (updated.roomId) emitRoomPeers(io, updated.roomId);
      replyAck(ack, { ok: true, peer: pub });
    });

    socket.on(SIGNALING_EVENTS.SESSION_RENAME, (payload, ack) => {
      const current = roomStore.getPeer(socket.id);
      if (!current || !isPlainObject(payload)) {
        return replyAck(ack, { ok: false, message: 'Invalid rename request.' });
      }
      const nextName = sanitizeDeviceName(
        payload.name,
        current.name,
        WEBRTC_DEFAULTS.MAX_DEVICE_NAME_LENGTH
      );
      const updated = roomStore.renamePeer(socket.id, nextName);
      const pub = roomStore.toPublicPeer(updated);
      socket.emit(SIGNALING_EVENTS.SESSION_WELCOME, pub);
      if (updated.roomId) emitRoomPeers(io, updated.roomId);
      replyAck(ack, { ok: true, peer: pub });
    });

    socket.on(SIGNALING_EVENTS.SESSION_PING, (sentAt, ack) => {
      replyAck(ack, { serverTime: Date.now(), sentAt });
    });

    const moveToRoom = (room, pin = '') => {
      const result = roomStore.joinRoom(socket.id, room, pin);
      if (!result.ok) {
        return result;
      }
      if (result.previousRoomId) {
        socket.leave(result.previousRoomId);
        emitRoomPeers(io, result.previousRoomId);
      }
      socket.join(room.id);
      const info = {
        roomId: room.id,
        roomCode: room.code,
        kind: room.kind,
        hasPin: Boolean(room.pinHash),
        expiresAt: room.expiresAt,
        peers: roomStore.getRoomPeers(room.id),
      };
      socket.emit(SIGNALING_EVENTS.ROOM_JOINED, info);
      emitRoomPeers(io, room.id);
      return { ok: true, ...info };
    };

    // Auto-discovery lobby grouped by hashed public/hotspot IP (raw IP never exposed)
    socket.on(SIGNALING_EVENTS.ROOM_JOIN_NEARBY, (_payload, ack) => {
      const room = roomStore.ensureNearbyRoom(clientIp);
      const res = moveToRoom(room);
      replyAck(ack, res);
    });

    socket.on(SIGNALING_EVENTS.ROOM_CREATE, (payload, ack) => {
      try {
        const pin =
          isPlainObject(payload) && typeof payload.pin === 'string'
            ? payload.pin.trim().slice(0, 12)
            : '';
        const room = roomStore.createPrivateRoom({ pin });
        const res = moveToRoom(room, pin);
        replyAck(ack, res);
      } catch (err) {
        const msg =
          err.message === 'SERVER_CAPACITY_REACHED'
            ? 'Signaling server is temporarily at capacity. Try again shortly.'
            : 'Could not create a room.';
        socket.emit(SIGNALING_EVENTS.ROOM_ERROR, { code: err.message, message: msg });
        replyAck(ack, { ok: false, code: err.message, message: msg });
      }
    });

    socket.on(SIGNALING_EVENTS.ROOM_JOIN, (payload, ack) => {
      if (!isPlainObject(payload) || typeof payload.code !== 'string') {
        return replyAck(ack, {
          ok: false,
          code: 'INVALID_ROOM_CODE',
          message: 'Please enter a valid room code.',
        });
      }
      const room = roomStore.getPrivateRoom(payload.code);
      if (!room) {
        const err = {
          ok: false,
          code: 'ROOM_NOT_FOUND',
          message: 'Room not found or expired. Check the code and try again.',
        };
        socket.emit(SIGNALING_EVENTS.ROOM_ERROR, err);
        return replyAck(ack, err);
      }
      const pin = typeof payload.pin === 'string' ? payload.pin.trim().slice(0, 12) : '';
      const res = moveToRoom(room, pin);
      if (!res.ok) {
        socket.emit(SIGNALING_EVENTS.ROOM_ERROR, res);
      }
      replyAck(ack, res);
    });

    socket.on(SIGNALING_EVENTS.ROOM_LEAVE, (_payload, ack) => {
      const leftRoomId = roomStore.leaveCurrentRoom(socket.id);
      if (leftRoomId) {
        socket.leave(leftRoomId);
        emitRoomPeers(io, leftRoomId);
      }
      replyAck(ack, { ok: true });
    });

    // ---- Pairing / Approval Handshake (metadata ONLY) ----
    socket.on(SIGNALING_EVENTS.PAIR_REQUEST, (payload, ack) => {
      if (!isPlainObject(payload)) {
        return replyAck(ack, { ok: false, message: 'Invalid request payload.' });
      }
      const match = roomStore.areInSameRoom(socket.id, payload.targetPeerId);
      if (!match) {
        return replyAck(ack, {
          ok: false,
          code: 'PEER_UNAVAILABLE',
          message: 'Target device is no longer in this room.',
        });
      }
      const files = sanitizeFileMetadataList(payload.files);
      const batchId =
        typeof payload.batchId === 'string' ? payload.batchId.slice(0, 64) : '';
      if (!files || !batchId) {
        return replyAck(ack, {
          ok: false,
          code: 'INVALID_METADATA',
          message: 'Invalid file metadata.',
        });
      }
      const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
      io.to(match.peerB.socketId).emit(SIGNALING_EVENTS.PAIR_REQUEST, {
        batchId,
        fromPeer: roomStore.toPublicPeer(match.peerA),
        files,
        totalBytes,
        laneCount: sanitizeLaneCount(payload.laneCount),
        forceLanOnly: Boolean(payload.forceLanOnly),
        sentAt: new Date().toISOString(),
      });
      replyAck(ack, { ok: true });
    });

    socket.on(SIGNALING_EVENTS.PAIR_RESPONSE, (payload, ack) => {
      if (!isPlainObject(payload)) return;
      const match = roomStore.areInSameRoom(socket.id, payload.targetPeerId);
      if (!match) {
        return replyAck(ack, { ok: false, message: 'Peer disconnected.' });
      }
      const batchId =
        typeof payload.batchId === 'string' ? payload.batchId.slice(0, 64) : '';
      if (!batchId) return;
      io.to(match.peerB.socketId).emit(SIGNALING_EVENTS.PAIR_RESPONSE, {
        batchId,
        accepted: Boolean(payload.accepted),
        reason:
          typeof payload.reason === 'string' ? payload.reason.slice(0, 200) : '',
        fromPeer: roomStore.toPublicPeer(match.peerA),
      });
      replyAck(ack, { ok: true });
    });

    socket.on(SIGNALING_EVENTS.PAIR_CANCEL, (payload) => {
      if (!isPlainObject(payload)) return;
      const match = roomStore.areInSameRoom(socket.id, payload.targetPeerId);
      if (!match) return;
      const batchId =
        typeof payload.batchId === 'string' ? payload.batchId.slice(0, 64) : '';
      if (!batchId) return;
      io.to(match.peerB.socketId).emit(SIGNALING_EVENTS.PAIR_CANCEL, {
        batchId,
        fromPeerId: match.peerA.id,
      });
    });

    // ---- WebRTC Signaling Relay (SDP Offer / Answer / ICE Candidate ONLY) ----
    socket.on(SIGNALING_EVENTS.WEBRTC_OFFER, (payload, ack) => {
      if (!isPlainObject(payload)) return;
      const match = roomStore.areInSameRoom(socket.id, payload.targetPeerId);
      const sdp = validateSdp(payload.sdp, 'offer');
      if (!match || !sdp) {
        return replyAck(ack, { ok: false, message: 'Invalid WebRTC offer.' });
      }
      io.to(match.peerB.socketId).emit(SIGNALING_EVENTS.WEBRTC_OFFER, {
        fromPeer: roomStore.toPublicPeer(match.peerA),
        sdp,
        lane: sanitizeLane(payload.lane),
        transferId:
          typeof payload.transferId === 'string'
            ? payload.transferId.slice(0, 64)
            : '',
      });
      replyAck(ack, { ok: true });
    });

    socket.on(SIGNALING_EVENTS.WEBRTC_ANSWER, (payload, ack) => {
      if (!isPlainObject(payload)) return;
      const match = roomStore.areInSameRoom(socket.id, payload.targetPeerId);
      const sdp = validateSdp(payload.sdp, 'answer');
      if (!match || !sdp) {
        return replyAck(ack, { ok: false, message: 'Invalid WebRTC answer.' });
      }
      io.to(match.peerB.socketId).emit(SIGNALING_EVENTS.WEBRTC_ANSWER, {
        fromPeerId: match.peerA.id,
        sdp,
        lane: sanitizeLane(payload.lane),
        transferId:
          typeof payload.transferId === 'string'
            ? payload.transferId.slice(0, 64)
            : '',
      });
      replyAck(ack, { ok: true });
    });

    socket.on(SIGNALING_EVENTS.WEBRTC_ICE_CANDIDATE, (payload) => {
      if (!isPlainObject(payload)) return;
      const match = roomStore.areInSameRoom(socket.id, payload.targetPeerId);
      const candidate = validateIceCandidate(payload.candidate);
      if (!match || candidate === undefined) return;
      io.to(match.peerB.socketId).emit(SIGNALING_EVENTS.WEBRTC_ICE_CANDIDATE, {
        fromPeerId: match.peerA.id,
        lane: sanitizeLane(payload.lane),
        candidate,
      });
    });

    socket.on('disconnect', () => {
      const { leftRoomId } = roomStore.removePeer(socket.id);
      if (leftRoomId) {
        emitRoomPeers(io, leftRoomId);
      }
    });

    // Welcome newly connected client immediately
    socket.emit(SIGNALING_EVENTS.SESSION_WELCOME, roomStore.toPublicPeer(initialPeer));
  });
}
