const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");

// ---------- Tuning ----------
const SPIN = 1.6;             // rad/s, the panel always rotates
const BOOST_SPIN = 6.0;       // rad/s while holding space
const SPIN_EASE = 8;          // how quickly spin changes between normal and boost
const BRAKE_EASE = 30;        // how quickly Shift brings the spin to a stop
const TAP_TIME = 200;         // ms: a Shift press shorter than this latches the stop on
const BOOST_DRAIN = 0.5;      // meter used per second of boost (full meter = 2s)
const BOOST_PER_ROCK = 0.1;   // meter regained for each rock that leaves the screen on the left (10 = full)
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
  green: "#3f6",
  purple: "#c6f",
};
const LINE = 1.6; // vector stroke width

// ---------- High scores ----------
// The shared top-10 table lives in a Google Sheet, reached through the
// Apps Script web app in apps-script/Code.gs. Paste its /exec URL here.
// Left empty (or if the service can't be reached), scores are kept on this device only.
const SCORES_URL = "https://script.google.com/macros/s/AKfycbxupzTibo3MhbFWebN-nxTxw8XM1GssNjKaFzaJhzZt-5fdgUruHNqGoITDtdyv5Tls/exec";
const TOP_N = 10;

// ---------- Difficulty levels ----------
// speed: rock speed multiplier. gap: time-between-rocks multiplier.
// ramp: how long the game takes to get harder (bigger = slower build-up).
// panel: panel length multiplier (a shorter panel is easier to keep clear).
// green: chance each spawned object is a green shrink / slow pick-up.
// shield: chance each spawned object is a shield (green ring).
// bomb: chance each spawned object is a bomb (green star) that blows up every rock on screen.
// bounce: rocks bounce off each other when they collide.
const LEVELS = {
  easy: { label: "EASY", speed: 0.75, gap: 1.35, ramp: 1.5, panel: 0.7, green: 0.13, shield: 0.03, bomb: 0.02 },
  medium: { label: "MEDIUM", speed: 1, gap: 1, ramp: 1, panel: 0.85, green: 0.08, shield: 0.02, bomb: 0.012 },
  hard: { label: "HARD", speed: 1.25, gap: 0.75, ramp: 0.7, panel: 0.85, green: 0.04, shield: 0.012, bomb: 0.008, bounce: true },
};
const PANEL_LENGTH = 0.45; // full-size panel, as a fraction of the screen's shorter side
const LEVEL_ORDER = ["easy", "medium", "hard"];

// ---------- Power-ups ----------
// Green: shrink the panel or slow the spin; rarely a shield that smashes rocks.
// Greens stack: each extra shrink or slow goes further (down to a floor) and
// restarts the 10s timer; each extra shield adds 10s. All stacks end together
// when the timer runs out. How often greens appear depends on the level.
// Purple (bad), doesn't stack: makes the panel longer, speeds up every rock
// on screen, or reverses the spin, for a while (a third each).
const POWER = {
  purpleChance: 0.05,  // chance each spawned object is purple
  duration: 10,        // seconds for shrink / slow / grow (restarts on each pick-up)
  shieldDuration: 10,  // seconds of shield added per pick-up
  shieldMax: 30,       // most shield time you can bank
  shrink: 0.6,         // panel length with one shrink...
  shrinkStack: 0.75,   // ...times this for each extra one
  shrinkMin: 0.25,     // never shorter than this
  slow: 0.4,           // spin multiplier with one slow...
  slowStack: 0.6,      // ...times this for each extra one
  slowMin: 0.1,        // never slower than this
  grow: 1.25,          // panel length while grown
  rush: 1.5,           // rock speed multiplier during "fast rocks"
  shieldSmall: 5,      // points for smashing a small rock with the shield...
  shieldBig: 3,        // ...and a medium or large one
};
const EFFECTS = [
  { key: "shield", label: "SHIELD", color: COLORS.green },
  { key: "shrink", label: "SHRINK", color: COLORS.green },
  { key: "slow", label: "SLOW SPIN", color: COLORS.green },
  { key: "grow", label: "GROW", color: COLORS.purple },
  { key: "rush", label: "FAST ROCKS", color: COLORS.purple },
  { key: "reverse", label: "REVERSE SPIN", color: COLORS.purple },
  { key: "bomb", label: "BOMB", color: COLORS.green }, // instant, no timer
];

