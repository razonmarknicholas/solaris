// Names for the parts of each map, shown above the minimap. First match wins; cells are [col0, row0, col1, row1].
import { CELL } from '../sim/map.ts';

const APHELION: [string, number, number, number, number][] = [
  ['Defender Spawn', 12, 0, 23, 2],
  ['Attacker Spawn', 12, 26, 23, 29],
  ['A Site', 4, 6, 8, 11],
  ['A Yard', 2, 3, 11, 12],
  ['B Site', 26, 8, 31, 12],
  ['B Balcony', 24, 3, 33, 5],
  ['B Yard', 24, 6, 33, 13],
  ['A Main', 2, 13, 7, 23],
  ['B Main', 28, 13, 33, 23],
  ['A Lobby', 2, 24, 13, 25],
  ['B Lobby', 22, 24, 33, 25],
  ['Mid Tunnel', 16, 21, 19, 25],
  ['Monolith', 15, 13, 20, 14],
  ['Mid Court', 12, 4, 23, 12],
  ['Lower Mid', 14, 15, 23, 20],
];

export function callout(map: string, x: number, z: number): string {
  if (map !== 'Aphelion') return '';
  const c = Math.floor(x / CELL), r = Math.floor(z / CELL);
  for (const [name, c0, r0, c1, r1] of APHELION) if (c >= c0 && c <= c1 && r >= r0 && r <= r1) return name;
  return '';
}
