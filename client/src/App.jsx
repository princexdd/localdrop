import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  SIGNALING_EVENTS,
  TRANSFER_STATUS,
  WEBRTC_DEFAULTS,
} from '@shared/constants.js';
import { getSocket } from './lib/socket.js';
import {
  detectReceiverCapabilities,
  prepareReceiverHandles,
} from './lib/fileWriter.js';
import { getConnectionLabel, PeerTransferSession } from './lib/webrtc.js';
import { formatBytes, formatSpeed } from './lib/format.js';
import Header from './components/Header.jsx';
import PairingCard from './components/PairingCard.jsx';
import DevicesCard from './components/DevicesCard.jsx';
import TransferZone from './components/TransferZone.jsx';
import IncomingRequestModal from './components/IncomingRequestModal.jsx';
import ActivityCard from './components/ActivityCard.jsx';
import ToastContainer from './components/ToastContainer.jsx';

const DEVICE_NAME_KEY = 'localdrop_device_name';
const CHUNK_SIZE_KEY = 'localdrop_chunk_size';
const PARALLEL_LANES_KEY = 'localdrop_parallel_lanes';
const FORCE_LAN_KEY = 'localdrop_force_lan_only';

function makeId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `ld-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function getSavedName() {
  try {
    return localStorage.getItem(DEVICE_NAME_KEY) || '';
  } catch {
    return '';
  }
}

function saveName(name) {
  try {
    localStorage.setItem(DEVICE_NAME_KEY, name);
  } catch {
    // Ignore
  }
}

function getSavedChunkSize() {
  try {
    const val = Number(localStorage.getItem(CHUNK_SIZE_KEY));
    if (Number.isFinite(val) && val >= 16 * 1024 && val <= 256 * 1024) return val;
  } catch {
    // Ignore
  }
  return WEBRTC_DEFAULTS.CHUNK_SIZE;
}

function getSavedParallelLanes() {
  try {
    const val = Number(localStorage.getItem(PARALLEL_LANES_KEY));
    if (val === 1 || val === 2 || val === 4) return val;
  } catch {
    // Ignore
  }
  return WEBRTC_DEFAULTS.PARALLEL_LANES;
}

function getSavedForceLanOnly() {
  try {
    const val = localStorage.getItem(FORCE_LAN_KEY);
    if (val === 'true') return true;
    if (val === 'false') return false;
  } catch {
    // Ignore
  }
  return true; // Default ON as requested — pure host LAN-only test mode
}

export default function App() {
  const [signalingStatus, setSignalingStatus] = useState('connecting');
  const [selfPeer, setSelfPeer] = useState(null);
  const [peers, setPeers] = useState([]);
  const [roomMode, setRoomMode] = useState('nearby');
  const [roomCode, setRoomCode] = useState('NEARBY');
  const [joiningRoom, setJoiningRoom] = useState(false);

  const [selectedPeerId, setSelectedPeerId] = useState(null);
  const [chunkSize, setChunkSize] = useState(getSavedChunkSize);
  const [parallelLanes, setParallelLanes] = useState(getSavedParallelLanes);
  const [forceLanOnly, setForceLanOnly] = useState(getSavedForceLanOnly);
  const [verifyHash, setVerifyHash] = useState(true);
  const [peerConnectionKinds, setPeerConnectionKinds] = useState(() => new Map());
  const [peerConnectionDetails, setPeerConnectionDetails] = useState(() => new Map());

  const [incomingRequest, setIncomingRequest] = useState(null);
  const [acceptingIncoming, setAcceptingIncoming] = useState(false);

  const [activeTransfers, setActiveTransfers] = useState([]);
  const [history, setHistory] = useState([]);
  const [toasts, setToasts] = useState([]);

  const receiverCaps = useMemo(() => detectReceiverCapabilities(), []);

  // Refs for live WebRTC sessions & pending outgoing requests
  const socketRef = useRef(null);
  const sessionsRef = useRef(new Map()); // peerId -> PeerTransferSession
  const pendingOutgoingRef = useRef(new Map()); // batchId -> { targetPeer, fileItems, chunkSize }
  const chunkSizeRef = useRef(chunkSize);
  const parallelLanesRef = useRef(parallelLanes);
  const forceLanOnlyRef = useRef(forceLanOnly);
  const verifyHashRef = useRef(verifyHash);
  const peersRef = useRef(peers);

  useEffect(() => {
    chunkSizeRef.current = chunkSize;
    try {
      localStorage.setItem(CHUNK_SIZE_KEY, String(chunkSize));
    } catch {
      // Ignore
    }
  }, [chunkSize]);

  useEffect(() => {
    parallelLanesRef.current = parallelLanes;
    try {
      localStorage.setItem(PARALLEL_LANES_KEY, String(parallelLanes));
    } catch {
      // Ignore
    }
  }, [parallelLanes]);

  useEffect(() => {
    forceLanOnlyRef.current = forceLanOnly;
    try {
      localStorage.setItem(FORCE_LAN_KEY, String(forceLanOnly));
    } catch {
      // Ignore
    }
  }, [forceLanOnly]);

  useEffect(() => {
    verifyHashRef.current = verifyHash;
  }, [verifyHash]);

  useEffect(() => {
    peersRef.current = peers;
  }, [peers]);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addToast = useCallback(
    ({ type = 'info', title = '', message = '', duration = 4500 }) => {
      const id = makeId();
      setToasts((prev) => [...prev.slice(-4), { id, type, title, message }]);
      if (duration > 0) {
        setTimeout(() => dismissToast(id), duration);
      }
    },
    [dismissToast]
  );

  const setPeerConnKind = useCallback((peerId, kind, details = null) => {
    setPeerConnectionKinds((prev) => {
      const next = new Map(prev);
      next.set(peerId, kind);
      return next;
    });
    if (details) {
      setPeerConnectionDetails((prev) => {
        const next = new Map(prev);
        next.set(peerId, details);
        return next;
      });
    }
  }, []);

  const upsertActiveTransfer = useCallback((key, patch) => {
    setActiveTransfers((prev) => {
      const idx = prev.findIndex((t) => `${t.batchId}-${t.fileId}` === key);
      if (idx === -1) return [...prev, patch];
      const next = [...prev];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  }, []);

  const removeActiveByBatch = useCallback((batchId) => {
    setActiveTransfers((prev) => prev.filter((t) => t.batchId !== batchId));
  }, []);

  const pushHistory = useCallback((entry) => {
    setHistory((prev) => [{ id: makeId(), ...entry }, ...prev].slice(0, 80));
  }, []);

  const destroySessionForPeer = useCallback(
    (peerId) => {
      const existing = sessionsRef.current.get(peerId);
      if (existing) {
        existing.close();
        sessionsRef.current.delete(peerId);
      }
      setPeerConnKind(peerId, 'disconnected');
    },
    [setPeerConnKind]
  );

  const createSession = useCallback(
    ({ remotePeer, role, batchId, laneCount = null, forceLan = null }) => {
      // Replace any previous stale session with the same peer cleanly
      const old = sessionsRef.current.get(remotePeer.id);
      if (old) old.close();

      const session = new PeerTransferSession({
        socket: socketRef.current,
        remotePeer,
        role,
        batchId,
        chunkSize: chunkSizeRef.current,
        laneCount: laneCount ?? parallelLanesRef.current,
        forceLanOnly: forceLan ?? forceLanOnlyRef.current,
        verifyHash: verifyHashRef.current,
        callbacks: {
          onConnectionState: ({ kind, details }) => {
            setPeerConnKind(remotePeer.id, kind, details);
            const label = getConnectionLabel(kind);
            setActiveTransfers((prev) =>
              prev.map((t) =>
                t.batchId === batchId
                  ? {
                      ...t,
                      connectionLabel: label,
                      connectionSummary: details?.summary || t.connectionSummary,
                    }
                  : t
              )
            );
          },
          onFileStart: ({ fileId, name, size, direction }) => {
            upsertActiveTransfer(`${batchId}-${fileId}`, {
              batchId,
              fileId,
              name,
              totalBytes: size,
              transferredBytes: 0,
              progress: 0,
              speedBps: 0,
              etaSeconds: null,
              status: TRANSFER_STATUS.ACTIVE,
              direction,
              peerName: remotePeer.name,
              connectionLabel: getConnectionLabel(session.connectionKind),
            });
          },
          onFileProgress: ({
            fileId,
            transferredBytes,
            totalBytes,
            progress,
            speedBps,
            etaSeconds,
          }) => {
            upsertActiveTransfer(`${batchId}-${fileId}`, {
              transferredBytes,
              totalBytes,
              progress,
              speedBps,
              etaSeconds,
              status: TRANSFER_STATUS.ACTIVE,
              connectionLabel: getConnectionLabel(session.connectionKind),
            });
          },
          onFileVerifying: ({ fileId }) => {
            upsertActiveTransfer(`${batchId}-${fileId}`, {
              status: TRANSFER_STATUS.VERIFYING,
              progress: 100,
            });
          },
          onFileComplete: ({
            fileId,
            name,
            size,
            sha256,
            avgSpeedBps,
            connectionKind,
            connectionDetails,
          }) => {
            const label = getConnectionLabel(connectionKind);
            const summary = connectionDetails?.summary || '';
            upsertActiveTransfer(`${batchId}-${fileId}`, {
              status: TRANSFER_STATUS.COMPLETED,
              progress: 100,
              transferredBytes: size,
              sha256,
              avgSpeedBps,
              connectionLabel: label,
              connectionSummary: summary,
            });
            pushHistory({
              name,
              size,
              sha256,
              avgSpeedBps,
              direction: role === 'sender' ? 'send' : 'receive',
              peerName: remotePeer.name,
              status: TRANSFER_STATUS.COMPLETED,
              connectionLabel: label,
              connectionSummary: summary,
              completedAt: new Date().toISOString(),
            });
            addToast({
              type: 'success',
              title: role === 'sender' ? 'File sent' : 'File received',
              message: `${name} • ${formatSpeed(avgSpeedBps)}`,
            });
          },
          onCancelled: (reason) => {
            removeActiveByBatch(batchId);
            addToast({
              type: 'info',
              title: 'Transfer cancelled',
              message: reason,
            });
          },
          onError: (err) => {
            setActiveTransfers((prev) =>
              prev.map((t) =>
                t.batchId === batchId && t.status !== TRANSFER_STATUS.COMPLETED
                  ? { ...t, status: TRANSFER_STATUS.FAILED, error: err.message }
                  : t
              )
            );
            addToast({
              type: 'error',
              title: 'Transfer error',
              message: err.message,
              duration: 7000,
            });
          },
        },
      });

      sessionsRef.current.set(remotePeer.id, session);
      return session;
    },
    [
      addToast,
      pushHistory,
      removeActiveByBatch,
      setPeerConnKind,
      upsertActiveTransfer,
    ]
  );

  // ---- Socket.IO signaling lifecycle ----
  useEffect(() => {
    const socket = getSocket();
    socketRef.current = socket;

    const urlRoom = new URLSearchParams(window.location.search).get('room');

    const onConnect = () => {
      setSignalingStatus('connected');
      socket.emit(SIGNALING_EVENTS.SESSION_REGISTER, {
        name: getSavedName(),
        isTouch: 'ontouchstart' in window,
        maxTouchPoints: navigator.maxTouchPoints || 0,
      });

      if (urlRoom && urlRoom.trim().length >= 4) {
        socket.emit(SIGNALING_EVENTS.ROOM_JOIN, { code: urlRoom.trim() }, (res) => {
          if (!res?.ok) {
            addToast({
              type: 'error',
              title: 'Room link expired',
              message: res?.message || 'Joined Nearby auto-discovery instead.',
            });
            socket.emit(SIGNALING_EVENTS.ROOM_JOIN_NEARBY);
          }
        });
      } else {
        socket.emit(SIGNALING_EVENTS.ROOM_JOIN_NEARBY);
      }
    };

    const onDisconnect = () => {
      setSignalingStatus('disconnected');
    };

    const onConnectError = () => {
      setSignalingStatus('connecting');
    };

    const onWelcome = (peer) => {
      setSelfPeer(peer);
    };

    const onRoomJoined = (info) => {
      setRoomMode(info.kind === 'private' ? 'private' : 'nearby');
      setRoomCode(info.roomCode || 'NEARBY');
      setPeers(Array.isArray(info.peers) ? info.peers : []);
      setJoiningRoom(false);

      // Update browser URL cleanly without reload for easy QR/link sharing
      const url = new URL(window.location.href);
      if (info.kind === 'private' && info.roomCode) {
        url.searchParams.set('room', info.roomCode);
      } else {
        url.searchParams.delete('room');
      }
      window.history.replaceState({}, '', url.toString());
    };

    const onRoomPeers = ({ peers: list }) => {
      const nextList = Array.isArray(list) ? list : [];
      setPeers(nextList);
      setSelectedPeerId((curr) =>
        curr && nextList.some((p) => p.id === curr) ? curr : null
      );
    };

    const onRoomError = (err) => {
      setJoiningRoom(false);
      addToast({
        type: 'error',
        title: 'Room error',
        message: err?.message || 'Could not join room.',
      });
    };

    const onPairRequest = (payload) => {
      setIncomingRequest(payload);
    };

    const onPairCancel = ({ batchId }) => {
      setIncomingRequest((curr) => (curr?.batchId === batchId ? null : curr));
      removeActiveByBatch(batchId);
    };

    const onPairResponse = async ({ batchId, accepted, reason, fromPeer }) => {
      const pending = pendingOutgoingRef.current.get(batchId);
      if (!pending) return;
      pendingOutgoingRef.current.delete(batchId);

      if (!accepted) {
        removeActiveByBatch(batchId);
        pushHistory({
          name:
            pending.fileItems.length === 1
              ? pending.fileItems[0].file.name
              : `${pending.fileItems.length} files`,
          size: pending.fileItems.reduce((s, f) => s + f.file.size, 0),
          direction: 'send',
          peerName: fromPeer?.name || pending.targetPeer.name,
          status: TRANSFER_STATUS.DECLINED,
          error: reason || 'Declined by recipient.',
          completedAt: new Date().toISOString(),
        });
        addToast({
          type: 'info',
          title: 'Transfer declined',
          message: reason || `${fromPeer?.name || 'Peer'} declined the files.`,
        });
        return;
      }

      // Receiver accepted — establish parallel WebRTC DataChannels & stream files!
      const session = createSession({
        remotePeer: pending.targetPeer,
        role: 'sender',
        batchId,
        laneCount: pending.laneCount,
        forceLan: pending.forceLanOnly,
      });

      try {
        await session.createAndSendOffers();
        await session.sendFiles(pending.fileItems);
      } catch (err) {
        addToast({
          type: 'error',
          title: 'Transfer failed',
          message: err.message,
          duration: 7000,
        });
        pushHistory({
          name:
            pending.fileItems.length === 1
              ? pending.fileItems[0].file.name
              : `${pending.fileItems.length} files`,
          size: pending.fileItems.reduce((s, f) => s + f.file.size, 0),
          direction: 'send',
          peerName: pending.targetPeer.name,
          status: err.message?.toLowerCase().includes('cancel')
            ? TRANSFER_STATUS.CANCELLED
            : TRANSFER_STATUS.FAILED,
          error: err.message,
          completedAt: new Date().toISOString(),
        });
        session.cancel(err.message);
      } finally {
        setTimeout(() => {
          removeActiveByBatch(batchId);
        }, 4500);
      }
    };

    const onWebrtcOffer = async ({ fromPeer, sdp, lane = 0, transferId }) => {
      if (!fromPeer?.id) return;
      let session = sessionsRef.current.get(fromPeer.id);
      if (!session || session.role !== 'receiver') {
        session = createSession({
          remotePeer: fromPeer,
          role: 'receiver',
          batchId: transferId || makeId(),
        });
      }
      try {
        await session.handleOffer(sdp, lane);
      } catch (err) {
        addToast({
          type: 'error',
          title: 'WebRTC negotiation failed',
          message: err.message,
        });
      }
    };

    const onWebrtcAnswer = async ({ fromPeerId, sdp, lane = 0 }) => {
      const session = sessionsRef.current.get(fromPeerId);
      if (!session) return;
      try {
        await session.handleAnswer(sdp, lane);
      } catch (err) {
        addToast({
          type: 'error',
          title: 'WebRTC answer error',
          message: err.message,
        });
      }
    };

    const onIceCandidate = async ({ fromPeerId, lane = 0, candidate }) => {
      const session = sessionsRef.current.get(fromPeerId);
      if (!session) return;
      await session.handleIceCandidate(candidate, lane);
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    socket.on(SIGNALING_EVENTS.SESSION_WELCOME, onWelcome);
    socket.on(SIGNALING_EVENTS.ROOM_JOINED, onRoomJoined);
    socket.on(SIGNALING_EVENTS.ROOM_PEERS, onRoomPeers);
    socket.on(SIGNALING_EVENTS.ROOM_ERROR, onRoomError);
    socket.on(SIGNALING_EVENTS.PAIR_REQUEST, onPairRequest);
    socket.on(SIGNALING_EVENTS.PAIR_CANCEL, onPairCancel);
    socket.on(SIGNALING_EVENTS.PAIR_RESPONSE, onPairResponse);
    socket.on(SIGNALING_EVENTS.WEBRTC_OFFER, onWebrtcOffer);
    socket.on(SIGNALING_EVENTS.WEBRTC_ANSWER, onWebrtcAnswer);
    socket.on(SIGNALING_EVENTS.WEBRTC_ICE_CANDIDATE, onIceCandidate);

    if (socket.connected) {
      onConnect();
    }

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      socket.off(SIGNALING_EVENTS.SESSION_WELCOME, onWelcome);
      socket.off(SIGNALING_EVENTS.ROOM_JOINED, onRoomJoined);
      socket.off(SIGNALING_EVENTS.ROOM_PEERS, onRoomPeers);
      socket.off(SIGNALING_EVENTS.ROOM_ERROR, onRoomError);
      socket.off(SIGNALING_EVENTS.PAIR_REQUEST, onPairRequest);
      socket.off(SIGNALING_EVENTS.PAIR_CANCEL, onPairCancel);
      socket.off(SIGNALING_EVENTS.PAIR_RESPONSE, onPairResponse);
      socket.off(SIGNALING_EVENTS.WEBRTC_OFFER, onWebrtcOffer);
      socket.off(SIGNALING_EVENTS.WEBRTC_ANSWER, onWebrtcAnswer);
      socket.off(SIGNALING_EVENTS.WEBRTC_ICE_CANDIDATE, onIceCandidate);
      for (const session of sessionsRef.current.values()) {
        session.close();
      }
      sessionsRef.current.clear();
    };
  }, [addToast, createSession, pushHistory, removeActiveByBatch]);

  // Clean up WebRTC sessions when a peer leaves
  useEffect(() => {
    const aliveIds = new Set(peers.map((p) => p.id));
    for (const peerId of Array.from(sessionsRef.current.keys())) {
      if (!aliveIds.has(peerId)) {
        destroySessionForPeer(peerId);
      }
    }
  }, [peers, destroySessionForPeer]);

  const selectedPeer = useMemo(
    () => peers.find((p) => p.id === selectedPeerId && p.id !== selfPeer?.id) || null,
    [peers, selectedPeerId, selfPeer]
  );

  // ---- User Actions ----
  const handleRenameSelf = (newName) => {
    saveName(newName);
    socketRef.current?.emit(SIGNALING_EVENTS.SESSION_RENAME, { name: newName }, (res) => {
      if (res?.ok) {
        addToast({ type: 'success', title: 'Name updated', message: res.peer.name });
      }
    });
  };

  const handleSwitchNearby = () => {
    setJoiningRoom(true);
    socketRef.current?.emit(SIGNALING_EVENTS.ROOM_JOIN_NEARBY, {}, () => {
      setJoiningRoom(false);
    });
  };

  const handleCreatePrivateRoom = () => {
    setJoiningRoom(true);
    socketRef.current?.emit(SIGNALING_EVENTS.ROOM_CREATE, {}, (res) => {
      setJoiningRoom(false);
      if (res?.ok) {
        addToast({
          type: 'success',
          title: 'Private room created',
          message: `Share code ${res.roomCode} or scan the QR code.`,
        });
      }
    });
  };

  const handleJoinPrivateRoom = (code) => {
    setJoiningRoom(true);
    socketRef.current?.emit(SIGNALING_EVENTS.ROOM_JOIN, { code }, (res) => {
      setJoiningRoom(false);
      if (res?.ok) {
        addToast({
          type: 'success',
          title: 'Joined private room',
          message: `Code ${res.roomCode}`,
        });
      }
    });
  };

  const handleSendFiles = (fileList) => {
    if (!selectedPeer || !socketRef.current) {
      addToast({
        type: 'error',
        title: 'No recipient selected',
        message: 'Select an online device first.',
      });
      return;
    }

    const batchId = makeId();
    const fileItems = fileList.map((file) => ({
      id: makeId(),
      file,
    }));

    pendingOutgoingRef.current.set(batchId, {
      targetPeer: selectedPeer,
      fileItems,
      chunkSize,
      laneCount: parallelLanes,
      forceLanOnly,
    });

    for (const item of fileItems) {
      upsertActiveTransfer(`${batchId}-${item.id}`, {
        batchId,
        fileId: item.id,
        name: item.file.name,
        totalBytes: item.file.size,
        transferredBytes: 0,
        progress: 0,
        speedBps: 0,
        etaSeconds: null,
        status: TRANSFER_STATUS.REQUESTING,
        direction: 'send',
        peerName: selectedPeer.name,
      });
    }

    socketRef.current.emit(
      SIGNALING_EVENTS.PAIR_REQUEST,
      {
        targetPeerId: selectedPeer.id,
        batchId,
        laneCount: parallelLanes,
        forceLanOnly,
        files: fileItems.map((it) => ({
          id: it.id,
          name: it.file.name,
          size: it.file.size,
          mimeType: it.file.type || 'application/octet-stream',
        })),
      },
      (ack) => {
        if (!ack?.ok) {
          pendingOutgoingRef.current.delete(batchId);
          removeActiveByBatch(batchId);
          addToast({
            type: 'error',
            title: 'Could not reach peer',
            message: ack?.message || 'Peer is no longer available.',
          });
        } else {
          const total = fileItems.reduce((s, f) => s + f.file.size, 0);
          addToast({
            type: 'info',
            title: 'Waiting for approval',
            message: `Asked ${selectedPeer.name} to accept ${fileItems.length} file(s) (${formatBytes(total)}).`,
          });
        }
      }
    );
  };

  const handleAcceptIncoming = async () => {
    if (!incomingRequest) return;
    setAcceptingIncoming(true);
    try {
      // Must run inside user gesture so showSaveFilePicker / showDirectoryPicker works!
      const prepared = await prepareReceiverHandles(incomingRequest.files);
      const session = createSession({
        remotePeer: incomingRequest.fromPeer,
        role: 'receiver',
        batchId: incomingRequest.batchId,
        laneCount: incomingRequest.laneCount || parallelLanesRef.current,
        forceLan:
          typeof incomingRequest.forceLanOnly === 'boolean'
            ? incomingRequest.forceLanOnly
            : forceLanOnlyRef.current,
      });
      session.preparedWriterHandles = prepared;
      await session.init();

      socketRef.current?.emit(SIGNALING_EVENTS.PAIR_RESPONSE, {
        targetPeerId: incomingRequest.fromPeer.id,
        batchId: incomingRequest.batchId,
        accepted: true,
      });

      setIncomingRequest(null);
    } catch (err) {
      if (err?.name === 'AbortError') {
        // User dismissed the file save dialog — do not error harshly
        addToast({
          type: 'info',
          title: 'Save dialog cancelled',
          message: 'Click Accept again when ready, or Decline the transfer.',
        });
      } else {
        addToast({
          type: 'error',
          title: 'Could not start receiving',
          message: err.message,
        });
      }
    } finally {
      setAcceptingIncoming(false);
    }
  };

  const handleDeclineIncoming = () => {
    if (!incomingRequest) return;
    socketRef.current?.emit(SIGNALING_EVENTS.PAIR_RESPONSE, {
      targetPeerId: incomingRequest.fromPeer.id,
      batchId: incomingRequest.batchId,
      accepted: false,
      reason: 'Recipient declined the transfer.',
    });
    setIncomingRequest(null);
  };

  const handleCancelBatch = (batchId) => {
    const pending = pendingOutgoingRef.current.get(batchId);
    if (pending) {
      pendingOutgoingRef.current.delete(batchId);
      socketRef.current?.emit(SIGNALING_EVENTS.PAIR_CANCEL, {
        targetPeerId: pending.targetPeer.id,
        batchId,
      });
      removeActiveByBatch(batchId);
      return;
    }

    for (const session of sessionsRef.current.values()) {
      if (session.batchId === batchId) {
        session.cancel('Cancelled by user.');
      }
    }
    removeActiveByBatch(batchId);
  };

  return (
    <div className="bg-grid-pattern flex min-h-screen flex-col">
      <Header
        signalingStatus={signalingStatus}
        roomMode={roomMode}
        roomCode={roomCode}
        peerCount={peers.length}
        onCopyLink={(url) =>
          addToast({ type: 'success', title: 'Pairing link copied', message: url })
        }
      />

      <main className="mx-auto w-full max-w-7xl flex-1 space-y-5 px-4 py-5 sm:px-6 sm:py-6">
        {/* Top Row: Pairing / QR + Online Devices */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <PairingCard
              roomMode={roomMode}
              roomCode={roomCode}
              joiningRoom={joiningRoom}
              onSwitchNearby={handleSwitchNearby}
              onCreatePrivateRoom={handleCreatePrivateRoom}
              onJoinPrivateRoom={handleJoinPrivateRoom}
              onToast={addToast}
            />
          </div>
          <div className="lg:col-span-5">
            <DevicesCard
              peers={peers}
              selfPeer={selfPeer}
              selectedPeerId={selectedPeerId}
              peerConnectionKinds={peerConnectionKinds}
              peerConnectionDetails={peerConnectionDetails}
              onSelectPeer={setSelectedPeerId}
              onRenameSelf={handleRenameSelf}
            />
          </div>
        </div>

        {/* Transfer Workspace + Session History */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-8">
            <TransferZone
              selectedPeer={selectedPeer}
              chunkSize={chunkSize}
              onChunkSizeChange={setChunkSize}
              parallelLanes={parallelLanes}
              onParallelLanesChange={setParallelLanes}
              forceLanOnly={forceLanOnly}
              onForceLanOnlyChange={setForceLanOnly}
              verifyHash={verifyHash}
              onVerifyHashChange={setVerifyHash}
              receiverCaps={receiverCaps}
              activeTransfers={activeTransfers}
              onSendFiles={handleSendFiles}
              onCancelBatch={handleCancelBatch}
            />
          </div>
          <div className="lg:col-span-4">
            <ActivityCard
              history={history}
              onClear={() => setHistory([])}
            />
          </div>
        </div>
      </main>

      <footer className="border-t border-slate-800/70 py-4 text-center text-[11px] text-slate-500">
        LocalDrop • Encrypted WebRTC P2P DataChannels • Signaling exchanges metadata only,
        never file contents
      </footer>

      <IncomingRequestModal
        request={incomingRequest}
        receiverCaps={receiverCaps}
        accepting={acceptingIncoming}
        onAccept={handleAcceptIncoming}
        onDecline={handleDeclineIncoming}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
