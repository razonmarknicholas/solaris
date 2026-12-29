import * as THREE from 'three';
import { APHELION, RANGE, cellAt, raycastMap } from '../sim/map.ts';
import type { GameMap } from '../sim/map.ts';
import { MATCH, MOVE, SHOP, TICK, WEAPONS } from '../sim/rules.ts';
import { createWorld, eyeHeight, spreadOf, step, weaponOf } from '../sim/world.ts';
import type { Player, World } from '../sim/world.ts';
import { createMatch, isAttacker, useAction } from '../sim/match.ts';
import { canSee } from '../sim/sight.ts';
import { AGENTS, ULT_COST } from '../sim/agents.ts';
import { ready, skillOf } from '../sim/skills.ts';
import { budget, canShop, dropNear, owns, priceOf } from '../sim/shop.ts';
import { Sound } from './audio.ts';
import face0 from './gen/face-0.webp';
import face1 from './gen/face-1.webp';
import face2 from './gen/face-2.webp';
import face3 from './gen/face-3.webp';

const FACES = [face0, face1, face2, face3];
const face = (p: Player, cls = '') => { const i = document.createElement('img'); i.src = FACES[p.agent]; i.alt = ''; if (cls) i.className = cls; return i; };
/** The kill emblem: a sun with one ray lit for each kill this round. */
const RAYS = 5;
function emblem(kills: number, head: boolean): void {
  const ray = (k: number) => { const a = (k / RAYS) * Math.PI * 2 - Math.PI / 2, w = 0.26; const p = (r: number, d: number) => `${(Math.cos(a + d) * r).toFixed(1)},${(Math.sin(a + d) * r).toFixed(1)}`;
    return `<path class="ray${k < kills ? ' on' : ''}${k === kills - 1 ? ' new' : ''}" d="M${p(30, -w)} L${p(36, -w * 0.55)} L${p(49, 0)} L${p(36, w * 0.55)} L${p(30, w)} Z"/>`; };
  const svg = kill.querySelector('svg')!;
  svg.innerHTML = `${Array.from({ length: RAYS }, (_, k) => ray(k)).join('')}<circle class="ring" r="26"/><circle class="core" r="19"/><path class="head" d="M0 -11 L3 -3 L11 0 L3 3 L0 11 L-3 3 L-11 0 L-3 -3 Z"/>`;
  kill.querySelector('span')!.textContent = head ? 'HEADSHOT' : kills > 1 ? `${kills} DOWN` : 'DOWN';
  svg.classList.toggle('headshot', head);
}
import { Body, useCoarseBodies } from './body.ts';
import { Effects } from './effects.ts';
import { Fighters, Flare, GroundGuns } from './fighters.ts';
import type { Pose } from './fighters.ts';
import { gunIcon, icon, padIcon } from './icons.ts';
import { callout } from './callouts.ts';
import { Input } from './input.ts';
import { SUN, buildArena, buildSky, useSmallTextures } from './mapmesh.ts';
import { Shadows } from './shadows.ts';
import type { Arena } from './mapmesh.ts';
import { Minimap } from './minimap.ts';
import { NetGame } from '../net/client.ts';
import type { Heard } from '../net/protocol.ts';
import { Online, serverHere } from './online.ts';
import { SkillFx } from './skillfx.ts';
import { Targets } from './targets.ts';
import { ViewModel } from './viewmodel.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const FOV = 70, ME = 0;
const QUALITY = { low: { ratio: 1, density: 0.45 }, medium: { ratio: 1.5, density: 0.7 }, high: { ratio: 2, density: 1 } };
type Quality = keyof typeof QUALITY;

const settings = { sensitivity: 1, volume: 0.7, quality: (matchMedia('(pointer: coarse)').matches ? 'low' : 'medium') as Quality, skill: 0, agent: 0, name: '' };
try {
  const saved = JSON.parse(localStorage.getItem('solaris.settings') ?? '{}');
  if (saved.sensitivity >= 0.1 && saved.sensitivity <= 5) settings.sensitivity = saved.sensitivity;
  if (saved.volume >= 0 && saved.volume <= 1) settings.volume = saved.volume;
  if (Object.hasOwn(QUALITY, saved.quality)) settings.quality = saved.quality;
  if ([0, 1, 2].includes(saved.skill)) settings.skill = saved.skill;
  if ([0, 1, 2, 3].includes(saved.agent)) settings.agent = saved.agent;
  if (typeof saved.name === 'string') settings.name = saved.name.slice(0, 14);
} catch { /* storage can be blocked; defaults are fine */ }

const stage = $('stage');
const renderer = new THREE.WebGLRenderer({ canvas: $<HTMLCanvasElement>('view'), antialias: true, powerPreference: 'high-performance' });
renderer.autoClear = false;
renderer.toneMapping = THREE.NeutralToneMapping;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 120);
for (const b of document.querySelectorAll<HTMLElement>('#pad button[data-act]')) {
  const act = b.dataset.act!;
  if (!/^skill/.test(act)) b.innerHTML = padIcon(act === 'shop' ? 'shop' : act) + (act === 'use' || act === 'shop' ? `<span>${act === 'use' ? 'Use' : 'Buy'}</span>` : '');
}
const SKILL_TINT: Partial<Record<string, string>> = { dash: '#ffb070', flash: '#fff3d0', overdrive: '#ff8a2a', smoke: '#9c86ff', fire: '#ff7a35', eclipse: '#7f6bff', mend: '#7ff0b0', barrier: '#4fd0cb', revive: '#ffe08a', radar: '#59e0d8', shock: '#b69cff', sunfall: '#ffc861' };
const effects = new Effects(), gun = new ViewModel(), sound = new Sound(), input = new Input(stage), flare = new Flare(), ground = new GroundGuns(), fx = new SkillFx(), minimap = new Minimap($<HTMLCanvasElement>('map'));
const shadows = new Shadows();
const sunLight = new THREE.DirectionalLight('#ffd9b0', 2.2);
sunLight.position.copy(SUN);
scene.add(buildSky(), effects.group, flare.group, ground.group, fx.group, sunLight, new THREE.HemisphereLight('#d3e6e8', '#a08670', 2.1));
camera.rotation.order = 'YXZ';

