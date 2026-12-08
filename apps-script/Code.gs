/**
 * Panel Spin high scores — Google Apps Script web app.
 *
 * Bound to the "Panel Spin Scores" Google Sheet (Extensions → Apps Script).
 * Columns in the first sheet: Initials | Score | Date (row 1 is the header).
 *
 *   GET  → { scores: [{ initials, score }, ...] }  top TOP_N, best first
 *   POST → body (text/plain JSON) { initials: "ABC", score: 42 }
 *          appends a row, then returns the same shape as GET
 *
 * Deploy: Deploy → New deployment → Web app,
 *         Execute as: Me, Who has access: Anyone.
 */

const TOP_N = 10;
const MAX_SCORE = 100000; // reject obviously bogus submissions

function sheet_() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
}

function topScores_() {
  const sh = sheet_();
  const rows = sh.getLastRow() - 1;
  if (rows < 1) return [];
  return sh.getRange(2, 1, rows, 2).getValues()
    .map(([initials, score]) => ({ initials: String(initials), score: Number(score) }))
    .filter(r => /^[A-Z]{3}$/.test(r.initials) && Number.isFinite(r.score))
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_N);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return json_({ scores: topScores_() });
}

function doPost(e) {
  let data;
  try {
    data = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ error: "bad json" });
  }

  const initials = String(data.initials || "").toUpperCase();
  const score = Math.floor(Number(data.score));
  if (!/^[A-Z]{3}$/.test(initials)) return json_({ error: "initials must be 3 letters" });
  if (!Number.isFinite(score) || score < 1 || score > MAX_SCORE) return json_({ error: "bad score" });

  // Serialise writes so simultaneous submissions don't clash.
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    sheet_().appendRow([initials, score, new Date()]);
  } finally {
    lock.releaseLock();
  }
  return json_({ scores: topScores_() });
}
