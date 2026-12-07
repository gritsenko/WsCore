import * as THREE from 'three';
import type { MeshData } from '../voxel/Mesher';
import { voxelSize } from './VoxelModel';

export function voxelGeometry(mesh: MeshData): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(mesh.colors, 3));
  geometry.setAttribute('surface', new THREE.BufferAttribute(mesh.surface, 2));
  geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

/** A colour laid over a whole model (rgb, amount in `w`): a hit's flash. Linear colour. */
export type FlashUniform = { value: THREE.Vector4 };

/**
 * Lit, shadowed voxels. Colours come from the vertices (AO is baked in); each voxel's
 * brightness is nudged by a hash of its cell, so surfaces read as many little cubes.
 */
export function voxelMaterial(
  occluder = false,
  checkered = false,
  flash?: FlashUniform
): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  material.customProgramCacheKey = () =>
    (checkered ? 'voxel-checkered' : 'voxel') + (flash ? '-flash' : '');
  // The visible surface leaves its kind in the stencil (whatever passes the depth test
  // last is what is seen): 1 = something that can hide a car, 0 = trees, lamps, ground…
  material.stencilWrite = true;
  material.stencilRef = occluder ? stencilOccluder : 0;
  material.stencilFunc = THREE.AlwaysStencilFunc;
  material.stencilZPass = THREE.ReplaceStencilOp;
  material.onBeforeCompile = shader => {
    if (flash) {
      shader.uniforms.flash = flash;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec4 flash;')
        .replace(
          '#include <dithering_fragment>',
          '#include <dithering_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, flash.rgb, flash.a);'
        );
    }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute vec2 surface;
         varying vec2 vSurface;
         varying vec3 vCell;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vSurface = surface;
         vCell = position / ${voxelSize.toFixed(4)} - normal * 0.5;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec2 vSurface;
         varying vec3 vCell;
         float cellNoise(vec3 cell) {
           return fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
         }`
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
         ${checkered ? checkerDiscard : ''}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         diffuseColor.rgb *= 1.0 + (cellNoise(floor(vCell + 0.001)) - 0.5) * 2.0 * vSurface.x;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
         totalEmissiveRadiance += diffuseColor.rgb * vSurface.y;`
      );
  };
  return material;
}

const stencilOccluder = 1;
/** Every other pixel of the low-resolution picture is left out: see-through without blending. */
const checkerDiscard =
  'if (mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.0) > 0.5) discard;';

/**
 * A "ghost" (a traffic car the server let pass through things): the same lit voxels with
 * every other pixel left out — pixel art's see-through, where alpha would blur.
 */
export function ghostMaterial(): THREE.MeshLambertMaterial {
  return voxelMaterial(false, true);
}

/**
 * A pillar of light over a marker: one flat colour, every other pixel left out, fading out
 * towards its top in dither steps. It hides nothing (no depth written).
 * The geometry needs `uv.y` running 0 (bottom) → 1 (top), as a BoxGeometry's sides have.
 */
export function beamMaterial(color: number): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ color, depthWrite: false });
  material.customProgramCacheKey = () => 'beam';
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vRise;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRise = uv.y;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vRise;')
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
         vec2 pixel = floor(gl_FragCoord.xy);
         if (mod(pixel.x + pixel.y, 2.0) > 0.5) discard;
         // Higher up, whole pixel rows drop out as well: 1 of 2, then 3 of 4.
         if (vRise > 0.6 && mod(pixel.y, 4.0) > 1.5) discard;
         if (vRise > 0.82 && mod(pixel.y, 8.0) > 1.5) discard;`
      );
  };
  return material;
}

/**
 * Cars seen through whatever hides them: a dotted silhouette, drawn only where occluded —
 * and only by a building (the stencil), not by a tree or a lamp that hides just a part.
 */
export function xrayMaterial(color: number): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({
    color,
    depthWrite: false,
    depthFunc: THREE.GreaterDepth,
    stencilWrite: true,
    stencilRef: stencilOccluder,
    stencilFunc: THREE.EqualStencilFunc,
    stencilFail: THREE.KeepStencilOp,
    stencilZFail: THREE.KeepStencilOp,
    stencilZPass: THREE.KeepStencilOp,
  });
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>
       ${checkerDiscard}`
    );
  };
  return material;
}
