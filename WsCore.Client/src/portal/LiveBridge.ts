/**
 * The generic live channel between a portal game's iframe and its server module, through
 * the page (GameHost): the page relays bytes and understands none of them.
 *
 * Down (page → iframe): `{ source, frame: ArrayBuffer }` (GameFrameEvent, latest state —
 * frames may be skipped), `{ source, data: ArrayBuffer }` (GameDataEvent, reliable, in order).
 * Up (iframe → page): `{ source, input: ArrayBuffer }` → GameInputRequest.
 */
export const liveBridgeSource = 'wscore-live';
/** The server drops anything larger (LiveGames.MaxInputBytes). */
export const liveMaxInputBytes = 512;
/** At most one input per this many ms leaves the page; one sent sooner waits, latest wins. */
export const liveInputIntervalMs = 20;

/** The bytes of an `input` from the game, or null if it is not one the page may send. */
export function liveInputBytes(value: unknown): Uint8Array | null {
  let bytes: Uint8Array | null = null;
  if (value instanceof ArrayBuffer) bytes = new Uint8Array(value.slice(0));
  else if (value instanceof Uint8Array) bytes = value.slice();
  if (!bytes || bytes.length === 0 || bytes.length > liveMaxInputBytes) return null;
  return bytes;
}
