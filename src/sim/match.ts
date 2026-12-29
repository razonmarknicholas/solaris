// Rounds, sides, the flare (this game's bomb) and who won.
import { BODY, MATCH, MONEY, TICK } from './rules.ts';
import { letterAt } from './map.ts';
import type { GameMap } from './map.ts';
import { botsBuy, dropGun, earn, strip } from './shop.ts';
import { makePlayer, random, refill } from './state.ts';
import type { GameEvent, Match, Player, Reason, World } from './state.ts';
import { AGENTS } from './agents.ts';
import { gainUlt } from './combat.ts';
import { calm } from './skills.ts';
import { newMind, planRound } from './bots.ts';

const NAMES = ['Vale', 'Orion', 'Rook', 'Juno', 'Atlas', 'Wren', 'Finch', 'Cassia', 'Hollis', 'Ash'];

/** Player 0 is the human unless `humans` is 0. The human's team is always team 0. */
export function createMatch(map: GameMap, opts: { seed: number; skill: number; humans?: 0 | 1; agent?: number }): World {
  const match: Match = {
    phase: 'prep', timeLeft: 0, round: 0, score: [0, 0], attackers: 0,
    flare: { state: 'carried', carrier: -1, x: 0, z: 0, site: 'A' },
    winner: -1, reason: 'time', losses: [0, 0], drops: [], plan: { site: 'A', go: 0 }, alert: null, skill: opts.skill, rng: opts.seed >>> 0,
  };
  const players: Player[] = [];
  for (let id = 0; id < MATCH.teamSize * 2; id++) {
    const human = id === 0 && opts.humans !== 0;
    const p = makePlayer(id, human ? 'human' : 'bot', 0, 0);
    p.name = human ? 'You' : NAMES[id];
    p.team = id < MATCH.teamSize ? 0 : 1;
    // One of each agent per team, plus one repeat. The human's pick comes first and the bots fill in.
    const seat = id % MATCH.teamSize, pick = id < MATCH.teamSize ? opts.agent ?? 0 : opts.seed;
    p.agent = (pick + seat) % AGENTS.length;
    p.ult = 0;
    p.rng = (p.rng ^ Math.imul(opts.seed, 0x85ebca6b)) >>> 0;
    players.push(p);
  }
  const world: World = { tick: 0, map, players, fields: [], nextField: 1, match };
  startRound(world, []);
  return world;
}

/** Put a person in a bot's seat, keeping the score, money and gear of the seat. */
export function takeSeat(world: World, id: number, name: string, agent: number): void {
  const p = world.players[id], m = world.match!;
  p.kind = 'human'; p.mind = null; p.name = name;
  if (p.agent !== agent) { p.agent = agent; p.ult = 0; if (p.receipt.skill) { p.credits += p.receipt.skill.paid; p.receipt.skill = null; } p.charges[1] = 0; }
  // Nothing has happened yet, so undo what the bot bought.
  if (m.round === 1 && m.phase === 'prep') { strip(p); p.credits = MONEY.start; refill(p); }
}
/** Hand a seat back to a bot. */
export function leaveSeat(world: World, id: number): void {
  const p = world.players[id];
  p.kind = 'bot'; p.name = NAMES[id]; p.mind = newMind(p.yaw); p.using = 0;
}

export const isAttacker = (world: World, p: Player): boolean => p.team === world.match!.attackers;

/** During prep each side is fenced into its own start zone. */
export function inOwnZone(world: World, p: Player, cx: number, cz: number): boolean {
  return (world.map.cells[cz * world.map.width + cx] ?? '#').toLowerCase() === (isAttacker(world, p) ? 't' : 'c');
}

function startRound(world: World, events: GameEvent[]): void {
  const m = world.match!;
  m.round++;
  if (m.round === MATCH.half + 1) m.attackers = 1 - m.attackers;
  m.phase = 'prep'; m.timeLeft = MATCH.prep; m.winner = -1; m.alert = null; m.drops = []; world.fields = [];
  const reset = m.round === 1 || m.round === MATCH.half + 1, decider = m.round === MATCH.half * 2 + 1;
  if (reset || decider) m.losses = [0, 0];
  const seats = [0, 0];
  for (const p of world.players) {
    const attack = isAttacker(world, p);
    if (reset || decider) { strip(p); p.credits = decider ? MONEY.decider : MONEY.start; }
    p.receipt = { gun: null, shield: null, skill: null };
    p.charges[0] = 1;
    refill(p);
    const spot = (attack ? world.map.attackSpawns : world.map.defendSpawns)[seats[p.team]++];
    Object.assign(p, {
      x: spot.x, y: 0, z: spot.z, vx: 0, vy: 0, vz: 0, yaw: attack ? 0 : Math.PI, pitch: 0, grounded: true, crouch: 0,
      hp: p.maxHp, alive: true, slot: p.guns[0] < 0 ? 1 : 0, scope: 0, cooldown: 0, reloading: 0, equipping: 0,
      heat: 0, using: 0, ...calm, mind: p.kind === 'bot' ? newMind(attack ? 0 : Math.PI) : null,
    });
  }
  // A human on the attacking side carries first; otherwise a random attacker does.
  const team = world.players.filter((p) => isAttacker(world, p));
  const carrier = team.find((p) => p.kind === 'human') ?? team[Math.floor(random(m) * team.length)];
  m.flare = { state: 'carried', carrier: carrier.id, x: carrier.x, z: carrier.z, site: 'A' };
  planRound(world);
  botsBuy(world, 0); botsBuy(world, 1);
  events.push({ type: 'round', by: -1 });
}

