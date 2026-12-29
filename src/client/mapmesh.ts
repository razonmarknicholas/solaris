// Draws a map: generated geometry, light baked by scripts/bake, and photographed surfaces.
// The sun's own light is kept apart from the rest, so that bumps catch it and people can block it.
import * as THREE from 'three';
import { CELL, WALL_HEIGHT, cellHeight } from '../sim/map.ts';
import type { GameMap } from '../sim/map.ts';
import { LAYERS, SUN_DIR, buildGeometry } from './mapgeo.ts';
import type { Geometry, MapGeometry } from './mapgeo.ts';
import floorC from './tex/floor.webp'; import blockC from './tex/block.webp'; import plasterC from './tex/plaster.webp'; import woodC from './tex/wood.webp'; import metalC from './tex/metal.webp'; import roughC from './tex/rough.webp'; import siteC from './tex/site.webp';
import floorN from './tex/floor-n.webp'; import blockN from './tex/block-n.webp'; import plasterN from './tex/plaster-n.webp'; import woodN from './tex/wood-n.webp'; import metalN from './tex/metal-n.webp'; import roughN from './tex/rough-n.webp'; import siteN from './tex/site-n.webp';
import p0 from './gen/prop-0.webp'; import p0n from './gen/prop-0n.webp'; import p1 from './gen/prop-1.webp'; import p1n from './gen/prop-1n.webp'; import p2 from './gen/prop-2.webp'; import p2n from './gen/prop-2n.webp'; import p3 from './gen/prop-3.webp'; import p3n from './gen/prop-3n.webp'; import p4 from './gen/prop-4.webp'; import p4n from './gen/prop-4n.webp';
import propBytes from './gen/props.bin'; import propTable from './gen/props.json';
import skyImage from './gen/sky.webp';
import aphelionLight from './gen/aphelion-light.webp'; import aphelionSun from './gen/aphelion-sun.webp'; import aphelionFar from './gen/aphelion-far.bin';
import rangeLight from './gen/range-light.webp'; import rangeSun from './gen/range-sun.webp'; import rangeFar from './gen/range-far.bin';

export const SUN = new THREE.Vector3(...SUN_DIR).normalize();
const BAKED = {
  Aphelion: { light: aphelionLight, sun: aphelionSun, far: aphelionFar },
  'Aphelion range': { light: rangeLight, sun: rangeSun, far: rangeFar },
} as Record<string, { light: string; sun: string; far: Uint8Array }>;

/** Shared by everything the sun lights. `shadow` is drawn each frame by shadows.ts. */
export const sunlight = {
  shadowMap: { value: null as THREE.Texture | null },
  shadowMatrix: { value: new THREE.Matrix4() },
  shadowOn: { value: 0 },
};

/** The sun, the sky's reflection, haze and the shadow of people. Used by the map and by the people in it. */
export const LIGHT_GLSL = `
  const vec3 SUN=vec3(${SUN.toArray().map((x) => x.toFixed(5)).join(',')}), SUN_COLOUR=vec3(2.1,1.66,1.18);
  uniform highp sampler2DShadow shadowMap; uniform mat4 shadowMatrix; uniform float shadowOn;
  float peopleShadow(vec3 p){
    if(shadowOn<.5) return 1.;
    vec3 s=(shadowMatrix*vec4(p,1.)).xyz;
    if(any(lessThan(s,vec3(.004)))||any(greaterThan(s,vec3(.996)))) return 1.;
    float t=0.; vec2 px=1./vec2(textureSize(shadowMap,0));
    for(int i=0;i<9;i++){ vec2 o=vec2(float(i%3)-1.,float(i/3)-1.)*1.3; t+=texture(shadowMap,vec3(s.xy+o*px,s.z-.0012)); }
    return t/9.;
  }
  vec3 skyGlow(float up){ return mix(vec3(.78,.70,.56),vec3(.34,.58,.66),smoothstep(-.1,.7,up)); }
  /** ambient: light from everywhere but the sun. seen: how much of the sun reaches this point. */
  vec3 shade(vec3 albedo,vec3 N,vec3 V,float rough,float metal,vec3 ambient,float seen){
    float nl=max(dot(N,SUN),0.), nv=max(dot(N,V),.02); vec3 H=normalize(SUN+V); float nh=max(dot(N,H),0.), vh=max(dot(V,H),0.);
    vec3 f0=mix(vec3(.04),albedo,metal), sun=SUN_COLOUR*seen;
    float a=max(rough*rough,.03), a2=a*a, d=nh*nh*(a2-1.)+1., k=(rough+1.)*(rough+1.)*.125;
    vec3 F=f0+(1.-f0)*pow(1.-vh,5.);
    vec3 spec=F*(a2/(d*d))*.25/((nl*(1.-k)+k)*(nv*(1.-k)+k));
    float open=clamp(dot(ambient,vec3(.33))*1.5,0.,1.);
    vec3 Fr=f0+(max(vec3(1.-rough),f0)-f0)*pow(1.-nv,5.);
    vec3 c=albedo*(1.-metal)*(ambient+sun*nl)+min(spec,vec3(6.))*sun*nl*.8;
    return c+Fr*skyGlow(reflect(-V,N).y)*open*(1.-rough*.55);
  }
  vec3 haze(vec3 c,float far){ return mix(c,vec3(.80,.76,.64),1.-exp(-max(far-16.,0.)*.0052)); }`;

