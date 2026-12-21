import { useState } from 'react';
import {
  Check,
  Laptop,
  Monitor,
  Pencil,
  Send,
  Smartphone,
  Tablet,
  Users,
  X,
} from 'lucide-react';
import { CONNECTION_KINDS } from '@shared/constants.js';
import { getConnectionLabel } from '../lib/webrtc.js';

function DeviceTypeIcon({ type }) {
  if (type === 'mobile') return <Smartphone className="h-4 w-4" />;
  if (type === 'tablet') return <Tablet className="h-4 w-4" />;
  if (type === 'laptop') return <Laptop className="h-4 w-4" />;
  return <Monitor className="h-4 w-4" />;
}

function ConnectionBadge({ kind }) {
  if (!kind || kind === CONNECTION_KINDS.DISCONNECTED) return null;
  const styles = {
    [CONNECTION_KINDS.DIRECT_LAN]:
      'border-emerald-500/35 bg-emerald-500/15 text-emerald-300',
    [CONNECTION_KINDS.DIRECT_P2P]:
      'border-sky-500/35 bg-sky-500/15 text-sky-300',
    [CONNECTION_KINDS.HAIRPIN_PUBLIC]:
      'border-amber-500/35 bg-amber-500/15 text-amber-300',
    [CONNECTION_KINDS.RELAYED]:
      'border-orange-500/35 bg-orange-500/15 text-orange-300',
    [CONNECTION_KINDS.CONNECTING]:
      'border-indigo-500/35 bg-indigo-500/15 text-indigo-300',
    [CONNECTION_KINDS.FAILED]:
      'border-rose-500/35 bg-rose-500/15 text-rose-300',
  };
  return (
    <span
      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
        styles[kind] || styles[CONNECTION_KINDS.CONNECTING]
      }`}
    >
      {getConnectionLabel(kind)}
    </span>
  );
}

export default function DevicesCard({
  peers,
  selfPeer,
  selectedPeerId,
  peerConnectionKinds,
  peerConnectionDetails,
  onSelectPeer,
  onRenameSelf,
}) {
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState('');

  const startEdit = () => {
    setDraftName(selfPeer?.name || '');
    setEditing(true);
  };

  const commitEdit = (e) => {
    e?.preventDefault();
    const trimmed = draftName.trim();
    if (trimmed) onRenameSelf(trimmed);
    setEditing(false);
  };

  const otherCount = peers.filter((p) => !selfPeer || p.id !== selfPeer.id).length;

  return (
    <section className="glass-card flex flex-col rounded-2xl p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-500/25 bg-indigo-500/15 text-indigo-400">
            <Users className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">Online Devices</h2>
            <p className="text-[11px] text-slate-400">
              {otherCount} {otherCount === 1 ? 'peer' : 'peers'} ready to pair
            </p>
          </div>
        </div>
      </div>

      <div className="mt-4 flex-1 space-y-2 overflow-y-auto pr-1 max-h-64">
        {peers.length === 0 ? (
          <div className="flex h-28 flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-950/40 text-center">
            <Users className="h-5 w-5 text-slate-600" />
            <p className="mt-2 text-xs text-slate-400">Connecting to signaling…</p>
          </div>
        ) : (
          peers.map((peer) => {
            const isSelf = selfPeer && peer.id === selfPeer.id;
            const isSelected = selectedPeerId === peer.id;
            const connKind = peerConnectionKinds.get(peer.id);
            const connDetails = peerConnectionDetails?.get(peer.id);

            return (
              <div
                key={peer.id}
                onClick={() => !isSelf && onSelectPeer(peer.id)}
                className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 transition ${
                  isSelf
                    ? 'border-indigo-500/30 bg-indigo-500/10'
                    : isSelected
                      ? 'cursor-pointer border-blue-400/60 bg-blue-500/15 ring-1 ring-blue-400/30'
                      : 'cursor-pointer border-slate-800/80 bg-slate-900/60 hover:border-slate-600'
                }`}
              >
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                    isSelf
                      ? 'border-indigo-400/40 bg-indigo-500/20 text-indigo-300'
                      : isSelected
                        ? 'border-blue-400/50 bg-blue-500/20 text-blue-200'
                        : 'border-slate-700/80 bg-slate-800/80 text-slate-300'
                  }`}
                >
                  <DeviceTypeIcon type={peer.type} />
                </div>

                <div className="min-w-0 flex-1">
                  {isSelf && editing ? (
                    <form
                      onSubmit={commitEdit}
                      className="flex items-center gap-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="text"
                        value={draftName}
                        onChange={(e) => setDraftName(e.target.value)}
                        maxLength={40}
                        autoFocus
                        className="w-full rounded-lg border border-indigo-400/60 bg-slate-950 px-2 py-1 text-xs text-white outline-none"
                        placeholder="Your device name"
                      />
                      <button
                        type="submit"
                        className="rounded-md bg-indigo-600 p-1 text-white hover:bg-indigo-500"
                        title="Save name"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditing(false)}
                        className="rounded-md bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
                        title="Cancel"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </form>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-white">
                          {peer.name}
                        </span>
                        {isSelf && (
                          <span className="rounded bg-indigo-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-200">
                            You
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-[11px] text-slate-400">
                          {peer.label || peer.os}
                        </span>
                        {!isSelf && <ConnectionBadge kind={connKind} />}
                      </div>
                      {!isSelf && connDetails?.summary && (
                        <p className="mt-0.5 truncate font-mono text-[10px] text-slate-400/90">
                          {connDetails.summary}
                        </p>
                      )}
                    </>
                  )}
                </div>

                {isSelf && !editing ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      startEdit();
                    }}
                    className="rounded-lg p-1.5 text-slate-400 transition hover:bg-indigo-500/20 hover:text-indigo-200"
                    title="Rename your device"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                ) : !isSelf ? (
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                      isSelected
                        ? 'bg-blue-600 text-white'
                        : 'border border-slate-700 bg-slate-800 text-slate-300'
                    }`}
                  >
                    <Send className="h-3 w-3" />
                    {isSelected ? 'Selected' : 'Select'}
                  </span>
                ) : null}
              </div>
            );
          })
        )}

        {otherCount === 0 && peers.length > 0 && (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-3 py-4 text-center text-xs text-slate-400">
            No other devices here yet. Open LocalDrop on your phone or share the room code.
          </div>
        )}
      </div>
    </section>
  );
}
