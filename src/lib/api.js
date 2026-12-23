import { getEnv, getSupabase } from "./config.js";
import { getCachedItem, setCachedItem, clearCachedItem } from "./idb-cache.js";

export const DIRECTORY_CACHE_KEY = "gadmin_directory_bundle_v3";
export const OFF_OU_PATH = "/JPN/MELAKA/OFF";

const GAS_DEFAULT_TIMEOUT_MS = 120000;
const GAS_REFRESH_TIMEOUT_MS = 60000;
const UPSERT_CHUNK_SIZE = 250;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LINE_SPLIT_PATTERN = /\r?\n/;

function createAbortError(message) {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

function createLinkedAbortController(externalSignal, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  let timeoutId = null;
  if (typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0) {
    timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  }

  return {
    signal: controller.signal,
    wasTimedOut: () => timedOut,
    cleanup() {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      if (externalSignal) {
        externalSignal.removeEventListener("abort", onExternalAbort);
      }
    }
  };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toSafeCount(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) {
    return 0;
  }
  return Math.trunc(numeric);
}

function normalizeBatchResult(data) {
  if (!isPlainObject(data)) {
    throw new Error("Struktur keputusan operasi daripada pelayan GAS tidak sah.");
  }

  return {
    message: typeof data.message === "string" ? data.message : "",
    successCount: toSafeCount(data.successCount),
    errorCount: toSafeCount(data.errorCount),
    logs: Array.isArray(data.logs) ? data.logs : []
  };
}

function normalizeOUPaths(paths) {
  const uniquePaths = new Set();

  (Array.isArray(paths) ? paths : []).forEach((item) => {
    const trimmed = String(item || "").trim();
    if (isValidOUPath(trimmed)) {
      uniquePaths.add(trimmed);
    }
  });

  return Array.from(uniquePaths).sort((a, b) => a.localeCompare(b));
}

export function isValidOUPath(path) {
  if (typeof path !== "string") {
    return false;
  }
  const trimmed = path.trim();
  if (!trimmed || !trimmed.startsWith("/")) {
    return false;
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code < 32 || code === 127) {
      return false;
    }
  }
  return true;
}

export function parseEmailInput(rawText) {
  if (!rawText || typeof rawText !== "string") {
    return {
      validEmails: [],
      invalidEmails: [],
      duplicateCount: 0,
      totalLines: 0
    };
  }

  const lines = rawText.split(LINE_SPLIT_PATTERN);
  const seen = new Set();
  const validEmails = [];
  const invalidEmails = [];
  let duplicateCount = 0;
  let totalLines = 0;

  lines.forEach((rawLine) => {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      return;
    }

    totalLines += 1;

    if (!EMAIL_PATTERN.test(trimmed)) {
      invalidEmails.push(trimmed);
      return;
    }

    const normalized = trimmed.toLowerCase();
    if (seen.has(normalized)) {
      duplicateCount += 1;
      return;
    }

    seen.add(normalized);
    validEmails.push(normalized);
  });

  return {
    validEmails,
    invalidEmails,
    duplicateCount,
    totalLines
  };
}

export async function clearDirectoryCache() {
  return clearCachedItem(DIRECTORY_CACHE_KEY);
}