export interface Arena { group: THREE.Group; fences: THREE.Mesh; ready: Promise<void> }

export function buildArena(map: GameMap): Arena {
  const g = buildGeometry(map), baked = BAKED[map.name], group = new THREE.Group();
  const light = picture(baked.light), sun = picture(baked.sun), decals = decalsOf(map), pictures = surfaces();
  const uniforms = { ...sunlight, colours: pictures.map[0], normals: pictures.map[1], light: { value: light.texture }, sunMap: { value: sun.texture }, ...decals };
  group.add(meshOf(g.solid, material(uniforms, 'LIGHTMAP')));
  const near = g.far.position.length / 3;
  g.far.light = new Float32Array(0);
  group.add(meshOf(g.far, material(uniforms, 'VERTEX'), baked.far.subarray(0, near * 4)));
  group.add(meshOf(propsOf(g), material({ ...uniforms, colours: pictures.props[0], normals: pictures.props[1] }, 'VERTEX', 'PROPS'), baked.far.subarray(near * 4)));
  const fences = buildFences(map);
  group.add(fences);
  return { group, fences, ready: Promise.all([light.ready, sun.ready, pictures.ready]).then(() => undefined, () => undefined) };
}

function meshOf(g: Geometry, m: THREE.Material, light?: Uint8Array): THREE.Mesh {
  const b = new THREE.BufferGeometry();
  b.setAttribute('position', new THREE.BufferAttribute(g.position, 3));
  b.setAttribute('normal', new THREE.BufferAttribute(Int8Array.from(g.normal, (x) => Math.round(x * 127)), 3, true));
  b.setAttribute('color', new THREE.BufferAttribute(Uint16Array.from(g.color, (x) => Math.min(65535, x * 16384)), 3, true));
  b.setAttribute('uvw', new THREE.BufferAttribute(g.uvw, 3));
  if (light) b.setAttribute('baked', new THREE.BufferAttribute(light, 4, true)); else b.setAttribute('at', new THREE.BufferAttribute(g.light, 2));
  b.setIndex(new THREE.BufferAttribute(g.index, 1));
  const mesh = new THREE.Mesh(b, m);
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/** Every prop of a map as one mesh, in the order the baker saw them. */
function propsOf(g: MapGeometry): Geometry {
  type Model = { scale: number; span: number; at: number; vertices: number; index: number };
  const models = propTable.models as Record<string, Model>, total = { v: 0, i: 0 };
  for (const p of g.props) { total.v += models[p.kind].vertices; total.i += models[p.kind].index; }
  const out: Geometry = { position: new Float32Array(total.v * 3), normal: new Float32Array(total.v * 3), color: new Float32Array(total.v * 3).fill(1), uvw: new Float32Array(total.v * 3), light: new Float32Array(0), index: new Uint32Array(total.i) };
  const data = new DataView(propBytes.buffer, propBytes.byteOffset, propBytes.byteLength), n = new THREE.Vector3();
  let v = 0, i = 0;
  for (const p of g.props) {
    const m = models[p.kind], c = Math.cos(p.yaw), s = Math.sin(p.yaw), [sx, sy, sz] = p.scale, k = m.scale / 32767;
    for (let j = 0; j < m.vertices; j++) {
      const o = m.at + j * 14, x = data.getInt16(o, true) * k * sx, y = data.getInt16(o + 2, true) * k * sy, z = data.getInt16(o + 4, true) * k * sz, w = (v + j) * 3;
      out.position[w] = p.at[0] + c * x + s * z; out.position[w + 1] = p.at[1] + y; out.position[w + 2] = p.at[2] - s * x + c * z;
      n.set(data.getInt8(o + 6) / sx, data.getInt8(o + 7) / sy, data.getInt8(o + 8) / sz).normalize();
      out.normal[w] = c * n.x + s * n.z; out.normal[w + 1] = n.y; out.normal[w + 2] = -s * n.x + c * n.z;
      out.uvw[w] = (data.getUint16(o + 10, true) / 65535) * m.span; out.uvw[w + 1] = (data.getUint16(o + 12, true) / 65535) * m.span; out.uvw[w + 2] = data.getUint8(o + 9);
    }
    const at = m.at + m.vertices * 14;
    for (let j = 0; j < m.index; j++) out.index[i++] = data.getUint16(at + j * 2, true) + v;
    v += m.vertices;
  }
  return out;
}

// --- pictures -------------------------------------------------------------------------------------

async function pixels(src: string, size: number): Promise<Uint8ClampedArray> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, size, size);
  return g.getImageData(0, 0, size, size).data;
}
function picture(src: string): { texture: THREE.Texture; ready: Promise<void> } {
  const img = new Image(), texture = new THREE.Texture(img);
  texture.flipY = false; texture.generateMipmaps = false; texture.minFilter = THREE.LinearFilter;
  img.src = src;
  return { texture, ready: img.decode().then(() => { texture.needsUpdate = true; }) };
}
function stack(size: number, sources: readonly (string | ((g: CanvasRenderingContext2D, size: number) => void))[], srgb: boolean): { texture: THREE.DataArrayTexture; ready: Promise<void> } {
  const data = new Uint8Array(size * size * 4 * sources.length).fill(srgb ? 168 : 128), texture = new THREE.DataArrayTexture(data, size, size, sources.length);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true; texture.anisotropy = 8;
  if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  texture.needsUpdate = true;
  const ready = Promise.all(sources.map(async (s, layer) => {
    if (typeof s === 'string') { data.set(await pixels(s, size), layer * size * size * 4); return; }
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    s(g, size);
    data.set(g.getImageData(0, 0, size, size).data, layer * size * size * 4);
  })).then(() => { texture.needsUpdate = true; });
  return { texture, ready };
}

