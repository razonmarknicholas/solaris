// The agents from scripts/bake/people.py and the guns from scripts/bake/models.py, and the material that lights them like the map.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { raycastMap } from '../sim/map.ts';
import type { GameMap } from '../sim/map.ts';
import { LIGHT_GLSL, SUN, sunlight } from './mapmesh.ts';
import modelBytes from './gen/models.bin';
import modelTable from './gen/models.json';
import peopleBytes from './gen/people.bin';
import peopleTable from './gen/people.json';
import pistolBytes from './gen/pistol.bin';
import pistolTable from './gen/pistol.json';
import pistolColour from './gen/pistol-c.webp';
import pistolSurface from './gen/pistol-s.webp';
import pistolNormals from './gen/pistol-n.webp';
import c0 from './gen/agent-0.webp';
import c1 from './gen/agent-1.webp';
import c2 from './gen/agent-2.webp';
import c3 from './gen/agent-3.webp';
import n0 from './gen/agent-0n.webp';
import n1 from './gen/agent-1n.webp';
import n2 from './gen/agent-2n.webp';
import n3 from './gen/agent-3n.webp';
import m0 from './gen/agent-0m.webp';
import m1 from './gen/agent-1m.webp';
import m2 from './gen/agent-2m.webp';
import m3 from './gen/agent-3m.webp';

/** Colour, roughness, metal and weave of each material, in the order of MATERIALS in models.py. */
export const KIND = { team: 0, cloth: 1, dark: 2, pale: 3, armour: 4, boot: 5, glove: 6, glow: 7, visor: 8, steel: 9, polymer: 10, hot: 11, ink: 12, sleeve: 13 } as const;
const LOOK: [colour: string, rough: number, metal: number, weave: number][] = [
  ['#1f9195', 0.82, 0, 1], ['#46585c', 0.92, 0, 1], ['#20282c', 0.8, 0, 0.6], ['#cfc3ac', 0.5, 0, 0], ['#5d6c70', 0.62, 0.1, 0.4], ['#2a2a2b', 0.55, 0, 0], ['#2b363a', 0.72, 0, 0.5],
  ['#ffffff', 0.5, 0, 0], ['#0d1519', 0.12, 0.2, 0], ['#8b9296', 0.36, 0.9, 0], ['#c9bda4', 0.48, 0, 0], ['#d8492a', 0.45, 0, 0], ['#2b3438', 0.5, 0.45, 0], ['#b3a78f', 0.9, 0, 1],
];

/** One part, decoded once and kept. Attributes: `kind` is the material, `open` how little is around that corner. */
const cache = new Map<string, THREE.BufferGeometry>();
export function part(name: string): THREE.BufferGeometry {
  let g = cache.get(name);
  if (g) return g;
  if (name in peopleTable) { cache.set(name, g = person(name)); return g; }
  const m = (modelTable as Record<string, { scale: number; at: number; vertices: number; index: number }>)[name], n = m.vertices, k = m.scale / 32767;
  const d = new DataView(modelBytes.buffer, modelBytes.byteOffset + m.at, n * 16 + m.index * 2);
  const position = new Float32Array(n * 3), normal = new Int8Array(n * 3), look = new Uint8Array(n * 2), index = new Uint16Array(m.index);
  for (let i = 0; i < n; i++) {
    const o = i * 16;
    for (let a = 0; a < 3; a++) { position[i * 3 + a] = d.getInt16(o + a * 2, true) * k; normal[i * 3 + a] = d.getInt8(o + 6 + a); }
    look[i * 2] = d.getUint8(o + 9); look[i * 2 + 1] = d.getUint8(o + 10);
  }
  for (let i = 0; i < m.index; i++) index[i] = d.getUint16(n * 16 + i * 2, true);
  g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3, true));
  g.setAttribute('look', new THREE.BufferAttribute(look, 2));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  cache.set(name, g);
  return g;
}

