/**
 * UR ISP Portal — Google Sheets read-only backup worker.
 * Run setupBackup() once while signed in as projet.digitalsolutions@gmail.com.
 * Secrets must be stored in Apps Script Script Properties, never in this file.
 */
const CFG = {
  OWNER_EMAIL: "projet.digitalsolutions@gmail.com",
  TABLES: [
    "customers","tickets","ticket_reports","finance_invoices","finance_payments",
    "finance_ledger","inventory","inventory_movements","hardware_orders",
    "pppoe_accounts","pppoe_assignments","isp_billing_settings",
    "finance_invoice_counters","monthly_usage","internet_packages","audit_logs"
  ],
  BATCH_SIZE: 75
};

function setupBackup() {
  const p = PropertiesService.getScriptProperties();
  const url = p.getProperty("SUPABASE_URL");
  const key = p.getProperty("SUPABASE_SERVICE_ROLE_KEY");
  const owner = (p.getProperty("BACKUP_OWNER_EMAIL") || "").toLowerCase();
  if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Script Properties first.");
  if (owner !== CFG.OWNER_EMAIL) throw new Error("BACKUP_OWNER_EMAIL must match the approved Owner Gmail.");
  const settings = api_("google_sheet_backup_settings?id=eq.true", "get");
  if (!settings.length || String(settings[0].owner_email).toLowerCase() !== CFG.OWNER_EMAIL) {
    throw new Error("Owner email does not match the Supabase backup setting.");
  }
  api_("google_sheet_backup_settings?id=eq.true", "patch", {enabled:true, updated_at:new Date().toISOString()});
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === "syncBackup").forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("syncBackup").timeBased().everyMinutes(1).create();
  syncBackup();
}

function syncBackup() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const p = PropertiesService.getScriptProperties();
    if (!p.getProperty("SUPABASE_URL") || !p.getProperty("SUPABASE_SERVICE_ROLE_KEY")) throw new Error("Backup credentials are not configured.");
    const settings = api_("google_sheet_backup_settings?id=eq.true", "get");
    if (!settings.length || !settings[0].enabled || String(settings[0].owner_email).toLowerCase() !== CFG.OWNER_EMAIL) return;

    syncAllIspSheets_();
    const jobs = api_("google_sheet_backup_queue?processed_at=is.null&order=id.asc&limit=" + CFG.BATCH_SIZE, "get");
    for (const job of jobs) {
      try {
        const book = ensureSpreadsheet_(job.isp_id);
        applyRecord_(book.id, job);
        api_("google_sheet_backup_queue?id=eq." + job.id, "patch", {
          processed_at:new Date().toISOString(), attempts:Number(job.attempts || 0)+1, last_error:null
        });
        api_("google_sheet_backup_isps?isp_id=eq." + encodeURIComponent(job.isp_id), "patch", {
          last_synced_at:new Date().toISOString(), status:"ACTIVE", last_error:null, updated_at:new Date().toISOString()
        });
      } catch (err) {
        api_("google_sheet_backup_queue?id=eq." + job.id, "patch", {
          attempts:Number(job.attempts || 0)+1, last_error:String(err).slice(0,1500)
        });
        api_("google_sheet_backup_isps?isp_id=eq." + encodeURIComponent(job.isp_id), "patch", {
          status:"ERROR", last_error:String(err).slice(0,1500), updated_at:new Date().toISOString()
        });
      }
    }
  } finally {
    lock.releaseLock();
  }
}

function syncAllIspSheets_() {
  const clients = api_("clients?select=isp_id", "get");
  clients.forEach(c => {
    const book = ensureSpreadsheet_(c.isp_id);
    syncAdminViewer_(c.isp_id, book.id);
  });
}

function ensureSpreadsheet_(ispId) {
  const rows = api_("google_sheet_backup_isps?isp_id=eq." + encodeURIComponent(ispId), "get");
  let meta = rows[0];
  if (meta && meta.spreadsheet_id) {
    const ss = SpreadsheetApp.openById(meta.spreadsheet_id);
    if (!meta.spreadsheet_url) {
      api_("google_sheet_backup_isps?isp_id=eq." + encodeURIComponent(ispId), "patch", {spreadsheet_url:ss.getUrl()});
    }
    return {id:ss.getId(), url:ss.getUrl()};
  }
  const clients = api_("clients?isp_id=eq." + encodeURIComponent(ispId) + "&select=isp_name", "get");
  const label = clients.length ? clients[0].isp_name : ispId;
  const ss = SpreadsheetApp.create("UR ISP Backup — " + label + " (" + ispId + ")");
  ss.setSpreadsheetLocale("en_US");
  api_("google_sheet_backup_isps?on_conflict=isp_id", "post", {
    isp_id:ispId, spreadsheet_id:ss.getId(), spreadsheet_url:ss.getUrl(),
    status:"PENDING", updated_at:new Date().toISOString()
  }, "resolution=merge-duplicates,return=minimal");
  return {id:ss.getId(), url:ss.getUrl()};
}

