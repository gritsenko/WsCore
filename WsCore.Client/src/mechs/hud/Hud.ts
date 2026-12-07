import { arena, rules, type MechSpec } from '../Rules';
import { Phase, type RosterEntry } from '../net/Wire';
import { paintOf } from '../world/Materials';

const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;
const css = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

const icons: Record<string, string> = {
  dash: '<svg viewBox="0 0 24 24"><path d="M4 6l6 6-6 6M11 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  shield:
    '<svg viewBox="0 0 24 24"><path d="M3 17a9 9 0 0118 0M6.5 17a5.5 5.5 0 0111 0" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M2 19h20" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  repair:
    '<svg viewBox="0 0 24 24"><path d="M12 4v16M4 12h16" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></svg>',
};

const weaponIcons: Record<string, string> = {
  mg: '<svg viewBox="0 0 32 32"><path d="M5 12h17M5 20h17M22 9v14h5V9z" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  plasma:
    '<svg viewBox="0 0 32 32"><path d="M18 3L8 18h7l-2 11 11-16h-7z" fill="currentColor"/></svg>',
  rockets:
    '<svg viewBox="0 0 32 32"><path d="M6 26l4-4M10 22l-3-1 4-6h5M10 22l1 3 6-4v-5M16 16c3-6 7-9 11-11-2 4-5 8-11 11z" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/></svg>',
};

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
  private readonly abilityRing = document.querySelector<SVGCircleElement>('#ability-ring')!;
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
    this.map = this.minimap.getContext('2d')!;
    this.mapBase = document.createElement('canvas');
    this.mapBase.width = this.mapBase.height = 96;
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
      ...top.map(entry => {
        const li = document.createElement('li');
        if (entry.id === ownId) li.className = 'own';
        const name = document.createElement('span');
        const dot = document.createElement('i');
        dot.className = 'dot';
        dot.style.background = css(paintOf(entry.color));
        name.append(dot, entry.name);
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
    const weapon = document.createElement('span');
    weapon.className = 'weapon';
    weapon.textContent = '✕';
    li.append(name(killer), weapon, name(victim));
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
    if (this.abilityKind !== spec.ability.kind) {
      this.abilityKind = spec.ability.kind;
      $('#ability-icon').innerHTML = icons[spec.ability.kind] ?? '';
      this.ability.title = `${spec.ability.name} (пробел)`;
      this.ability.setAttribute('aria-label', spec.ability.name);
    }
  }

  setAbility(spec: MechSpec, cooldown: number, active: boolean): void {
    const share = spec.ability.cooldown > 0 ? cooldown / spec.ability.cooldown : 0;
    this.abilityRing.style.strokeDashoffset = String(119.4 * Math.max(0, Math.min(1, share)));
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
    $('#fire-icon').innerHTML = weaponIcons[kind] ?? '';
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
    const scale = 96 / (arena.half * 2);
    g.fillStyle = '#b98652';
    g.fillRect(0, 0, 96, 96);
    g.fillStyle = '#7a4630';
    const edge = (arena.half - arena.limit) * scale;
    g.fillRect(0, 0, 96, edge);
    g.fillRect(0, 96 - edge, 96, edge);
    g.fillRect(0, 0, edge, 96);
    g.fillRect(96 - edge, 0, edge, 96);
    for (const o of arena.obstacles) {
      g.fillStyle = o.kind === 'mesa' || o.kind === 'rocks' ? '#7a4630' : '#e2cfb2';
      g.fillRect(
        (o.x - o.width / 2 + arena.half) * scale,
        (o.z - o.depth / 2 + arena.half) * scale,
        Math.max(1, o.width * scale),
        Math.max(1, o.depth * scale)
      );
    }
  }

  /**
   * The minimap turned like the view (the camera looks from the +x +z corner), round, with the
   * kits and the mechs.
   */
  drawMinimap(dots: readonly MinimapDot[], kits: number): void {
    const g = this.map;
    const scale = 96 / (arena.half * 2);
    g.clearRect(0, 0, 96, 96);
    g.save();
    g.beginPath();
    g.arc(48, 48, 47, 0, Math.PI * 2);
    g.clip();
    g.translate(48, 48);
    g.rotate(Math.PI / 4);
    g.scale(0.92, 0.92);
    g.translate(-48, -48);
    g.drawImage(this.mapBase, 0, 0);
    g.fillStyle = '#5fe07a';
    arena.kits.forEach((kit, i) => {
      if (kits & (1 << i))
        g.fillRect((kit.x + arena.half) * scale - 1.5, (kit.z + arena.half) * scale - 1.5, 3, 3);
    });
    for (const dot of dots) {
      const x = (dot.x + arena.half) * scale;
      const z = (dot.z + arena.half) * scale;
      if (dot.own) {
        g.fillStyle = '#ffffff';
        g.fillRect(x - 3, z - 3, 6, 6);
      }
      g.fillStyle = dot.color;
      g.fillRect(x - 2, z - 2, 4, 4);
    }
    g.restore();
  }
}