// --- the current game -----------------------------------------------------------------------------

/** Baking a map takes a moment, so each is built once and kept. */
let bakeTime = 0;
const arenas = new Map<GameMap, Arena>();
function arenaOf(map: GameMap): Arena {
  let a = arenas.get(map);
  if (!a) {
    const start = performance.now();
    a = buildArena(map);
    arenas.set(map, a);
    bakeTime = performance.now() - start;
  }
  return a;
}

let world!: World, me!: Player, arena!: Arena;
/** Set while playing online: the server's match as this client knows it, and the connection. */
let net: NetGame | null = null, online: Online | null = null, roomCode = '';
let targets: Targets | null = null, fighters: Fighters | null = null;
let before: Pose[] = [], poses: Pose[] = [], eyes: number[] = [];
const stats = { shots: 0, hits: 0, heads: 0, kills: 0 };
let watching = ME;
/** Enemies my team can see now, for the minimap. */
const seen = new Set<number>();

function dispose(o: THREE.Object3D): void {
  o.traverse((x) => {
    if (!(x instanceof THREE.Mesh || x instanceof THREE.Sprite)) return;
    x.geometry.dispose();
    for (const m of [x.material].flat() as THREE.MeshBasicMaterial[]) { m.map?.dispose(); m.dispose(); }
  });
}

function startGame(mode: 'match' | 'range' | 'online'): void {
  if (mode !== 'online') { online?.leave(); online = null; net = null; }
  if (targets) { scene.remove(targets.group); dispose(targets.group); }
  if (fighters) { scene.remove(fighters.group); fighters.dispose(); }
  if (arena) scene.remove(arena.group);
  targets = null; fighters = null;
  world = mode === 'online' ? (net = new NetGame()).world : mode === 'match' ? createMatch(APHELION, { seed: (Math.random() * 2 ** 32) >>> 0, skill: settings.skill, agent: settings.agent }) : createWorld(RANGE);
  me = world.players[ME];
  if (!net) me.agent = settings.agent;
  arena = arenaOf(world.map);
  scene.add(arena.group);
  if (mode !== 'range') scene.add((fighters = new Fighters(world, me.team)).group);
  else scene.add((targets = new Targets(world)).group);
  minimap.use(world.map);
  before = world.players.map(poseOf); poses = world.players.map(poseOf); eyes = world.players.map(eyeHeight);
  stats.shots = stats.hits = stats.heads = stats.kills = 0;
  watching = ME; owed = 0; seen.clear(); feed.textContent = ''; banner.className = '';
  effects.clearHoles(); fx.clear(); notice = '';
  input.face(me.yaw);
  document.body.classList.toggle('match', mode !== 'range');
}

/** Rebuild the models after someone joined with another agent. */
function recast(): void {
  if (fighters) { scene.remove(fighters.group); fighters.dispose(); }
  scene.add((fighters = new Fighters(world, me.team)).group);
}
const poseOf = (p: Player): Pose => ({ x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch });

/** The chosen agent, standing on the map behind the main menu. */
let model: Body | null = null, modelOf = -1;
const STAGE = { x: 21, z: 24, yaw: 1.0 };
function showcase(on: boolean, dt: number): void {
  if (model) model.group.visible = on;
  if (!on) return;
  if (modelOf !== settings.agent) {
    if (model) { scene.remove(model.group); model.dispose(); }
    model = new Body(0, settings.agent); modelOf = settings.agent;
    scene.add(model.group);
  }
  const { x, z, yaw } = STAGE, t = performance.now() / 1000;
  camera.position.set(x, 1.32, z); camera.rotation.set(0.02, yaw + Math.sin(t * 0.2) * 0.012, 0);
  camera.updateMatrixWorld();
  // Right of the panel, whatever the shape of the screen.
  const far = 2.7, edge = $('panel').getBoundingClientRect().right / innerWidth, right = edge > 0.8 ? 0 : edge * Math.tan(camera.fov * Math.PI / 360) * camera.aspect * far * 0.96;
  const px = x - Math.sin(yaw) * far + Math.cos(yaw) * right, pz = z - Math.cos(yaw) * far - Math.sin(yaw) * right;
  model!.update({ x: px, y: 0, z: pz, yaw: yaw + Math.PI + 0.45 + Math.sin(t * 0.35) * 0.12, pitch: -0.16 + Math.sin(t * 0.5) * 0.03, vx: 0, vz: 0, crouch: 0, grounded: true, alive: true, using: false, weapon: [2, 0, 3, 4][settings.agent] }, dt, () => 0);
}

// --- settings and resolution ------------------------------------------------------------------

let scale = 1;
/** Resizing wipes the canvas, so it waits for the start of the next frame, which then draws over it. */
let resized = false;
function resize(): void {
  const w = innerWidth, h = innerHeight;
  renderer.setPixelRatio(Math.min(devicePixelRatio, QUALITY[settings.quality].ratio) * scale);
  renderer.setSize(w, h, false);
  camera.aspect = gun.camera.aspect = w / h;
  camera.updateProjectionMatrix(); gun.camera.updateProjectionMatrix();
}
addEventListener('resize', () => { resized = true; });

