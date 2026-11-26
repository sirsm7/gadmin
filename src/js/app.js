import * as api from "./api.js";
import * as ui from "./ui.js";
import { clearCachedItem } from "../../js/core/idb-cache.js";
import { initRealtimeSync } from "../../js/core/realtime.js";

const OFF_OU_PATH = "/JPN/MELAKA/OFF";
const DIRECTORY_CACHE_KEY = "gadmin_directory_bundle_v2";

let globalSchoolDict = {};

document.addEventListener("DOMContentLoaded", async () => {
  ui.initDOM();
  setupEventListeners();
  await loadInitialData(false);
  await startRealtimeBackgroundSync();
});

function setupEventListeners() {
  const DOM = ui.getDOMElements();

  DOM.emailInput.addEventListener("input", (e) => {
    const rawText = e.target.value;
    const count = extractValidEmails(rawText).length;
    ui.updateEmailCount(count);
  });

  DOM.btnClearEmails.addEventListener("click", () => {
    ui.clearEmailInput();
  });

  DOM.btnRefreshOU.addEventListener("click", handleRefreshOUs);
  DOM.btnTransfer.addEventListener("click", handleTransferExecution);

  if (DOM.btnResetApp) {
    DOM.btnResetApp.addEventListener("click", () => {
      if (confirm("Adakah anda pasti untuk menetapkan semula sistem? Semua senarai emel dan log akan dipadamkan.")) {
        ui.resetAppUI();
      }
    });
  }

  if (DOM.btnUnsuspend) {
    DOM.btnUnsuspend.addEventListener("click", handleUnsuspendExecution);
  }
}

async function startRealtimeBackgroundSync() {
  try {
    const client = await api.getSupabaseClient();
    await initRealtimeSync({
      supabaseClient: client,
      onRemoteChange: async () => {
        await clearCachedItem(DIRECTORY_CACHE_KEY);
        await loadInitialData(true, true);
      },
      onReconnectSync: async () => {
        await loadInitialData(false, true);
      }
    });
  } catch (error) {
    console.error("Penyegerakan masa nyata tidak aktif:", error);
  }
}

async function loadInitialData(forceRefresh = false, silent = false) {
  if (!silent) {
    ui.setSystemStatus("Memuatkan Pangkalan Data...", "loading");
  }

  try {
    await window.ENV_READY;
    const data = await api.getCachedDataFromSupabase(forceRefresh);
    const formattedList = mapDataForUI(data.ouList, data.kodList);

    ui.populateOUList(formattedList);
    if (!silent) {
      ui.setSystemStatus("Sistem Sedia", "ready");
    }
  } catch (error) {
    console.error(error);
    if (!silent) {
      ui.setSystemStatus("Ralat Pangkalan Data", "error");
      alert("Gagal memuatkan data awal: " + error.message);
    }
  }
}

function mapDataForUI(ouList, kodList) {
  const codeMap = {};

  if (kodList && kodList.length > 0) {
    kodList.forEach((row) => {
      if (row.kod_ou) {
        codeMap[row.kod_ou.toString().trim()] = `${row.kod_sekolah} - ${row.nama_sekolah}`;
      }
    });
  }

  globalSchoolDict = codeMap;

  const finalOUList = [];

  finalOUList.push({
    text: "♻️ KUMPULAN OFF (Bersara/Berhenti/Pindah)",
    value: OFF_OU_PATH
  });

  (ouList || []).forEach((path) => {
    if (path === OFF_OU_PATH) {
      return;
    }

    let displayText = path;
    const match = path.match(/SEKOLAH-(\d+)$/i);
    if (match && match[1]) {
      const extractedCode = match[1];
      if (codeMap[extractedCode]) {
        displayText = `${codeMap[extractedCode]} (${path})`;
      }
    }

    finalOUList.push({
      text: displayText,
      value: path
    });
  });

  return finalOUList;
}

async function handleRefreshOUs() {
  ui.setRefreshLoadingState(true);
  ui.setSystemStatus("Menarik Direktori GWS...", "loading");

  try {
    const freshOUs = await api.fetchFreshOUsFromAdmin();

    ui.setSystemStatus("Menyegerak Supabase...", "loading");
    await api.syncOUsToSupabase(freshOUs);

    await loadInitialData(true, false);

    alert(`Berjaya menyegerak ${freshOUs.length} OU terkini dari Google Admin.`);
  } catch (error) {
    console.error(error);
    ui.setSystemStatus("Gagal Menyegerak", "error");
    alert("Ralat penyegerakan: " + error.message);
  } finally {
    ui.setRefreshLoadingState(false);
  }
}

