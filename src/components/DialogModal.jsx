import { useEffect, useId, useRef } from "react";
import { AlertTriangle, CheckCircle2, Info, Loader2, ShieldAlert, X } from "lucide-react";

const TONE_CONFIG = {
  primary: {
    icon: Info,
    iconWrapClass: "bg-blue-500/10 text-accent border border-blue-500/25",
    confirmClass: "bg-accent hover:bg-accent-hover text-white dark:text-slate-950"
  },
  success: {
    icon: CheckCircle2,
    iconWrapClass: "bg-emerald-500/10 text-success border border-emerald-500/25",
    confirmClass: "bg-success hover:bg-emerald-800 dark:hover:bg-emerald-300 text-white dark:text-slate-950"
  },
  warning: {
    icon: AlertTriangle,
    iconWrapClass: "bg-amber-500/10 text-warning border border-amber-500/25",
    confirmClass: "bg-warning hover:bg-amber-800 dark:hover:bg-amber-300 text-white dark:text-slate-950"
  },
  danger: {
    icon: ShieldAlert,
    iconWrapClass: "bg-rose-500/10 text-danger border border-rose-500/25",
    confirmClass: "bg-danger hover:bg-rose-800 dark:hover:bg-rose-300 text-white dark:text-slate-950"
  }
};

export default function DialogModal({
  open = false,
  title = "",
  description = "",
  details = [],
  note = "",
  tone = "primary",
  confirmLabel = "Teruskan",
  cancelLabel = "Batal",
  hideCancel = false,
  isBusy = false,
  onConfirm = null,
  onCancel = null,
  children = null
}) {
  const dialogRef = useRef(null);
  const confirmButtonRef = useRef(null);
  const cancelButtonRef = useRef(null);
  const closingFromPropRef = useRef(false);
  const titleId = useId();
  const descriptionId = useId();

  const toneConfig = TONE_CONFIG[tone] || TONE_CONFIG.primary;
  const ToneIcon = toneConfig.icon;
  const hasDescription = typeof description === "string" && description.trim() !== "";
  const hasNote = typeof note === "string" && note.trim() !== "";
  const detailItems = Array.isArray(details) ? details.filter((item) => item && item.label) : [];

  function requestCancel() {
    if (!isBusy && typeof onCancel === "function") {
      onCancel();
    }
  }

  function handleConfirm() {
    if (!isBusy && typeof onConfirm === "function") {
      onConfirm();
    }
  }

  function handleCancel(event) {
    event.preventDefault();
    requestCancel();
  }

  function handleClose() {
    if (closingFromPropRef.current) {
      closingFromPropRef.current = false;
      return;
    }
    requestCancel();
  }

  function handleDialogClick(event) {
    const dialog = dialogRef.current;
    if (!dialog || isBusy || event.target !== dialog) {
      return;
    }

    const rect = dialog.getBoundingClientRect();
    const clickedInside =
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom;

    if (!clickedInside) {
      requestCancel();
    }
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    if (open) {
      closingFromPropRef.current = false;
      if (!dialog.open) {
        dialog.showModal();
        const targetButton =
          tone === "danger" || tone === "warning"
            ? cancelButtonRef.current || confirmButtonRef.current
            : confirmButtonRef.current || cancelButtonRef.current;
        if (targetButton && typeof targetButton.focus === "function") {
          targetButton.focus();
        }
      }
    } else if (dialog.open) {
      closingFromPropRef.current = true;
      dialog.close();
    }
  }, [open, tone]);

  useEffect(() => {
    const dialog = dialogRef.current;
    return () => {
      if (dialog && dialog.open) {
        closingFromPropRef.current = true;
        dialog.close();
      }
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={hasDescription ? descriptionId : undefined}
      onCancel={handleCancel}
      onClose={handleClose}
      onClick={handleDialogClick}
    >
      {open ? (
        <div className="p-5 sm:p-6 space-y-5">
          <div className="flex items-start gap-3.5">
            <div className={`shrink-0 p-2.5 rounded-xl ${toneConfig.iconWrapClass}`}>
              <ToneIcon className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <h2
                id={titleId}
                className="text-base sm:text-lg font-bold tracking-tight text-ink leading-snug"
              >
                {title}
              </h2>
              {hasDescription ? (
                <p
                  id={descriptionId}
                  className="text-sm text-ink-muted leading-relaxed break-words"
                >
                  {description}
                </p>
              ) : null}
            </div>
            {!hideCancel ? (
              <button
                type="button"
                onClick={requestCancel}
                disabled={isBusy}
                aria-label="Tutup dialog"
                className="shrink-0 -mt-1.5 -mr-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-ink-muted hover:text-ink hover:bg-surface-muted transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          {detailItems.length > 0 ? (
            <dl className="rounded-lg bg-surface-muted border border-line divide-y divide-line overflow-hidden">
              {detailItems.map((item, idx) => (
                <div
                  key={`${item.label}-${idx}`}
                  className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1 sm:gap-4"
                >
                  <dt className="text-xs font-medium text-ink-muted shrink-0">
                    {item.label}
                  </dt>
                  <dd
                    className={`text-xs sm:text-sm font-semibold text-ink sm:text-right ${
                      item.mono ? "font-mono break-all" : "break-words"
                    } ${item.tabular ? "tabular-nums" : ""}`}
                  >
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}

          {children ? <div className="min-w-0">{children}</div> : null}

          {hasNote ? (
            <p className="text-xs text-ink-muted leading-relaxed rounded-lg border border-line bg-surface px-3.5 py-2.5 break-words">
              {note}
            </p>
          ) : null}

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-1">
            {!hideCancel ? (
              <button
                ref={cancelButtonRef}
                type="button"
                onClick={requestCancel}
                disabled={isBusy}
                className="min-h-[44px] w-full sm:w-auto px-4 py-2.5 rounded-lg border border-line bg-surface-elevated hover:bg-surface-muted text-sm font-semibold text-ink transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {cancelLabel}
              </button>
            ) : null}
            <button
              ref={confirmButtonRef}
              type="button"
              onClick={handleConfirm}
              disabled={isBusy}
              className={`min-h-[44px] w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${toneConfig.confirmClass}`}
            >
              {isBusy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : null}
              <span>{confirmLabel}</span>
            </button>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}