const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");

// ---------- Tuning ----------
const SPIN = 1.6;             // rad/s, the panel always rotates
const BOOST_SPIN = 6.0;       // rad/s while holding space
const SPIN_EASE = 8;          // how quickly spin changes between normal and boost
const BRAKE_EASE = 30;        // how quickly Shift brings the spin to a stop
const TAP_TIME = 200;         // ms: a Shift press shorter than this latches the stop on
const BOOST_DRAIN = 0.5;      // meter used per second of boost (full meter = 2s)
const BOOST_RECHARGE = 0.3;   // meter regained per second when not boosting (~3.3s to fill)
const BOOST_UNLOCK = 0.35;    // after emptying, meter must refill to this before boost works again
const MOVE_SPEED = 0.9;       // panel speed, in screen-units per second
const MOVE_EASE = 14;         // how quickly the panel reaches full speed / stops
// Difficulty keeps climbing for the whole game: these are the values at
// the start and after RAMP_TIME seconds, and the trend continues past that.
const SPAWN_START = 1.1;      // seconds between objects at start
const SPAWN_AT_RAMP = 0.4;    // seconds between objects after RAMP_TIME
const SPAWN_FLOOR = 0.12;     // never closer together than this
const SPEED_START = 0.35;     // object speed, in screen-heights per second
const SPEED_AT_RAMP = 0.8;    // object speed after RAMP_TIME
const SPEED_CEIL = 2.0;       // never faster than this
const RAMP_TIME = 60;

// Starfield: layers of pixel stars drifting left, at a fraction of rock speed.
const STAR_LAYERS = [
  { count: 70, speed: 0.12, size: 1, alpha: 0.35 },
  { count: 40, speed: 0.3, size: 1, alpha: 0.65 },
  { count: 18, speed: 0.6, size: 2, alpha: 1 },
];

const COLORS = {
  bg: "#000",
  line: "#fff",
  hit: "#fff",
  text: "#fff",
  dim: "#888",
};
const LINE = 1.6; // vector stroke width

// ---------- High scores ----------
// The shared top-10 table lives in a Google Sheet, reached through the
// Apps Script web app in apps-script/Code.gs. Paste its /exec URL here.
// Left empty (or if the service can't be reached), scores are kept on this device only.
const SCORES_URL = "https://script.google.com/macros/s/AKfycby_H0SCEJa-eyxaU1YSm5_7D0XPuss6dPR6kg2a7nRBOyOMsQFjU0y0b69EAoIZvqcl/exec";
const TOP_N = 10;

// ---------- State ----------
let W = 0, H = 0, unit = 0;
const panel = { x: 0, y: 0, vx: 0, vy: 0, length: 0, thickness: 0, angle: 0, spin: SPIN };
let boost = 1;            // 0..1 meter
let boostLocked = false;  // true after running dry, until recharged to BOOST_UNLOCK
let objects = [];
let state = "ready"; // ready | playing | over
let elapsed = 0;
let spawnTimer = 0;
let score = 0;
let best = 0;
try { best = Number(localStorage.getItem("panelSpinBest")) || 0; } catch (e) {}
let overAt = 0;
let hitObject = null;
let debris = [];
let stars = [];
let starSpeed = 0; // current base speed of the starfield, px/s

// Leaderboard. status: local | loading | online | saving | offline
const board = { scores: [], status: "local", mine: -1 };
// Initials entry after a qualifying score: { letters: ["A","B","C"], slot: 0 }
let entry = null;
let entryBoxes = []; // tap targets drawn on the entry screen

const input = { up: false, down: false, left: false, right: false, boost: false, brake: false };
const drag = { active: false, offX: 0, offY: 0 };
// Shift: hold to stop, or tap to latch the stop until tapped again / meter runs out.
const brakeKey = { downAt: 0, releasing: false };
const isShift = e => e.key === "Shift" || e.code === "ShiftLeft" || e.code === "ShiftRight";

