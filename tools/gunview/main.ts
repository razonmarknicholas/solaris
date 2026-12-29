// First-person preview of a gun model: idle sway, shots with slide travel, a magazine reload and an inspect.
// Time is driven by window.__t when set (for recording), otherwise by the clock.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const W = window as unknown as { __t?: number; __ready?: boolean; __draw?: (t: number) => void };
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(1); renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#23283a');
scene.fog = new THREE.Fog('#23283a', 4, 18);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
const sun = new THREE.DirectionalLight('#fff1dd', 2.2); sun.position.set(2, 4, 1.5); scene.add(sun);
scene.add(new THREE.HemisphereLight('#9fb4ff', '#3a2f28', 0.6));

// A plain room around the viewer so the gun has something to sit against.
const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: '#59606e', roughness: 0.9 }));
floor.rotation.x = -Math.PI / 2; floor.position.y = -1.5; scene.add(floor);
const wallMat = new THREE.MeshStandardMaterial({ color: '#c9b89a', roughness: 0.85 });
for (const [x, z, w, d] of [[0, -7, 14, 0.4], [-5, -3, 0.4, 8], [4.5, -4, 3, 3]] as const) {
  const b = new THREE.Mesh(new THREE.BoxGeometry(w, 4, d), wallMat); b.position.set(x, 0.5, z); scene.add(b);
}

const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.01, 60);
scene.add(camera);
const rig = new THREE.Group(); camera.add(rig);          // the hand: sway, kick, reload tilt
const gun = new THREE.Group(); rig.add(gun);              // the model, turned to point down -z
gun.rotation.y = Math.PI / 2;
const parts: Record<string, THREE.Object3D> = {};
const rest: Record<string, THREE.Vector3> = {};

const flash = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.12), new THREE.MeshBasicMaterial({ color: '#ffd28a', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
const flashLight = new THREE.PointLight('#ffb766', 0, 3);
gun.add(flash, flashLight);

const ease = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const span = (t: number, a: number, b: number): number => ease((t - a) / (b - a));
const SHOTS = [1.3, 1.62, 1.94];

function draw(t: number): void {
  // Idle: slow breathing sway.
  const sway = Math.sin(t * 1.6) * 0.004, bob = Math.sin(t * 3.2) * 0.002;
  rig.position.set(0.085 + sway, -0.082 + bob, -0.23);
  rig.rotation.set(0.02, 0.1, 0);
  // Shots: the slide snaps back and returns, the hand kicks up and settles.
  let slide = 0, kick = 0, flashOn = 0;
  for (const s of SHOTS) {
    const d = t - s;
    if (d >= 0 && d < 0.03) slide = Math.max(slide, d / 0.03);
    else if (d >= 0.03 && d < 0.11) slide = Math.max(slide, 1 - (d - 0.03) / 0.08);
    if (d >= 0) kick += Math.exp(-d * 14) * Math.min(1, d / 0.015);
    if (d >= 0 && d < 0.04) flashOn = 1;
  }
  rig.rotation.x += kick * 0.09; rig.position.z += kick * 0.025; rig.position.y += kick * 0.008;
  // Reload: tilt, drop the magazine, bring a new one up, tilt back, rack the slide.
  const tilt = span(t, 2.5, 2.8) - span(t, 4.2, 4.5);
  rig.rotation.z += tilt * 0.6; rig.rotation.x += tilt * 0.3; rig.position.y += tilt * 0.045; rig.position.x -= tilt * 0.03;
  const out = span(t, 2.85, 3.05), fall = Math.max(0, t - 3.05);
  const back = span(t, 3.55, 3.95);
  const mag = parts.magazine;
  if (mag) {
    if (t < 3.55) { mag.position.copy(rest.magazine).add(new THREE.Vector3(0, -0.03 * out - 4.9 * fall * fall, 0)); mag.visible = t < 3.4; }
    else { mag.visible = true; mag.position.copy(rest.magazine).add(new THREE.Vector3(0, -0.12 * (1 - back), 0)); }
  }
  const rack = t > 4.3 && t < 4.75 ? (t < 4.45 ? span(t, 4.3, 4.45) : 1 - span(t, 4.55, 4.62)) : 0;
  slide = Math.max(slide, rack);
  if (parts.slide) parts.slide.position.copy(rest.slide).add(new THREE.Vector3(-0.022 * slide, 0, 0));
  if (parts.hammer) parts.hammer.position.copy(rest.hammer).add(new THREE.Vector3(-0.022 * slide, 0, 0));
  if (parts.trigger) parts.trigger.position.copy(rest.trigger).add(new THREE.Vector3(flashOn ? -0.003 : 0, 0, 0));
  // Inspect: turn the gun to show its side, hold, then back.
  const look = span(t, 5.0, 5.6) - span(t, 6.6, 7.2);
  rig.rotation.y += look * 1.05; rig.rotation.z += look * -0.25; rig.position.x -= look * 0.05; rig.position.z += look * 0.04;
  flash.material.opacity = flashOn; flash.rotation.x = t * 40; flashLight.intensity = flashOn * 3;
  renderer.render(scene, camera);
}

new GLTFLoader().load('pistol_game.glb', (g) => {
  for (const o of [...g.scene.children]) { const k = o.name.split('.')[0]; parts[k] = o; rest[k] = o.position.clone(); gun.add(o); }
  flash.position.set(0.105, 0.0115, 0); flash.rotation.y = Math.PI / 2; flashLight.position.copy(flash.position);
  W.__draw = draw; W.__ready = true;
  const t0 = performance.now();
  const loop = (): void => { if (W.__t === undefined) draw(((performance.now() - t0) / 1000) % 7.6); requestAnimationFrame(loop); };
  loop();
});
