import * as THREE from 'three';

/** How long a mark stays on the asphalt, fading out over its last part, in seconds. */
const lifeSeconds = 24;
const fadeSeconds = 8;
/** Marks kept at once (the oldest is overwritten). */
const capacity = 4096;
const tyreWidth = 0.32;
/** A new piece of a mark starts once its tyre has moved this far. */
const pieceLength = 0.45;
/** Sliding sideways faster than this leaves marks; the mark darkens up to `fullSlip`. */
export const markSlip = 1.5;
const fullSlip = 9;
/** A locked rear (the handbrake) marks above this speed. */
const lockedSpeed = 3;

/** Where the tyres are on a car (heading 0, nose to −z): rear and front, left and right. */
const rear = 1.1;
const front = -1.4;
const halfTrack = 1.0;

/** How hard a car's tyres are marking the road, 0..1 for the rear and the front. */
export function skidStrength(
  speed: number,
  slip: number,
  handbrake: boolean
): { rear: number; front: number } {
  const sideways = Math.abs(slip);
  const slide =
    sideways > markSlip ? Math.min(1, (sideways - markSlip) / (fullSlip - markSlip)) : 0;
  const locked = handbrake && Math.abs(speed) > lockedSpeed ? 0.55 : 0;
  // The rear swings out in a drift; the fronts only mark in a hard slide.
  return {
    rear: Math.max(slide > 0 ? 0.25 + 0.75 * slide : 0, locked),
    front: slide > 0.5 ? slide * 0.7 : 0,
  };
}

interface Tyre {
  x: number;
  z: number;
  /** The tyre was marking at (x, z): the next piece joins it. */
  marking: boolean;
}

interface Track {
  tyres: Tyre[];
  seen: number;
}

/**
 * Tyre marks on the ground: each piece is a quad from where a tyre was to where it is,
 * dark by how hard it slid, fading out with age. One ring of quads in one geometry: adding
 * a piece writes four vertices, nothing is allocated while driving.
 */
export class SkidMarks {
  private readonly positions = new Float32Array(capacity * 4 * 3);
  private readonly shades = new Float32Array(capacity * 4 * 2);
  private readonly geometry = new THREE.BufferGeometry();
  private readonly material: THREE.ShaderMaterial;
  private readonly mesh: THREE.Mesh;
  private readonly tracks = new Map<string | number, Track>();
  private next = 0;
  private clock = 0;
  private frame = 0;
  private dirtyFrom = Infinity;
  private dirtyTo = -1;

