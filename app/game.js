// Rock paper scissors with George. Start, while he copies you: open and close your hand three times, or pump your
// fist (arm up and down, fist closed) three times; whichever is seen first (or the button / G). He counts "Rock… Paper… Scissors…" pumping his fist, and at "Shoot!" picks his throw at
// random (so he can't see yours first); the page reads your throw from the camera right after.
const $ = (id) => document.getElementById(id);
const THROWS = { rock: { pose: "fist", icon: "✊", name: "Rock" }, paper: { pose: "open", icon: "✋", name: "Paper" },
  scissors: { pose: "peace", icon: "✌️", name: "Scissors" } };
const BEAT = 650; // ms between "Rock", "Paper", "Scissors", "Shoot"
const READ_FROM = 200, READ_TO = 1100; // after "Shoot": when your throw is read

let on = false;
let cooldownUntil = 0;
let reading = null; // your shapes seen while reading the throw
const score = { you: 0, george: 0, last: 0 };
let timers = [];

// fist pumps: the hand's height in the picture while it is a fist; a pump is a turn at the bottom after it
// went down, and then back up, by at least half a palm. Three within 4 s start a round.
const PUMPS = 3, WINDOW = 4000, AMOUNT = 0.45; // AMOUNT: in palm lengths
let pump = { dir: "down", ext: null, bottoms: [], lastFist: 0 };
const resetPump = () => { pump = { dir: "down", ext: null, bottoms: [], lastFist: 0 }; shapes = []; lastCls = null; };

// open-close: changes of your hand's shape; three fist -> open (or open -> fist) within 4.5 s start a round
let shapes = [];
let lastCls = null;
function openClose(cls, now) {
  if (!cls || cls === lastCls) return false;
  lastCls = cls;
  shapes = shapes.filter((h) => now - h.t < 4500).concat({ cls, t: now });
  let toOpen = 0, toFist = 0;
  for (let i = 1; i < shapes.length; i++) {
    if (shapes[i - 1].cls === "rock" && shapes[i].cls === "paper") toOpen++;
    if (shapes[i - 1].cls === "paper" && shapes[i].cls === "rock") toFist++;
  }
  return toOpen >= 3 || toFist >= 3;
}

export const gameOn = () => on;

export function onPose(cls, now, lm) {
  if (reading && cls) reading.push(cls);
  if (on || now < cooldownUntil || !lm) return;
  if (openClose(cls, now)) { resetPump(); startGame(); return; }
  if (cls !== "rock") {
    if (now - pump.lastFist > 500) resetPump(); // a short miss mid-pump is fine
    return;
  }
  pump.lastFist = now;
  const y = (lm[0].y + lm[9].y) / 2; // between wrist and middle knuckle; grows downwards
  const palm = Math.hypot((lm[0].x - lm[9].x) * 4 / 3, lm[0].y - lm[9].y) || 0.1;
  const need = AMOUNT * palm;
  if (!pump.ext) { pump.ext = y; return; }
  if (pump.dir === "down") {
    if (y > pump.ext) pump.ext = y;
    else if (pump.ext - y > need) { // came back up from a low point: one pump
      pump.bottoms = pump.bottoms.filter((t) => now - t < WINDOW).concat(now);
      pump.dir = "up";
      pump.ext = y;
      if (pump.bottoms.length >= PUMPS) { resetPump(); startGame(); }
    }
  } else {
    if (y < pump.ext) pump.ext = y;
    else if (y - pump.ext > need) { pump.dir = "down"; pump.ext = y; }
  }
}

function gesture(name, speed) {
  fetch("/api/gesture", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, speed, activity: "rps" }) }).catch(() => {});
}

function say(big, small = "", pop = true) {
  $("game").hidden = false;
  const b = $("gbig");
  b.textContent = big;
  $("gsmall").textContent = small;
  if (pop) { b.classList.remove("pop"); void b.offsetWidth; b.classList.add("pop"); }
}

const at = (ms, fn) => timers.push(setTimeout(fn, ms));
const scoreLine = () => `You ${score.you} · George ${score.george}`;

export function startGame() {
  if (on) return;
  on = true;
  resetPump();
  timers.forEach(clearTimeout);
  timers = [];
  if (performance.now() - score.last > 180000) { score.you = 0; score.george = 0; } // a new game after 3 idle minutes
  ["Rock…", "Paper…", "Scissors…"].forEach((word, i) => {
    at(i * BEAT, () => { say(word, scoreLine()); gesture("fist", 2000); });
    at(i * BEAT + BEAT / 2, () => gesture("open", 2000));
  });
  const shoot = 3 * BEAT;
  let mine;
  at(shoot, () => {
    mine = Object.keys(THROWS)[Math.floor(Math.random() * 3)];
    gesture(THROWS[mine].pose, 2500);
    say("Shoot!", scoreLine());
  });
  at(shoot + READ_FROM, () => (reading = []));
  at(shoot + READ_TO, () => {
    const seen = reading || [];
    reading = null;
    const counts = {};
    seen.forEach((c, i) => (counts[c] = (counts[c] || 0) + 1 + i / 4)); // later frames count more: the pump's fist fades out
    const yours = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
    let big, small;
    if (!yours) {
      big = `${THROWS[mine].icon} …?`;
      small = "I didn't see your throw. Open and close your hand 3 times to try again";
    } else {
      const beats = { rock: "scissors", paper: "rock", scissors: "paper" };
      const r = yours === mine ? "draw" : beats[yours] === mine ? "you" : "george";
      if (r === "you") score.you++;
      if (r === "george") score.george++;
      score.last = performance.now();
      big = `${THROWS[yours].icon} vs ${THROWS[mine].icon}  ${r === "you" ? "You win!" : r === "george" ? "George wins!" : "Draw!"}`;
      small = `${THROWS[yours].name} vs ${THROWS[mine].name} · ${scoreLine()}`;
    }
    say(big, small);
  });
  at(shoot + READ_TO + 2800, () => {
    on = false; // back to copying you
    cooldownUntil = performance.now() + 1500;
    resetPump();
    $("gsmall").textContent = `${scoreLine()} · open and close 3 times (or pump your fist) for another round`;
  });
  at(shoot + READ_TO + 7000, () => { if (!on) $("game").hidden = true; });
}