function applySettings(): void {
  input.sensitivity = settings.sensitivity;
  sound.setVolume(settings.volume);
  effects.density = fx.glow.density = QUALITY[settings.quality].density;
  $('sens-out').textContent = settings.sensitivity.toFixed(2);
  $('vol-out').textContent = `${Math.round(settings.volume * 100)}%`;
  scale = 1; fpsBefore = 0; resized = true;
  if (useCoarseBodies(settings.quality === 'low')) { modelOf = -1; if (fighters) recast(); }
  try { localStorage.setItem('solaris.settings', JSON.stringify(settings)); } catch { /* see above */ }
}
const sens = $<HTMLInputElement>('sens'), vol = $<HTMLInputElement>('vol');
sens.value = String(settings.sensitivity); vol.value = String(settings.volume);
sens.oninput = () => { settings.sensitivity = Number(sens.value); applySettings(); };
vol.oninput = () => { settings.volume = Number(vol.value); applySettings(); };
function radios(name: string, value: string, set: (v: string) => void): void {
  document.querySelectorAll<HTMLInputElement>(`[name=${name}]`).forEach((r) => {
    r.checked = r.value === value;
    r.onchange = () => { set(r.value); applySettings(); };
  });
}
radios('quality', settings.quality, (v) => { settings.quality = v as Quality; });
const agentRow = $('agents');
// Interface sounds once audio is allowed to start.
document.addEventListener('pointerover', (e) => { if ((e.target as Element).closest?.('button,label')) sound.tick(); });
document.addEventListener('click', (e) => { if ((e.target as Element).closest?.('#menu button,#menu label')) sound.pick(); });
AGENTS.forEach((a, i) => {
  const l = document.createElement('label');
  l.innerHTML = `<input type="radio" name="agent" value="${i}"><img src="${FACES[i]}" alt="">${a.name}`;
  agentRow.append(l);
});
function drawKit(): void {
  const a = AGENTS[settings.agent];
  $('kit').innerHTML = `<div><dt>Role</dt><dd>${a.role}${world?.match && document.body.classList.contains('paused') ? ', from your next game' : ''}</dd></div>` +
    a.skills.map((s, i) => `<div><dt>${icon(s.kind)}${'QEX'[i]}  ${s.name}</dt><dd>${s.about}</dd></div>`).join('');
}
// Switching agents mid-match would be unfair, so it waits. The range is free to experiment.
radios('agent', String(settings.agent), (v) => { settings.agent = Number(v); if (world && !world.match) me.agent = settings.agent; drawKit(); });
// Takes effect in the match being played too.
radios('skill', String(settings.skill), (v) => { settings.skill = Number(v); if (world.match && !net) world.match.skill = settings.skill; });

// --- menu -------------------------------------------------------------------------------------

const DEFAULT_LINE = 'Two teams, one flare. Plant it at A or B, or stop them. First to 7 rounds.';
// --- shop ---------------------------------------------------------------------------------------

const shop = $('shop'), goods = $('goods');
let shopOpen = false, shopDrawn = '';
/** Other people choose their names, so never put one into HTML as it is. */
const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const money = (n: number) => n.toLocaleString('en-US');
SHOP.forEach((item, i) => {
  const b = document.createElement('button');
  const w = item.kind === 'gun' ? WEAPONS[item.weapon] : null;
  const facts = item.kind === 'skill' ? '' : w ? `${w.pellets > 1 ? `${w.pellets} × ` : ''}${w.damage} damage, ${w.mag} rounds${w.zoom ? ', scope' : ''}` : `+${item.kind === 'shield' ? item.amount : 0} protection`;
  b.innerHTML = `<kbd>${i + 1}</kbd><strong>${item.name}</strong><span class="price"></span><small>${facts}</small>`;
  b.onclick = () => input.purchase(i);
  goods.append(b);
});
input.onShop = (open) => { shopOpen = open; shopDrawn = ''; shop.classList.toggle('on', open); document.body.classList.toggle('shopping', open); };
input.onInspect = () => gun.inspect();
$('shop-close').onclick = () => input.shop(false);
$('give').onclick = () => input.throwGun();

function drawShop(): void {
  if (!shopOpen) return;
  if (!canShop(world, me)) { input.shop(false); return; }
  const mates = world.players.filter((p) => p.team === me.team && p !== me);
  const key = JSON.stringify([me.credits, me.guns, me.shield, me.receipt, me.agent, me.charges[1], mates.map((p) => [p.credits, p.guns[0], p.shield])]);
  if (key === shopDrawn) return;
  shopDrawn = key;
  const free = !world.match;
  $('purse').textContent = free ? 'Everything is free here' : `${money(me.credits)} credits`;
  [...goods.children].forEach((el, i) => {
    const item = SHOP[i], b = el as HTMLButtonElement, mine = owns(me, i);
    const bought = !free && mine && !!me.receipt[item.kind];
    b.classList.toggle('mine', mine);
    b.classList.toggle('poor', !mine && !free && budget(me, item.kind) < priceOf(me, i));
    if (item.kind === 'skill') { const s = AGENTS[me.agent].skills[1]; b.querySelector('strong')!.textContent = s.name; b.querySelector('small')!.textContent = s.about; }
    b.querySelector('.price')!.textContent = bought ? 'Sell back' : mine ? 'Owned' : free ? 'Free' : money(priceOf(me, i));
  });
  $('give').hidden = free || me.guns[0] < 0;
  $('mates').innerHTML = free ? '' : `<table>${mates.map((p) =>
    `<tr><th scope="row">${esc(p.name)}</th><td>${p.guns[0] < 0 ? 'Ember' : WEAPONS[p.guns[0]].name}</td><td>${p.shield ? `+${p.shield}` : ''}</td><td>${money(p.credits)}</td></tr>`).join('')}</table>`;
}

function setPlaying(on: boolean): void {
  document.body.classList.toggle('playing', on);
  if (on) { sound.start(); input.capture(); return; }
  input.letGo();
  document.body.classList.add('paused');
  drawKit();
  $('resume').focus();
}
function begin(mode: 'match' | 'range'): void {
  startGame(mode);
  document.body.classList.remove('paused');
  $('line').textContent = DEFAULT_LINE;
  setPlaying(true);
}
$('resume').onclick = () => setPlaying(true);
$('play').onclick = () => begin('match');
$('range').onclick = () => begin('range');

// --- online ---------------------------------------------------------------------------------------

const nameBox = $<HTMLInputElement>('name'), codeBox = $<HTMLInputElement>('code');
nameBox.value = settings.name;
nameBox.onchange = () => { settings.name = nameBox.value.trim(); applySettings(); };
void serverHere().then((s) => { if (s) { document.body.classList.add('has-server'); $('online-line').textContent = s.players ? `${s.players} playing now. Bots fill the empty places` : 'Bots fill the empty places until people join'; } });

