import type { ViewAngle } from '../voxel/PixelView';

/**
 * The camera: turned only a little off north (−z up the screen), so the streets run almost
 * straight across and up the screen and driving reads as "up = away", yet the view still
 * looks down at an angle and shows the fronts and left sides of buildings. Degrees; the
 * negative turn puts the camera south-west of what it looks at.
 */
export const cameraYaw = -10;
export const cameraPitch = 60;

/** How far behind a wall of this height the ground is hidden from the camera (north of it). */
export function hiddenBehind(height: number, pitch = cameraPitch): number {
  return height / Math.tan((pitch * Math.PI) / 180);
}

/** The camera's angle; `?yaw=` / `?pitch=` override it (to try other angles). */
export function cameraAngle(search = location.search): ViewAngle {
  const query = new URLSearchParams(search);
  const asked = (name: string, min: number, max: number, fallback: number) => {
    const value = Number(query.get(name) ?? NaN);
    return Number.isFinite(value) && value >= min && value <= max ? value : fallback;
  };
  const degrees = Math.PI / 180;
  return {
    yaw: asked('yaw', -90, 90, cameraYaw) * degrees,
    pitch: asked('pitch', 15, 85, cameraPitch) * degrees,
  };
}
