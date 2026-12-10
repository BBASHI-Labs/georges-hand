// The 3D Amazing Hand: a stand, a palm and four two-part fingers, posed per finger by bend (flex) and spread (abd)
// in the hand's own degrees (-35 open .. 90 closed). Used by the control page and the website's live demo.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const NAMES = ["index", "middle", "ring", "thumb"];
const DEFAULT_LIMITS = { max_flex: { index: 90, middle: 90, ring: 70, thumb: 24 }, min_flex: -45, max_abd: 50 };

// opts.limits: a function giving the hand's limits; opts.smooth: how fast the fingers follow (0..1)
export function createHand(canvas, opts = {}) {
  const limits = opts.limits || (() => DEFAULT_LIMITS);
  const smooth = opts.smooth ?? 0.18;
  const target = {};
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  camera.position.set(1.2, 2.2, 7.4);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 1.75, 0);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.minDistance = 4;
  controls.maxDistance = 12;

  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8580, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(3, 5, 4);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0xffe8d8, 0.7);
  rim.position.set(-4, 2, -3);
  scene.add(rim);

  const white = new THREE.MeshStandardMaterial({ color: 0xf6f4f0, roughness: 0.55 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a2a2e, roughness: 0.6 });

  // A soft glow that is part of a surface, like a thermal camera's picture: n spots, each a place in the scene, a
  // size per direction and a colour with a strength (0 = nothing). The part's own colour stays everywhere else.
  function glowing(mat, n) {
    const spots = Array.from({ length: n }, () => ({ at: new THREE.Vector3(), size: new THREE.Vector3(1, 1, 1), col: new THREE.Vector4() }));
    const u = { glowAt: { value: spots.map((s) => s.at) }, glowSize: { value: spots.map((s) => s.size) }, glowCol: { value: spots.map((s) => s.col) } };
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vGlowPos;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGlowPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", `#include <common>
          varying vec3 vGlowPos;
          uniform vec3 glowAt[${n}];
          uniform vec3 glowSize[${n}];
          uniform vec4 glowCol[${n}];`)
        .replace("#include <color_fragment>", `#include <color_fragment>
          vec3 glowLight = vec3(0.0);
          for (int i = 0; i < ${n}; i++) {
            vec3 d = (vGlowPos - glowAt[i]) / glowSize[i];
            float k = min(1.0, glowCol[i].a * exp(-dot(d, d)));
            diffuseColor.rgb = mix(diffuseColor.rgb, glowCol[i].rgb, k);
            glowLight += glowCol[i].rgb * k;
          }`)
        .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += glowLight * 0.3;");
    };
    mat.customProgramCacheKey = () => "glow" + n;
    return spots;
  }

  // stand
  const standMat = white.clone(); // glows yellow when the hand's power supply sags
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.78, 0.22, 64), standMat);
  disc.position.y = 0.11;
  scene.add(disc);
  const post_ = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.3, 48), white);
  post_.position.y = 0.37;
  scene.add(post_);

  // palm (palm faces +z, the viewer)
  const hand = new THREE.Group();
  hand.position.y = 0.52;
  scene.add(hand);
  const palmMat = white.clone(); // its own: the motors' warmth glows on it
  const palm = new THREE.Mesh(new RoundedBoxGeometry(1.15, 1.25, 0.55, 6, 0.2), palmMat);
  palm.position.y = 0.66;
  hand.add(palm);
  const gap = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.12, 0.42), dark);
  gap.position.set(0, 1.3, 0);
  hand.add(gap);

  function segment(len, radius, mat, jointMat = dark) {
    const g = new THREE.Group();
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(radius, len - 2 * radius, 8, 24), mat);
    m.position.y = len / 2;
    g.add(m);
    const joint = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.35, radius * 0.35, radius * 2.15, 20), jointMat);
    joint.rotation.z = Math.PI / 2;
    g.add(joint);
    return g;
  }

  function makeFinger(x, y, z, baseTilt, proxLen, distLen) {
    const root = new THREE.Group(); // sideways (abd)
    root.position.set(x, y, z);
    root.rotation.z = baseTilt;
    const mat = white.clone(); // its own, so its tip and knuckle can glow
    const prox = segment(proxLen, 0.14, mat); // bend
    root.add(prox);
    const dist = segment(distLen, 0.14, mat);
    dist.position.y = proxLen;
    prox.add(dist);
    hand.add(root);
    return { root, prox, dist, baseTilt, mat, distLen, cur: { flex: -35, abd: 0 } };
  }

  const SHAPE = {
    index: [0.36, 1.32, 0, -0.06, 0.62, 0.5],
    middle: [0.0, 1.32, 0, 0, 0.66, 0.52],
    ring: [-0.36, 1.32, 0, 0.06, 0.62, 0.5],
    thumb: [0.62, 0.45, 0.12, -1.0, 0.5, 0.44],
  };
  const model = {};
  for (const f of NAMES) model[f] = makeFinger(...SHAPE[f]);

  // a ball held in the hand (the website's "Squeeze a ball" demo)
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.36, 48, 32),
    new THREE.MeshStandardMaterial({ color: 0xe8553d, roughness: 0.45 }));
  ball.position.set(0.02, 1.72, 0.5);
  ball.visible = false;
  hand.add(ball);

  // Effort, heat and rest (gentle grip), each a soft glow only where it happens: a finger that squeezes glows amber
  // at its tip, where it presses; a warm motor glows in the palm under its finger, where the motors sit; a finger
  // resting to cool down glows cool blue there and at its knuckle. Everything else stays white.
  const MOTORS = { index: [0.33, 0.8], middle: [0, 0.8], ring: [-0.33, 0.8], thumb: [0.34, 0.36] }; // on the palm
  const EFFORT = new THREE.Color(0xff9a1f), COOL = new THREE.Color(0x5f9ff5);
  const WARM = new THREE.Color(0xffa62b), HOT = new THREE.Color(0xf0281a);
  const palmSpots = glowing(palmMat, NAMES.length);
  const look = {}, tint = new THREE.Color();
  scene.updateMatrixWorld(true);
  NAMES.forEach((f, i) => {
    const [tip, knuckle] = glowing(model[f].mat, 2);
    tip.size.setScalar(0.22);
    knuckle.size.setScalar(0.26);
    const motor = palmSpots[i];
    hand.localToWorld(motor.at.set(MOTORS[f][0], MOTORS[f][1], 0));
    motor.size.set(0.2, 0.2, 1.2); // through the palm: the same on its front and its back
    look[f] = { tip, knuckle, motor, want: { effort: 0, heat: 0, rest: 0 }, cur: { effort: 0, heat: 0, rest: 0 } };
  });
  const paint = (spot, color, strength) => spot.col.set(color.r, color.g, color.b, strength);
  function shade(f, t) {
    const L = look[f], c = L.cur, w = L.want, m = model[f];
    for (const k of ["effort", "heat", "rest"]) c[k] += (w[k] - c[k]) * 0.08;
    // effort: its push as a share of the grip it may use (1 = at the limit); a hold under ~80 % shows nothing,
    // at the limit the tip glows half, from 120 % fully
    const e = Math.max(0, Math.min(1, (c.effort - 0.8) / 0.4)) * (1 - c.rest);
    m.dist.localToWorld(L.tip.at.set(0, m.distLen - 0.15, 0.03)); // inside the fingertip, a little to its pad's side
    paint(L.tip, EFFORT, e * 1.5); // over 1: the middle of a glow is inside the finger, its skin further out
    m.root.localToWorld(L.knuckle.at.set(0, 0.04, 0));
    paint(L.knuckle, COOL, c.rest * 1.3);
    const h = Math.max(0, (c.heat - 0.35) / 0.65); // a cool motor shows nothing
    const pulse = h > 0.75 ? 0.88 + 0.12 * Math.sin(t / 220) : 1;
    tint.copy(WARM).lerp(HOT, Math.min(1, h * 1.3)).lerp(COOL, c.rest);
    paint(L.motor, tint, Math.max(Math.min(0.9, h * 1.25) * pulse * (1 - c.rest), c.rest * 0.85));
  }

  function pose3d(f, flex, abd) {
    const m = model[f];
    const t = Math.min(1, Math.max(0, (flex + 35) / 125)); // 0 open .. 1 closed
    const open = Math.min(0, flex + 35) / 125; // a little back-bend when opened past "open"
    if (f === "thumb") {
      const tt = Math.min(1, Math.max(0, (flex + 35) / (limits().max_flex.thumb + 35))); // the thumb closes less
      m.root.rotation.z = m.baseTilt + tt * 0.5 - abd * 0.004;
      m.prox.rotation.x = tt * 1.3 + open * 0.4;
      m.dist.rotation.x = tt * 0.8;
      return;
    }
    m.root.rotation.z = m.baseTilt - THREE.MathUtils.degToRad(abd) * 0.45 * (1 - 0.6 * t);
    m.prox.rotation.x = THREE.MathUtils.degToRad(t * 85 + open * 30);
    m.dist.rotation.x = THREE.MathUtils.degToRad(t * 75);
  }

  function resize() {
    const r = canvas.parentElement.getBoundingClientRect();
    renderer.setSize(r.width, r.height, false);
    camera.aspect = r.width / Math.max(1, r.height);
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvas.parentElement);
  resize();

  const AMBER_STAND = new THREE.Color(0xffc400);
  let powerLow = false;
  function frame(t = 0) {
    standMat.emissive.copy(AMBER_STAND).multiplyScalar(powerLow ? 0.35 + 0.25 * Math.sin(t / 300) : 0);
    for (const f of NAMES) {
      const want = target[f];
      if (!want) continue;
      const c = model[f].cur;
      c.flex += (want.flex - c.flex) * smooth;
      c.abd += (want.abd - c.abd) * smooth;
      pose3d(f, c.flex, c.abd);
    }
    hand.updateWorldMatrix(false, true); // the glows follow the fingers
    for (const f of NAMES) shade(f, t);
    controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  NAMES.forEach((f) => pose3d(f, -35, 0));
  frame();
  // setLook(f, {effort, heat, rest}): effort = push / allowed grip (0 .. 1.2), heat and rest 0..1; any left out stay
  const setLook = (f, v) => Object.assign(look[f].want, v);
  const setPower = (low) => (powerLow = !!low);
  const setBall = (on) => (ball.visible = !!on);
  // pick(clientX, clientY): the finger under that point of the canvas, or null
  const ray = new THREE.Raycaster();
  const pick = (x, y) => {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), camera);
    let best = null;
    for (const f of NAMES) {
      const hit = ray.intersectObject(model[f].root, true)[0];
      if (hit && (!best || hit.distance < best.d)) best = { f, d: hit.distance };
    }
    return best?.f ?? null;
  };
  return { setTarget: (f, flex, abd) => (target[f] = { flex, abd }), setLook, setPower, setBall, pick, resize, controls, camera, scene };
}
