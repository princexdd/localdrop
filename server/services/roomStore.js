import crypto from 'node:crypto';
import {
  ROOM_CODE_ALPHABET,
  WEBRTC_DEFAULTS,
} from '../../shared/constants.js';
import { CONFIG } from '../config.js';

// Ephemeral salt created on every server start so hashed client IPs
// are never reversible or exposed across sessions.
const NEARBY_SALT = crypto.randomBytes(32).toString('hex');

export function normalizeRoomCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, WEBRTC_DEFAULTS.ROOM_CODE_LENGTH);
}

export function generateRoomCode() {
  const bytes = crypto.randomBytes(WEBRTC_DEFAULTS.ROOM_CODE_LENGTH);
  let out = '';
  for (let i = 0; i < WEBRTC_DEFAULTS.ROOM_CODE_LENGTH; i += 1) {
    out += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return out;
}

function isPrivateOrLocalIp(ip = '') {
  const clean = String(ip || '').trim().toLowerCase();
  if (!clean || clean === 'unknown' || clean === '::1' || clean === 'localhost') return true;
  if (clean.startsWith('127.')) return true;
  if (clean.startsWith('10.')) return true;
  if (clean.startsWith('192.168.')) return true;
  if (clean.startsWith('169.254.')) return true;
  if (clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) return true;
  if (clean.startsWith('172.')) {
    const second = Number.parseInt(clean.split('.')[1], 10);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export function makeNearbyRoomId(clientIp = '') {
  // On local/self-hosted setups, host (127.0.0.1) and LAN peers (192.168.x.x,
  // 172.20.10.x, etc.) have different private IPs — group them in one local lobby.
  if (isPrivateOrLocalIp(clientIp)) {
    return 'nearby:LOCAL-LAN';
  }
  const normalized = String(clientIp || '').trim();
  const digest = crypto
    .createHmac('sha256', NEARBY_SALT)
    .update(normalized)
    .digest('hex')
    .slice(0, 12)
    .toUpperCase();
  return `nearby:${digest}`;
}

export class RoomStore {
  constructor() {
    /** @type {Map<string, object>} socketId -> peer */
    this.peers = new Map();
    /** @type {Map<string, object>} roomId -> { id, kind, code, createdAt, expiresAt, members: Set<string>, pinHash? } */
    this.rooms = new Map();
  }

  registerPeer(socketId, meta) {
    const existing = this.peers.get(socketId);
    const peer = {
      id: existing?.id || crypto.randomUUID(),
      socketId,
      name: meta.name || existing?.name || 'Device',
      type: meta.type || existing?.type || 'desktop',
      os: meta.os || existing?.os || 'Unknown OS',
      browser: meta.browser || existing?.browser || 'Browser',
      label: meta.label || existing?.label || 'Browser',
      roomId: existing?.roomId || null,
      roomKind: existing?.roomKind || null,
      connectedAt: existing?.connectedAt || new Date().toISOString(),
    };
    this.peers.set(socketId, peer);
    return peer;
  }

  getPeer(socketId) {
    return this.peers.get(socketId) || null;
  }

  findPeerById(peerId) {
    if (!peerId || typeof peerId !== 'string') return null;
    for (const peer of this.peers.values()) {
      if (peer.id === peerId) return peer;
    }
    return null;
  }

  renamePeer(socketId, name) {
    const peer = this.peers.get(socketId);
    if (!peer) return null;
    peer.name = name;
    return peer;
  }

  hashPin(pin) {
    if (!pin) return null;
    return crypto.createHash('sha256').update(String(pin)).digest('hex');
  }

  createPrivateRoom({ pin = '' } = {}) {
    this.pruneExpiredRooms();
    if (this.rooms.size >= CONFIG.MAX_ROOMS) {
      throw new Error('SERVER_CAPACITY_REACHED');
    }
    let code = generateRoomCode();
    let attempts = 0;
    while (this.rooms.has(`room:${code}`) && attempts < 20) {
      code = generateRoomCode();
      attempts += 1;
    }
    const id = `room:${code}`;
    const now = Date.now();
    const room = {
      id,
      code,
      kind: 'private',
      createdAt: now,
      expiresAt: now + CONFIG.ROOM_TTL_MS,
      pinHash: pin ? this.hashPin(pin) : null,
      members: new Set(),
    };
    this.rooms.set(id, room);
    return room;
  }

  ensureNearbyRoom(clientIp) {
    const id = makeNearbyRoomId(clientIp);
    let room = this.rooms.get(id);
    if (!room) {
      room = {
        id,
        code: 'NEARBY',
        kind: 'nearby',
        createdAt: Date.now(),
        expiresAt: null,
        pinHash: null,
        members: new Set(),
      };
      this.rooms.set(id, room);
    }
    return room;
  }

  getPrivateRoom(rawCode) {
    const code = normalizeRoomCode(rawCode);
    if (code.length < 4) return null;
    const room = this.rooms.get(`room:${code}`) || null;
    if (!room) return null;
    if (room.expiresAt && Date.now() > room.expiresAt) {
      this.rooms.delete(room.id);
      return null;
    }
    return room;
  }

  joinRoom(socketId, room, pin = '') {
    const peer = this.peers.get(socketId);
    if (!peer || !room) {
      return { ok: false, code: 'ROOM_NOT_FOUND', message: 'Room not found.' };
    }
    if (room.kind === 'private' && room.pinHash) {
      const candidate = this.hashPin(pin);
      if (
        !candidate ||
        !crypto.timingSafeEqual(
          Buffer.from(candidate, 'hex'),
          Buffer.from(room.pinHash, 'hex')
        )
      ) {
        return {
          ok: false,
          code: 'INVALID_ROOM_PIN',
          message: 'Incorrect room PIN.',
        };
      }
    }
    if (!room.members.has(socketId) && room.members.size >= CONFIG.MAX_ROOM_PEERS) {
      return {
        ok: false,
        code: 'ROOM_FULL',
        message: 'This room has reached its maximum device limit.',
      };
    }

    const previousRoomId = peer.roomId;
    if (previousRoomId && previousRoomId !== room.id) {
      this.leaveCurrentRoom(socketId);
    }

    room.members.add(socketId);
    if (room.kind === 'private') {
      room.expiresAt = Date.now() + CONFIG.ROOM_TTL_MS;
    }
    peer.roomId = room.id;
    peer.roomKind = room.kind;

    return { ok: true, room, previousRoomId: previousRoomId !== room.id ? previousRoomId : null };
  }

  leaveCurrentRoom(socketId) {
    const peer = this.peers.get(socketId);
    if (!peer || !peer.roomId) return null;
    const roomId = peer.roomId;
    const room = this.rooms.get(roomId);
    if (room) {
      room.members.delete(socketId);
      if (room.members.size === 0) {
        this.rooms.delete(roomId);
      }
    }
    peer.roomId = null;
    peer.roomKind = null;
    return roomId;
  }

  removePeer(socketId) {
    const leftRoomId = this.leaveCurrentRoom(socketId);
    const peer = this.peers.get(socketId) || null;
    this.peers.delete(socketId);
    return { peer, leftRoomId };
  }

  /**
   * Public peer payload — intentionally omits IP addresses and socket IDs
   * to avoid leaking unnecessary device metadata.
   */
  toPublicPeer(peer) {
    return {
      id: peer.id,
      name: peer.name,
      type: peer.type,
      os: peer.os,
      browser: peer.browser,
      label: peer.label,
      connectedAt: peer.connectedAt,
    };
  }

  getRoomPeers(roomId) {
    const room = this.rooms.get(roomId);
    if (!room) return [];
    const list = [];
    for (const sid of room.members) {
      const peer = this.peers.get(sid);
      if (peer) list.push(this.toPublicPeer(peer));
    }
    list.sort((a, b) => a.connectedAt.localeCompare(b.connectedAt));
    return list;
  }

  areInSameRoom(socketIdA, peerIdB) {
    const peerA = this.peers.get(socketIdA);
    const peerB = this.findPeerById(peerIdB);
    if (!peerA || !peerB) return null;
    if (!peerA.roomId || peerA.roomId !== peerB.roomId) return null;
    return { peerA, peerB, roomId: peerA.roomId };
  }

  pruneExpiredRooms() {
    const now = Date.now();
    for (const [id, room] of this.rooms.entries()) {
      if (room.expiresAt && now > room.expiresAt && room.members.size === 0) {
        this.rooms.delete(id);
      }
    }
  }

  getStats() {
    let privateRooms = 0;
    let nearbyRooms = 0;
    for (const room of this.rooms.values()) {
      if (room.kind === 'private') privateRooms += 1;
      else nearbyRooms += 1;
    }
    return {
      connectedPeers: this.peers.size,
      activeRooms: this.rooms.size,
      privateRooms,
      nearbyRooms,
    };
  }
}

export const roomStore = new RoomStore();
