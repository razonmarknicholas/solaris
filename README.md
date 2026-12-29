# Solaris

Isang orihinal na 5v5 tactical shooter para sa PC browser at phone. Three.js + TypeScript.

**Ngayon:** practice range. May takbo, counter-strafe, crouch, talon, rifle (Meridian), pistol (Ember), recoil na napag-aaralan, headshot, reload, touch controls at FPS counter. Wala pang rounds, bots, o multiplayer.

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

`dev` = live build sa http://localhost:5173. `check` = types, tests at `dist/index.html` (isang file, puwede sa WebView).
Kailangan ang Node 22.18 pataas.

## Istruktura

| Folder | Laman | Bawal |
|---|---|---|
| `src/sim/` | Lahat ng patakaran: galaw, bala, damage, mapa, mga numero (`rules.ts`) | DOM, Three.js, orasan, `Math.random` |
| `src/client/` | Itsura, tunog, input, HUD | Magpasya kung ano ang nangyari sa laban |
| `test/` | Tests ng `src/sim` | |

`step(world, commands)` lang ang nagpapausad ng laro, 64 beses bawat segundo. `Command` (pindot at direksyon ng tingin) lang ang galing sa player; `GameEvent` ang lumalabas para sa itsura at tunog. Plain data ang `World`, kaya puwedeng ipadala at ulitin.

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
- [ ] 3. Dedicated game server: prediction, interpolation, lag compensation
- [ ] 4. Rounds: 5v5, plant/defuse, palit ng panig
- [ ] 5. Pera at bilihan
- [ ] 6. Unang totoong mapa
- [ ] 7. Agents, 4 muna
- [ ] 8. Bots
- [ ] 9. Hotspot mode
- [ ] 10. Art, tunog, animation
- [ ] 11. Accounts, matchmaking, ranked, anti-cheat
