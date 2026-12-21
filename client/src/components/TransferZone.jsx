import { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FolderOpen,
  HardDriveDownload,
  Info,
  Send,
  ShieldCheck,
  UploadCloud,
  Wifi,
  Zap,
} from 'lucide-react';
import { CHUNK_SIZE_OPTIONS, PARALLEL_LANE_OPTIONS } from '@shared/constants.js';
import FileIcon from './FileIcon.jsx';
import {
  formatBytes,
  formatEta,
  formatSpeed,
  shortenHash,
} from '../lib/format.js';

export default function TransferZone({
  selectedPeer,
  chunkSize,
  onChunkSizeChange,
  parallelLanes,
  onParallelLanesChange,
  forceLanOnly,
  onForceLanOnlyChange,
  verifyHash,
  onVerifyHashChange,
  receiverCaps,
  activeTransfers,
  onSendFiles,
  onCancelBatch,
}) {
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);

  const canSend = Boolean(selectedPeer);

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (canSend && !dragging) setDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget.contains(e.relatedTarget)) return;
    setDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    if (!canSend) return;
    const list = Array.from(e.dataTransfer?.files || []);
    if (list.length > 0) onSendFiles(list);
  };

  const handleInputChange = (e) => {
    const list = Array.from(e.target.files || []);
    if (list.length > 0 && canSend) {
      onSendFiles(list);
    }
    e.target.value = '';
  };

  return (
    <section className="glass-card rounded-2xl p-5">
      {/* Top Toolbar: Recipient + Chunk Size */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-400">Recipient:</span>
          {selectedPeer ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-500/35 bg-blue-500/15 px-3 py-1 font-semibold text-blue-200">
              <Send className="h-3 w-3" />
              {selectedPeer.name}
            </span>
          ) : (
            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 font-medium text-amber-200">
              Select a device above first
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => onForceLanOnlyChange(!forceLanOnly)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
              forceLanOnly
                ? 'border-blue-500/45 bg-blue-500/20 text-blue-200'
                : 'border-slate-700/80 bg-slate-900/80 text-slate-300 hover:border-slate-500'
            }`}
            title="Force pure host ICE candidates (no STUN/TURN) to verify true LAN-only speed."
          >
            <Wifi className="h-3.5 w-3.5" />
            {forceLanOnly ? 'Pure Host: ON' : 'Pure Host: OFF'}
          </button>
          <button
            type="button"
            onClick={() => onVerifyHashChange(!verifyHash)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
              verifyHash
                ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                : 'border-amber-500/35 bg-amber-500/15 text-amber-300'
            }`}
            title="Toggle SHA-256 verification. Turning it off can boost speed on slower phone CPUs (byte length is still checked)."
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {verifyHash ? 'SHA-256: ON' : 'SHA-256: OFF'}
          </button>
          <div className="inline-flex items-center gap-1">
            <Zap className="h-3.5 w-3.5 text-violet-400" />
            <select
              id="parallel-lanes-select"
              value={parallelLanes}
              onChange={(e) => onParallelLanesChange(Number(e.target.value))}
              className="rounded-lg border border-slate-700/80 bg-slate-950/80 px-2 py-1 text-xs font-medium text-slate-200 outline-none focus:border-indigo-500/60"
              title="Parallel independent RTCPeerConnections"
            >
              {PARALLEL_LANE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} — {opt.note}
                </option>
              ))}
            </select>
          </div>
          <label htmlFor="chunk-size-select" className="text-slate-400">
            Chunk:
          </label>
          <select
            id="chunk-size-select"
            value={chunkSize}
            onChange={(e) => onChunkSizeChange(Number(e.target.value))}
            className="rounded-lg border border-slate-700/80 bg-slate-950/80 px-2 py-1 text-xs font-medium text-slate-200 outline-none focus:border-indigo-500/60"
          >
            {CHUNK_SIZE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Drop Zone */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => canSend && inputRef.current?.click()}
        role="button"
        tabIndex={canSend ? 0 : -1}
        onKeyDown={(e) => {
          if (canSend && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        className={`group relative flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-8 text-center transition duration-200 sm:py-10 ${
          !canSend
            ? 'cursor-not-allowed border-slate-800 bg-slate-950/35 opacity-75'
            : dragging
              ? 'cursor-copy scale-[1.005] border-indigo-400 bg-indigo-500/15'
              : 'cursor-pointer border-slate-700/80 bg-slate-950/45 hover:border-indigo-500/60 hover:bg-slate-900/65'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          onChange={handleInputChange}
          disabled={!canSend}
          className="hidden"
        />

        <div
          className={`flex h-14 w-14 items-center justify-center rounded-2xl border transition ${
            dragging
              ? 'scale-110 border-indigo-400 bg-indigo-500/25 text-indigo-200'
              : canSend
                ? 'border-indigo-500/30 bg-gradient-to-br from-blue-500/20 to-violet-500/20 text-blue-300 group-hover:scale-105'
                : 'border-slate-800 bg-slate-900 text-slate-500'
          }`}
        >
          <UploadCloud className="h-7 w-7" />
        </div>

        <h2 className="mt-4 text-base font-semibold text-white sm:text-lg">
          {!canSend
            ? 'Choose an online device to send files'
            : dragging
              ? `Drop to send directly to ${selectedPeer.name}`
              : `Send directly to ${selectedPeer.name}`}
        </h2>
        <p className="mt-1 max-w-lg text-xs text-slate-400 sm:text-sm">
          Encrypted peer-to-peer WebRTC DataChannel with backpressure and streaming SHA-256.
          Files never touch any server or cloud storage.
        </p>

        {canSend && (
          <span className="mt-4 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-indigo-600/25 transition group-hover:from-blue-500 group-hover:to-violet-500">
            <FolderOpen className="h-4 w-4" />
            Choose Files to Send
          </span>
        )}
      </div>

      {/* Receiver Storage Capability & Pure Host Notice */}
      <div className="mt-4 space-y-2">
        {forceLanOnly && (
          <div className="flex items-start gap-2.5 rounded-xl border border-blue-500/25 bg-blue-500/10 px-3.5 py-2 text-xs text-blue-200">
            <Wifi className="mt-0.5 h-4 w-4 shrink-0 text-blue-400" />
            <p className="leading-relaxed">
              <strong>Pure Host (LAN-Only) is ON.</strong> Uses zero STUN/TURN — only direct
              local Wi-Fi/hotspot <code className="font-mono">host</code> candidates. Toggle{' '}
              <strong>Pure Host: OFF</strong> if transferring across different networks or if
              mDNS blocks direct connection.
            </p>
          </div>
        )}
        <div
          className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs ${
            receiverCaps?.supportsDirectDiskWrite
              ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-200'
              : 'border-amber-500/25 bg-amber-500/10 text-amber-200'
          }`}
        >
        {receiverCaps?.supportsDirectDiskWrite ? (
          <HardDriveDownload className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
        ) : (
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
        )}
        <p className="leading-relaxed">
          {receiverCaps?.supportsDirectDiskWrite ? (
            <>
              <strong>Receiving mode: Direct Disk Streaming.</strong> This browser supports
              the File System Access API — incoming multi-GB files stream straight to disk
              with minimal RAM usage.
            </>
          ) : (
            <>
              <strong>Receiving mode: Browser Memory Fallback.</strong> This browser (e.g.,
              iPhone Safari or Firefox) does not support direct disk streaming yet. Files up
              to{' '}
              <strong>
                {Math.round((receiverCaps?.safeMemoryFallbackBytes || 0) / (1024 * 1024))} MB
              </strong>{' '}
              are supported safely; larger files are refused instead of crashing the tab.
            </>
          )}
        </p>
        </div>
      </div>

      {/* Active Live Transfers */}
      {activeTransfers.length > 0 && (
        <div className="mt-4 space-y-2.5">
          <p className="px-1 text-xs font-semibold tracking-wide text-slate-300 uppercase">
            Active Transfers ({activeTransfers.length})
          </p>
          {activeTransfers.map((tr) => {
            const isVerifying = tr.status === 'verifying';
            const isRequesting = tr.status === 'requesting';
            const isDone = tr.status === 'completed';
            const isFailed = tr.status === 'failed';

            return (
              <div
                key={`${tr.batchId}-${tr.fileId}`}
                className="rounded-xl border border-slate-800/90 bg-slate-900/80 p-3"
              >
                <div className="flex items-center gap-3">
                  <FileIcon name={tr.name} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-sm font-medium text-white">
                        {tr.name}
                      </p>
                      <div className="flex shrink-0 items-center gap-2">
                        {tr.connectionLabel && (
                          <span className="hidden rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300 sm:inline">
                            {tr.connectionLabel}
                          </span>
                        )}
                        {!isDone && !isFailed && (
                          <button
                            type="button"
                            onClick={() => onCancelBatch(tr.batchId)}
                            className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-200 transition hover:border-rose-500/50 hover:bg-rose-500/20 hover:text-rose-200"
                          >
                            Cancel
                          </button>
                        )}
                        {isDone && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Verified
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-400">
                      <span className="capitalize text-slate-300">
                        {tr.direction === 'send' ? 'Sending to' : 'Receiving from'}{' '}
                        {tr.peerName}
                      </span>
                      <span>
                        {formatBytes(tr.transferredBytes)} / {formatBytes(tr.totalBytes)}
                      </span>
                      {isRequesting && (
                        <span className="text-amber-300">Waiting for peer approval…</span>
                      )}
                      {tr.status === 'active' && (
                        <>
                          <span className="font-mono font-semibold text-blue-300">
                            {formatSpeed(tr.speedBps)}
                          </span>
                          <span>ETA {formatEta(tr.etaSeconds)}</span>
                          <span>{(tr.progress || 0).toFixed(1)}%</span>
                        </>
                      )}
                      {isVerifying && (
                        <span className="text-indigo-300">Verifying SHA-256…</span>
                      )}
                      {isDone && tr.sha256 && (
                        <span className="inline-flex items-center gap-1 font-mono text-emerald-300">
                          <ShieldCheck className="h-3 w-3" />
                          {shortenHash(tr.sha256)}
                        </span>
                      )}
                    </div>

                    {isFailed && tr.error && (
                      <p className="mt-1 flex items-center gap-1 text-[11px] text-rose-300">
                        <AlertCircle className="h-3 w-3 shrink-0" />
                        {tr.error}
                      </p>
                    )}

                    {tr.connectionSummary && (
                      <p className="mt-1 font-mono text-[10px] text-slate-400/90">
                        {tr.connectionSummary}
                      </p>
                    )}

                    {(tr.status === 'active' || isVerifying || isRequesting) && (
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="progress-stripe h-full rounded-full bg-gradient-to-r from-blue-500 via-indigo-500 to-violet-500 transition-all duration-150"
                          style={{
                            width: `${isRequesting ? 8 : Math.max(2, tr.progress || 0)}%`,
                          }}
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
