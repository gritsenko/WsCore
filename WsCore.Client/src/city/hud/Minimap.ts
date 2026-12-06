import { fromMinimap, terrainAt, toMinimap, type MapLayout, type Terrain } from './MinimapMath';

const terrainColors: Record<Terrain, [number, number, number, number]> = {
  outside: [0, 0, 0, 0],
  ground: [0x3b, 0x5a, 0x34, 255],
  road: [0x5a, 0x5d, 0x66, 255],
  building: [0x1f, 0x27, 0x29, 255],
  garage: [0x6f, 0xc3, 0xea, 255],
};

export interface MapDot {
  x: number;
  z: number;
  color: string;
  /** Side of the square, in map pixels. */
  size?: number;
}

export interface MapCar {
  x: number;
  z: number;
  heading: number;
}

/**
 * The district from above on a small canvas, turned like the game's camera. The ground is
 * painted once, pixel by pixel (no smoothing anywhere); the dots are redrawn over it.
 */
export class Minimap {
  private readonly context: CanvasRenderingContext2D | null;
  private readonly ground: ImageData | null = null;
  private readonly size: number;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly map: MapLayout
  ) {
    // Two map pixels per CSS pixel on dense screens: finer, still whole device pixels.
    const cssSize = canvas.clientWidth || canvas.width;
    this.size = cssSize * ((window.devicePixelRatio || 1) >= 2 ? 2 : 1);
    canvas.width = canvas.height = this.size;
    this.context = canvas.getContext('2d');
    if (!this.context) return;
    this.ground = this.context.createImageData(this.size, this.size);
    for (let py = 0; py < this.size; py++) {
      for (let px = 0; px < this.size; px++) {
        const { x, z } = fromMinimap(px + 0.5, py + 0.5, this.size, map.limit);
        this.ground.data.set(terrainColors[terrainAt(x, z, map)], (px + py * this.size) * 4);
      }
    }
  }

  private dot(x: number, z: number, side: number, color: string): void {
    const at = toMinimap(x, z, this.size, this.map.limit);
    const scaled = Math.max(1, Math.round((side * this.size) / 72));
    this.context!.fillStyle = color;
    this.context!.fillRect(
      Math.round(at.x - scaled / 2),
      Math.round(at.y - scaled / 2),
      scaled,
      scaled
    );
  }

  /**
   * @param own the own car (drawn last, with a nose showing its heading), or null
   * @param blink true on the "on" half of the destination's blink
   */
  draw(
    dots: Iterable<MapDot>,
    destination: { x: number; z: number } | null,
    own: MapCar | null,
    blink: boolean
  ): void {
    const context = this.context;
    if (!context || !this.ground) return;
    context.putImageData(this.ground, 0, 0);
    for (const dot of dots) this.dot(dot.x, dot.z, dot.size ?? 3, dot.color);
    if (destination) {
      this.dot(destination.x, destination.z, 7, '#10301a');
      this.dot(destination.x, destination.z, 5, blink ? '#7dff8a' : '#ffffff');
    }
    if (own) {
      this.dot(own.x, own.z, 5, '#141d1d');
      this.dot(own.x, own.z, 3, '#ffffff');
      // The nose: a pixel or two ahead of the car.
      const reach = (2.5 * 4 * this.map.limit) / 72;
      const dx = Math.sin(own.heading);
      const dz = -Math.cos(own.heading);
      // One map pixel is 1/√2 of that along a world axis: go further so the nose shows.
      this.dot(own.x + dx * reach, own.z + dz * reach, 2, '#efb653');
    }
  }
}