async function handleTransferExecution() {
  const rawEmailsText = ui.getRawEmails();
  const emails = extractValidEmails(rawEmailsText);

  if (emails.length === 0) {
    alert("Sila masukkan sekurang-kurangnya satu alamat emel yang sah.");
    return;
  }

  const selectedInputText = ui.getSelectedOUText().trim();
  if (!selectedInputText) {
    alert("Sila cari dan pilih Destinasi OU dari senarai terlebih dahulu.");
    return;
  }

  let exactOUPath = selectedInputText;
  const options = ui.getOUDataListOptions();

  for (let i = 0; i < options.length; i++) {
    if (options[i].value === selectedInputText) {
      exactOUPath = options[i].getAttribute("data-ou-path");
      break;
    }
  }

  const confirmMsg = `PENGESAHAN PEMINDAHAN PUKAL\n\nJumlah Pengguna: ${emails.length}\nDestinasi: ${exactOUPath}\n\nTeruskan operasi ini?`;
  if (!confirm(confirmMsg)) {
    return;
  }

  ui.setTransferLoadingState(true);
  ui.resetLogs();

  const BATCH_SIZE = 25;
  const totalBatches = Math.ceil(emails.length / BATCH_SIZE);

  let cumulativeSuccess = 0;
  let cumulativeError = 0;

  for (let i = 0; i < totalBatches; i++) {
    const startIdx = i * BATCH_SIZE;
    const endIdx = startIdx + BATCH_SIZE;
    const emailChunk = emails.slice(startIdx, endIdx);

    ui.setSystemStatus(`Memproses Pukalan ${i + 1} dari ${totalBatches}...`, "loading");

    try {
      const result = await api.executeTransfer(exactOUPath, emailChunk, globalSchoolDict);

      cumulativeSuccess += result.successCount;
      cumulativeError += result.errorCount;

      ui.updateLogCounters(cumulativeSuccess, cumulativeError);

      if (result.logs && result.logs.length > 0) {
        result.logs.forEach((log) => {
          const isError = log.status === "Gagal";
          ui.renderLogItem(log, isError);
        });
      } else {
        ui.renderLogItem({ email: `Pukalan ${i + 1}`, status: "Makluman", reason: "Tiada data log dipulangkan." }, false);
      }
    } catch (error) {
      console.error(`Ralat pada Pukalan ${i + 1}:`, error);

      cumulativeError += emailChunk.length;
      ui.updateLogCounters(cumulativeSuccess, cumulativeError);

      ui.renderLogItem(
        {
          email: `Kumpulan Emel (Pukalan ${i + 1})`,
          status: "Gagal",
          reason: error.message || "Ralat Pelayan / Rangkaian ketika menghubungi API."
        },
        true
      );
    }
  }

  ui.setTransferLoadingState(false);
  ui.setSystemStatus("Pemindahan Selesai", "ready");
}

async function handleUnsuspendExecution() {
  const rawEmailsText = ui.getRawEmails();
  const emails = extractValidEmails(rawEmailsText);

  if (emails.length === 0) {
    alert("Sila masukkan sekurang-kurangnya satu alamat emel yang sah untuk diaktifkan.");
    return;
  }

  const confirmMsg = `PENGESAHAN PENGAKTIFAN AKAUN\n\nJumlah Pengguna: ${emails.length}\n\nSistem akan mengaktifkan semula akaun-akaun ini (unsuspend) TANPA mengubah laluan OU semasa mereka.\n\nTeruskan operasi ini?`;
  if (!confirm(confirmMsg)) {
    return;
  }

  ui.setUnsuspendLoadingState(true);
  ui.resetLogs();

  const BATCH_SIZE = 25;
  const totalBatches = Math.ceil(emails.length / BATCH_SIZE);

  let cumulativeSuccess = 0;
  let cumulativeError = 0;

  for (let i = 0; i < totalBatches; i++) {
    const startIdx = i * BATCH_SIZE;
    const endIdx = startIdx + BATCH_SIZE;
    const emailChunk = emails.slice(startIdx, endIdx);

    ui.setSystemStatus(`Mengaktifkan Pukalan ${i + 1} dari ${totalBatches}...`, "loading");

    try {
      const result = await api.executeUnsuspend(emailChunk);

      cumulativeSuccess += result.successCount;
      cumulativeError += result.errorCount;

      ui.updateLogCounters(cumulativeSuccess, cumulativeError);

      if (result.logs && result.logs.length > 0) {
        result.logs.forEach((log) => {
          const isError = log.status === "Gagal";
          ui.renderLogItem(log, isError);
        });
      } else {
        ui.renderLogItem({ email: `Pukalan ${i + 1}`, status: "Makluman", reason: "Tiada data log dipulangkan." }, false);
      }
    } catch (error) {
      console.error(`Ralat pada Pukalan ${i + 1}:`, error);

      cumulativeError += emailChunk.length;
      ui.updateLogCounters(cumulativeSuccess, cumulativeError);

      ui.renderLogItem(
        {
          email: `Kumpulan Emel (Pukalan ${i + 1})`,
          status: "Gagal",
          reason: error.message || "Ralat Pelayan / Rangkaian ketika menghubungi API."
        },
        true
      );
    }
  }

  ui.setUnsuspendLoadingState(false);
  ui.setSystemStatus("Proses Pengaktifan Selesai", "ready");
}

function extractValidEmails(rawText) {
  if (!rawText) {
    return [];
  }
  return rawText
    .split("\n")
    .map((email) => email.trim())
    .filter((email) => email !== "");
}