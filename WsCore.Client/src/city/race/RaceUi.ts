import {
  CityAction,
  RacePhase,
  RacerFlag,
  type CityProfile,
  type RaceResult,
  type RaceSelf,
  type RaceState,
} from '../net/Wire';
import { el, fill, litSegments, segments, setFlag, setHidden, setText } from '../hud/Dom';
import { countdown, money } from '../hud/Format';
import { carPaint } from '../world/Paint';
import { armorOffer, raceTime, secondsLeft, startLight, weaponOffers } from './RaceRules';
import { raceRules } from './Track';

export interface RaceUiActions {
  act(action: CityAction, arg: number): void;
  /** Gives the keyboard back to the game after a click on a button. */
  focusGame(): void;
}

export interface RaceUiFrame {
  now: number;
  profile: CityProfile | null;
  /** In the city: the car stands at the stadium's gate. */
  atGate: boolean;
  /** In the city: an order on board (no racing with a passenger). */
  carrying: boolean;
  /** The race this page is in (null: the city). */
  state: RaceState | null;
  /** Seconds left of the race's phase now. */
  phaseLeft: number;
  /** Seconds since the race started (the start light). */
  sinceStart: number;
  self: RaceSelf | null;
  /** Seconds since `self` arrived (its timers count down from then). */
  selfAge: number;
  results: RaceResult[] | null;
  /** The own racer's id (= the connection). */
  ownId: number;
  /** The own car is over the finish line. */
  finished: boolean;
}

/** Segments in the health bar. */
const hpSegments = 12;
const css = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

/** A button of words only (a price carries its own coin). */
function textButton(className: string): HTMLButtonElement {
  const button = el('button', className);
  button.type = 'button';
  button.append(el('span'));
  return button;
}

function iconButton(className: string, icon: string, text: string): HTMLButtonElement {
  const button = el('button', className);
  button.type = 'button';
  const picture = el('i', 'bicon');
  picture.dataset.bicon = icon;
  button.append(picture, el('span', '', text));
  return button;
}

function panel(id: string, className: string, tab: string, label: string): HTMLElement {
  const section = el('section', `panel ${className}`);
  section.id = id;
  section.setAttribute('aria-label', label);
  section.hidden = true;
  const head = el('div', 'tab');
  head.append(el('span', '', tab));
  section.append(head);
  return section;
}

interface ShopRow {
  root: HTMLElement;
  state: HTMLElement;
  ammo: HTMLElement;
  buy: HTMLButtonElement;
  pack: HTMLButtonElement;
}

/**
 * The stadium on screen, as DOM over the game: the gate's panel in the city, the lobby before
 * a race (who is in, the countdown, the shop), the race's own panel (lap, place, health,
 * ammo), the big lights in the middle (the start, a respawn, the finish) and the results.
 * It only asks — the server decides.
 */
export class RaceUi {
  private readonly gate: HTMLElement;
  private readonly gateNote: HTMLElement;
  private readonly gateGo: HTMLButtonElement;
  private gateDismissed = false;

  private readonly lobby: HTMLElement;
  private readonly lobbyTitle: HTMLElement;
  private readonly lobbyClock: HTMLElement;
  private readonly lobbyMoney: HTMLElement;
  private readonly entrants: HTMLElement;
  private readonly shop: ShopRow[] = [];
  private readonly armorState: HTMLElement;
  private readonly armorBuy: HTMLButtonElement;
  private readonly startNow: HTMLButtonElement;
  private entrantsShown = '';

  private readonly hud: HTMLElement;
  private readonly lap: HTMLElement;
  private readonly place: HTMLElement;
  private readonly hp: HTMLElement;
  private readonly ammo: HTMLElement[] = [];
  private readonly boosts: HTMLElement;
  private readonly kills: HTMLElement;
  private readonly clock: HTMLElement;
  private readonly center: HTMLElement;
  /** The touch buttons of the weapons (index.html, `data-drive` 32 / 64 / 128). */
  private readonly weaponButtons = [32, 64, 128].map(bit =>
    document.querySelector<HTMLElement>(`.pedal-weapon[data-drive='${bit}']`)
  );