interface PersonPart { scale: number; at: number; vertices: number; index: number; turn?: number[]; knuckles?: number[][] }
/** An agent (bent by bones) or an agent's arm (stiff), from scripts/bake/people.py. */
function person(name: string): THREE.BufferGeometry {
  const m = (peopleTable as Record<string, PersonPart>)[name], n = m.vertices, k = m.scale / 32767, d = new DataView(peopleBytes.buffer, peopleBytes.byteOffset + m.at, n * 16 + m.index * 2);
  const position = new Float32Array(n * 3), normal = new Int8Array(n * 3), uv = new Uint16Array(n * 2), bone = new Uint8Array(n * 4), weight = new Uint8Array(n * 4), index = new Uint16Array(m.index);
  for (let i = 0; i < n; i++) {
    const o = i * 16;
    for (let a = 0; a < 3; a++) { position[i * 3 + a] = d.getInt16(o + a * 2, true) * k; normal[i * 3 + a] = d.getInt8(o + 6 + a); }
    weight[i * 4] = d.getUint8(o + 9); weight[i * 4 + 1] = 255 - weight[i * 4];
    bone[i * 4] = d.getUint8(o + 10); bone[i * 4 + 1] = d.getUint8(o + 11);
    uv[i * 2] = d.getUint16(o + 12, true); uv[i * 2 + 1] = d.getUint16(o + 14, true);
  }
  for (let i = 0; i < m.index; i++) index[i] = d.getUint16(n * 16 + i * 2, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3, true));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2, true));
  if (!m.turn) { g.setAttribute('skinIndex', new THREE.BufferAttribute(bone, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4, true)); }
  else { g.userData.knuckle = bone; g.userData.weight = weight; g.userData.knuckles = m.knuckles ?? []; }
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}

const PICTURES = [[c0, n0, m0], [c1, n1, m1], [c2, n2, m2], [c3, n3, m3]], loaded: THREE.Texture[][] = [];
const pictures = (agent: number): THREE.Texture[] => (loaded[agent] ??= PICTURES[agent].map((url, i) => {
  const t = new THREE.TextureLoader().load(url); t.anisotropy = 4; if (i === 0) t.colorSpace = THREE.SRGBColorSpace; return t;
}));

