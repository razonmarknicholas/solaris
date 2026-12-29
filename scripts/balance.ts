// Plays bot-only matches and prints how rounds end. Usage: npm run balance -- 30
// Each difficulty runs in its own process, so the three finish together.
import { spawn } from 'node:child_process';
import { createMatch } from '../src/sim/match.ts';
import { APHELION } from '../src/sim/map.ts';
import { step } from '../src/sim/world.ts';

const games = Number(process.argv[2] ?? 20);
if (process.argv[3] === undefined) {
  for (const skill of [0, 1, 2]) spawn(process.execPath, [import.meta.filename, String(games), String(skill)], { stdio: 'inherit' });
} else {
  const skill = Number(process.argv[3]);
  let rounds = 0, attack = 0, first = 0, plants = 0, seconds = 0;
  const reasons: Record<string, number> = {}, sites: Record<string, number> = {};
  for (let g = 0; g < games; g++) {
    const w = createMatch(APHELION, { seed: 100 + g, skill, humans: 0 });
    while (w.match!.phase !== 'over') {
      for (const e of step(w, new Map())) {
        if (e.type === 'planted') { plants++; sites[w.match!.flare.site] = (sites[w.match!.flare.site] ?? 0) + 1; }
        if (e.type === 'round-end') { rounds++; if (e.winner === 0) first++; if (e.winner === w.match!.attackers) attack++; reasons[e.reason] = (reasons[e.reason] ?? 0) + 1; }
      }
    }
    seconds += w.tick / 64;
  }
  const pct = (n: number) => `${Math.round((100 * n) / rounds)}%`;
  console.log(['easy', 'normal', 'hard'][skill], { rounds, attackWins: pct(attack), firstTeamWins: pct(first), planted: pct(plants), secondsPerRound: Math.round(seconds / rounds), reasons, sites });
}
