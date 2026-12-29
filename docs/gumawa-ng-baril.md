# Paano gumawa ng sariling baril para sa Solaris (Blender)

Para ito sa nagsisimula pa lang sa 3D. Libre ang lahat ng gagamitin.
Sariling disenyo ang gagawin mo: puwedeng kumuha ng inspirasyon sa istilo ng ibang laro, pero huwag kopyahin ang hugis, pangalan o logo ng totoong baril o ng baril sa ibang laro.

## 1. Ihanda
1. **Blender:** i-download sa blender.org (libre).
2. **Mouse na may gulong**, hindi lang touchpad. Mas madali ang paggalaw sa 3D.
3. **Reference:** gumuhit ng sarili mong disenyo mula sa gilid, kahit sa papel lang. O gumawa ng larawan sa Gemini ("side view concept art of an original sci-fi pistol, plain white background").

## 2. Mag-aral muna (mga 1–2 linggo)
Sa YouTube, sundan ito nang sunod-sunod:
1. **Blender Guru, "Blender Beginner Tutorial" (ang donut).** Matututunan dito ang paggalaw sa Blender, modeling, materials at render.
2. **"Blender hard surface modeling for beginners".** Matututunan dito ang bevel, boolean at subdivision, ang mga ginagamit sa baril.
3. **"Blender low poly gun" o "Blender game ready weapon".** Matututunan dito ang paggawa ng baril na pang-laro.

Huwag laktawan ang donut. Doon nanggagaling ang lahat ng susunod.

## 3. Ang proseso sa baril
1. **Ilagay ang reference** sa likod: Add, Image, Reference. Itapat sa gilid na view (pindutin ang 3 sa numpad).
2. **I-block out:** gumawa ng magaspang na hugis gamit ang mga kahon para sa slide, frame at hawakan. Ayusin muna ang proporsyon bago ang detalye.
3. **Hiwa-hiwalay na piyesa:** slide, frame o hawakan, magazine, trigger, at hammer kung meron. Kailangan ito para gumalaw ang slide at mahugot ang magazine sa reload.
4. **Detalye:** serrations sa slide, ejection port, sights at trigger guard. Gamitin ang Bevel modifier para kuminang ang mga gilid.
5. **UV unwrap:** piliin ang lahat, pindutin ang U, saka Smart UV Project.
6. **Materials o textures:** puwedeng simpleng kulay muna. Mas maganda kung may texture painting, o gamitin ang libreng Substance alternatives gaya ng Material Maker o ArmorPaint.

## 4. Ang kailangan ng laro
| Bagay | Halaga |
|---|---|
| Sukat | totoong metro. Mga 0.19 m ang haba ng pistol |
| Bilang ng triangles | 5,000–15,000 para sa pistol |
| Textures | hanggang 2048 × 2048, PBR (Base Color, Roughness, Metallic, Normal) |
| Pangalan ng piyesa | `slide`, `frame`, `magazine`, `trigger`, `hammer` (English) |
| Origin | nasa hawakan, kung saan humahawak ang kamay |
| Harap ng baril | nakaturo sa −Y sa Blender (Front view) |

Para makita ang bilang ng triangles: sa ibaba ng Blender, right-click ang status bar, saka i-check ang **Scene Statistics**.

## 5. I-export
1. File, Export, **glTF 2.0 (.glb)**.
2. Format: **glTF Binary (.glb)**.
3. I-check ang **Apply Modifiers**.
4. I-save bilang `pistol.glb`.
5. **I-upload dito sa chat.** Ako na ang maglalagay nito sa laro: posisyon sa kamay, galaw ng slide kapag pumutok, at reload.

## 6. Kung gusto mong sundan ang paraan ng mga propesyonal
Ito ang mga ginagamit ng mga studio, at ang libreng kapalit ng bawat isa:

| Gamit | Bayad na tool | Libreng kapalit |
|---|---|---|
| Modeling | Maya, 3ds Max | Blender |
| Sculpting ng pinong detalye | ZBrush | Blender Sculpt mode |
| Texture painting | Substance 3D Painter | ArmorPaint, Material Maker, Blender Texture Paint |
| Pag-edit ng larawan | Photoshop | Krita, GIMP |
| Engine | Unreal Engine | Unreal (libre hanggang kumita nang malaki), o ang Three.js natin |

Ang proseso nila: magaspang na hugis, saka high-poly na may maraming detalye, saka low-poly na pang-laro. Ang detalye ng high-poly ay inililipat sa low-poly gamit ang **baking** ng normal map, saka pinipinturahan ang textures.

## 7. Tips
- **Proporsyon muna bago detalye.** Kapag mali ang laki ng hawakan, kahit gaano kaganda ang detalye, pangit pa rin.
- **I-upload ang progress** (screenshot o .glb) kahit hindi pa tapos. Titingnan ko ang proporsyon at mga sukat bago ka magpatuloy.
- **Isang baril muna.** Kapag natapos mo ang una, mas mabilis na ang mga susunod.
