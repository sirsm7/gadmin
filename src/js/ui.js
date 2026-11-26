const DOM = {};

export function initDOM() {
  DOM.systemStatusBadges = document.querySelectorAll("[data-system-status]");

  DOM.emailInput = document.getElementById("emailInput");
  DOM.emailCountDisplay = document.getElementById("emailCountDisplay");
  DOM.btnClearEmails = document.getElementById("btnClearEmails");

  DOM.ouSearchInput = document.getElementById("ouSearchInput");
  DOM.ouDataList = document.getElementById("ouDataList");
  DOM.btnRefreshOU = document.getElementById("btnRefreshOU");
  DOM.iconRefresh = document.getElementById("iconRefresh");
  DOM.iconRefreshSpin = document.getElementById("iconRefreshSpin");

  DOM.btnTransfer = document.getElementById("btnTransfer");
  DOM.iconTransfer = document.getElementById("iconTransfer");
  DOM.iconTransferSpin = document.getElementById("iconTransferSpin");
  DOM.btnTextTransfer = document.getElementById("btnTextTransfer");

  DOM.countSuccess = document.getElementById("countSuccess");
  DOM.countError = document.getElementById("countError");
  DOM.logContainer = document.getElementById("logContainer");
  DOM.logPlaceholder = document.getElementById("logPlaceholder");

  DOM.btnResetApp = document.getElementById("btnResetApp");
  DOM.btnUnsuspend = document.getElementById("btnUnsuspend");
  DOM.iconUnsuspend = document.getElementById("iconUnsuspend");
  DOM.iconUnsuspendSpin = document.getElementById("iconUnsuspendSpin");
  DOM.btnTextUnsuspend = document.getElementById("btnTextUnsuspend");
}

export function setSystemStatus(text, state) {
  if (!DOM.systemStatusBadges || DOM.systemStatusBadges.length === 0) {
    return;
  }

  DOM.systemStatusBadges.forEach((badge) => {
    badge.textContent = text;
    badge.className = "font-bold tracking-wide text-xs";

    if (state === "loading") {
      badge.classList.add("text-yellow-400");
    } else if (state === "ready") {
      badge.classList.add("text-green-400");
    } else if (state === "error") {
      badge.classList.add("text-red-400");
    }
  });
}

export function populateOUList(formattedOUs) {
  DOM.ouDataList.replaceChildren();

  if (!formattedOUs || formattedOUs.length === 0) {
    DOM.ouSearchInput.placeholder = "Tiada data OU. Sila Segerak Admin.";
    DOM.ouSearchInput.disabled = true;
    return;
  }

  const fragment = document.createDocumentFragment();

  formattedOUs.forEach((ou) => {
    const option = document.createElement("option");
    option.value = ou.text;
    option.setAttribute("data-ou-path", ou.value);
    fragment.appendChild(option);
  });

  DOM.ouDataList.appendChild(fragment);
  DOM.ouSearchInput.disabled = false;
  DOM.ouSearchInput.placeholder = "Cari Kod, Nama Sekolah atau OFF...";
}

export function setRefreshLoadingState(isLoading) {
  if (isLoading) {
    DOM.btnRefreshOU.disabled = true;
    DOM.iconRefresh.classList.add("hidden");
    DOM.iconRefreshSpin.classList.remove("hidden");
    DOM.ouSearchInput.disabled = true;
    DOM.ouSearchInput.value = "";
    DOM.ouSearchInput.placeholder = "Sedang menarik data...";
  } else {
    DOM.btnRefreshOU.disabled = false;
    DOM.iconRefresh.classList.remove("hidden");
    DOM.iconRefreshSpin.classList.add("hidden");
    DOM.ouSearchInput.disabled = false;
  }
}

export function setTransferLoadingState(isLoading) {
  if (isLoading) {
    DOM.btnTransfer.disabled = true;
    DOM.iconTransfer.classList.add("hidden");
    DOM.iconTransferSpin.classList.remove("hidden");
    DOM.btnTextTransfer.textContent = "Sedang Memproses...";

    DOM.emailInput.disabled = true;
    DOM.ouSearchInput.disabled = true;
    DOM.btnRefreshOU.disabled = true;
    DOM.btnClearEmails.disabled = true;

    if (DOM.btnUnsuspend) {
      DOM.btnUnsuspend.disabled = true;
    }
    if (DOM.btnResetApp) {
      DOM.btnResetApp.disabled = true;
    }
  } else {
    DOM.btnTransfer.disabled = false;
    DOM.iconTransfer.classList.remove("hidden");
    DOM.iconTransferSpin.classList.add("hidden");
    DOM.btnTextTransfer.textContent = "Laksanakan Pukal";

    DOM.emailInput.disabled = false;
    DOM.ouSearchInput.disabled = false;
    DOM.btnRefreshOU.disabled = false;
    DOM.btnClearEmails.disabled = false;

    if (DOM.btnUnsuspend) {
      DOM.btnUnsuspend.disabled = false;
    }
    if (DOM.btnResetApp) {
      DOM.btnResetApp.disabled = false;
    }
  }
}

