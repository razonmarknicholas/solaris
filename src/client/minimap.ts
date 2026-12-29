// North-up overview: walls, sites, teammates, the flare, and enemies a teammate can see.
import { CELL } from '../sim/map.ts';
import type { GameMap } from '../sim/map.ts';
import type { World } from '../sim/world.ts';
import type { Pose } from './fighters.ts';

const S = 10; // canvas pixels per cell

export class Minimap {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private base = document.createElement('canvas');
  private wait = 0;

  constructor(canvas: HTMLCanvasElement) { this.canvas = canvas; this.ctx = canvas.getContext('2d')!; }

  use(map: GameMap): void {
    this.canvas.width = this.base.width = map.width * S;
    this.canvas.height = this.base.height = map.depth * S;
    const g = this.base.getContext('2d')!;
    [...map.cells].forEach((c, i) => {
      if (c === '#' || c === 'o') return;
      g.fillStyle = c === 'A' || c === 'B' ? '#d79a6a' : /[uvp]/.test(c) ? '#dfe3da' : map.heights[i] > 0 ? '#5d7a80' : '#b9c4c0';
      g.fillRect((i % map.width) * S, Math.floor(i / map.width) * S, S, S);
    });
    g.fillStyle = '#14282e'; g.font = '600 34px Saira, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const s of ['A', 'B']) {
      const cells = [...map.cells].flatMap((c, i) => (c === s ? [i] : []));
      if (!cells.length) continue;
      const mean = (f: (i: number) => number) => (cells.reduce((a, i) => a + f(i), 0) / cells.length + 0.5) * S;
      g.fillText(s, mean((i) => i % map.width), mean((i) => Math.floor(i / map.width)) + 2);
    }
  }

  draw(world: World, watching: number, poses: readonly Pose[], yaw: number, seen: ReadonlySet<number>): void {
    if (this.wait++ % 3) return; // a third of the frame rate is plenty
    const g = this.ctx, k = S / CELL, me = world.players[0], m = world.match!;
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.drawImage(this.base, 0, 0);
    const dot = (x: number, z: number, r: number, fill: string) => {
      g.beginPath(); g.arc(x * k, z * k, r, 0, 7); g.fillStyle = fill; g.fill(); g.lineWidth = 2; g.strokeStyle = '#0f2a2f'; g.stroke();
    };
    for (const p of world.players) {
      if (!p.alive || (p.team !== me.team && !seen.has(p.id))) continue;
      const o = poses[p.id];
      if (p.id === watching) {
        g.save(); g.translate(o.x * k, o.z * k); g.rotate(-yaw);
        g.beginPath(); g.moveTo(0, -11); g.lineTo(8, 8); g.lineTo(0, 4); g.lineTo(-8, 8); g.closePath();
        g.fillStyle = '#fff'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#0f2a2f'; g.stroke(); g.restore();
      } else dot(o.x, o.z, 6, p.team === me.team ? '#1fb0b0' : '#f0502c');
    }
    // Defenders are not told where a carried or dropped flare is.
    const f = m.flare, known = f.state === 'planted' || (f.state === 'dropped' && me.team === m.attackers);
    if (known) { g.save(); g.translate(f.x * k, f.z * k); g.rotate(Math.PI / 4); g.fillStyle = '#ff6238'; g.strokeStyle = '#fff'; g.lineWidth = 2; g.fillRect(-6, -6, 12, 12); g.strokeRect(-6, -6, 12, 12); g.restore(); }
  }
}
