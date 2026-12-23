import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";

const MAX_TOASTS = 4;

const TONE_CONFIG = {
  info: {
    icon: Info,
    durationMs: 4500,
    cardClass: "border-l-accent",
    iconWrapClass: "bg-blue-500/10 text-accent",
    live: "polite",
    role: "status"
  },
  success: {
    icon: CheckCircle2,
    durationMs: 4500,
    cardClass: "border-l-success",
    iconWrapClass: "bg-emerald-500/10 text-success",
    live: "polite",
    role: "status"
  },
  warning: {
    icon: AlertTriangle,
    durationMs: 6500,
    cardClass: "border-l-warning",
    iconWrapClass: "bg-amber-500/10 text-warning",
    live: "assertive",
    role: "alert"
  },
  error: {
    icon: AlertCircle,
    durationMs: 8000,
    cardClass: "border-l-danger",
    iconWrapClass: "bg-rose-500/10 text-danger",
    live: "assertive",
    role: "alert"
  }
};

const ToastContext = createContext(null);

function ToastItem({ item, onDismiss }) {
  const config = TONE_CONFIG[item.tone] || TONE_CONFIG.info;
  const ToneIcon = config.icon;

  return (
    <div
      role={config.role}
      className={`toast-enter pointer-events-auto flex items-start gap-3 rounded-xl border-y border-r border-line border-l-4 ${config.cardClass} bg-surface-elevated p-3.5 text-ink shadow-lg`}
    >
      <div className={`shrink-0 rounded-lg p-1.5 ${config.iconWrapClass}`}>
        <ToneIcon className="h-4 w-4" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1 space-y-0.5 pt-0.5">
        {item.title ? (
          <p className="text-xs font-bold tracking-tight text-ink leading-snug break-words">
            {item.title}
          </p>
        ) : null}
        {item.message ? (
          <p className="text-xs text-ink-muted leading-relaxed break-words">
            {item.message}
          </p>
        ) : null}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(item.id)}
        aria-label="Tutup notifikasi"
        className="shrink-0 -my-1.5 -mr-1.5 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

export default function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timersRef = useRef(new Map());
  const nextIdRef = useRef(1);

  const dismissToast = useCallback((id) => {
    const timerId = timersRef.current.get(id);
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearToasts = useCallback(() => {
    timersRef.current.forEach((timerId) => {
      window.clearTimeout(timerId);
    });
    timersRef.current.clear();
    setToasts([]);
  }, []);

  const showToast = useCallback(({ title = "", message = "", tone = "info", durationMs } = {}) => {
    const cleanTitle = typeof title === "string" ? title.trim() : "";
    const cleanMessage = typeof message === "string" ? message.trim() : "";

    if (!cleanTitle && !cleanMessage) {
      return null;
    }

    const safeTone = Object.prototype.hasOwnProperty.call(TONE_CONFIG, tone) ? tone : "info";
    const config = TONE_CONFIG[safeTone];
    const resolvedDuration =
      typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0
        ? durationMs
        : config.durationMs;

    const id = nextIdRef.current;
    nextIdRef.current += 1;

    setToasts((prev) => {
      const next = [
        ...prev,
        {
          id,
          title: cleanTitle,
          message: cleanMessage,
          tone: safeTone,
          durationMs: resolvedDuration
        }
      ];
      return next.length > MAX_TOASTS ? next.slice(next.length - MAX_TOASTS) : next;
    });

    return id;
  }, []);

  useEffect(() => {
    const activeIds = new Set(toasts.map((item) => item.id));

    timersRef.current.forEach((timerId, id) => {
      if (!activeIds.has(id)) {
        window.clearTimeout(timerId);
        timersRef.current.delete(id);
      }
    });

    toasts.forEach((item) => {
      if (item.durationMs > 0 && !timersRef.current.has(item.id)) {
        const timerId = window.setTimeout(() => {
          dismissToast(item.id);
        }, item.durationMs);
        timersRef.current.set(item.id, timerId);
      }
    });
  }, [toasts, dismissToast]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timerId) => {
        window.clearTimeout(timerId);
      });
      timers.clear();
    };
  }, []);

  const contextValue = useMemo(
    () => ({
      showToast,
      dismissToast,
      clearToasts
    }),
    [showToast, dismissToast, clearToasts]
  );

  const politeToasts = toasts.filter((item) => (TONE_CONFIG[item.tone] || TONE_CONFIG.info).live === "polite");
  const assertiveToasts = toasts.filter((item) => (TONE_CONFIG[item.tone] || TONE_CONFIG.info).live === "assertive");

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      <div className="pointer-events-none fixed bottom-4 left-4 right-4 z-50 flex flex-col sm:left-auto sm:w-full sm:max-w-sm">
        <div
          aria-live="polite"
          aria-relevant="additions text"
          className={`flex flex-col gap-2.5 ${politeToasts.length > 0 && assertiveToasts.length > 0 ? "mb-2.5" : ""}`}
        >
          {politeToasts.map((item) => (
            <ToastItem key={item.id} item={item} onDismiss={dismissToast} />
          ))}
        </div>
        <div
          aria-live="assertive"
          aria-relevant="additions text"
          className="flex flex-col gap-2.5"
        >
          {assertiveToasts.map((item) => (
            <ToastItem key={item.id} item={item} onDismiss={dismissToast} />
          ))}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error("useToast wajib dipanggil di dalam ToastProvider.");
  }
  return context;
}