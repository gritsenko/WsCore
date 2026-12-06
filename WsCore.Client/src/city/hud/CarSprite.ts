import type { Palette } from '../../voxel/Mesher';
import type { VoxelModel } from '../../voxel/VoxelModel';

const toSrgb = (linear: number) => {
  const c = linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, c)) * 255);
};

/**
 * A car's side view as a tiny picture: for every (length, height) cell the voxel nearest to
 * the viewer, in its palette colour. One canvas pixel per voxel, shown `scale` CSS pixels
 * wide (a whole number, so it stays crisp).
 */
export function drawSideView(
  canvas: HTMLCanvasElement,
  model: VoxelModel,
  palette: Palette,
  scale = 4
): void {
  canvas.width = model.sz;
  canvas.height = model.sy;
  canvas.style.width = `${model.sz * scale}px`;
  canvas.style.height = `${model.sy * scale}px`;
  const context = canvas.getContext('2d');
  if (!context) return;
  const image = context.createImageData(model.sz, model.sy);
  for (let y = 0; y < model.sy; y++) {
    for (let z = 0; z < model.sz; z++) {
      let voxel = 0;
      let depth = 0;
      for (let x = 0; x < model.sx && !voxel; x++) {
        voxel = model.get(x, y, z);
        depth = x;
      }
      const color = palette[voxel];
      if (!color) continue;
      // Things set back from the side (the cabin, the roof) are a shade darker.
      const shade = depth === 0 ? 1 : 0.82;
      const at = (z + (model.sy - 1 - y) * model.sz) * 4;
      image.data[at] = toSrgb(color.r * shade);
      image.data[at + 1] = toSrgb(color.g * shade);
      image.data[at + 2] = toSrgb(color.b * shade);
      image.data[at + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
}