function goOnline(room: string): void {
  online?.leave();
  settings.name = nameBox.value.trim(); applySettings();
  $('line').textContent = 'Connecting';
  sound.start();
  online = new Online(settings.name, settings.agent, room, {
    joined: (code) => {
      const again = !!net && document.body.classList.contains('playing');
      roomCode = code;
      startGame('online');
      document.body.classList.remove('paused');
      $('line').textContent = DEFAULT_LINE;
      if (!again) setPlaying(true);
    },
    snapshot: (s) => {
      if (!net) return;
      const { events, moved } = net.receive(s, performance.now());
      const b = before[ME];
      if (Math.hypot(moved.x, moved.y, moved.z) < 2) { b.x += moved.x; b.y += moved.y; b.z += moved.z; } else before[ME] = poseOf(me);
      if (net.recast) { net.recast = false; recast(); }
      for (const e of events) handle(e);
    },
    waiting: (line) => { $('line').textContent = line; if (net) say(line); },
    failed: (line) => {
      if (net) { setPlaying(false); startGame('match'); }
      document.body.classList.remove('paused');
      $('line').textContent = line;
    },
  });
}
$('quick').onclick = () => goOnline('');
$('private').onclick = () => goOnline('NEW');
const joinCode = () => { const c = codeBox.value.trim().toUpperCase(); if (c) goOnline(c); else codeBox.focus(); };
$('join').onclick = joinCode;
codeBox.onkeydown = (e) => { if (e.key === 'Enter') joinCode(); };
input.onPause = () => setPlaying(false);
const touchMode = () => document.body.classList.toggle('touch', input.touch);
input.onTouchMode = touchMode;

let notice = '', noticeLeft = 0;
const say = (s: string) => { notice = s; noticeLeft = 1.6; };
input.onSkill = (slot) => {
  if (shopOpen || !me.alive) return;
  if (input.armed === slot) { input.armed = 0; return; }
  const s = skillOf(me, slot);
  if (!ready(world, me, slot)) {
    sound.refuse();
    say(world.match?.phase === 'prep' ? 'Skills unlock when the round starts' : slot === 3 ? `${s.name} needs ${ULT_COST - me.ult} more points` : slot === 2 ? `Buy ${s.name} before a round` : `${s.name} is used up this round`);
    return;
  }
  if (s.aim === 'now') input.cast(slot); else { input.armed = slot; sound.equip(); }
};

// --- HUD --------------------------------------------------------------------------------------

const shown = new Map<string, string>();
/** Touch the DOM only when the text really changed. */
function text(id: string, value: string, where = `#${id}`): void {
  if (shown.get(id) !== value) { shown.set(id, value); document.querySelector(where)!.textContent = value; }
}
function toggle(id: string, cls: string, on: boolean): void {
  const key = `${id}.${cls}`, v = String(on);
  if (shown.get(key) !== v) { shown.set(key, v); $(id).classList.toggle(cls, on); }
}
const cross = $('cross'), marker = $('marker'), kill = $('kill'), feed = $('feed'), banner = $('banner'), hurt = $('hurt');
let gap = 0, crossDrawn = -1, streak = 0, streakLeft = 0, scoresDrawn = 0;

