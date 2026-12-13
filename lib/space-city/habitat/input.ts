import type { WalkInput } from './walker';

// Hands on the controls. On a desktop: click to take the mouse (pointer lock)
// and look with it, W A S D or the arrows to walk, Shift to run, Space to
// jump, the right button or Z to look closer, Esc to let go. Where the mouse
// cannot be taken, drag to look. On a touch screen: the left half is a stick
// to walk with (pushed far, it runs), the right half looks, a second finger's
// tap on the right jumps. A game controller works as in most games: the left
// stick walks (pressed in, or the left shoulder button, runs), the right one
// looks, A (the bottom face button) jumps, the left trigger looks closer.

export interface WalkControls {
  /** What the walker is asked to do this frame. */
  input: WalkInput;
  /** Turn asked for since the last call (radians): [yaw, pitch]. */
  takeLook(out?: [number, number]): [number, number];
  /** Is the mouse taken (or a finger down, or a controller in use)? */
  readonly engaged: boolean;
  /** Looking closer: the right button, Z, or a controller's left trigger, held. */
  readonly zoom: boolean;
  /** The stick, for drawing it: where it was put down and how far it is pushed, in CSS pixels; null when not in use. */
  readonly stick: { x: number; y: number; dx: number; dy: number } | null;
  release(): void;
  dispose(): void;
}

const KEYS: Record<string, 'f' | 'b' | 'l' | 'r' | 'run' | 'jump' | 'zoom'> = {
  KeyW: 'f',
  ArrowUp: 'f',
  KeyS: 'b',
  ArrowDown: 'b',
  KeyA: 'l',
  ArrowLeft: 'l',
  KeyD: 'r',
  ArrowRight: 'r',
  ShiftLeft: 'run',
  ShiftRight: 'run',
  Space: 'jump',
  KeyZ: 'zoom'
};

/** Radians of turn per pixel of mouse travel, and per pixel of a finger's. */
const MOUSE = 0.0022;
const TOUCH = 0.0052;
/** The stick's throw (CSS px): at the rim it is a run. */
const STICK = 64;
/** A controller's sticks: the dead zone in the middle, and the fastest turn of the right one (rad/s). */
const PAD_DEAD = 0.16;
const PAD_TURN = 2.6;
/** A controller is "in use" for this long after its last touch (ms). */
const PAD_IDLE_MS = 8000;

/** A stick's two axes past their dead zone, rescaled to start at 0 there (a round dead zone, so diagonals stay true). */
export function padStick(x: number, y: number, dead = PAD_DEAD): [number, number] {
  const r = Math.hypot(x, y);
  if (r <= dead) return [0, 0];
  const k = Math.min(1, (r - dead) / (1 - dead)) / r;
  return [x * k, y * k];
}

