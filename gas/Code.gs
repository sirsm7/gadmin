const SCRIPT_PROPS = PropertiesService.getScriptProperties();
const OFF_OU_PATH = SCRIPT_PROPS.getProperty("OFF_OU_PATH") || "/JPN/MELAKA/OFF";
const SENDER_NAME = SCRIPT_PROPS.getProperty("SENDER_NAME") || "Sistem Direktori DELIMa (Automasi)";
const SCHOOL_DOMAIN = SCRIPT_PROPS.getProperty("SCHOOL_DOMAIN") || "@moe-dl.edu.my";
const NO_REPLY_EMAIL = SCRIPT_PROPS.getProperty("NO_REPLY_EMAIL") || "no-reply@moe-dl.edu.my";

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      throw new Error("Payload (data) tidak dijumpai.");
    }

    const payload = JSON.parse(e.postData.contents);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Format payload JSON tidak sah.");
    }

    const action = typeof payload.action === "string" ? payload.action.trim() : "";

    let result;

    switch (action) {
      case "transfer": {
        const schoolDict =
          payload.schoolDict && typeof payload.schoolDict === "object" && !Array.isArray(payload.schoolDict)
            ? payload.schoolDict
            : {};
        result = processTransfer(payload.targetOU, payload.emails, schoolDict);
        break;
      }
      case "unsuspend":
        result = processUnsuspend(payload.emails);
        break;
      case "refresh_ous":
        result = processRefreshOUs();
        break;
      default:
        throw new Error("Tindakan (action) tidak sah atau tidak dinyatakan.");
    }

    return buildResponse({
      status: "success",
      data: result
    });
  } catch (error) {
    const errorMessage = error && error.message ? String(error.message) : String(error);
    return buildResponse({
      status: "error",
      message: errorMessage
    });
  }
}

function buildResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

function processTransfer(targetOU, emails, schoolDict) {
  const normalizedTargetOU = typeof targetOU === "string" ? targetOU.trim() : "";

  if (normalizedTargetOU === "" || !normalizedTargetOU.startsWith("/")) {
    throw new Error("Laluan OU (Target OU) yang sah wajib diisi.");
  }

  if (!emails || !Array.isArray(emails) || emails.length === 0) {
    throw new Error("Senarai emel yang sah diperlukan.");
  }

  const executionResults = {
    message: "Proses penukaran OU selesai.",
    successCount: 0,
    errorCount: 0,
    logs: []
  };

  const offboardingBatches = {};
  const transferOutBatches = {};
  const transferInBatches = {};

  const normalizedOffOU = typeof OFF_OU_PATH === "string" ? OFF_OU_PATH.trim() : "";
  const isTargetOff = normalizedTargetOU === normalizedOffOU;
  const targetCode = extractSchoolCode(normalizedTargetOU);

  for (let i = 0; i < emails.length; i++) {
    if (emails[i] === null || emails[i] === undefined) {
      continue;
    }

    const email = String(emails[i]).trim().toLowerCase();

    if (email === "") {
      continue;
    }

    try {
      let sourceOU = "";

      try {
        const userProfile = AdminDirectory.Users.get(email);
        sourceOU = userProfile.orgUnitPath;
      } catch (getErr) {
        throw new Error("Akaun tidak dijumpai atau tiada akses.");
      }

      const userUpdatePayload = {
        orgUnitPath: normalizedTargetOU
      };

      AdminDirectory.Users.update(userUpdatePayload, email);

      const sourceCode = extractSchoolCode(sourceOU);

      if (sourceCode) {
        if (isTargetOff) {
          if (!offboardingBatches[sourceCode]) {
            offboardingBatches[sourceCode] = [];
          }
          offboardingBatches[sourceCode].push(email);
        } else if (targetCode && sourceCode !== targetCode) {
          if (!transferOutBatches[sourceCode]) {
            transferOutBatches[sourceCode] = [];
          }
          transferOutBatches[sourceCode].push({ email: email, targetCode: targetCode });

          if (!transferInBatches[targetCode]) {
            transferInBatches[targetCode] = [];
          }
          transferInBatches[targetCode].push({ email: email, sourceCode: sourceCode });
        }
      }

      executionResults.successCount++;
      executionResults.logs.push({
        email: email,
        status: "Berjaya",
        reason: "Dipindahkan ke " + normalizedTargetOU
      });
    } catch (error) {
      executionResults.errorCount++;
      executionResults.logs.push({
        email: email,
        status: "Gagal",
        reason: error && error.message ? String(error.message) : String(error)
      });
    }
  }

  const emailLogs = sendBatchNotifications(offboardingBatches, transferOutBatches, transferInBatches, schoolDict);
  executionResults.logs = executionResults.logs.concat(emailLogs);

  return executionResults;
}