// ---------- Layout ----------
function resetPanelPosition() {
  panel.x = W * 0.3;
  panel.y = H / 2;
  panel.vx = 0;
  panel.vy = 0;
}

function clampPanel() {
  // Keep the panel's sweep on screen, and leave a lane on the right
  // so objects are always seen entering before they reach the panel.
  const m = panel.length / 2;
  const rightLane = unit * 0.2;
  panel.x = Math.max(m, Math.min(Math.max(m, W - m - rightLane), panel.x));
  panel.y = Math.max(m, Math.min(H - m, panel.y));
}

function resize() {
  const dpr = window.devicePixelRatio || 1;
  const first = W === 0;
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  unit = Math.min(W, H);
  panel.length = unit * 0.45;
  panel.thickness = Math.max(6, unit * 0.022);
  if (first) resetPanelPosition();
  clampPanel();
  makeStars();
}
window.addEventListener("resize", resize);
resize();

// ---------- Input ----------
const KEYS = {
  ArrowUp: "up", w: "up", W: "up",
  ArrowDown: "down", s: "down", S: "down",
  ArrowLeft: "left", a: "left", A: "left",
  ArrowRight: "right", d: "right", D: "right",
};

document.addEventListener("keydown", e => {
  if (entry) { entryKey(e); return; }
  const dir = KEYS[e.key];
  if (dir) { e.preventDefault(); input[dir] = true; begin(); }
  else if (e.key === " ") {
    // Space starts / restarts the game, and boosts the spin while playing.
    e.preventDefault();
    // Ignore auto-repeat so a held key can't re-arm boost after the meter runs dry.
    if (state === "playing") { if (!e.repeat) input.boost = true; }
    else if (!e.repeat) begin();
  }
  else if (isShift(e)) {
    // Shift stops the spin, using the same meter as boost.
    // Ignored while the meter is locked, so a tap can't latch on and fire later.
    if (state !== "playing" || e.repeat || boostLocked) return;
    if (input.brake) {
      // Already stopped (latched by a tap): this press releases it.
      input.brake = false;
      brakeKey.releasing = true;
    } else {
      input.brake = true;
      brakeKey.downAt = performance.now();
    }
  }
  else if (e.key === "Enter") { e.preventDefault(); begin(); }
});
document.addEventListener("keyup", e => {
  const dir = KEYS[e.key];
  if (dir) input[dir] = false;
  else if (e.key === " ") input.boost = false;
  else if (isShift(e)) {
    if (brakeKey.releasing) brakeKey.releasing = false;
    // A long press was a hold: let go to resume. A quick tap stays latched.
    else if (performance.now() - brakeKey.downAt >= TAP_TIME) input.brake = false;
  }
});

