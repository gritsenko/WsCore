import * as THREE from 'three';
import type { PixelView } from '../voxel/PixelView';

const moveKeys: Record<string, [number, number]> = {
  KeyW: [0, 1],
  ArrowUp: [0, 1],
  KeyS: [0, -1],
  ArrowDown: [0, -1],
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
};
const abilityKeys = new Set(['Space', 'KeyE', 'ShiftLeft', 'ShiftRight']);

/** Below this share of its reach a stick counts as not moved (a tap, a resting thumb). */
export const stickDeadZone = 0.18;
/** The fire button dragged this far aims by hand; less is a tap: fire at the nearest enemy. */
export const aimDragShare = 0.35;

/**
 * Where a thumb is relative to a stick's centre, as −1..1 on each screen axis (y up), cut to
 * the unit circle and zero inside the dead zone.
 */
export function stickVector(
  dx: number,
  dy: number,
  radius: number,
  deadZone = stickDeadZone
): { x: number; y: number; length: number } {
  let x = dx / radius;
  let y = -dy / radius;
  let length = Math.hypot(x, y);
  if (length > 1) {
    x /= length;
    y /= length;
    length = 1;
  }
  if (length < deadZone) return { x: 0, y: 0, length: 0 };
  return { x, y, length };
}

/**
 * The classic left stick: it appears wherever the thumb lands in its zone (the left of the
 * screen) and follows that thumb until it lets go; at rest it waits in its corner.
 */
export class FloatingStick {
  x = 0;
  y = 0;
  private pointer = -1;
  private originX = 0;
  private originY = 0;

  constructor(
    private readonly zone: HTMLElement,
    private readonly base: HTMLElement
  ) {
    const knob = base.querySelector<HTMLElement>('i')!;
    const radius = () => base.offsetWidth / 2 || 60;
    const move = (event: PointerEvent) => {
      const r = radius();
      let dx = event.clientX - this.originX;
      let dy = event.clientY - this.originY;
      const far = Math.hypot(dx, dy);
      // A thumb that runs past the edge drags the stick along (it never "loses" the stick).
      if (far > r * 1.4) {
        this.originX += (dx / far) * (far - r * 1.4);
        this.originY += (dy / far) * (far - r * 1.4);
        this.place();
        dx = event.clientX - this.originX;
        dy = event.clientY - this.originY;
      }
      const v = stickVector(dx, dy, r);
      this.x = v.x;
      this.y = v.y;
      const shown = Math.min(1, Math.hypot(dx, dy) / r);
      const angle = Math.atan2(dy, dx);
      knob.style.translate = `${Math.cos(angle) * shown * r * 0.62}px ${Math.sin(angle) * shown * r * 0.62}px`;
    };
    zone.addEventListener('pointerdown', event => {
      if (this.pointer !== -1) return;
      event.preventDefault();
      zone.setPointerCapture(event.pointerId);
      this.pointer = event.pointerId;
      this.originX = event.clientX;
      this.originY = event.clientY;
      this.place();
      base.dataset.active = '';
      move(event);
    });
    zone.addEventListener('pointermove', event => {
      if (event.pointerId === this.pointer) move(event);
    });
    const release = (event: PointerEvent) => {
      if (event.pointerId !== this.pointer) return;
      this.pointer = -1;
      this.x = this.y = 0;
      knob.style.translate = '';
      delete base.dataset.active;
      base.style.left = base.style.top = '';
    };
    zone.addEventListener('pointerup', release);
    zone.addEventListener('pointercancel', release);
    zone.addEventListener('lostpointercapture', release);
  }

  private place(): void {
    const box = this.zone.getBoundingClientRect();
    this.base.style.left = `${this.originX - box.left}px`;
    this.base.style.top = `${this.originY - box.top}px`;
  }

  release(): void {
    this.pointer = -1;
    this.x = this.y = 0;
  }
}

/**
 * The fire button: held = firing. Tapped and held still it fires at the nearest enemy (the
 * page aims); dragged, it is a stick that aims by hand while firing.
 */
class FireButton {
  held = false;
  x = 0;
  y = 0;
  dragged = false;
  private pointer = -1;

  constructor(private readonly element: HTMLElement) {
    const knob = element.querySelector<HTMLElement>('.fire-knob')!;
    const move = (event: PointerEvent) => {
      const box = element.getBoundingClientRect();
      const r = box.width / 2;
      const dx = event.clientX - box.left - r;
      const dy = event.clientY - box.top - r;
      const v = stickVector(dx, dy, r * 1.1, 0);
      this.x = v.x;
      this.y = v.y;
      this.dragged = v.length > aimDragShare;
      element.toggleAttribute('data-aiming', this.dragged);
      knob.style.translate = `${v.x * r * 0.55}px ${-v.y * r * 0.55}px`;
    };
    element.addEventListener('pointerdown', event => {
      event.preventDefault();
      element.setPointerCapture(event.pointerId);
      this.pointer = event.pointerId;
      this.held = true;
      element.dataset.held = '';
      move(event);
    });
    element.addEventListener('pointermove', event => {
      if (event.pointerId === this.pointer) move(event);
    });
    const release = (event: PointerEvent) => {
      if (event.pointerId !== this.pointer) return;
      this.release();
      knob.style.translate = '';
    };
    element.addEventListener('pointerup', release);
    element.addEventListener('pointercancel', release);
    element.addEventListener('lostpointercapture', release);
  }

  release(): void {
    this.pointer = -1;
    this.held = this.dragged = false;
    this.x = this.y = 0;
    delete this.element.dataset.held;
    this.element.removeAttribute('data-aiming');
  }
}

