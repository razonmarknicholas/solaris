// Turns mouse, keyboard and touch into one Command per simulation tick.
import type { Command } from '../sim/world.ts';

type Action = 'forward' | 'back' | 'left' | 'right' | 'jump' | 'crouch' | 'walk' | 'reload' | 'use' | 'scores' | 'slot0' | 'slot1';
// Crouch is C and not Ctrl, because Ctrl+W would close the browser tab.
const KEYS: Record<string, Action> = {
  KeyW: 'forward', KeyS: 'back', KeyA: 'left', KeyD: 'right', ArrowUp: 'forward', ArrowDown: 'back', ArrowLeft: 'left', ArrowRight: 'right',
  Space: 'jump', KeyC: 'crouch', ShiftLeft: 'walk', KeyR: 'reload', KeyF: 'use', KeyE: 'use', Tab: 'scores', Digit1: 'slot0', Digit2: 'slot1',
};
const MOUSE_RADIANS = 0.00122, TOUCH_RADIANS = 0.0048, STICK = 52;

export class Input {
  yaw = 0; pitch = 0;
  sensitivity = 1;
  touch = matchMedia('(pointer: coarse)').matches;
  /** True while the game, not the menu, should receive input. */
  active = false;
  onPause: () => void = () => {};
  onTouchMode: () => void = () => {};
  get showScores(): boolean { return this.held.has('scores'); }

  private held = new Set<Action>();
  /** Presses since the last tick, so a tap shorter than a tick is never lost. */
  private tapped = new Set<Action | 'fire'>();
  private firing = false; private crouchToggle = false;
  private stickX = 0; private stickY = 0;
  private slot = 0; private wantSlot = -1;
  private locked = false; private everLocked = false; private freeLook = false; private edge = 0;

  private stage: HTMLElement;