  private readonly results: HTMLElement;
  private readonly table: HTMLElement;
  private readonly resultsNote: HTMLElement;
  private resultsShown: RaceResult[] | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly actions: RaceUiActions
  ) {
    const act =
      (action: CityAction, arg = 0) =>
      () => {
        actions.act(action, arg);
        actions.focusGame();
      };

    // ---- the gate (in the city) ----
    this.gate = panel('stadium-gate', 'stadium-gate', 'Стадион', 'Стадион');
    const gateHead = el('header', 'race-head');
    const gateIcon = el('i', 'icon');
    gateIcon.dataset.icon = 'flag';
    gateHead.append(gateIcon, el('h2', '', 'Боевые гонки'));
    const close = iconButton('button', 'cross', '');
    close.setAttribute('aria-label', 'Закрыть');
    close.addEventListener('click', () => {
      this.gateDismissed = true;
      actions.focusGame();
    });
    gateHead.append(close);
    const rules = el(
      'p',
      'race-text',
      `${raceRules.laps} круга, до ${raceRules.capacity} машин, оружие и бонусы на трассе. ` +
        `Победа — ${money(raceRules.rewards[0])}, за каждого уничтоженного +${money(raceRules.killReward)}.`
    );
    this.gateNote = el('p', 'race-note');
    this.gateGo = iconButton('button good', 'go', 'На старт');
    this.gateGo.addEventListener('click', act(CityAction.RaceEnter));
    this.gate.append(gateHead, rules, this.gateNote, this.gateGo);

    // ---- the lobby ----
    this.lobby = panel('race-lobby', 'race-lobby', 'Стадион', 'Подготовка к заезду');
    const lobbyHead = el('header', 'race-head');
    this.lobbyTitle = el('h2', '', 'Заезд');
    this.lobbyClock = el('output', 'race-clock well');
    this.lobbyMoney = el('output', 'race-money well');
    lobbyHead.append(this.lobbyTitle, this.lobbyClock, this.lobbyMoney);
    this.entrants = el('ul', 'race-entrants');
    const shop = el('div', 'race-shop');
    for (const weapon of raceRules.weapons) {
      const row = el('article', 'race-item well');
      const name = el('h3', '', weapon.name);
      const state = el('p', 'race-item-state');
      const ammo = el('p', 'race-item-ammo');
      const buy = textButton('button good');
      buy.addEventListener('click', act(CityAction.BuyWeapon, weapon.id));
      const pack = textButton('button');
      pack.addEventListener('click', act(CityAction.BuyAmmo, weapon.id));
      row.dataset.weapon = String(weapon.id);
      row.append(name, state, ammo, buy, pack);
      shop.append(row);
      this.shop.push({ root: row, state, ammo, buy, pack });
    }
    const armor = el('article', 'race-item well');
    armor.dataset.weapon = 'armor';
    this.armorState = el('p', 'race-item-state');
    this.armorBuy = textButton('button good');
    this.armorBuy.addEventListener('click', () => {
      const profile = this.lastProfile;
      if (profile) actions.act(CityAction.BuyArmor, profile.armor + 1);
      actions.focusGame();
    });
    armor.append(el('h3', '', 'Броня'), this.armorState, this.armorBuy);
    shop.append(armor);
    const foot = el('footer', 'race-foot');
    const leave = iconButton('button danger', 'cross', 'В город');
    leave.addEventListener('click', act(CityAction.RaceLeave));
    this.startNow = iconButton('button good', 'go', 'Старт сейчас');
    this.startNow.addEventListener('click', act(CityAction.RaceStartNow));
    foot.append(leave, this.startNow);
    this.lobby.append(lobbyHead, this.entrants, shop, foot);

    // ---- the race's own panel ----
    this.hud = panel('race-hud', 'race-hud', 'Заезд', 'Заезд');
    const rows = el('div', 'race-rows');
    this.lap = el('output', 'race-big');
    this.place = el('output', 'race-big');
    const lapRow = el('div', 'race-row');
    lapRow.append(el('span', '', 'Круг'), this.lap, el('span', '', 'Место'), this.place);
    this.hp = segments(el('i', 'race-hp well'), hpSegments);
    const ammoRow = el('div', 'race-ammo');
    for (const weapon of raceRules.weapons) {
      const item = el('span', 'race-ammo-item');
      item.dataset.weapon = String(weapon.id);
      item.title = weapon.name;
      this.ammo.push(item);
      ammoRow.append(item);
    }
    this.boosts = el('div', 'race-boosts');
    this.kills = el('span', 'race-kills');
    this.clock = el('output', 'race-time');
    rows.append(lapRow, this.hp, ammoRow, this.boosts, this.kills, this.clock);
    const out = iconButton('button danger race-out', 'cross', '');
    out.setAttribute('aria-label', 'Покинуть заезд');
    out.title = 'Покинуть заезд';
    out.addEventListener('click', act(CityAction.RaceLeave));
    this.hud.append(rows, out);

    this.center = el('div', 'race-center');
    this.center.setAttribute('role', 'status');
    this.center.hidden = true;

    // ---- the results ----
    this.results = panel('race-results', 'race-results', 'Финиш', 'Итоги заезда');
    this.table = el('ol', 'race-table');
    this.resultsNote = el('p', 'race-note');
    const back = iconButton('button good', 'go', 'В город');
    back.addEventListener('click', act(CityAction.RaceLeave));
    this.results.append(this.table, this.resultsNote, back);

    for (const element of [this.gate, this.lobby, this.hud, this.center, this.results])
      element.addEventListener('click', () => actions.focusGame());
    root.append(this.gate, this.lobby, this.hud, this.center, this.results);
  }

  private lastProfile: CityProfile | null = null;

  /** A panel covers the controls (phones): the game should let go of the keys. */
  get covering(): boolean {
    return !this.gate.hidden || !this.lobby.hidden || !this.results.hidden;
  }

  update(frame: RaceUiFrame): void {
    const { state, profile } = frame;
    this.lastProfile = profile;
    const phase = state?.phase ?? RacePhase.Over;
    const inRace = state !== null && state.raceId !== 0 && phase !== RacePhase.Over;
    setFlag(this.root, 'race', inRace ? (phase === RacePhase.Gathering ? 'lobby' : 'race') : null);

    // The gate: in the city, stopped in front of it.
    if (!frame.atGate) this.gateDismissed = false;
    const gate = !inRace && frame.atGate && profile !== null && !this.gateDismissed;
    setHidden(this.gate, !gate);
    if (gate) {
      setText(
        this.gateNote,
        frame.carrying
          ? 'Сначала довезите заказ — с пассажиром на гонку нельзя'
          : `Побед: ${profile.raceWins} из ${profile.races}`
      );
      this.gateGo.disabled = frame.carrying;
    }

    setHidden(this.lobby, !(inRace && phase === RacePhase.Gathering));
    if (inRace && phase === RacePhase.Gathering) this.drawLobby(frame);

    const racing = inRace && (phase === RacePhase.Countdown || phase === RacePhase.Racing);
    setHidden(this.hud, !racing || !frame.self);
    if (racing && frame.self) this.drawHud(frame, frame.self);
    this.drawCenter(frame, racing);

    const finished = inRace && phase === RacePhase.Results && frame.results !== null;
    setHidden(this.results, !finished);
    if (finished && frame.results) this.drawResults(frame.results, frame.ownId, frame.phaseLeft);
  }

  private drawLobby(frame: RaceUiFrame): void {
    const state = frame.state!;
    const profile = frame.profile;
    setText(this.lobbyTitle, `Заезд №${state.raceId}`);
    setText(this.lobbyClock, `Старт через ${secondsLeft(frame.phaseLeft)} с`);
    setText(this.lobbyMoney, profile ? money(profile.money) : '');
    const players = state.entrants.filter(e => (e.flags & RacerFlag.Bot) === 0);
    const key = players.map(e => `${e.id}:${e.name}:${e.color}`).join('|');
    if (key !== this.entrantsShown) {
      this.entrantsShown = key;
      const items = players.map(entrant => {
        const item = el('li', entrant.id === frame.ownId ? 'own' : '');
        const swatch = el('i', 'swatch');
        swatch.style.background = css(carPaint(entrant.color, entrant.id));
        item.append(swatch, el('span', '', entrant.name || 'Водитель'));
        return item;
      });
      const bots = state.capacity - players.length;
      if (bots > 0) items.push(el('li', 'bots', `+ ботов: ${bots}`));
      this.entrants.replaceChildren(...items);
    }
    this.startNow.hidden = players.length !== 1;
    if (!profile) return;
    for (const offer of weaponOffers(profile)) {
      const row = this.shop[offer.id];
      setFlag(row.root, 'owned', offer.owned ? '' : null);
      setText(row.state, offer.owned ? 'Есть' : `Цена ${money(offer.price)}`);
      setText(row.ammo, offer.owned ? `На заезд: ${offer.forRace} / ${offer.max}` : '');
      row.buy.hidden = offer.owned;
      setText(row.buy.querySelector('span')!, `Купить · ${money(offer.price)}`);
      row.buy.disabled = profile.money < offer.price;
      row.pack.hidden = !offer.owned;
      setText(row.pack.querySelector('span')!, `+${offer.pack} · ${money(offer.packPrice)}`);
      row.pack.disabled = !offer.canStore || profile.money < offer.packPrice;
    }
    const armor = armorOffer(profile);
    setText(
      this.armorState,
      `Уровень ${armor.level} / ${armor.top}` + (armor.hp > 0 ? ` · +${armor.hp} к прочности` : '')
    );
    this.armorBuy.hidden = armor.nextPrice === null;
    if (armor.nextPrice !== null) {
      setText(this.armorBuy.querySelector('span')!, `+${armor.nextHp} · ${money(armor.nextPrice)}`);
      this.armorBuy.disabled = profile.money < armor.nextPrice;
    }
  }

  private drawHud(frame: RaceUiFrame, self: RaceSelf): void {
    const laps = frame.state?.laps ?? raceRules.laps;
    setText(this.lap, `${Math.max(1, Math.min(laps, self.lap))}/${laps}`);
    setText(this.place, `${self.place + 1}/${self.racers}`);
    const share = self.maxHp > 0 ? self.hp / self.maxHp : 0;
    fill(this.hp, litSegments(share, hpSegments));
    setFlag(this.hp, 'level', share < 0.3 ? 'bad' : share < 0.6 ? 'worn' : null);
    raceRules.weapons.forEach((weapon, i) => {
      const owned = (self.weapons & (1 << i)) !== 0;
      // The touch button of a weapon not bought is no use.
      const button = this.weaponButtons[i];
      if (button) setHidden(button, !owned);
      setHidden(this.ammo[i], !owned);
      setText(this.ammo[i], `${['Пулемёт', 'Ракеты', 'Мины'][i] ?? weapon.name} ${self.ammo[i]}`);
      setFlag(this.ammo[i], 'empty', owned && self.ammo[i] === 0 ? '' : null);
    });
    const nitro = self.nitro - frame.selfAge;
    const shield = self.shield - frame.selfAge;
    setText(
      this.boosts,
      [
        nitro > 0 ? `Нитро ${secondsLeft(nitro)}` : '',
        shield > 0 ? `Щит ${secondsLeft(shield)}` : '',
      ]
        .filter(Boolean)
        .join(' · ')
    );
    setText(this.kills, self.kills > 0 ? `Уничтожено: ${self.kills}` : '');
    const graceLeft = frame.state?.phase === RacePhase.Racing && frame.phaseLeft > 0;
    setText(
      this.clock,
      graceLeft
        ? `До конца ${countdown(frame.phaseLeft * 1000)}`
        : raceTime(self.raceSeconds + frame.selfAge)
    );
  }

  private drawCenter(frame: RaceUiFrame, racing: boolean): void {
    let text: string | null = null;
    let tone: string | null = null;
    if (racing) {
      const down = (frame.self?.down ?? 0) - frame.selfAge;
      if (frame.state?.phase === RacePhase.Countdown) {
        text = startLight(frame.phaseLeft, 0);
        tone = 'start';
      } else if (down > 0) {
        text = `Уничтожен · ${secondsLeft(down)}`;
        tone = 'bad';
      } else if (frame.finished) {
        text = 'Финиш!';
      } else {
        text = startLight(0, frame.sinceStart);
        tone = 'start';
      }
    }
    setHidden(this.center, text === null);
    if (text !== null) setText(this.center, text);
    setFlag(this.center, 'tone', tone);
  }

  private drawResults(results: RaceResult[], ownId: number, left: number): void {
    if (results !== this.resultsShown) {
      this.resultsShown = results;
      this.table.replaceChildren(
        ...results.map(result => {
          const item = el('li', result.id === ownId ? 'own' : '');
          const bot = (result.flags & RacerFlag.Bot) !== 0;
          item.append(
            el('span', 'race-place', `${result.place + 1}`),
            el('span', 'race-name', `${result.name || 'Водитель'}${bot ? ' · бот' : ''}`),
            el(
              'span',
              'race-result-time',
              result.finishSeconds >= 0 ? raceTime(result.finishSeconds) : 'не доехал'
            ),
            el('span', 'race-result-kills', result.kills > 0 ? `×${result.kills}` : '')
          );
          const prize = el('span', 'race-prize');
          if (result.prize > 0) setText(prize, `+${money(result.prize)}`);
          item.append(prize);
          return item;
        })
      );
    }
    const own = results.find(r => r.id === ownId);
    setText(
      this.resultsNote,
      own
        ? `${own.place + 1}-е место · приз ${money(own.prize)} · в город через ${secondsLeft(left)} с`
        : `В город через ${secondsLeft(left)} с`
    );
  }
}
