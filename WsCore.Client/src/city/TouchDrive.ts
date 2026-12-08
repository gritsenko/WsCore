import { FloatingStick } from '../mechs/Input';
import { DriveKey } from './net/Wire';

/** The stick pushed further than this also gives gas; less only steers (the car coasts). */
export const throttleShare = 0.45;
/** The car starts steering when off the stick's way by more than this (radians)… */
export const steerOn = 0.12;
/** …and keeps steering until it is within this: no flicker on a straight line. */
export const steerOff = 0.035;
/** A way pointing further back than this, from a slow car, means «back up». */
export const backAngle = 2.3;
/** Slower than this (units per second) a car may be put into reverse by the stick. */
export const backSpeed = 5;

const tau = Math.PI * 2;
const wrap = (angle: number) => angle - tau * Math.round(angle / tau);

/** The screen's axes on the ground (unit vectors): right, and up = away from the camera. */
export interface GroundAxes {
  rightX: number;
  rightZ: number;
  upX: number;
  upZ: number;
}

/** What the stick remembers between frames: the steering it gave last. */
export interface StickMemory {
  steer: -1 | 0 | 1;
}

/**
 * The classic «point where to go» steering: the stick shows a way on the screen, the car
 * turns towards it and drives (a short push only steers). Pointed behind a slow car it backs
 * up, rear first that way; behind a fast one it brakes. Only the drive keys come out — the
 * server knows nothing else — so the steering is on/off with a little hysteresis.
 * @param sx, sy the stick, −1..1, y up (0, 0 = not held)
 * @param heading the car's heading, `speed` its speed along it
 */
export function stickKeys(
  sx: number,
  sy: number,
  axes: GroundAxes,
  heading: number,
  speed: number,
  memory: StickMemory
): number {
  const length = Math.hypot(sx, sy);
  if (length === 0) {
    memory.steer = 0;
    return 0;
  }
  const wx = axes.rightX * sx + axes.upX * sy;
  const wz = axes.rightZ * sx + axes.upZ * sy;
  const way = Math.atan2(wx, -wz);
  let off = wrap(way - heading);
  let keys = 0;
  let backing = false;
  if (Math.abs(off) > backAngle) {
    keys |= DriveKey.Reverse;
    // A slow car backs up, its rear towards the way: going backwards, a right turn of the
    // wheel turns the body left, so steer by the rear's angle, mirrored.
    if (speed < backSpeed) {
      backing = true;
      off = wrap(way - heading - Math.PI);
    }
  } else if (length > throttleShare) {
    keys |= DriveKey.Forward;
  }
  const limit = memory.steer !== 0 && Math.sign(off) === memory.steer ? steerOff : steerOn;
  const steer: -1 | 0 | 1 = Math.abs(off) > limit ? (off > 0 ? 1 : -1) : 0;
  memory.steer = steer;
  const wheel = backing ? -steer : steer;
  if (wheel > 0) keys |= DriveKey.Right;
  if (wheel < 0) keys |= DriveKey.Left;
  return keys;
}

/**
 * The touch layout, like the arena's: a floating stick wherever the left thumb lands, a big
 * handbrake button on the right (drifts), a smaller reverse button beside it. Shown on a
 * coarse pointer or after the first touch, gone again on a mouse click.
 */
export class TouchDrive {
  private readonly stick: FloatingStick;
  private readonly buttons: HTMLElement[];
  private readonly memory: StickMemory = { steer: 0 };
  /** The touch layout is shown. */
  touch = matchMedia('(any-pointer: coarse)').matches;

  constructor() {
    this.stick = new FloatingStick(
      document.querySelector('#move-zone')!,
      document.querySelector('#move-stick')!
    );
    this.buttons = [...document.querySelectorAll<HTMLElement>('[data-drive]')];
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
    for (const button of this.buttons) {
      button.addEventListener('pointerdown', event => {
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        button.dataset.held = '';
      });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
        button.addEventListener(type, () => delete button.dataset.held);
    }
  }

  /** Lets go of everything (the window lost focus, the garage covers the controls). */
  release(): void {
    this.stick.release();
    this.memory.steer = 0;
    for (const button of this.buttons) delete button.dataset.held;
  }

  /** The drive keys the touch controls hold now, for a car at that heading and speed. */
  keys(axes: GroundAxes, heading: number, speed: number): number {
    let keys = stickKeys(this.stick.x, this.stick.y, axes, heading, speed, this.memory);
    for (const button of this.buttons)
      if (button.dataset.held !== undefined) keys |= Number(button.dataset.drive);
    return keys;
  }
}
