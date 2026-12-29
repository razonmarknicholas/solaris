// The one place where a player loses health, whatever caused it.
import { MONEY, TARGET_RESPAWN } from './rules.ts';
import { SKILL, ULT_COST } from './agents.ts';
import { fell } from './match.ts';
import { earn } from './shop.ts';
import type { GameEvent, Player, World, Zone } from './state.ts';

export const enemies = (a: Player, b: Player): boolean => a !== b && (a.team < 0 || a.team !== b.team);
export const gainUlt = (p: Player): void => { p.ult = Math.min(ULT_COST, p.ult + 1); };

export function hurt(
  world: World, by: Player, victim: Player, raw: number, cause: string, zone: Zone, at: { x: number; y: number; z: number }, events: GameEvent[],
): void {
  const damage = Math.round(raw), soaked = Math.min(victim.shield, damage);
  victim.shield -= soaked;
  victim.hp = Math.max(0, victim.hp - (damage - soaked));
  const killed = victim.hp === 0;
  events.push({ type: 'hit', by: by.id, target: victim.id, cause, zone, damage, killed, x: at.x, y: at.y, z: at.z });
  if (!killed) return;
  victim.alive = false; victim.respawnIn = TARGET_RESPAWN;
  if (by !== victim) {
    by.kills++;
    gainUlt(by);
    if (world.match) earn(by, MONEY.kill);
    if (by.rush > 0 && by.alive) { by.hp = Math.min(by.maxHp, by.hp + SKILL.overdrive.heal); by.charges[0] = 1; }
  }
  fell(world, victim, events);
}