export function setUnsuspendLoadingState(isLoading) {
  if (isLoading) {
    if (DOM.btnUnsuspend) {
      DOM.btnUnsuspend.disabled = true;
    }
    if (DOM.iconUnsuspend) {
      DOM.iconUnsuspend.classList.add("hidden");
    }
    if (DOM.iconUnsuspendSpin) {
      DOM.iconUnsuspendSpin.classList.remove("hidden");
    }
    if (DOM.btnTextUnsuspend) {
      DOM.btnTextUnsuspend.textContent = "Sedang Mengaktifkan...";
    }

    DOM.emailInput.disabled = true;
    DOM.ouSearchInput.disabled = true;
    DOM.btnRefreshOU.disabled = true;
    DOM.btnClearEmails.disabled = true;
    if (DOM.btnResetApp) {
      DOM.btnResetApp.disabled = true;
    }
    DOM.btnTransfer.disabled = true;
  } else {
    if (DOM.btnUnsuspend) {
      DOM.btnUnsuspend.disabled = false;
    }
    if (DOM.iconUnsuspend) {
      DOM.iconUnsuspend.classList.remove("hidden");
    }
    if (DOM.iconUnsuspendSpin) {
      DOM.iconUnsuspendSpin.classList.add("hidden");
    }
    if (DOM.btnTextUnsuspend) {
      DOM.btnTextUnsuspend.textContent = "Aktifkan Akaun";
    }

    DOM.emailInput.disabled = false;
    DOM.ouSearchInput.disabled = false;
    DOM.btnRefreshOU.disabled = false;
    DOM.btnClearEmails.disabled = false;
    if (DOM.btnResetApp) {
      DOM.btnResetApp.disabled = false;
    }
    DOM.btnTransfer.disabled = false;
  }
}

export function updateEmailCount(count) {
  DOM.emailCountDisplay.textContent = `${count} baris`;
  if (count > 0) {
    DOM.emailCountDisplay.classList.add("text-blue-600", "font-bold");
    DOM.emailCountDisplay.classList.remove("text-slate-500");
  } else {
    DOM.emailCountDisplay.classList.add("text-slate-500");
    DOM.emailCountDisplay.classList.remove("text-blue-600", "font-bold");
  }
}

export function resetLogs() {
  DOM.logContainer.replaceChildren();
  DOM.countSuccess.textContent = "0";
  DOM.countError.textContent = "0";
}

export function updateLogCounters(successCount, errorCount) {
  DOM.countSuccess.textContent = String(successCount);
  DOM.countError.textContent = String(errorCount);
}

export function renderLogItem(log, isError) {
  const placeholder = document.getElementById("logPlaceholder");
  if (placeholder) {
    placeholder.remove();
  }

  const card = document.createElement("div");
  card.className = `border-l-4 ${isError ? "border-red-500 bg-red-50" : "border-green-500 bg-white"} p-3 rounded shadow-sm border border-slate-100 mb-2`;

  const topRow = document.createElement("div");
  topRow.className = "flex justify-between items-start";

  const emailSpan = document.createElement("span");
  emailSpan.className = "font-semibold text-slate-800 break-all text-xs";
  emailSpan.textContent = log.email || "";

  const statusSpan = document.createElement("span");
  statusSpan.className = `${isError ? "text-red-600" : "text-green-600"} font-bold text-[10px] uppercase tracking-wider ml-2 flex items-center whitespace-nowrap`;

  const icon = document.createElement("i");
  icon.className = isError ? "ph ph-x-circle mr-1" : "ph ph-check-circle mr-1";

  const statusText = document.createTextNode(` ${log.status || ""}`);
  statusSpan.appendChild(icon);
  statusSpan.appendChild(statusText);

  topRow.appendChild(emailSpan);
  topRow.appendChild(statusSpan);

  const reasonDiv = document.createElement("div");
  reasonDiv.className = "text-slate-500 text-[11px] mt-1 leading-tight";
  reasonDiv.textContent = log.reason || "";

  card.appendChild(topRow);
  card.appendChild(reasonDiv);

  DOM.logContainer.appendChild(card);
  DOM.logContainer.scrollTop = DOM.logContainer.scrollHeight;
}

export function getRawEmails() {
  return DOM.emailInput.value;
}

export function getSelectedOUText() {
  return DOM.ouSearchInput.value;
}

export function getOUDataListOptions() {
  return DOM.ouDataList.options;
}

export function clearEmailInput() {
  DOM.emailInput.value = "";
  updateEmailCount(0);
}

export function getDOMElements() {
  return DOM;
}

export function resetAppUI() {
  clearEmailInput();
  if (DOM.ouSearchInput) {
    DOM.ouSearchInput.value = "";
  }

  resetLogs();

  const wrapper = document.createElement("div");
  wrapper.id = "logPlaceholder";
  wrapper.className = "h-full flex flex-col items-center justify-center text-slate-400 space-y-3";

  const iconWrap = document.createElement("div");
  iconWrap.className = "bg-slate-100 p-4 rounded-full";

  const trayIcon = document.createElement("i");
  trayIcon.className = "ph ph-tray text-3xl text-slate-300";
  iconWrap.appendChild(trayIcon);

  const msg = document.createElement("p");
  msg.className = "text-xs font-medium";
  msg.textContent = "Tiada log untuk dipaparkan. Sila mulakan proses.";

  wrapper.appendChild(iconWrap);
  wrapper.appendChild(msg);

  DOM.logContainer.appendChild(wrapper);
  setSystemStatus("Sistem Sedia (Reset Berjaya)", "ready");
}