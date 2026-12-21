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

export const PARALLEL_LANE_OPTIONS = [
  { label: '1x', value: 1, note: 'Single connection' },
  { label: '2x', value: 2, note: 'Dual parallel' },
  { label: '4x', value: 4, note: '4x parallel (fastest)' },
];

export const WEBRTC_DEFAULTS = {
  CHUNK_SIZE: 64 * 1024, // 64 KB default — broadly safe on Safari, Chrome, Android, Firefox
  PARALLEL_LANES: 4, // 4 independent RTCPeerConnections (separate UDP/SCTP/DTLS pipelines!)
  MAX_PARALLEL_LANES: 8,
  READ_BLOCK_SIZE: 2 * 1024 * 1024, // 2 MB disk read-ahead block (double-buffered!)
  WRITE_BATCH_SIZE: 2 * 1024 * 1024, // 2 MB receiver write coalescing buffer
  MAX_BUFFERED_AMOUNT: 4 * 1024 * 1024, // 4 MB per lane (16 MB total across 4 lanes)
  BUFFERED_LOW_THRESHOLD: 1 * 1024 * 1024, // 1 MB resume threshold per lane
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
  HAIRPIN_PUBLIC: 'hairpin-public',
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
