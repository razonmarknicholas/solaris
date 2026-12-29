# Solaris sa Unreal Engine 5

Ang plano: itatayo ulit ang Solaris sa UE5, mula sa libreng **Lyra Starter Game** ng Epic. Isa na itong buong shooter, may mga karakter, baril, animation, HUD at multiplayer na may dedicated server.
Dadalhin natin mula sa lumang bersyon ang mga patakaran at numero: mga baril, rounds, bilihan at skills. Nasa `ue5/data/` ang mga ito.
Android app at PC download ang ilalabas. Wala nang browser.

## 1. Ano ang kailangan ng PC
| | Pinakamababa | Mas maganda |
|---|---|---|
| OS | Windows 10/11 64-bit | Windows 11 |
| CPU | 4 core | 8 core o higit |
| RAM | 16 GB | 32 GB |
| Graphics card | NVIDIA GTX 1080 / AMD RX 6600, 8 GB VRAM | RTX 3060 o mas mataas |
| Storage | 150 GB na libre, SSD | 300 GB SSD |

Kapag mas mahina ang PC mo rito, puwede pa ring gamitin ang UE5, pero babagal ito, at ang Lumen at Nanite ay kailangang patayin habang gumagawa.

## 2. I-install (isang beses lang)
1. **Epic Games Launcher:** i-download sa epicgames.com, saka mag-login o gumawa ng account.
2. **Unreal Engine 5:** sa Launcher, buksan ang Unreal Engine, saka Library, saka i-click ang **+**. Piliin ang pinakabagong 5.x, saka Install.
3. **Visual Studio 2022 Community (libre):** piliin ang "Game development with C++" sa installer.
4. **Lyra Starter Game:** sa Launcher, buksan ang Fab o Samples, hanapin ang "Lyra Starter Game", saka Create Project. Pangalanan itong `Solaris`.
5. **Git** at **Node.js 22:** para mapatakbo ang `scripts/export-ue.ts`.
6. **Claude Code sa PC mo:** buksan ang terminal sa folder ng proyekto, saka patakbuhin ang `claude`. Doon na ako makakatulong nang direkta.

## 3. Ano ang gagawin natin, sunod-sunod
1. **Patakbuhin muna ang Lyra kung ano ito.** Tingnan kung ilang FPS ang PC mo.
2. **Palitan ang pangalan at kulay:** ang Solaris logo at mga text sa English.
3. **Ilipat ang mga numero:** i-import ang `ue5/data/*.csv` bilang DataTables. Gagamitin ng mga baril at rounds ang mga numerong iyon.
4. **Bomb mode:** pagtanim at pag-defuse ng flare, 12 rounds, palit ng panig, at bilihan. Wala ito sa Lyra, kaya gagawin natin ito.
5. **Apat na agents at kanilang skills:** gamit ang Gameplay Ability System na kasama na sa Lyra.
6. **Mapa:** ang Aphelion, gamit ang libreng assets sa Fab.
7. **Dedicated server:** kasama na sa Lyra. Ise-setup natin ang server build.
8. **Android build:** saka i-test sa totoong phone.

## 4. Mga libreng assets na puwedeng gamitin
- **Lyra:** ang mga karakter, baril at animation nito ay libre para sa mga proyekto sa Unreal.
- **Paragon** (Epic): mga propesyonal na karakter, libre sa Unreal.
- **Fab:** may libreng assets bawat buwan. Basahin ang lisensya ng bawat isa.
- **Poly Haven:** CC0, libre kahit saan.

Sariling pangalan, mapa, karakter at tunog ang gagamitin natin. Hindi natin kokopyahin ang anumang galing sa Valorant.

## 5. Ang mga file sa folder na ito
`ue5/data/` ay galing sa `node scripts/export-ue.ts`. Patakbuhin ulit ito kapag binago ang mga numero sa `src/sim`.

| File | Laman |
|---|---|
| `Weapons.csv` | presyo, damage, rate ng putok, bala, reload, spread at recoil ng 5 baril |
| `Agents.csv` | apat na agent, papel nila, at kanilang Q / E / X na skills |
| `Skills.csv` | bawat skill: paano itinututok at ang mga numero nito |
| `Shop.csv` | ang mga nabibili |
| `Rules.csv` | galaw, katawan, rounds, bomba at pera |

**Mahalaga:** sentimetro ang sukat sa Unreal, kaya ang lahat ng layo at bilis dito ay pinarami ng 100. Halimbawa, ang takbo ay 460 cm/s (dating 4.6 m/s). Segundo pa rin ang oras.