function processUnsuspend(emails) {
  if (!emails || !Array.isArray(emails) || emails.length === 0) {
    throw new Error("Senarai emel yang sah diperlukan.");
  }

  const executionResults = {
    message: "Proses pengaktifan semula (unsuspend) selesai.",
    successCount: 0,
    errorCount: 0,
    logs: []
  };

  for (let i = 0; i < emails.length; i++) {
    if (emails[i] === null || emails[i] === undefined) {
      continue;
    }

    const email = String(emails[i]).trim().toLowerCase();

    if (email === "") {
      continue;
    }

    try {
      const userUpdatePayload = {
        suspended: false
      };

      AdminDirectory.Users.update(userUpdatePayload, email);

      executionResults.successCount++;
      executionResults.logs.push({
        email: email,
        status: "Berjaya",
        reason: "Akaun telah diaktifkan semula (Unsuspended)"
      });
    } catch (error) {
      executionResults.errorCount++;
      executionResults.logs.push({
        email: email,
        status: "Gagal",
        reason: error && error.message ? String(error.message) : String(error)
      });
    }
  }

  return executionResults;
}

function processRefreshOUs() {
  let pageToken;
  const allOUs = [];

  do {
    const response = AdminDirectory.Orgunits.list("my_customer", {
      type: "all",
      pageToken: pageToken
    });

    const orgUnits = response.organizationUnits;
    if (orgUnits && orgUnits.length > 0) {
      for (let i = 0; i < orgUnits.length; i++) {
        allOUs.push(orgUnits[i].orgUnitPath);
      }
    }
    pageToken = response.nextPageToken;
  } while (pageToken);

  allOUs.sort((a, b) => a.localeCompare(b));

  return {
    message: "Berjaya memuat turun " + allOUs.length + " OU dari direktori Admin.",
    ouList: allOUs
  };
}

function extractSchoolCode(path) {
  if (!path) {
    return null;
  }
  const match = path.match(/SEKOLAH-(\d+)$/i);
  return match ? match[1] : null;
}

function getSchoolName(code, schoolDict) {
  if (schoolDict && typeof schoolDict === "object" && Object.prototype.hasOwnProperty.call(schoolDict, code) && schoolDict[code]) {
    return String(schoolDict[code]);
  }
  return "KOD SEKOLAH: " + String(code);
}

