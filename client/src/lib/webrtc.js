import {
  CONNECTION_KINDS,
  DATA_CHANNEL_MESSAGE_TYPES,
  SIGNALING_EVENTS,
  WEBRTC_DEFAULTS,
} from '@shared/constants.js';
import { loadIceConfig } from './iceConfig.js';
import { createSha256 } from './sha256.js';
import { openIncomingFileWriter } from './fileWriter.js';

function classifyCandidateType(localType, remoteType) {
  if (localType === 'relay' || remoteType === 'relay') {
    return CONNECTION_KINDS.RELAYED;
  }
  if (localType === 'host' && remoteType === 'host') {
    return CONNECTION_KINDS.DIRECT_LAN;
  }
  if (localType || remoteType) {
    return CONNECTION_KINDS.DIRECT_P2P;
  }
  return CONNECTION_KINDS.CONNECTING;
}

export async function inspectConnectionKind(pc) {
  if (!pc || pc.connectionState === 'closed') return CONNECTION_KINDS.DISCONNECTED;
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

    if (!selectedPair) return CONNECTION_KINDS.CONNECTING;
    const local = stats.get(selectedPair.localCandidateId);
    const remote = stats.get(selectedPair.remoteCandidateId);
    return classifyCandidateType(local?.candidateType, remote?.candidateType);
  } catch {
    return CONNECTION_KINDS.CONNECTING;
  }
}