/** Painted people. The normal picture is in the pose they were sculpted in, so bones turn it along with the corners. */
export function personMaterial(agent: number, team: string, view = false): THREE.ShaderMaterial {
  const [colour, normals, surface] = pictures(agent), turn = new THREE.Matrix3();
  if (view) turn.set(...((peopleTable as Record<string, PersonPart>)[`arm${agent}`].turn as Parameters<THREE.Matrix3['set']>));
  return new THREE.ShaderMaterial({
    defines: view ? { VIEW: 1 } : {},
    uniforms: { ...sunlight, colour: { value: colour }, normals: { value: normals }, surface: { value: surface }, turn: { value: turn }, probe: { value: new THREE.Vector2(1, 1) }, flash: { value: 0 }, rim: { value: new THREE.Color(team) } },
    vertexShader: `
      #include <common>
      #include <skinning_pars_vertex>
      uniform mat3 turn; varying vec2 vUv; varying vec3 vP; varying mat3 vTurn;
      #ifdef VIEW
        attribute vec4 bend;
        mat3 quat(vec4 q){ vec3 a=q.xyz*2.; vec3 b=q.xyz*a; float xy=q.x*a.y, xz=q.x*a.z, yz=q.y*a.z, wx=q.w*a.x, wy=q.w*a.y, wz=q.w*a.z;
          return mat3(1.-b.y-b.z, xy+wz, xz-wy, xy-wz, 1.-b.x-b.z, yz+wx, xz+wy, yz-wx, 1.-b.x-b.y); }
      #endif
      void main(){
        vUv=uv; mat3 bent=turn;
        #ifdef VIEW
          bent=quat(bend)*turn;
        #endif
        #include <beginnormal_vertex>
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        #ifdef USE_SKINNING
          bent=mat3(skinMatrix);
        #endif
        #include <begin_vertex>
        #include <skinning_vertex>
        vec4 w=modelMatrix*vec4(transformed,1.);
        vP=w.xyz; vTurn=mat3(modelMatrix)*bent;
        gl_Position=projectionMatrix*viewMatrix*w;
      }`,
    fragmentShader: `
      uniform sampler2D colour, normals, surface; uniform vec3 rim; uniform vec2 probe; uniform float flash;
      varying vec2 vUv; varying vec3 vP; varying mat3 vTurn;
      ${LIGHT_GLSL}
      void main(){
        vec3 albedo=texture2D(colour,vUv).rgb, s=texture2D(surface,vUv).rgb, N=normalize(vTurn*(texture2D(normals,vUv).xyz*2.-1.)), view=cameraPosition-vP;
        float far=length(view); vec3 V=view/far;
        vec3 up=mix(vec3(.36,.35,.34),vec3(.70,.82,.88),probe.y), down=mix(vec3(.24,.20,.17),vec3(.50,.40,.31),max(probe.x,probe.y*.6));
        vec3 ambient=mix(down,up,smoothstep(-1.,1.,N.y)); float seen=probe.x;
        #ifndef VIEW
          if(seen>.01&&dot(N,SUN)>0.) seen*=peopleShadow(vP+N*.03);
        #endif
        vec3 c=shade(albedo,N,V,clamp(s.r,.12,1.),s.g,ambient,seen);
        c=mix(c,albedo*1.5,s.b);
        #ifndef VIEW
          float edge=1.-max(dot(N,V),0.);
          c+=rim*smoothstep(.55,.95,edge)*.55; // a clear edge of team colour, friend or foe at a glance
          c=haze(c,far);
        #endif
        c+=vec3(1.,.95,.9)*flash;
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

export interface Holds { grip: THREE.Vector3; support: THREE.Vector3; mag: THREE.Vector3; magHome: THREE.Vector3; muzzle: THREE.Vector3 }
const at = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** Where hands and flash go on each gun, relative to its own origin: x right, y up, z back. In WEAPONS order. */
export const HOLDS: readonly Holds[] = ([
  [at(0, -0.055, -0.004), at(0, -0.02, -0.32), at(0, -0.02, -0.11), at(0, 0.014, -0.62)],
  [at(0, -0.045, 0.012), at(-0.006, -0.06, 0.008), at(0, 0, 0), at(0, 0.022, -0.2)],
  [at(0, -0.055, 0), at(0, -0.05, -0.138), at(0, -0.02, -0.08), at(0, 0.01, -0.32)],
  [at(0, -0.055, -0.004), at(0, -0.022, -0.32), at(0, -0.022, -0.09), at(0, 0.022, -0.57)],
  [at(0, -0.055, -0.004), at(0, -0.022, -0.3), at(0, -0.02, -0.12), at(0, 0.01, -0.83)],
] as const).map(([grip, support, magHome, muzzle]) => ({ grip, support, magHome, muzzle, mag: magHome.clone().add(at(-0.012, -0.055, 0)) }));

const guns: THREE.BufferGeometry[] = [];
/** A whole gun as one geometry, for other players' hands and for guns on the ground. */
export function gunGeometry(weapon: number): THREE.BufferGeometry {
  const { x, y, z } = HOLDS[weapon].magHome;
  return (guns[weapon] ??= mergeGeometries([part(`gun${weapon}-body`), part(`gun${weapon}-slide`), part(`gun${weapon}-mag`).clone().translate(x, y, z)])!);
}

/** What light reaches a person: some of the sun, and more or less of the sky. Eases, so a doorway is not a switch. */
export class Probe {
  seen = 1; sky = 1;
  private wantSeen = 1; private wantSky = 1; private turn = 0; private rays = new Float32Array(7).fill(1); private fresh = true;
  update(map: GameMap, x: number, y: number, z: number, dt: number): void {
    for (let n = this.fresh ? 7 : 1; n > 0; n--) {
      const i = this.turn = (this.turn + 1) % 7;
      if (i < 3) this.rays[i] = raycastMap(map, x, y + 0.25 + i * 0.6, z, SUN.x, SUN.y, SUN.z, 60) ? 0 : 1;
      else { const a = i * 1.5708 + 0.6; this.rays[i] = raycastMap(map, x, y + 1.2, z, Math.cos(a) * 0.64, 0.768, Math.sin(a) * 0.64, 40) ? 0 : 1; }
    }
    this.wantSeen = (this.rays[0] + this.rays[1] + this.rays[2]) / 3;
    this.wantSky = (this.rays[3] + this.rays[4] + this.rays[5] + this.rays[6]) / 4;
    const k = this.fresh ? 1 : Math.min(1, dt * 9);
    this.fresh = false;
    this.seen += (this.wantSeen - this.seen) * k; this.sky += (this.wantSky - this.sky) * k;
  }
}

/** `view` is for the player's own hands, which other people's shadows do not reach. */
export function modelMaterial(team: string, glow: string, view = false): THREE.ShaderMaterial {
  const c = LOOK.map(([hex]) => new THREE.Color(hex));
  c[KIND.team].set(team); c[KIND.glow].set(glow);
  return new THREE.ShaderMaterial({
    defines: view ? { VIEW: 1, GLOWING: '.25' } : { GLOWING: '.72' },
    uniforms: { ...sunlight, tint: { value: c }, feel: { value: LOOK.map(([, r, m, w]) => new THREE.Vector3(r, m, w)) }, probe: { value: new THREE.Vector2(1, 1) }, flash: { value: 0 }, rim: { value: new THREE.Color(team) } },
    vertexShader: `
      #include <common>
      #include <skinning_pars_vertex>
      attribute vec2 look; flat varying float vKind; varying float vOpen; varying vec3 vP, vN, vRest;
      void main(){
        vKind=look.x; vOpen=look.y/255.; vRest=position;
        #include <beginnormal_vertex>
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        #include <begin_vertex>
        #include <skinning_vertex>
        vec4 w=modelMatrix*vec4(transformed,1.);
        vP=w.xyz; vN=mat3(modelMatrix)*objectNormal;
        gl_Position=projectionMatrix*viewMatrix*w;
      }`,
    fragmentShader: `
      uniform vec3 tint[14], feel[14], rim; uniform vec2 probe; uniform float flash;
      flat varying float vKind; varying float vOpen; varying vec3 vP, vN, vRest;
      ${LIGHT_GLSL}
      float hash(vec3 p){ p=fract(p*.3183+.1); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
      float noise(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f);
        return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z); }
      void main(){
        int k=int(vKind+.5); vec3 albedo=tint[k], f=feel[k];
        vec3 N=normalize(vN), view=cameraPosition-vP; float far=length(view); vec3 V=view/far;
        // Wear: soft blotches everywhere, a weave on cloth, fine grain on hard parts, all fading with distance.
        float blot=noise(vRest*23.)*.6+noise(vRest*61.)*.4, near=exp(-far*.35), open=vOpen*vOpen;
        #ifdef VIEW
          near=1.;
        #endif
        albedo*=.84+.3*blot;
        if(f.z>0.){ vec3 q=vRest*vec3(620.,620.,620.); albedo*=1.+near*f.z*.16*(sin(q.x+q.z)*sin(q.y)); }
        else N=normalize(N+(vec3(noise(vRest*340.),noise(vRest*340.+7.),noise(vRest*340.+13.))-.5)*.05*near);
        float rough=clamp(f.x+(blot-.5)*.28,.08,1.);
        vec3 up=mix(vec3(.30,.29,.27),vec3(.62,.76,.82),probe.y), down=mix(vec3(.20,.16,.13),vec3(.46,.36,.27),max(probe.x,probe.y*.6));
        vec3 ambient=mix(down,up,smoothstep(-1.,1.,N.y))*(.25+.75*open);
        float seen=probe.x*smoothstep(.2,.6,vOpen);
        #ifndef VIEW
          if(seen>.01&&dot(N,SUN)>0.) seen*=peopleShadow(vP+N*.03);
        #endif
        vec3 c=shade(albedo,N,V,rough,f.y,ambient,seen);
        if(k==${KIND.glow}) c=mix(c,albedo*1.35,GLOWING);
        #ifndef VIEW
          c+=rim*pow(1.-max(dot(N,V),0.),4.)*.32*open; // a thin edge of team colour, so nobody melts into a wall
          c=haze(c,far);
        #endif
        c+=vec3(1.,.95,.9)*flash;
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** How much each finger is closed, thumb first: 0 open and flat, 1 the grip it was sculpted for, a little more is a fist. */
export type Fingers = [thumb: number, index: number, middle: number, ring: number, pinky: number];

/**
 * The player's own hand, with fingers that bend. The arm comes open from the baker with its knuckles;
 * each frame the corners are moved on the CPU (a few thousand), and each corner's turn goes to the shader for its normal.
 */
export class Hand {
  readonly geometry: THREE.BufferGeometry;
  private rest: Float32Array; private restN: Float32Array; private knuckle: Uint8Array; private weight: Uint8Array;
  private joints: number[][]; private last = '';
  private M = Array.from({ length: 16 }, () => new THREE.Matrix4());
  private Q = Array.from({ length: 16 }, () => new THREE.Quaternion());
  constructor(agent: number) {
    const src = part(`arm${agent}`);
    this.geometry = src.clone();
    this.rest = Float32Array.from(src.attributes.position.array as ArrayLike<number>);
    const n = src.attributes.normal; this.restN = new Float32Array(n.count * 3);
    for (let i = 0; i < n.count; i++) { this.restN[i * 3] = n.getX(i); this.restN[i * 3 + 1] = n.getY(i); this.restN[i * 3 + 2] = n.getZ(i); }
    this.geometry.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(this.rest), 3));
    this.geometry.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(this.restN), 3));
    this.geometry.setAttribute('bend', new THREE.BufferAttribute(new Float32Array(n.count * 4), 4));
    this.knuckle = src.userData.knuckle; this.weight = src.userData.weight; this.joints = src.userData.knuckles;
    this.pose([1, 1, 1, 1, 1]);
  }

  /** Close the fingers this far. Cheap when nothing changed. */
  pose(f: Fingers): void {
    const key = f.map((x) => x.toFixed(2)).join();
    if (key === this.last || this.joints.length < 15) return;
    this.last = key;
    const R = new THREE.Matrix4(), T = new THREE.Matrix4(), p = new THREE.Vector3(), ax = new THREE.Vector3(), q = new THREE.Quaternion();
    for (let finger = 0; finger < 5; finger++) {
      for (let i = 0; i < 3; i++) {
        const k = finger * 3 + i, [x, y, z, a, b, c, grip] = this.joints[k];
        ax.set(a, b, c); q.setFromAxisAngle(ax, grip * f[finger] * (i === 0 && finger > 0 ? 1 : 1));
        const parent = i === 0 ? null : this.M[k - 1];
        // Turn about where the knuckle is now, after the ones before it.
        p.set(x, y, z); if (parent) p.applyMatrix4(parent);
        R.makeRotationFromQuaternion(q); T.makeTranslation(p.x, p.y, p.z);
        this.M[k].copy(T).multiply(R).multiply(T.makeTranslation(-p.x, -p.y, -p.z));
        if (parent) this.M[k].multiply(parent);
        this.Q[k].copy(q); if (i > 0) this.Q[k].multiply(this.Q[k - 1]);
      }
    }
    this.M[15].identity(); this.Q[15].identity();
    const pos = this.geometry.attributes.position.array as Float32Array, nor = this.geometry.attributes.normal.array as Float32Array, bend = this.geometry.attributes.bend.array as Float32Array;
    const v = new THREE.Vector3(), u = new THREE.Vector3(), w0 = new THREE.Vector3(), qa = new THREE.Quaternion();
    for (let i = 0, n = this.rest.length / 3; i < n; i++) {
      const a = this.knuckle[i * 4], b = this.knuckle[i * 4 + 1], wa = this.weight[i * 4] / 255, wb = 1 - wa;
      v.fromArray(this.rest, i * 3); u.copy(v).applyMatrix4(this.M[a]).multiplyScalar(wa);
      if (wb > 0.004) u.add(w0.copy(v).applyMatrix4(this.M[b]).multiplyScalar(wb));
      u.toArray(pos, i * 3);
      qa.copy(this.Q[a]); if (wb > 0.004) qa.slerp(this.Q[b], wb);
      v.fromArray(this.restN, i * 3).applyQuaternion(qa).toArray(nor, i * 3);
      bend[i * 4] = qa.x; bend[i * 4 + 1] = qa.y; bend[i * 4 + 2] = qa.z; bend[i * 4 + 3] = qa.w;
    }
    this.geometry.attributes.position.needsUpdate = this.geometry.attributes.normal.needsUpdate = this.geometry.attributes.bend.needsUpdate = true;
  }
}

