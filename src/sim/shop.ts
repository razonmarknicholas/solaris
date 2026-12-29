// Credits: buying, selling back, dropping and picking up guns, and how bots spend.
import { MATCH, MONEY, PISTOL, SHOP, WEAPONS } from './rules.ts';
import { AGENTS } from './agents.ts';
import { raycastMap } from './map.ts';
import { eyeHeight, random, weaponOf } from './state.ts';
import type { GameEvent, Player, World } from './state.ts';

export const earn = (p: Player, amount: number): void => { p.credits = Math.min(MONEY.max, p.credits + amount); };

export function hold(p: Player, slot: number, events: GameEvent[]): void {
  p.slot = slot; p.reloading = 0; p.heat = 0; p.cooldown = 0; p.scope = 0; p.equipping = weaponOf(p).equip;
  events.push({ type: 'equip', by: p.id, weapon: p.guns[slot] });
}

function takeGun(p: Player, weapon: number, ammo: number, events: GameEvent[]): void {
  p.guns[0] = weapon; p.ammo[0] = ammo;
  if (weapon >= 0) hold(p, 0, events); else if (p.slot === 0) hold(p, 1, events);
}

/** What the player would own again, and get back, by undoing this round's purchase of the same kind. */
type Kind = 'gun' | 'shield' | 'skill';
function undo(p: Player, kind: Kind, events: GameEvent[]): void {
  const { gun, shield, skill } = p.receipt;
  if (kind === 'gun' && gun) { p.credits += gun.paid; p.receipt.gun = null; takeGun(p, gun.had, gun.ammo, events); }
  if (kind === 'shield' && shield) { p.credits += shield.paid; p.receipt.shield = null; p.shield = shield.had; }
  if (kind === 'skill' && skill) { p.credits += skill.paid; p.receipt.skill = null; p.charges[1] = 0; }
}

/** Whether the shop is open to this player. On the practice range it always is, and everything is free. */
export const canShop = (world: World, p: Player): boolean => p.alive && (!world.match || world.match.phase === 'prep');

/** Credits the player could spend on this item, counting what it would replace. */
export function budget(p: Player, kind: Kind): number { return p.credits + (p.receipt[kind]?.paid ?? 0); }

export const priceOf = (p: Player, index: number): number => (SHOP[index].kind === 'skill' ? AGENTS[p.agent].price : SHOP[index].price);

export const owns = (p: Player, index: number): boolean => {
  const item = SHOP[index];
  if (item.kind === 'gun') return p.guns[0] === item.weapon;
  if (item.kind === 'skill') return p.charges[1] > 0;
  // Swapping a heavy shield bought this round for a light one is allowed, so compare with what was there before.
  return p.shield === item.amount || (p.receipt.shield?.had ?? p.shield) >= item.amount;
};

/** Buy an item. Buying something already bought this round sells it back at full price. */
export function buy(world: World, p: Player, index: number, events: GameEvent[]): void {
  const item = SHOP[index];
  if (!item || !canShop(world, p)) return;
  const free = !world.match, price = free ? 0 : priceOf(p, index);
  if (owns(p, index)) {
    // Holding a bigger shield is not the same as having bought this one.
    if (free || !p.receipt[item.kind] || (item.kind === 'shield' && p.shield !== item.amount)) return;
    undo(p, item.kind, events);
    events.push({ type: 'sold', by: p.id });
    return;
  }
  if (budget(p, item.kind) < price) { events.push({ type: 'refused', by: p.id }); return; }
  undo(p, item.kind, events);
  p.credits -= price;
  if (item.kind === 'gun') {
    p.receipt.gun = { had: p.guns[0], ammo: p.ammo[0], paid: price };
    takeGun(p, item.weapon, WEAPONS[item.weapon].mag, events);
  } else if (item.kind === 'skill') {
    p.receipt.skill = { paid: price };
    p.charges[1] = 1;
  } else {
    p.receipt.shield = { had: p.shield, paid: price };
    p.shield = item.amount;
  }
  events.push({ type: 'bought', by: p.id });
}

