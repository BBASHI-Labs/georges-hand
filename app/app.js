// AmazingHand control page: moves, sliders, a 3D hand that mirrors the real one, and webcam copying.
import { createHand } from "./hand3d.js";
import { startCam, stopCam } from "./webcam.js";
import { onPose, startGame, gameOn, soundIsOn, setSound } from "./game.js";

const NAMES = ["index", "middle", "ring", "thumb"];
const LABEL = { index: "Index", middle: "Middle", ring: "Ring", thumb: "Thumb" };
const POSES = ["open", "fist", "peace", "point", "spread", "together", "perfect", "three"];
const $ = (id) => document.getElementById(id);

let state = null;
let limits = { max_flex: { index: 90, middle: 90, ring: 70, thumb: 24 }, min_flex: -45, max_abd: 50 };

// ---------- talking to the hand ----------
async function post(path, body) {
  try {
    await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  } catch (e) { /* the status pill shows it */ }
  poll();
}

async function poll() {
  try {
    const r = await fetch("/api/state", { cache: "no-store" });
    state = await r.json();
    limits = state.limits;
    render();
  } catch (e) {
    state = null;
    $("dot").className = "dot";
    $("status").textContent = poweredOff ? "Pi shut down" : "page server stopped";
  }
}
setInterval(poll, 250);

// ---------- buttons ----------
let built = false;
function buildButtons(gestures) {
  if (built) return;
  built = true;
  for (const g of gestures) {
    const b = document.createElement("button");
    b.textContent = g.label;
    b.dataset.id = g.id;
    b.onclick = () => { stopCam(); post("/api/gesture", { name: g.id }); };
    (POSES.includes(g.id) ? $("poses") : $("shows")).appendChild(b);
  }
}
$("relax").onclick = () => { stopCam(); post("/api/relax"); };
document.addEventListener("keydown", (e) => { // G: a round of rock paper scissors (also in the show view)
  if (e.key.toLowerCase() === "g" && !document.body.classList.contains("locked") && !$("settings").open && !e.target.matches?.("input, textarea") && !e.metaKey && !e.ctrlKey) $("rpsbtn").click();
});
let poweredOff = false;
$("poweroff").onclick = async () => {
  if (!confirm("Shut down the Pi? The hand goes limp first. To start it again, unplug the Pi's power and plug it back in.")) return;
  stopCam();
  try {
    const r = await fetch("/api/poweroff", { method: "POST" });
    if (!r.ok) throw new Error((await r.json()).error || "refused");
    poweredOff = true;
    $("poweroff").hidden = true;
    $("offnote").hidden = false;
    $("offnote").textContent = "Shutting down… When the Pi's green light has stopped flickering (about 15 s), unplug the hand's 5 V supply, then the Pi.";
  } catch (e) {
    $("offnote").hidden = false;
    $("offnote").textContent = "Couldn't shut down: " + e.message;
  }
};

// ---------- sliders: bend and spread per finger ----------
const sliders = {};
let dragging = 0;
for (const f of NAMES) {
  const div = document.createElement("div");
  div.className = "finger";
  div.innerHTML = `<b>${LABEL[f]}</b>
    <label class="row">Bend <input type="range" step="1" data-k="flex"><output></output></label>
    <label class="row">Spread <input type="range" step="1" data-k="abd"><output></output></label>`;
  $("sliders").appendChild(div);
  const [flex, abd] = div.querySelectorAll("input");
  sliders[f] = { flex, abd };
  for (const el of [flex, abd]) {
    el.addEventListener("pointerdown", () => dragging++);
    el.addEventListener("pointerup", () => setTimeout(() => (dragging = Math.max(0, dragging - 1)), 400));
    el.addEventListener("input", () => { el.nextElementSibling.textContent = el.value + "°"; sendSliders(); });
  }
}
let sliderTimer = null;
function sendSliders() {
  if (sliderTimer) return;
  sliderTimer = setTimeout(() => {
    sliderTimer = null;
    stopCam();
    const fingers = {};
    for (const f of NAMES) fingers[f] = [+sliders[f].flex.value, +sliders[f].abd.value];
    post("/api/fingers", { fingers });
  }, 90);
}
function setSliderRanges() {
  for (const f of NAMES) {
    Object.assign(sliders[f].flex, { min: limits.min_flex, max: limits.max_flex[f] });
    Object.assign(sliders[f].abd, { min: -limits.max_abd, max: limits.max_abd });
  }
}

