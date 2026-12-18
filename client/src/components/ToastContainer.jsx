import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

const STYLES = {
  success: {
    border: 'border-emerald-500/30 bg-emerald-950/85 text-emerald-100',
    icon: CheckCircle2,
    iconColor: 'text-emerald-400',
  },
  error: {
    border: 'border-rose-500/35 bg-rose-950/90 text-rose-100',
    icon: AlertCircle,
    iconColor: 'text-rose-400',
  },
  info: {
    border: 'border-indigo-500/30 bg-slate-900/95 text-slate-100',
    icon: Info,
    iconColor: 'text-indigo-400',
  },
};

export default function ToastContainer({ toasts, onDismiss }) {
  if (!toasts.length) return null;
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-4 left-4 z-50 flex flex-col items-end gap-2 sm:left-auto sm:w-full sm:max-w-sm"
    >
      {toasts.map((toast) => {
        const style = STYLES[toast.type] || STYLES.info;
        const Icon = style.icon;
        return (
          <div
            key={toast.id}
            className={`animate-fade-in-up pointer-events-auto flex w-full items-start gap-3 rounded-xl border px-3.5 py-3 shadow-2xl backdrop-blur-md ${style.border}`}
          >
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${style.iconColor}`} />
            <div className="min-w-0 flex-1 text-sm leading-snug">
              {toast.title && <p className="font-semibold">{toast.title}</p>}
              {toast.message && (
                <p className="mt-0.5 text-xs opacity-85 break-words">
                  {toast.message}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="rounded-md p-1 opacity-60 transition hover:bg-white/10 hover:opacity-100"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
