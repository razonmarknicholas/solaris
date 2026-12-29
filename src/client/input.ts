// Turns mouse, keyboard and touch into one Command per simulation tick.
import type { Command } from '../sim/world.ts';

type Action = 'forward' | 'back' | 'left' | 'right' | 'jump' | 'crouch' | 'walk' | 'reload' | 'use' | 'drop' | 'shop' | 'scores' | 'slot0' | 'slot1' | 'skill1' | 'skill2' | 'skill3';
// Crouch is C and not Ctrl, because Ctrl+W would close the browser tab.
const KEYS: Record<string, Action> = {
  KeyW: 'forward', KeyS: 'back', KeyA: 'left', KeyD: 'right', ArrowUp: 'forward', ArrowDown: 'back', ArrowLeft: 'left', ArrowRight: 'right',
  Space: 'jump', KeyC: 'crouch', ShiftLeft: 'walk', KeyR: 'reload', KeyF: 'use', KeyQ: 'skill1', KeyE: 'skill2', KeyX: 'skill3', Tab: 'scores', KeyG: 'drop', KeyB: 'shop', Digit1: 'slot0', Digit2: 'slot1',
};
const MOUSE_RADIANS = 0.00122, TOUCH_RADIANS = 0.0048, STICK = 52;

export class Input {
  yaw = 0; pitch = 0;
  sensitivity = 1;
  touch = matchMedia('(pointer: coarse)').matches;
  /** True while the game, not the menu, should receive input. */
  active = false;
  /** Look speed multiplier, lowered while scoped. */
  zoom = 1;
  onPause: () => void = () => {};
  onShop: (open: boolean) => void = () => {};
  onInspect: () => void = () => {};
  onTouchMode: () => void = () => {};
  /** A skill key was pressed. The game decides whether it fires at once or is armed first. */
  onSkill: (slot: number) => void = () => {};
  /** The skill waiting for a click, or 0. */
  armed = 0;
  private wantCast = 0;
  get showScores(): boolean { return this.held.has('scores'); }

  private held = new Set<Action>();
  /** Presses since the last tick, so a tap shorter than a tick is never lost. */
  private tapped = new Set<Action | 'fire'>();
  private shopping = false; private want = -1; private aiming = false;
  private firing = false; private crouchToggle = false;
  private stickX = 0; private stickY = 0;
  /** The slot in hand, told by the game, so the wheel knows which way to switch. */
  current = 0;
  private wantSlot = -1;
  private locked = false; private everLocked = false; private freeLook = false; private edge = 0;

  private stage: HTMLElement;

