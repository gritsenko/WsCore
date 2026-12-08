import { credit } from './Format';

/** Creates an element with a class and (optionally) text. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = ''
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

/**
 * Writes text only when it changed: the HUD is refreshed every frame. The credit mark
 * (`Format.credit`) becomes the coin icon, `<i class="credit">`.
 */
export function setText(element: HTMLElement, text: string): void {
  if (!text.includes(credit)) {
    if ('text' in element.dataset) delete element.dataset.text;
    else if (element.textContent === text) return;
    element.textContent = text;
    return;
  }
  if (element.dataset.text === text) return;
  element.dataset.text = text;
  const parts: Node[] = [];
  text.split(credit).forEach((piece, index) => {
    if (index > 0) {
      const coin = document.createElement('i');
      coin.className = 'credit';
      coin.setAttribute('aria-label', 'кр.');
      parts.push(coin);
    }
    if (piece) parts.push(document.createTextNode(piece));
  });
  element.replaceChildren(...parts);
}

/** A bar of `count` discrete segments (`<i>`s); `fill` lights some of them. */
export function segments(element: HTMLElement, count: number): HTMLElement {
  element.classList.add('segments');
  if (element.children.length !== count)
    element.replaceChildren(...Array.from({ length: count }, () => document.createElement('i')));
  return element;
}

/** Lights the first `lit` segments of a bar made by `segments`. */
export function fill(element: HTMLElement, lit: number): void {
  const items = element.children;
  for (let i = 0; i < items.length; i++) {
    const on = i < lit;
    if (((items[i] as HTMLElement).dataset.on !== undefined) !== on)
      (items[i] as HTMLElement).toggleAttribute('data-on', on);
  }
}

/** How many of `count` segments a share 0..1 lights: whole ones, any share above 0 at least one. */
export function litSegments(share: number, count: number): number {
  if (!(share > 0)) return 0;
  return Math.min(count, Math.max(1, Math.round(share * count)));
}

export function setHidden(element: HTMLElement, hidden: boolean): void {
  if (element.hidden !== hidden) element.hidden = hidden;
}

/** Sets or removes a data attribute used as a style hook. */
export function setFlag(element: HTMLElement, name: string, value: string | null): void {
  if (value === null) {
    if (name in element.dataset) delete element.dataset[name];
  } else if (element.dataset[name] !== value) {
    element.dataset[name] = value;
  }
}
