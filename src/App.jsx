import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Copy,
  FolderSearch,
  Inbox,
  Info,
  Loader2,
  Mail,
  Moon,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Sun,
  Terminal,
  Trash2,
  UserCheck,
  Users,
  XCircle
} from "lucide-react";
import {
  OFF_OU_PATH,
  clearDirectoryCache,
  executeTransfer,
  executeUnsuspend,
  fetchFreshOUsFromAdmin,
  getCachedDataFromSupabase,
  isValidOUPath,
  parseEmailInput,
  syncOUsToSupabase
} from "./lib/api.js";
import { getSupabase } from "./lib/config.js";
import { initRealtimeSync, teardownRealtimeSync } from "./lib/realtime.js";
import DialogModal from "./components/DialogModal.jsx";
import { useToast } from "./components/ToastProvider.jsx";

const BATCH_SIZE = 25;
const THEME_STORAGE_KEY = "gadmin_theme";
const SCHOOL_CODE_PATTERN = /SEKOLAH-(\d+)$/i;

const STATUS_CLASS_MAP = {
  loading: "text-amber-300",
  ready: "text-emerald-300",
  error: "text-rose-300"
};

function getStoredTheme() {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") {
      return saved;
    }
  } catch {
    return null;
  }
  return null;
}

function getSystemTheme() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "light";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyThemeClass(theme) {
  const root = document.documentElement;
  if (theme === "dark") {
    root.classList.add("dark");
    root.classList.remove("light");
  } else {
    root.classList.add("light");
    root.classList.remove("dark");
  }
}

function mapDirectoryData(ouList, kodList) {
  const schoolDict = {};

  if (Array.isArray(kodList)) {
    kodList.forEach((row) => {
      if (row && row.kod_ou) {
        schoolDict[String(row.kod_ou).trim()] = `${row.kod_sekolah} - ${row.nama_sekolah}`;
      }
    });
  }

  const options = [
    {
      text: "KUMPULAN OFF (Bersara/Berhenti/Pindah)",
      value: OFF_OU_PATH
    }
  ];
  const optionLookup = new Map();
  const pathSet = new Set();

  optionLookup.set(options[0].text, OFF_OU_PATH);
  pathSet.add(OFF_OU_PATH);

  (Array.isArray(ouList) ? ouList : []).forEach((path) => {
    if (!path || path === OFF_OU_PATH || pathSet.has(path)) {
      return;
    }

    let displayText = path;
    const match = path.match(SCHOOL_CODE_PATTERN);
    if (match && match[1]) {
      const extractedCode = match[1];
      if (schoolDict[extractedCode]) {
        displayText = `${schoolDict[extractedCode]} (${path})`;
      }
    }

    if (optionLookup.has(displayText)) {
      displayText = `${displayText} [${path}]`;
    }

    options.push({
      text: displayText,
      value: path
    });
    optionLookup.set(displayText, path);
    pathSet.add(path);
  });

  return {
    options,
    optionLookup,
    pathSet,
    schoolDict
  };
}

function formatSyncTime(timestamp) {
  if (!timestamp || typeof timestamp !== "number") {
    return "";
  }
  try {
    return new Intl.DateTimeFormat("ms-MY", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    }).format(new Date(timestamp));
  } catch {
    return "";
  }
}

