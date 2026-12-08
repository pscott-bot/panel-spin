/**
 * Panel Spin high scores — Google Apps Script web app.
 *
 * Bound to the "Panel Spin Scores" Google Sheet (Extensions → Apps Script).
 * Columns in the first sheet: Initials | Score | Date | Difficulty (row 1 is the header).
 * Rows with no difficulty (saved before levels existed) count as "medium".
 *
 *   GET  ?difficulty=easy|medium|hard
 *        → { scores: [{ initials, score }, ...] }  top TOP_N for that level, best first
 *   POST body (text/plain JSON) { initials: "ABC", score: 42, difficulty: "hard" }
 *        appends a row, then returns that level's top TOP_N
 *
 * Deploy: Deploy → New deployment → Web app, Execute as: Me, Who has access: Anyone.
 * After editing: Deploy → Manage deployments → Edit → Version: New version
 * (keeps the same URL).
 */

const TOP_N = 10;
const MAX_SCORE = 100000; // reject obviously bogus submissions
const LEVELS = ["easy", "medium", "hard"];

function sheet_() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
}

function level_(value) {
  const v = String(value || "").toLowerCase();
  return LEVELS.indexOf(v) >= 0 ? v : "medium";
}

function topScores_(level) {
  const sh = sheet_();
  const rows = sh.getLastRow() - 1;
  if (rows < 1) return [];
  return sh.getRange(2, 1, rows, 4).getValues()
    .filter(r => level_(r[3]) === level)
    .map(([initials, score]) => ({ initials: String(initials), score: Number(score) }))
    .filter(r => /^[A-Z]{3}$/.test(r.initials) && Number.isFinite(r.score))
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_N);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  const level = level_(e && e.parameter && e.parameter.difficulty);
  return json_({ difficulty: level, scores: topScores_(level) });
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
  const level = level_(data.difficulty);
  if (!/^[A-Z]{3}$/.test(initials)) return json_({ error: "initials must be 3 letters" });
  if (!Number.isFinite(score) || score < 1 || score > MAX_SCORE) return json_({ error: "bad score" });

  // Serialise writes so simultaneous submissions don't clash.
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    sheet_().appendRow([initials, score, new Date(), level]);
  } finally {
    lock.releaseLock();
  }
  return json_({ difficulty: level, scores: topScores_(level) });
}
