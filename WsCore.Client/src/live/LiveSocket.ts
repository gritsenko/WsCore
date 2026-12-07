/**
 * A game's own socket to its server module on WsCore (`/live/{slug}`, server side
 * `Games/Live/LiveSocket.cs`), wherever the game is hosted — this portal, the jam, anywhere.
 *
 * - Handshake, the first message: `[0][key: 16 bytes][name: UTF-8, ≤ 48 bytes]`. The key is
 *   random and kept on the device (`playerKey`); the server knows the player by its hash.
 * - Up: the game's bytes as they are (≤ `liveMaxInputBytes`).
 * - Down: `[1][bytes]` = data (reliable, in order), `[2][bytes]` = frame (latest state, may be skipped).
 *
 * Reconnects by itself (0.5 s doubling to 8 s); `onOpen` comes after every handshake, so the
 * game says hello again each time. Pure apart from the injected socket and timers.
 */

export const liveMaxInputBytes = 512;
export const liveKeyBytes = 16;
export const liveMaxNameBytes = 48;
export const liveDataKind = 1;
export const liveFrameKind = 2;
const handshakeKind = 0;
const firstRetryMs = 500;
const lastRetryMs = 8000;

/** The bits of a WebSocket this uses (a fake one in tests). */
export interface LiveSocketLike {
  binaryType: string;
  readonly readyState: number;
  onopen: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  send(data: Uint8Array): void;
  close(): void;
}

export interface LiveSocketOptions {
  url: string;
  key: Uint8Array;
  name: string;
  /** Connected and introduced (also after every reconnect). */
  onOpen?: () => void;
  /** The connection is gone; a retry is scheduled. */
  onClose?: () => void;
  onData?: (bytes: Uint8Array) => void;
  onFrame?: (bytes: Uint8Array) => void;
  createSocket?: (url: string) => LiveSocketLike;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

const openState = 1;

/** The handshake bytes; the name is cut to whole characters within `liveMaxNameBytes`. */
export function liveHandshake(key: Uint8Array, name: string): Uint8Array {
  if (key.length !== liveKeyBytes) throw new Error(`a live key is ${liveKeyBytes} bytes`);
  const encoder = new TextEncoder();
  let bytes = encoder.encode(name);
  if (bytes.length > liveMaxNameBytes) {
    let cut = '';
    for (const ch of name) {
      if (encoder.encode(cut + ch).length > liveMaxNameBytes) break;
      cut += ch;
    }
    bytes = encoder.encode(cut);
  }
  const message = new Uint8Array(1 + liveKeyBytes + bytes.length);
  message[0] = handshakeKind;
  message.set(key, 1);
  message.set(bytes, 1 + liveKeyBytes);
  return message;
}

/**
 * The player's key on this device (`localStorage`, base64), made once. Without storage (a
 * sandbox, private mode) a fresh one per page — the player is new each time, nothing breaks.
 */
export function playerKey(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null,
  item = 'live.playerKey'
): Uint8Array {
  try {
    const stored = storage?.getItem(item);
    if (stored) {
      const bytes = Uint8Array.from(atob(stored), c => c.charCodeAt(0));
      if (bytes.length === liveKeyBytes) return bytes;
    }
  } catch {
    /* storage refused or garbage: make a new one */
  }
  const key = crypto.getRandomValues(new Uint8Array(liveKeyBytes));
  try {
    storage?.setItem(item, btoa(String.fromCharCode(...key)));
  } catch {
    /* kept for this page only */
  }
  return key;
}

export class LiveSocket {
  private socket: LiveSocketLike | null = null;
  private timer: unknown = null;
  private retryMs = firstRetryMs;
  private closed = false;
  private readonly createSocket: (url: string) => LiveSocketLike;
  private readonly setTimer: (callback: () => void, ms: number) => unknown;
  private readonly clearTimer: (timer: unknown) => void;

  constructor(private readonly options: LiveSocketOptions) {
    this.createSocket =
      options.createSocket ?? (url => new WebSocket(url) as unknown as LiveSocketLike);
    this.setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    this.clearTimer =
      options.clearTimer ?? (timer => clearTimeout(timer as ReturnType<typeof setTimeout>));
    this.connect();
  }

  /** True while connected and introduced. */
  get open(): boolean {
    return this.socket !== null && this.socket.readyState === openState;
  }

  /** Sends the game's bytes; false (dropped) while not connected or too large. */
  send(bytes: Uint8Array): boolean {
    if (!this.open || bytes.length === 0 || bytes.length > liveMaxInputBytes) return false;
    this.socket!.send(bytes);
    return true;
  }

  close(): void {
    this.closed = true;
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onopen = socket.onclose = socket.onerror = socket.onmessage = null;
      socket.close();
    }
  }

  private connect(): void {
    this.timer = null;
    if (this.closed) return;
    let socket: LiveSocketLike;
    try {
      socket = this.createSocket(this.options.url);
    } catch {
      this.retry();
      return;
    }
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      socket.send(liveHandshake(this.options.key, this.options.name));
      this.retryMs = firstRetryMs;
      this.options.onOpen?.();
    };
    socket.onmessage = event => {
      if (this.socket !== socket || !(event.data instanceof ArrayBuffer)) return;
      const bytes = new Uint8Array(event.data);
      if (bytes.length < 2) return;
      if (bytes[0] === liveDataKind) this.options.onData?.(bytes.subarray(1));
      else if (bytes[0] === liveFrameKind) this.options.onFrame?.(bytes.subarray(1));
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.options.onClose?.();
      this.retry();
    };
    // An error is followed by close; nothing to do here.
    socket.onerror = () => {};
  }

  private retry(): void {
    if (this.closed || this.timer !== null) return;
    const wait = this.retryMs;
    this.retryMs = Math.min(lastRetryMs, this.retryMs * 2);
    this.timer = this.setTimer(() => this.connect(), wait);
  }
}