function hud(dt: number): void {
  const w = weaponOf(me);
  // The gap is the real spread cone projected onto the screen.
  const px = (Math.tan((spreadOf(me) * Math.PI) / 180) / Math.tan((camera.fov * Math.PI) / 360)) * (innerHeight / 2);
  gap += (px - gap) * Math.min(1, dt * 30);
  const g = Math.round(3 + gap);
  if (g !== crossDrawn) { crossDrawn = g; cross.style.setProperty('--g', `${g}px`); }
  toggle('hud', 'dead', !me.alive);
  text('gun', w.name);
  text('ammo', me.reloading > 0 ? '…' : String(me.ammo[me.slot]));
  text('mag', `/ ${w.mag}`);
  text('note', me.reloading > 0 ? 'Reloading' : me.ammo[me.slot] <= w.mag * 0.2 ? 'Low ammo' : '');
  text('other', me.guns[1 - me.slot] < 0 ? '' : `${2 - me.slot}  ${WEAPONS[me.guns[1 - me.slot]].name}`);
  toggle('stage', 'scoped', me.alive && me.scope > 0.6);
  toggle('hud', 'no-cross', w.zoom > 0);
  toggle('t-scope', 'can', me.alive && w.zoom > 0);
  toggle('t-shop', 'can', canShop(world, me));
  if (input.armed && !ready(world, me, input.armed)) input.armed = 0;
  [1, 2, 3].forEach((slot) => {
    const k = 'qex'[slot - 1], can = ready(world, me, slot), s = skillOf(me, slot);
    const state = slot === 3 ? (me.ult >= ULT_COST ? 'Ready' : `${me.ult} of ${ULT_COST}`) : me.charges[slot - 1] ? 'Ready' : slot === 2 ? 'Buy' : 'Used';
    text(`k-${k}`, s.name, '#k-' + k + ' span'); text(`k-${k}-s`, state, '#k-' + k + ' small');
    const full = slot === 3 ? ULT_COST : 1, have = slot === 3 ? me.ult : me.charges[slot - 1];
    const pips = `${full}/${have}`;
    if (shown.get(`p-${k}`) !== pips) { shown.set(`p-${k}`, pips); document.querySelector(`#k-${k} em`)!.innerHTML = Array.from({ length: full }, (_, i) => `<i class="${i < have ? 'on' : ''}"></i>`).join(''); }
    text(`t-${k}`, slot === 3 && me.ult < ULT_COST ? `${me.ult} of ${ULT_COST}` : s.name, `#t-${k} span`);
    if (shown.get(`i-${k}`) !== s.kind) { shown.set(`i-${k}`, s.kind); for (const id of ['k', 't']) document.querySelector(`#${id}-${k} i`)!.innerHTML = icon(s.kind); }
    for (const id of [`k-${k}`, `t-${k}`]) { toggle(id, 'can', can); toggle(id, 'armed', input.armed === slot); }
  });
  const v = world.players[watching];
  const blind = v.alive ? Math.min(1, v.blind / 0.8).toFixed(2) : '0';
  if (shown.get('blind') !== blind) { shown.set('blind', blind); $('blind').style.opacity = blind; }
  toggle('hud', 'stun', v.alive && v.stun > 0); toggle('stage', 'stun', v.alive && v.stun > 0); toggle('hud', 'rush', v.alive && v.rush > 0); toggle('hud', 'mending', v.alive && v.regen > 0);
  noticeLeft -= dt;
  const skillTip = noticeLeft > 0 ? notice : !input.armed ? '' : input.touch ? `Fire uses ${skillOf(me, input.armed).name}, tap it again to cancel` : `Click to use ${skillOf(me, input.armed).name}, right click to cancel`;
  drawShop();
  const m = world.match;
  if (!m) {
    text('s-kills', String(stats.kills));
    text('s-acc', stats.shots ? `${Math.round((stats.hits / stats.shots) * 100)}%` : '–');
    text('tip', skillTip ? skillTip : stats.shots || shopOpen ? '' : input.touch ? 'Tap Buy to try any gun' : 'Press B to try any gun');
    text('s-head', stats.hits ? `${Math.round((stats.heads / stats.hits) * 100)}%` : '–');
    return;
  }

  text('hp', String(Math.ceil(me.hp)));
  text('armour', me.shield ? `+${me.shield}` : '');
  const bars = `${Math.ceil(me.hp)} ${me.shield}`;
  if (shown.get('bars') !== bars) { shown.set('bars', bars); ($('hpbar').firstElementChild as HTMLElement).style.transform = `scaleX(${Math.min(1, Math.max(0, me.hp) / me.maxHp)})`; ($('shbar').firstElementChild as HTMLElement).style.transform = `scaleX(${Math.min(1, me.shield / 50)})`; toggle('life', 'low', me.hp <= 30); }
  const crew = world.players.map((p) => `${p.team}${p.alive ? 1 : 0}${p.agent}`).join('');
  if (shown.get('crew') !== crew) {
    shown.set('crew', crew);
    for (const [id, team] of [['crew-us', me.team], ['crew-them', 1 - me.team]] as const) $(id).replaceChildren(...world.players.filter((p) => p.team === team).map((p) => face(p, p.alive ? '' : 'down')));
  }
  text('credits', money(me.credits));
  const inv = `${me.guns.join(',')}:${me.slot}:${m.flare.carrier === me.id}`;
  if (shown.get('inv') !== inv) {
    shown.set('inv', inv);
    $('inv').innerHTML = me.guns.map((g, i) => (g < 0 ? '' : `<div class="${i === me.slot ? 'on' : ''}">${gunIcon(g)}<kbd>${i + 1}</kbd></div>`)).join('') + (m.flare.carrier === me.id ? '<div class="on"><svg viewBox="0 0 24 24" style="width:24px;color:#ff8b68"><path d="M12 2l3 7h7l-5.500 4.500 2 7.500L12 16.500 5.500 21l2-7.500L2 9h7z" fill="currentColor" stroke="none"/></svg><kbd>F</kbd></div>' : '');
  }
  const o = world.players[watching];
  text('zone', callout(world.map.name, o.x, o.z));
  text('us', String(m.score[me.team])); text('them', String(m.score[1 - me.team]));
  const left = Math.max(0, Math.ceil(m.timeLeft));
  // The exact fuse is not shown: you hear it.
  text('clock', m.phase === 'planted' ? 'Flare lit' : m.phase === 'ended' || m.phase === 'over' ? '–' : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`);
  toggle('clock', 'hot', m.phase === 'planted' || (m.phase === 'live' && left <= 15));
  const attack = isAttacker(world, me);
  text('side', `Round ${m.round} · ${attack ? 'Attack' : 'Defend'}`);
  const count = (t: number) => world.players.filter((p) => p.alive && p.team === t).length;
  text('us-left', `${count(me.team)} alive`); text('them-left', `${count(1 - me.team)} alive`);

  const action = useAction(world, me), key = input.touch ? 'Hold Use' : 'Hold F';
  let tip = '';
  if (!me.alive) tip = watching === ME ? 'Your team is down' : `Watching ${world.players[watching].name}`;
  else if (m.phase === 'prep') tip = shopOpen || (me.guns[0] >= 0 && me.shield) ? '' : input.touch ? 'Tap Buy to get a gun or shield' : 'Press B to buy a gun or shield';
  else if (action && !me.using) tip = `${key} to ${action}`;
  else if (me.using) tip = action === 'plant' ? 'Planting' : 'Defusing';
  else if (m.phase === 'live' && m.flare.carrier === me.id) tip = 'You carry the flare';
  else if (m.phase === 'live' && attack && m.flare.state === 'dropped') tip = 'Flare dropped';
  else if (m.phase === 'planted') tip = attack ? `Guard the flare at ${m.flare.site}` : `Defuse the flare at ${m.flare.site}`;
  const spare = me.alive && !action && !me.using && me.guns[0] >= 0 ? dropNear(world, me) : -1;
  if (spare >= 0) tip = `${input.touch ? 'Tap Use' : 'Press F'} to take ${WEAPONS[m.drops[spare].weapon].name}`;
  toggle('t-use', 'can', !!action || spare >= 0);
  text('tip', skillTip || tip);
  const need = action === 'defuse' ? MATCH.defuse : MATCH.plant;
  toggle('bar', 'on', me.using > 0);
  if (me.using > 0) $('fill').style.transform = `scaleX(${me.using / need})`;

  const showScores = input.showScores || m.phase === 'over';
  toggle('scores', 'on', showScores);
  if (showScores && (scoresDrawn -= dt) <= 0) { scoresDrawn = 0.3; drawScores(); }
  minimap.draw(world, watching, poses, camera.rotation.y, seen);
}

function drawScores(): void {
  const rows = [me.team, 1 - me.team].map((t) => {
    const team = world.players.filter((p) => p.team === t).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    return `<tbody class="${t === me.team ? 'ours' : 'theirs'}">${team.map((p) =>
      `<tr class="${p.alive ? '' : 'down'}"><th scope="row">${esc(p.name)}</th><td>${AGENTS[p.agent].name}</td><td>${p.team === me.team ? money(p.credits) : ''}</td><td>${p.kills}</td><td>${p.deaths}</td></tr>`).join('')}</tbody>`;
  });
  $('scores').innerHTML = `${net ? `<p>Game code ${roomCode}, ${Math.round(net.ping)} ms</p>` : ''}<table><thead><tr><th scope="col">Player</th><td>Agent</td><td>Credits</td><td>Kills</td><td>Deaths</td></tr></thead>${rows.join('')}</table>`;
}

function replay(el: HTMLElement, cls: string): void {
  el.className = '';
  void el.offsetWidth; // restart the CSS animation
  el.className = cls;
}
function announce(title: string, line: string, tone = ''): void {
  $('b-title').textContent = title; $('b-line').textContent = line;
  replay(banner, `show ${tone}`);
}

// --- events from the simulation -----------------------------------------------------------------

const at = new THREE.Vector3(), dir = new THREE.Vector3(), muzzle = new THREE.Vector3(), shotDir = new THREE.Vector3(0, 0, -1);

/** Play a sound where another player is. */
function heard(x: number, z: number, make: () => void): void {
  const dx = x - camera.position.x, dz = z - camera.position.z, d = Math.hypot(dx, dz);
  const pan = d < 0.5 ? 0 : (dx * Math.cos(camera.rotation.y) - dz * Math.sin(camera.rotation.y)) / d;
  const blocked = d > 0.5 && !!raycastMap(world.map, camera.position.x, camera.position.y, camera.position.z, dx / d, 0, dz / d, d);
  sound.from(d, pan, blocked, make);
}

const REASONS = { elimination: 'Team eliminated', time: 'Time ran out', exploded: 'The flare went off', defused: 'Flare defused' };

/** `predicted` marks what the own player did a moment ago, before the server has confirmed it. */
function handle(e: Heard, predicted = false): void {
  switch (e.type) {
    case 'shot': shot(e, predicted); return;
    case 'hit': hit(e); return;
    case 'respawn': targets?.respawn(e.by); return;
    case 'round': {
      streak = 0;
      if (net && world.match!.round === 1) stats.shots = stats.hits = stats.heads = stats.kills = 0;
      input.face(me.yaw); watching = ME; owed = 0;
      world.players.forEach((p, i) => { before[i] = poseOf(p); eyes[i] = eyeHeight(p); });
      const m = world.match!, swapped = m.round === MATCH.half + 1;
      const job = isAttacker(world, me) ? 'Plant the flare at A or B' : 'Hold A and B, stop the plant';
      announce(isAttacker(world, me) ? 'Attack' : 'Defend', swapped ? `Sides have swapped, credits reset. ${job}` : job);
      effects.clearHoles(); fx.clear();
      return;
    }
    case 'round-end': {
      const won = e.winner === me.team;
      announce(won ? 'Round won' : 'Round lost', REASONS[e.reason], won ? 'good' : 'bad'); sound.chime(won);
      return;
    }
    case 'match-end': {
      const won = e.winner === me.team, m = world.match!;
      setPlaying(false);
      if (!net) document.body.classList.remove('paused');
      $('line').textContent = `${won ? 'You won' : 'You lost'} ${m.score[me.team]}–${m.score[1 - me.team]}. You got ${me.kills} kills and died ${me.deaths} times.${net ? ' The next match starts in a moment, press Resume to stay.' : ''}`;
      if (!net) $('play').focus();
      return;
    }
    case 'exploded': effects.explode(e.x, e.z); heard(e.x, e.z, () => sound.explode()); if (!me.alive && watching === ME) replay(hurt, 'hit'); return;
    case 'planted': announce('Flare lit', `Site ${world.match!.flare.site}`); sound.planted(); return;
    case 'live': sound.equip(); return;
    case 'defused': return;
    case 'drop': { const q = world.players[e.by]; heard(q.x, q.z, () => sound.drop()); return; }
    case 'bought': if (e.by === ME) sound.buy(); return;
    case 'sold': if (e.by === ME) sound.sell(); return;
    case 'refused':
      if (e.by !== ME) return;
      sound.refuse();
      if (e.skill) say(e.skill === 'mend' ? 'Nobody in view needs healing' : 'Stand next to a fallen teammate');
      return;
    case 'cast': {
      const p = world.players[e.by];
      fx.cast(e.kind, p.x, p.y, p.z, p.yaw, e.by === watching);
      if (e.by === watching) {
        const tint = SKILL_TINT[e.kind] ?? '#ffffff';
        $('castfx').style.setProperty('--c', `${tint}aa`); replay($('castfx'), 'on');
        if (e.kind === 'dash') replay($('speed'), 'on');
        if (e.slot === 3) {
          const u = $('ultfx'), s = AGENTS[p.agent].skills[2];
          u.style.setProperty('--c', `${tint}cc`); u.querySelector('b')!.textContent = s.name.toUpperCase(); u.querySelector('small')!.textContent = AGENTS[p.agent].name;
          replay(u, 'on');
        }
      }
      if (e.by === ME) { sound.skill(e.kind); const s = AGENTS[p.agent].skills.find((k) => k.kind === e.kind); if (s) gun.cast(s, e.slot === 3); } else heard(e.ox ?? p.x, e.oz ?? p.z, () => sound.skill(e.kind));
      if (e.kind === 'eclipse' && p.team !== me.team) announce('Eclipse', 'You can only see a few metres', 'bad');
      return;
    }
    case 'burst': fx.burst(e.kind, e.x, e.y, e.z); heard(e.x, e.z, () => sound.burst(e.kind)); return;
    case 'broken': fx.shatter(world, e.x, e.z); heard(e.x, e.z, () => sound.shatter()); return;
    case 'revived': fx.burst('revive', world.players[e.by].x, world.players[e.by].y, world.players[e.by].z); if (e.by === ME) { input.face(me.yaw); announce('Back on your feet', 'A teammate revived you', 'good'); } return;
    case 'gun-taken': return;
    case 'pickup': if (e.by === ME) { sound.equip(); announce('You have the flare', 'Plant it at A or B'); } return;
  }
  const mine = e.by === ME, p = world.players[e.by];
  const play = (make: () => void) => { if (mine) make(); else heard(e.ox ?? p.x, e.oz ?? p.z, make); };
  switch (e.type) {
    case 'planting': case 'defusing': play(() => sound.planting()); break;
    case 'reload': fighters?.reload(e.by, weaponOf(p).reload); play(() => sound.reload(weaponOf(p).reload)); break;
    case 'step': play(() => sound.step()); break;
    case 'land': play(() => sound.land(e.speed)); if (mine) gun.land(e.speed); break;
    case 'jump': if (mine) sound.jump(); break;
    case 'dry': if (mine) sound.dry(); break;
    case 'equip': if (mine) sound.equip(); break;
  }
}

function shot(e: Extract<Heard, { type: 'shot' }>, predicted: boolean): void {
  at.set(e.x, e.y, e.z);
  shotDir.set(e.dx, e.dy, e.dz);
  if (e.by === ME) {
    // Online, the bang is instant and the server says a moment later where the bullet went.
    if (e.pellet === 0 && (predicted || !net)) { stats.shots++; gun.fire(e.weapon); sound.shot(e.weapon); }
    if (predicted) return;
    muzzle.set(0.12, -0.1, -0.7).applyQuaternion(camera.quaternion).add(camera.position);
  } else {
    const p = world.players[e.by];
    const x = e.ox ?? p.x, z = e.oz ?? p.z;
    if (e.pellet === 0) { heard(x, z, () => sound.shot(e.weapon)); fighters?.fire(e.by, e.weapon); }
    muzzle.set(x, Math.max(0, p.y) + eyeHeight(p) - 0.35, z).addScaledVector(shotDir, 0.8);
  }
  effects.tracer(muzzle, at);
  if (e.surface) effects.impact(at, dir.set(e.surface.nx, e.surface.ny, e.surface.nz));
}

function hit(e: Extract<Heard, { type: 'hit' }>): void {
  const head = e.zone === 'head', by = world.players[e.by], victim = world.players[e.target], bullet = WEAPONS.some((w) => w.name === e.cause);
  targets?.hit(e.target, e.killed, shotDir.x, shotDir.z);
  fighters?.hit(e.target, shotDir.x, shotDir.z, e.killed);
  if (e.target !== ME) effects.burst(at.set(e.x, e.y, e.z), dir.copy(shotDir).negate(), head ? 16 : 8, head ? '#ff6a3c' : '#fff1da', 2.8);
  if (e.target === ME) {
    sound.hurt();
    // Point the arc at whoever fired: 0 degrees is straight ahead.
    const away = Math.atan2(-((e.ox ?? by.x) - me.x), -((e.oz ?? by.z) - me.z)) - input.yaw;
    hurt.style.setProperty('--a', `${(-away * 180) / Math.PI}deg`);
    replay(hurt, 'hit');
  }
  if (world.match && e.killed) {
    const row = document.createElement('div');
    const name = (p: Player) => { const s = document.createElement('b'); s.textContent = p.name; s.className = p.team === me.team ? 'ours' : 'theirs'; return s; };
    const gun = document.createElement('span'); gun.className = 'gun'; gun.textContent = e.cause;
    if (head) gun.insertAdjacentHTML('beforeend', ' <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/></svg>');
    row.className = by.team === me.team ? 'ours-kill' : 'theirs-kill';
    if (by.id === ME || victim.id === ME) row.classList.add('mine');
    row.append(...(by === victim ? [face(victim, 'by'), name(victim), gun] : [face(by, 'by'), name(by), gun, name(victim), face(victim)]));
    feed.append(row);
    while (feed.childElementCount > 4) feed.firstElementChild!.remove();
    setTimeout(() => row.remove(), 5000);
  }
  if (e.by !== ME || e.target === ME) return;
  if (bullet) stats.hits++;
  if (head) stats.heads++;
  sound.hit(head);
  replay(marker, e.killed ? 'kill' : head ? 'head' : 'hit');
  if (!e.killed) return;
  stats.kills++; streak = world.match || streakLeft > 0 ? streak + 1 : 1; streakLeft = 5; // in a match the count runs for the round
  sound.kill(streak);
  emblem(streak, head);
  replay(kill, 'show');
}

// --- main loop ----------------------------------------------------------------------------------

let last = performance.now(), owed = 0, eyeY = 1.45, lastYaw = 0, lastPitch = 0;
let sinceSpot = 0, frames = 0, since = 0, slow = 0, fpsBefore = 0;

function advance(dt: number, now: number): void {
  if (net) {
    if (!net.ready) return;
    owed += dt * net.pace;
    const rows = []; let first = 0;
    while (owed >= TICK) {
      owed -= TICK;
      before[ME] = poseOf(me); eyes[ME] = eyeHeight(me);
      const t = net.tick(input.sample(), now);
      first ||= t.seq; rows.push(t.row);
      for (const e of t.events) handle(e, true);
    }
    online?.send(first, rows);
    if ((sinceSpot += dt) > 0.18 && world.match) { sinceSpot = 0; spot(); }
    return;
  }
  owed += dt;
  while (owed >= TICK && input.active) {
    owed -= TICK;
    world.players.forEach((p, i) => { before[i] = poseOf(p); eyes[i] = eyeHeight(p); });
    for (const e of step(world, new Map([[ME, input.sample()]]))) handle(e);
    if (world.match && world.tick % 12 === 0) spot();
  }
}

function spot(): void {
  seen.clear();
  const facing = (a: Player, b: Player) => (b.x - a.x) * -Math.sin(a.yaw) + (b.z - a.z) * -Math.cos(a.yaw) > 0.4 * Math.hypot(b.x - a.x, b.z - a.z);
  for (const o of world.players) {
    if (net?.hidden(o.id)) continue;
    if (o.team !== me.team && o.alive && o.revealed > 0) seen.add(o.id);
    else if (o.team !== me.team && o.alive && world.players.some((p) => p.team === me.team && p.alive && facing(p, o) && canSee(world, p, o))) seen.add(o.id);
  }
}

/** While dead, look through a living teammate's eyes. */
function chooseView(): void {
  if (me.alive) { watching = ME; return; }
  if (watching !== ME && world.players[watching].alive) return;
  watching = world.players.find((p) => p.alive && p.team === me.team && p.id !== ME)?.id ?? ME;
}

const mixAngle = (a: number, b: number, k: number) => a + (b - a - Math.PI * 2 * Math.round((b - a) / (Math.PI * 2))) * k;

function frame(now: number): void {
  if (resized) { resized = false; resize(); }
  requestAnimationFrame(frame);
  const real = (now - last) / 1000, dt = Math.min(net ? 0.25 : 0.1, real);
  last = now;
  if (input.active) input.frame(dt);
  if (net) {
    for (const e of net.place(now, dt)) handle(e);
    world.players.forEach((p, i) => { if (i !== ME) { before[i] = poseOf(p); eyes[i] = eyeHeight(p); } });
  }
  // An online match does not wait for anyone who opens the menu.
  const playing = input.active || !!net;
  if (playing) advance(dt, now);

  // Draw between the last two ticks, but turn with the newest mouse position.
  const k = Math.min(1, owed / TICK), mix = (a: number, b: number) => a + (b - a) * k;
  world.players.forEach((p, i) => {
    const b = before[i], o = poses[i];
    o.x = mix(b.x, p.x); o.y = mix(b.y, p.y); o.z = mix(b.z, p.z); o.yaw = mixAngle(b.yaw, p.yaw, k); o.pitch = mix(b.pitch, p.pitch);
  });
  if (net) { const o = poses[ME]; o.x += net.nudge.x; o.y += net.nudge.y; o.z += net.nudge.z; }
  chooseView();
  const v = world.players[watching], pose = poses[watching];
  const y = pose.y + (v.alive ? mix(eyes[watching], eyeHeight(v)) : 0.35);
  eyeY = Math.abs(y - eyeY) > 1.5 ? y : eyeY + (y - eyeY) * Math.min(1, dt * (!v.alive ? 7 : v.grounded ? 22 : 60));
  camera.position.set(pose.x, eyeY, pose.z);
  if (watching === ME) camera.rotation.set(input.pitch + gun.kick.x, input.yaw, gun.kick.z);
  else camera.rotation.set(pose.pitch, pose.yaw, 0);
  // Zoom by the tangent, so "3.4 times" means 3.4 times larger on screen, and slow the mouse to match.
  const zoom = watching === ME && me.alive ? 1 + (Math.max(1, weaponOf(me).zoom) - 1) * me.scope : 1;
  const fov = (Math.atan(Math.tan((FOV * Math.PI) / 360) / zoom) * 360) / Math.PI;
  if (Math.abs(fov - camera.fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
  input.zoom = 1 / zoom;
  input.current = me.slot;
  camera.updateMatrixWorld();

  const menu = !playing && !document.body.classList.contains('paused');
  showcase(menu, dt);
  const animate = playing ? dt : 0;
  if (targets) for (const p of world.players) if (p.id) targets.update(world.map, p, poses[p.id].x, poses[p.id].y, poses[p.id].z, animate);
  if (fighters) fighters.group.visible = !menu;
  flare.group.visible = !menu;
  fighters?.update(world, poses, me.team, watching, animate);
  if (flare.update(world, animate)) heard(world.match!.flare.x, world.match!.flare.z, () => sound.beep());
  ground.update(world);
  fx.update(world, poses, me.team, v, camera, input.armed, input.yaw, input.pitch, animate);
  arena.fences.visible = world.match?.phase === 'prep' && !menu;
  if (playing) {
    effects.update(dt);
    gun.update(me, input.yaw - lastYaw, input.pitch - lastPitch, dt, input.armed ? skillOf(me, input.armed) : null);
    streakLeft -= dt;
  }
  lastYaw = input.yaw; lastPitch = input.pitch;
  hud(dt);

  if (menu) model!.light(world.map, model!.at.x, 0, model!.at.z, dt); else gun.light(world.map, camera, dt);
  shadows.on = settings.quality !== 'low';
  shadows.draw(renderer, scene, camera);
  renderer.clear();
  renderer.render(scene, camera);
  if (me.alive && me.scope < 0.6 && !menu) { renderer.clearDepth(); renderer.render(gun.scene, gun.camera); }
  if (playing) watchFps(real);
}

function watchFps(real: number): void {
  if (real > 0.5) return; // a hidden tab, not a slow one
  frames++; since += real;
  if (since < 1) return;
  const fps = frames / since;
  frames = since = 0;
  text('fps', `${Math.round(fps)} FPS${scale < 1 ? ` · ${Math.round(scale * 100)}% res` : ''}${net ? ` · ${Math.round(net.ping)} ms` : ''}`);
  slow = fps < 42 ? slow + 1 : 0;
  if (slow < 3 || scale < 0.65 || fpsBefore < 0) return;
  slow = 0;
  if (fpsBefore && fps < fpsBefore * 1.08) { // fewer pixels did not help, so give the sharpness back
    scale = 1; fpsBefore = -1;
  } else { fpsBefore = fps; scale *= 0.8; }
  resized = true;
}

touchMode();
useCoarseBodies(settings.quality === 'low');
if (settings.quality === 'low') useSmallTextures();
resize();
startGame('match');
drawKit();
$('line').textContent = DEFAULT_LINE;
applySettings();
gun.update(me, 0, 0, 0);
requestAnimationFrame(frame);

if (location.search.includes('debug')) {
  console.log(`map baked in ${Math.round(bakeTime)} ms`);
  Object.assign(window, { solaris: { get world() { return world; }, get net() { return net; }, get online() { return online; }, input, renderer, sound, gun, fx, stats, MOVE, cellAt, get watching() { return watching; } } });
}
