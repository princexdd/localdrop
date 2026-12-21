import {
  CONNECTION_KINDS,
  DATA_CHANNEL_MESSAGE_TYPES,
  SIGNALING_EVENTS,
  WEBRTC_DEFAULTS,
} from '@shared/constants.js';
import { loadIceConfig } from './iceConfig.js';
import { createSha256 } from './sha256.js';
import { openIncomingFileWriter } from './fileWriter.js';

const HEADER_BYTES = 4; // uint32 LE chunkIndex

function isPrivateAddress(addr = '') {
  const clean = String(addr || '').trim().toLowerCase();
  if (!clean) return false;
  if (clean.endsWith('.local')) return true;
  if (clean === '::1' || clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) {
    return true;
  }
  if (clean.startsWith('127.') || clean.startsWith('10.') || clean.startsWith('192.168.') || clean.startsWith('169.254.')) {
    return true;
  }
  if (clean.startsWith('172.')) {
    const second = Number.parseInt(clean.split('.')[1], 10);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function classifyConnection({ localType, remoteType, isRemotePrivate, forceLanOnly }) {
  if (localType === 'relay' || remoteType === 'relay') {
    return CONNECTION_KINDS.RELAYED;
  }
  if (localType === 'host' && remoteType === 'host') {
    return CONNECTION_KINDS.DIRECT_LAN;
  }
  // In Pure Host mode (iceServers: []), NO STUN server exists — prflx is direct LAN discovery!
  if (forceLanOnly && (localType === 'host' || localType === 'prflx' || remoteType === 'host' || remoteType === 'prflx')) {
    return CONNECTION_KINDS.DIRECT_LAN;
  }
  if ((localType === 'host' || localType === 'prflx') && isRemotePrivate) {
    return CONNECTION_KINDS.DIRECT_LAN;
  }
  if ((localType === 'srflx' || remoteType === 'srflx') && !isRemotePrivate && (localType || remoteType)) {
    return CONNECTION_KINDS.HAIRPIN_PUBLIC;
  }
  if (localType || remoteType) {
    return CONNECTION_KINDS.DIRECT_P2P;
  }
  return CONNECTION_KINDS.CONNECTING;
}

export async function inspectConnectionDetails(pc, openLaneCount = 1, forceLanOnly = false) {
  if (!pc || pc.connectionState === 'closed') {
    return {
      kind: CONNECTION_KINDS.DISCONNECTED,
      localType: null,
      remoteType: null,
      protocol: null,
      isRemotePrivate: false,
      maxMessageSize: 0,
      openLaneCount,
      summary: 'disconnected',
    };
  }

  const maxMessageSize = pc.sctp?.maxMessageSize || 0;

  try {
    const stats = await pc.getStats();
    let selectedPair = null;

    stats.forEach((report) => {
      if (report.type === 'transport' && report.selectedCandidatePairId) {
        const pair = stats.get(report.selectedCandidatePairId);
        if (pair) selectedPair = pair;
      }
    });

    if (!selectedPair) {
      stats.forEach((report) => {
        if (
          report.type === 'candidate-pair' &&
          report.state === 'succeeded' &&
          (report.nominated || !selectedPair)
        ) {
          selectedPair = report;
        }
      });
    }

    if (!selectedPair) {
      return {
        kind: CONNECTION_KINDS.CONNECTING,
        localType: null,
        remoteType: null,
        protocol: null,
        isRemotePrivate: false,
        maxMessageSize,
        openLaneCount,
        summary: 'gathering ICE…',
      };
    }

    const local = stats.get(selectedPair.localCandidateId) || {};
    const remote = stats.get(selectedPair.remoteCandidateId) || {};
    const localType = local.candidateType || null;
    const remoteType = remote.candidateType || null;
    const protocol = (local.protocol || remote.protocol || 'udp').toLowerCase();
    const remoteAddr = remote.address || remote.ip || '';
    const isRemotePrivate = isPrivateAddress(remoteAddr);
    const kind = classifyConnection({ localType, remoteType, isRemotePrivate, forceLanOnly });

    const maxKb = maxMessageSize > 0 ? `${Math.round(maxMessageSize / 1024)}KB` : '?';
    const scope = isRemotePrivate ? 'private' : remoteAddr ? 'public' : 'mDNS';
    const summary = `${localType || '?'}(${protocol})↔${remoteType || '?'} • ${scope} • maxMsg ${maxKb} • ${openLaneCount} ${openLaneCount === 1 ? 'lane' : 'lanes'}`;

    return {
      kind,
      localType,
      remoteType,
      protocol,
      isRemotePrivate,
      maxMessageSize,
      openLaneCount,
      summary,
    };
  } catch {
    return {
      kind: CONNECTION_KINDS.CONNECTING,
      localType: null,
      remoteType: null,
      protocol: null,
      isRemotePrivate: false,
      maxMessageSize,
      openLaneCount,
      summary: `${openLaneCount} ${openLaneCount === 1 ? 'lane' : 'lanes'}`,
    };
  }
}

export function getConnectionLabel(kind) {
  switch (kind) {
    case CONNECTION_KINDS.DIRECT_LAN:
      return 'Direct LAN P2P';
    case CONNECTION_KINDS.DIRECT_P2P:
      return 'Direct P2P';
    case CONNECTION_KINDS.HAIRPIN_PUBLIC:
      return 'Public NAT (STUN)';
    case CONNECTION_KINDS.RELAYED:
      return 'Relayed (TURN)';
    case CONNECTION_KINDS.CONNECTING:
      return 'Connecting…';
    case CONNECTION_KINDS.FAILED:
      return 'Connection Failed';
    default:
      return 'Not Connected';
  }
}

/**
 * Manages a parallel multi-RTCPeerConnection file-transfer session between two peers.
 * - Each lane is an INDEPENDENT RTCPeerConnection (separate UDP socket, SCTP cwnd, DTLS pipeline!)
 * - Lane 0 handles control JSON + data; lanes 1..N-1 carry pure binary data.
 * - Unordered SCTP per lane + 4-byte chunkIndex header eliminates Wi-Fi head-of-line blocking!
 * - Double-buffered 2 MB disk read-ahead + 2 MB receiver write coalescing maximize throughput.
 * - Signaling carries ONLY SDP/ICE metadata — zero file bytes.
 */
export class PeerTransferSession {
  constructor({
    socket,
    remotePeer,
    role, // 'sender' | 'receiver'
    batchId,
    chunkSize = WEBRTC_DEFAULTS.CHUNK_SIZE,
    laneCount = WEBRTC_DEFAULTS.PARALLEL_LANES,
    verifyHash = true,
    forceLanOnly = false,
    callbacks = {},
  }) {
    this.socket = socket;
    this.remotePeer = remotePeer;
    this.role = role;
    this.batchId = batchId;
    this.chunkSize = chunkSize;
    this.laneCount = Math.max(
      1,
      Math.min(Number(laneCount) || 1, WEBRTC_DEFAULTS.MAX_PARALLEL_LANES)
    );
    this.verifyHash = verifyHash;
    this.forceLanOnly = Boolean(forceLanOnly);
    this.callbacks = callbacks;

    /** @type {Array<{ index: number, pc: RTCPeerConnection|null, dc: RTCDataChannel|null, pendingCandidates: object[], open: boolean }>} */
    this.lanes = [];
    this.closed = false;
    this.cancelled = false;
    this.statsTimer = null;
    this.connectionKind = CONNECTION_KINDS.CONNECTING;
    this.connectionDetails = null;
    this.iceServersCache = null;

    // Receiver state
    this.preparedWriterHandles = null;
    this.currentRx = null;
    this.rxQueue = Promise.resolve();

    // Sender ACK waiters
    this.ackWaiters = new Map();
  }

  _ensureLane(laneIndex) {
    let lane = this.lanes[laneIndex];
    if (!lane) {
      lane = {
        index: laneIndex,
        pc: null,
        dc: null,
        pendingCandidates: [],
        open: false,
      };
      this.lanes[laneIndex] = lane;
    }
    return lane;
  }

  _getOpenDataLanes() {
    return this.lanes.filter((l) => l && l.dc && l.dc.readyState === 'open');
  }

  async _resolveIceServers() {
    if (this.forceLanOnly) {
      return [];
    }
    if (!this.iceServersCache) {
      const cfg = await loadIceConfig();
      this.iceServersCache = cfg.iceServers;
    }
    return this.iceServersCache;
  }

  async _refreshDiagnostics() {
    const primaryPc = this.lanes[0]?.pc;
    if (!primaryPc || this.closed) return;
    const openCount = this._getOpenDataLanes().length || 1;
    const details = await inspectConnectionDetails(primaryPc, openCount, this.forceLanOnly);
    this.connectionKind = details.kind;
    this.connectionDetails = details;
    this.callbacks.onConnectionState?.({
      state: primaryPc.connectionState,
      kind: details.kind,
      details,
    });
  }

  async _initLane(laneIndex) {
    const lane = this._ensureLane(laneIndex);
    if (lane.pc) return lane;

    const iceServers = await this._resolveIceServers();
    const pc = new RTCPeerConnection({
      iceServers,
      iceCandidatePoolSize: this.forceLanOnly ? 0 : 2,
    });
    lane.pc = pc;

    pc.onicecandidate = (event) => {
      if (event.candidate && !this.closed) {
        this.socket.emit(SIGNALING_EVENTS.WEBRTC_ICE_CANDIDATE, {
          targetPeerId: this.remotePeer.id,
          lane: laneIndex,
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = async () => {
      if (laneIndex !== 0) return;
      const state = pc.connectionState;
      if (state === 'connected') {
        await this._refreshDiagnostics();
      } else if (state === 'failed') {
        this.connectionKind = CONNECTION_KINDS.FAILED;
        const msg = this.forceLanOnly
          ? 'Pure Host (LAN-only) connection failed. mDNS (.local) or hotspot client isolation blocked direct host candidates. Turn OFF "Force LAN Only" to test with STUN.'
          : 'Direct peer-to-peer WebRTC connection failed. Both devices may be behind strict NAT or hotspot isolation. Try Windows Mobile Hotspot or configure an optional TURN server.';
        this.callbacks.onConnectionState?.({
          state,
          kind: CONNECTION_KINDS.FAILED,
          details: { summary: this.forceLanOnly ? 'pure host failed (no STUN)' : 'ICE failed' },
        });
        this.callbacks.onError?.(new Error(msg));
      } else if (state === 'disconnected' || state === 'closed') {
        this.callbacks.onConnectionState?.({
          state,
          kind: CONNECTION_KINDS.DISCONNECTED,
          details: this.connectionDetails,
        });
      } else {
        this.callbacks.onConnectionState?.({
          state,
          kind: CONNECTION_KINDS.CONNECTING,
          details: this.connectionDetails,
        });
      }
    };

    pc.oniceconnectionstatechange = async () => {
      if (laneIndex !== 0) return;
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        await this._refreshDiagnostics();
      }
    };

    if (this.role === 'sender') {
      const dc = pc.createDataChannel(`localdrop-lane-${laneIndex}`, {
        // Unordered + reliable SCTP eliminates Wi-Fi head-of-line blocking!
        // Lane 0 carries control messages; receiver reorders binary chunks by chunkIndex.
        ordered: laneIndex === 0 ? true : false,
      });
      this._attachDataChannel(lane, dc);
    } else {
      pc.ondatachannel = (event) => {
        this._attachDataChannel(lane, event.channel);
      };
    }

    return lane;
  }

  async init() {
    if (this.role === 'sender') {
      for (let i = 0; i < this.laneCount; i += 1) {
        await this._initLane(i);
      }
    } else {
      // Receiver pre-initializes lane 0; extra lanes initialize automatically on offer
      await this._initLane(0);
    }

    if (!this.statsTimer) {
      this.statsTimer = setInterval(() => {
        if (this.closed) return;
        if (this.lanes[0]?.pc?.connectionState === 'connected') {
          this._refreshDiagnostics();
        }
      }, 2500);
    }
  }

  _attachDataChannel(lane, dc) {
    lane.dc = dc;
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = WEBRTC_DEFAULTS.BUFFERED_LOW_THRESHOLD;

    dc.onopen = () => {
      lane.open = true;
      this._refreshDiagnostics();
      this.callbacks.onLaneOpen?.(lane.index);
      if (lane.index === 0) {
        this.callbacks.onChannelOpen?.();
      }
    };

    dc.onclose = () => {
      lane.open = false;
      if (lane.index === 0 && !this.closed && !this.cancelled) {
        this.callbacks.onChannelClose?.();
      }
    };

    dc.onerror = () => {
      if (lane.index === 0 && !this.closed && !this.cancelled) {
        this.callbacks.onError?.(
          new Error('WebRTC DataChannel encountered an error during transfer.')
        );
      }
    };

    dc.onmessage = (event) => {
      this.rxQueue = this.rxQueue
        .then(() => this._handleIncomingMessage(event.data))
        .catch((err) => {
          this.callbacks.onError?.(err);
          this.cancel(err.message || 'Receive error');
        });
    };
  }

  async createAndSendOffers() {
    await this.init();
    await Promise.all(
      this.lanes.map(async (lane) => {
        if (!lane?.pc) return;
        const offer = await lane.pc.createOffer();
        await lane.pc.setLocalDescription(offer);
        this.socket.emit(SIGNALING_EVENTS.WEBRTC_OFFER, {
          targetPeerId: this.remotePeer.id,
          lane: lane.index,
          sdp: lane.pc.localDescription,
          transferId: this.batchId,
        });
      })
    );
  }

  async handleOffer(sdp, laneIndex = 0) {
    const lane = await this._initLane(laneIndex);
    await lane.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    await this._flushPendingCandidates(lane);
    const answer = await lane.pc.createAnswer();
    await lane.pc.setLocalDescription(answer);
    this.socket.emit(SIGNALING_EVENTS.WEBRTC_ANSWER, {
      targetPeerId: this.remotePeer.id,
      lane: laneIndex,
      sdp: lane.pc.localDescription,
      transferId: this.batchId,
    });
  }

  async handleAnswer(sdp, laneIndex = 0) {
    const lane = this.lanes[laneIndex];
    if (!lane?.pc) return;
    await lane.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    await this._flushPendingCandidates(lane);
  }

  async handleIceCandidate(candidate, laneIndex = 0) {
    const lane = this._ensureLane(laneIndex);
    if (!lane.pc || !lane.pc.remoteDescription) {
      lane.pendingCandidates.push(candidate);
      return;
    }
    try {
      await lane.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // Stale/duplicate candidate; ignore
    }
  }

  async _flushPendingCandidates(lane) {
    const queue = lane.pendingCandidates.splice(0);
    for (const candidate of queue) {
      try {
        await lane.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore
      }
    }
  }

  async waitForOpen(timeoutMs = 22_000) {
    const lane0 = this.lanes[0];
    if (!lane0?.dc || lane0.dc.readyState !== 'open') {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(
            new Error(
              this.forceLanOnly
                ? 'Pure Host (LAN-only) timed out. Direct host ICE failed (mDNS .local or hotspot isolation). Turn OFF "Force LAN Only" to allow STUN.'
                : 'WebRTC connection timed out before opening DataChannel. Direct P2P may be blocked by hotspot isolation or strict NAT.'
            )
          );
        }, timeoutMs);
        const prevOpen = this.callbacks.onChannelOpen;
        const prevErr = this.callbacks.onError;
        this.callbacks.onChannelOpen = () => {
          clearTimeout(timer);
          prevOpen?.();
          resolve();
        };
        this.callbacks.onError = (err) => {
          clearTimeout(timer);
          prevErr?.(err);
          reject(err);
        };
      });
    }

    // Give parallel lanes 1..N-1 a brief grace window to finish connecting
    // (if some fail, transfer proceeds seamlessly over the open lanes!)
    if (this.laneCount > 1) {
      const deadline = Date.now() + 2500;
      while (Date.now() < deadline && this._getOpenDataLanes().length < this.laneCount) {
        if (this.cancelled || this.closed) break;
        await new Promise((r) => setTimeout(r, 80));
      }
    }
    await this._refreshDiagnostics();
  }

  _sendJson(obj) {
    const dc0 = this.lanes[0]?.dc;
    if (!dc0 || dc0.readyState !== 'open') {
      throw new Error('Control DataChannel (lane 0) is not open.');
    }
    dc0.send(JSON.stringify(obj));
  }

  async _pickAvailableLane(rrState) {
    while (!this.cancelled && !this.closed) {
      const openLanes = this._getOpenDataLanes();
      if (openLanes.length === 0) {
        throw new Error('All WebRTC DataChannel lanes closed during transfer.');
      }

      // First scan round-robin for a lane below the backpressure threshold
      for (let i = 0; i < openLanes.length; i += 1) {
        const idx = (rrState.cursor + i) % openLanes.length;
        const lane = openLanes[idx];
        if (lane.dc.bufferedAmount <= WEBRTC_DEFAULTS.MAX_BUFFERED_AMOUNT) {
          rrState.cursor = (idx + 1) % openLanes.length;
          return lane;
        }
      }

      // All lanes full — wake immediately as soon as ANY lane drains
      await new Promise((resolve, reject) => {
        let settled = false;
        const cleanups = [];
        const finish = (err = null) => {
          if (settled) return;
          settled = true;
          for (const fn of cleanups) fn();
          if (err) reject(err);
          else resolve();
        };

        for (const lane of openLanes) {
          const onLow = () => finish();
          const onClose = () => {
            if (this._getOpenDataLanes().length === 0) {
              finish(new Error('Peer disconnected during transfer.'));
            } else {
              finish();
            }
          };
          lane.dc.addEventListener('bufferedamountlow', onLow);
          lane.dc.addEventListener('close', onClose);
          cleanups.push(() => {
            lane.dc.removeEventListener('bufferedamountlow', onLow);
            lane.dc.removeEventListener('close', onClose);
          });
        }
      });
    }
    throw new Error('Transfer cancelled.');
  }

  _waitForFileAck(fileId, timeoutMs = 45_000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.ackWaiters.delete(fileId);
        reject(new Error('Timed out waiting for receiver integrity confirmation.'));
      }, timeoutMs);
      this.ackWaiters.set(fileId, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
    });
  }

  /**
   * Sender: double-buffered 2 MB read-ahead + dynamic multi-lane striping
   * across all open RTCPeerConnections.
   */
  async sendFiles(fileItems) {
    await this.waitForOpen();

    // Respect the smallest negotiated SCTP maxMessageSize across all open lanes
    const openLanes = this._getOpenDataLanes();
    const minNegotiated = openLanes.reduce((min, l) => {
      const m = l.pc?.sctp?.maxMessageSize || 0;
      if (m <= 0) return min;
      return min === 0 ? m : Math.min(min, m);
    }, 0);

    const maxWireMessage =
      minNegotiated > 0
        ? Math.min(this.chunkSize, Math.max(16 * 1024, minNegotiated - 1024))
        : this.chunkSize;
    const payloadChunkSize = Math.max(1024, maxWireMessage - HEADER_BYTES);
    const readBlockSize = WEBRTC_DEFAULTS.READ_BLOCK_SIZE;

    this._sendJson({
      type: DATA_CHANNEL_MESSAGE_TYPES.BATCH_META,
      batchId: this.batchId,
      laneCount: openLanes.length,
      files: fileItems.map((it) => ({
        id: it.id,
        name: it.file.name,
        size: it.file.size,
        mimeType: it.file.type || 'application/octet-stream',
      })),
    });

    const rrState = { cursor: 0 };

    for (const item of fileItems) {
      if (this.cancelled || this.closed) throw new Error('Transfer cancelled.');

      const { file, id: fileId } = item;
      const totalBytes = file.size;
      const totalChunks = totalBytes === 0 ? 0 : Math.ceil(totalBytes / payloadChunkSize);
      const useHash = Boolean(this.verifyHash);
      const hasher = useHash ? createSha256() : null;

      let sentBytes = 0;
      let chunkIndex = 0;
      let readOffset = 0;
      const startTime = performance.now();
      let lastReportTime = startTime;
      let lastReportBytes = 0;
      let emaSpeed = 0;

      this._sendJson({
        type: DATA_CHANNEL_MESSAGE_TYPES.FILE_START,
        batchId: this.batchId,
        fileId,
        name: file.name,
        size: totalBytes,
        totalChunks,
        mimeType: file.type || 'application/octet-stream',
        chunkSize: payloadChunkSize,
        verifyHash: useHash,
      });

      this.callbacks.onFileStart?.({
        fileId,
        name: file.name,
        size: totalBytes,
        direction: 'send',
      });

      // Double-buffered read-ahead: prefetch block k+1 while sending block k!
      let nextBlockPromise =
        readOffset < totalBytes
          ? file.slice(readOffset, Math.min(readOffset + readBlockSize, totalBytes)).arrayBuffer()
          : null;
      readOffset = Math.min(readOffset + readBlockSize, totalBytes);

      while (nextBlockPromise) {
        if (this.cancelled || this.closed) throw new Error('Transfer cancelled.');

        const currentBuffer = await nextBlockPromise;
        if (readOffset < totalBytes) {
          const nextEnd = Math.min(readOffset + readBlockSize, totalBytes);
          nextBlockPromise = file.slice(readOffset, nextEnd).arrayBuffer();
          readOffset = nextEnd;
        } else {
          nextBlockPromise = null;
        }

        const blockView = new Uint8Array(currentBuffer);
        if (hasher) hasher.update(blockView);

        let pos = 0;
        while (pos < blockView.byteLength) {
          const lane = await this._pickAvailableLane(rrState);
          const end = Math.min(pos + payloadChunkSize, blockView.byteLength);
          const payloadLen = end - pos;

          // 4-byte uint32 LE chunkIndex header + payload slice
          const frame = new Uint8Array(HEADER_BYTES + payloadLen);
          new DataView(frame.buffer).setUint32(0, chunkIndex, true);
          frame.set(blockView.subarray(pos, end), HEADER_BYTES);
          lane.dc.send(frame);

          chunkIndex += 1;
          pos = end;
          sentBytes += payloadLen;

          const now = performance.now();
          const dtSec = (now - lastReportTime) / 1000;
          if (dtSec >= 0.18 || sentBytes >= totalBytes) {
            const instant = dtSec > 0 ? (sentBytes - lastReportBytes) / dtSec : 0;
            emaSpeed = emaSpeed === 0 ? instant : emaSpeed * 0.65 + instant * 0.35;
            const elapsedSec = Math.max(0.001, (now - startTime) / 1000);
            const avgSpeed = sentBytes / elapsedSec;
            const speedBps = emaSpeed > 0 ? emaSpeed : avgSpeed;
            const remaining = Math.max(0, totalBytes - sentBytes);
            const etaSeconds = speedBps > 0 ? remaining / speedBps : null;

            lastReportTime = now;
            lastReportBytes = sentBytes;

            this.callbacks.onFileProgress?.({
              fileId,
              name: file.name,
              transferredBytes: sentBytes,
              totalBytes,
              progress: totalBytes > 0 ? Math.min(99.9, (sentBytes / totalBytes) * 100) : 100,
              speedBps,
              avgSpeedBps: avgSpeed,
              etaSeconds,
            });
          }
        }
      }

      const sha256 = hasher ? hasher.digestHex() : null;
      const ackPromise = this._waitForFileAck(fileId);
      this._sendJson({
        type: DATA_CHANNEL_MESSAGE_TYPES.FILE_END,
        batchId: this.batchId,
        fileId,
        size: totalBytes,
        totalChunks,
        sha256,
      });

      this.callbacks.onFileVerifying?.({ fileId, name: file.name, sha256 });
      const ack = await ackPromise;
      const durationMs = Math.max(1, performance.now() - startTime);
      const avgSpeedBps = (totalBytes * 1000) / durationMs;

      if (!ack.verified) {
        throw new Error(
          ack.error || `Integrity verification failed for ${file.name}.`
        );
      }

      this.callbacks.onFileComplete?.({
        fileId,
        name: file.name,
        size: totalBytes,
        sha256,
        verified: Boolean(sha256),
        avgSpeedBps,
        durationMs,
        connectionKind: this.connectionKind,
        connectionDetails: this.connectionDetails,
      });
    }
  }

  /**
   * Receiver: handle control messages on lane 0 & out-of-order binary frames from ANY lane.
   */
  async _handleIncomingMessage(data) {
    if (typeof data === 'string') {
      let msg;
      try {
        msg = JSON.parse(data);
      } catch {
        return;
      }

      switch (msg.type) {
        case DATA_CHANNEL_MESSAGE_TYPES.BATCH_META:
          this.callbacks.onBatchMeta?.(msg);
          break;

        case DATA_CHANNEL_MESSAGE_TYPES.FILE_START: {
          const writer = await openIncomingFileWriter({
            fileMeta: msg,
            prepared: this.preparedWriterHandles,
          });
          const startTime = performance.now();
          const useHash = msg.verifyHash !== false;
          this.currentRx = {
            fileId: msg.fileId,
            name: msg.name,
            size: Number(msg.size) || 0,
            totalChunks: Number(msg.totalChunks) || 0,
            mimeType: msg.mimeType || 'application/octet-stream',
            writer,
            hasher: useHash ? createSha256() : null,
            reorderMap: new Map(),
            nextExpectedIndex: 0,
            writeBatch: [],
            writeBatchBytes: 0,
            receivedBytes: 0,
            endReceived: false,
            expectedSha256: null,
            expectedSize: Number(msg.size) || 0,
            startTime,
            lastReportTime: startTime,
            lastReportBytes: 0,
            emaSpeed: 0,
          };
          this.callbacks.onFileStart?.({
            fileId: msg.fileId,
            name: msg.name,
            size: this.currentRx.size,
            direction: 'receive',
            writerMode: writer.mode,
          });
          break;
        }

        case DATA_CHANNEL_MESSAGE_TYPES.FILE_END: {
          const rx = this.currentRx;
          if (!rx || rx.fileId !== msg.fileId) return;
          rx.endReceived = true;
          rx.expectedSize = Number(msg.size) || 0;
          rx.totalChunks = Number(msg.totalChunks ?? rx.totalChunks) || 0;
          rx.expectedSha256 = msg.sha256 || null;
          await this._maybeFinalizeRx(rx);
          break;
        }

        case DATA_CHANNEL_MESSAGE_TYPES.FILE_ACK: {
          const waiter = this.ackWaiters.get(msg.fileId);
          if (waiter) {
            this.ackWaiters.delete(msg.fileId);
            waiter.resolve(msg);
          }
          break;
        }

        case DATA_CHANNEL_MESSAGE_TYPES.TRANSFER_CANCEL: {
          this.cancelled = true;
          if (this.currentRx) {
            await this.currentRx.writer.abort();
            this.currentRx = null;
          }
          for (const waiter of this.ackWaiters.values()) {
            waiter.reject(new Error(msg.reason || 'Transfer cancelled by peer.'));
          }
          this.ackWaiters.clear();
          this.callbacks.onCancelled?.(msg.reason || 'Transfer cancelled by peer.');
          this.close();
          break;
        }

        default:
          break;
      }
      return;
    }

    // Binary striped frame: [4-byte uint32 LE chunkIndex][payload bytes]
    const rx = this.currentRx;
    if (!rx) return;
    const raw = data instanceof ArrayBuffer ? data : await data.arrayBuffer();
    if (raw.byteLength < HEADER_BYTES) return;
    const chunkIndex = new DataView(raw).getUint32(0, true);
    const payload = new Uint8Array(raw, HEADER_BYTES);

    rx.receivedBytes += payload.byteLength;
    if (chunkIndex === rx.nextExpectedIndex) {
      await this._consumeOrderedPayload(rx, payload);
      rx.nextExpectedIndex += 1;
      while (rx.reorderMap.has(rx.nextExpectedIndex)) {
        const queued = rx.reorderMap.get(rx.nextExpectedIndex);
        rx.reorderMap.delete(rx.nextExpectedIndex);
        await this._consumeOrderedPayload(rx, queued);
        rx.nextExpectedIndex += 1;
      }
    } else if (chunkIndex > rx.nextExpectedIndex) {
      rx.reorderMap.set(chunkIndex, payload);
    }

    const now = performance.now();
    const dtSec = (now - rx.lastReportTime) / 1000;
    if (dtSec >= 0.18 || rx.receivedBytes >= rx.size) {
      const instant = dtSec > 0 ? (rx.receivedBytes - rx.lastReportBytes) / dtSec : 0;
      rx.emaSpeed = rx.emaSpeed === 0 ? instant : rx.emaSpeed * 0.65 + instant * 0.35;
      const elapsedSec = Math.max(0.001, (now - rx.startTime) / 1000);
      const avgSpeed = rx.receivedBytes / elapsedSec;
      const speedBps = rx.emaSpeed > 0 ? rx.emaSpeed : avgSpeed;
      const remaining = Math.max(0, rx.size - rx.receivedBytes);
      const etaSeconds = speedBps > 0 ? remaining / speedBps : null;

      rx.lastReportTime = now;
      rx.lastReportBytes = rx.receivedBytes;

      this.callbacks.onFileProgress?.({
        fileId: rx.fileId,
        name: rx.name,
        transferredBytes: rx.receivedBytes,
        totalBytes: rx.size,
        progress: rx.size > 0 ? Math.min(99.9, (rx.receivedBytes / rx.size) * 100) : 100,
        speedBps,
        avgSpeedBps: avgSpeed,
        etaSeconds,
      });
    }

    if (rx.endReceived) {
      await this._maybeFinalizeRx(rx);
    }
  }

  async _consumeOrderedPayload(rx, payload) {
    if (rx.hasher) rx.hasher.update(payload);
    rx.writeBatch.push(payload);
    rx.writeBatchBytes += payload.byteLength;
    if (rx.writeBatchBytes >= WEBRTC_DEFAULTS.WRITE_BATCH_SIZE) {
      await this._flushRxBatch(rx);
    }
  }

  async _maybeFinalizeRx(rx) {
    if (!rx.endReceived) return;
    if (rx.totalChunks > 0 && rx.nextExpectedIndex < rx.totalChunks) return;
    if (rx.receivedBytes < rx.expectedSize) return;
    if (this.currentRx !== rx) return;

    this.currentRx = null;
    if (rx.writeBatch.length > 0) {
      await this._flushRxBatch(rx);
    }

    const computedSha = rx.hasher ? rx.hasher.digestHex() : null;
    const sizeOk = rx.receivedBytes === rx.expectedSize;
    const hashOk =
      !rx.expectedSha256 || !computedSha || computedSha === rx.expectedSha256;
    const verified = sizeOk && hashOk;

    if (!verified) {
      await rx.writer.abort();
      const errMsg = !sizeOk
        ? `Incomplete file received (${rx.receivedBytes} / ${rx.expectedSize} bytes).`
        : 'SHA-256 checksum mismatch. File discarded to protect integrity.';
      this._sendJson({
        type: DATA_CHANNEL_MESSAGE_TYPES.FILE_ACK,
        batchId: this.batchId,
        fileId: rx.fileId,
        verified: false,
        sha256: computedSha,
        bytesReceived: rx.receivedBytes,
        error: errMsg,
      });
      throw new Error(errMsg);
    }

    await rx.writer.close();
    const durationMs = Math.max(1, performance.now() - rx.startTime);
    const avgSpeedBps = (rx.receivedBytes * 1000) / durationMs;

    this._sendJson({
      type: DATA_CHANNEL_MESSAGE_TYPES.FILE_ACK,
      batchId: this.batchId,
      fileId: rx.fileId,
      verified: true,
      sha256: computedSha,
      bytesReceived: rx.receivedBytes,
    });

    this.callbacks.onFileComplete?.({
      fileId: rx.fileId,
      name: rx.name,
      size: rx.receivedBytes,
      sha256: computedSha,
      verified: Boolean(computedSha),
      avgSpeedBps,
      durationMs,
      writerMode: rx.writer.mode,
      connectionKind: this.connectionKind,
      connectionDetails: this.connectionDetails,
    });
  }

  async _flushRxBatch(rx) {
    if (rx.writeBatch.length === 0) return;
    if (rx.writer.mode === 'memory-fallback') {
      const batch = rx.writeBatch;
      rx.writeBatch = [];
      rx.writeBatchBytes = 0;
      for (const c of batch) {
        await rx.writer.writeChunk(c);
      }
      return;
    }
    const merged = new Uint8Array(rx.writeBatchBytes);
    let pos = 0;
    for (const c of rx.writeBatch) {
      merged.set(c, pos);
      pos += c.byteLength;
    }
    rx.writeBatch = [];
    rx.writeBatchBytes = 0;
    await rx.writer.writeChunk(merged);
  }

  cancel(reason = 'Cancelled by user.') {
    if (this.cancelled) return;
    this.cancelled = true;
    try {
      if (this.lanes[0]?.dc?.readyState === 'open') {
        this._sendJson({
          type: DATA_CHANNEL_MESSAGE_TYPES.TRANSFER_CANCEL,
          batchId: this.batchId,
          reason,
        });
      }
    } catch {
      // Ignore teardown errors
    }
    if (this.currentRx) {
      this.currentRx.writer.abort().catch(() => {});
      this.currentRx = null;
    }
    for (const waiter of this.ackWaiters.values()) {
      waiter.reject(new Error(reason));
    }
    this.ackWaiters.clear();
    this.close();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    for (const lane of this.lanes) {
      if (!lane) continue;
      try {
        lane.dc?.close();
      } catch {
        // Ignore
      }
      try {
        lane.pc?.close();
      } catch {
        // Ignore
      }
      lane.dc = null;
      lane.pc = null;
    }
    this.lanes = [];
  }
}
