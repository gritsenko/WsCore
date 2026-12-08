import { setText } from './Dom';
import type { Toast } from './Notices';

const lifeMs = 3600;
const most = 4;

/** Short messages that stack up and leave by themselves. */
export class Toasts {
  private readonly shown: { element: HTMLElement; text: string; until: number }[] = [];

  constructor(private readonly root: HTMLElement) {}

  /** @param icon a HUD icon's name (hud/sprites/icons.png) */
  show(toast: Toast, icon = 'taxi', now = performance.now()): void {
    // The same thing said again (a second bump right after the first) just stays longer.
    const same = this.shown.find(item => item.text === toast.text);
    if (same) {
      same.until = now + lifeMs;
      return;
    }
    const element = document.createElement('p');
    element.className = `toast toast-${toast.tone}`;
    const picture = document.createElement('i');
    picture.className = 'icon';
    picture.dataset.icon = icon;
    const text = document.createElement('span');
    setText(text, toast.text);
    element.append(picture, text);
    this.root.appendChild(element);
    this.shown.push({ element, text: toast.text, until: now + lifeMs });
    while (this.shown.length > most) this.shown.shift()!.element.remove();
  }

  update(now: number): void {
    while (this.shown.length && this.shown[0].until <= now) this.shown.shift()!.element.remove();
  }
}