export interface Controls {
  /** World stick, each axis −1..1. */
  moveX: number;
  moveZ: number;
  /** Where to aim: a heading (radians), or null to keep the last. */
  aim: number | null;
  /** Touch without a hand-aimed shot: the page aims at the nearest enemy it can see. */
  autoAim: boolean;
  fire: boolean;
  ability: boolean;
  scores: boolean;
}

/**
 * Keyboard + mouse, or the classic touch layout: a floating stick on the left, a fire button
 * that also aims, the ability next to it. Directions on screen become directions on the ground
 * under the isometric camera: screen up is away from the camera.
 */
export class Input {
  private readonly held = new Set<string>();
  private mouse: { x: number; y: number } | null = null;
  private mouseFire = false;
  private mouseAbility = false;
  private touchAbility = false;
  private touchScores = false;
  private readonly move: FloatingStick;
  private readonly fireButton: FireButton;
  private readonly point = new THREE.Vector3();
  /** The touch layout is shown (a coarse pointer, or the screen was touched). */
  touch = matchMedia('(any-pointer: coarse)').matches;

  constructor(canvas: HTMLElement, abilityButton: HTMLElement) {
    this.move = new FloatingStick(
      document.querySelector('#move-zone')!,
      document.querySelector('#move-stick')!
    );
    this.fireButton = new FireButton(document.querySelector('#fire')!);
    document.body.classList.toggle('touch', this.touch);
    window.addEventListener(
      'pointerdown',
      event => {
        const touch = event.pointerType === 'touch' || event.pointerType === 'pen';
        if (touch !== this.touch && (touch || event.pointerType === 'mouse')) {
          this.touch = touch;
          document.body.classList.toggle('touch', touch);
        }
      },
      { capture: true }
    );

    window.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.code in moveKeys || abilityKeys.has(event.code) || event.code === 'Tab') {
        event.preventDefault();
        this.held.add(event.code);
      }
    });
    window.addEventListener('keyup', event => this.held.delete(event.code));
    const reset = () => {
      this.held.clear();
      this.mouseFire = this.mouseAbility = this.touchAbility = this.touchScores = false;
      this.move.release();
      this.fireButton.release();
    };
    window.addEventListener('blur', reset);
    document.addEventListener('visibilitychange', reset);
    canvas.addEventListener('pointermove', event => {
      if (event.pointerType === 'mouse') this.mouse = { x: event.offsetX, y: event.offsetY };
    });
    canvas.addEventListener('pointerdown', event => {
      if (event.pointerType !== 'mouse') return;
      canvas.focus();
      this.mouse = { x: event.offsetX, y: event.offsetY };
      if (event.button === 0) this.mouseFire = true;
      if (event.button === 2) this.mouseAbility = true;
    });
    window.addEventListener('pointerup', event => {
      if (event.pointerType !== 'mouse') return;
      if (event.button === 0) this.mouseFire = false;
      if (event.button === 2) this.mouseAbility = false;
    });
    canvas.addEventListener('contextmenu', event => event.preventDefault());

    const hold = (element: HTMLElement, set: (on: boolean) => void) => {
      element.addEventListener('pointerdown', event => {
        event.preventDefault();
        element.setPointerCapture(event.pointerId);
        set(true);
      });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
        element.addEventListener(type, () => set(false));
    };
    hold(abilityButton, on => (this.touchAbility = on));
    hold(document.querySelector('#scores-button')!, on => (this.touchScores = on));
  }

  /** Reads the controls; `from` is where the own mech is drawn (to aim the mouse from it). */
  read(view: PixelView, fromX: number, fromY: number, fromZ: number): Controls {
    // Screen axes on the ground.
    const rx = view.right.x;
    const rz = view.right.z;
    const rl = Math.hypot(rx, rz) || 1;
    const fx = -view.back.x;
    const fz = -view.back.z;
    const fl = Math.hypot(fx, fz) || 1;
    const toWorld = (sx: number, sy: number): [number, number] => [
      (rx / rl) * sx + (fx / fl) * sy,
      (rz / rl) * sx + (fz / fl) * sy,
    ];

    let sx = this.move.x;
    let sy = this.move.y;
    if (sx === 0 && sy === 0) {
      for (const code of this.held) {
        const key = moveKeys[code];
        if (key) {
          sx += key[0];
          sy += key[1];
        }
      }
    }
    let [moveX, moveZ] = toWorld(sx, sy);
    const length = Math.hypot(moveX, moveZ);
    if (length > 1) {
      moveX /= length;
      moveZ /= length;
    }

    let aim: number | null = null;
    let autoAim = false;
    let fire = this.mouseFire;
    const button = this.fireButton;
    if (button.held) {
      fire = true;
      if (button.dragged) {
        const [ax, az] = toWorld(button.x, button.y);
        aim = Math.atan2(ax, -az);
      } else autoAim = true;
    } else if (this.touch) {
      // Not shooting: the torso still follows the nearest enemy, else where the mech walks.
      autoAim = true;
      if (length > 0.2) aim = Math.atan2(moveX, -moveZ);
    } else if (this.mouse) {
      view.fromScreen(this.mouse.x, this.mouse.y, fromY + 1, this.point);
      const dx = this.point.x - fromX;
      const dz = this.point.z - fromZ;
      if (Math.hypot(dx, dz) > 0.3) aim = Math.atan2(dx, -dz);
    } else if (length > 0.2) {
      aim = Math.atan2(moveX, -moveZ);
    }
    return {
      moveX,
      moveZ,
      aim,
      autoAim,
      fire,
      ability:
        this.touchAbility || this.mouseAbility || [...abilityKeys].some(k => this.held.has(k)),
      scores: this.held.has('Tab') || this.touchScores,
    };
  }
}
