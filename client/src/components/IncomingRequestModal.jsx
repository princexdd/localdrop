import { AlertTriangle, Check, Download, X } from 'lucide-react';
import FileIcon from './FileIcon.jsx';
import { formatBytes } from '../lib/format.js';

export default function IncomingRequestModal({
  request,
  receiverCaps,
  accepting,
  onAccept,
  onDecline,
}) {
  if (!request) return null;

  const { fromPeer, files = [], totalBytes = 0 } = request;
  const maxFile = Math.max(0, ...files.map((f) => f.size || 0));
  const exceedsFallbackLimit =
    !receiverCaps?.supportsDirectDiskWrite &&
    maxFile > (receiverCaps?.safeMemoryFallbackBytes || 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
    >
      <div className="glass-card animate-fade-in-up w-full max-w-md rounded-2xl p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-blue-500/35 bg-blue-500/15 text-blue-300">
              <Download className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-white">
                Incoming File Transfer
              </h3>
              <p className="text-xs text-slate-400">
                From <strong className="text-slate-200">{fromPeer?.name}</strong> (
                {fromPeer?.label || fromPeer?.os})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onDecline}
            disabled={accepting}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-50"
            aria-label="Decline transfer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* File list */}
        <div className="mt-4 max-h-48 space-y-2 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/60 p-3">
          {files.map((file) => (
            <div key={file.id} className="flex items-center gap-2.5">
              <FileIcon name={file.name} mimeType={file.mimeType} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-white">{file.name}</p>
                <p className="text-[11px] text-slate-400">{formatBytes(file.size)}</p>
              </div>
            </div>
          ))}
        </div>

        <p className="mt-3 text-xs text-slate-400">
          Total: <strong className="text-white">{files.length}</strong>{' '}
          {files.length === 1 ? 'file' : 'files'} •{' '}
          <strong className="text-blue-300">{formatBytes(totalBytes)}</strong>
          {receiverCaps?.supportsDirectDiskWrite && (
            <span className="ml-1 text-emerald-300">
              • Streams straight to disk
            </span>
          )}
        </p>

        {exceedsFallbackLimit && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/15 p-3 text-xs text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>
              A file exceeds this browser’s safe memory fallback limit (
              {Math.round(
                (receiverCaps?.safeMemoryFallbackBytes || 0) / (1024 * 1024)
              )}{' '}
              MB). Open LocalDrop in desktop Chrome or Edge to stream it directly to disk.
            </span>
          </div>
        )}

        <div className="mt-5 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onDecline}
            disabled={accepting}
            className="rounded-xl border border-slate-700 bg-slate-800/75 px-4 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
          >
            Decline
          </button>
          <button
            type="button"
            onClick={onAccept}
            disabled={accepting || exceedsFallbackLimit}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:from-blue-500 hover:to-indigo-500 disabled:opacity-50"
          >
            <Check className="h-4 w-4" />
            {accepting
              ? 'Opening…'
              : receiverCaps?.supportsDirectDiskWrite
                ? files.length > 1
                  ? 'Accept & Pick Folder'
                  : 'Accept & Save'
                : 'Accept Transfer'}
          </button>
        </div>
      </div>
    </div>
  );
}
