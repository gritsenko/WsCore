import * as THREE from 'three';
import { renderCar, voxelDepthEncoding } from './CarVoxels';

export class CarAtlas {
  private readonly textures = new Map<string, THREE.DataTexture>();
  private worldUnitsPerPixel = 1;

  constructor(
    private readonly cameraY: number,
    private readonly cameraZ: number
  ) {}

  resize(worldUnitsPerPixel: number): void {
    if (worldUnitsPerPixel === this.worldUnitsPerPixel) return;
    for (const texture of this.textures.values()) texture.dispose();
    this.textures.clear();
    this.worldUnitsPerPixel = worldUnitsPerPixel;
  }

  frame(color: number, bearing: number): THREE.DataTexture {
    const key = `${color}:${bearing}`;
    const cached = this.textures.get(key);
    if (cached) return cached;

    const { size, pixels } = renderCar(
      bearing,
      this.worldUnitsPerPixel,
      color,
      this.cameraY,
      this.cameraZ
    );
    const texture = new THREE.DataTexture(pixels, size, size);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    this.textures.set(key, texture);
    return texture;
  }
}

export function voxelCarMaterial(
  texture: THREE.DataTexture,
  depthRange: number
): THREE.SpriteMaterial {
  const material = new THREE.SpriteMaterial({ map: texture });
  material.onBeforeCompile = shader => {
    shader.uniforms.voxelDepthRange = { value: depthRange };
    const { center, steps } = voxelDepthEncoding;
    // Keep the depth of the actual voxel hit so roads and buildings can occlude
    // the car as 3D geometry, even though its pixel projection is cached.
    shader.fragmentShader = `uniform float voxelDepthRange;\n${shader.fragmentShader}`.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
       if (diffuseColor.a == 0.0) discard;
       float depth = (diffuseColor.a * 255.0 - ${center}.0) / ${steps}.0;
       gl_FragDepth = gl_FragCoord.z - depth / voxelDepthRange;
       diffuseColor.a = 1.0;`
    );
  };
  return material;
}