let detail = 1024;
/** Must be set before the first map is built. */
export function useSmallTextures(): void { detail = 512; }

type Slot = { value: THREE.Texture };
let shared: { map: [Slot, Slot]; props: [Slot, Slot]; ready: Promise<void> } | null = null;
function surfaces(): NonNullable<typeof shared> {
  if (shared) return shared;
  const flat = (g: CanvasRenderingContext2D, s: number) => { g.fillStyle = 'rgb(128,128,225)'; g.fillRect(0, 0, s, s); };
  const mapC = stack(detail, [floorC, blockC, plasterC, woodC, metalC, roughC, siteC, banner, sign], true), mapN = stack(detail, [floorN, blockN, plasterN, woodN, metalN, roughN, siteN, flat, flat], false);
  const propC = stack(512, [p0, p1, p2, p3, p4], true), propN = stack(512, [p0n, p1n, p2n, p3n, p4n], false);
  if (LAYERS.length !== 9) throw new Error('map layers and pictures differ');
  return (shared = { map: [{ value: mapC.texture }, { value: mapN.texture }], props: [{ value: propC.texture }, { value: propN.texture }], ready: Promise.all([mapC.ready, mapN.ready, propC.ready, propN.ready]).then(() => undefined) });
}

/** Ink is where the picture is see-through: the shader fills it with a pale colour. */
function ink(g: CanvasRenderingContext2D, draw: () => void): void { g.globalCompositeOperation = 'destination-out'; g.fillStyle = g.strokeStyle = '#000'; draw(); g.globalCompositeOperation = 'source-over'; }
function eclipse(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.lineWidth = r * 0.11;
  g.beginPath(); g.arc(x, y, r * 0.56, 0, 7); g.stroke();
  g.beginPath(); g.arc(x, y, r * 0.4, 0.5, 3.6); g.arc(x + r * 0.1, y - r * 0.16, r * 0.34, 3.4, 0.7, true); g.fill();
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2, l = i % 2 ? 0.8 : 1; g.lineWidth = r * (i % 2 ? 0.05 : 0.085); g.beginPath(); g.moveTo(x + Math.cos(a) * r * 0.7, y + Math.sin(a) * r * 0.7); g.lineTo(x + Math.cos(a) * r * l, y + Math.sin(a) * r * l); g.stroke(); }
}
function banner(g: CanvasRenderingContext2D, s: number): void {
  g.fillStyle = 'rgb(168,168,168)'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 9; i++) { const x = ((i + 0.5) / 9) * s, w = s / 9, f = g.createLinearGradient(x - w / 2, 0, x + w / 2, 0); f.addColorStop(0, 'rgba(0,0,0,.2)'); f.addColorStop(0.5, 'rgba(255,255,255,.1)'); f.addColorStop(1, 'rgba(0,0,0,.2)'); g.fillStyle = f; g.fillRect(x - w / 2, 0, w, s); }
  g.fillStyle = 'rgba(0,0,0,.12)'; for (let y = 0; y < s; y += 4) g.fillRect(0, y, s, 1);
  ink(g, () => { g.save(); g.scale(1, 0.486); eclipse(g, s / 2, s * 0.86, s * 0.36); g.restore(); g.fillRect(0, s * 0.955, s, s * 0.045); g.fillRect(s * 0.07, 0, s * 0.02, s); g.fillRect(s * 0.91, 0, s * 0.02, s); });
}
function sign(g: CanvasRenderingContext2D, s: number): void {
  g.fillStyle = 'rgb(168,168,168)'; g.fillRect(0, 0, s, s);
  ink(g, () => { g.save(); g.scale(0.24, 1); write(g, '←  A        B  →', s / 2 / 0.24, s * 0.55, s * 0.72); g.restore(); });
}
function write(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number): void { g.font = `600 ${size}px Saira, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, x, y); }

/** Paint on the ground: the two site letters and the sundial in the middle. The floor's own shader lays them down. */
function decalsOf(map: GameMap): { paint: Slot; spots: { value: THREE.Vector4[] } } {
  const c = document.createElement('canvas'), S = 512, g = c.getContext('2d')!;
  c.width = S * 3; c.height = S;
  g.fillStyle = g.strokeStyle = '#fff';
  const spots = [0, 1, 2].map(() => new THREE.Vector4(0, 0, -1, 0));
  ['A', 'B'].forEach((s, i) => {
    const cells = [...map.cells].flatMap((ch, k) => (ch === s ? [k] : []));
    if (!cells.length) return;
    g.lineWidth = 16; g.beginPath(); g.arc(S * (i + 0.5), S / 2, S * 0.46, 0, 7); g.stroke();
    g.lineWidth = 5; g.beginPath(); g.arc(S * (i + 0.5), S / 2, S * 0.42, 0, 7); g.stroke(); write(g, s, S * (i + 0.5), S * 0.545, S * 0.72);
    const mean = (f: (k: number) => number) => (cells.reduce((a, k) => a + f(k), 0) / cells.length + 0.5) * CELL;
    spots[i].set(mean((k) => k % map.width), mean((k) => Math.floor(k / map.width)), 2.3, i);
  });
  const pillar = map.cells.indexOf('o');
  if (pillar >= 0) {
    g.save(); g.translate(S * 2.5, S / 2); g.lineWidth = 6;
    for (const r of [0.485, 0.35]) { g.beginPath(); g.arc(0, 0, S * r, 0, 7); g.stroke(); }
    for (let i = 0; i < 48; i++) { g.save(); g.rotate((i / 48) * Math.PI * 2); g.lineWidth = i % 4 ? 2.5 : 9; g.beginPath(); g.moveTo(0, S * (i % 4 ? 0.43 : 0.37)); g.lineTo(0, S * 0.465); g.stroke(); g.restore(); }
    g.restore();
    spots[2].set((pillar % map.width) * CELL + CELL, Math.floor(pillar / map.width) * CELL + CELL, 5.9, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.flipY = false; t.anisotropy = 8;
  return { paint: { value: t }, spots: { value: spots } };
}

function material(uniforms: Record<string, { value: unknown }>, ...flags: string[]): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms, defines: Object.fromEntries(flags.map((f) => [f, 1])),
    vertexShader: `
      attribute vec3 color; attribute vec3 uvw;
      varying vec3 vTint, vUvw, vP, vN;
      #ifdef LIGHTMAP
        attribute vec2 at; varying vec2 vAt;
      #else
        attribute vec4 baked; varying vec4 vBaked;
      #endif
      void main(){
        vTint=color*4.; vUvw=uvw; vP=position; vN=normal;
        #ifdef LIGHTMAP
          vAt=at;
        #else
          vBaked=vec4(baked.rgb*baked.rgb*4.,baked.a);
        #endif
        gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      precision highp sampler2DArray;
      uniform sampler2DArray colours, normals; uniform sampler2D light, sunMap, paint; uniform vec4 spots[3];
      varying vec3 vTint, vUvw, vP, vN;
      #ifdef LIGHTMAP
        varying vec2 vAt;
      #else
        varying vec4 vBaked;
      #endif
      ${LIGHT_GLSL}
      void main(){
        vec3 N=normalize(vN), view=cameraPosition-vP; float far=length(view); vec3 V=view/far;
        float layer=floor(vUvw.z+.5);
        #ifdef PROPS
          if(layer>200.){ gl_FragColor=vec4(vec3(1.,.72,.42)*1.5,1.); }
          else {
        #endif
        vec4 c=texture(colours,vec3(vUvw.xy,layer)); vec3 q=texture(normals,vec3(vUvw.xy,layer)).rgb;
        #ifdef PROPS
          vec3 albedo=c.rgb; float rough=.72, metal=0.; vec2 tilt=(q.xy*2.-1.);
        #else
          // A slow wander in brightness hides the repeat of the pictures.
          float wander=texture(colours,vec3(vP.xz*.021+vP.y*.013,2.)).g*2.5;
          vec3 albedo=vTint*c.rgb*2.5*mix(.86,1.1,smoothstep(.75,1.25,wander)); float rough=clamp(q.b*1.05,.2,1.), metal=layer==4.?.55:0.; vec2 tilt=(q.xy*2.-1.)*(layer==5.?.8:1.15);
          albedo=mix(vec3(.74,.67,.54),albedo,c.a);
          if(N.y>.9&&vP.y<.05&&layer!=4.) for(int i=0;i<3;i++){
            vec2 d=(vP.xz-spots[i].xy)/max(spots[i].z,.01);
            if(spots[i].z>0.&&max(abs(d.x),abs(d.y))<1.){
              float a=texture(paint,vec2((d.x*.5+.5+float(i))/3.,d.y*.5+.5)).a, wear=smoothstep(.55,.95,c.g*2.5);
              albedo=mix(albedo,i==2?vec3(.34,.2,.09):vec3(.74,.67,.56),a*(.35+.55*wear));
            }
          }
        #endif
        // Tangent frame from the slope of the texture coordinates on screen.
        vec3 px=dFdx(vP), py=dFdy(vP); vec2 ux=dFdx(vUvw.xy), uy=dFdy(vUvw.xy);
        vec3 a=cross(py,N), b=cross(N,px), T=a*ux.x+b*uy.x, B=a*ux.y+b*uy.y; float m=max(dot(T,T),dot(B,B));
        vec3 M=N;
        if(m>0.){ m=inversesqrt(m); M=normalize(N+(T*tilt.x-B*tilt.y)*m*exp(-far*.03)); }
        #ifdef LIGHTMAP
          vec3 ambient=texture(light,vAt).rgb; ambient*=ambient*4.; float seen=texture(sunMap,vAt).r;
        #else
          vec3 ambient=vBaked.rgb; float seen=vBaked.a;
        #endif
        ambient*=1.+.55*(M.y-N.y)+.35*dot(M-N,V);
        if(seen>.01&&dot(N,SUN)>0.) seen*=peopleShadow(vP); else seen=0.;
        gl_FragColor=vec4(haze(shade(albedo,M,V,rough,metal,ambient,seen),far),1.);
        #ifdef PROPS
          }
        #endif
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** The orange curtains that hold both teams back before a round. */
function buildFences(map: GameMap): THREE.Mesh {
  const pos: number[] = [], zone = (cx: number, cz: number) => /[tc]/i.test(map.cells[cz * map.width + cx] ?? '#');
  const wall = (x0: number, z0: number, x1: number, z1: number) => {
    const h = 2.6;
    pos.push(x0, 0, z0, x1, 0, z1, x1, h, z1, x0, 0, z0, x1, h, z1, x0, h, z0);
  };
  for (let cz = 1; cz < map.depth - 1; cz++) for (let cx = 1; cx < map.width - 1; cx++) {
    if (!zone(cx, cz)) continue;
    const x = cx * CELL, z = cz * CELL, open = (a: number, b: number) => !zone(a, b) && cellHeight(map, a, b) < WALL_HEIGHT;
    if (open(cx - 1, cz)) wall(x, z, x, z + CELL);
    if (open(cx + 1, cz)) wall(x + CELL, z, x + CELL, z + CELL);
    if (open(cx, cz - 1)) wall(x, z, x + CELL, z);
    if (open(cx, cz + 1)) wall(x, z + CELL, x + CELL, z + CELL);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const fences = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#ff8a5c', transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false }));
  return fences;
}

/** A photographed sky, with the eclipse that gives the game its name drawn over it. */
export function buildSky(): THREE.Mesh {
  const sky = picture(skyImage);
  sky.texture.wrapS = THREE.RepeatWrapping;
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false,
    uniforms: { sky: { value: sky.texture } },
    vertexShader: 'varying vec3 d; void main(){ d=position; vec4 p=projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position,1.); gl_Position=p.xyww; }',
    fragmentShader: `
      uniform sampler2D sky; varying vec3 d;
      const vec3 sun=vec3(${SUN.toArray().map((x) => x.toFixed(5)).join(',')});
      void main(){
        vec3 v=normalize(d);
        vec2 at=vec2(atan(v.z,v.x)/6.2831853+.5,clamp(acos(clamp(v.y,-1.,1.))/1.5707963,0.,.997));
        vec3 c=textureLod(sky,at,0.).rgb; c*=c*3.*1.15;
        float a=acos(clamp(dot(v,sun),-1.,1.));
        vec3 s=normalize(cross(sun,vec3(0.,1.,0.))), u=cross(s,sun);
        float t=atan(dot(v,u),dot(v,s)), R=.075, o=max(a-R,0.);
        // Corona: long soft streamers around a thin bright ring, and a bead where the sun is about to return.
        float ray=.62+.2*sin(t*2.+.6)+.14*sin(t*5.+1.)*sin(t*3.)+.07*sin(t*23.)+.05*sin(t*41.+2.);
        c*=mix(.13,1.,smoothstep(.03,1.2,a)); // the day dims around the covered sun
        c+=vec3(1.,.80,.55)*(exp(-o*13./ray)*1.5+exp(-o*4.6)*.2);
        c+=vec3(1.,.93,.8)*3.*smoothstep(.006,.0,abs(a-R));
        c=mix(c,vec3(.012,.02,.026),smoothstep(R,R-.0025,a));
        vec3 bead=normalize(sun+s*.053+u*.053); float b=acos(clamp(dot(v,bead),-1.,1.));
        c+=vec3(1.,.94,.82)*(exp(-b*95.)*5.+exp(-b*18.)*.45*step(R,a));
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 20), m);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}
