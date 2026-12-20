// The hero: a glass prism, a beam of white light, the spectrum. Light enters from the left, follows
// the pointer, and leaves split. three.js + bloom; a still image if WebGL isn't available.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const canvas = document.getElementById('prism');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const BG = 0x05060c;

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch {
  document.documentElement.classList.add('no-webgl', 'lit');
  throw new Error('WebGL unavailable');
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.92;

const scene = new THREE.Scene();
scene.background = new THREE.Color(BG);
const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
camera.position.set(0, 0, 13);

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.85; // enough room light to read as clear glass, not milky, not smoked

// ── the prism: an equilateral triangle, extruded, with softened edges ───────────────────────────

const SIDE = 3.1;
const H = (SIDE * Math.sqrt(3)) / 2;
const apex = new THREE.Vector2(0, (2 * H) / 3);
const left = new THREE.Vector2(-SIDE / 2, -H / 3);
const right = new THREE.Vector2(SIDE / 2, -H / 3);
const shape = new THREE.Shape([apex, left, right]);
const DEPTH = 1.5;
const geo = new THREE.ExtrudeGeometry(shape, { depth: DEPTH, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 4 });
geo.translate(0, 0, -DEPTH / 2);

const glass = new THREE.MeshPhysicalMaterial({
  color: 0xffffff,
  metalness: 0,
  roughness: 0.03,
  transmission: 1,
  thickness: 2.2,
  ior: 1.52,
  dispersion: 6,
  iridescence: 0.35,
  iridescenceIOR: 1.3,
  clearcoat: 1,
  clearcoatRoughness: 0.05,
  envMapIntensity: 1.1,
  attenuationColor: new THREE.Color(0xdfe6ff),
  attenuationDistance: 6,
  specularIntensity: 1,
  transparent: true,
  opacity: 0,
});
const prism = new THREE.Mesh(geo, glass);

const edges = new THREE.LineSegments(
  new THREE.EdgesGeometry(geo, 25),
  new THREE.LineBasicMaterial({ color: 0xcfd8ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending }),
);

const rig = new THREE.Group();
rig.add(prism, edges);
// Seen in three quarters, above the headline: a glass object in space, not a flat triangle.
const BASE = { x: -0.42, y: 0.62, z: 0.06 };
rig.position.set(0.15, 1.35, 0);
rig.rotation.set(BASE.x, BASE.y, BASE.z);
scene.add(rig);

// ── light: additive ribbons with soft edges and a reveal along their length ─────────────────────

const ribbonMat = (color, intensity, soft) =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: new THREE.Color(color) }, uIntensity: { value: intensity }, uProgress: { value: 0 }, uSoft: { value: soft }, uTime: { value: 0 }, uFlip: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uIntensity; uniform float uProgress; uniform float uSoft; uniform float uTime; uniform float uFlip;
      varying vec2 vUv;
      void main() {
        float across = 1.0 - abs(vUv.y - 0.5) * 2.0;           // 1 in the middle of the ribbon, 0 at its edges
        float core = pow(clamp(across, 0.0, 1.0), uSoft);
        float reveal = smoothstep(uProgress, uProgress - 0.08, vUv.x); // light travels along the ribbon
        // Fades out away from the prism (the incoming beam's uv is flipped: its far end is at 0).
        float tail = uFlip > 0.5 ? smoothstep(0.0, 0.45, vUv.x) : smoothstep(1.0, 0.55, vUv.x);
        float shimmer = 0.92 + 0.08 * sin(uTime * 2.0 + vUv.x * 18.0);
        gl_FragColor = vec4(uColor * core * reveal * tail * uIntensity * shimmer, 1.0);
      }`,
  });

// A trapezoid from `a` along `dir`: `w0` wide at the start, `w1` at the end; uv.x runs along it.
function ribbon(length, w0, w1) {
  const g = new THREE.BufferGeometry();
  const p = new Float32Array([0, -w0 / 2, 0, length, -w1 / 2, 0, length, w1 / 2, 0, 0, w0 / 2, 0]);
  const uv = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

// Where the light meets the glass: a point on the left face, and its exit on the right face.
const onEdge = (a, b, t) => new THREE.Vector2(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
const entry = onEdge(left, apex, 0.42);
const exit = onEdge(right, apex, 0.36);

const beamLen = 18;
const beam = new THREE.Group();
const beamCore = new THREE.Mesh(ribbon(beamLen, 0.07, 0.07), ribbonMat(0xffffff, 2.4, 1.6));
const beamGlow = new THREE.Mesh(ribbon(beamLen, 0.5, 0.5), ribbonMat(0x9fb3ff, 0.35, 2.5));
beam.add(beamGlow, beamCore);
scene.add(beam);

// Inside the glass: the light already starting to separate.
const inner = new THREE.Mesh(ribbon(1, 0.05, 0.22), ribbonMat(0xe8ecff, 1.2, 1.4));
scene.add(inner);

const SPECTRUM = [0xff3b5c, 0xff8a3d, 0xffd84a, 0x3ddc97, 0x3ccbf4, 0x5b7cff, 0xa06bff];
const fan = new THREE.Group();
const rays = SPECTRUM.map((c, i) => {
  const m = new THREE.Mesh(ribbon(16, 0.035, 0.75), ribbonMat(c, 1.25, 1.2));
  m.userData.i = i;
  fan.add(m);
  return m;
});
scene.add(fan);

// ── layout: aim the beam, bend it through the glass, fan the spectrum ──────────────────────────

const toWorld = (v2) => new THREE.Vector3(v2.x, v2.y, 0).applyMatrix4(rig.matrixWorld);

function aim(beamAngle) {
  rig.updateMatrixWorld();
  const e = toWorld(entry);
  const x = toWorld(exit);
  // Incoming beam: arrives at the entry point from the left, at `beamAngle` (radians, + = from below).
  beam.position.copy(e);
  beam.rotation.z = Math.PI + beamAngle;
  // Inside: entry → exit.
  const d = x.clone().sub(e);
  inner.position.copy(e);
  inner.rotation.z = Math.atan2(d.y, d.x);
  inner.scale.set(d.length(), 1, 1);
  // Out: a fan bent downwards, red least, violet most; it swings with the incoming angle.
  fan.position.copy(x);
  const base = -0.2 - beamAngle * 0.8;
  rays.forEach((r) => (r.rotation.z = base - r.userData.i * 0.055));
}

// ── size ───────────────────────────────────────────────────────────────────────────────────────

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.8, 0.65, 0.32); // only the light blooms, not the glass
composer.addPass(bloom);
composer.addPass(new OutputPass());

function resize() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  bloom.setSize(w, h);
  camera.aspect = w / h;
  // Keep the prism a similar size on narrow screens.
  const narrow = w / h < 0.9;
  camera.position.z = narrow ? 21 : w / h < 1.3 ? 16 : 13;
  camera.updateProjectionMatrix();
  // Room for the headline below: higher on tall phone screens.
  rig.position.y = narrow ? 3.4 : 1.2;
}
addEventListener('resize', resize);
resize();

// ── motion ─────────────────────────────────────────────────────────────────────────────────────

let pointerY = 0;
let target = 0.06;
addEventListener('pointermove', (e) => {
  pointerY = (e.clientY / innerHeight) * 2 - 1; // -1 top … 1 bottom
  target = 0.06 - pointerY * 0.16;
});

const ease = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
const t0 = performance.now();
let angle = target;
let lit = false;

function frame(now) {
  const t = reduced ? 10 : (now - t0) / 1000;
  // The entrance: glass, then the beam, then the spectrum.
  const glassIn = ease(t / 0.9);
  glass.opacity = glassIn;
  edges.material.opacity = 0.55 * glassIn;
  rig.scale.setScalar(0.76 * (0.92 + 0.08 * glassIn));
  const beamIn = ease((t - 0.5) / 1.1);
  beamCore.material.uniforms.uProgress.value = beamIn * 1.1;
  beamGlow.material.uniforms.uProgress.value = beamIn * 1.1;
  // The beam's uv runs from the prism outwards; reveal it from the far end towards the glass.
  const innerIn = ease((t - 1.5) / 0.35);
  inner.material.uniforms.uProgress.value = innerIn * 1.1;
  const fanIn = ease((t - 1.75) / 1.4);
  rays.forEach((r) => (r.material.uniforms.uProgress.value = fanIn * 1.1));
  if (!lit && t > 1.9) {
    lit = true;
    document.documentElement.classList.add('lit');
  }

  // Idle life: the glass turns a little; the light follows the pointer.
  if (!reduced) {
    rig.rotation.y = BASE.y + Math.sin(t * 0.35) * 0.22;
    rig.rotation.x = BASE.x + Math.sin(t * 0.27) * 0.06;
    angle += (target - angle) * 0.05;
  }
  aim(angle);
  [beamCore, beamGlow, inner, ...rays].forEach((m) => (m.material.uniforms.uTime.value = t));
  composer.render();
  if (!reduced && visible) requestAnimationFrame(frame);
  else running = false;
}

// The beam's ribbon starts at the prism and points away from it, so its "progress" must grow from
// the far end. Flip its uv once instead of complicating the shader.
for (const m of [beamCore, beamGlow]) {
  const uv = m.geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
  uv.needsUpdate = true;
  m.material.uniforms.uFlip.value = 1;
}

// Render only while the hero is on screen.
let visible = true;
let running = true;
new IntersectionObserver(([e]) => {
  visible = e.isIntersecting;
  if (visible && !running && !reduced) {
    running = true;
    requestAnimationFrame(frame);
  }
}).observe(canvas);
requestAnimationFrame(frame);
if (reduced) addEventListener('resize', () => requestAnimationFrame(frame));