function syncAdminViewer_(ispId, spreadsheetId) {
  const metaRows = api_("google_sheet_backup_isps?isp_id=eq." + encodeURIComponent(ispId), "get");
  const previous = metaRows[0] ? (metaRows[0].admin_email || "") : "";
  const members = api_("isp_members?isp_id=eq." + encodeURIComponent(ispId) + "&role=eq.admin&is_active=eq.true&select=user_id", "get");
  let current = "";
  if (members.length) {
    const p = PropertiesService.getScriptProperties();
    const endpoint = p.getProperty("SUPABASE_URL").replace(/\/$/,"") + "/auth/v1/admin/users/" + encodeURIComponent(members[0].user_id);
    const user = UrlFetchApp.fetch(endpoint, {
      method:"get", headers:{apikey:p.getProperty("SUPABASE_SERVICE_ROLE_KEY"), Authorization:"Bearer " + p.getProperty("SUPABASE_SERVICE_ROLE_KEY")},
      muteHttpExceptions:true
    });
    if (user.getResponseCode() >= 200 && user.getResponseCode() < 300) current = String(JSON.parse(user.getContentText()).email || "").trim().toLowerCase();
  }
  const file = DriveApp.getFileById(spreadsheetId);
  if (current && current !== CFG.OWNER_EMAIL.toLowerCase()) {
    const alreadyViewer = file.getViewers().some(u => String(u.getEmail() || "").toLowerCase() === current);
    if (!alreadyViewer) file.addViewer(current);
  }
  if (previous && previous.toLowerCase() !== current && previous.toLowerCase() !== CFG.OWNER_EMAIL.toLowerCase()) {
    try { file.removeViewer(previous); } catch (e) { console.warn("Could not remove old viewer " + previous + ": " + e); }
  }
  api_("google_sheet_backup_isps?isp_id=eq." + encodeURIComponent(ispId), "patch", {
    admin_email:current || null, updated_at:new Date().toISOString()
  });
}

function applyRecord_(spreadsheetId, job) {
  const ss = SpreadsheetApp.openById(spreadsheetId);
  const name = String(job.table_name).slice(0,99);
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1,1,1,3).setValues([["_record_id","_deleted","_operation"]]);
    sheet.setFrozenRows(1);
  }
  const row = job.row_data || {};
  const keys = Object.keys(row).sort();
  const lastCol = Math.max(sheet.getLastColumn(), 3);
  let headers = sheet.getRange(1,1,1,lastCol).getValues()[0].map(String);
  if (!headers[0]) headers = ["_record_id","_deleted","_operation"];
  const required = ["_record_id","_deleted","_operation"].concat(keys.filter(k => !["_record_id","_deleted","_operation"].includes(k)));
  let changed = false;
  required.forEach(h => { if (headers.indexOf(h) === -1) { headers.push(h); changed = true; } });
  if (changed) sheet.getRange(1,1,1,headers.length).setValues([headers]);
  const recordId = String(job.record_id);
  const finder = sheet.getRange(2,1,Math.max(sheet.getLastRow()-1,1),1).createTextFinder(recordId).matchEntireCell(true);
  const found = finder.findNext();
  const targetRow = found ? found.getRow() : Math.max(sheet.getLastRow()+1,2);
  const deleted = job.operation === "DELETE";
  const values = headers.map(h => {
    if (h === "_record_id") return recordId;
    if (h === "_deleted") return deleted ? "TRUE" : "FALSE";
    if (h === "_operation") return job.operation;
    const v = row[h];
    return v === null || v === undefined ? "" : (typeof v === "object" ? JSON.stringify(v) : v);
  });
  const safeValues = values.map(v => {
    if (typeof v === "string" && /^[=+@]/.test(v)) return "'" + v;
    return v;
  });
  sheet.getRange(targetRow,1,1,headers.length).setNumberFormat("@");
  sheet.getRange(targetRow,1,1,headers.length).setValues([safeValues]);
}

function api_(path, method, body, prefer) {
  const p = PropertiesService.getScriptProperties();
  const base = p.getProperty("SUPABASE_URL").replace(/\/$/,"") + "/rest/v1/";
  const key = p.getProperty("SUPABASE_SERVICE_ROLE_KEY");
  const options = {
    method:method || "get", muteHttpExceptions:true,
    headers:{apikey:key, Authorization:"Bearer " + key, "Content-Type":"application/json", Prefer:prefer || "return=representation"}
  };
  if (body !== undefined) options.payload = JSON.stringify(body);
  const res = UrlFetchApp.fetch(base + path, options);
  const status = res.getResponseCode();
  if (status < 200 || status >= 300) throw new Error("Supabase REST " + status + ": " + res.getContentText().slice(0,1000));
  const txt = res.getContentText();
  return txt ? JSON.parse(txt) : [];
}
