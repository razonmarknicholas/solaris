import * as THREE from 'three';
import { RANGE } from '../sim/map.ts';
import { MOVE, TICK, WEAPONS } from '../sim/rules.ts';
import { createWorld, eyeHeight, spreadOf, step } from '../sim/world.ts';
import type { GameEvent } from '../sim/world.ts';
import { Sound } from './audio.ts';
import { Effects } from './effects.ts';
import { Input } from './input.ts';
import { buildMapMesh, buildSky, SUN } from './mapmesh.ts';
import { Targets } from './targets.ts';
import { ViewModel } from './viewmodel.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const FOV = 70;
const QUALITY = { low: { ratio: 1, density: 0.45 }, medium: { ratio: 1.5, density: 0.7 }, high: { ratio: 2, density: 1 } };
type Quality = keyof typeof QUALITY;

const settings = { sensitivity: 1, volume: 0.7, quality: 'medium' as Quality };
try {
  const saved = JSON.parse(localStorage.getItem('solaris.settings') ?? '{}');
  if (saved.sensitivity >= 0.1 && saved.sensitivity <= 5) settings.sensitivity = saved.sensitivity;
  if (saved.volume >= 0 && saved.volume <= 1) settings.volume = saved.volume;
  if (Object.hasOwn(QUALITY, saved.quality)) settings.quality = saved.quality;
} catch { /* storage can be blocked; defaults are fine */ }

const stage = $('stage');
const renderer = new THREE.WebGLRenderer({ canvas: $<HTMLCanvasElement>('view'), antialias: true, powerPreference: 'high-performance' });
renderer.autoClear = false;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 120);
const world = createWorld(RANGE), me = world.players[0];
const targets = new Targets(world), effects = new Effects(), gun = new ViewModel(), sound = new Sound(), input = new Input(stage);
const sunLight = new THREE.DirectionalLight('#ffd9b0', 2.2);
sunLight.position.copy(SUN);
scene.add(buildSky(), buildMapMesh(RANGE), targets.group, effects.group, sunLight, new THREE.HemisphereLight('#d3e6e8', '#a08670', 2.1));
camera.rotation.order = 'YXZ';

// --- settings and resolution ------------------------------------------------------------------