// Touch / mouse: drag anywhere to move the panel (it keeps its offset from your finger).
canvas.addEventListener("pointerdown", e => {
  if (entry) { entryTap(e.clientX, e.clientY); return; }
  begin();
  drag.active = true;
  drag.offX = panel.x - e.clientX;
  drag.offY = panel.y - e.clientY;
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener("pointermove", e => {
  if (!drag.active || state === "over") return;
  panel.x = e.clientX + drag.offX;
  panel.y = e.clientY + drag.offY;
  panel.vx = panel.vy = 0;
  clampPanel();
});
const releaseInput = () => {
  drag.active = false;
  input.up = input.down = input.left = input.right = input.boost = input.brake = false;
};
canvas.addEventListener("pointerup", () => { drag.active = false; });
canvas.addEventListener("pointercancel", () => { drag.active = false; });
window.addEventListener("blur", releaseInput);

function begin() {
  if (state === "ready") start();
  else if (state === "over" && !entry && performance.now() - overAt > 600) start();
}

function start() {
  state = "playing";
  objects = [];
  elapsed = 0;
  spawnTimer = 0.4;
  score = 0;
  hitObject = null;
  debris = [];
  boost = 1;
  boostLocked = false;
  input.boost = false;
  input.brake = false;
  brakeKey.releasing = false;
  panel.spin = SPIN;
  resetPanelPosition();
}

// ---------- Difficulty ----------
function difficulty() {
  return elapsed / RAMP_TIME; // 0 at start, 1 at RAMP_TIME, keeps growing
}

function rockSpeed() {
  const d = difficulty();
  return H * Math.min(SPEED_CEIL, SPEED_START + (SPEED_AT_RAMP - SPEED_START) * d);
}

function spawnInterval() {
  // Spawn *rate* grows linearly, so the gap shrinks smoothly toward the floor.
  const rateGrowth = SPAWN_START / SPAWN_AT_RAMP - 1;
  return Math.max(SPAWN_FLOOR, SPAWN_START / (1 + rateGrowth * difficulty()));
}

// ---------- Stars ----------
function makeStars() {
  stars = [];
  STAR_LAYERS.forEach(layer => {
    const n = Math.round(layer.count * (W * H) / (1200 * 800));
    for (let i = 0; i < n; i++) {
      stars.push({ x: Math.random() * W, y: Math.random() * H, layer });
    }
  });
}

function updateStars(dt) {
  // Cruise slowly on the title screen, track rock speed in play, coast to a stop on game over.
  const target = state === "playing" ? rockSpeed() : state === "ready" ? H * SPEED_START * 0.5 : 0;
  starSpeed += (target - starSpeed) * Math.min(1, (state === "over" ? 1.5 : 3) * dt);
  for (const s of stars) {
    s.x -= starSpeed * s.layer.speed * dt;
    if (s.x < -2) {
      s.x += W + 4;
      s.y = Math.random() * H;
    }
  }
}

function drawStars() {
  for (const s of stars) {
    ctx.globalAlpha = s.layer.alpha;
    ctx.fillStyle = COLORS.line;
    ctx.fillRect(Math.round(s.x), Math.round(s.y), s.layer.size, s.layer.size);
  }
  ctx.globalAlpha = 1;
}

// ---------- Objects (rocks) ----------
const ROCK_SIZES = [0.022, 0.038, 0.06]; // small, medium, large (fraction of unit)

function makeRockOutline() {
  // A lumpy ring of points: evenly spaced angles, jittered radii.
  const n = 9 + Math.floor(Math.random() * 4);
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
    pts.push({ a, r: 0.72 + Math.random() * 0.28 });
  }
  return pts;
}

function spawnObject() {
  const size = unit * ROCK_SIZES[Math.floor(Math.random() * ROCK_SIZES.length)] * (0.9 + Math.random() * 0.2);
  const reach = panel.length / 2 + size;
  // Bigger rocks drift a little slower.
  const sizeFactor = 1.15 - (size / unit) * 4;
  const speed = rockSpeed() * (0.8 + Math.random() * 0.4) * sizeFactor;
  // Half the rocks are aimed at the panel's current height, the rest anywhere on screen.
  const y = Math.random() < 0.5
    ? panel.y + (Math.random() * 2 - 1) * reach
    : size + Math.random() * (H - size * 2);
  objects.push({
    outline: makeRockOutline(),
    x: W + size * 2,
    y,
    vx: -speed,
    vy: 0,
    size,
    rot: Math.random() * Math.PI * 2,
    rotSpeed: (Math.random() * 2 - 1) * 1.2,
  });
}

function polygonOf(o) {
  return o.outline.map(p => ({
    x: o.x + Math.cos(o.rot + p.a) * p.r * o.size,
    y: o.y + Math.sin(o.rot + p.a) * p.r * o.size,
  }));
}

// ---------- Collision ----------
function panelCorners() {
  const c = Math.cos(panel.angle), s = Math.sin(panel.angle);
  const hl = panel.length / 2, ht = panel.thickness / 2;
  return [[-hl, -ht], [hl, -ht], [hl, ht], [-hl, ht]].map(([lx, ly]) => ({
    x: panel.x + lx * c - ly * s,
    y: panel.y + lx * s + ly * c,
  }));
}

function axesOf(poly) {
  return poly.map((p, i) => {
    const q = poly[(i + 1) % poly.length];
    return { x: -(q.y - p.y), y: q.x - p.x };
  });
}

function project(poly, axis) {
  let min = Infinity, max = -Infinity;
  for (const p of poly) {
    const d = p.x * axis.x + p.y * axis.y;
    if (d < min) min = d;
    if (d > max) max = d;
  }
  return [min, max];
}

function polygonsOverlap(a, b) {
  for (const axis of [...axesOf(a), ...axesOf(b)]) {
    const [aMin, aMax] = project(a, axis);
    const [bMin, bMax] = project(b, axis);
    if (aMax < bMin || bMax < aMin) return false;
  }
  return true;
}

function hitsPanel(o) {
  // Cheap reject: too far from the pivot to touch anything.
  const reach = panel.length / 2 + panel.thickness + o.size;
  if ((o.x - panel.x) ** 2 + (o.y - panel.y) ** 2 > reach * reach) return false;
  // Rocks are concave, so test each slice of a triangle fan from the centre.
  const box = panelCorners();
  const pts = polygonOf(o);
  const centre = { x: o.x, y: o.y };
  return pts.some((p, i) => polygonsOverlap(box, [centre, p, pts[(i + 1) % pts.length]]));
}

// ---------- Update ----------
function update(dt) {
  // Spin meter: boost (space) and brake (Shift) both drain it at the same rate;
  // it recharges otherwise. Running dry locks it until it refills to
  // BOOST_UNLOCK, so it can't be feathered at empty. Brake wins if both are held.
  const canUse = state === "playing" && !boostLocked && boost > 0;
  const braking = canUse && input.brake;
  const boosting = canUse && !braking && input.boost;
  if (braking || boosting) {
    boost = Math.max(0, boost - BOOST_DRAIN * dt);
    if (boost === 0) {
      // Out of meter: lock, and drop held keys so it takes a fresh press to use it again.
      boostLocked = true;
      input.boost = false;
      input.brake = false;
    }
  } else {
    boost = Math.min(1, boost + BOOST_RECHARGE * dt);
    if (boostLocked && boost >= BOOST_UNLOCK) boostLocked = false;
  }
  const targetSpin = braking ? 0 : boosting ? BOOST_SPIN : SPIN;
  panel.spin += (targetSpin - panel.spin) * Math.min(1, (braking ? BRAKE_EASE : SPIN_EASE) * dt);
  if (braking && Math.abs(panel.spin) < 0.02) panel.spin = 0; // come to a dead stop
  panel.angle += panel.spin * dt;

  for (const d of debris) {
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    d.rot += d.rotSpeed * dt;
    d.life -= dt;
  }
  debris = debris.filter(d => d.life > 0);
  updateStars(dt);

  if (state !== "playing") return;

  // Move: arrow keys / WASD, normalised so diagonals aren't faster.
  let mx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  let my = (input.down ? 1 : 0) - (input.up ? 1 : 0);
  const len = Math.hypot(mx, my) || 1;
  const speed = unit * MOVE_SPEED;
  const ease = Math.min(1, MOVE_EASE * dt);
  panel.vx += ((mx / len) * speed - panel.vx) * ease;
  panel.vy += ((my / len) * speed - panel.vy) * ease;
  panel.x += panel.vx * dt;
  panel.y += panel.vy * dt;
  clampPanel();

  elapsed += dt;
  spawnTimer -= dt;
  if (spawnTimer <= 0) {
    spawnObject();
    spawnTimer = spawnInterval();
  }

  for (const o of objects) {
    o.x += o.vx * dt;
    o.y += o.vy * dt;
    o.rot += o.rotSpeed * dt;
    if (hitsPanel(o)) {
      gameOver(o);
      return;
    }
  }

  const before = objects.length;
  objects = objects.filter(o => o.x > -o.size * 2 && o.y > -H && o.y < H * 2);
  score += before - objects.length;
}

function gameOver(o) {
  state = "over";
  hitObject = o;
  overAt = performance.now();
  burst(o);
  if (score > best) {
    best = score;
    try { localStorage.setItem("panelSpinBest", String(best)); } catch (e) {}
  }
  board.mine = -1;
  if (qualifies(score)) {
    let last = "AAA";
    try { last = localStorage.getItem("panelSpinInitials") || "AAA"; } catch (e) {}
    entry = { letters: last.split(""), slot: 0 };
  }
}

// ---------- Leaderboard ----------
function loadLocalScores() {
  try { return JSON.parse(localStorage.getItem("panelSpinScores")) || []; } catch (e) { return []; }
}

function cleanScores(list) {
  // Scores come from a shared sheet: keep only well-formed rows.
  return (Array.isArray(list) ? list : [])
    .map(r => ({ initials: String(r.initials || "").toUpperCase(), score: Math.floor(Number(r.score)) }))
    .filter(r => /^[A-Z]{3}$/.test(r.initials) && Number.isFinite(r.score) && r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_N);
}

async function fetchScores() {
  if (!SCORES_URL) {
    board.scores = cleanScores(loadLocalScores());
    board.status = "local";
    return;
  }
  board.status = "loading";
  try {
    const res = await fetch(SCORES_URL);
    const data = await res.json();
    board.scores = cleanScores(data.scores);
    board.status = "online";
  } catch (e) {
    board.scores = cleanScores(loadLocalScores());
    board.status = "offline";
  }
}

async function submitScore(initials, value) {
  // Always keep a copy on this device, so nothing is lost if the sheet is unreachable.
  const local = cleanScores([...loadLocalScores(), { initials, score: value }]);
  try { localStorage.setItem("panelSpinScores", JSON.stringify(local)); } catch (e) {}

  if (!SCORES_URL) {
    board.scores = local;
    board.status = "local";
  } else {
    board.status = "saving";
    try {
      // text/plain keeps this a "simple" request, so Apps Script needs no CORS preflight.
      const res = await fetch(SCORES_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ initials, score: value }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      board.scores = cleanScores(data.scores);
      board.status = "online";
    } catch (e) {
      board.scores = local;
      board.status = "offline";
    }
  }
  board.mine = board.scores.findIndex(r => r.initials === initials && r.score === value);
}

function qualifies(value) {
  if (value <= 0 || board.status === "loading") return false;
  const s = board.scores;
  return s.length < TOP_N || value > s[s.length - 1].score;
}

// ---------- Initials entry ----------
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

function cycleLetter(i, step) {
  const idx = ALPHABET.indexOf(entry.letters[i]);
  entry.letters[i] = ALPHABET[(idx + step + 26) % 26];
}

function entryKey(e) {
  if (/^[a-zA-Z]$/.test(e.key)) {
    entry.letters[entry.slot] = e.key.toUpperCase();
    entry.slot = Math.min(2, entry.slot + 1);
  } else if (e.key === "Backspace" || e.key === "ArrowLeft") {
    entry.slot = Math.max(0, entry.slot - 1);
  } else if (e.key === "ArrowRight") {
    entry.slot = Math.min(2, entry.slot + 1);
  } else if (e.key === "ArrowUp") {
    cycleLetter(entry.slot, 1);
  } else if (e.key === "ArrowDown") {
    cycleLetter(entry.slot, -1);
  } else if (e.key === "Enter") {
    submitEntry();
  } else {
    return;
  }
  e.preventDefault();
}

function entryTap(x, y) {
  const hit = entryBoxes.find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
  if (!hit) return;
  if (hit.action === "ok") submitEntry();
  else {
    entry.slot = hit.slot;
    cycleLetter(hit.slot, hit.action === "up" ? 1 : -1);
  }
}

function submitEntry() {
  const initials = entry.letters.join("");
  try { localStorage.setItem("panelSpinInitials", initials); } catch (e) {}
  entry = null;
  overAt = performance.now(); // short pause before space/tap can restart
  submitScore(initials, score);
}

// ---------- Draw ----------
function burst(o) {
  // Break the rock into short line fragments that fly apart and fade.
  const pts = polygonOf(o);
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
    const ang = Math.atan2(my - o.y, mx - o.x);
    const sp = unit * (0.1 + Math.random() * 0.25);
    debris.push({
      x: mx, y: my,
      len: Math.hypot(q.x - p.x, q.y - p.y),
      rot: Math.atan2(q.y - p.y, q.x - p.x),
      rotSpeed: (Math.random() * 2 - 1) * 6,
      vx: Math.cos(ang) * sp + o.vx * 0.2,
      vy: Math.sin(ang) * sp,
      life: 1 + Math.random() * 0.6,
    });
  });
  o.hidden = true;
}