// ---------- State ----------
let W = 0, H = 0, unit = 0;
const panel = { x: 0, y: 0, vx: 0, vy: 0, length: 0, baseLength: 0, scale: 1, thickness: 0, angle: 0, spin: SPIN };
let boost = 1;            // 0..1 meter
let boostLocked = false;  // true after running dry, until recharged to BOOST_UNLOCK
let meterFlash = 0;       // seconds left of the refill highlight
let objects = [];
let state = "ready"; // ready | playing | over
let elapsed = 0;
let spawnTimer = 0;
let score = 0;
let level = "medium";
try { if (LEVELS[localStorage.getItem("panelSpinLevel")]) level = localStorage.getItem("panelSpinLevel"); } catch (e) {}
// Medium keeps the original storage keys, so earlier bests and scores carry over.
const storeKey = (name, lvl = level) => (lvl === "medium" ? name : `${name}_${lvl}`);
function loadBest() {
  try { return Number(localStorage.getItem(storeKey("panelSpinBest"))) || 0; } catch (e) { return 0; }
}
let best = loadBest();
const effects = { shield: 0, shrink: 0, slow: 0, grow: 0, rush: 0, reverse: 0 }; // seconds remaining
const stacks = { shrink: 0, slow: 0 }; // how many greens of each kind are active
let flash = 0; // seconds left of the bomb's screen flash
let rushScale = 1; // eases toward POWER.rush while "fast rocks" is on
let popups = []; // floating labels when a power-up is collected
let overAt = 0;
let hitObject = null;
let debris = [];
let stars = [];
let starSpeed = 0; // current base speed of the starfield, px/s

// Leaderboard. status: local | loading | online | saving | offline
const board = { scores: [], status: "local", mine: -1, level };
// All three levels' tables, for the title screen.
const titleBoards = {
  easy: { scores: [], status: "loading" },
  medium: { scores: [], status: "loading" },
  hard: { scores: [], status: "loading" },
};
// Initials entry after a qualifying score: a real HTML form over the canvas,
// so phones open their keyboard and the Save button is a proper tap target.
let entry = false;
const entryForm = document.getElementById("entry");
const entryInput = document.getElementById("initials");
const entryScore = document.getElementById("entryScore");
const entrySkip = document.getElementById("entrySkip");
// Difficulty picker (HTML buttons), shown on the title and game-over screens.
const picker = document.getElementById("picker");
const levelButtons = [...picker.querySelectorAll("[data-level]")];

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

function sizePanel() {
  panel.baseLength = unit * PANEL_LENGTH * LEVELS[level].panel;
  panel.length = panel.baseLength * panel.scale;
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
  sizePanel();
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
  if (entry) return; // the initials form handles its own typing
  const dir = KEYS[e.key];
  if (dir && state !== "playing") {
    // Menus: left / right choose the difficulty; space, Enter or a tap starts.
    e.preventDefault();
    if (dir === "left" || dir === "right") stepLevel(dir === "left" ? -1 : 1);
  }
  else if (dir) { e.preventDefault(); input[dir] = true; }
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
  if (entry) return;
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
  panel.scale = 1;
  rushScale = 1;
  panel.length = panel.baseLength;
  for (const k in effects) effects[k] = 0;
  for (const k in stacks) stacks[k] = 0;
  popups = [];
  flash = 0;
  resetPanelPosition();
}

// ---------- Difficulty picker ----------
function setLevel(lvl) {
  if (!LEVELS[lvl]) return;
  level = lvl;
  try { localStorage.setItem("panelSpinLevel", lvl); } catch (e) {}
  best = loadBest();
  sizePanel();
  clampPanel();
  levelButtons.forEach(b => b.setAttribute("aria-checked", String(b.dataset.level === lvl)));
  board.mine = -1;
  fetchScores();
}

function stepLevel(step) {
  const i = LEVEL_ORDER.indexOf(level);
  setLevel(LEVEL_ORDER[Math.max(0, Math.min(LEVEL_ORDER.length - 1, i + step))]);
}

