import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Globe,
  KeyRound,
  LogIn,
  Maximize2,
  Plus,
  QrCode,
  ShieldCheck,
  Wifi,
  X,
} from 'lucide-react';
import { copyToClipboard, formatRoomCode } from '../lib/format.js';

export default function PairingCard({
  roomMode,
  roomCode,
  onSwitchNearby,
  onCreatePrivateRoom,
  onJoinPrivateRoom,
  joiningRoom,
  onToast,
}) {
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [joinInput, setJoinInput] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [qrExpanded, setQrExpanded] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  const shareUrl =
    roomMode === 'private' && roomCode && roomCode !== 'NEARBY'
      ? `${window.location.origin}/?room=${roomCode}`
      : window.location.origin;

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(shareUrl, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0B1020', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [shareUrl]);

  const handleCopyUrl = async () => {
    const ok = await copyToClipboard(shareUrl);
    if (ok) {
      setCopiedUrl(true);
      onToast?.({ type: 'success', title: 'Pairing link copied', message: shareUrl });
      setTimeout(() => setCopiedUrl(false), 1800);
    }
  };

  const handleCopyCode = async () => {
    if (!roomCode || roomCode === 'NEARBY') return;
    const ok = await copyToClipboard(roomCode);
    if (ok) {
      setCopiedCode(true);
      onToast?.({
        type: 'success',
        title: 'Room code copied',
        message: formatRoomCode(roomCode),
      });
      setTimeout(() => setCopiedCode(false), 1800);
    }
  };

  const handleJoinSubmit = (e) => {
    e.preventDefault();
    const cleaned = joinInput.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleaned.length < 4) {
      onToast?.({
        type: 'error',
        title: 'Invalid room code',
        message: 'Enter the 6-character code shown on the other device.',
      });
      return;
    }
    onJoinPrivateRoom(cleaned);
    setJoinInput('');
  };

  return (
    <>
      <section className="glass-card flex flex-col justify-between rounded-2xl p-5">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
          {/* Client-side QR Code */}
          <div className="flex shrink-0 flex-col items-center">
            <button
              type="button"
              onClick={() => qrDataUrl && setQrExpanded(true)}
              className="group relative flex h-36 w-36 items-center justify-center overflow-hidden rounded-2xl border border-slate-700/70 bg-white p-2 shadow-lg transition hover:scale-[1.02] hover:border-indigo-400"
              title="Tap to enlarge pairing QR code"
            >
              {qrDataUrl ? (
                <>
                  <img
                    src={qrDataUrl}
                    alt={`QR code for ${shareUrl}`}
                    className="h-full w-full rounded-lg object-contain"
                  />
                  <span className="absolute right-1.5 bottom-1.5 flex h-6 w-6 items-center justify-center rounded-md bg-slate-900/80 text-white opacity-0 transition group-hover:opacity-100">
                    <Maximize2 className="h-3.5 w-3.5" />
                  </span>
                </>
              ) : (
                <QrCode className="h-10 w-10 text-slate-400" />
              )}
            </button>
            <span className="mt-2 text-[11px] font-medium text-slate-400">
              {roomMode === 'private' ? 'Scan to join room' : 'Scan to open LocalDrop'}
            </span>
          </div>

          {/* Pairing Modes & Room Controls */}
          <div className="min-w-0 flex-1">
            {/* Mode Switcher */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onSwitchNearby}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  roomMode === 'nearby'
                    ? 'border-blue-500/40 bg-blue-500/20 text-blue-200'
                    : 'border-slate-700/80 bg-slate-900/70 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Wifi className="h-3.5 w-3.5" />
                Nearby (Same Network)
              </button>
              <button
                type="button"
                onClick={onCreatePrivateRoom}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  roomMode === 'private'
                    ? 'border-violet-500/40 bg-violet-500/20 text-violet-200'
                    : 'border-slate-700/80 bg-slate-900/70 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Plus className="h-3.5 w-3.5" />
                {roomMode === 'private' ? 'New Private Room' : 'Create Private Room'}
              </button>
            </div>

            {roomMode === 'private' && roomCode && roomCode !== 'NEARBY' ? (
              <div className="mt-3">
                <p className="text-xs text-slate-400">
                  Private room code (works on same Wi-Fi <strong className="text-slate-200">or</strong> different networks):
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyCode}
                    className="inline-flex items-center gap-2.5 rounded-xl border border-violet-500/40 bg-slate-950/80 px-4 py-2 font-mono text-lg font-bold tracking-widest text-violet-200 transition hover:border-violet-400"
                    title="Click to copy room code"
                  >
                    <KeyRound className="h-4 w-4 text-violet-400" />
                    {formatRoomCode(roomCode)}
                    {copiedCode ? (
                      <Check className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <Copy className="h-4 w-4 text-slate-400" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-3.5 py-2.5 text-xs font-semibold text-white transition hover:from-blue-500 hover:to-indigo-500"
                  >
                    {copiedUrl ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        Link Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy Invite Link
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-3">
                <p className="text-xs text-slate-400">
                  Devices sharing the same Wi-Fi or mobile hotspot are grouped automatically
                  using a salted one-way hash (raw IPs are never shown).
                </p>
                <div className="mt-2 flex items-center gap-2 rounded-xl border border-indigo-500/25 bg-slate-950/75 p-2 pl-3">
                  <Globe className="h-4 w-4 shrink-0 text-blue-400" />
                  <span className="min-w-0 flex-1 truncate font-mono text-xs text-blue-200 sm:text-sm">
                    {shareUrl}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:from-blue-500 hover:to-indigo-500"
                  >
                    {copiedUrl ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy Link
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* Join Room by Code */}
            <form onSubmit={handleJoinSubmit} className="mt-3 flex items-center gap-2">
              <input
                type="text"
                value={joinInput}
                onChange={(e) => setJoinInput(e.target.value.toUpperCase())}
                maxLength={7}
                placeholder="Enter room code (e.g. K7M-4QP)"
                className="min-w-0 flex-1 rounded-xl border border-slate-700/80 bg-slate-950/70 px-3 py-2 font-mono text-xs tracking-wider text-white placeholder:font-sans placeholder:tracking-normal placeholder:text-slate-500 outline-none transition focus:border-violet-500/60"
              />
              <button
                type="submit"
                disabled={joiningRoom}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/85 px-3.5 py-2 text-xs font-semibold text-slate-100 transition hover:border-violet-400/50 hover:bg-slate-700 disabled:opacity-50"
              >
                <LogIn className="h-3.5 w-3.5" />
                Join
              </button>
            </form>
          </div>
        </div>

        {/* Collapsible Connectivity & Browser Limits Guide */}
        <div className="mt-4 border-t border-slate-800/80 pt-3">
          <button
            type="button"
            onClick={() => setShowHelp((v) => !v)}
            className="flex w-full items-center justify-between text-left text-xs font-medium text-slate-400 transition hover:text-indigo-300"
          >
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5" />
              How WebRTC P2P, Hotspot &amp; Safari Limits Work
            </span>
            {showHelp ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>

          {showHelp && (
            <div className="animate-fade-in-up mt-3 space-y-2 rounded-xl border border-slate-800 bg-slate-950/65 p-3.5 text-xs leading-relaxed text-slate-300">
              <p>
                <strong className="text-emerald-300">Zero cloud file storage:</strong> The
                signaling server only exchanges tiny SDP/ICE connection messages. Once
                paired, all file bytes travel <strong className="text-white">directly</strong>{' '}
                between browsers over an encrypted WebRTC DataChannel.
              </p>
              <p>
                <strong className="text-white">Same Wi-Fi / Hotspot:</strong> Open LocalDrop
                on both devices to see each other automatically (or scan the QR code / enter
                a private room code). Note: some iOS hotspot configurations isolate client
                devices; if direct P2P fails, try hosting Windows Mobile Hotspot or using an
                optional TURN relay.
              </p>
              <p>
                <strong className="text-white">Large files &amp; Safari:</strong> Chrome and
                Edge stream multi-GB files directly to disk via the File System Access API.
                iPhone Safari and Firefox do not expose direct disk streaming, so files over
                ~500 MB are blocked from buffering silently into RAM to prevent tab crashes.
              </p>
              <p>
                <strong className="text-white">Different networks:</strong> Use a{' '}
                <strong>Private Room</strong> code. Direct P2P works via STUN on many
                networks; strict corporate/mobile carrier NATs may require an optional TURN
                relay (which consumes relay bandwidth).
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Enlarged QR Modal */}
      {qrExpanded && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-md"
          onClick={() => setQrExpanded(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="glass-card animate-fade-in-up w-full max-w-sm rounded-3xl p-6 text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">Scan to Pair</h3>
              <button
                type="button"
                onClick={() => setQrExpanded(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 inline-block rounded-2xl bg-white p-4 shadow-2xl">
              <img
                src={qrDataUrl}
                alt={`QR code for ${shareUrl}`}
                className="h-64 w-64 object-contain"
              />
            </div>
            {roomMode === 'private' && roomCode !== 'NEARBY' && (
              <p className="mt-3 font-mono text-xl font-bold tracking-widest text-violet-300">
                {formatRoomCode(roomCode)}
              </p>
            )}
            <p className="mt-2 font-mono text-xs text-blue-300 break-all">
              {shareUrl}
            </p>
          </div>
        </div>
      )}
    </>
  );
}