function stroke(color = COLORS.line) {
  ctx.strokeStyle = color;
  ctx.lineWidth = LINE;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();
}

function drawPanel() {
  ctx.save();
  ctx.translate(panel.x, panel.y);
  ctx.rotate(panel.angle);
  ctx.beginPath();
  ctx.rect(-panel.length / 2, -panel.thickness / 2, panel.length, panel.thickness);
  if (state === "over") ctx.setLineDash([6, 6]);
  stroke();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(panel.x, panel.y, panel.thickness * 0.25, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.line;
  ctx.fill();
}

function drawObject(o) {
  if (o.hidden) return;
  const pts = polygonOf(o);
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
  ctx.closePath();
  stroke();
}

function drawDebris() {
  for (const d of debris) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, d.life);
    ctx.translate(d.x, d.y);
    ctx.rotate(d.rot);
    ctx.beginPath();
    ctx.moveTo(-d.len / 2, 0);
    ctx.lineTo(d.len / 2, 0);
    stroke();
    ctx.restore();
  }
}

function text(str, x, y, size, color = COLORS.text, align = "center") {
  ctx.font = `${size}px "SF Mono", Menlo, Consolas, monospace`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(str, x, y);
}

function drawBoostMeter(pad, s) {
  // Outlined bar, bottom-left. Dashed outline while locked out after running dry.
  const w = unit * 0.25, h = Math.max(8, unit * 0.018);
  const x = pad, y = H - pad - h;
  text("SPIN", x, y - h * 1.4, s * 0.5, COLORS.dim, "left");
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  if (boostLocked) ctx.setLineDash([4, 4]);
  stroke(boostLocked ? COLORS.dim : COLORS.line);
  ctx.setLineDash([]);
  // Unlock threshold tick.
  ctx.beginPath();
  ctx.moveTo(x + w * BOOST_UNLOCK, y + h);
  ctx.lineTo(x + w * BOOST_UNLOCK, y + h + h * 0.6);
  stroke(COLORS.dim);
  ctx.fillStyle = boostLocked ? COLORS.dim : COLORS.line;
  ctx.fillRect(x + 3, y + 3, Math.max(0, (w - 6) * boost), h - 6);
}