  constructor(stage: HTMLElement) {
    this.stage = stage;
    addEventListener('keydown', (e) => {
      if (!this.active) return;
      if (e.code === 'Escape') { if (this.shopping) this.shop(false); else this.onPause(); return; }
      if (e.code === 'KeyY' && !this.shopping) { if (!e.repeat) this.onInspect(); return; }
      if (e.code === 'KeyB') { e.preventDefault(); if (!e.repeat) this.shop(!this.shopping); return; }
      const digit = /^Digit([1-9])$/.exec(e.code);
      if (this.shopping && digit) { if (!e.repeat) this.want = Number(digit[1]) - 1; return; }
      const a = KEYS[e.code];
      if (!a) return;
      e.preventDefault();
      if (!e.repeat) { this.held.add(a); this.press(a); }
    });
    addEventListener('keyup', (e) => { const a = KEYS[e.code]; if (a) this.held.delete(a); });
    addEventListener('blur', () => { this.release(); if (this.active) this.onPause(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.active) this.onPause(); });

    document.addEventListener('mousemove', (e) => {
      if (!this.active || this.shopping || this.touch || !(this.locked || this.freeLook)) return;
      // Some browsers emit a single huge bogus delta right after locking.
      if (Math.abs(e.movementX) > 600 || Math.abs(e.movementY) > 600) return;
      this.look(e.movementX * MOUSE_RADIANS, e.movementY * MOUSE_RADIANS);
      const side = e.clientX / innerWidth;
      this.edge = this.freeLook ? (side < 0.04 ? -1 : side > 0.96 ? 1 : 0) : 0;
    });
    stage.addEventListener('mousedown', (e) => {
      if (!this.active || this.shopping || this.touch) return;
      e.preventDefault();
      if (!this.locked) void this.lock(0);
      if (e.button === 2) { if (this.armed) this.armed = 0; else this.aiming = true; }
      if (e.button !== 0) return;
      this.trigger();
    });
    addEventListener('mouseup', (e) => {
      if (this.touch) return;
      if (e.button === 0) this.firing = false;
      if (e.button === 2) this.aiming = false;
    });
    addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('wheel', (e) => { if (this.active && !this.shopping && e.deltaY) this.press(this.current ? 'slot0' : 'slot1'); }, { passive: true });

    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === stage;
      if (this.locked) this.everLocked = true;
      else if (was && this.active && !this.shopping) this.onPause();
    });
    this.bindTouch();
  }

  /** Call from the click that starts play. */
  capture(): void {
    this.active = true;
    this.release();
    if (!this.touch) void this.lock(0);
  }

  /** Open or close the shop. The cursor is freed while it is open; walking still works. */
  shop(open: boolean): void {
    if (open === this.shopping || (open && !this.active)) return;
    this.shopping = open; this.armed = 0; this.firing = this.aiming = false; this.edge = 0;
    this.onShop(open);
    if (this.touch) return;
    if (open) { if (this.locked) document.exitPointerLock(); } else void this.lock(0);
  }
  cast(slot: number): void { this.wantCast = slot; this.armed = 0; }
  /** The fire button: uses the armed skill if there is one. */
  private trigger(): void {
    if (this.armed) this.cast(this.armed);
    else { this.firing = true; this.tapped.add('fire'); }
  }
  purchase(item: number): void { this.want = item; }
  throwGun(): void { this.tapped.add('drop'); }

  letGo(): void {
    this.shop(false);
    this.active = false;
    this.release();
    if (document.pointerLockElement) document.exitPointerLock();
  }

  private async lock(attempt: number): Promise<void> {
    if (!this.active || this.locked || this.shopping) return;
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
    dx *= this.zoom; dy *= this.zoom;
    this.yaw -= dx * this.sensitivity;
    this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch - dy * this.sensitivity));
  }

  private press(a: Action): void {
    if (a.startsWith('skill')) { this.onSkill(Number(a[5])); return; }
    if (a.startsWith('slot')) this.armed = 0;
    this.tapped.add(a);
    if (a === 'slot0') this.wantSlot = 0;
    if (a === 'slot1') this.wantSlot = 1;
  }

  private release(): void {
    this.held.clear(); this.tapped.clear();
    this.firing = this.aiming = this.crouchToggle = false; this.want = -1; this.armed = this.wantCast = 0; this.stickX = this.stickY = this.edge = 0; this.wantSlot = -1;
  }

  /** Face a new way, for example at the start of a round. */
  face(yaw: number): void { this.yaw = yaw; this.pitch = 0; this.crouchToggle = false; this.armed = 0; document.getElementById('t-crouch')!.classList.remove('on'); }

  /** Without pointer lock the cursor stops at the screen edge, so keep turning there. */
  frame(dt: number): void { if (this.edge) this.yaw -= this.edge * dt * 2.4; }

  /** Build this tick's command and consume pending taps. */
  sample(): Command {
    const on = (a: Action) => (this.held.has(a) || this.tapped.has(a) ? 1 : 0);
    const c: Command = {
      moveX: on('right') - on('left') + this.stickX, moveY: on('forward') - on('back') + this.stickY,
      yaw: this.yaw, pitch: this.pitch,
      jump: !!on('jump'), crouch: !!on('crouch') || this.crouchToggle, walk: !!on('walk'),
      fire: this.firing || this.tapped.has('fire'), reload: !!on('reload'), use: !!on('use'), slot: this.wantSlot,
      aim: this.aiming, drop: this.tapped.has('drop'), buy: this.want, cast: this.wantCast,
    };
    this.wantCast = 0;
    this.tapped.clear();
    this.wantSlot = this.want = -1;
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
      else if (button === 'swap') this.press(this.current ? 'slot0' : 'slot1');
      else if (button?.startsWith('skill')) this.press(button as Action);
      else if (button === 'crouch') { this.crouchToggle = !this.crouchToggle; crouch.classList.toggle('on', this.crouchToggle); }
      else if (button === 'pause' || button === 'shop') return; // these open a panel, so they wait for the click below
      else if (button === 'scope') this.aiming = !this.aiming;
      else {
        const role = button === 'fire' || button === 'use' ? button : e.clientX < innerWidth * 0.42 ? 'stick' : 'look';
        if (role === 'stick' && [...fingers.values()].some((f) => f.role === 'stick')) return;
        fingers.set(e.pointerId, { role, x: e.clientX, y: e.clientY });
        if (role === 'fire') this.trigger();
        if (role === 'use') this.held.add('use');
        if (role === 'stick') { stick.style.left = `${e.clientX}px`; stick.style.top = `${e.clientY}px`; stick.classList.add('on'); }
      }
    });
    // Opening on pointerdown would let the same tap's click land on whatever the panel puts under the finger.
    document.getElementById('t-pause')!.addEventListener('click', () => this.onPause());
    document.getElementById('t-shop')!.addEventListener('click', () => this.shop(true));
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
