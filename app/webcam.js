// Copy my hand: MediaPipe finds your hand in the webcam; we turn it into bend and spread per finger.
// MediaPipe runs in the browser (loaded from jsDelivr / Google, needs internet); nothing leaves the Mac but those downloads.
const MP = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
const MODEL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

let landmarker = null;
let stream = null;
let running = false;
let cb = null;

const sub = (a, b) => [b.x - a.x, b.y - a.y, b.z - a.z];
const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
const len = (u) => Math.hypot(u[0], u[1], u[2]);
const norm = (u) => { const l = len(u) || 1; return [u[0] / l, u[1] / l, u[2] / l]; };
const angle = (u, v) => (Math.acos(Math.max(-1, Math.min(1, dot(norm(u), norm(v))))) * 180) / Math.PI;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// landmark numbers: 0 wrist; thumb 1-4; index 5-8; middle 9-12; ring 13-16; pinky 17-20
const CHAINS = { index: [5, 6, 8], middle: [9, 10, 12], ring: [13, 14, 16] };
const NEUTRAL = { index: 6, middle: 0, ring: -6 }; // natural fan, degrees

// How closed a finger is, 0 straight .. 1 fully curled. Two signs, the larger wins: the bend at its two joints, and
// how close its tip comes back to the wrist (against the knuckle's distance). Seen from the front, a fist hides its
// joints and the bend reads low; the tip-to-wrist sign still reads it as closed.
function closed(w, mcp, pip, tip) {
  const p1 = sub(w[mcp], w[pip]);
  const curl = angle(sub(w[0], w[mcp]), p1) + angle(p1, sub(w[pip], w[tip])); // ~15 straight .. ~180 fist
  const tBend = clamp((curl - 25) / 140, 0, 1);
  const reach = len(sub(w[0], w[tip])) / (len(sub(w[0], w[mcp])) || 1); // ~1.8 straight .. ~1 fist
  const tReach = clamp((1.75 - reach) / 0.6, 0, 1);
  return Math.max(tBend, tReach);
}

function toFingers(w, lim) {
  const up = norm(sub(w[0], w[9])); // wrist -> middle knuckle
  let lat = sub(w[17], w[5]); // pinky knuckle -> index knuckle (towards the thumb side)
  const k = dot(lat, up);
  lat = norm([lat[0] - k * up[0], lat[1] - k * up[1], lat[2] - k * up[2]]);
  const out = {};
  for (const [f, [mcp, pip, tip]] of Object.entries(CHAINS)) {
    const p1 = sub(w[mcp], w[pip]);
    const t = closed(w, mcp, pip, tip);
    const flex = -35 + t * (lim.max_flex[f] + 35);
    const side = (Math.atan2(dot(p1, lat), dot(p1, up)) * 180) / Math.PI;
    const abd = clamp((side - NEUTRAL[f]) * 1.6 * (1 - t), -lim.max_abd, lim.max_abd);
    out[f] = [flex, f === "middle" ? clamp(abd, -30, 30) : abd];
  }
  // thumb: how close its tip is to the index knuckle, against the palm's size
  const palm = len(sub(w[0], w[9])) || 1;
  const d = len(sub(w[4], w[5])) / palm;
  const tt = clamp((0.9 - d) / 0.55, 0, 1);
  out.thumb = [-35 + tt * (lim.max_flex.thumb + 35), 0];
  return out;
}

// which of the hands found is nearest the camera: the one that fills most of the picture
function nearest(hands) {
  let best = 0, size = -1;
  (hands || []).forEach((h, i) => {
    const xs = h.map((p) => p.x), ys = h.map((p) => p.y);
    const s = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
    if (s > size) { size = s; best = i; }
  });
  return best;
}

// rock, paper or scissors (or null) from the world landmarks. Rock needs index, middle and ring closed (the pinky
// often reads half-open in a fist, so it doesn't count); paper four fingers open; scissors index + middle open,
// ring closed.
const CURL = { index: [5, 6, 8], middle: [9, 10, 12], ring: [13, 14, 16], pinky: [17, 18, 20] };
export function classify(w) {
  const t = {};
  for (const [f, [mcp, pip, tip]] of Object.entries(CURL)) t[f] = closed(w, mcp, pip, tip);
  const open = (f) => t[f] < 0.35, shut = (f) => t[f] > 0.55;
  if (shut("index") && shut("middle") && shut("ring")) return "rock";
  if (open("index") && open("middle") && open("ring") && !shut("pinky")) return "paper";
  if (open("index") && open("middle") && t.ring > 0.45) return "scissors"; // ring not clearly open: small hands rarely fold it all the way
  return null;
}