function drawHud() {
  const pad = unit * 0.04;
  const s = Math.max(14, unit * 0.035);
  text(String(score), pad, pad, s * 1.4, COLORS.text, "left");
  text(`BEST ${best}`, W - pad, pad, s * 0.8, COLORS.dim, "right");
  drawBoostMeter(pad, s);

  // Messages sit near the top so they don't cover the panel.
  const cx = W / 2, cy = H * 0.18;
  if (state === "ready") {
    text("PANEL SPIN", cx, cy, s * 1.6);
    text("DON'T LET THE PANEL TOUCH ANYTHING", cx, cy + s * 1.8, s * 0.6, COLORS.dim);
    text("ARROWS / WASD OR DRAG TO MOVE", cx, cy + s * 2.8, s * 0.6, COLORS.dim);
    text("HOLD SPACE TO SPIN FASTER, SHIFT TO STOP", cx, cy + s * 3.8, s * 0.6, COLORS.dim);
    drawBoard(s);
  } else if (state === "over" && entry) {
    drawEntry(cx, cy, s);
  } else if (state === "over") {
    text("GAME OVER", cx, cy, s * 1.6, COLORS.hit);
    text(`SCORE ${score}   BEST ${best}`, cx, cy + s * 1.8, s * 0.7);
    text("SPACE OR TAP TO PLAY AGAIN", cx, cy + s * 2.8, s * 0.6, COLORS.dim);
    drawBoard(s);
  }
}

