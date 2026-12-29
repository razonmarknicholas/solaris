// North-up overview: walls, sites, teammates, the flare, and enemies a teammate can see.
import { CELL } from '../sim/map.ts';
import type { GameMap } from '../sim/map.ts';
import type { World } from '../sim/world.ts';
import type { Pose } from './fighters.ts';

const S = 10; // pixels per cell on the stored map
const SIZE = 240, ZOOM = 1.15;

export class Minimap {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private base = document.createElement('canvas');
  private wait = 0;

  constructor(canvas: HTMLCanvasElement) { this.canvas = canvas; this.ctx = canvas.getContext('2d')!; }

  use(map: GameMap): void {
    this.canvas.width = this.canvas.height = SIZE;
    this.base.width = map.width * S; this.base.height = map.depth * S;
    const g = this.base.getContext('2d')!, open = (c: string) => c !== '#' && c !== 'o';
    const at = (x: number, y: number) => (x < 0 || y < 0 || x >= map.width || y >= map.depth ? '#' : map.cells[y * map.width + x]);
    [...map.cells].forEach((c, i) => {
      if (!open(c)) return;
      g.fillStyle = c === 'A' || c === 'B' ? '#d9a77c' : /[uvp]/.test(c) ? '#e6ebe8' : map.heights[i] > 0 ? '#8ea2a6' : '#bfc9c9';
      g.fillRect((i % map.width) * S, Math.floor(i / map.width) * S, S, S);
    });
    // A bright edge wherever floor meets wall, the way callout maps are drawn.
    g.strokeStyle = '#f5f8f7'; g.lineWidth = 2; g.beginPath();
    [...map.cells].forEach((c, i) => {
      if (!open(c)) return;
      const x = i % map.width, y = Math.floor(i / map.width), X = x * S, Y = y * S;
      if (!open(at(x, y - 1))) { g.moveTo(X, Y); g.lineTo(X + S, Y); }
      if (!open(at(x, y + 1))) { g.moveTo(X, Y + S); g.lineTo(X + S, Y + S); }
      if (!open(at(x - 1, y))) { g.moveTo(X, Y); g.lineTo(X, Y + S); }
      if (!open(at(x + 1, y))) { g.moveTo(X + S, Y); g.lineTo(X + S, Y + S); }
    });
    g.stroke();
    g.font = '600 26px Saira, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const s of ['A', 'B']) {
      const cells = [...map.cells].flatMap((c, i) => (c === s ? [i] : []));
      if (!cells.length) continue;
      const mean = (f: (i: number) => number) => (cells.reduce((a, i) => a + f(i), 0) / cells.length + 0.5) * S;
      const x = mean((i) => i % map.width), y = mean((i) => Math.floor(i / map.width));
      g.fillStyle = '#14282ed0'; g.beginPath(); g.arc(x, y, 17, 0, 7); g.fill();
      g.fillStyle = '#f7efe0'; g.fillText(s, x, y + 2);
    }
  }

  /** A round window on the map, centred on the player being watched, north up. */
  draw(world: World, watching: number, poses: readonly Pose[], yaw: number, seen: ReadonlySet<number>): void {
    if (this.wait++ % 3) return; // a third of the frame rate is plenty
    const g = this.ctx, k = S / CELL, me = world.players[0], m = world.match!, c = SIZE / 2, o0 = poses[watching];
    g.clearRect(0, 0, SIZE, SIZE);
    g.save();
    g.beginPath(); g.arc(c, c, c - 2, 0, 7); g.clip();
    g.fillStyle = '#0c1a1e8c'; g.fillRect(0, 0, SIZE, SIZE);
    g.translate(c, c); g.scale(ZOOM, ZOOM); g.translate(-o0.x * k, -o0.z * k);
    g.globalAlpha = 0.92; g.drawImage(this.base, 0, 0); g.globalAlpha = 1;
    const r = 6 / ZOOM;
    const dot = (x: number, z: number, fill: string) => {
      g.beginPath(); g.arc(x * k, z * k, r, 0, 7); g.fillStyle = fill; g.fill(); g.lineWidth = 2 / ZOOM; g.strokeStyle = '#0f2a2f'; g.stroke();
    };
    // Where the watched player looks: a soft wedge.
    g.save(); g.translate(o0.x * k, o0.z * k); g.rotate(-yaw);
    const cone = g.createRadialGradient(0, 0, 0, 0, 0, 70 / ZOOM);
    cone.addColorStop(0, '#ffffff55'); cone.addColorStop(1, '#ffffff00');
    g.fillStyle = cone; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 70 / ZOOM, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5); g.closePath(); g.fill();
    g.restore();
    for (const p of world.players) {
      if (!p.alive || p.id === watching || (p.team !== me.team && !seen.has(p.id))) continue;
      const o = poses[p.id];
      dot(o.x, o.z, p.team === me.team ? '#3fd8c8' : '#f0502c');
    }
    // Defenders are not told where a carried or dropped flare is.
    const f = m.flare, known = f.state === 'planted' || (f.state === 'dropped' && me.team === m.attackers);
    if (known) { g.save(); g.translate(f.x * k, f.z * k); g.rotate(Math.PI / 4); g.fillStyle = '#ff6238'; g.strokeStyle = '#fff'; g.lineWidth = 2 / ZOOM; const h = 6 / ZOOM; g.fillRect(-h, -h, h * 2, h * 2); g.strokeRect(-h, -h, h * 2, h * 2); g.restore(); }
    g.save(); g.translate(o0.x * k, o0.z * k); g.rotate(-yaw); g.scale(1 / ZOOM, 1 / ZOOM);
    g.beginPath(); g.moveTo(0, -10); g.lineTo(7, 7); g.lineTo(0, 3); g.lineTo(-7, 7); g.closePath();
    g.fillStyle = '#fff'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#0f2a2f'; g.stroke(); g.restore();
    g.restore();
    g.beginPath(); g.arc(c, c, c - 2, 0, 7); g.lineWidth = 2; g.strokeStyle = '#f7efe055'; g.stroke();
  }
}
