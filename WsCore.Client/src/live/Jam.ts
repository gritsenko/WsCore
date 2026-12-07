/**
 * The platform's Jam SDK (`window.Jam`), if the page has one. Both the jam portal and ours
 * put it into a game's page; a game opened on its own has none, so every call is optional
 * and never throws.
 */
interface JamSdk {
  gameReady?: () => void;
  logEvent?: (name: string, params?: Record<string, unknown>) => void;
  setLeaderboardScore?: (board: string, score: number, extraData?: string) => Promise<boolean>;
}

function jam(): JamSdk | undefined {
  return (globalThis as { Jam?: JamSdk }).Jam;
}

/** The game can be played: the platform takes its loading screen away. */
export function jamGameReady(): void {
  try {
    jam()?.gameReady?.();
  } catch {
    /* the platform's problem, not the game's */
  }
}

export function jamEvent(name: string, params?: Record<string, unknown>): void {
  try {
    jam()?.logEvent?.(name, params);
  } catch {
    /* ignored */
  }
}

/** A score for the platform's board; resolves false where there is no board (or no player). */
export async function jamScore(board: string, score: number): Promise<boolean> {
  try {
    return (await jam()?.setLeaderboardScore?.(board, score)) ?? false;
  } catch {
    return false;
  }
}
