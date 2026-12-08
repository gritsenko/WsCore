/**
 * Chat message grouping (Discord-style): a message right after another one by the same
 * author, sent soon after it, is drawn without its avatar and header — the author is
 * already on screen. Pure, so the rule is unit-tested apart from the DOM.
 */

/** How long after the previous message a message still joins its group. */
export const GROUP_WINDOW_MS = 5 * 60 * 1000;

/** What the grouping rule needs to know about a drawn message. */
export interface GroupedMessage {
  /** The author's user id; 0 = an anonymous connection (told apart by name only). */
  userId: number;
  /** The author's name as the message shows it (a rename starts a new group). */
  name: string;
  sentAtMs: number;
}

/** Whether `next`, drawn right after `prev`, continues `prev`'s group. */
export function continuesGroup(prev: GroupedMessage | null, next: GroupedMessage): boolean {
  if (!prev) return false;
  if (prev.userId !== next.userId || prev.name !== next.name) return false;
  const gap = next.sentAtMs - prev.sentAtMs;
  if (!(gap >= 0 && gap <= GROUP_WINDOW_MS)) return false;
  // Not across midnight: the group's header shows one day.
  return new Date(prev.sentAtMs).toDateString() === new Date(next.sentAtMs).toDateString();
}
