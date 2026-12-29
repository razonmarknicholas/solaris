# Solaris

Isang orihinal na 5v5 tactical shooter para sa PC browser at phone. Three.js + TypeScript.

**Alam na kulang:** sa laban ng bots, 50–56% ang panalo ng umaatake (`npm run balance`). Bots pa lang ang batayan; kailangan ng totoong playtest.

**Ngayon:** 5v5 laban sa bots sa mapang Aphelion, at practice range. May rounds, flare (ang bomba ng larong ito) na itinatanim at dini-defuse, palit ng panig pagkatapos ng round 6, minimap, scoreboard at panonood sa kakampi kapag patay. May credits, shield, limang baril, bilihan, at baril na naiiwan sa sahig. May apat na agents na may tig-tatlong skill, at ginagamit din ng bots ang mga ito. May online na rin sa sariling dedicated server, pero wala pa itong hosting.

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

## Online

```bash
npm run server
```

Bubuksan nito ang laro at ang game server sa http://localhost:8080. Lalabas lang ang **Play online** kapag galing sa server ang page. Para subukan ang mabagal na koneksyon (ms bawat direksyon):

```bash
LAG=60 npm run server
```

Settings: `PORT`, `LAG`, `MAX_ROOMS`, `ORIGINS`, at `PROXY=1` kung nasa likod ng proxy ng hosting. Sukat ng bigat: `npm run load`.

- Prediction (`src/net/client.ts`): agad gumagalaw ang sarili; inuulit ang mga utos na hindi pa nakikita ng server.
- Lag compensation (`src/server/room.ts`): hanggang 250 ms, tinitingnan ng server kung nasaan ang kalaban noong bumaril ka.
- Panlaban sa wallhack (`sight.ts`, `view.ts`): hindi ipinapadala ang kalabang hindi nakikita ng team mo, pati pera nila at kung nasaan ang flare. Pabilog lang ang lugar ng tunog.
- Walang speedhack: isang utos bawat tick, hanggang 12 tick na habol.
- Hindi ipinapadala ang random na kalat ng bala, kaya hindi ito matatanggal ng cheat.
- Umalis o nadiskonek: bot ang papalit, at 2 minutong nakalaan ang puwesto.

Nasukat: 10 tao sa isang laban ay 1.5% ng isang core at mga 12 KB/s bawat tao.

## Istruktura

| Folder | Laman | Bawal |
|---|---|---|
| `src/sim/` | Lahat ng patakaran: galaw, bala, damage, mapa, mga numero (`rules.ts`) | DOM, Three.js, orasan, `Math.random` |
| `src/client/` | Itsura, tunog, input, HUD | Magpasya kung ano ang nangyari sa laban |
| `src/net/` | Mga mensahe, at ang kopya ng laban sa device ng player | DOM, sockets |
| `src/server/` | Dedicated server: rooms, ano ang puwedeng makita ng bawat isa | Magtiwala sa client |
| `test/` | Tests ng rules at ng server | |

`step(world, commands)` lang ang nagpapausad ng laro, 64 beses bawat segundo. `Command` (pindot at direksyon ng tingin) lang ang galing sa player; `GameEvent` ang lumalabas para sa itsura at tunog. Plain data ang `World`, kaya puwedeng ipadala at ulitin.

## Agents

English lang ang lahat ng text sa laro. Nasa `src/sim/agents.ts` ang mga numero, sa `skills.ts` ang patakaran, at sa `src/client/skillfx.ts` ang itsura.

| Agent | Role | Q, libre bawat round | E, binibili | X, 6 puntos |
|---|---|---|---|---|
| Comet | Duelist | Dash | Flash | Overdrive |
| Umbra | Controller | Smoke | Cinder | Eclipse |
| Beacon | Sentinel | Mend | Barrier | Second Dawn |
| Lance | Initiator | Radar | Shock | Sunfall |

Isang puntos sa bawat kill, kamatayan, tanim at defuse. Kung ano ang humaharang sa tingin sa screen ay siya ring humaharang sa bots (`sight.ts`).

## Mapa at lisensya

Letra-letrang grid ang mapa sa `src/sim/map.ts`; iisa ang gamit ng banggaan, bala, bots, minimap at itsura.

Ang itsura ay nakahanda na bago pa buksan ang laro, at nasa `src/client/gen/` ang resulta:

