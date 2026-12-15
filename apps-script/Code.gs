/**
 * Panel Spin and Spin Dodge high scores — Google Apps Script web app.
 *
 * Bound to the "Panel Spin Scores" Google Sheet (Extensions → Apps Script).
 * Each game has its own tab: Panel Spin uses the first tab, Spin Dodge a tab
 * named "Spin Dodge" (made automatically the first time it's needed).
 * Columns on each tab: Initials | Score | Date | Difficulty (row 1 is the header).
 * Rows with no difficulty (saved before levels existed) count as "medium".
 * Spin Dodge scores are tenths of a second survived (123 = 12.3 s).
 *
 *   GET  ?difficulty=easy|medium|hard[&game=panel-spin|spin-dodge]
 *        → { game, difficulty, scores: [{ initials, score }, ...] }  top TOP_N, best first
 *   POST body (text/plain JSON) { initials: "ABC", score: 42, difficulty: "hard"[, game: "spin-dodge"] }
 *        appends a row, then returns that game and level's top TOP_N
 * With no game given, it's Panel Spin (so older copies of Panel Spin keep working).
 *
 * Deploy: Deploy → New deployment → Web app, Execute as: Me, Who has access: Anyone.
 * After editing: Deploy → Manage deployments → Edit → Version: New version
 * (keeps the same URL).
 */

const TOP_N = 10;
const MAX_SCORE = 100000; // reject obviously bogus submissions
const LEVELS = ["easy", "medium", "hard"];
// Tab for each game; null = the first tab.
const GAMES = { "panel-spin": null, "spin-dodge": "Spin Dodge" };
const HEADER = ["Initials", "Score", "Date", "Difficulty"];

function game_(value) {
  if (value === undefined || value === null || value === "") return "panel-spin";
  const v = String(value).toLowerCase();
  return Object.prototype.hasOwnProperty.call(GAMES, v) ? v : null;
}

function sheet_(game, create) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const name = GAMES[game];
  if (!name) return ss.getSheets()[0];
  let sh = ss.getSheetByName(name);
  if (!sh && create) {
    sh = ss.insertSheet(name);
    sh.appendRow(HEADER);
  }
  return sh;
}

function level_(value) {
  const v = String(value || "").toLowerCase();
  return LEVELS.indexOf(v) >= 0 ? v : "medium";
}

function topScores_(game, level) {
  const sh = sheet_(game, false);
  if (!sh) return [];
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
  const p = (e && e.parameter) || {};
  const game = game_(p.game);
  if (!game) return json_({ error: "unknown game" });
  const level = level_(p.difficulty);
  return json_({ game: game, difficulty: level, scores: topScores_(game, level) });
}

function doPost(e) {
  let data;
  try {
    data = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ error: "bad json" });
  }

  const game = game_(data.game);
  if (!game) return json_({ error: "unknown game" });
  const initials = String(data.initials || "").toUpperCase();
  const score = Math.floor(Number(data.score));
  const level = level_(data.difficulty);
  if (!/^[A-Z]{3}$/.test(initials)) return json_({ error: "initials must be 3 letters" });
  if (!Number.isFinite(score) || score < 1 || score > MAX_SCORE) return json_({ error: "bad score" });

  // Serialise writes so simultaneous submissions don't clash.
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    sheet_(game, true).appendRow([initials, score, new Date(), level]);
  } finally {
    lock.releaseLock();
  }
  return json_({ game: game, difficulty: level, scores: topScores_(game, level) });
}