let scale = 1;
function resize(): void {
  const w = innerWidth, h = innerHeight;
  renderer.setPixelRatio(Math.min(devicePixelRatio, QUALITY[settings.quality].ratio) * scale);
  renderer.setSize(w, h, false);
  camera.aspect = gun.camera.aspect = w / h;
  camera.updateProjectionMatrix(); gun.camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

function applySettings(): void {
  input.sensitivity = settings.sensitivity;
  sound.setVolume(settings.volume);
  effects.density = QUALITY[settings.quality].density;
  $('sens-out').textContent = settings.sensitivity.toFixed(2);
  $('vol-out').textContent = `${Math.round(settings.volume * 100)}%`;
  scale = 1; fpsBefore = 0; resize();
  try { localStorage.setItem('solaris.settings', JSON.stringify(settings)); } catch { /* see above */ }
}
const sens = $<HTMLInputElement>('sens'), vol = $<HTMLInputElement>('vol');
sens.value = String(settings.sensitivity); vol.value = String(settings.volume);
sens.oninput = () => { settings.sensitivity = Number(sens.value); applySettings(); };
vol.oninput = () => { settings.volume = Number(vol.value); applySettings(); };
document.querySelectorAll<HTMLInputElement>('[name=quality]').forEach((r) => {
  r.checked = r.value === settings.quality;
  r.onchange = () => { settings.quality = r.value as Quality; applySettings(); };
});

// --- menu -------------------------------------------------------------------------------------

function setPlaying(on: boolean): void {
  document.body.classList.toggle('playing', on);
  $('play').textContent = 'Resume';
  if (on) { sound.start(); input.capture(); } else { input.letGo(); $('play').focus(); }
}
$('play').onclick = () => setPlaying(true);
$('reset').onclick = () => { stats.shots = stats.hits = stats.heads = stats.kills = 0; effects.clearHoles(); };
input.onPause = () => setPlaying(false);
const touchMode = () => document.body.classList.toggle('touch', input.touch);
input.onTouchMode = touchMode;
touchMode();

// --- HUD --------------------------------------------------------------------------------------

const stats = { shots: 0, hits: 0, heads: 0, kills: 0 };
const shown = new Map<string, string>();
/** Touch the DOM only when the text really changed. */
function text(id: string, value: string): void {
  if (shown.get(id) !== value) { shown.set(id, value); $(id).textContent = value; }
}
const cross = $('cross'), marker = $('marker'), kill = $('kill');
let gap = 0, crossDrawn = -1, streak = 0, streakLeft = 0;

function hud(dt: number): void {
  const w = WEAPONS[me.slot];
  // The gap is the real spread cone projected onto the screen.
  const px = (Math.tan((spreadOf(me) * Math.PI) / 180) / Math.tan((FOV * Math.PI) / 360)) * (innerHeight / 2);
  gap += (px - gap) * Math.min(1, dt * 30);
  const g = Math.round(3 + gap);
  if (g !== crossDrawn) { crossDrawn = g; cross.style.setProperty('--g', `${g}px`); }
  text('gun', w.name);
  text('ammo', me.reloading > 0 ? '…' : String(me.ammo[me.slot]));
  text('mag', `/ ${w.mag}`);
  text('note', me.reloading > 0 ? 'Reloading' : me.ammo[me.slot] <= w.mag * 0.2 ? 'Low ammo' : '');
  text('s-kills', String(stats.kills));
  text('s-acc', stats.shots ? `${Math.round((stats.hits / stats.shots) * 100)}%` : '–');
  text('s-head', stats.hits ? `${Math.round((stats.heads / stats.hits) * 100)}%` : '–');
}

function replay(el: HTMLElement, cls: string): void {
  el.className = '';
  void el.offsetWidth; // restart the CSS animation
  el.className = cls;
}

// --- events from the simulation -----------------------------------------------------------------

const at = new THREE.Vector3(), dir = new THREE.Vector3(), muzzle = new THREE.Vector3();
function handle(e: GameEvent): void {
  if (e.type === 'respawn') { targets.respawn(e.by); return; }
  if (e.by !== me.id) return;
  switch (e.type) {
    case 'shot':
      stats.shots++;
      gun.fire(e.slot); sound.shot(e.slot);
      at.set(e.x, e.y, e.z);
      muzzle.set(0.12, -0.1, -0.7).applyQuaternion(camera.quaternion).add(camera.position);
      effects.tracer(muzzle, at);
      if (e.surface) effects.impact(at, dir.set(e.surface.nx, e.surface.ny, e.surface.nz));
      shotDir.set(e.dx, e.dy, e.dz);
      break;
    case 'hit': {
      stats.hits++;
      if (e.zone === 'head') stats.heads++;
      sound.hit(e.zone === 'head');
      targets.hit(e.target, e.killed, shotDir.x, shotDir.z);
      effects.burst(at.set(e.x, e.y, e.z), dir.copy(shotDir).negate(), e.zone === 'head' ? 16 : 8, e.zone === 'head' ? '#ff6a3c' : '#fff1da', 2.8);
      replay(marker, e.killed ? 'kill' : e.zone === 'head' ? 'head' : 'hit');
      if (e.killed) {
        stats.kills++; streak = streakLeft > 0 ? streak + 1 : 1; streakLeft = 5;
        sound.kill(streak);
        kill.textContent = `${e.zone === 'head' ? 'Headshot' : 'Down'}${streak > 1 ? ` ×${streak}` : ''}`;
        replay(kill, 'show');
      }
      break;
    }
    case 'reload': sound.reload(WEAPONS[me.slot].reload); break;
    case 'dry': sound.dry(); break;
    case 'equip': sound.equip(); break;
    case 'jump': sound.jump(); break;
    case 'step': sound.step(); break;
    case 'land': sound.land(e.speed); gun.land(e.speed); break;
  }
}
const shotDir = new THREE.Vector3(0, 0, -1);

// --- main loop ----------------------------------------------------------------------------------

const before = world.players.map((p) => ({ x: p.x, y: p.y, z: p.z, eye: eyeHeight(p) }));
let last = performance.now(), owed = 0, eyeY = eyeHeight(me), lastYaw = 0, lastPitch = 0;
let frames = 0, since = 0, slow = 0, fpsBefore = 0;

function advance(dt: number): void {
  owed += dt;
  while (owed >= TICK) {
    owed -= TICK;
    world.players.forEach((p, i) => { const b = before[i]; b.x = p.x; b.y = p.y; b.z = p.z; b.eye = eyeHeight(p); });
    for (const e of step(world, new Map([[me.id, input.sample()]]))) handle(e);
  }
}

function frame(now: number): void {
  requestAnimationFrame(frame);
  const real = (now - last) / 1000, dt = Math.min(0.1, real);
  last = now;
  const playing = input.active;
  if (playing) { input.frame(dt); advance(dt); }

  // Draw between the last two ticks, but turn with the newest mouse position.
  const k = owed / TICK, mix = (a: number, b: number) => a + (b - a) * k;
  const b = before[0], y = mix(b.y + b.eye, me.y + eyeHeight(me));
  eyeY = Math.abs(y - eyeY) > 1.5 ? y : eyeY + (y - eyeY) * Math.min(1, dt * (me.grounded ? 22 : 60));
  camera.position.set(mix(b.x, me.x), eyeY, mix(b.z, me.z));
  camera.rotation.set(input.pitch, input.yaw, 0);
  camera.updateMatrixWorld();
  world.players.forEach((p, i) => { if (i) { const o = before[i]; targets.update(p, mix(o.x, p.x), mix(o.y, p.y), mix(o.z, p.z), playing ? dt : 0); } });
  if (playing) {
    effects.update(dt);
    gun.update(me, input.yaw - lastYaw, input.pitch - lastPitch, dt);
    streakLeft -= dt;
  }
  lastYaw = input.yaw; lastPitch = input.pitch;
  hud(dt);

  renderer.clear();
  renderer.render(scene, camera);
  renderer.clearDepth();
  renderer.render(gun.scene, gun.camera);
  if (playing) watchFps(real);
}

function watchFps(real: number): void {
  if (real > 0.5) return; // a hidden tab, not a slow one
  frames++; since += real;
  if (since < 1) return;
  const fps = frames / since;
  frames = since = 0;
  text('fps', `${Math.round(fps)} FPS${scale < 1 ? ` · ${Math.round(scale * 100)}% res` : ''}`);
  slow = fps < 42 ? slow + 1 : 0;
  if (slow < 3 || scale < 0.65 || fpsBefore < 0) return;
  slow = 0;
  if (fpsBefore && fps < fpsBefore * 1.08) { // fewer pixels did not help, so give the sharpness back
    scale = 1; fpsBefore = -1;
  } else { fpsBefore = fps; scale *= 0.8; }
  resize();
}

applySettings();
gun.update(me, 0, 0, 0);
requestAnimationFrame(frame);

if (location.search.includes('debug')) Object.assign(window, { solaris: { world, input, renderer, advance, stats, MOVE } });
