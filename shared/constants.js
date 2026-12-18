export const APP_NAME = 'LocalDrop';

export const SIGNALING_EVENTS = {
  // Presence & sessions
  SESSION_REGISTER: 'session:register',
  SESSION_WELCOME: 'session:welcome',
  SESSION_RENAME: 'session:rename',
  SESSION_PING: 'session:ping',

  // Rooms & discovery
  ROOM_JOIN_NEARBY: 'room:join-nearby',
  ROOM_CREATE: 'room:create',
  ROOM_JOIN: 'room:join',
  ROOM_LEAVE: 'room:leave',
  ROOM_JOINED: 'room:joined',
  ROOM_PEERS: 'room:peers',
  ROOM_ERROR: 'room:error',

  // Transfer approval handshake (metadata ONLY — never file bytes)
  PAIR_REQUEST: 'pair:request',
  PAIR_RESPONSE: 'pair:response',
  PAIR_CANCEL: 'pair:cancel',

  // WebRTC negotiation (SDP & ICE ONLY — never file bytes)
  WEBRTC_OFFER: 'webrtc:offer',
  WEBRTC_ANSWER: 'webrtc:answer',
  WEBRTC_ICE_CANDIDATE: 'webrtc:ice-candidate',
};

export const DATA_CHANNEL_MESSAGE_TYPES = {
  BATCH_META: 'batch-meta',
  FILE_START: 'file-start',
  FILE_END: 'file-end',
  FILE_ACK: 'file-ack',
  TRANSFER_CANCEL: 'transfer-cancel',
};

export const CHUNK_SIZE_OPTIONS = [
  { label: '16 KB', value: 16 * 1024, note: 'Safest on older devices' },
  { label: '64 KB', value: 64 * 1024, note: 'Balanced (recommended)' },
  { label: '128 KB', value: 128 * 1024, note: 'Fast desktop / Chrome' },
  { label: '256 KB', value: 256 * 1024, note: 'Max LAN throughput' },
];

export const WEBRTC_DEFAULTS = {
  CHUNK_SIZE: 64 * 1024, // 64 KB default — broadly safe on Safari, Chrome, Android, Firefox
  READ_BLOCK_SIZE: 2 * 1024 * 1024, // 2 MB disk read-ahead block (cuts mobile file IPC overhead 32x)
  WRITE_BATCH_SIZE: 2 * 1024 * 1024, // 2 MB receiver write coalescing buffer
  MAX_BUFFERED_AMOUNT: 8 * 1024 * 1024, // 8 MB backpressure ceiling keeps Wi-Fi pipe saturated
  BUFFERED_LOW_THRESHOLD: 2 * 1024 * 1024, // 2 MB resume threshold
  SAFE_MEMORY_FALLBACK_BYTES: 500 * 1024 * 1024, // 500 MB safe ceiling for non-FS-Access browsers
  MAX_DEVICE_NAME_LENGTH: 40,
  ROOM_CODE_LENGTH: 6,
};

export const ROOM_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export const DEFAULT_STUN_SERVERS = [
  'stun:stun.cloudflare.com:3478',
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
];

export const CONNECTION_KINDS = {
  DIRECT_LAN: 'direct-lan',
  DIRECT_P2P: 'direct-p2p',
  RELAYED: 'relayed',
  CONNECTING: 'connecting',
  DISCONNECTED: 'disconnected',
  FAILED: 'failed',
};

export const TRANSFER_STATUS = {
  REQUESTING: 'requesting',
  ACTIVE: 'active',
  VERIFYING: 'verifying',
  COMPLETED: 'completed',
  DECLINED: 'declined',
  CANCELLED: 'cancelled',
  FAILED: 'failed',
};
