const envPromise = (async () => {
  const response = await fetch("/api/config", {
    method: "GET",
    cache: "no-store",
    headers: {
      "Accept": "application/json"
    }
  });

  const payload = await response.json();

  if (!response.ok || payload.status === "error") {
    throw new Error(payload.message || `Gagal memuatkan konfigurasi pelayan (${response.status}).`);
  }

  const supabaseUrl = (payload.SUPABASE_URL || "").trim();
  const supabaseAnonKey = (payload.SUPABASE_ANON_KEY || "").trim();
  const supabaseSchema = (payload.SUPABASE_SCHEMA || "gadmin_data").trim();
  const gasEndpointUrl = (payload.GAS_ENDPOINT_URL || "").trim();

  if (!supabaseUrl || !supabaseAnonKey || !gasEndpointUrl) {
    throw new Error("Pemboleh ubah persekitaran SUPABASE_URL, SUPABASE_ANON_KEY, atau GAS_ENDPOINT_URL tidak lengkap.");
  }

  const frozenEnv = Object.freeze({
    SUPABASE_URL: supabaseUrl,
    SUPABASE_ANON_KEY: supabaseAnonKey,
    SUPABASE_SCHEMA: supabaseSchema,
    GAS_ENDPOINT_URL: gasEndpointUrl,
    GAS_WEB_APP_URL: gasEndpointUrl
  });

  window.__ENV = frozenEnv;
  window.GAS_URL = gasEndpointUrl;

  return frozenEnv;
})();

window.ENV_READY = envPromise;

export const envReady = envPromise;

export async function getEnv() {
  return envPromise;
}