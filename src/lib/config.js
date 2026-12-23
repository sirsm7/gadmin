import { createClient } from "@supabase/supabase-js";

const CONFIG_ENDPOINT = "/api/config";
const CONFIG_TIMEOUT_MS = 10000;
const DEFAULT_SCHEMA = "gadmin_data";
const SCHEMA_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

const memoryAuthStore = new Map();

const safeSessionStorage = {
  getItem(key) {
    try {
      return window.sessionStorage.getItem(key);
    } catch {
      return memoryAuthStore.has(key) ? memoryAuthStore.get(key) : null;
    }
  },
  setItem(key, value) {
    try {
      window.sessionStorage.setItem(key, value);
    } catch {
      memoryAuthStore.set(key, String(value));
    }
  },
  removeItem(key) {
    try {
      window.sessionStorage.removeItem(key);
    } catch {
      memoryAuthStore.delete(key);
    }
  }
};

let frozenEnv = null;
let envInFlightPromise = null;
let supabaseClient = null;

function normalizeSupabaseUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    throw new Error("SUPABASE_URL tidak ditetapkan.");
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Format SUPABASE_URL tidak sah.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("SUPABASE_URL wajib menggunakan protokol HTTPS.");
  }

  return parsed.origin;
}

function normalizeGasUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    throw new Error("GAS_ENDPOINT_URL tidak ditetapkan.");
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Format GAS_ENDPOINT_URL tidak sah.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("GAS_ENDPOINT_URL wajib menggunakan protokol HTTPS.");
  }

  return parsed.href;
}

function normalizeSchema(rawSchema) {
  const trimmed = String(rawSchema || DEFAULT_SCHEMA).trim();
  if (!SCHEMA_PATTERN.test(trimmed)) {
    throw new Error("Format SUPABASE_SCHEMA tidak sah.");
  }
  return trimmed;
}

async function fetchRuntimeConfig() {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), CONFIG_TIMEOUT_MS);

  let response;
  try {
    response = await fetch(CONFIG_ENDPOINT, {
      method: "GET",
      cache: "no-store",
      headers: {
        Accept: "application/json"
      },
      signal: controller.signal
    });
  } catch (error) {
    if (error && error.name === "AbortError") {
      throw new Error("Permintaan konfigurasi pelayan (/api/config) tamat masa.");
    }
    throw new Error("Gagal menghubungi endpoint konfigurasi pelayan (/api/config).");
  } finally {
    window.clearTimeout(timeoutId);
  }

  const rawText = await response.text();
  let payload = null;

  if (rawText) {
    try {
      payload = JSON.parse(rawText);
    } catch {
      throw new Error(`Respons /api/config bukan JSON sah (HTTP ${response.status}).`);
    }
  }

  if (!response.ok || !payload || payload.status === "error") {
    const serverMessage = payload && typeof payload.message === "string" ? payload.message : "";
    throw new Error(serverMessage || `Gagal memuatkan konfigurasi pelayan (HTTP ${response.status}).`);
  }

  const supabaseUrl = normalizeSupabaseUrl(payload.SUPABASE_URL);
  const supabaseAnonKey = String(payload.SUPABASE_ANON_KEY || "").trim();
  const supabaseSchema = normalizeSchema(payload.SUPABASE_SCHEMA);
  const gasEndpointUrl = normalizeGasUrl(payload.GAS_ENDPOINT_URL);

  if (!supabaseAnonKey) {
    throw new Error("SUPABASE_ANON_KEY tidak lengkap dalam konfigurasi pelayan.");
  }

  frozenEnv = Object.freeze({
    SUPABASE_URL: supabaseUrl,
    SUPABASE_ANON_KEY: supabaseAnonKey,
    SUPABASE_SCHEMA: supabaseSchema,
    GAS_ENDPOINT_URL: gasEndpointUrl
  });

  return frozenEnv;
}

export function getEnv() {
  if (frozenEnv) {
    return Promise.resolve(frozenEnv);
  }

  if (!envInFlightPromise) {
    envInFlightPromise = fetchRuntimeConfig().catch((error) => {
      envInFlightPromise = null;
      throw error;
    });
  }

  return envInFlightPromise;
}

export const envReady = {
  then(onFulfilled, onRejected) {
    return getEnv().then(onFulfilled, onRejected);
  },
  catch(onRejected) {
    return getEnv().catch(onRejected);
  },
  finally(onFinally) {
    return getEnv().finally(onFinally);
  }
};

export async function getSupabase() {
  if (supabaseClient) {
    return supabaseClient;
  }

  const env = await getEnv();
  if (!supabaseClient) {
    supabaseClient = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
      db: {
        schema: env.SUPABASE_SCHEMA
      },
      auth: {
        storage: safeSessionStorage,
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false
      }
    });
  }

  return supabaseClient;
}