  constructor(stage: HTMLElement) {
    this.stage = stage;
    addEventListener('keydown', (e) => {
      if (!this.active) return;
      if (e.code === 'Escape') { this.onPause(); return; }
      const a = KEYS[e.code];
      if (!a) return;
      e.preventDefault();
      if (!e.repeat) { this.held.add(a); this.press(a); }
    });
    addEventListener('keyup', (e) => { const a = KEYS[e.code]; if (a) this.held.delete(a); });
    addEventListener('blur', () => { this.release(); if (this.active) this.onPause(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.active) this.onPause(); });

    document.addEventListener('mousemove', (e) => {
      if (!this.active || this.touch || !(this.locked || this.freeLook)) return;
      // Some browsers emit a single huge bogus delta right after locking.
      if (Math.abs(e.movementX) > 600 || Math.abs(e.movementY) > 600) return;
      this.look(e.movementX * MOUSE_RADIANS, e.movementY * MOUSE_RADIANS);
      const side = e.clientX / innerWidth;
      this.edge = this.freeLook ? (side < 0.04 ? -1 : side > 0.96 ? 1 : 0) : 0;
    });
    stage.addEventListener('mousedown', (e) => {
      if (!this.active || this.touch || e.button !== 0) return;
      e.preventDefault();
      this.firing = true; this.tapped.add('fire');
    });
    addEventListener('mouseup', (e) => { if (e.button === 0 && !this.touch) this.firing = false; });
    stage.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('wheel', (e) => { if (this.active && e.deltaY) this.press(this.slot ? 'slot0' : 'slot1'); }, { passive: true });

    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === stage;
      if (this.locked) this.everLocked = true;
      else if (was && this.active) this.onPause();
    });
    this.bindTouch();
  }

  /** Call from the click that starts play. */
  capture(): void {
    this.active = true;
    this.release();
    if (!this.touch) void this.lock(0);
  }

  letGo(): void {
    this.active = false;
    this.release();
    if (document.pointerLockElement) document.exitPointerLock();
  }

  private async lock(attempt: number): Promise<void> {
    if (!this.active || this.locked) return;
    try {
      // Raw input skips the operating system's mouse acceleration where the browser allows it.
      if (attempt % 2 === 0) await this.stage.requestPointerLock({ unadjustedMovement: true });
      else await this.stage.requestPointerLock();
      this.freeLook = false;
    } catch {
      // Chrome refuses to lock again for about a second after Esc, so try a few times before giving up.
      if (attempt < (this.everLocked ? 5 : 1)) setTimeout(() => void this.lock(attempt + 1), this.everLocked ? 350 : 0);
      else this.freeLook = true;
    }
  }

  private look(dx: number, dy: number): void {
    this.yaw -= dx * this.sensitivity;
    this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch - dy * this.sensitivity));
  }

  private press(a: Action): void {
    this.tapped.add(a);
    if (a === 'slot0') this.wantSlot = 0;
    if (a === 'slot1') this.wantSlot = 1;
  }

  private release(): void {
    this.held.clear(); this.tapped.clear();
    this.firing = this.crouchToggle = false; this.stickX = this.stickY = this.edge = 0; this.wantSlot = -1;
  }

  /** Face a new way, for example at the start of a round. */
  face(yaw: number): void { this.yaw = yaw; this.pitch = 0; this.crouchToggle = false; document.getElementById('t-crouch')!.classList.remove('on'); }

  /** Without pointer lock the cursor stops at the screen edge, so keep turning there. */
  frame(dt: number): void { if (this.edge) this.yaw -= this.edge * dt * 2.4; }

  /** Build this tick's command and consume pending taps. */
  sample(): Command {
    const on = (a: Action) => (this.held.has(a) || this.tapped.has(a) ? 1 : 0);
    if (this.wantSlot >= 0) this.slot = this.wantSlot;
    const c: Command = {
      moveX: on('right') - on('left') + this.stickX, moveY: on('forward') - on('back') + this.stickY,
      yaw: this.yaw, pitch: this.pitch,
      jump: !!on('jump'), crouch: !!on('crouch') || this.crouchToggle, walk: !!on('walk'),
      fire: this.firing || this.tapped.has('fire'), reload: !!on('reload'), use: !!on('use'), slot: this.wantSlot,
    };
    this.tapped.clear();
    this.wantSlot = -1;
    return c;
  }

  private bindTouch(): void {
    const stick = document.getElementById('stick')!, knob = document.getElementById('knob')!, crouch = document.getElementById('t-crouch')!;
    const fingers = new Map<number, { role: 'stick' | 'look' | 'fire' | 'use'; x: number; y: number }>();
    addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' && !this.touch) { this.touch = true; this.onTouchMode(); }
    }, true);

    this.stage.addEventListener('pointerdown', (e) => {
      if (!this.active || e.pointerType !== 'touch') return;
      const button = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (button === 'jump') this.press('jump');
      else if (button === 'reload') this.press('reload');
      else if (button === 'swap') this.press(this.slot ? 'slot0' : 'slot1');
      else if (button === 'crouch') { this.crouchToggle = !this.crouchToggle; crouch.classList.toggle('on', this.crouchToggle); }
      else if (button === 'pause') this.onPause();
      else {
        const role = button === 'fire' || button === 'use' ? button : e.clientX < innerWidth * 0.42 ? 'stick' : 'look';
        if (role === 'stick' && [...fingers.values()].some((f) => f.role === 'stick')) return;
        fingers.set(e.pointerId, { role, x: e.clientX, y: e.clientY });
        if (role === 'fire') { this.firing = true; this.tapped.add('fire'); }
        if (role === 'use') this.held.add('use');
        if (role === 'stick') { stick.style.left = `${e.clientX}px`; stick.style.top = `${e.clientY}px`; stick.classList.add('on'); }
      }
    });
    addEventListener('pointermove', (e) => {
      const f = fingers.get(e.pointerId);
      if (!f) return;
      const dx = e.clientX - f.x, dy = e.clientY - f.y;
      if (f.role === 'stick') {
        const d = Math.hypot(dx, dy) || 1, k = Math.min(1, d / STICK);
        const push = k < 0.15 ? 0 : k;
        this.stickX = (dx / d) * push; this.stickY = (-dy / d) * push;
        knob.style.transform = `translate(${(dx / d) * k * STICK}px,${(dy / d) * k * STICK}px)`;
      } else if (f.role !== 'use') { this.look(dx * TOUCH_RADIANS, dy * TOUCH_RADIANS); f.x = e.clientX; f.y = e.clientY; }
    });
    const lift = (e: PointerEvent) => {
      const f = fingers.get(e.pointerId);
      if (!f) return;
      fingers.delete(e.pointerId);
      if (f.role === 'fire') this.firing = false;
      if (f.role === 'use') this.held.delete('use');
      if (f.role === 'stick') { this.stickX = this.stickY = 0; knob.style.transform = ''; stick.classList.remove('on'); }
    };
    addEventListener('pointerup', lift);
    addEventListener('pointercancel', lift);
  }
}
