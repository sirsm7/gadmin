import { getCachedItem, setCachedItem, clearCachedItem } from "../../js/core/idb-cache.js";

const DIRECTORY_CACHE_KEY = "gadmin_directory_bundle_v2";
let supabaseClientInstance = null;

export async function getSupabaseClient() {
  if (supabaseClientInstance) {
    return supabaseClientInstance;
  }

  const env = await window.ENV_READY;
  const schemaName = env.SUPABASE_SCHEMA || "gadmin_data";

  supabaseClientInstance = window.supabase.createClient(
    env.SUPABASE_URL,
    env.SUPABASE_ANON_KEY,
    {
      db: {
        schema: schemaName
      }
    }
  );

  window._supabase = supabaseClientInstance;
  return supabaseClientInstance;
}

async function callGASBackend(payload) {
  const env = await window.ENV_READY;
  const endpointUrl = env.GAS_ENDPOINT_URL || env.GAS_WEB_APP_URL;

  if (!endpointUrl) {
    throw new Error("URL endpoint Google Apps Script tidak ditemui dalam konfigurasi.");
  }

  const response = await fetch(endpointUrl, {
    method: "POST",
    redirect: "follow",
    headers: {
      "Content-Type": "text/plain;charset=utf-8"
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    throw new Error(`Ralat HTTP pelayan: ${response.status}`);
  }

  const rawText = await response.text();
  return JSON.parse(rawText);
}

export async function executeTransfer(targetOU, emails, schoolDict) {
  const payload = {
    action: "transfer",
    targetOU: targetOU,
    emails: emails,
    schoolDict: schoolDict
  };

  const response = await callGASBackend(payload);

  if (response.status === "error") {
    throw new Error(response.message);
  }

  return response.data;
}

export async function executeUnsuspend(emails) {
  const payload = {
    action: "unsuspend",
    emails: emails
  };

  const response = await callGASBackend(payload);

  if (response.status === "error") {
    throw new Error(response.message);
  }

  return response.data;
}

export async function fetchFreshOUsFromAdmin() {
  const payload = {
    action: "refresh_ous"
  };

  const response = await callGASBackend(payload);

  if (response.status === "error") {
    throw new Error(response.message);
  }

  return response.data.ouList;
}

export async function getCachedDataFromSupabase(forceRefresh = false) {
  const cachedEntry = !forceRefresh ? await getCachedItem(DIRECTORY_CACHE_KEY) : null;

  if (cachedEntry && cachedEntry.isFresh) {
    return cachedEntry.data;
  }

  try {
    const client = await getSupabaseClient();

    const [ouResponse, smpidResponse, delimaResponse] = await Promise.all([
      client
        .from("gadmin_senarai_ou")
        .select("org_unit_path")
        .order("org_unit_path", { ascending: true }),
      client
        .schema("delima_data")
        .from("smpid_sekolah_data")
        .select("kod_sekolah, nama_sekolah"),
      client
        .schema("delima_data")
        .from("delima_data_sekolah")
        .select("kod_sekolah, kod_ou")
    ]);

    if (ouResponse.error) {
      throw new Error("Gagal menarik data OU: " + ouResponse.error.message);
    }
    if (smpidResponse.error) {
      throw new Error("Gagal menarik data SMPID: " + smpidResponse.error.message);
    }
    if (delimaResponse.error) {
      throw new Error("Gagal menarik data DELIMA: " + delimaResponse.error.message);
    }

    const smpidNameMap = {};
    if (smpidResponse.data) {
      smpidResponse.data.forEach((school) => {
        if (school.kod_sekolah) {
          smpidNameMap[school.kod_sekolah.trim()] = school.nama_sekolah;
        }
      });
    }

    const constructedKodList = [];
    if (delimaResponse.data) {
      delimaResponse.data.forEach((item) => {
        if (item.kod_sekolah && item.kod_ou) {
          const kodSek = item.kod_sekolah.trim();
          constructedKodList.push({
            kod_sekolah: kodSek,
            nama_sekolah: smpidNameMap[kodSek] || "NAMA SEKOLAH TIDAK DIJUMPAI",
            kod_ou: item.kod_ou.trim()
          });
        }
      });
    }

    const result = {
      ouList: (ouResponse.data || []).map((item) => item.org_unit_path),
      kodList: constructedKodList
    };

    await setCachedItem(DIRECTORY_CACHE_KEY, result);
    return result;
  } catch (error) {
    if (cachedEntry && cachedEntry.data) {
      return cachedEntry.data;
    }
    throw error;
  }
}

export async function syncOUsToSupabase(freshOuPaths) {
  const client = await getSupabaseClient();
  const uniquePaths = Array.from(
    new Set(
      (freshOuPaths || [])
        .map((path) => String(path).trim())
        .filter((path) => path !== "")
    )
  );

  const payload = uniquePaths.map((path) => ({
    org_unit_path: path
  }));

  const { error } = await client
    .from("gadmin_senarai_ou")
    .upsert(payload, { onConflict: "org_unit_path" });

  if (error) {
    throw new Error("Gagal menyegerak OU ke Supabase: " + error.message);
  }

  await clearCachedItem(DIRECTORY_CACHE_KEY);
}