export function makeWalkControls(el: HTMLElement, onChange?: (engaged: boolean) => void): WalkControls {
  const held = { f: false, b: false, l: false, r: false, run: false, jump: false, zoom: false };
  const input: WalkInput = { forward: 0, strafe: 0, run: false, jump: false };
  let yaw = 0;
  let pitch = 0;
  let locked = false;
  let dragging = false;
  let stick: { id: number; x: number; y: number; dx: number; dy: number } | null = null;
  let looker: { id: number; x: number; y: number; moved: number; t: number } | null = null;
  let tapJump = 0;
  // The right mouse button held, for looking closer.
  let rightHeld = false;
  // A controller: when it was last touched, what it last asked for, and when it was last read.
  const pad = { usedAt: -Infinity, walking: false, jump: false, zoom: false, run: false, readAt: 0 };

  const fromKeys = () => {
    if (stick) return;
    input.forward = (held.f ? 1 : 0) - (held.b ? 1 : 0);
    input.strafe = (held.r ? 1 : 0) - (held.l ? 1 : 0);
    input.run = held.run;
  };
  const typing = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  };
  const keydown = (e: KeyboardEvent) => {
    const k = KEYS[e.code];
    if (!k || typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    held[k] = true;
    if (k === 'jump') input.jump = true;
    if (!pad.walking) fromKeys();
    e.preventDefault();
  };
  const keyup = (e: KeyboardEvent) => {
    const k = KEYS[e.code];
    if (!k) return;
    held[k] = false;
    if (k === 'jump') input.jump = false;
    if (!pad.walking) fromKeys();
  };
  const letGo = () => {
    held.f = held.b = held.l = held.r = held.run = held.jump = held.zoom = false;
    input.jump = false;
    dragging = false;
    rightHeld = false;
    fromKeys();
  };

  const lockChange = () => {
    locked = document.pointerLockElement === el;
    if (!locked) letGo();
    onChange?.(locked);
  };
  const mousedown = (e: MouseEvent) => {
    if (e.button === 2) rightHeld = true;
    if (e.button !== 0) return;
    if (!locked) {
      dragging = true;
      // Some browsers refuse (no gesture yet, or asked again too soon after Esc): then dragging looks.
      try {
        const asked = el.requestPointerLock() as unknown as Promise<void> | undefined;
        asked?.catch?.(() => {});
      } catch {
        // dragging it is
      }
    }
  };
  const mouseup = (e: MouseEvent) => {
    if (e.button === 2) rightHeld = false;
    else dragging = false;
  };
  // The right button looks closer, so it must not open the page's menu.
  const contextmenu = (e: Event) => e.preventDefault();

  /** Read the first connected controller, if any (once a frame, from takeLook). */
  const readPad = () => {
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    let gp: Gamepad | null = null;
    for (const p of pads) {
      if (p && p.connected) {
        gp = p;
        break;
      }
    }
    const now = performance.now();
    const dt = Math.min(0.1, Math.max(0, (now - pad.readAt) / 1000));
    pad.readAt = now;
    if (!gp) {
      if (pad.walking) {
        pad.walking = false;
        fromKeys();
      }
      pad.jump = pad.zoom = false;
      return;
    }
    const [mx, my] = padStick(gp.axes[0] ?? 0, gp.axes[1] ?? 0);
    const [lx, ly] = padStick(gp.axes[2] ?? 0, gp.axes[3] ?? 0);
    const pressed = (i: number) => !!gp.buttons[i]?.pressed;
    const trigger = (i: number) => gp.buttons[i]?.value ?? 0;
    pad.jump = pressed(0);
    pad.zoom = trigger(6) > 0.4;
    // Pressed in, or the left shoulder: run, held until the stick is let go, as in most games.
    if (pressed(10) || pressed(4)) pad.run = true;
    if (mx === 0 && my === 0) pad.run = false;
    const walking = mx !== 0 || my !== 0;
    if (walking) {
      input.forward = -my;
      input.strafe = mx;
      input.run = pad.run;
    } else if (pad.walking) {
      fromKeys();
    }
    pad.walking = walking;
    // Turning faster towards the rim of the stick, for fine aim near the middle.
    yaw -= lx * Math.abs(lx) * PAD_TURN * dt;
    pitch -= ly * Math.abs(ly) * PAD_TURN * 0.7 * dt;
    if (walking || lx !== 0 || ly !== 0 || pad.jump || pad.zoom) pad.usedAt = now;
  };
  const mousemove = (e: MouseEvent) => {
    if (!locked && !dragging) return;
    yaw -= e.movementX * MOUSE;
    pitch -= e.movementY * MOUSE;
  };

  const touchstart = (e: TouchEvent) => {
    for (const t of Array.from(e.changedTouches)) {
      const rect = el.getBoundingClientRect();
      const left = t.clientX - rect.left < rect.width * 0.45;
      if (left && !stick) {
        stick = { id: t.identifier, x: t.clientX, y: t.clientY, dx: 0, dy: 0 };
      } else if (!looker) {
        looker = { id: t.identifier, x: t.clientX, y: t.clientY, moved: 0, t: performance.now() };
      }
    }
    onChange?.(true);
    e.preventDefault();
  };
  const touchmove = (e: TouchEvent) => {
    for (const t of Array.from(e.changedTouches)) {
      if (stick && t.identifier === stick.id) {
        let dx = t.clientX - stick.x;
        let dy = t.clientY - stick.y;
        const d = Math.hypot(dx, dy);
        if (d > STICK) {
          dx *= STICK / d;
          dy *= STICK / d;
        }
        stick.dx = dx;
        stick.dy = dy;
        const push = Math.min(1, d / STICK);
        // A small dead zone in the middle; the outer fifth of the throw runs.
        const k = push < 0.12 ? 0 : 1 / STICK;
        input.forward = -dy * k;
        input.strafe = dx * k;
        input.run = push > 0.8;
      } else if (looker && t.identifier === looker.id) {
        const dx = t.clientX - looker.x;
        const dy = t.clientY - looker.y;
        yaw -= dx * TOUCH;
        pitch -= dy * TOUCH;
        looker.moved += Math.abs(dx) + Math.abs(dy);
        looker.x = t.clientX;
        looker.y = t.clientY;
      }
    }
    e.preventDefault();
  };
  const touchend = (e: TouchEvent) => {
    for (const t of Array.from(e.changedTouches)) {
      if (stick && t.identifier === stick.id) {
        stick = null;
        input.forward = input.strafe = 0;
        input.run = false;
      } else if (looker && t.identifier === looker.id) {
        // A quick tap that did not travel is a jump.
        if (looker.moved < 12 && performance.now() - looker.t < 260) tapJump = 2;
        looker = null;
      }
    }
    if (!stick && !looker) onChange?.(false);
  };

  window.addEventListener('keydown', keydown);
  window.addEventListener('keyup', keyup);
  window.addEventListener('blur', letGo);
  document.addEventListener('pointerlockchange', lockChange);
  el.addEventListener('mousedown', mousedown);
  el.addEventListener('contextmenu', contextmenu);
  window.addEventListener('mouseup', mouseup);
  window.addEventListener('mousemove', mousemove);
  el.addEventListener('touchstart', touchstart, { passive: false });
  el.addEventListener('touchmove', touchmove, { passive: false });
  el.addEventListener('touchend', touchend);
  el.addEventListener('touchcancel', touchend);

  return {
    input,
    takeLook(out: [number, number] = [0, 0]) {
      readPad();
      out[0] = yaw;
      out[1] = pitch;
      yaw = 0;
      pitch = 0;
      // A tap's jump is held for two frames: one to press, one to let go.
      if (tapJump > 0) {
        input.jump = tapJump === 2;
        tapJump--;
      } else {
        input.jump = held.jump || pad.jump;
      }
      return out;
    },
    get engaged() {
      return locked || !!stick || !!looker || performance.now() - pad.usedAt < PAD_IDLE_MS;
    },
    get zoom() {
      return held.zoom || rightHeld || pad.zoom;
    },
    get stick() {
      return stick;
    },
    release() {
      if (document.pointerLockElement === el) document.exitPointerLock();
    },
    dispose() {
      this.release();
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('blur', letGo);
      document.removeEventListener('pointerlockchange', lockChange);
      el.removeEventListener('mousedown', mousedown);
      el.removeEventListener('contextmenu', contextmenu);
      window.removeEventListener('mouseup', mouseup);
      window.removeEventListener('mousemove', mousemove);
      el.removeEventListener('touchstart', touchstart);
      el.removeEventListener('touchmove', touchmove);
      el.removeEventListener('touchend', touchend);
      el.removeEventListener('touchcancel', touchend);
    }
  };
}