export default function App() {
  const { showToast } = useToast();

  const [themePreference, setThemePreference] = useState(() => getStoredTheme());
  const [resolvedTheme, setResolvedTheme] = useState(() => getStoredTheme() || getSystemTheme());

  const [status, setStatus] = useState({
    text: "Memuatkan...",
    tone: "loading"
  });

  const [directory, setDirectory] = useState({
    options: [],
    optionLookup: new Map(),
    pathSet: new Set(),
    schoolDict: {}
  });
  const [directoryMeta, setDirectoryMeta] = useState({
    fetchedAt: null,
    isStale: false,
    errorMessage: ""
  });
  const [isLoadingDirectory, setIsLoadingDirectory] = useState(true);

  const [emailInput, setEmailInput] = useState("");
  const [ouSearchText, setOuSearchText] = useState("");
  const [ouError, setOuError] = useState("");

  const [activeOperation, setActiveOperation] = useState(null);
  const [batchProgress, setBatchProgress] = useState({
    current: 0,
    total: 0
  });
  const [counts, setCounts] = useState({
    success: 0,
    error: 0
  });
  const [logs, setLogs] = useState([]);
  const [dialogState, setDialogState] = useState(null);

  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef(null);
  const operationAbortRef = useRef(null);
  const operationLockRef = useRef(false);
  const refreshingRef = useRef(false);
  const logContainerRef = useRef(null);
  const logIdRef = useRef(1);

  const parsedEmails = useMemo(() => parseEmailInput(emailInput), [emailInput]);

  const resolvedTargetOU = useMemo(() => {
    const trimmed = ouSearchText.trim();
    if (!trimmed) {
      return "";
    }
    if (directory.optionLookup.has(trimmed)) {
      return directory.optionLookup.get(trimmed);
    }
    if (directory.pathSet.has(trimmed) && isValidOUPath(trimmed)) {
      return trimmed;
    }
    return "";
  }, [ouSearchText, directory]);

  const failedLogs = useMemo(() => logs.filter((item) => item.isError), [logs]);

  const isBusy = activeOperation !== null;
  const hasDirectoryOptions = directory.options.length > 0;
  const lastSyncLabel = formatSyncTime(directoryMeta.fetchedAt);
  const statusColorClass = STATUS_CLASS_MAP[status.tone] || STATUS_CLASS_MAP.loading;

  useEffect(() => {
    const nextTheme = themePreference || getSystemTheme();
    setResolvedTheme(nextTheme);
    applyThemeClass(nextTheme);
  }, [themePreference]);

  useEffect(() => {
    if (themePreference || typeof window.matchMedia !== "function") {
      return undefined;
    }

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = (event) => {
      const nextTheme = event.matches ? "dark" : "light";
      setResolvedTheme(nextTheme);
      applyThemeClass(nextTheme);
    };

    mediaQuery.addEventListener("change", handleChange);
    return () => {
      mediaQuery.removeEventListener("change", handleChange);
    };
  }, [themePreference]);

  useEffect(() => {
    const container = logContainerRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }, [logs]);

  const appendLogEntries = useCallback((entries) => {
    if (!mountedRef.current || !Array.isArray(entries) || entries.length === 0) {
      return;
    }

    const mapped = entries.map((entry) => {
      const id = logIdRef.current;
      logIdRef.current += 1;
      const entryStatus = entry && entry.status ? String(entry.status) : "Makluman";
      return {
        id,
        email: entry && entry.email ? String(entry.email) : "-",
        status: entryStatus,
        reason: entry && entry.reason ? String(entry.reason) : "",
        isError: entryStatus === "Gagal",
        isInfo: entryStatus === "Makluman"
      };
    });

    setLogs((prev) => [...prev, ...mapped]);
  }, []);

  const loadInitialData = useCallback(
    async (forceRefresh = false, silent = false) => {
      const requestSeq = loadSeqRef.current + 1;
      loadSeqRef.current = requestSeq;

      if (loadAbortRef.current) {
        loadAbortRef.current.abort();
      }

      const controller = new AbortController();
      loadAbortRef.current = controller;

      if (!silent) {
        setIsLoadingDirectory(true);
        setStatus({
          text: "Memuatkan Pangkalan Data...",
          tone: "loading"
        });
      }

      try {
        const data = await getCachedDataFromSupabase(forceRefresh, {
          signal: controller.signal
        });

        if (!mountedRef.current || requestSeq !== loadSeqRef.current) {
          return false;
        }

        const mapped = mapDirectoryData(data.ouList, data.kodList);
        setDirectory(mapped);
        setDirectoryMeta({
          fetchedAt: data.fetchedAt || Date.now(),
          isStale: Boolean(data.isStale),
          errorMessage: ""
        });
        setIsLoadingDirectory(false);

        if (!silent) {
          setStatus({
            text: data.isStale ? "Mod Cache Luar Talian" : "Sistem Sedia",
            tone: data.isStale ? "loading" : "ready"
          });
        }

        return true;
      } catch (error) {
        if (error && error.name === "AbortError") {
          return false;
        }

        if (!mountedRef.current || requestSeq !== loadSeqRef.current) {
          return false;
        }

        const message =
          error && typeof error.message === "string" && error.message
            ? error.message
            : "Gagal memuatkan data direktori daripada pangkalan data.";

        setIsLoadingDirectory(false);
        setDirectoryMeta((prev) => ({
          ...prev,
          errorMessage: message
        }));

        if (!silent) {
          setStatus({
            text: "Ralat Pangkalan Data",
            tone: "error"
          });
          showToast({
            title: "Gagal memuatkan data awal",
            message,
            tone: "error"
          });
        }

        return false;
      } finally {
        if (loadAbortRef.current === controller) {
          loadAbortRef.current = null;
        }
      }
    },
    [showToast]
  );

  useEffect(() => {
    mountedRef.current = true;
    let active = true;

    async function bootstrap() {
      await loadInitialData(false, false);

      if (!active || !mountedRef.current) {
        return;
      }

      try {
        const client = await getSupabase();
        if (!active || !mountedRef.current) {
          return;
        }

        await initRealtimeSync({
          supabaseClient: client,
          onRemoteChange: async () => {
            if (!mountedRef.current || refreshingRef.current) {
              return;
            }
            await clearDirectoryCache();
            if (!mountedRef.current || refreshingRef.current) {
              return;
            }
            await loadInitialData(true, true);
          },
          onReconnectSync: async () => {
            if (!mountedRef.current || refreshingRef.current) {
              return;
            }
            await loadInitialData(false, true);
          }
        });
      } catch {
        return;
      }
    }

    void bootstrap();

    return () => {
      active = false;
      mountedRef.current = false;
      if (loadAbortRef.current) {
        loadAbortRef.current.abort();
        loadAbortRef.current = null;
      }
      if (operationAbortRef.current) {
        operationAbortRef.current.abort();
        operationAbortRef.current = null;
      }
      void teardownRealtimeSync();
    };
  }, [loadInitialData]);

  function handleToggleTheme() {
    const nextTheme = resolvedTheme === "dark" ? "light" : "dark";
    setThemePreference(nextTheme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    } catch {
      return;
    }
  }

  function handleClearEmails() {
    setEmailInput("");
  }

  function handleOUInputChange(event) {
    setOuSearchText(event.target.value);
    if (ouError) {
      setOuError("");
    }
  }

  function validateEmailsBeforeRun(actionLabel) {
    if (parsedEmails.validEmails.length === 0) {
      showToast({
        title: "Senarai emel kosong",
        message: `Sila masukkan sekurang-kurangnya satu alamat emel yang sah untuk ${actionLabel}.`,
        tone: "warning"
      });
      return false;
    }

    if (parsedEmails.invalidEmails.length > 0) {
      showToast({
        title: "Format emel tidak sah dikesan",
        message: `Sila semak dan betulkan ${parsedEmails.invalidEmails.length} baris emel tidak sah sebelum meneruskan.`,
        tone: "warning"
      });
      return false;
    }

    return true;
  }

  function handleOpenResetDialog() {
    if (operationLockRef.current) {
      return;
    }
    setDialogState({
      type: "reset"
    });
  }

  function handleOpenUnsuspendDialog() {
    if (operationLockRef.current) {
      return;
    }
    if (!validateEmailsBeforeRun("pengaktifan semula")) {
      return;
    }
    setDialogState({
      type: "unsuspend",
      emails: parsedEmails.validEmails
    });
  }

  function handleOpenTransferDialog() {
    if (operationLockRef.current) {
      return;
    }
    if (!validateEmailsBeforeRun("pemindahan OU")) {
      return;
    }

    if (!ouSearchText.trim()) {
      setOuError("Sila cari dan pilih Destinasi OU daripada senarai terlebih dahulu.");
      showToast({
        title: "Destinasi OU diperlukan",
        message: "Sila pilih satu laluan OU daripada senarai carian.",
        tone: "warning"
      });
      return;
    }

    if (!resolvedTargetOU) {
      setOuError("Laluan OU tidak sepadan dengan senarai direktori. Pilih daripada senarai atau klik Segerak Admin.");
      showToast({
        title: "Laluan OU tidak sah",
        message: "Sila pilih laluan OU yang wujud dalam direktori yang dimuatkan.",
        tone: "warning"
      });
      return;
    }

    setOuError("");
    setDialogState({
      type: "transfer",
      emails: parsedEmails.validEmails,
      targetOU: resolvedTargetOU
    });
  }

  async function handleRefreshOUs() {
    if (operationLockRef.current) {
      return;
    }

    operationLockRef.current = true;
    refreshingRef.current = true;
    setActiveOperation("refresh");
    setOuError("");
    setStatus({
      text: "Menarik Direktori GWS...",
      tone: "loading"
    });

    const controller = new AbortController();
    operationAbortRef.current = controller;

    try {
      const freshOUs = await fetchFreshOUsFromAdmin({
        signal: controller.signal
      });

      if (!mountedRef.current) {
        return;
      }

      setStatus({
        text: "Menyegerak Supabase...",
        tone: "loading"
      });

      const syncResult = await syncOUsToSupabase(freshOUs, {
        signal: controller.signal
      });

      if (!mountedRef.current) {
        return;
      }

      const reloaded = await loadInitialData(true, false);
      setOuSearchText("");

      showToast({
        title: "Penyegerakan OU selesai",
        message: reloaded
          ? `Berjaya menyegerak ${syncResult.syncedCount} OU terkini daripada Google Admin.`
          : `${syncResult.syncedCount} OU berjaya disegerak ke Supabase, tetapi paparan gagal dimuat semula.`,
        tone: reloaded ? "success" : "warning"
      });
    } catch (error) {
      if (error && error.name === "AbortError") {
        return;
      }
      if (!mountedRef.current) {
        return;
      }

      const message =
        error && typeof error.message === "string" && error.message
          ? error.message
          : "Ralat tidak diketahui semasa penyegerakan direktori.";

      setStatus({
        text: "Gagal Menyegerak",
        tone: "error"
      });
      showToast({
        title: "Ralat penyegerakan",
        message,
        tone: "error"
      });
    } finally {
      if (operationAbortRef.current === controller) {
        operationAbortRef.current = null;
      }
      refreshingRef.current = false;
      operationLockRef.current = false;
      if (mountedRef.current) {
        setActiveOperation(null);
      }
    }
  }

  async function runBatchOperation(mode, emails, targetOU) {
    if (operationLockRef.current) {
      return;
    }

    operationLockRef.current = true;
    setActiveOperation(mode);
    setLogs([]);
    setCounts({ success: 0, error: 0 });

    const totalBatches = Math.ceil(emails.length / BATCH_SIZE);
    setBatchProgress({ current: 0, total: totalBatches });

    const controller = new AbortController();
    operationAbortRef.current = controller;

    let cumulativeSuccess = 0;
    let cumulativeError = 0;
    let aborted = false;

    try {
      for (let i = 0; i < totalBatches; i += 1) {
        if (controller.signal.aborted || !mountedRef.current) {
          aborted = true;
          break;
        }

        const chunk = emails.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE);
        setBatchProgress({ current: i + 1, total: totalBatches });
        setStatus({
          text:
            mode === "transfer"
              ? `Memproses Pukalan ${i + 1} dari ${totalBatches}...`
              : `Mengaktifkan Pukalan ${i + 1} dari ${totalBatches}...`,
          tone: "loading"
        });

        try {
          const result =
            mode === "transfer"
              ? await executeTransfer(targetOU, chunk, directory.schoolDict, {
                  signal: controller.signal
                })
              : await executeUnsuspend(chunk, {
                  signal: controller.signal
                });

          if (!mountedRef.current) {
            aborted = true;
            break;
          }

          cumulativeSuccess += result.successCount;
          cumulativeError += result.errorCount;
          setCounts({
            success: cumulativeSuccess,
            error: cumulativeError
          });

          if (result.logs.length > 0) {
            appendLogEntries(result.logs);
          } else {
            appendLogEntries([
              {
                email: `Pukalan ${i + 1}`,
                status: "Makluman",
                reason: "Tiada data log dipulangkan."
              }
            ]);
          }
        } catch (error) {
          if (error && error.name === "AbortError") {
            aborted = true;
            break;
          }

          if (!mountedRef.current) {
            aborted = true;
            break;
          }

          cumulativeError += chunk.length;
          setCounts({
            success: cumulativeSuccess,
            error: cumulativeError
          });

          appendLogEntries([
            {
              email: `Kumpulan Emel (Pukalan ${i + 1})`,
              status: "Gagal",
              reason:
                error && typeof error.message === "string" && error.message
                  ? error.message
                  : "Ralat pelayan atau rangkaian ketika menghubungi API."
            }
          ]);
        }
      }

      if (!aborted && mountedRef.current) {
        const doneLabel = mode === "transfer" ? "Pemindahan Selesai" : "Proses Pengaktifan Selesai";
        setStatus({
          text: doneLabel,
          tone: cumulativeError > 0 && cumulativeSuccess === 0 ? "error" : "ready"
        });
        showToast({
          title: doneLabel,
          message: `Keputusan: ${cumulativeSuccess} berjaya, ${cumulativeError} gagal.`,
          tone: cumulativeError > 0 ? "warning" : "success"
        });
      }
    } finally {
      if (operationAbortRef.current === controller) {
        operationAbortRef.current = null;
      }
      operationLockRef.current = false;
      if (mountedRef.current) {
        setActiveOperation(null);
        setBatchProgress({ current: 0, total: 0 });
      }
    }
  }

  function handleConfirmDialog() {
    if (!dialogState) {
      return;
    }

    const currentDialog = dialogState;
    setDialogState(null);

    if (currentDialog.type === "reset") {
      setEmailInput("");
      setOuSearchText("");
      setOuError("");
      setLogs([]);
      setCounts({ success: 0, error: 0 });
      setStatus({
        text: "Sistem Sedia (Reset Berjaya)",
        tone: "ready"
      });
      showToast({
        title: "Paparan ditetapkan semula",
        message: "Senarai emel, pilihan OU, dan log keputusan telah dikosongkan.",
        tone: "info"
      });
      return;
    }

    if (currentDialog.type === "transfer") {
      void runBatchOperation("transfer", currentDialog.emails, currentDialog.targetOU);
      return;
    }

    if (currentDialog.type === "unsuspend") {
      void runBatchOperation("unsuspend", currentDialog.emails, "");
    }
  }

  async function handleCopyFailedLogs() {
    if (failedLogs.length === 0) {
      return;
    }

    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
      showToast({
        title: "Salin tidak disokong",
        message: "Pelayar ini tidak menyokong akses papan keratan automatik.",
        tone: "error"
      });
      return;
    }

    const payload = failedLogs.map((item) => `${item.email}\t${item.reason}`).join("\n");

    try {
      await navigator.clipboard.writeText(payload);
      showToast({
        title: "Log gagal disalin",
        message: `${failedLogs.length} rekod gagal telah disalin ke papan keratan.`,
        tone: "success"
      });
    } catch {
      showToast({
        title: "Gagal menyalin log",
        message: "Sila beri kebenaran papan keratan pada pelayar anda.",
        tone: "error"
      });
    }
  }

  let dialogConfig = null;
  if (dialogState && dialogState.type === "reset") {
    dialogConfig = {
      title: "Tetapkan Semula Paparan",
      description: "Adakah anda pasti mahu mengosongkan semua input dan log keputusan pada paparan ini?",
      details: [
        { label: "Baris Emel", value: String(parsedEmails.totalLines), tabular: true },
        { label: "Rekod Log", value: String(logs.length), tabular: true }
      ],
      note: "Tindakan ini hanya membersihkan paparan semasa dan tidak mengubah sebarang data pada Google Admin atau Supabase.",
      tone: "warning",
      confirmLabel: "Reset Paparan"
    };
  } else if (dialogState && dialogState.type === "unsuspend") {
    dialogConfig = {
      title: "Pengesahan Pengaktifan Akaun",
      description: "Sistem akan mengaktifkan semula akaun-akaun ini (unsuspend) tanpa mengubah laluan OU semasa mereka.",
      details: [
        { label: "Jumlah Pengguna Sah", value: String(dialogState.emails.length), tabular: true },
        { label: "Tindakan", value: "Unsuspend Akaun" }
      ],
      note: "Akaun akan diproses secara pukal (25 akaun setiap kumpulan).",
      tone: "success",
      confirmLabel: "Aktifkan Akaun"
    };
  } else if (dialogState && dialogState.type === "transfer") {
    dialogConfig = {
      title: "Pengesahan Pemindahan Pukal",
      description: "Sila sahkan jumlah pengguna dan laluan Organizational Unit (OU) destinasi sebelum memulakan pemindahan.",
      details: [
        { label: "Jumlah Pengguna Sah", value: String(dialogState.emails.length), tabular: true },
        { label: "Destinasi OU", value: dialogState.targetOU, mono: true }
      ],
      note: "Pemakluman emel automatik akan dihantar kepada pentadbir sekolah yang terlibat melalui Google Apps Script.",
      tone: "primary",
      confirmLabel: "Teruskan Pemindahan"
    };
  }

  const invalidPreview = parsedEmails.invalidEmails.slice(0, 5);
  const remainingInvalid = parsedEmails.invalidEmails.length - invalidPreview.length;

  return (
    <div className="min-h-dvh flex flex-col bg-surface text-ink">
      <header className="bg-gradient-to-r from-blue-700 via-indigo-700 to-indigo-800 dark:from-slate-900 dark:via-indigo-950 dark:to-slate-900 text-white shadow-lg border-b border-indigo-900/40 dark:border-slate-800">
        <div className="max-w-6xl mx-auto px-4 py-4 sm:py-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="shrink-0 bg-white/10 p-2.5 rounded-xl border border-white/15">
              <Users className="w-6 h-6 sm:w-7 sm:h-7" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-2xl font-extrabold tracking-tight leading-tight truncate">
                Utiliti Penukaran OU Pukal
              </h1>
              <p className="text-xs sm:text-sm text-indigo-100/90 font-medium tracking-wide mt-0.5 truncate">
                Sistem Pengurusan Direktori GWS Hibrid
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 ml-auto">
            <div
              role="status"
              aria-live="polite"
              className="text-[11px] sm:text-xs font-mono bg-slate-950/35 px-3 py-2 rounded-full border border-white/15 flex items-center gap-1.5 min-h-[44px] max-w-[16rem] sm:max-w-xs"
            >
              <span className="hidden sm:inline text-indigo-200 shrink-0">Status:</span>
              <span className={`font-bold tracking-wide truncate ${statusColorClass}`}>
                {status.text}
              </span>
            </div>

            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={resolvedTheme === "dark" ? "Tukar ke mod cerah" : "Tukar ke mod gelap"}
              title={resolvedTheme === "dark" ? "Mod Cerah" : "Mod Gelap"}
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-white transition-colors"
            >
              {resolvedTheme === "dark" ? (
                <Sun className="w-5 h-5" aria-hidden="true" />
              ) : (
                <Moon className="w-5 h-5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-grow max-w-6xl mx-auto w-full px-4 py-6 sm:py-8 grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8">
        <section className="lg:col-span-5 flex flex-col gap-6 min-w-0">
          <div className="bg-sky-500/10 border border-sky-500/25 border-l-4 border-l-sky-600 dark:border-l-sky-400 p-4 rounded-r-xl shadow-sm">
            <h2 className="font-bold text-sky-900 dark:text-sky-200 flex items-center gap-2 mb-2 text-sm">
              <Info className="w-4 h-4 text-sky-700 dark:text-sky-300 shrink-0" aria-hidden="true" />
              <span>Arahan Operasi</span>
            </h2>
            <ul className="list-disc list-inside text-sky-900/85 dark:text-sky-100/85 text-xs space-y-1.5 ml-0.5 leading-relaxed">
              <li>
                Sistem ini beroperasi secara <strong className="font-semibold">stateless</strong> (tiada emel pengguna disimpan).
              </li>
              <li>
                Tampal senarai emel (satu emel satu baris). Pendua akan ditapis secara automatik.
              </li>
              <li>
                Pilih destinasi <strong className="font-semibold">Organizational Unit (OU)</strong> daripada senarai yang dimuatkan.
              </li>
            </ul>
          </div>

          <div className="bg-surface-elevated p-5 rounded-xl shadow-sm border border-line flex-grow flex flex-col min-w-0">
            <div className="flex items-center justify-between gap-2 mb-3">
              <label
                htmlFor="emailInput"
                className="text-sm font-bold text-ink flex items-center gap-2 min-w-0"
              >
                <Mail className="w-4 h-4 text-ink-muted shrink-0" aria-hidden="true" />
                <span className="truncate">Senarai Emel Pengguna</span>
              </label>
              <span
                className={`text-xs font-mono tabular-nums px-2.5 py-1 rounded-md border shrink-0 ${
                  parsedEmails.validEmails.length > 0
                    ? "bg-blue-500/10 text-accent border-blue-500/25 font-bold"
                    : "bg-surface-muted text-ink-muted border-line"
                }`}
              >
                {parsedEmails.validEmails.length} emel sah
              </span>
            </div>

            <textarea
              id="emailInput"
              value={emailInput}
              onChange={(event) => setEmailInput(event.target.value)}
              disabled={isBusy}
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              className="w-full flex-grow border border-line rounded-lg p-4 text-sm font-mono bg-surface text-ink placeholder:text-ink-muted/70 focus:outline-none focus:ring-2 focus:ring-accent/40 focus:border-accent transition-colors resize-y min-h-[260px] sm:min-h-[300px] disabled:opacity-60 disabled:cursor-not-allowed"
              placeholder={"pengguna1@moe-dl.edu.my\npengguna2@moe-dl.edu.my\n..."}
            />

            {parsedEmails.duplicateCount > 0 ? (
              <div className="mt-3 rounded-lg bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-xs text-warning flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <p>
                  <span className="font-bold tabular-nums">{parsedEmails.duplicateCount}</span> baris emel pendua dikesan dan akan diabaikan secara automatik.
                </p>
              </div>
            ) : null}

            {parsedEmails.invalidEmails.length > 0 ? (
              <div
                role="alert"
                className="mt-3 rounded-lg bg-rose-500/10 border border-rose-500/25 px-3 py-2.5 text-xs text-danger space-y-1.5"
              >
                <div className="flex items-start gap-2 font-semibold">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    <span className="tabular-nums">{parsedEmails.invalidEmails.length}</span> baris bukan format emel yang sah:
                  </span>
                </div>
                <ul className="pl-6 font-mono text-[11px] space-y-0.5 break-all">
                  {invalidPreview.map((badLine, idx) => (
                    <li key={`${badLine}-${idx}`}>{badLine}</li>
                  ))}
                  {remainingInvalid > 0 ? (
                    <li className="font-sans italic">
                      dan <span className="tabular-nums">{remainingInvalid}</span> baris lagi...
                    </li>
                  ) : null}
                </ul>
              </div>
            ) : null}

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={handleClearEmails}
                disabled={isBusy || emailInput.length === 0}
                className="min-h-[44px] inline-flex items-center gap-1.5 text-xs font-semibold text-danger hover:bg-rose-500/10 px-3.5 py-2 rounded-lg transition-colors border border-transparent hover:border-rose-500/25 disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Trash2 className="w-4 h-4" aria-hidden="true" />
                <span>Kosongkan Senarai</span>
              </button>
            </div>
          </div>
        </section>

        <section className="lg:col-span-7 flex flex-col gap-6 min-w-0">
          <div className="bg-surface-elevated p-5 sm:p-6 rounded-xl shadow-sm border border-line min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <label
                htmlFor="ouSearchInput"
                className="text-sm font-bold text-ink flex items-center gap-2"
              >
                <FolderSearch className="w-4 h-4 text-ink-muted shrink-0" aria-hidden="true" />
                <span>Cari &amp; Pilih Destinasi OU</span>
              </label>

              {hasDirectoryOptions ? (
                <span className="text-[11px] font-mono text-ink-muted tabular-nums">
                  {directory.options.length} OU dimuatkan
                  {lastSyncLabel ? ` · ${lastSyncLabel}` : ""}
                </span>
              ) : null}
            </div>

            {isLoadingDirectory && !hasDirectoryOptions ? (
              <div className="flex flex-col sm:flex-row gap-3" aria-busy="true" aria-label="Sedang memuatkan senarai OU">
                <div className="h-[44px] flex-grow rounded-lg bg-surface-muted animate-pulse" />
                <div className="h-[44px] w-full sm:w-40 rounded-lg bg-surface-muted animate-pulse" />
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <div className="relative flex-grow min-w-0">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                    <Search className="w-4 h-4 text-ink-muted" aria-hidden="true" />
                  </div>
                  <input
                    type="text"
                    id="ouSearchInput"
                    list="ouDataList"
                    value={ouSearchText}
                    onChange={handleOUInputChange}
                    disabled={isBusy || !hasDirectoryOptions}
                    placeholder={
                      hasDirectoryOptions
                        ? "Cari Kod, Nama Sekolah atau OFF..."
                        : "Tiada data OU. Sila Segerak Admin."
                    }
                    className="block w-full min-h-[44px] pl-10 pr-4 py-2.5 border border-line rounded-lg bg-surface text-ink placeholder:text-ink-muted/75 focus:outline-none focus:ring-2 focus:ring-accent/40 focus:border-accent text-sm transition-colors truncate disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                  <datalist id="ouDataList">
                    {directory.options.map((ou) => (
                      <option key={ou.value} value={ou.text} />
                    ))}
                  </datalist>
                </div>

                <button
                  type="button"
                  onClick={handleRefreshOUs}
                  disabled={isBusy}
                  title="Tarik semula struktur OU daripada Google Admin ke Supabase"
                  className="min-h-[44px] shrink-0 inline-flex justify-center items-center gap-2 px-4 py-2.5 border border-line shadow-sm text-sm font-semibold rounded-lg text-ink bg-surface-elevated hover:bg-surface-muted hover:text-accent transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {activeOperation === "refresh" ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>Segerak Admin</span>
                </button>
              </div>
            )}

            {directoryMeta.errorMessage && !hasDirectoryOptions ? (
              <div
                role="alert"
                className="mt-3 rounded-lg bg-rose-500/10 border border-rose-500/25 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-2 text-xs text-danger min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="break-words">{directoryMeta.errorMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void loadInitialData(true, false)}
                  disabled={isBusy}
                  className="min-h-[44px] shrink-0 px-3.5 py-2 rounded-lg bg-danger text-white dark:text-slate-950 text-xs font-semibold hover:opacity-90 transition-opacity disabled:opacity-50"
                >
                  Cuba Semula
                </button>
              </div>
            ) : null}

            {directoryMeta.isStale && hasDirectoryOptions ? (
              <div className="mt-3 rounded-lg bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-xs text-warning flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Memaparkan cache tempatan kerana sambungan pangkalan data tergendala.</span>
                </span>
                <button
                  type="button"
                  onClick={() => void loadInitialData(true, false)}
                  disabled={isBusy}
                  className="min-h-[44px] px-2.5 text-xs font-bold underline hover:opacity-80 disabled:opacity-50"
                >
                  Muat Semula
                </button>
              </div>
            ) : null}

            {resolvedTargetOU ? (
              <p className="mt-3 text-xs text-success bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-3 py-2 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span className="min-w-0 break-all">
                  Destinasi disahkan: <strong className="font-mono">{resolvedTargetOU}</strong>
                </span>
              </p>
            ) : null}

            {ouError ? (
              <p role="alert" className="mt-3 text-xs text-danger flex items-start gap-1.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{ouError}</span>
              </p>
            ) : null}

            <div className="mt-6 pt-5 border-t border-line">
              <div className="flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={handleOpenResetDialog}
                  disabled={isBusy}
                  className="min-h-[44px] w-full sm:w-auto inline-flex justify-center items-center gap-2 py-2.5 px-4 border border-line rounded-lg shadow-sm text-sm font-bold text-ink bg-surface-elevated hover:bg-surface-muted transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <RotateCcw className="w-4 h-4 text-ink-muted" aria-hidden="true" />
                  <span>Reset Paparan</span>
                </button>

                <button
                  type="button"
                  onClick={handleOpenUnsuspendDialog}
                  disabled={isBusy}
                  title="Aktifkan semula senarai akaun (Unsuspend)"
                  className="min-h-[44px] w-full sm:w-auto inline-flex justify-center items-center gap-2 py-2.5 px-4 border border-success rounded-lg shadow-sm text-sm font-bold text-success bg-emerald-500/10 hover:bg-success hover:text-white dark:hover:text-slate-950 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {activeOperation === "unsuspend" ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <UserCheck className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>
                    {activeOperation === "unsuspend" ? "Sedang Mengaktifkan..." : "Aktifkan Akaun"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleOpenTransferDialog}
                  disabled={isBusy || !hasDirectoryOptions}
                  className="min-h-[44px] w-full sm:flex-1 inline-flex justify-center items-center gap-2 py-2.5 px-5 rounded-lg shadow-sm text-sm font-bold text-white dark:text-slate-950 bg-accent hover:bg-accent-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {activeOperation === "transfer" ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Send className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>
                    {activeOperation === "transfer" ? "Sedang Memproses..." : "Laksanakan Pukal"}
                  </span>
                </button>
              </div>
            </div>
          </div>

          <div className="bg-surface-elevated p-5 sm:p-6 rounded-xl shadow-sm border border-line flex-grow flex flex-col min-h-[360px] min-w-0">
            <div className="flex flex-wrap justify-between items-center gap-3 border-b border-line pb-4 mb-4">
              <h2 className="text-sm font-bold text-ink flex items-center gap-2">
                <Terminal className="w-4 h-4 text-ink-muted shrink-0" aria-hidden="true" />
                <span>Log Keputusan</span>
              </h2>

              <div className="flex flex-wrap items-center gap-2.5">
                {failedLogs.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => void handleCopyFailedLogs()}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-500/30 bg-rose-500/10 text-danger text-xs font-semibold hover:bg-rose-500/20 transition-colors"
                  >
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      Salin Gagal (<span className="tabular-nums">{failedLogs.length}</span>)
                    </span>
                  </button>
                ) : null}

                <div className="text-xs font-mono bg-surface-muted px-3 py-2 rounded-lg border border-line flex items-center gap-2 min-h-[44px]">
                  <div className="flex items-center gap-1.5">
                    <span className="text-success font-bold text-sm tabular-nums">
                      {counts.success}
                    </span>
                    <span className="text-ink-muted">Berjaya</span>
                  </div>
                  <div className="h-4 w-px bg-line" aria-hidden="true" />
                  <div className="flex items-center gap-1.5">
                    <span className="text-danger font-bold text-sm tabular-nums">
                      {counts.error}
                    </span>
                    <span className="text-ink-muted">Gagal</span>
                  </div>
                </div>
              </div>
            </div>

            {batchProgress.total > 0 ? (
              <div
                role="status"
                aria-live="polite"
                className="mb-3 rounded-lg bg-blue-500/10 border border-blue-500/25 px-3.5 py-2.5 text-xs text-accent flex items-center gap-2 font-semibold"
              >
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                <span>
                  Memproses pukalan{" "}
                  <span className="tabular-nums">
                    {batchProgress.current} / {batchProgress.total}
                  </span>
                </span>
              </div>
            ) : null}

            <div
              ref={logContainerRef}
              role="log"
              aria-live="polite"
              aria-relevant="additions"
              className="flex-grow overflow-y-auto max-h-[420px] space-y-2 pr-1.5 text-sm custom-scrollbar bg-surface rounded-lg p-2.5 border border-line"
            >
              {logs.length === 0 ? (
                <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-ink-muted space-y-3 p-4 text-center">
                  <div className="bg-surface-muted p-4 rounded-full border border-line">
                    <Inbox className="w-7 h-7 text-ink-muted/70" aria-hidden="true" />
                  </div>
                  <p className="text-xs font-medium">
                    Tiada log untuk dipaparkan. Sila mulakan proses.
                  </p>
                </div>
              ) : (
                logs.map((log) => (
                  <article
                    key={log.id}
                    className={`border-y border-r border-line border-l-4 p-3 rounded-lg ${
                      log.isError
                        ? "border-l-danger bg-rose-500/5"
                        : log.isInfo
                          ? "border-l-accent bg-blue-500/5"
                          : "border-l-success bg-surface-elevated"
                    }`}
                  >
                    <div className="flex justify-between items-start gap-3">
                      <span className="font-semibold text-ink break-all text-xs font-mono">
                        {log.email}
                      </span>
                      <span
                        className={`font-bold text-[10px] uppercase tracking-wider inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                          log.isError
                            ? "text-danger"
                            : log.isInfo
                              ? "text-accent"
                              : "text-success"
                        }`}
                      >
                        {log.isError ? (
                          <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : log.isInfo ? (
                          <Info className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>{log.status}</span>
                      </span>
                    </div>
                    {log.reason ? (
                      <p className="text-ink-muted text-[11px] mt-1 leading-relaxed break-words">
                        {log.reason}
                      </p>
                    ) : null}
                  </article>
                ))
              )}
            </div>
          </div>
        </section>
      </main>

      <DialogModal
        open={Boolean(dialogConfig)}
        title={dialogConfig ? dialogConfig.title : ""}
        description={dialogConfig ? dialogConfig.description : ""}
        details={dialogConfig ? dialogConfig.details : []}
        note={dialogConfig ? dialogConfig.note : ""}
        tone={dialogConfig ? dialogConfig.tone : "primary"}
        confirmLabel={dialogConfig ? dialogConfig.confirmLabel : "Teruskan"}
        onConfirm={handleConfirmDialog}
        onCancel={() => setDialogState(null)}
      />
    </div>
  );
}