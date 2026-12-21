import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  formatBytes,
  formatClockTime,
  formatSpeed,
  shortenHash,
} from '../lib/format.js';

const STATUS_BADGES = {
  requesting: {
    label: 'Pending',
    className: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  active: {
    label: 'Transferring',
    className: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
  },
  verifying: {
    label: 'Verifying',
    className: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  },
  completed: {
    label: 'Verified',
    className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  declined: {
    label: 'Declined',
    className: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
  },
  cancelled: {
    label: 'Cancelled',
    className: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  failed: {
    label: 'Failed',
    className: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  },
};

export default function ActivityCard({ history, onClear }) {
  return (
    <section className="glass-card flex flex-col rounded-2xl p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-violet-500/25 bg-violet-500/15 text-violet-400">
            <Activity className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">Session History</h2>
            <p className="text-[11px] text-slate-400">
              In-browser only • clears when tab closes
            </p>
          </div>
        </div>
        {history.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-400 transition hover:bg-slate-800 hover:text-white"
            title="Clear session history"
          >
            <Trash2 className="h-3 w-3" />
            Clear
          </button>
        )}
      </div>

      <div className="mt-4 space-y-2 overflow-y-auto pr-1 max-h-[380px]">
        {history.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-4 py-10 text-center">
            <Activity className="h-5 w-5 text-slate-600" />
            <p className="mt-2 text-xs text-slate-400">
              No peer-to-peer transfers in this session yet
            </p>
          </div>
        ) : (
          history.map((item) => {
            const isSend = item.direction === 'send';
            const badge = STATUS_BADGES[item.status] || STATUS_BADGES.completed;

            return (
              <div
                key={item.id}
                className="rounded-xl border border-slate-800/85 bg-slate-900/65 p-3"
              >
                <div className="flex items-start gap-2.5">
                  <div
                    className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
                      isSend
                        ? 'border-blue-500/30 bg-blue-500/15 text-blue-300'
                        : 'border-violet-500/30 bg-violet-500/15 text-violet-300'
                    }`}
                  >
                    {isSend ? (
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    ) : (
                      <ArrowDownLeft className="h-3.5 w-3.5" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-semibold text-white">
                        {item.name}
                      </p>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                    </div>

                    <p className="mt-0.5 truncate text-[11px] text-slate-400">
                      {isSend ? `To ${item.peerName}` : `From ${item.peerName}`}
                    </p>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-400">
                      <span>{formatBytes(item.size)}</span>
                      {item.avgSpeedBps > 0 && (
                        <span className="font-mono text-blue-300">
                          {formatSpeed(item.avgSpeedBps)}
                        </span>
                      )}
                      {item.connectionLabel && (
                        <span className="text-slate-300">{item.connectionLabel}</span>
                      )}
                      {item.completedAt && (
                        <span className="text-slate-500">
                          {formatClockTime(item.completedAt)}
                        </span>
                      )}
                    </div>

                    {item.status === 'completed' && item.sha256 && (
                      <div className="mt-1 flex items-center gap-1 font-mono text-[10px] text-emerald-300/85">
                        <CheckCircle2 className="h-3 w-3 shrink-0" />
                        <ShieldCheck className="h-3 w-3 shrink-0" />
                        <span>SHA-256 {shortenHash(item.sha256)}</span>
                      </div>
                    )}

                    {item.connectionSummary && (
                      <p className="mt-0.5 truncate font-mono text-[10px] text-slate-500">
                        {item.connectionSummary}
                      </p>
                    )}

                    {(item.status === 'failed' || item.status === 'cancelled') && item.error && (
                      <p className="mt-1 flex items-center gap-1 text-[10px] text-rose-300">
                        <XCircle className="h-3 w-3 shrink-0" />
                        <span className="truncate">{item.error}</span>
                      </p>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
