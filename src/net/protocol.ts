// What travels between a client and the game server. Both sides import this one file.
import type { Command, GameEvent, Match, Player } from '../sim/state.ts';
import type { Field } from '../sim/state.ts';

export const PROTOCOL = 1;
/** Ticks between two snapshots: 64 ticks a second, so 32 snapshots. */
export const SNAPSHOT_EVERY = 2;

export interface Join { t: 'join'; v: number; name: string; agent: number; room: string; token: string }
export interface Welcome { t: 'hi'; room: string; token: string }
export interface Refusal { t: 'no'; why: string }

/** x, y, z, vx, vz in cm; yaw, pitch in thousandths; crouch in percent; flags; weapon; then effects a teammate may see. */
export type Row = [id: number, x: number, y: number, z: number, vx: number, vz: number, yaw: number, pitch: number, crouch: number, flags: number, weapon: number, fx?: [number, number, number, number, number]];
export const FLAG = { grounded: 1, revealed: 2, using: 4 } as const;

/** The slow-changing facts of a player. Money and gear are only ever sent to that player's own team. */
export type Card = Partial<Pick<Player, 'name' | 'team' | 'agent' | 'kills' | 'deaths' | 'alive' | 'credits' | 'shield' | 'hp'> & { gun: number }>;
export type Self = Partial<Omit<Player, 'id' | 'kind' | 'name' | 'mind' | 'rng'>>;
export type MatchView = Partial<Pick<Match, 'phase' | 'timeLeft' | 'round' | 'score' | 'attackers' | 'flare' | 'winner' | 'reason' | 'drops'>>;
/** `ox`, `oz`: where a sound came from, roughly, when its maker is not visible to the listener. */
export type Heard = GameEvent & { ox?: number; oz?: number; tick?: number };

/** Everything except `p` holds only what changed since the previous snapshot; the connection is ordered and reliable. */
export interface Snapshot {
  t: 's';
  tick: number;
  /** Last command the server has run for this player, and how many are still waiting. */
  ack: number; q: number;
  p: Row[];
  me?: Self; c?: [number, Card][]; m?: MatchView; f?: Field[]; gone?: number[]; e?: Heard[];
}
export type ServerMessage = Welcome | Refusal | Snapshot;

const BITS = ['jump', 'crouch', 'walk', 'fire', 'reload', 'use', 'aim', 'drop'] as const;
/** Move x, move y in hundredths, yaw and pitch in hundred-thousandths, buttons, slot, buy, cast, tick seen in tenths. */
export type CommandRow = [number, number, number, number, number, number, number, number, number];

export function packCommand(c: Command): CommandRow {
  let bits = 0;
  BITS.forEach((b, i) => { if (c[b]) bits |= 1 << i; });
  return [Math.round(c.moveX * 100), Math.round(c.moveY * 100), Math.round(c.yaw * 1e5), Math.round(c.pitch * 1e5), bits, c.slot, c.buy, c.cast, Math.round((c.at ?? 0) * 10)];
}

/** Null for anything that is not a well-formed command. */
export function unpackCommand(r: unknown): Command | null {
  if (!Array.isArray(r) || r.length !== 9 || !r.every((n) => Number.isSafeInteger(n))) return null;
  const [mx, my, yaw, pitch, bits, slot, buy, cast, at] = r as CommandRow;
  if (slot < -1 || slot > 1 || buy < -1 || buy > 50 || cast < 0 || cast > 3) return null;
  const c = { moveX: mx / 100, moveY: my / 100, yaw: yaw / 1e5, pitch: pitch / 1e5, slot, buy, cast, at: at / 10 } as Command;
  BITS.forEach((b, i) => { c[b] = !!(bits & (1 << i)); });
  return c;
}

export const cleanName = (s: unknown): string => (typeof s === 'string' ? s.replace(/[^\p{L}\p{N} _.-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 14).trim() : '') || 'Player';