/** The pistol from scripts/bake/pistol_game.py: its moving pieces, and one painted material with baked detail. */

export function pistolPart(name: string): THREE.BufferGeometry | null {
  const m = (pistolTable as Record<string, { at: number; vertices: number; index: number }>)[name];
  if (!m) return null;
  const v = new Float32Array(pistolBytes.buffer.slice(pistolBytes.byteOffset + m.at, pistolBytes.byteOffset + m.at + m.vertices * 32));
  const idx = new Uint16Array(pistolBytes.buffer.slice(pistolBytes.byteOffset + m.at + m.vertices * 32, pistolBytes.byteOffset + m.at + m.vertices * 32 + m.index * 2));
  const g = new THREE.BufferGeometry(), buf = new THREE.InterleavedBuffer(v, 8);
  g.setAttribute('position', new THREE.InterleavedBufferAttribute(buf, 3, 0));
  g.setAttribute('normal', new THREE.InterleavedBufferAttribute(buf, 3, 3));
  g.setAttribute('uv', new THREE.InterleavedBufferAttribute(buf, 2, 6));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

/** Lit the same way as the other guns in the hands, but reading colour, roughness, metal, shadowing and surface detail from pictures. */
export function pistolMaterial(probe: { value: THREE.Vector2 }): THREE.ShaderMaterial {
  const tex = (src: string, colour: boolean) => { const t = new THREE.TextureLoader().load(src); t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 4; return t; };
  return new THREE.ShaderMaterial({
    uniforms: { ...sunlight, probe, flash: { value: 0 }, colour: { value: tex(pistolColour, true) }, surface: { value: tex(pistolSurface, false) }, normals: { value: tex(pistolNormals, false) } },
    vertexShader: `
      varying vec3 vP; varying vec2 vUv; varying mat3 vTurn;
      void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; vTurn=mat3(modelMatrix); gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `
      uniform sampler2D colour, surface, normals; uniform vec2 probe; uniform float flash;
      varying vec3 vP; varying vec2 vUv; varying mat3 vTurn;
      ${LIGHT_GLSL}
      void main(){
        vec3 albedo=texture2D(colour,vUv).rgb, s=texture2D(surface,vUv).rgb, N=normalize(vTurn*(texture2D(normals,vUv).xyz*2.-1.));
        vec3 V=normalize(cameraPosition-vP);
        vec3 up=mix(vec3(.36,.35,.34),vec3(.70,.82,.88),probe.y), down=mix(vec3(.24,.20,.17),vec3(.50,.40,.31),max(probe.x,probe.y*.6));
        vec3 ambient=mix(down,up,smoothstep(-1.,1.,N.y))*(.35+.65*s.b);
        vec3 c=shade(albedo,N,V,clamp(s.r,.1,1.),s.g,ambient,probe.x*(.5+.5*s.b));
        c+=vec3(1.,.95,.9)*flash;
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
