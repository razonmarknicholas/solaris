# Solaris

Isang orihinal na 5v5 tactical shooter para sa PC browser at phone. Three.js + TypeScript.

**Alam na kulang:** sa laban ng bots, 50–57% ang panalo ng umaatake (`npm run balance`). Itutuloy ang pagbabalanse kapag may agents at totoong playtest na.

**Ngayon:** 5v5 laban sa bots sa mapang Aphelion, at practice range. May rounds, flare (ang bomba ng larong ito) na itinatanim at dini-defuse, palit ng panig pagkatapos ng round 6, minimap, scoreboard at panonood sa kakampi kapag patay. May credits, shield, limang baril, bilihan, at baril na naiiwan sa sahig. Wala pang agents o online.

## Commands

```bash
npm install
```

```bash
npm run dev
```

```bash
npm run check
```

```bash
npm run balance -- 14
```

`balance` = maraming laban ng bots, para makita kung patas ang mapa at mga numero. `dev` = live build sa http://localhost:5173. `check` = types, tests at `dist/index.html` (isang file, puwede sa WebView).
Kailangan ang Node 22.18 pataas.

## Istruktura

| Folder | Laman | Bawal |
|---|---|---|
| `src/sim/` | Lahat ng patakaran: galaw, bala, damage, mapa, mga numero (`rules.ts`) | DOM, Three.js, orasan, `Math.random` |
| `src/client/` | Itsura, tunog, input, HUD | Magpasya kung ano ang nangyari sa laban |
| `test/` | Tests ng `src/sim` | |

`step(world, commands)` lang ang nagpapausad ng laro, 64 beses bawat segundo. `Command` (pindot at direksyon ng tingin) lang ang galing sa player; `GameEvent` ang lumalabas para sa itsura at tunog. Plain data ang `World`, kaya puwedeng ipadala at ulitin.

## Mapa at lisensya

Letra-letrang grid ang mapa sa `src/sim/map.ts`; iisa ang gamit ng banggaan, bala, bots, minimap at itsura. Ang `src/client/mapmesh.ts` ang gumagawa ng 3D at nagbe-bake ng ilaw pagbukas ng laro.

Galing sa [Poly Haven](https://polyhaven.com) (CC0) ang mga texture: `large_grey_tiles`, `stone_block_wall`, `plastered_wall_04`, `weathered_planks`, `blue_metal_plate`. Pinroseso ng `scripts/make-textures.py`. Sariling code ang lahat ng modelo at tunog. Font: Saira Semi Condensed (OFL).

## Mga pinal na desisyon

1. **Online = dedicated server.** Hindi puwedeng host ang player, dahil puwede siyang mandaya. Ang server ang nagpapatakbo ng `step()`. Pindot at tingin lang ang tinatanggap nito, hindi kailanman "natamaan ko siya", posisyon, pera o damage.
2. **Hotspot = host ang isang player.** Magkakaibigan ito at walang internet, kaya tanggap ang panganib. Parehong `src/sim`, ibang transport. Hindi bibilangin sa rank o account ang resulta.
3. Hindi ipapadala ng online server ang kalabang hindi dapat makita, panlaban sa wallhack.
4. Sariling pangalan, mapa, agents, art at tunog. Walang kinopya sa ibang laro.

Hindi nito mapipigilan ang aimbot: totoong pindot at tingin pa rin ang ipinapadala niyon. Hiwalay na detection ang kailangan bago ang ranked.

## Pagkakasunod-sunod

- [x] 0. Setup
- [x] 1. Movement
- [x] 2. Shooting
- [ ] 3. Dedicated game server: prediction, interpolation, lag compensation (itinabi muna; kailangan bago ang online)
- [x] 4. Rounds: 5v5, plant/defuse, palit ng panig
- [x] 5. Pera at bilihan
- [x] 6. Unang mapa: Aphelion (kailangan pa ng playtest ng totoong players)
- [ ] 7. Agents, 4 muna
- [ ] 8. Bots (may basic na; susunod ang paggamit ng skills at pagbili)
- [ ] 9. Art, tunog, animation
- [ ] 10. Hotspot mode, accounts, matchmaking, ranked, anti-cheat