function drawEntry(cx, cy, s) {
  text("NEW HIGH SCORE", cx, cy, s * 1.3);
  text(`SCORE ${score}   ENTER YOUR INITIALS`, cx, cy + s * 1.5, s * 0.6, COLORS.dim);

  // Three big letters; the current slot is underlined. Tap above/below a letter to change it.
  const size = s * 2;
  const gap = size * 0.95;
  const ly = cy + s * 3.6;
  entryBoxes = [];
  entry.letters.forEach((ch, i) => {
    const x = cx + (i - 1) * gap;
    text(ch, x, ly, size);
    if (i === entry.slot && Math.floor(performance.now() / 400) % 2 === 0) {
      ctx.beginPath();
      ctx.moveTo(x - size * 0.32, ly + size * 0.6);
      ctx.lineTo(x + size * 0.32, ly + size * 0.6);
      stroke();
    }
    // Small arrows above and below each letter.
    text("\u25B2", x, ly - size * 0.85, s * 0.45, COLORS.dim);
    text("\u25BC", x, ly + size * 0.95, s * 0.45, COLORS.dim);
    const bw = gap * 0.9;
    entryBoxes.push({ x: x - bw / 2, y: ly - size * 1.2, w: bw, h: size * 1.2, slot: i, action: "up" });
    entryBoxes.push({ x: x - bw / 2, y: ly, w: bw, h: size * 1.3, slot: i, action: "down" });
  });

  // OK button.
  const by = ly + size * 1.6, bw = s * 3.2, bh = s * 1.3;
  ctx.beginPath();
  ctx.rect(cx - bw / 2, by, bw, bh);
  stroke();
  text("OK", cx, by + bh / 2, s * 0.7);
  entryBoxes.push({ x: cx - bw / 2, y: by, w: bw, h: bh, action: "ok" });

  text("TYPE OR USE ARROWS, ENTER TO SAVE", cx, by + bh + s * 1.1, s * 0.5, COLORS.dim);
}