function endRound(world: World, winner: number, reason: Reason, events: GameEvent[]): void {
  const m = world.match!;
  m.phase = 'ended'; m.timeLeft = MATCH.after; m.winner = winner; m.reason = reason; m.score[winner]++;
  const lost = 1 - winner, pay = MONEY.loss[Math.min(m.losses[lost], MONEY.loss.length - 1)];
  m.losses[winner] = 0; m.losses[lost]++;
  for (const p of world.players) { p.using = 0; earn(p, p.team === winner ? MONEY.win : pay); }
  events.push({ type: 'round-end', by: -1, winner, reason });
}

/** What holding the use key would do for this player right now. */
export function useAction(world: World, p: Player): 'plant' | 'defuse' | null {
  const m = world.match;
  if (!m || !p.alive || !p.grounded || p.y > 0.01) return null;
  const f = m.flare;
  if (m.phase === 'live' && f.state === 'carried' && f.carrier === p.id && /[AB]/.test(letterAt(world.map, p.x, p.z))) return 'plant';
  if (m.phase === 'planted' && !isAttacker(world, p) && Math.hypot(p.x - f.x, p.z - f.z) <= MATCH.reach) return 'defuse';
  return null;
}

export function runUse(world: World, p: Player, held: boolean, events: GameEvent[], predict = false): void {
  const m = world.match!, action = held ? useAction(world, p) : null;
  if (!action) { p.using = 0; return; }
  if (p.using === 0) events.push({ type: action === 'plant' ? 'planting' : 'defusing', by: p.id });
  p.using += TICK;
  if (predict) return; // only the server finishes a plant or a defuse
  if (action === 'plant' && p.using >= MATCH.plant) {
    p.using = 0;
    m.flare = { state: 'planted', carrier: -1, x: p.x, z: p.z, site: letterAt(world.map, p.x, p.z) as 'A' | 'B' };
    m.phase = 'planted'; m.timeLeft = MATCH.fuse;
    for (const o of world.players) if (o.team === p.team) earn(o, MONEY.plant);
    gainUlt(p);
    events.push({ type: 'planted', by: p.id });
  } else if (action === 'defuse' && p.using >= MATCH.defuse) {
    m.flare.state = 'defused';
    gainUlt(p);
    events.push({ type: 'defused', by: p.id });
    endRound(world, p.team, 'defused', events);
  }
}

/** Bookkeeping when a player dies. */
export function fell(world: World, p: Player, events: GameEvent[]): void {
  p.deaths++; p.using = 0;
  if (!world.match) return;
  gainUlt(p);
  Object.assign(p, calm);
  dropGun(world, p, 0, events);
  strip(p);
  const f = world.match.flare;
  if (f.state === 'carried' && f.carrier === p.id) {
    f.state = 'dropped'; f.carrier = -1; f.x = p.x; f.z = p.z;
    events.push({ type: 'drop', by: p.id });
  }
}

export function runMatch(world: World, events: GameEvent[]): void {
  const m = world.match!, f = m.flare;
  if (m.phase === 'over') return;
  m.timeLeft -= TICK;
  for (const d of m.drops) d.wait -= TICK;

  if (f.state === 'carried') { const c = world.players[f.carrier]; f.x = c.x; f.z = c.z; }
  if (f.state === 'dropped') {
    const by = world.players.find((p) => p.alive && isAttacker(world, p) && Math.hypot(p.x - f.x, p.z - f.z) < BODY.radius + 0.6);
    if (by) { f.state = 'carried'; f.carrier = by.id; events.push({ type: 'pickup', by: by.id }); }
  }

  const defenders = 1 - m.attackers;
  const standing = (team: number) => world.players.some((p) => p.alive && p.team === team);
  if (m.phase === 'prep') {
    if (m.timeLeft <= 0) { m.phase = 'live'; m.timeLeft = MATCH.round; events.push({ type: 'live', by: -1 }); }
  } else if (m.phase === 'live') {
    if (!standing(defenders)) endRound(world, m.attackers, 'elimination', events);
    else if (!standing(m.attackers)) endRound(world, defenders, 'elimination', events);
    else if (m.timeLeft <= 0) endRound(world, defenders, 'time', events);
  } else if (m.phase === 'planted') {
    // With the flare down, killing every attacker is not enough: it still has to be defused.
    if (!standing(defenders)) endRound(world, m.attackers, 'elimination', events);
    else if (m.timeLeft <= 0) {
      f.state = 'exploded';
      events.push({ type: 'exploded', by: -1, x: f.x, z: f.z });
      for (const p of world.players) {
        if (p.alive && Math.hypot(p.x - f.x, p.z - f.z) < MATCH.blastRadius) { p.alive = false; p.hp = 0; fell(world, p, events); }
      }
      endRound(world, m.attackers, 'exploded', events);
    }
  } else if (m.timeLeft <= 0) {
    if (m.score[m.winner] >= MATCH.roundsToWin) { m.phase = 'over'; events.push({ type: 'match-end', by: -1, winner: m.winner }); }
    else startRound(world, events);
  }
}
