/** Body roll per unit of sideways acceleration (radians per unit/s²), and its limit. */
export const rollPerAccel = 0.0022;
export const maxRoll = 0.12;
/** Body pitch per unit of acceleration along the car, and its limit. */
export const pitchPerAccel = 0.0025;
export const maxPitch = 0.07;
/** The springs: stiffness and damping (a little under critical, so the body settles with a sway). */
const stiffness = 140;
const damping = 15;
/** Turning faster than this (radians a frame) is a jump — a snap, a respawn — not a turn. */
const jumpTurn = 0.6;

const tau = Math.PI * 2;
const wrap = (angle: number) => angle - tau * Math.round(angle / tau);
const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));

/**
 * A car body on its springs, for the eye only: it leans out of a turn (roll, + = the left
 * side down, as a right turn throws it) and squats under throttle / dives under the brake
 * (pitch, + = the nose up). Driven from the drawn pose, so it works for every car alike.
 */
export class Suspension {
  roll = 0;
  pitch = 0;
  private rollSpeed = 0;
  private pitchSpeed = 0;
  private heading = NaN;
  private speed = 0;

  /**
   * @param heading, speed the car's drawn pose now (speed along the heading)
   * @param seconds since the last call
   */
  update(heading: number, speed: number, seconds: number): void {
    if (!(seconds > 0) || Number.isNaN(this.heading)) {
      this.heading = heading;
      this.speed = speed;
      return;
    }
    const turned = wrap(heading - this.heading);
    const dt = Math.min(seconds, 0.1);
    this.heading = heading;
    const accel = (speed - this.speed) / dt;
    this.speed = speed;
    if (Math.abs(turned) > jumpTurn) return;
    // Sideways acceleration of a turning car: its speed times how fast it turns.
    const sideways = speed * (turned / dt);
    const rollGoal = clamp(sideways * rollPerAccel, maxRoll);
    const pitchGoal = clamp(accel * pitchPerAccel, maxPitch);
    // The springs, in small steps so a slow frame does not make them ring.
    for (let left = dt; left > 1e-6; left -= 0.01) {
      const step = Math.min(0.01, left);
      this.rollSpeed += (stiffness * (rollGoal - this.roll) - damping * this.rollSpeed) * step;
      this.roll += this.rollSpeed * step;
      this.pitchSpeed += (stiffness * (pitchGoal - this.pitch) - damping * this.pitchSpeed) * step;
      this.pitch += this.pitchSpeed * step;
    }
  }
}
