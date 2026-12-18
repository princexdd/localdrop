import { Check, Copy, Radio, RefreshCw, ShieldCheck, WifiOff } from 'lucide-react';
import { useState } from 'react';
import { copyToClipboard, formatRoomCode } from '../lib/format.js';

export default function Header({
  signalingStatus,
  roomMode,
  roomCode,
  peerCount,
  onCopyLink,
}) {
  const [copied, setCopied] = useState(false);
  const isConnected = signalingStatus === 'connected';
  const isWaking = signalingStatus === 'connecting';

  const handleCopy = async () => {
    const shareUrl =
      roomMode === 'private' && roomCode && roomCode !== 'NEARBY'
        ? `${window.location.origin}/?room=${roomCode}`
        : window.location.origin;
    const ok = await copyToClipboard(shareUrl);
    if (ok) {
      setCopied(true);
      onCopyLink?.(shareUrl);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#070B14]/85 backdrop-blur-xl">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        {/* Brand */}
        <div className="flex items-center gap-3">
          <div className="relative flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 via-indigo-500 to-violet-600 shadow-lg shadow-indigo-600/25">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              className="h-5 w-5 text-white"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 3v12" />
              <path d="m7 8 5-5 5 5" />
              <path d="M5 17a7 7 0 0 0 14 0" />
            </svg>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight text-white">
                Local
                <span className="bg-gradient-to-r from-blue-400 to-violet-400 bg-clip-text text-transparent">
                  Drop
                </span>
              </h1>
              <span className="hidden items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-emerald-300 uppercase sm:inline-flex">
                <ShieldCheck className="h-3 w-3" />
                Direct P2P
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              WebRTC device-to-device • zero cloud file storage
            </p>
          </div>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="hidden items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-indigo-500/50 hover:bg-slate-800 md:flex"
            title="Copy pairing link"
          >
            <span className="text-slate-400">
              {roomMode === 'private' ? 'Room:' : 'Mode:'}
            </span>
            <span className="font-mono font-semibold text-blue-300">
              {roomMode === 'private' ? formatRoomCode(roomCode) : 'Nearby Auto'}
            </span>
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-slate-400" />
            )}
          </button>

          <div
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium ${
              isConnected
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : isWaking
                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
            }`}
          >
            <span className="relative flex h-2 w-2">
              {isConnected && (
                <span className="animate-pulse-ring absolute inline-flex h-full w-full rounded-full bg-emerald-400" />
              )}
              <span
                className={`relative inline-flex h-2 w-2 rounded-full ${
                  isConnected
                    ? 'bg-emerald-400'
                    : isWaking
                      ? 'bg-amber-400'
                      : 'bg-rose-400'
                }`}
              />
            </span>
            {isConnected ? (
              <>
                <Radio className="hidden h-3.5 w-3.5 sm:block" />
                <span>Signaling Live</span>
                <span className="hidden text-emerald-200/70 sm:inline">
                  • {peerCount} {peerCount === 1 ? 'device' : 'devices'}
                </span>
              </>
            ) : isWaking ? (
              <>
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                <span>Connecting…</span>
              </>
            ) : (
              <>
                <WifiOff className="h-3.5 w-3.5" />
                <span>Offline</span>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