export function getConnectionLabel(kind) {
  switch (kind) {
    case CONNECTION_KINDS.DIRECT_LAN:
      return 'Direct LAN P2P';
    case CONNECTION_KINDS.DIRECT_P2P:
      return 'Direct P2P (STUN)';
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
 * Manages a direct WebRTC RTCDataChannel file-transfer session between two peers.
 * Signaling carries ONLY SDP offers/answers & ICE candidates — zero file bytes.
 */
export class PeerTransferSession {
  constructor({
    socket,
    remotePeer,
    role, // 'sender' | 'receiver'
    batchId,
    chunkSize = WEBRTC_DEFAULTS.CHUNK_SIZE,
    verifyHash = true,
    callbacks = {},
  }) {
    this.socket = socket;
    this.remotePeer = remotePeer;
    this.role = role;
    this.batchId = batchId;
    this.chunkSize = chunkSize;
    this.verifyHash = verifyHash;
    this.callbacks = callbacks;

    this.pc = null;
    this.dc = null;
    this.closed = false;
    this.cancelled = false;
    this.pendingCandidates = [];
    this.statsTimer = null;
    this.connectionKind = CONNECTION_KINDS.CONNECTING;

    // Receiver state
    this.preparedWriterHandles = null;
    this.currentRx = null;
    this.rxQueue = Promise.resolve();

    // Sender ACK waiters
    this.ackWaiters = new Map();
  }

  async init() {
    const iceConfig = await loadIceConfig();
    this.pc = new RTCPeerConnection({
      iceServers: iceConfig.iceServers,
      iceCandidatePoolSize: 4,
    });

    this.pc.onicecandidate = (event) => {
      if (event.candidate && !this.closed) {
        this.socket.emit(SIGNALING_EVENTS.WEBRTC_ICE_CANDIDATE, {
          targetPeerId: this.remotePeer.id,
          candidate: event.candidate.toJSON(),
        });
      }
    };

    this.pc.onconnectionstatechange = async () => {
      const state = this.pc?.connectionState;
      if (state === 'connected') {
        const kind = await inspectConnectionKind(this.pc);
        this.connectionKind = kind;
        this.callbacks.onConnectionState?.({ state, kind });
      } else if (state === 'failed') {
        this.connectionKind = CONNECTION_KINDS.FAILED;
        this.callbacks.onConnectionState?.({ state, kind: CONNECTION_KINDS.FAILED });
        this.callbacks.onError?.(
          new Error(
            'Direct peer-to-peer WebRTC connection failed. Both devices may be behind strict NAT or hotspot isolation. Try the same Wi-Fi, Windows Mobile Hotspot, or configure an optional TURN server.'
          )
        );
      } else if (state === 'disconnected' || state === 'closed') {
        this.callbacks.onConnectionState?.({
          state,
          kind: CONNECTION_KINDS.DISCONNECTED,
        });
      } else {
        this.callbacks.onConnectionState?.({
          state,
          kind: CONNECTION_KINDS.CONNECTING,
        });
      }
    };

    this.pc.oniceconnectionstatechange = async () => {
      const iceState = this.pc?.iceConnectionState;
      if (iceState === 'connected' || iceState === 'completed') {
        const kind = await inspectConnectionKind(this.pc);
        this.connectionKind = kind;
        this.callbacks.onConnectionState?.({ state: 'connected', kind });
      }
    };

    if (this.role === 'sender') {
      const dc = this.pc.createDataChannel('localdrop-file-transfer', {
        ordered: true,
      });
      this._attachDataChannel(dc);
    } else {
      this.pc.ondatachannel = (event) => {
        this._attachDataChannel(event.channel);
      };
    }

    // Periodically refresh real connection type (direct LAN / STUN / TURN)
    this.statsTimer = setInterval(async () => {
      if (this.closed || !this.pc || this.pc.connectionState !== 'connected') return;
      const kind = await inspectConnectionKind(this.pc);
      if (kind !== this.connectionKind) {
        this.connectionKind = kind;
        this.callbacks.onConnectionState?.({ state: 'connected', kind });
      }
    }, 3000);
  }

  _attachDataChannel(dc) {
    this.dc = dc;
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = WEBRTC_DEFAULTS.BUFFERED_LOW_THRESHOLD;

    dc.onopen = () => {
      this.callbacks.onChannelOpen?.();
    };

    dc.onclose = () => {
      if (!this.closed && !this.cancelled) {
        this.callbacks.onChannelClose?.();
      }
    };

    dc.onerror = () => {
      if (!this.closed && !this.cancelled) {
        this.callbacks.onError?.(
          new Error('WebRTC DataChannel encountered an error during transfer.')
        );
      }
    };

    dc.onmessage = (event) => {
      // Queue async writes sequentially so chunks NEVER write out of order
      this.rxQueue = this.rxQueue
        .then(() => this._handleIncomingMessage(event.data))
        .catch((err) => {
          this.callbacks.onError?.(err);
          this.cancel(err.message || 'Receive error');
        });
    };
  }

  async createAndSendOffer() {
    if (!this.pc) await this.init();
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    this.socket.emit(SIGNALING_EVENTS.WEBRTC_OFFER, {
      targetPeerId: this.remotePeer.id,
      sdp: this.pc.localDescription,
      transferId: this.batchId,
    });
  }

  async handleOffer(sdp) {
    if (!this.pc) await this.init();
    await this.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    await this._flushPendingCandidates();
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    this.socket.emit(SIGNALING_EVENTS.WEBRTC_ANSWER, {
      targetPeerId: this.remotePeer.id,
      sdp: this.pc.localDescription,
      transferId: this.batchId,
    });
  }

  async handleAnswer(sdp) {
    if (!this.pc) return;
    await this.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    await this._flushPendingCandidates();
  }

  async handleIceCandidate(candidate) {
    if (!this.pc || !this.pc.remoteDescription) {
      this.pendingCandidates.push(candidate);
      return;
    }
    try {
      await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // Stale/duplicate candidate; ignore safely
    }
  }

  async _flushPendingCandidates() {
    const queue = this.pendingCandidates.splice(0);
    for (const candidate of queue) {
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore
      }
    }
  }

  waitForOpen(timeoutMs = 25_000) {
    if (this.dc && this.dc.readyState === 'open') return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(
          new Error(
            'WebRTC connection timed out before opening DataChannel. Direct P2P may be blocked by hotspot isolation or strict NAT.'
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

  _sendJson(obj) {
    if (!this.dc || this.dc.readyState !== 'open') {
      throw new Error('DataChannel is not open.');
    }
    this.dc.send(JSON.stringify(obj));
  }

  _waitForBufferDrain() {
    const dc = this.dc;
    if (!dc || dc.readyState !== 'open') {
      return Promise.reject(new Error('DataChannel closed during transfer.'));
    }
    if (dc.bufferedAmount <= WEBRTC_DEFAULTS.MAX_BUFFERED_AMOUNT) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const onLow = () => {
        cleanup();
        resolve();
      };
      const onClose = () => {
        cleanup();
        reject(new Error('Peer disconnected during transfer.'));
      };
      const cleanup = () => {
        dc.removeEventListener('bufferedamountlow', onLow);
        dc.removeEventListener('close', onClose);
      };
      dc.addEventListener('bufferedamountlow', onLow);
      dc.addEventListener('close', onClose);
    });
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
   * Sender: sequentially stream multiple files over the RTCDataChannel
   * using file.slice() (only 1 chunk in RAM at a time) + backpressure + incremental SHA-256.
   */
  async sendFiles(fileItems) {
    await this.waitForOpen();

    // Adapt chunk size safely to peer negotiated maxMessageSize when present
    const negotiatedMax = this.pc?.sctp?.maxMessageSize || 0;
    const effectiveChunk =
      negotiatedMax > 0
        ? Math.min(this.chunkSize, Math.max(16 * 1024, negotiatedMax - 1024))
        : this.chunkSize;

    this._sendJson({
      type: DATA_CHANNEL_MESSAGE_TYPES.BATCH_META,
      batchId: this.batchId,
      files: fileItems.map((it) => ({
        id: it.id,
        name: it.file.name,
        size: it.file.size,
        mimeType: it.file.type || 'application/octet-stream',
      })),
    });

    for (const item of fileItems) {
      if (this.cancelled || this.closed) {
        throw new Error('Transfer cancelled.');
      }

      const { file, id: fileId } = item;
      const totalBytes = file.size;
      const useHash = Boolean(this.verifyHash);
      const hasher = useHash ? createSha256() : null;
      const readBlockSize = WEBRTC_DEFAULTS.READ_BLOCK_SIZE;
      let offset = 0;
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
        mimeType: file.type || 'application/octet-stream',
        chunkSize: effectiveChunk,
        verifyHash: useHash,
      });

      this.callbacks.onFileStart?.({
        fileId,
        name: file.name,
        size: totalBytes,
        direction: 'send',
      });

      // Read 2 MB blocks from disk at a time to eliminate per-chunk IPC stalls
      // (especially huge speedup on iPhone Safari and Android Chrome!)
      while (offset < totalBytes) {
        if (this.cancelled || this.closed) {
          throw new Error('Transfer cancelled.');
        }

        const blockEnd = Math.min(offset + readBlockSize, totalBytes);
        const blockBuffer = await file.slice(offset, blockEnd).arrayBuffer();
        const blockView = new Uint8Array(blockBuffer);
        if (hasher) hasher.update(blockView);

        let blockPos = 0;
        while (blockPos < blockView.byteLength) {
          if (this.cancelled || this.closed) {
            throw new Error('Transfer cancelled.');
          }

          if (this.dc.bufferedAmount > WEBRTC_DEFAULTS.MAX_BUFFERED_AMOUNT) {
            await this._waitForBufferDrain();
          }

          const sendEnd = Math.min(blockPos + effectiveChunk, blockView.byteLength);
          const sentLen = sendEnd - blockPos;
          this.dc.send(blockView.subarray(blockPos, sendEnd));
          blockPos = sendEnd;
          offset += sentLen;

          const now = performance.now();
          const dtSec = (now - lastReportTime) / 1000;
          if (dtSec >= 0.18 || offset >= totalBytes) {
            const instant = dtSec > 0 ? (offset - lastReportBytes) / dtSec : 0;
            emaSpeed = emaSpeed === 0 ? instant : emaSpeed * 0.65 + instant * 0.35;
            const elapsedSec = Math.max(0.001, (now - startTime) / 1000);
            const avgSpeed = offset / elapsedSec;
            const speedBps = emaSpeed > 0 ? emaSpeed : avgSpeed;
            const remaining = Math.max(0, totalBytes - offset);
            const etaSeconds = speedBps > 0 ? remaining / speedBps : null;

            lastReportTime = now;
            lastReportBytes = offset;

            this.callbacks.onFileProgress?.({
              fileId,
              name: file.name,
              transferredBytes: offset,
              totalBytes,
              progress: totalBytes > 0 ? Math.min(99.9, (offset / totalBytes) * 100) : 100,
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
      });
    }
  }

  /**
   * Receiver: handle incoming control JSON or raw binary ArrayBuffer chunks.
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
            mimeType: msg.mimeType || 'application/octet-stream',
            writer,
            hasher: useHash ? createSha256() : null,
            writeBatch: [],
            writeBatchBytes: 0,
            receivedBytes: 0,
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
          this.currentRx = null;
          // Flush any remaining coalesced write buffer
          if (rx.writeBatch.length > 0) {
            await this._flushRxBatch(rx);
          }
          const computedSha = rx.hasher ? rx.hasher.digestHex() : null;
          const sizeOk = rx.receivedBytes === msg.size;
          const hashOk = !msg.sha256 || !computedSha || computedSha === msg.sha256;
          const verified = sizeOk && hashOk;

          if (!verified) {
            await rx.writer.abort();
            const errMsg = !sizeOk
              ? `Incomplete file received (${rx.receivedBytes} / ${msg.size} bytes).`
              : 'SHA-256 checksum mismatch. File discarded to protect integrity.';
            this._sendJson({
              type: DATA_CHANNEL_MESSAGE_TYPES.FILE_ACK,
              batchId: this.batchId,
              fileId: msg.fileId,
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
            fileId: msg.fileId,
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
          });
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

    // Binary chunk (ArrayBuffer)
    const rx = this.currentRx;
    if (!rx) return;
    const chunk = data instanceof ArrayBuffer ? data : await data.arrayBuffer();
    if (rx.hasher) rx.hasher.update(chunk);

    // Coalesce incoming 64 KB chunks into 2 MB write batches to reduce async disk IPC overhead
    rx.writeBatch.push(chunk);
    rx.writeBatchBytes += chunk.byteLength;
    rx.receivedBytes += chunk.byteLength;

    if (rx.writeBatchBytes >= WEBRTC_DEFAULTS.WRITE_BATCH_SIZE) {
      await this._flushRxBatch(rx);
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
  }

  async _flushRxBatch(rx) {
    if (rx.writeBatch.length === 0) return;
    if (rx.writer.mode === 'memory-fallback') {
      // On memory fallback, push chunks directly without extra copy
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
      const view = new Uint8Array(c);
      merged.set(view, pos);
      pos += view.byteLength;
    }
    rx.writeBatch = [];
    rx.writeBatchBytes = 0;
    await rx.writer.writeChunk(merged);
  }

  cancel(reason = 'Cancelled by user.') {
    if (this.cancelled) return;
    this.cancelled = true;
    try {
      if (this.dc && this.dc.readyState === 'open') {
        this._sendJson({
          type: DATA_CHANNEL_MESSAGE_TYPES.TRANSFER_CANCEL,
          batchId: this.batchId,
          reason,
        });
      }
    } catch {
      // Ignore send failure during teardown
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
    try {
      this.dc?.close();
    } catch {
      // Ignore
    }
    try {
      this.pc?.close();
    } catch {
      // Ignore
    }
    this.dc = null;
    this.pc = null;
  }
}