function sendBatchNotifications(offBatches, outBatches, inBatches, schoolDict) {
  const notificationLogs = [];

  const addLog = (result, typeLabel) => {
    notificationLogs.push({
      email: result.recipient,
      status: result.success ? "Berjaya" : "Gagal",
      reason: result.success ? "Emel pemakluman (" + typeLabel + ") berjaya dihantar." : "Ralat emel: " + result.error
    });
  };

  for (const sourceCode in offBatches) {
    const emails = offBatches[sourceCode];
    const targetEmail = "sekolah-" + sourceCode + SCHOOL_DOMAIN;
    const subject = "[Makluman] " + emails.length + " Akaun Dinyahaktif / Pindah ke OFF";

    let htmlContent = generateEmailHeader("Makluman Akaun Ke Kumpulan OFF", "Akaun-akaun berikut telah berjaya dipindahkan keluar dari OU sekolah anda ke kumpulan OFF.");
    htmlContent += generateEmailTable(["Bil", "ID DELIMa", "Status"], emails.map((em, idx) => [idx + 1, em, "OFFBOARDED"]));
    htmlContent += generateEmailFooter();

    const result = sendEmailSafe(targetEmail, subject, htmlContent, SENDER_NAME);
    addLog(result, "Pindah ke OFF");
  }

  for (const sourceCode in outBatches) {
    const items = outBatches[sourceCode];
    const targetEmail = "sekolah-" + sourceCode + SCHOOL_DOMAIN;
    const subject = "[Makluman] " + items.length + " Akaun Dipindahkan Keluar";

    let htmlContent = generateEmailHeader("Makluman Pemindahan Keluar Akaun", "Akaun-akaun berikut telah berjaya dipindahkan keluar dari OU sekolah anda ke sekolah baharu.");

    const tableData = items.map((item, idx) => {
      const destName = getSchoolName(item.targetCode, schoolDict);
      return [idx + 1, item.email, destName];
    });

    htmlContent += generateEmailTable(["Bil", "ID DELIMa", "Sekolah Destinasi"], tableData);
    htmlContent += generateEmailFooter();

    const result = sendEmailSafe(targetEmail, subject, htmlContent, SENDER_NAME);
    addLog(result, "Pindah Keluar");
  }

  for (const targetCode in inBatches) {
    const items = inBatches[targetCode];
    const targetEmail = "sekolah-" + targetCode + SCHOOL_DOMAIN;
    const subject = "[Makluman] " + items.length + " Akaun Baharu Diterima";

    let htmlContent = generateEmailHeader("Makluman Penerimaan Akaun Baharu", "Akaun-akaun berikut telah berjaya dipindahkan masuk ke OU sekolah anda.");

    const tableData = items.map((item, idx) => {
      const originName = getSchoolName(item.sourceCode, schoolDict);
      return [idx + 1, item.email, originName];
    });

    htmlContent += generateEmailTable(["Bil", "ID DELIMa", "Sekolah Asal"], tableData);
    htmlContent += generateEmailFooter();

    const result = sendEmailSafe(targetEmail, subject, htmlContent, SENDER_NAME);
    addLog(result, "Terima Baharu");
  }

  return notificationLogs;
}

function sendEmailSafe(recipient, subject, htmlBody, senderName) {
  try {
    GmailApp.sendEmail(recipient, subject, "", {
      htmlBody: htmlBody,
      name: senderName,
      replyTo: NO_REPLY_EMAIL
    });
    return { success: true, recipient: recipient };
  } catch (error) {
    const errorMessage = error && error.message ? String(error.message) : String(error);
    return { success: false, recipient: recipient, error: errorMessage };
  }
}

function escapeHtml(value) {
  return String(value === null || value === undefined ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function generateEmailHeader(title, description) {
  return '<div style="font-family: Arial, sans-serif; color: #334155; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1);">' +
    '<div style="background-color: #1d4ed8; padding: 20px; text-align: center;">' +
    '<h2 style="color: #ffffff; margin: 0; font-size: 20px;">' + escapeHtml(title) + '</h2>' +
    '</div>' +
    '<div style="padding: 20px;">' +
    '<p style="font-size: 14px; line-height: 1.6; margin-bottom: 20px;">Salam sejahtera,<br><br>' + escapeHtml(description) + '</p>';
}

function generateEmailTable(headers, rows) {
  let table = '<table style="width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 13px;"><thead><tr>';

  headers.forEach(header => {
    table += '<th style="background-color: #f8fafc; border: 1px solid #cbd5e1; padding: 10px; text-align: left; color: #475569;">' + escapeHtml(header) + '</th>';
  });
  table += '</tr></thead><tbody>';

  rows.forEach(row => {
    table += '<tr>';
    row.forEach(cell => {
      table += '<td style="border: 1px solid #cbd5e1; padding: 10px; color: #1e293b;">' + escapeHtml(cell) + '</td>';
    });
    table += '</tr>';
  });

  table += '</tbody></table>';
  return table;
}

function generateEmailFooter() {
  return '</div>' +
    '<div style="background-color: #f1f5f9; padding: 15px; text-align: center; font-size: 11px; color: #64748b; border-top: 1px solid #e2e8f0;">' +
    '<p style="margin: 0;">Emel ini dijana secara automatik oleh Sistem Pengurusan Direktori GWS. Sila jangan balas (do not reply) emel ini.</p>' +
    '</div>' +
    '</div>';
}