levelButtons.forEach(b => b.addEventListener("click", () => {
  // Tapping a level picks it and starts (after the short game-over pause).
  if (b.dataset.level !== level) setLevel(b.dataset.level);
  b.blur();
  begin();
}));

// ---------- Difficulty ----------
function difficulty() {
  return elapsed / (RAMP_TIME * LEVELS[level].ramp); // 0 at start, 1 at RAMP_TIME, keeps growing
}

function rockSpeed() {
  const d = difficulty();
  const m = LEVELS[level].speed;
  return H * m * Math.min(SPEED_CEIL, SPEED_START + (SPEED_AT_RAMP - SPEED_START) * d);
}

function spawnInterval() {
  // Spawn *rate* grows linearly, so the gap shrinks smoothly toward the floor.
  const rateGrowth = SPAWN_START / SPAWN_AT_RAMP - 1;
  return LEVELS[level].gap * Math.max(SPAWN_FLOOR, SPAWN_START / (1 + rateGrowth * difficulty()));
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
  const target = state === "playing" ? rockSpeed() * rushScale : state === "ready" ? H * SPEED_START * 0.5 : 0;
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

const DIAMOND = [0, 1, 2, 3].map(i => ({ a: (i * Math.PI) / 2, r: 1 }));
// Shields are an octagon (near-round), so they stand out from the green diamonds.
const OCTAGON = [0, 1, 2, 3, 4, 5, 6, 7].map(i => ({ a: (i * Math.PI) / 4, r: 1 }));
// Bombs are a spiky star.
const STAR = Array.from({ length: 12 }, (_, i) => ({ a: (i * Math.PI) / 6, r: i % 2 ? 0.45 : 1 }));
const SHAPES = { shield: OCTAGON, bomb: STAR };

function spawnObject() {
  const roll = Math.random();
  const { green, shield, bomb } = LEVELS[level];
  if (roll < shield) return spawnPowerUp("green", "shield");
  if (roll < shield + bomb) return spawnPowerUp("green", "bomb");
  const special = shield + bomb;
  const kind = roll < special + green ? "green"
    : roll < special + green + POWER.purpleChance ? "purple" : "rock";
  if (kind !== "rock") return spawnPowerUp(kind);
  const sizeClass = Math.floor(Math.random() * ROCK_SIZES.length); // 0 = small
  const size = unit * ROCK_SIZES[sizeClass] * (0.9 + Math.random() * 0.2);
  const reach = panel.length / 2 + size;
  // Bigger rocks drift a little slower.
  const sizeFactor = 1.15 - (size / unit) * 4;
  const speed = rockSpeed() * (0.8 + Math.random() * 0.4) * sizeFactor;
  // Half the rocks are aimed at the panel's current height, the rest anywhere on screen.
  const y = Math.random() < 0.5
    ? panel.y + (Math.random() * 2 - 1) * reach
    : size + Math.random() * (H - size * 2);
  objects.push({
    kind: "rock",
    sizeClass,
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

function spawnPowerUp(kind, effect) {
  // A spinning diamond (octagon for shields, star for bombs), aimed through the panel's height half the time.
  const size = unit * (SHAPES[effect] ? 0.036 : 0.032);
  const reach = panel.length / 2 + size;
  const y = Math.random() < 0.5
    ? panel.y + (Math.random() * 2 - 1) * reach
    : size + Math.random() * (H - size * 2);
  objects.push({
    kind,
    effect,
    outline: SHAPES[effect] || DIAMOND,
    x: W + size * 2,
    y,
    vx: -rockSpeed() * (0.85 + Math.random() * 0.3),
    vy: 0,
    size,
    rot: 0,
    rotSpeed: 2.5,
  });
}

function collect(o) {
  let effect;
  if (o.effect) effect = o.effect;
  else if (o.kind === "purple") effect = ["grow", "rush", "reverse"][Math.floor(Math.random() * 3)];
  else effect = Math.random() < 0.5 ? "shrink" : "slow";
  if (effect === "bomb") {
    detonate();
  } else if (effect === "shield") {
    effects.shield = Math.min(POWER.shieldMax, effects.shield + POWER.shieldDuration);
  } else {
    if (effect in stacks) stacks[effect]++;
    effects[effect] = POWER.duration;
  }
  const info = EFFECTS.find(e => e.key === effect);
  popups.push({ text: effectLabel(info), x: o.x, y: o.y, life: 1.2, color: info.color });
  burst(o, info.color);
}

function detonate() {
  // Bomb: every rock on screen blows up, +1 each.
  for (const r of objects) {
    if (r.dead || r.kind !== "rock") continue;
    burst(r, COLORS.green);
    r.dead = true;
    score++;
    plusOne(r.x, r.y, COLORS.green);
  }
  flash = 0.35;
}

function effectLabel(e) {
  const n = stacks[e.key] || 0;
  return n > 1 ? `${e.label} x${n}` : e.label;
}

function shrinkFactor() {
  if (effects.shrink <= 0) return 1;
  return Math.max(POWER.shrinkMin, POWER.shrink * POWER.shrinkStack ** (stacks.shrink - 1));
}

function slowFactor() {
  if (effects.slow <= 0) return 1;
  return Math.max(POWER.slowMin, POWER.slow * POWER.slowStack ** (stacks.slow - 1));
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
  // Spin meter: boost (space) and brake (Shift) both drain it at the same rate.
  // It only refills as rocks leave the screen on the left (see below). Running
  // dry locks it until it refills to BOOST_UNLOCK. Brake wins if both are held.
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
  }
  const targetSpin = (braking ? 0 : boosting ? BOOST_SPIN : SPIN) * slowFactor() * (effects.reverse > 0 ? -1 : 1);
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
  meterFlash = Math.max(0, meterFlash - dt);
  flash = Math.max(0, flash - dt);
  for (const p of popups) {
    p.y -= unit * 0.08 * dt;
    p.life -= dt;
  }
  popups = popups.filter(p => p.life > 0);
  updateStars(dt);

  if (state !== "playing") return;

  // Power-up timers, and ease the panel's length toward its current size.
  for (const k in effects) effects[k] = Math.max(0, effects[k] - dt);
  for (const k in stacks) if (effects[k] <= 0) stacks[k] = 0; // timer ran out: stack ends
  const targetScale = shrinkFactor() * (effects.grow > 0 ? POWER.grow : 1);
  panel.scale += (targetScale - panel.scale) * Math.min(1, 6 * dt);
  panel.length = panel.baseLength * panel.scale;
  rushScale += ((effects.rush > 0 ? POWER.rush : 1) - rushScale) * Math.min(1, 4 * dt);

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
    o.x += o.vx * dt * rushScale;
    o.y += o.vy * dt * rushScale;
    o.rot += o.rotSpeed * dt;
  }
  if (LEVELS[level].bounce) bounceRocks();
  for (const o of objects) {
    if (o.dead || !hitsPanel(o)) continue;
    if (o.kind !== "rock") {
      collect(o);
      o.dead = true;
    } else if (effects.shield > 0) {
      // Shielded: the rock shatters instead. Small rocks are worth more.
      burst(o, COLORS.green);
      o.dead = true;
      const pts = o.sizeClass === 0 ? POWER.shieldSmall : POWER.shieldBig;
      score += pts;
      plusOne(o.x, o.y - o.size * 1.5, COLORS.green, pts); // just above, clear of the panel
    } else {
      gameOver(o);
      return;
    }
  }

  // Rocks that make it off the left edge score a point; power-ups don't.
  // (On Hard, a rock knocked off the top or bottom counts too.)
  const gone = o => o.x <= -o.size * 2 || o.y <= -o.size * 2 || o.y >= H + o.size * 2;
  // A rock knocked back out on the right just disappears, no point.
  const lost = o => o.vx > 0 && o.x >= W + o.size * 6;
  // Each one also refills the spin meter a little.
  for (const o of objects) {
    if (o.dead || o.kind !== "rock" || !gone(o)) continue;
    score++;
    refillMeter();
    // Show it just inside the left edge, at the height the rock left.
    // Show it just inside the edge it left by, at the place it left.
    const px = Math.max(unit * 0.04, Math.min(W - unit * 0.04, o.x));
    plusOne(px, Math.max(unit * 0.08, Math.min(H - unit * 0.12, o.y)), COLORS.line);
  }
  objects = objects.filter(o => !o.dead && !gone(o) && !lost(o));
}

// Hard only: rocks that touch bounce apart. Each is treated as a circle;
// heavier (bigger) rocks push lighter ones further.
const BOUNCE_RADIUS = 0.85;   // circle radius as a fraction of rock size
const BOUNCE_RESTITUTION = 0.9;
function bounceRocks() {
  const rocks = objects.filter(o => o.kind === "rock" && !o.dead);
  for (let i = 0; i < rocks.length; i++) {
    for (let j = i + 1; j < rocks.length; j++) {
      const a = rocks[i], b = rocks[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const minDist = (a.size + b.size) * BOUNCE_RADIUS;
      const d2 = dx * dx + dy * dy;
      if (d2 >= minDist * minDist) continue;
      const dist = Math.sqrt(d2) || 0.001;
      const nx = dx / dist, ny = dy / dist;
      const ma = a.size * a.size, mb = b.size * b.size;
      // Separate them so they no longer overlap, split by mass.
      const push = minDist - dist;
      a.x -= nx * push * mb / (ma + mb);
      a.y -= ny * push * mb / (ma + mb);
      b.x += nx * push * ma / (ma + mb);
      b.y += ny * push * ma / (ma + mb);
      // Only bounce if they're moving towards each other.
      const closing = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (closing >= 0) continue;
      const impulse = (-(1 + BOUNCE_RESTITUTION) * closing) / (1 / ma + 1 / mb);
      a.vx -= (impulse / ma) * nx;
      a.vy -= (impulse / ma) * ny;
      b.vx += (impulse / mb) * nx;
      b.vy += (impulse / mb) * ny;
      // A little extra tumble from the knock.
      a.rotSpeed += (Math.random() - 0.5) * 2;
      b.rotSpeed += (Math.random() - 0.5) * 2;
    }
  }
}

function refillMeter() {
  boost = Math.min(1, boost + BOOST_PER_ROCK);
  if (boostLocked && boost >= BOOST_UNLOCK) boostLocked = false;
  meterFlash = 0.25; // brief highlight on the meter
}

function gameOver(o) {
  state = "over";
  hitObject = o;
  overAt = performance.now();
  burst(o);
  if (score > best) {
    best = score;
    try { localStorage.setItem(storeKey("panelSpinBest"), String(best)); } catch (e) {}
  }
  board.mine = -1;
  if (qualifies(score)) openEntry();
}

// ---------- Leaderboard ----------
function loadLocalScores(lvl = level) {
  try { return JSON.parse(localStorage.getItem(storeKey("panelSpinScores", lvl))) || []; } catch (e) { return []; }
}

function cleanScores(list) {
  // Scores come from a shared sheet: keep only well-formed rows.
  return (Array.isArray(list) ? list : [])
    .map(r => ({ initials: String(r.initials || "").toUpperCase(), score: Math.floor(Number(r.score)) }))
    .filter(r => /^[A-Z]{3}$/.test(r.initials) && Number.isFinite(r.score) && r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_N);
}

// Whether the sheet's script keeps a table per level (it says which level it
// answered for). An older script returns one shared list with no level: then
// only Medium uses the sheet, and Easy / Hard keep their scores on this device,
// so they don't get mixed in. null = not heard back yet.
let sheetHasLevels = null;
const usesSheet = lvl => SCORES_URL && (lvl === "medium" || sheetHasLevels === true);

async function loadLevelScores(lvl) {
  // One level's top 10: from the sheet, or this device if there's no sheet / it can't be reached.
  let result;
  if (!SCORES_URL) {
    result = { scores: cleanScores(loadLocalScores(lvl)), status: "local" };
  } else {
    try {
      const res = await fetch(`${SCORES_URL}?difficulty=${lvl}`);
      const data = await res.json();
      sheetHasLevels = data.difficulty === lvl;
      result = usesSheet(lvl)
        ? { scores: cleanScores(data.scores), status: "online" }
        : { scores: cleanScores(loadLocalScores(lvl)), status: "local" };
    } catch (e) {
      result = { scores: cleanScores(loadLocalScores(lvl)), status: "offline" };
    }
  }
  titleBoards[lvl] = result;
  return result;
}

async function fetchScores() {
  const lvl = level;
  board.level = lvl;
  board.status = SCORES_URL ? "loading" : "local";
  board.scores = [];
  const { scores, status } = await loadLevelScores(lvl);
  if (lvl !== level) return; // the player switched level while this was loading
  board.scores = scores;
  board.status = status;
}

async function submitScore(initials, value) {
  const lvl = level;
  // Always keep a copy on this device, so nothing is lost if the sheet is unreachable.
  const local = cleanScores([...loadLocalScores(lvl), { initials, score: value }]);
  try { localStorage.setItem(storeKey("panelSpinScores", lvl), JSON.stringify(local)); } catch (e) {}

  if (!usesSheet(lvl)) {
    board.scores = local;
    board.status = "local";
  } else {
    board.status = "saving";
    try {
      // text/plain keeps this a "simple" request, so Apps Script needs no CORS preflight.
      const res = await fetch(SCORES_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ initials, score: value, difficulty: lvl }),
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
  titleBoards[lvl] = { scores: board.scores, status: board.status };
}

function qualifies(value) {
  if (value <= 0) return false;
  // Still loading: judge by what we had before, or offer it if we've nothing yet.
  const s = board.status === "loading" ? titleBoards[level]?.scores : board.scores;
  if (!s) return true;
  return s.length < TOP_N || value > s[s.length - 1].score;
}

// ---------- Initials entry ----------
function openEntry() {
  entry = true;
  releaseInput();
  let last = "";
  try { last = localStorage.getItem("panelSpinInitials") || ""; } catch (e) {}
  entryInput.value = last;
  entryScore.textContent = `${score} · ${LEVELS[level].label}`;
  entryForm.hidden = false;
  // Desktop: ready to type. Phones only open the keyboard from a tap on the field.
  entryInput.focus({ preventScroll: true });
  entryInput.select();
}

entryInput.addEventListener("input", () => {
  // Letters only, upper case, at most 3.
  const v = entryInput.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
  if (v !== entryInput.value) entryInput.value = v;
  entryForm.classList.remove("short");
});
entryInput.addEventListener("focus", () => entryInput.select());
entryInput.addEventListener("keydown", e => {
  if (e.key === "Escape") { e.preventDefault(); closeEntry(); }
});
entrySkip.addEventListener("click", () => closeEntry());

function closeEntry() {
  entryInput.blur(); // closes the phone keyboard
  entryForm.hidden = true;
  entryForm.classList.remove("short");
  entry = false;
  overAt = performance.now(); // short pause before space/tap can restart
}

entryForm.addEventListener("submit", e => {
  e.preventDefault();
  const initials = entryInput.value;
  if (!/^[A-Z]{3}$/.test(initials)) {
    entryForm.classList.add("short"); // shows the "3 letters" hint
    // Back to the field with the cursor at the end, so typing adds to what's there.
    entryInput.focus();
    const n = entryInput.value.length;
    entryInput.setSelectionRange(n, n);
    return;
  }
  try { localStorage.setItem("panelSpinInitials", initials); } catch (e) {}
  closeEntry();
  submitScore(initials, score);
});

// ---------- Draw ----------
function burst(o, color = COLORS.line) {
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
      color,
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
  // Green while shielded, blinking in its last second.
  const shielded = effects.shield > 0 && (effects.shield > 1 || Math.floor(effects.shield * 8) % 2 === 0);
  stroke(shielded ? COLORS.green : COLORS.line);
  if (shielded) {
    ctx.beginPath();
    const pad = panel.thickness * 0.9;
    ctx.rect(-panel.length / 2 - pad, -panel.thickness / 2 - pad, panel.length + pad * 2, panel.thickness + pad * 2);
    ctx.globalAlpha = 0.4;
    stroke(COLORS.green);
  }
  ctx.restore();

  ctx.beginPath();
  ctx.arc(panel.x, panel.y, panel.thickness * 0.25, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.line;
  ctx.fill();
}

function drawObject(o) {
  if (o.hidden) return;
  const color = o.kind === "green" ? COLORS.green : o.kind === "purple" ? COLORS.purple : COLORS.line;
  const outline = pts => {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
    ctx.closePath();
    stroke(color);
  };
  outline(polygonOf(o));
  // Power-ups get a smaller diamond inside, so they read differently from rocks.
  if (o.kind !== "rock") outline(polygonOf({ ...o, size: o.size * 0.45 }));
}

function plusOne(x, y, color, n = 1) {
  popups.push({ text: `+${n}`, x, y, life: 0.9, color });
}

function drawPopups() {
  for (const p of popups) {
    ctx.globalAlpha = Math.min(1, p.life);
    text(p.text, p.x, p.y, Math.max(13, unit * 0.022), p.color);
  }
  ctx.globalAlpha = 1;
}

function drawEffects(pad, s) {
  // Active power-ups, bottom-right, with seconds left.
  const fs = Math.max(13, s * 0.55);
  let y = H - pad;
  for (const e of EFFECTS) {
    if (!(effects[e.key] > 0)) continue; // also skips the bomb, which has no timer
    text(`${effectLabel(e)} ${Math.ceil(effects[e.key])}`, W - pad, y, fs, e.color, "right");
    y -= fs * 1.5;
  }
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
    stroke(d.color);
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
  if (meterFlash > 0) {
    // A rock just refilled it: a fading outline around the bar.
    ctx.globalAlpha = meterFlash / 0.25;
    ctx.beginPath();
    ctx.rect(x - 3, y - 3, w + 6, h + 6);
    stroke(COLORS.line);
    ctx.globalAlpha = 1;
  }
}

function drawHud() {
  const pad = unit * 0.04;
  const s = Math.max(18, unit * 0.035);
  text(String(score), pad, pad, s * 1.4, COLORS.text, "left");
  text(`${LEVELS[level].label}  BEST ${best}`, W - pad, pad, s * 0.8, COLORS.dim, "right");
  drawBoostMeter(pad, s);
  if (state === "playing") drawEffects(pad, s);

  // Messages sit near the top so they don't cover the panel.
  const cx = W / 2, cy = H * 0.18;
  if (state === "ready") {
    text("PANEL SPIN", cx, cy, s * 1.6);
    text("DON'T LET THE PANEL TOUCH ANYTHING", cx, cy + s * 1.8, s * 0.6, COLORS.dim);
    text("ARROWS / WASD OR DRAG TO MOVE", cx, cy + s * 2.8, s * 0.6, COLORS.dim);
    text("HOLD SPACE TO SPIN FASTER, SHIFT TO STOP", cx, cy + s * 3.8, s * 0.6, COLORS.dim);
    drawLegend(cx, cy + s * 4.8, s);
    placePicker(cy + s * 6.6);
    drawTitleBoards(s);
  } else if (state === "over" && entry) {
    // The initials form (HTML) covers the top; just keep the table visible.
    drawBoard(s);
  } else if (state === "over") {
    text("GAME OVER", cx, cy, s * 1.6, COLORS.hit);
    text(`SCORE ${score}   BEST ${best}`, cx, cy + s * 1.8, s * 0.7);
    text("SPACE OR TAP TO PLAY AGAIN", cx, cy + s * 2.8, s * 0.6, COLORS.dim);
    placePicker(cy + s * 3.8);
    drawBoard(s);
  }
  // The picker shows on the title and game-over screens, not in play or name entry.
  const showPicker = state === "ready" || (state === "over" && !entry);
  if (picker.hidden === showPicker) picker.hidden = !showPicker;
}

function drawLegend(cx, y, s) {
  // Two lines: the green (good) pick-ups, then the purple (bad) ones.
  const fs = s * 0.6;
  text("\u25C6 SHRINK / SLOW   \u25CB SHIELD   \u2733 BOMB", cx, y, fs, COLORS.green);
  text("\u25C6 GROW / FAST ROCKS / REVERSE SPIN", cx, y + fs * 1.4, fs, COLORS.purple);
}

let pickerTop = -1;
function placePicker(y) {
  const top = Math.round(y);
  if (top !== pickerTop) {
    picker.style.top = `${top}px`;
    pickerTop = top;
  }
}

function drawTitleBoards(s) {
  // Title screen: Easy, Medium and Hard top 10s side by side under the level picker,
  // on a dark backing so the spinning panel behind doesn't get in the way.
  const fs = Math.max(12, s * 0.55), row = fs * 1.55;
  const pickerBottom = picker.hidden ? H * 0.45 : picker.offsetTop + picker.offsetHeight;
  const top = pickerBottom + s * 0.9;
  const colW = Math.min((W - 24) / 3, fs * 11);
  const left = W / 2 - (colW * 3) / 2;
  const height = row * (TOP_N + 2.4);

  ctx.fillStyle = "rgba(0, 0, 0, 0.82)";
  ctx.fillRect(left - 8, top - row * 0.8, colW * 3 + 16, height + row * 0.6);

  text("TOP 10", W / 2, top, fs * 1.1);
  LEVEL_ORDER.forEach((lvl, i) => {
    const x0 = left + i * colW;
    const current = lvl === level;
    const color = current ? COLORS.text : COLORS.dim;
    const b = titleBoards[lvl];
    let y = top + row * 1.4;
    text(LEVELS[lvl].label, x0 + colW / 2, y, fs, color);
    if (current) {
      // Underline the level that's selected in the picker.
      ctx.beginPath();
      ctx.moveTo(x0 + colW * 0.25, y + fs * 0.75);
      ctx.lineTo(x0 + colW * 0.75, y + fs * 0.75);
      stroke(COLORS.text);
    }
    y += row * 1.2;
    if (b.status === "loading") { text("LOADING...", x0 + colW / 2, y, fs * 0.85, COLORS.dim); return; }
    // Always ten numbered slots; ones nobody has filled yet stay blank.
    for (let k = 0; k < TOP_N; k++) {
      const yy = y + k * row;
      const r = b.scores[k];
      text(`${k + 1}.`, x0 + colW * 0.24, yy, fs, color, "right");
      if (!r) continue;
      text(r.initials, x0 + colW * 0.3, yy, fs, color, "left");
      text(String(r.score), x0 + colW * 0.9, yy, fs, color, "right");
    }
  });
  const offline = LEVEL_ORDER.some(l => titleBoards[l].status === "offline");
  if (offline) text("OFFLINE - SHOWING THIS DEVICE", W / 2, top + height - row * 0.2, fs * 0.75, COLORS.dim);
}

function drawBoard(s) {
  // Top-10 table, kept clear of the panel's starting spot: right of centre on
  // wide screens, below the panel on narrow (phone) screens.
  const narrow = W < 600;
  const x = narrow ? W / 2 : W * 0.75;
  // On wide screens, start below the difficulty picker when it's showing.
  const pickerBottom = picker.hidden ? 0 : picker.offsetTop + picker.offsetHeight;
  let y = narrow
    ? H / 2 + panel.baseLength / 2 + s * 1.5
    : Math.max(H * 0.18 + s * 5.4, pickerBottom + s * 1.2);
  const fs = Math.max(13, s * 0.6), row = fs * 1.6;
  const note = {
    local: "ON THIS DEVICE",
    loading: "LOADING...",
    saving: "SAVING...",
    offline: "OFFLINE - ON THIS DEVICE",
    online: "",
  }[board.status];
  text(`TOP 10  ${LEVELS[board.level].label}`, x, y, s * 0.8);
  if (note) text(note, x, y + row, fs * 0.75, COLORS.dim);
  y += row * (note ? 2.2 : 1.6);
  if (board.status === "loading") return;
  // Always ten numbered slots; ones nobody has filled yet stay blank
  // (padded to the same width so the numbers line up).
  for (let i = 0; i < TOP_N; i++) {
    const r = board.scores[i];
    const mine = i === board.mine;
    const line = r
      ? `${String(i + 1).padStart(2, " ")}. ${r.initials}  ${String(r.score).padStart(5, " ")}`
      : `${String(i + 1).padStart(2, " ")}.           `;
    text(mine ? `> ${line} <` : line, x, y + i * row, fs, mine ? COLORS.text : COLORS.dim);
  }
}

function draw() {
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);
  if (flash > 0) {
    // Bomb: a quick green wash over the screen.
    ctx.globalAlpha = (flash / 0.35) * 0.25;
    ctx.fillStyle = COLORS.green;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }
  drawStars();
  objects.forEach(drawObject);
  drawDebris();
  drawPanel();
  drawPopups();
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
setLevel(level); // marks the saved level and loads its scores
LEVEL_ORDER.filter(l => l !== level).forEach(loadLevelScores); // the other two, for the title screen
requestAnimationFrame(frame);
