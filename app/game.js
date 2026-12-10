// Rock paper scissors with George. Start, while he copies you: open and close your hand three times, or pump your
// fist (arm up and down, fist closed) three times; whichever is seen first (or the button / G). He counts "Rock… Paper… Scissors…" pumping his fist, and at "Shoot!" picks his throw at
// random (so he can't see yours first); the page reads your throw from the camera right after.
// A count-in a child can follow: "Get ready", then 3 (Rock) · 2 (Paper) · 1 (Scissors) · Shoot!, each with a beep,
// and the result with a little tune and spoken out loud (sound can be switched off; remembered in this browser).
// The website uses the same game: configure() swaps the robot for its 3D hand.
const $ = (id) => document.getElementById(id);
const THROWS = { rock: { pose: "fist", icon: "✊", name: "Rock" }, paper: { pose: "open", icon: "✋", name: "Paper" },
  scissors: { pose: "peace", icon: "✌️", name: "Scissors" } };
const BEAT = 800; // ms between "Get ready", 3, 2, 1, "Shoot"
const READ_FROM = 200, READ_TO = 1300; // after "Shoot": when your throw is read

const opts = { gesture: robotGesture };
export function configure(o) { Object.assign(opts, o); }

// ---- sound: little beeps made in the browser (no files), the result spoken ----
let ac = null;
let soundOn = localStorage.getItem("rps-sound") !== "off";
export const soundIsOn = () => soundOn;
export function setSound(v) { soundOn = v; localStorage.setItem("rps-sound", v ? "on" : "off"); if (v) unlockSound(); }
export function unlockSound() { // browsers only allow sound after a click or key press
  try {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === "suspended") ac.resume();
  } catch (e) { /* no sound then */ }
}
addEventListener("pointerdown", unlockSound);
addEventListener("keydown", unlockSound);
function tone(freq, dur, when = 0, type = "square", vol = 0.1) {
  if (!soundOn || !ac) return;
  const t = ac.currentTime + when, o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ac.destination);
  o.start(t); o.stop(t + dur + 0.02);
}
const SOUND = {
  ready: () => { tone(523, 0.09); tone(784, 0.12, 0.1); },
  tick: () => tone(660, 0.13, 0, "square", 0.09),
  shoot: () => { tone(1046, 0.3, 0, "square", 0.11); tone(1318, 0.3, 0, "triangle", 0.06); },
  you: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, i === 3 ? 0.35 : 0.14, i * 0.11, "triangle", 0.14)),
  george: () => [392, 330, 262].forEach((f, i) => tone(f, i === 2 ? 0.4 : 0.2, i * 0.18, "sawtooth", 0.06)),
  draw: () => { tone(440, 0.14, 0, "triangle", 0.12); tone(440, 0.14, 0.2, "triangle", 0.12); },
  missed: () => tone(220, 0.3, 0, "triangle", 0.1),
};
function speak(text) {
  if (!soundOn || !window.speechSynthesis) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-GB"; u.rate = 1.05; u.pitch = 1.1;
    speechSynthesis.speak(u);
  } catch (e) { /* fine without */ }
}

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

function robotGesture(name, speed) {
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
  const gesture = (name, speed) => opts.gesture(name, speed);
  say("Get ready…", scoreLine());
  SOUND.ready();
  ["Rock…", "Paper…", "Scissors…"].forEach((word, i) => {
    at((i + 1) * BEAT, () => { say(String(3 - i), word); SOUND.tick(); gesture("fist", 2000); });
    at((i + 1) * BEAT + BEAT / 2, () => gesture("open", 2000));
  });
  const shoot = 4 * BEAT;
  let mine;
  at(shoot, () => {
    mine = Object.keys(THROWS)[Math.floor(Math.random() * 3)];
    gesture(THROWS[mine].pose, 2500);
    say("Shoot!", "Show me your hand!");
    SOUND.shoot();
  });
  at(shoot + READ_FROM, () => (reading = []));
  const late = { left: 8 }; // nothing seen yet (a slow camera, a late hand): keep looking, up to 1.6 s more
  const result = () => {
    if (reading && !reading.length && late.left-- > 0) return at(200, result);
    const seen = reading || [];
    reading = null;
    const counts = {};
    seen.forEach((c, i) => (counts[c] = (counts[c] || 0) + 1 + i / 4)); // later frames count more: the pump's fist fades out
    const yours = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
    let big, small;
    if (!yours) {
      big = `${THROWS[mine].icon} …?`;
      small = "I didn't see your throw. Open and close your hand 3 times to try again";
      SOUND.missed();
      speak("I didn't see your hand. Try again!");
    } else {
      const beats = { rock: "scissors", paper: "rock", scissors: "paper" };
      const r = yours === mine ? "draw" : beats[yours] === mine ? "you" : "george";
      if (r === "you") score.you++;
      if (r === "george") score.george++;
      score.last = performance.now();
      big = `${THROWS[yours].icon} vs ${THROWS[mine].icon}  ${r === "you" ? "You win!" : r === "george" ? "George wins!" : "Draw!"}`;
      small = `${THROWS[yours].name} vs ${THROWS[mine].name} · ${scoreLine()}`;
      SOUND[r]();
      const how = yours === mine ? "" : r === "you" ? ` ${THROWS[yours].name} beats ${THROWS[mine].name}.` : ` ${THROWS[mine].name} beats ${THROWS[yours].name}.`;
      at(r === "you" ? 600 : 500, () => speak(`${r === "you" ? "You win!" : r === "george" ? "George wins!" : "Draw!"}${how}`));
    }
    say(big, small);
    at(2800, done);
    at(7000, () => { if (!on) $("game").hidden = true; });
  };
  at(shoot + READ_TO, result);
  const done = () => {
    on = false; // back to copying you
    cooldownUntil = performance.now() + 1500;
    resetPump();
    $("gsmall").textContent = `${scoreLine()} · open and close 3 times (or pump your fist) for another round`;
  };
}
