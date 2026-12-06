import * as THREE from 'three';
import type { MeshData } from '../voxel/Mesher';
import { voxelSize } from '../world/CityWorld';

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

/**
 * Lit, shadowed voxels. Colours come from the vertices (AO is baked in); each voxel's
 * brightness is nudged by a hash of its cell, so surfaces read as many little cubes.
 */
export function voxelMaterial(occluder = false): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  // The visible surface leaves its kind in the stencil (whatever passes the depth test
  // last is what is seen): 1 = something that can hide a car, 0 = trees, lamps, ground…
  material.stencilWrite = true;
  material.stencilRef = occluder ? stencilOccluder : 0;
  material.stencilFunc = THREE.AlwaysStencilFunc;
  material.stencilZPass = THREE.ReplaceStencilOp;
  material.onBeforeCompile = shader => {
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
       if (mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.0) > 0.5) discard;`
    );
  };
  return material;
}