// ---------- status, activity, sliders follow the hand ----------
function pairs(arr) {
  // motor pairs -> per finger {flex, abd}
  const out = {};
  NAMES.forEach((f, i) => {
    const a = arr?.[2 * i], b = arr?.[2 * i + 1];
    out[f] = a == null || b == null ? null : { flex: (a - b) / 2, abd: (a + b) / 2 };
  });
  return out;
}

function render() {
  if (!state) return;
  buildButtons(state.gestures);
  $("poweroff").hidden = poweredOff || !state.can_poweroff;
  setSliderRanges();
  const dot = $("dot");
  if (state.fake) { dot.className = "dot warn"; $("status").textContent = "no hand (try-out mode)"; }
  else if (state.connected) { dot.className = "dot ok"; $("status").textContent = state.torque ? "hand connected · holding" : "hand connected · limp"; }
  else { dot.className = "dot"; $("status").textContent = "hand not found: USB plugged in?"; }

  const act = { limp: "Limp", sliders: "Moving with the sliders", "copying you": "Copying your hand", rps: "Playing rock paper scissors",
    "idle rest": "Resting: it was holding on with nobody using it", "too hot": "Let go: a motor got too hot" }[state.activity]
    || (state.gestures.find((g) => g.id === state.activity)?.label ?? state.activity);
  $("activity").textContent = [act, ...gripLook()].join(" · ");
  document.querySelectorAll("#moves button[data-id]").forEach((b) => b.classList.toggle("on", b.dataset.id === state.activity));
  showMeters();

  if (!dragging) {
    const t = pairs(state.wanted || state.targets); // what was asked for, not where it eased off to
    for (const f of NAMES) {
      if (!t[f]) continue;
      for (const k of ["flex", "abd"]) {
        const el = sliders[f][k];
        el.value = Math.round(t[f][k]);
        el.nextElementSibling.textContent = el.value + "°";
      }
    }
  }
}

// ---------- gentle grip: effort, heat, rest, power ----------
// The 3D hand shows it as soft glows, only where it happens: amber at a fingertip that squeezes, warm in the palm
// over a warm motor, cool blue there and at the knuckle of a finger resting to cool down. Returns words for the line
// under the hand.
const lower = (f) => LABEL[f].toLowerCase();
function fingerNums(f) {
  const i = NAMES.indexOf(f), two = (a) => [a?.[2 * i], a?.[2 * i + 1]].filter((v) => v != null);
  const load = two(state.load), temp = two(state.temp);
  return { load: load.length ? Math.max(...load) : null, temp: temp.length ? Math.max(...temp) : null };
}
function gripLook() {
  const words = [];
  if (!state?.grip || !state.load) return words;
  const g = state.grip;
  const want = pairs(state.wanted), pos = pairs(state.positions?.every((v) => v != null) ? state.positions : state.targets);
  let shown = false, holding = false;
  const eased = [], resting = [];
  for (const f of NAMES) {
    const n = fingerNums(f);
    const rest = state.resting.includes(f) ? 1 : 0;
    const effort = state.torque && !rest && n.load != null ? Math.min(1.2, n.load / g.limit) : 0;
    const heat = n.temp == null ? 0 : Math.max(0, Math.min(1, (n.temp - 35) / (g.hot - 35)));
    view.setLook(f, { effort, heat, rest });
    const stopped = state.torque && !rest && want[f] && pos[f] && want[f].flex - pos[f].flex > 8;
    shown ||= effort > 0.9 || heat > 0.35 || rest;
    holding ||= stopped;
    if (rest) resting.push(lower(f));
    else if ((state.eased_ago?.[f] ?? 99) < 4) eased.push(lower(f));
  }
  const volts = (state.volt || []).filter((v) => v != null).sort((a, b) => a - b);
  const volt = volts.length ? volts[volts.length >> 1] : null;
  const powerLow = volt != null && volt < g.low_volt;
  view.setPower(powerLow);
  $("gkey").hidden = !(shown || powerLow);
  $("gkey").classList.toggle("power", powerLow);
  if (holding) words.push("holding something");
  if (eased.length) words.push(`${eased.join(" and ")} eased off`);
  if (resting.length) words.push(`${resting.join(" and ")} cooling down`);
  if (powerLow) words.push(`power low (${volt.toFixed(1)} V)`);
  document.querySelectorAll("#grip button").forEach((b) => {
    b.classList.toggle("on", b.dataset.grip === g.strength);
    b.setAttribute("aria-checked", b.dataset.grip === g.strength);
  });
  if ($("settings").open) showHealth();
  return words;
}
document.querySelectorAll("#grip button").forEach((b) => (b.onclick = () => post("/api/settings", { grip: b.dataset.grip })));

