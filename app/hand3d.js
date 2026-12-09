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

  // stand
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.78, 0.22, 64), white);
  disc.position.y = 0.11;
  scene.add(disc);
  const post_ = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.3, 48), white);
  post_.position.y = 0.37;
  scene.add(post_);

  // palm (palm faces +z, the viewer)
  const hand = new THREE.Group();
  hand.position.y = 0.52;
  scene.add(hand);
  const palm = new THREE.Mesh(new RoundedBoxGeometry(1.15, 1.25, 0.55, 6, 0.2), white);
  palm.position.y = 0.66;
  hand.add(palm);
  const gap = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.12, 0.42), dark);
  gap.position.set(0, 1.3, 0);
  hand.add(gap);

  function segment(len, radius) {
    const g = new THREE.Group();
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(radius, len - 2 * radius, 8, 24), white);
    m.position.y = len / 2;
    g.add(m);
    const joint = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.35, radius * 0.35, radius * 2.15, 20), dark);
    joint.rotation.z = Math.PI / 2;
    g.add(joint);
    return g;
  }

  function makeFinger(x, y, z, baseTilt, proxLen, distLen) {
    const root = new THREE.Group(); // sideways (abd)
    root.position.set(x, y, z);
    root.rotation.z = baseTilt;
    const prox = segment(proxLen, 0.14); // bend
    root.add(prox);
    const dist = segment(distLen, 0.14);
    dist.position.y = proxLen;
    prox.add(dist);
    hand.add(root);
    return { root, prox, dist, baseTilt, cur: { flex: -35, abd: 0 } };
  }

  const model = {
    index: makeFinger(0.36, 1.32, 0, -0.06, 0.62, 0.5),
    middle: makeFinger(0.0, 1.32, 0, 0, 0.66, 0.52),
    ring: makeFinger(-0.36, 1.32, 0, 0.06, 0.62, 0.5),
    thumb: makeFinger(0.62, 0.45, 0.12, -1.0, 0.5, 0.44),
  };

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

  function frame() {
    for (const f of NAMES) {
      const want = target[f];
      if (!want) continue;
      const c = model[f].cur;
      c.flex += (want.flex - c.flex) * smooth;
      c.abd += (want.abd - c.abd) * smooth;
      pose3d(f, c.flex, c.abd);
    }
    controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  NAMES.forEach((f) => pose3d(f, -35, 0));
  frame();
  return { setTarget: (f, flex, abd) => (target[f] = { flex, abd }), resize, controls, camera, scene };
}