function drawBoard(s) {
  // Top-10 table, right of centre so it stays clear of the panel's starting spot.
  const x = W * 0.75;
  let y = H * 0.18 + s * 5.4;
  const fs = s * 0.6, row = fs * 1.6;
  const note = {
    local: "ON THIS DEVICE",
    loading: "LOADING...",
    saving: "SAVING...",
    offline: "OFFLINE - ON THIS DEVICE",
    online: "",
  }[board.status];
  text("TOP 10", x, y, s * 0.8);
  if (note) text(note, x, y + row, fs * 0.75, COLORS.dim);
  y += row * (note ? 2.2 : 1.6);
  if (!board.scores.length && board.status !== "loading") {
    text("NO SCORES YET", x, y, fs, COLORS.dim);
    return;
  }
  board.scores.forEach((r, i) => {
    const mine = i === board.mine;
    const line = `${String(i + 1).padStart(2, " ")}. ${r.initials}  ${String(r.score).padStart(5, " ")}`;
    text(mine ? `> ${line} <` : line, x, y + i * row, fs, mine ? COLORS.text : COLORS.dim);
  });
}

function draw() {
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);
  drawStars();
  objects.forEach(drawObject);
  drawDebris();
  drawPanel();
  drawHud();
}

// ---------- Loop ----------
let last = performance.now();
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  update(dt);
  draw();
  requestAnimationFrame(frame);
}
fetchScores();
requestAnimationFrame(frame);