// tap or hover a finger on the 3D hand: its numbers
let tipTimer = null;
function showTip(e) {
  const f = state?.load && view.pick(e.clientX, e.clientY);
  if (!f) { $("tip").hidden = true; return; }
  const n = fingerNums(f);
  const note = state.resting.includes(f) ? "resting to cool down" : (state.eased_ago?.[f] ?? 99) < 4 ? "just eased off" : "";
  $("tip").innerHTML = `<b>${LABEL[f]}</b> · grip ${n.load == null ? "–" : Math.round(n.load) + "%"} · ${n.temp == null ? "–" : Math.round(n.temp) + " °C"}`
    + (note ? `<br><small>${note}</small>` : "");
  const r = $("stage").getBoundingClientRect();
  $("tip").style.left = Math.min(e.clientX - r.left + 14, r.width - 220) + "px";
  $("tip").style.top = (e.clientY - r.top + 14) + "px";
  $("tip").hidden = false;
}
$("view").addEventListener("pointermove", (e) => e.pointerType === "mouse" && showTip(e));
$("view").addEventListener("pointerleave", () => ($("tip").hidden = true));
$("view").addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse") return;
  showTip(e);
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => ($("tip").hidden = true), 2500);
});

// Settings → Motors: each finger's record
function showHealth() {
  const h = state?.health;
  if (!h) return;
  const time = (hours) => (hours < 1 ? `${Math.round(hours * 60)} min` : `${hours.toFixed(1)} h`);
  $("health").innerHTML = NAMES.map((f, i) => {
    const m = [h[2 * i + 1], h[2 * i + 2]];
    const hours = Math.max(m[0].hours, m[1].hours);
    if (!hours && !m[0].hottest) return `<div class="hrow"><b>${LABEL[f]}</b><span>not watched yet</span></div>`;
    const usual = m.map((x) => x.usual).filter((v) => v != null);
    const bits = [`worked ${time(hours)}`];
    if (usual.length) bits.push(`usually ${Math.max(...usual)} °C`);
    bits.push(`hottest ${Math.round(Math.max(m[0].hottest, m[1].hottest))} °C`);
    const eased = Math.max(m[0].eased, m[1].eased), rested = Math.max(m[0].rested, m[1].rested); // per finger, not per motor
    if (eased) bits.push(`eased off ${eased}×`);
    if (rested) bits.push(`rested ${rested}×`);
    const warm = m.map((x, k) => (x.runs_warm ? `motor ${2 * i + 1 + k}` : null)).filter(Boolean);
    const bad = [0, 1].filter((k) => state.temp_bad?.[2 * i + k]).map((k) => `motor ${2 * i + 1 + k}`);
    const notes = [warm.length && `${warm.join(" and ")} runs warmer than the others`,
      bad.length && `${bad.join(" and ")}: temperature reading not working (the other motor watches the heat)`].filter(Boolean);
    return `<div class="hrow"><b>${LABEL[f]}</b><span>${bits.join(" · ")}${notes.map((n) => `<br><span class="warn">${n}</span>`).join("")}</span></div>`;
  }).join("");
}