/** Leave the main gun on the ground, `ahead` metres in front unless a wall is in the way. */
export function dropGun(world: World, p: Player, ahead: number, events: GameEvent[]): void {
  if (!world.match || p.guns[0] < 0) return;
  const dx = -Math.sin(p.yaw), dz = -Math.cos(p.yaw);
  const wall = ahead ? raycastMap(world.map, p.x, p.y + eyeHeight(p) * 0.3, p.z, dx, 0, dz, ahead + 0.3) : null;
  const d = wall ? Math.max(0, wall.t - 0.3) : ahead;
  world.match.drops.push({ weapon: p.guns[0], ammo: p.ammo[0], x: p.x + dx * d, z: p.z + dz * d, wait: 0.9 });
  p.receipt.gun = null; // a gun given away cannot be sold back
  p.guns[0] = -1; p.ammo[0] = 0;
  if (p.alive && p.slot === 0) hold(p, 1, events);
}

/** Index of the gun on the ground this player could take now, or -1. */
export function dropNear(world: World, p: Player): number {
  if (!world.match || !p.alive || !p.grounded) return -1;
  return world.match.drops.findIndex((d) => d.wait <= 0 && Math.hypot(d.x - p.x, d.z - p.z) < 1.1);
}

/** Walking over a gun takes it when the main slot is empty; otherwise a press of use swaps. */
export function runDrops(world: World, p: Player, pressed: boolean, events: GameEvent[]): void {
  const i = dropNear(world, p);
  if (i < 0 || (p.guns[0] >= 0 && !pressed)) return;
  const [d] = world.match!.drops.splice(i, 1);
  dropGun(world, p, 0, events);
  takeGun(p, d.weapon, d.ammo, events);
  p.receipt.gun = null;
  events.push({ type: 'gun-taken', by: p.id });
}

/** Bots look at the whole team's money, so they save together and buy together. */
export function botsBuy(world: World, team: number): void {
  const m = world.match!, side = world.players.filter((p) => p.team === team), quiet: GameEvent[] = [];
  const average = side.reduce((a, p) => a + p.credits + (p.guns[0] >= 0 ? 2900 : 0), 0) / side.length;
  const fresh = m.round === 1 || m.round === MATCH.half + 1, last = m.round === MATCH.half || m.score.some((s) => s === MATCH.roundsToWin - 1);
  const [SMG, SHOTGUN, RIFLE, SNIPER, LIGHT, HEAVY, SKILL] = [0, 1, 2, 3, 4, 5, 6];
  const force = last || random(m) < 0.3;
  for (const p of side) {
    if (p.kind !== 'bot') continue;
    const want = (i: number) => { if (!owns(p, i) && p.credits >= priceOf(p, i)) buy(world, p, i, quiet); };
    if (fresh) { want(random(p) < 0.6 ? LIGHT : SKILL); want(SKILL); continue; }
    if (average >= 3300 || last) {
      if (p.guns[0] < 0 || p.guns[0] === 2 || p.guns[0] === 3) {
        if (p.credits >= 5700 && random(p) < 0.25) want(SNIPER); else want(RIFLE);
      }
    }
    if (p.guns[0] < 0 && (force || average >= 3300)) want(random(p) < 0.7 ? SMG : SHOTGUN);
    if (p.guns[0] >= 0) { want(HEAVY); if (!p.shield) want(LIGHT); }
    if (p.guns[0] >= 0 || p.credits > 2600) want(SKILL);
  }
}

/** Lose everything that was carried. */
export function strip(p: Player): void {
  p.guns = [-1, PISTOL]; p.shield = 0; p.slot = 1; p.charges = [1, 0]; p.receipt = { gun: null, shield: null, skill: null };
}