async function callGASBackend(payload, { signal = null, timeoutMs = GAS_DEFAULT_TIMEOUT_MS } = {}) {
  const env = await getEnv();
  const endpointUrl = env.GAS_ENDPOINT_URL;

  if (!endpointUrl) {
    throw new Error("URL endpoint Google Apps Script tidak ditemui dalam konfigurasi.");
  }

  const abortControl = createLinkedAbortController(signal, timeoutMs);
  let response;
  let rawText = "";

  try {
    response = await fetch(endpointUrl, {
      method: "POST",
      redirect: "follow",
      headers: {
        "Content-Type": "text/plain;charset=utf-8"
      },
      body: JSON.stringify(payload),
      signal: abortControl.signal
    });

    rawText = await response.text();
  } catch (error) {
    if (error && error.name === "AbortError") {
      if (abortControl.wasTimedOut()) {
        throw new Error("Permintaan ke pelayan GAS tamat masa. Sila semak status akaun sebelum mengulang proses.");
      }
      throw createAbortError("Permintaan ke pelayan GAS dibatalkan.");
    }
    throw new Error("Gagal menghubungi pelayan GAS. Sila semak sambungan rangkaian.");
  } finally {
    abortControl.cleanup();
  }

  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  const trimmedText = rawText.trim();
  const looksLikeHtml = trimmedText.startsWith("<") || (contentType.includes("text/html") && !trimmedText.startsWith("{"));

  if (looksLikeHtml) {
    throw new Error(`Pelayan GAS memulangkan halaman HTML (HTTP ${response.status}). Sila semak kebenaran deployment Web App.`);
  }

  if (!response.ok) {
    throw new Error(`Ralat HTTP pelayan GAS: ${response.status}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(trimmedText);
  } catch {
    throw new Error("Respons pelayan GAS bukan format JSON yang sah.");
  }

  if (!isPlainObject(parsed)) {
    throw new Error("Struktur respons JSON pelayan GAS tidak sah.");
  }

  if (parsed.status === "error") {
    throw new Error(typeof parsed.message === "string" && parsed.message ? parsed.message : "Ralat tidak diketahui daripada pelayan GAS.");
  }

  if (parsed.status !== "success") {
    throw new Error("Status respons pelayan GAS tidak dikenali.");
  }

  return parsed;
}

export async function executeTransfer(targetOU, emails, schoolDict, options = {}) {
  const normalizedOU = String(targetOU || "").trim();
  if (!isValidOUPath(normalizedOU)) {
    throw new Error("Laluan destinasi OU tidak sah.");
  }

  if (!Array.isArray(emails) || emails.length === 0) {
    throw new Error("Senarai emel yang sah diperlukan untuk proses pemindahan.");
  }

  const payload = {
    action: "transfer",
    targetOU: normalizedOU,
    emails,
    schoolDict: isPlainObject(schoolDict) ? schoolDict : {}
  };

  const response = await callGASBackend(payload, {
    signal: options.signal || null,
    timeoutMs: options.timeoutMs || GAS_DEFAULT_TIMEOUT_MS
  });

  return normalizeBatchResult(response.data);
}

export async function executeUnsuspend(emails, options = {}) {
  if (!Array.isArray(emails) || emails.length === 0) {
    throw new Error("Senarai emel yang sah diperlukan untuk pengaktifan semula.");
  }

  const payload = {
    action: "unsuspend",
    emails
  };

  const response = await callGASBackend(payload, {
    signal: options.signal || null,
    timeoutMs: options.timeoutMs || GAS_DEFAULT_TIMEOUT_MS
  });

  return normalizeBatchResult(response.data);
}

export async function fetchFreshOUsFromAdmin(options = {}) {
  const payload = {
    action: "refresh_ous"
  };

  const response = await callGASBackend(payload, {
    signal: options.signal || null,
    timeoutMs: options.timeoutMs || GAS_REFRESH_TIMEOUT_MS
  });

  if (!isPlainObject(response.data) || !Array.isArray(response.data.ouList)) {
    throw new Error("Senarai OU daripada pelayan GAS tidak lengkap atau tidak sah.");
  }

  return normalizeOUPaths(response.data.ouList);
}

export async function getCachedDataFromSupabase(forceRefresh = false, options = {}) {
  const signal = options.signal || null;
  const cachedEntry = !forceRefresh ? await getCachedItem(DIRECTORY_CACHE_KEY) : null;

  if (cachedEntry && cachedEntry.isFresh && isPlainObject(cachedEntry.data)) {
    return {
      ouList: Array.isArray(cachedEntry.data.ouList) ? cachedEntry.data.ouList : [],
      kodList: Array.isArray(cachedEntry.data.kodList) ? cachedEntry.data.kodList : [],
      fetchedAt: cachedEntry.updatedAt,
      fromCache: true,
      isStale: false
    };
  }

  try {
    const client = await getSupabase();

    let ouQuery = client
      .from("gadmin_senarai_ou")
      .select("org_unit_path")
      .order("org_unit_path", { ascending: true });

    let delimaQuery = client
      .schema("delima_data")
      .from("delima_data_sekolah")
      .select("kod_sekolah, nama_sekolah, kod_ou");

    if (signal) {
      ouQuery = ouQuery.abortSignal(signal);
      delimaQuery = delimaQuery.abortSignal(signal);
    }

    const [ouResponse, delimaResponse] = await Promise.all([ouQuery, delimaQuery]);

    if (signal && signal.aborted) {
      throw createAbortError("Pemuatan data direktori dibatalkan.");
    }

    if (ouResponse.error) {
      throw new Error("Gagal menarik data OU: " + ouResponse.error.message);
    }

    if (delimaResponse.error) {
      throw new Error("Gagal menarik data DELIMa: " + delimaResponse.error.message);
    }

    const constructedKodList = [];
    if (Array.isArray(delimaResponse.data)) {
      delimaResponse.data.forEach((item) => {
        if (item && item.kod_sekolah && item.kod_ou) {
          constructedKodList.push({
            kod_sekolah: String(item.kod_sekolah).trim(),
            nama_sekolah: String(item.nama_sekolah || "NAMA SEKOLAH TIDAK DIJUMPAI").trim(),
            kod_ou: String(item.kod_ou).trim()
          });
        }
      });
    }

    const result = {
      ouList: normalizeOUPaths((ouResponse.data || []).map((item) => (item ? item.org_unit_path : ""))),
      kodList: constructedKodList
    };

    const fetchedAt = Date.now();
    await setCachedItem(DIRECTORY_CACHE_KEY, result);

    return {
      ouList: result.ouList,
      kodList: result.kodList,
      fetchedAt,
      fromCache: false,
      isStale: false
    };
  } catch (error) {
    if ((error && error.name === "AbortError") || (signal && signal.aborted)) {
      throw createAbortError("Pemuatan data direktori dibatalkan.");
    }

    if (cachedEntry && isPlainObject(cachedEntry.data)) {
      return {
        ouList: Array.isArray(cachedEntry.data.ouList) ? cachedEntry.data.ouList : [],
        kodList: Array.isArray(cachedEntry.data.kodList) ? cachedEntry.data.kodList : [],
        fetchedAt: cachedEntry.updatedAt,
        fromCache: true,
        isStale: true
      };
    }

    throw error;
  }
}

export async function syncOUsToSupabase(freshOuPaths, options = {}) {
  const signal = options.signal || null;
  const uniquePaths = normalizeOUPaths(freshOuPaths);

  if (uniquePaths.length === 0) {
    throw new Error("Tiada laluan OU yang sah untuk disegerak ke Supabase.");
  }

  const client = await getSupabase();
  let writtenCount = 0;

  try {
    for (let i = 0; i < uniquePaths.length; i += UPSERT_CHUNK_SIZE) {
      const chunk = uniquePaths.slice(i, i + UPSERT_CHUNK_SIZE).map((path) => ({
        org_unit_path: path
      }));

      let query = client
        .from("gadmin_senarai_ou")
        .upsert(chunk, { onConflict: "org_unit_path" });

      if (signal) {
        query = query.abortSignal(signal);
      }

      const { error } = await query;

      if (signal && signal.aborted) {
        throw createAbortError("Penyegerakan OU ke Supabase dibatalkan.");
      }

      if (error) {
        throw new Error("Gagal menyegerak OU ke Supabase: " + error.message);
      }

      writtenCount += chunk.length;
    }
  } finally {
    if (writtenCount > 0) {
      await clearCachedItem(DIRECTORY_CACHE_KEY);
    }
  }

  return {
    syncedCount: writtenCount
  };
}