  constructor(
    scene: THREE.Scene,
    private readonly groundTop: (x: number, z: number) => number
  ) {
    const index = new Uint32Array(capacity * 6);
    for (let i = 0; i < capacity; i++)
      index.set(
        [0, 1, 2, 2, 1, 3].map(v => v + i * 4),
        i * 6
      );
    this.geometry.setIndex(new THREE.BufferAttribute(index, 1));
    const position = new THREE.BufferAttribute(this.positions, 3);
    position.setUsage(THREE.DynamicDrawUsage);
    const shade = new THREE.BufferAttribute(this.shades, 2);
    shade.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', position);
    // x = darkness 0..1, y = when the piece was laid (seconds; −1e9 = never).
    this.geometry.setAttribute('shade', shade);
    for (let i = 0; i < capacity * 4; i++) this.shades[i * 2 + 1] = -1e9;
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.material = new THREE.ShaderMaterial({
      uniforms: { now: { value: 0 }, color: { value: new THREE.Color(0x16110e) } },
      vertexShader: /* glsl */ `
        attribute vec2 shade;
        uniform float now;
        varying float alpha;
        void main() {
          float age = now - shade.y;
          float left = clamp((${lifeSeconds.toFixed(1)} - age) / ${fadeSeconds.toFixed(1)}, 0.0, 1.0);
          // Stepped fade: the marks lose their darkness in a few hard steps, as pixel art does.
          alpha = shade.x * floor(left * 4.0 + 0.999) / 4.0 * 0.62;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 color;
        varying float alpha;
        void main() {
          if (alpha <= 0.01) discard;
          gl_FragColor = vec4(color, alpha);
        }`,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 0;
    scene.add(this.mesh);
  }

  /**
   * A car this frame (call once per car per frame, then `update`).
   * @param id anything that tells the cars apart
   */
  car(
    id: string | number,
    x: number,
    z: number,
    heading: number,
    speed: number,
    slip: number,
    handbrake = false
  ): void {
    let track = this.tracks.get(id);
    if (!track) {
      track = { tyres: [], seen: this.frame };
      for (let i = 0; i < 4; i++) track.tyres.push({ x: 0, z: 0, marking: false });
      this.tracks.set(id, track);
    }
    track.seen = this.frame;
    const strength = skidStrength(speed, slip, handbrake);
    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
    for (let i = 0; i < 4; i++) {
      const tyre = track.tyres[i];
      const side = i % 2 === 0 ? -halfTrack : halfTrack;
      const along = i < 2 ? rear : front;
      // Local (side, along) → world: right = (cos, sin), nose = (sin, −cos) at −along.
      const tx = x + cos * side - sin * along;
      const tz = z + sin * side + cos * along;
      const dark = i < 2 ? strength.rear : strength.front;
      if (dark <= 0) {
        tyre.marking = false;
        tyre.x = tx;
        tyre.z = tz;
        continue;
      }
      const moved = Math.hypot(tx - tyre.x, tz - tyre.z);
      if (!tyre.marking || moved > 6) {
        // A new mark starts here (or the car jumped: don't draw a streak across the city).
        tyre.marking = true;
        tyre.x = tx;
        tyre.z = tz;
        continue;
      }
      if (moved < pieceLength) continue;
      this.piece(tyre.x, tyre.z, tx, tz, dark);
      tyre.x = tx;
      tyre.z = tz;
    }
  }

  private piece(ax: number, az: number, bx: number, bz: number, dark: number): void {
    const length = Math.hypot(bx - ax, bz - az) || 1;
    // Across the piece, half a tyre each way.
    const nx = (-(bz - az) / length) * (tyreWidth / 2);
    const nz = ((bx - ax) / length) * (tyreWidth / 2);
    const ay = this.groundTop(ax, az) + 0.02;
    const by = this.groundTop(bx, bz) + 0.02;
    const i = this.next;
    this.next = (this.next + 1) % capacity;
    this.positions.set(
      [ax - nx, ay, az - nz, ax + nx, ay, az + nz, bx - nx, by, bz - nz, bx + nx, by, bz + nz],
      i * 12
    );
    for (let v = 0; v < 4; v++) {
      this.shades[(i * 4 + v) * 2] = dark;
      this.shades[(i * 4 + v) * 2 + 1] = this.clock;
    }
    this.dirtyFrom = Math.min(this.dirtyFrom, i);
    this.dirtyTo = Math.max(this.dirtyTo, i);
  }

  /** Ages the marks and uploads the new pieces; forgets cars not seen this frame. */
  update(seconds: number): void {
    this.clock += seconds;
    this.material.uniforms.now.value = this.clock;
    for (const [id, track] of this.tracks) if (track.seen !== this.frame) this.tracks.delete(id);
    this.frame++;
    if (this.dirtyTo < 0) return;
    const position = this.geometry.getAttribute('position') as THREE.BufferAttribute;
    const shade = this.geometry.getAttribute('shade') as THREE.BufferAttribute;
    // A wrapped ring makes the range the whole buffer; that is rare and cheap enough.
    position.clearUpdateRanges();
    shade.clearUpdateRanges();
    position.addUpdateRange(this.dirtyFrom * 12, (this.dirtyTo - this.dirtyFrom + 1) * 12);
    shade.addUpdateRange(this.dirtyFrom * 8, (this.dirtyTo - this.dirtyFrom + 1) * 8);
    position.needsUpdate = true;
    shade.needsUpdate = true;
    this.dirtyFrom = Infinity;
    this.dirtyTo = -1;
  }

  /** Every mark gone (a new connection, another city). */
  clear(): void {
    this.shades.fill(0);
    for (let i = 0; i < capacity * 4; i++) this.shades[i * 2 + 1] = -1e9;
    const shade = this.geometry.getAttribute('shade') as THREE.BufferAttribute;
    shade.clearUpdateRanges();
    shade.needsUpdate = true;
    this.tracks.clear();
  }
}
