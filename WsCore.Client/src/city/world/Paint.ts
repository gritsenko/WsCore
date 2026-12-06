/**
 * Car paints, indexed by `CityCar.color`. The server gives each driver the lowest index no
 * other car has, so every car in the city looks different and the same to everyone.
 * Index 0 is the classic taxi yellow.
 */
export const carPaints = [
  0xf2b632, 0xd2463a, 0x3f6fd0, 0x3f9a52, 0xe5832e, 0x8a5cc4, 0x2fa3a0, 0xe8e6de, 0xe06fa6,
  0x9cc23c, 0x6fb6e8, 0x8a5a3a, 0x3a3d44, 0xa6adb4, 0xb8327e, 0x7d8a3c,
] as const;

/** The paint for a car; servers that predate paints get one picked from the connection id. */
export function carPaint(color: number | undefined, clientId: number): number {
  const index = Number.isInteger(color) ? (color as number) : clientId;
  return carPaints[((index % carPaints.length) + carPaints.length) % carPaints.length];
}