// ---------- show view (for recording the video) ----------
const meterEls = {};
for (const f of NAMES) {
  const d = document.createElement("div");
  d.innerHTML = `${LABEL[f]}<i><b></b></i>`;
  $("meters").appendChild(d);
  meterEls[f] = d.querySelector("b");
}
function showMeters() {
  const p = pairs(state.positions?.every((v) => v != null) ? state.positions : state.targets);
  for (const f of NAMES) {
    if (!p[f]) continue;
    const t = (p[f].flex + 35) / (limits.max_flex[f] + 35); // 0 open .. 1 as closed as this finger goes
    meterEls[f].style.width = Math.round(Math.max(0, Math.min(1, t)) * 100) + "%";
  }
  $("showact").textContent = "· " + ({ limp: "resting", sliders: "moving", "copying you": "copying you", rps: "rock paper scissors" }[state.activity]
    || (state.gestures.find((g) => g.id === state.activity)?.label.toLowerCase() ?? state.activity));
}
// Settings: the hand's name and the look (auto, light, dark), saved on the robot. ?title=… in the address still wins
// for the show view.
const title = new URLSearchParams(location.search).get("title");
let shownName = null;
function applyName(name) {
  if (!name || name === shownName) return;
  shownName = name;
  $("handname").textContent = name;
  document.title = name;
  $("showtitle").textContent = title || name;
}
function applyLook(look) {
  document.documentElement.dataset.look = look;
  try { localStorage.setItem("look", look); } catch (e) {}
  for (const b of $("setlook").querySelectorAll("button")) b.classList.toggle("on", b.dataset.look === look);
}
applyLook(document.documentElement.dataset.look || "auto");
if (title) $("showtitle").textContent = title;
$("setbtn").onclick = () => {
  $("setname").value = shownName || $("handname").textContent;
  $("settings").showModal();
};
let nameTimer = null;
$("setname").oninput = () => {
  clearTimeout(nameTimer);
  nameTimer = setTimeout(async () => {
    await post("/api/settings", { name: $("setname").value });
  }, 400);
};
$("setlook").onclick = (e) => {
  const look = e.target.dataset?.look;
  if (!look) return;
  applyLook(look);
  post("/api/settings", { look });
};
$("setdone").onclick = () => $("settings").close();

// finger limits (0 .. the ceiling), saved on the robot
const START = { index: 90, middle: 90, ring: 70, thumb: 24 };
const limEls = {};
for (const f of ["index", "middle", "ring", "thumb"]) {
  const row = document.createElement("label");
  row.className = "lim";
  row.innerHTML = `<span>${f[0].toUpperCase() + f.slice(1)}</span><input type="range" min="0" max="90" step="1"><output></output>`;
  const input = row.querySelector("input"), out = row.querySelector("output");
  input.oninput = () => { out.textContent = input.value + "°"; saveLimits(); };
  limEls[f] = { input, out };
  $("limits").appendChild(row);
}
let limTimer = null;
function saveLimits() {
  clearTimeout(limTimer);
  limTimer = setTimeout(() => post("/api/settings", { max_flex: Object.fromEntries(Object.entries(limEls).map(([f, e]) => [f, +e.input.value])) }), 300);
}
function showLimits() {
  for (const [f, e] of Object.entries(limEls)) {
    e.input.max = limits.ceiling ?? 90;
    e.input.value = limits.max_flex[f];
    e.out.textContent = limits.max_flex[f] + "°";
  }
}
$("limreset").onclick = () => {
  for (const [f, e] of Object.entries(limEls)) { e.input.value = START[f]; e.out.textContent = START[f] + "°"; }
  saveLimits();
};

