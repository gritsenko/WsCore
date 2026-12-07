import { arena, rules, type MechSpec } from '../Rules';
import { Phase, type RosterEntry } from '../net/Wire';
import { paintOf } from '../world/Materials';
import { iconUrls, installFrames } from './PixelArt';

const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;
const css = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

/** A pixel icon as an `<img>` (sized by CSS in HUD units, drawn without smoothing). */
function iconImage(urls: Record<string, string>, name: string): HTMLImageElement {
  const img = document.createElement('img');
  img.className = 'icon';
  img.alt = '';
  img.src = urls[name] ?? '';
  return img;
}

/** The minimap's size in its own pixels (drawn at the HUD unit, so its pixels match the HUD's). */
const mapSize = 64;

/** "4:05" */
export function clockText(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Best first: kills, then fewer deaths, then damage. */
export function ranked(roster: readonly RosterEntry[]): RosterEntry[] {
  return [...roster].sort(
    (a, b) => b.kills - a.kills || a.deaths - b.deaths || b.damage - a.damage || a.id - b.id
  );
}

export interface MinimapDot {
  x: number;
  z: number;
  color: string;
  own?: boolean;
}

/** Everything drawn in HTML over the arena. */
export class Hud {
  private readonly timer = $<HTMLOutputElement>('#timer');
  private readonly phase = $('#phase');
  private readonly leaders = $('#leaders');
  private readonly feedList = $('#feed');
  private readonly status = $('#status');
  private readonly me = $('#me');
  private readonly ability = $<HTMLButtonElement>('#ability');
  private readonly abilityCooldown = $('#ability-cooldown');
  private readonly portrait = $<HTMLCanvasElement>('#me-portrait');
  private readonly icons = iconUrls();
  private portraitKind = -1;
  private hurtTimer = 0;
  private readonly abilityTime = $('#ability-time');
  private readonly picker = $('#picker');
  private readonly cards = $('#picker-cards');
  private readonly results = $('#results');
  private readonly scores = $('#scores');
  private readonly minimap = $<HTMLCanvasElement>('#minimap');
  private readonly map: CanvasRenderingContext2D;
  private readonly mapBase: HTMLCanvasElement;
  private abilityKind = '';
  private weaponKind = '';
  private leadersKey = '';
  private picked = 1;
  /** Card canvases by mech kind (main draws the mechs into them). */
  readonly previews: HTMLCanvasElement[] = [];
  onPick: ((kind: number) => void) | null = null;
  /** «Тренировка без сервера» (shown while the server cannot be reached). */
  onTraining: (() => void) | null = null;
  private readonly callsignRow = $('#callsign-row');
  private readonly callsignInput = $<HTMLInputElement>('#callsign');
  private readonly training = $<HTMLButtonElement>('#training');

  constructor() {
    installFrames(document.documentElement);
    this.map = this.minimap.getContext('2d')!;
    this.mapBase = document.createElement('canvas');
    this.mapBase.width = this.mapBase.height = mapSize;
    this.drawMapBase();
    for (const spec of rules.mechs) this.cards.appendChild(this.card(spec));
    this.training.onclick = () => this.onTraining?.();
  }

  /** The callsign field in the picker (only before joining: the name goes with the connection). */
  showCallsign(name: string | null): void {
    this.callsignRow.hidden = name === null;
    if (name !== null) this.callsignInput.value = name;
  }

  get callsign(): string {
    return this.callsignInput.value.trim();
  }

  showTraining(shown: boolean): void {
    this.training.hidden = !shown;
  }

  private card(spec: MechSpec): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'card';
    button.setAttribute('aria-pressed', 'false');
    const preview = document.createElement('canvas');
    preview.width = 160;
    preview.height = 120;
    this.previews[spec.id] = preview;
    const title = document.createElement('b');
    title.textContent = spec.name;
    const role = document.createElement('small');
    role.textContent = `${spec.role} · ${spec.hp} прочности`;
    const list = document.createElement('dl');
    const row = (term: string, value: string) => {
      const dt = document.createElement('dt');
      dt.textContent = term;
      const dd = document.createElement('dd');
      dd.textContent = value;
      list.append(dt, dd);
    };
    row('Оружие', spec.weapon.name);
    row('Урон', `${spec.weapon.damage}${spec.weapon.count > 1 ? ` × ${spec.weapon.count}` : ''}`);
    row('Дальность', String(spec.weapon.range));
    row('Скорость', String(spec.speed));
    row('Умение', `${spec.ability.name}, ${spec.ability.cooldown} с`);
    button.append(preview, title, role, list);
    button.onclick = () => {
      this.select(spec.id);
      this.onPick?.(spec.id);
    };
    return button;
  }

  select(kind: number): void {
    this.picked = kind;
    [...this.cards.children].forEach((card, i) =>
      card.setAttribute('aria-pressed', String(i === kind))
    );
  }

  get selected(): number {
    return this.picked;
  }

  /** The picker: before the first spawn, or while waiting to come back. */
  showPicker(title: string | null, note = ''): void {
    if (title === null) {
      this.picker.hidden = true;
      return;
    }
    const heading = $('#picker-title');
    const line = $('#picker-note');
    if (heading.textContent !== title) heading.textContent = title;
    if (line.textContent !== note) line.textContent = note;
    this.picker.hidden = false;
  }

  get pickerOpen(): boolean {
    return !this.picker.hidden;
  }

  setStatus(text: string): void {
    if (this.status.textContent !== text) this.status.textContent = text;
  }

  setClock(phase: Phase, seconds: number): void {
    const text = clockText(seconds);
    if (this.timer.value !== text) this.timer.value = text;
    const label = phase === Phase.Results ? 'новый матч через' : 'до конца матча';
    if (this.phase.textContent !== label) this.phase.textContent = label;
  }

  setLeaders(roster: readonly RosterEntry[], ownId: number): void {
    const top = ranked(roster).slice(0, 3);
    const key = top.map(e => `${e.id}:${e.kills}:${e.name}:${e.color}`).join('|') + `/${ownId}`;
    if (key === this.leadersKey) return;
    this.leadersKey = key;
    this.leaders.replaceChildren(
      ...top.map((entry, i) => {
        const li = document.createElement('li');
        if (entry.id === ownId) li.className = 'own';
        const name = document.createElement('span');
        const place = document.createElement('i');
        place.className = 'place';
        if (i === 0) place.append(iconImage(this.icons, 'crown'));
        else place.textContent = String(i + 1);
        const dot = document.createElement('i');
        dot.className = 'dot';
        dot.style.background = css(paintOf(entry.color));
        name.append(place, dot, entry.name);
        const kills = document.createElement('b');
        kills.textContent = String(entry.kills);
        li.append(name, kills);
        return li;
      })
    );
    this.leaders.hidden = top.length === 0;
  }

  feed(killer: RosterEntry | undefined, victim: RosterEntry | undefined, ownId: number): void {
    const li = document.createElement('li');
    if (killer?.id === ownId || victim?.id === ownId) li.className = 'own';
    const name = (entry: RosterEntry | undefined) => {
      const b = document.createElement('b');
      b.textContent = entry?.name ?? '—';
      if (entry) b.style.color = css(paintOf(entry.color));
      return b;
    };
    li.append(name(killer), iconImage(this.icons, 'skull'), name(victim));
    this.feedList.prepend(li);
    while (this.feedList.children.length > 5) this.feedList.lastElementChild?.remove();
    setTimeout(() => li.remove(), 6000);
  }

  setMe(spec: MechSpec | null, hp: number, name: string, alive = true): void {
    this.me.hidden = spec === null;
    this.ability.hidden = spec === null || !alive;
    if (!spec) return;
    $('#me-name').textContent = name;
    $('#me-role').textContent = `${spec.name} · ${spec.role}`;
    $('#me-hp').style.width = `${Math.max(0, Math.min(100, (hp / spec.hp) * 100))}%`;
    $('#me-hp-text').textContent = String(Math.max(0, hp));
    this.me.toggleAttribute('data-low', hp <= spec.hp * 0.3);
    if (this.portraitKind !== spec.id && this.previews[spec.id]) {
      this.portraitKind = spec.id;
      const g = this.portrait.getContext('2d');
      g?.clearRect(0, 0, this.portrait.width, this.portrait.height);
      // The middle of the card's picture, one to one (the mech stands there).
      const w = this.portrait.width;
      const h = this.portrait.height;
      g?.drawImage(this.previews[spec.id], (160 - w) / 2, (120 - h) / 2, w, h, 0, 0, w, h);
    }
    if (this.abilityKind !== spec.ability.kind) {
      this.abilityKind = spec.ability.kind;
      $('#ability-icon').replaceChildren(iconImage(this.icons, spec.ability.kind));
      this.ability.title = `${spec.ability.name} (пробел)`;
      this.ability.setAttribute('aria-label', spec.ability.name);
    }
  }

  setAbility(spec: MechSpec, cooldown: number, active: boolean): void {
    const share = spec.ability.cooldown > 0 ? cooldown / spec.ability.cooldown : 0;
    // The shutter over the icon drops in whole eighths (pixel steps, not a smooth slide).
    const steps = Math.ceil(Math.max(0, Math.min(1, share)) * 8);
    const height = `${(steps / 8) * 100}%`;
    if (this.abilityCooldown.style.height !== height) this.abilityCooldown.style.height = height;
    const ready = cooldown <= 0.05;
    this.ability.toggleAttribute('data-ready', ready);
    this.ability.toggleAttribute('data-active', active);
    const text = ready || active ? '' : String(Math.ceil(cooldown));
    if (this.abilityTime.textContent !== text) this.abilityTime.textContent = text;
  }

  /** The fire button's icon: the own mech's weapon. */
  setWeapon(kind: string): void {
    if (kind === this.weaponKind) return;
    this.weaponKind = kind;
    $('#fire-icon').replaceChildren(iconImage(this.icons, kind));
  }

  /** The own panel flashes red for a moment: a hit taken (instead of shaking the camera). */
  hurt(): void {
    this.me.setAttribute('data-hurt', '');
    clearTimeout(this.hurtTimer);
    this.hurtTimer = window.setTimeout(() => this.me.removeAttribute('data-hurt'), 160);
  }

  /** Fills a results-style table body. */
  private rows(body: HTMLElement, roster: readonly RosterEntry[], ownId: number): void {
    body.replaceChildren(
      ...ranked(roster).map((entry, i) => {
        const tr = document.createElement('tr');
        tr.className = `${entry.id === ownId ? 'own' : ''} ${entry.bot ? 'bot' : ''}`.trim();
        for (const value of [i + 1, entry.name, entry.kills, entry.deaths, entry.damage]) {
          const td = document.createElement('td');
          td.textContent = String(value);
          tr.appendChild(td);
        }
        return tr;
      })
    );
  }

  showResults(roster: readonly RosterEntry[] | null, ownId: number, nextIn = 0): void {
    this.results.hidden = roster === null;
    if (!roster) return;
    this.rows($('#results-rows'), roster, ownId);
    $('#results-next').textContent = `Новый матч через ${Math.max(0, Math.ceil(nextIn))} с`;
  }

  showScores(roster: readonly RosterEntry[] | null, ownId: number): void {
    this.scores.hidden = roster === null;
    if (roster) this.rows($('#scores-rows'), roster, ownId);
  }

  private drawMapBase(): void {
    const g = this.mapBase.getContext('2d')!;
    const scale = mapSize / (arena.half * 2);
    g.fillStyle = '#b98652';
    g.fillRect(0, 0, mapSize, mapSize);
    g.fillStyle = '#7a4630';
    const edge = Math.round((arena.half - arena.limit) * scale);
    g.fillRect(0, 0, mapSize, edge);
    g.fillRect(0, mapSize - edge, mapSize, edge);
    g.fillRect(0, 0, edge, mapSize);
    g.fillRect(mapSize - edge, 0, edge, mapSize);
    for (const o of arena.obstacles) {
      g.fillStyle = o.kind === 'mesa' || o.kind === 'rocks' ? '#7a4630' : '#e2cfb2';
      g.fillRect(
        Math.round((o.x - o.width / 2 + arena.half) * scale),
        Math.round((o.z - o.depth / 2 + arena.half) * scale),
        Math.max(1, Math.round(o.width * scale)),
        Math.max(1, Math.round(o.depth * scale))
      );
    }
  }

  /**
   * The minimap turned like the view (the camera looks from the +x +z corner), round, with the
   * kits and the mechs.
   */
  drawMinimap(dots: readonly MinimapDot[], kits: number): void {
    const g = this.map;
    const half = mapSize / 2;
    const scale = mapSize / (arena.half * 2);
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, mapSize, mapSize);
    g.save();
    // An octagon, like the plate around it.
    const cut = 12;
    g.beginPath();
    g.moveTo(cut, 0);
    g.lineTo(mapSize - cut, 0);
    g.lineTo(mapSize, cut);
    g.lineTo(mapSize, mapSize - cut);
    g.lineTo(mapSize - cut, mapSize);
    g.lineTo(cut, mapSize);
    g.lineTo(0, mapSize - cut);
    g.lineTo(0, cut);
    g.closePath();
    g.fillStyle = '#7a4630';
    g.fill();
    g.clip();
    g.translate(half, half);
    g.rotate(Math.PI / 4);
    g.scale(0.92, 0.92);
    g.translate(-half, -half);
    g.drawImage(this.mapBase, 0, 0);
    g.restore();
    // Dots are drawn upright on whole pixels, where the rotated map puts them.
    const place = (x: number, z: number): [number, number] => {
      const px = ((x + arena.half) * scale - half) * 0.92;
      const pz = ((z + arena.half) * scale - half) * 0.92;
      const c = Math.SQRT1_2;
      return [Math.round(half + px * c - pz * c), Math.round(half + px * c + pz * c)];
    };
    g.fillStyle = '#5fe07a';
    arena.kits.forEach((kit, i) => {
      if (!(kits & (1 << i))) return;
      const [x, y] = place(kit.x, kit.z);
      g.fillRect(x - 1, y, 3, 1);
      g.fillRect(x, y - 1, 1, 3);
    });
    for (const dot of dots) {
      const [x, y] = place(dot.x, dot.z);
      g.fillStyle = '#16120d';
      g.fillRect(x - 2, y - 2, dot.own ? 5 : 4, dot.own ? 5 : 4);
      g.fillStyle = dot.own ? '#ffffff' : dot.color;
      g.fillRect(x - 1, y - 1, dot.own ? 3 : 2, dot.own ? 3 : 2);
    }
  }
}