| File | Ginagawa |
|---|---|
| `src/client/mapgeo.ts` | Hugis ng mapa mula sa grid. Ito rin ang binabasa ng baker, kaya laging tugma |
| `scripts/bake/light.py` | Ilaw ng langit, ilawan at talbog, kinalkula sa Blender (Cycles) |
| `scripts/bake/people.py`, `wardrobe.py`, `human.py` | Mga agent: totoong katawan at mukha (MakeHuman base mesh), damit, buhok, pintura, portrait at kamay sa first person |
| `scripts/bake/models.py` | Mga baril, inukit sa code |
| `scripts/make-sounds.py` | Yabag, kasa, putok mula sa malayo, tama, kill sound at tunog ng menu |
| `scripts/bake/props.py`, `sky.py` | Bundok, pinto, ilawan, tubo at langit |
| `scripts/make-textures.py` | Mga surface: kulay, umbok at gaspang |
| `src/client/mapmesh.ts`, `models.ts`, `shadows.ts` | Pagguhit: iisang araw at langit ang nag-iilaw sa mapa, tao at baril |

**Kapag binago ang `mapgeo.ts` o ang grid, kailangang i-bake ulit ang ilaw**, kung hindi ay mali ang mga anino. Mga 10 minuto ang Aphelion sa 4 na CPU core:

```bash
pip install bpy numpy pillow scikit-image
```

```bash
node scripts/bake/dump.ts /tmp/bake
```

```bash
python3 scripts/bake/light.py /tmp/bake/aphelion /tmp/bake/sky.hdr aphelion 96
```

Ang `sky.hdr` ay galing sa `scripts/bake/sky.py`. Ang range ay `/tmp/bake/range` at `range`. Kapag binago ang mga baril, `models.py` lang ang patakbuhin.

Para sa mga agent, kunin muna ang MakeHuman data (CC0) na kasama ng `anny` package, saka patakbuhin ang `people.py` (mga 3 minuto):

```bash
pip download --no-deps anny==0.6.2 -d /tmp/anny
```

```bash
python3 -m zipfile -e /tmp/anny/anny-0.6.2-py3-none-any.whl /tmp/anny/x
```

```bash
python3 scripts/bake/people.py /tmp/anny/x/anny/data/mpfb2
```

Ang `mpfb2` folder lang ang ginagamit, CC0 ito. Hindi ginagamit ang code ng anny, ang `soma` data o ang `smplx`.

Galing sa [Poly Haven](https://polyhaven.com), lahat CC0:

- **Surface:** `large_floor_tiles_02`, `sandstone_blocks_08`, `painted_plaster_wall`, `oak_wood_planks`, `blue_metal_plate`, `sandstone_blocks_05`, `rectangular_paving`
- **Gamit:** `namaqualand_cliff_01`, `industrial_wall_lamp`, `modular_industrial_pipes_01`, `security_camera_01`, `large_castle_door`
- **Langit:** `wasteland_clouds_puresky`

Ang katawan, mukha at rig ng mga agent ay mula sa [MakeHuman / MPFB2](https://github.com/makehumancommunity/mpfb2) assets (CC0). Sariling disenyo ang hugis, damit, buhok at kulay nila.

Mga tunog, lahat CC0:

- [The Free Firearm Sound Library](https://opengameart.org/content/the-free-firearm-sound-library): putok ng mga baril, malapit (`scripts/make-gunshots.py`) at malayo (`scripts/make-sounds.py`)
- [Fantozzi's Footsteps](https://opengameart.org/content/fantozzis-footsteps-grasssand-stone): yabag sa bato
- [100 CC0 SFX](https://opengameart.org/content/100-cc0-sfx): kasa, magazine at pagbagsak ng gamit
- [Interface Sounds](https://opengameart.org/content/interface-sounds) ni Kenney: bili, tanggi at menu

Sariling gawa ang mga baril, galaw, icon, kill at headshot sound, at ibang tunog. Font: Saira Semi Condensed (OFL).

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
- [x] 3. Dedicated game server: prediction, interpolation, lag compensation (wala pang hosting)
- [x] 4. Rounds: 5v5, plant/defuse, palit ng panig
- [x] 5. Pera at bilihan
- [x] 6. Unang mapa: Aphelion (kailangan pa ng playtest ng totoong players)
- [x] 7. Agents: Comet, Umbra, Beacon, Lance
- [x] 8. Bots: nagpaplano, bumibili at gumagamit ng skills, tatlong antas
- [x] 9. Art, tunog, animation (kailangan pa ng sukat sa totoong phone)
- [ ] 10. Hotspot mode, accounts, matchmaking, ranked, anti-cheat
