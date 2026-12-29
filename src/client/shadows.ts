// The shadow that people cast in the sun. The map's own shadows are baked; only bodies are drawn here, each frame.
import * as THREE from 'three';
import { SUN, sunlight } from './mapmesh.ts';

/** Everything that casts is on this layer as well as the usual one. */
export const CASTS = 1;
const SPAN = 17, DEPTH = 46;

export class Shadows {
  on = true;
  private filled = false;
  private camera = new THREE.OrthographicCamera(-SPAN, SPAN, SPAN, -SPAN, 0, DEPTH);
  private target: THREE.WebGLRenderTarget;
  private flat = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
  private look = new THREE.Vector3();

  constructor() {
    const depthTexture = new THREE.DepthTexture(1024, 1024, THREE.UnsignedIntType);
    depthTexture.minFilter = depthTexture.magFilter = THREE.LinearFilter;
    depthTexture.compareFunction = THREE.LessEqualCompare; // the graphics chip blends four comparisons at every read
    this.target = new THREE.WebGLRenderTarget(1024, 1024, { depthTexture });
    this.camera.layers.set(CASTS);
    sunlight.shadowMap.value = depthTexture;
  }

  draw(renderer: THREE.WebGLRenderer, scene: THREE.Scene, eye: THREE.Camera): void {
    sunlight.shadowOn.value = 0;
    // The map's shader reads this texture even when it is off, and drawing fails until it has been filled once.
    if (!this.on && this.filled) return;
    this.filled = true;
    // Mostly ahead of the player, moved in whole pixels so that edges do not crawl.
    eye.getWorldDirection(this.look).setY(0).normalize().multiplyScalar(SPAN * 0.75).add(eye.position).setY(1);
    const c = this.camera, px = (SPAN * 2) / 1024;
    c.position.copy(SUN); c.lookAt(0, 0, 0);
    this.look.applyQuaternion(c.quaternion.clone().invert());
    this.look.x = Math.round(this.look.x / px) * px; this.look.y = Math.round(this.look.y / px) * px; this.look.z += DEPTH / 2;
    c.position.copy(this.look.applyQuaternion(c.quaternion));
    c.updateMatrixWorld();
    scene.overrideMaterial = this.flat;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, c);
    renderer.setRenderTarget(null);
    scene.overrideMaterial = null;
    sunlight.shadowMatrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    sunlight.shadowOn.value = this.on ? 1 : 0;
  }
}