// the optional PIN
function showPin() {
  const on = !!state?.pin;
  $("pinstate").textContent = on ? "A PIN is on: only browsers that entered it can move the hand or see the robot’s camera."
    : "No PIN: anyone on this network can move the hand.";
  $("pinset").textContent = on ? "Change PIN" : "Set PIN";
  $("pinoff").hidden = !on;
}
async function setPin(pin) {
  const r = await fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin }) });
  const j = await r.json().catch(() => ({}));
  $("pinmsg").textContent = r.ok ? (pin ? "PIN saved. This browser stays unlocked." : "PIN removed.") : (j.error || "Couldn’t save the PIN.");
  if (r.ok) $("pinnew").value = "";
  await poll();
  showPin();
}
$("pinset").onclick = () => {
  const pin = $("pinnew").value.trim();
  if (!/^[0-9]{4,8}$/.test(pin)) { $("pinmsg").textContent = "The PIN must be 4 to 8 digits."; return; }
  setPin(pin);
};
$("pinoff").onclick = () => { if (confirm("Remove the PIN? Anyone on this network will be able to move the hand.")) setPin(""); };
$("setbtn").addEventListener("click", () => { showLimits(); showPin(); $("pinmsg").textContent = ""; });

// the lock screen, when the hand has a PIN and this browser hasn't entered it
$("lockform").onsubmit = async (e) => {
  e.preventDefault();
  $("lockmsg").textContent = "Checking…";
  const r = await fetch("/api/unlock", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin: $("lockpin").value }) });
  const j = await r.json().catch(() => ({}));
  $("lockmsg").textContent = r.ok ? "" : (j.error || "Wrong PIN");
  $("lockpin").value = "";
  poll();
};
let wentFull = false;
function setShow(on) {
  document.body.classList.toggle("show", on);
  const el = document.documentElement;
  if (on) {
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (req && !(document.fullscreenElement || document.webkitFullscreenElement)) {
      try { const r = req.call(el); wentFull = true; r?.catch?.(() => (wentFull = false)); } catch (e) { wentFull = false; }
    }
    quietSoon();
  } else if (wentFull && (document.fullscreenElement || document.webkitFullscreenElement)) {
    (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    wentFull = false;
  }
  setTimeout(resize, 60);
}
const leftFull = () => {
  if (wentFull && !(document.fullscreenElement || document.webkitFullscreenElement)) { wentFull = false; setShow(false); }
};
document.addEventListener("fullscreenchange", leftFull);
document.addEventListener("webkitfullscreenchange", leftFull);
let quietTimer = null;
function quietSoon() { // the key hint fades after a few seconds, so it isn't in the recording
  document.body.classList.remove("quiet");
  clearTimeout(quietTimer);
  quietTimer = setTimeout(() => document.body.classList.add("quiet"), 3500);
}
const flipLayout = () => { document.body.classList.toggle("layout-b"); setTimeout(resize, 60); quietSoon(); };
$("showbtn").onclick = () => setShow(true);
$("filmcard").onclick = () => setShow(true);
$("filmcard").onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setShow(true); } };
$("showhint").onclick = flipLayout;
document.addEventListener("keydown", (e) => {
  if (document.body.classList.contains("locked") || $("settings").open || e.target.matches?.("input, textarea") || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  const on = document.body.classList.contains("show");
  if (k === "s") setShow(!on);
  else if (k === "escape" && on) setShow(false);
  else if (k === "l" && on) flipLayout();
  else if (k === "c" && on) $("camtoggle").click();
  else return;
  e.preventDefault();
});
document.addEventListener("mousemove", () => document.body.classList.contains("show") && quietSoon());

// ---------- 3D hand ----------
const view = createHand($("view"), { limits: () => limits });
const resize = view.resize;
function follow3d() {
  if (state) {
    const shown = pairs(state.positions?.every((v) => v != null) ? state.positions : state.targets);
    for (const f of NAMES) if (shown[f]) view.setTarget(f, shown[f].flex, shown[f].abd);
  }
  requestAnimationFrame(follow3d);
}
follow3d();
poll();

// ---------- webcam ----------
// one pose in flight at a time; while it is on its way, newer poses replace each other and only the last is sent
let inFlight = false, queued = null;
async function sendFollow(fingers) {
  if (inFlight) { queued = fingers; return; }
  inFlight = true;
  try {
    await fetch("/api/follow", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fingers }) });
  } catch (e) { /* the status pill shows it */ }
  inFlight = false;
  if (queued) { const q = queued; queued = null; sendFollow(q); }
}
const showSound = () => ($("rpssound").textContent = soundIsOn() ? "🔊 Game sound: on" : "🔇 Game sound: off");
showSound();
$("rpssound").onclick = () => { setSound(!soundIsOn()); showSound(); };
$("rpsbtn").onclick = async () => {
  if (!camOn) { await $("camtoggle").onclick(); if (!camOn) return; }
  startGame();
};
let camOn = false;
let camSrc = null; // "pi" or "local"; chosen once we know whether the Pi has a camera
const localOk = !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;
function showSrc() {
  const hasPi = !!state?.camera;
  $("flipwrap").hidden = !hasPi;
  $("lightwrap").hidden = !hasPi;
  if (state) {
    const wasLocked = document.body.classList.contains("locked");
    document.body.classList.toggle("locked", !!state.locked);
    if (state.locked && !wasLocked) { stopCam(); if ($("settings").open) $("settings").close(); setShow(false); $("lockpin").focus(); }
    $("lockname").textContent = state.name || "George’s Hand";
    applyName(state.name);
    if (state.look && state.look !== document.documentElement.dataset.look && !$("settings").open) applyLook(state.look);
  }
  if (state && document.activeElement !== $("camlight")) { $("camlight").value = state.cam_light || 0; lightLabel(); }
  if (state && document.activeElement !== $("camflip")) $("camflip").checked = !!state.cam_flip;
  if (!camSrc && state) camSrc = hasPi ? "pi" : "local";
  document.querySelectorAll("#camsrc button").forEach((b) => {
    b.classList.toggle("on", b.dataset.src === camSrc);
    b.setAttribute("aria-checked", b.dataset.src === camSrc);
    b.disabled = camOn || (b.dataset.src === "pi" ? !hasPi : !localOk);
    b.title = b.disabled && !camOn ? (b.dataset.src === "pi" ? "No camera on the robot" : "This computer's webcam works only on localhost or https") : "";
  });
}
$("camflip").onchange = () => {
  if (state) state.cam_flip = $("camflip").checked;
  post("/api/settings", { cam_flip: $("camflip").checked });
};
// low-light boost for the robot's camera, 0 = the camera's own; set on the camera itself, so it's kept for everyone
function lightLabel() { const v = +$("camlight").value; $("lightval").textContent = v ? `+${v}%` : "Normal"; }
let lightTimer = null;
$("camlight").oninput = () => {
  lightLabel();
  if (state) state.cam_light = +$("camlight").value;
  clearTimeout(lightTimer);
  lightTimer = setTimeout(() => post("/api/settings", { cam_light: +$("camlight").value }), 250);
};
document.querySelectorAll("#camsrc button").forEach((b) => (b.onclick = () => { camSrc = b.dataset.src; showSrc(); }));
setInterval(showSrc, 500);

$("camtoggle").onclick = async () => {
  if (camOn) { stopCam(); return; }
  $("camtoggle").textContent = "Starting…";
  try {
    await startCam({
      source: camSrc || "local",
      video: $("video"), picture: $("picture"), overlay: $("overlay"),
      send: sendFollow,
      onStop: () => { camOn = false; $("camview").classList.remove("on"); $("camtoggle").textContent = "Start copying"; $("camtoggle").classList.add("primary"); showSrc(); },
      onNote: (t) => ($("camnote").textContent = t),
      limits: () => limits,
      flip: () => !!state?.cam_flip,
      onPose,
      hold: gameOn,
    });
    camOn = true;
    $("camview").classList.add("on");
    $("camtoggle").textContent = "Stop copying";
    $("camtoggle").classList.remove("primary");
    showSrc();
  } catch (e) {
    $("camtoggle").textContent = "Start copying";
    $("camnote").textContent = "The camera didn't start: " + (e.message || e);
  }
};