function draw(ctx, lm, W, H, look = {}) {
  ctx.clearRect(0, 0, W, H);
  if (!lm) return;
  const bones = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]];
  ctx.lineWidth = look.width || 3;
  ctx.strokeStyle = look.bone || "rgba(255,255,255,.85)";
  for (const [a, b] of bones) {
    ctx.beginPath();
    ctx.moveTo(lm[a].x * W, lm[a].y * H);
    ctx.lineTo(lm[b].x * W, lm[b].y * H);
    ctx.stroke();
  }
  ctx.fillStyle = look.dot || "#e8553d";
  for (const p of lm) { ctx.beginPath(); ctx.arc(p.x * W, p.y * H, look.radius || 4, 0, 7); ctx.fill(); }
}

// opts.source: "pi" = the hand's own camera (frames from the Pi), "local" = this computer's webcam
export async function startCam(opts) {
  cb = opts;
  const source = opts.source || "local";
  opts.onNote("Loading the hand finder…");
  if (!landmarker) {
    const { FilesetResolver, HandLandmarker } = await import(`${MP}/vision_bundle.mjs`);
    const files = await FilesetResolver.forVisionTasks(`${MP}/wasm`);
    landmarker = await HandLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: MODEL, delegate: "GPU" },
      runningMode: "VIDEO",
      numHands: 2, // find both, copy the nearer one (biggest in the picture): a hand resting on the desk mustn't win
    });
  }
  const overlay = opts.overlay;
  const pic = opts.picture; // canvas the Pi's frames are drawn on
  const video = opts.video;
  let w = 640, h = 480;
  if (source === "local") {
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: false });
    video.srcObject = stream;
    await video.play();
    w = video.videoWidth; h = video.videoHeight;
  }
  video.style.display = source === "local" ? "" : "none";
  pic.style.display = source === "pi" ? "" : "none";
  overlay.width = pic.width = w;
  overlay.height = pic.height = h;
  const ctx = overlay.getContext("2d");
  const pctx = pic.getContext("2d");
  running = true;
  opts.onNote(source === "pi" ? "Show your hand to the robot's camera, palm towards it." : "Hold up either hand, palm towards the camera. The nearer hand wins.");

  let smooth = null;
  let lastSent = 0;
  let lastSeen = performance.now();
  let lastTs = 0;
  const use = (image) => {
    const now = performance.now();
    const ts = Math.max(now, lastTs + 1); // detectForVideo needs rising timestamps
    lastTs = ts;
    const res = landmarker.detectForVideo(image, ts);
    const pick = nearest(res.landmarks);
    const lm = res.landmarks?.[pick];
    const wl = res.worldLandmarks?.[pick];
    draw(ctx, lm, overlay.width, overlay.height, opts.look);
    opts.onPose?.(wl ? classify(wl) : null, now, lm, wl);
    if (wl) {
      lastSeen = now;
      if (opts.hold?.()) return; // a game is on: watch, don't copy
      const f = toFingers(wl, opts.limits());
      if (!smooth) smooth = f;
      for (const k of Object.keys(f)) smooth[k] = smooth[k].map((v, i) => v + (f[k][i] - v) * 0.5);
      if (now - lastSent > 50) {
        lastSent = now;
        opts.send(Object.fromEntries(Object.entries(smooth).map(([k, v]) => [k, v.map((x) => Math.round(x))])));
      }
      opts.onNote("Copying your hand.");
    } else if (now - lastSeen > 800) {
      opts.onNote("No hand in view: the robot holds its last pose.");
    }
  };

  if (source === "local") {
    const loop = () => {
      if (!running) return;
      use(video);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    return;
  }

  // the Pi's camera: ask for the next frame, one at a time (the newest; older ones are never queued)
  let seq = 0;
  let fails = 0;
  (async () => {
    while (running) {
      try {
        const r = await fetch(`/api/cam/frame?after=${seq}`, { cache: "no-store" });
        if (!r.ok) throw new Error("no picture");
        seq = +r.headers.get("X-Seq") || seq;
        const bmp = await createImageBitmap(await r.blob());
        if (!running) { bmp.close(); break; }
        if (opts.flip?.()) { // camera mounted upside down: turn the picture before looking for the hand
          pctx.save();
          pctx.translate(pic.width, pic.height);
          pctx.rotate(Math.PI);
          pctx.drawImage(bmp, 0, 0, pic.width, pic.height);
          pctx.restore();
          bmp.close();
          use(pic);
        } else {
          pctx.drawImage(bmp, 0, 0, pic.width, pic.height);
          use(bmp);
          bmp.close();
        }
        fails = 0;
      } catch (e) {
        fails++;
        if (fails > 3) opts.onNote("No picture from the robot's camera: is it plugged into the Pi?");
        await new Promise((r) => setTimeout(r, 500));
      }
    }
  })();
}

export function stopCam() {
  if (!running) return;
  running = false;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  cb?.onStop?.();
}
