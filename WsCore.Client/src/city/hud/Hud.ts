import { CargoKind, CityAction, type CityNotice, type CityProfile } from '../net/Wire';
import { arrowDirections, arrowRows, type RingArrow } from './Arrow';
import { drawPixels } from './CityArt';
import { fill, litSegments, segments, setFlag, setHidden, setText } from './Dom';
import { credit, money, orderClock, streakBonus, countdown } from './Format';
import { GaragePanel } from './GaragePanel';
import { evacuationPrice } from './GarageRules';
import { noticeIcon, toastFor, type NoticeContext } from './Notices';
import { passenger } from './Streets';
import { Toasts } from './Toasts';

export interface HudActions {
  /** Sends a garage / order action to the server. */
  act(action: CityAction, arg: number): void;
  /** Gives the keyboard back to the game after a click on a button. */
  focusGame(): void;
}

export interface HudFrame {
  now: number;
  /** The server's clock (the profile's times are in it). */
  serverNow: number;
  /** The own car is in the city (false: connecting, or a spectator). */
  driving: boolean;
  /** Whole percent. */
  damage: number;
  /** The car stands on the garage pad. */
  atGarage: boolean;
}

/** The arrow's colours: green to the own destination, amber to a free order. */
const arrowPalettes = {
  own: { f: '#7dff8a', s: '#3fbf5a', o: '#120c08' },
  order: { f: '#ffd45a', s: '#d6912a', o: '#120c08' },
};

/** How far from the arrow its distance label sits, towards the car, in HUD units. */
const labelOffset = 34;

/** Segments in the order's time bar. */
const orderSegments = 16;

/** Where the order's destination is, in words (the page names the streets). */
export type PlaceName = (x: number, z: number) => string;

/**
 * Everything drawn over the game as DOM: the order panel (money, the passenger, where to,
 * the clock), the gauges (speed, the map, damage), the arrow to the target, messages and the
 * garage. Panels let clicks through; only buttons take them.
 */
export class Hud {
  private readonly moneyOut = document.querySelector<HTMLElement>('#money')!;
  private readonly order = document.querySelector<HTMLElement>('#order')!;
  private readonly orderIcon = document.querySelector<HTMLElement>('#order-icon')!;
  private readonly orderTitle = document.querySelector<HTMLElement>('#order-title')!;
  private readonly trip = document.querySelector<HTMLElement>('#order-trip')!;
  private readonly face = document.querySelector<HTMLElement>('#order-face')!;
  private readonly whoLabel = document.querySelector<HTMLElement>('#order-who-label')!;
  private readonly who = document.querySelector<HTMLElement>('#order-who')!;
  private readonly where = document.querySelector<HTMLElement>('#order-where')!;
  private readonly clockLabel = document.querySelector<HTMLElement>('#order-clock-label')!;
  private readonly clockOut = document.querySelector<HTMLElement>('#order-time')!;
  private readonly note = document.querySelector<HTMLElement>('#order-note')!;
  private readonly stats = document.querySelector<HTMLElement>('#order-stats')!;
  private readonly bar = document.querySelector<HTMLElement>('#order-bar')!;
  private readonly barSegments = segments(this.bar, orderSegments);
  private readonly actions = document.querySelector<HTMLElement>('#order-actions')!;
  private readonly damage = document.querySelector<HTMLElement>('#damage')!;
  private readonly damageBar = segments(this.damage.querySelector<HTMLElement>('.bar')!, 10);
  private readonly damageOut = this.damage.querySelector<HTMLElement>('output')!;
  private readonly arrow = document.querySelector<HTMLElement>('#arrow')!;
  private readonly arrowPicture = this.arrow.querySelector<HTMLCanvasElement>('canvas')!;
  /** What the arrow's picture shows now: its direction and colour. */
  private arrowDrawn = '';
  private readonly arrowText = this.arrow.querySelector<HTMLElement>('span')!;
  private readonly wrecked = document.querySelector<HTMLElement>('#wrecked')!;
  private readonly evacuatePrice = document.querySelector<HTMLElement>('#evacuate output')!;
  private shownEvacuation = -1;
  private readonly toasts = new Toasts(document.querySelector<HTMLElement>('#toasts')!);
  private readonly garage: GaragePanel;
  private profile: CityProfile | null = null;
  /** The garage was closed by hand: stays closed until the car leaves the pad or moves. */
  private dismissed = false;
  private shownDamage = -1;
  private shownOrder = -1;

  constructor(
    private readonly root: HTMLElement,
    hudActions: HudActions,
    private readonly placeName: PlaceName
  ) {
    document.querySelector('#evacuate')!.addEventListener('click', () => {
      hudActions.act(CityAction.Evacuate, 0);
      hudActions.focusGame();
    });
    document.querySelector('#order-cancel')!.addEventListener('click', () => {
      hudActions.act(CityAction.CancelOrder, 0);
      hudActions.focusGame();
    });

    const garage = document.querySelector<HTMLElement>('#garage')!;
    // A click anywhere on the panel would take the keyboard from the game: give it back.
    garage.addEventListener('click', () => hudActions.focusGame());
    this.garage = new GaragePanel(
      garage,
      (action, arg) => {
        hudActions.act(action, arg);
        hudActions.focusGame();
      },
      () => {
        this.dismissed = true;
        this.showGarage(false);
        hudActions.focusGame();
      }
    );
  }

  /** The garage covers the screen on phones: the game should let go of the keys. */
  get garageOpen(): boolean {
    return this.garage.isOpen;
  }

  setProfile(profile: CityProfile | null): void {
    this.profile = profile;
  }

  notice(notice: CityNotice, context?: NoticeContext): void {
    const toast = toastFor(notice, context);
    if (toast) this.toasts.show(toast, noticeIcon(notice.kind));
  }

  private showGarage(open: boolean): void {
    if (open === this.garage.isOpen) return;
    this.garage.setOpen(open);
    setFlag(this.root, 'garage', open ? '' : null);
  }

  /**
   * @param target where the arrow is and how far the target is, or null for no arrow
   */
  setArrow(target: (RingArrow & { distance: number; own: boolean }) | null): void {
    const show = target !== null && !target.inside;
    setHidden(this.arrow, !show);
    if (!show || !target) return;
    this.arrow.style.transform = `translate(${Math.round(target.x)}px, ${Math.round(target.y)}px)`;
    const direction = Math.round(target.angle / ((Math.PI * 2) / arrowDirections));
    const drawn = `${direction}:${target.own}`;
    if (drawn !== this.arrowDrawn) {
      this.arrowDrawn = drawn;
      const palette = target.own ? arrowPalettes.own : arrowPalettes.order;
      drawPixels(this.arrowPicture, arrowRows(target.angle), palette);
    }
    // The label sits on the ring's inner side, towards the car: never on the arrow's tip.
    this.arrowText.style.setProperty('--lx', (-Math.cos(target.angle) * labelOffset).toFixed(1));
    this.arrowText.style.setProperty('--ly', (-Math.sin(target.angle) * labelOffset).toFixed(1));
    setText(this.arrowText, `${Math.round(target.distance)} м`);
    setFlag(this.arrow, 'own', target.own ? '' : null);
  }

  update(frame: HudFrame): void {
    const profile = this.profile;
    const { driving } = frame;
    this.toasts.update(frame.now);
    setText(this.moneyOut, profile ? money(profile.money) : `—\u00a0${credit}`);

    // Damage.
    setHidden(this.damage, !driving);
    if (driving && frame.damage !== this.shownDamage) {
      this.shownDamage = frame.damage;
      fill(this.damageBar, litSegments(frame.damage / 100, 10));
      setText(this.damageOut, `${frame.damage}\u00a0%`);
      setFlag(
        this.damage,
        'level',
        frame.damage >= 70 ? 'bad' : frame.damage >= 35 ? 'worn' : null
      );
    }
    const garage = driving && profile !== null && frame.atGarage;
    const wrecked = driving && frame.damage >= 100 && !garage;
    setHidden(this.wrecked, !wrecked);
    // The tow's price follows the wallet: a tenth of it, at most 150, free when empty.
    const price = wrecked && profile ? evacuationPrice(profile.money) : -1;
    if (price >= 0 && price !== this.shownEvacuation) {
      this.shownEvacuation = price;
      setText(this.evacuatePrice, price > 0 ? money(price) : 'бесплатно');
    }

    // The order.
    this.drawOrder(driving ? profile : null, frame.serverNow);

    // The garage opens by itself when the car stops on the pad.
    if (!garage) this.dismissed = false;
    this.showGarage(garage && !this.dismissed);
    if (this.garage.isOpen && profile) this.garage.render(profile);
  }

  private drawOrder(profile: CityProfile | null, serverNow: number): void {
    const carrying = profile !== null && profile.orderId !== 0;
    setFlag(this.order, 'state', carrying ? 'carrying' : profile ? 'free' : null);
    setHidden(this.trip, !carrying);
    setHidden(this.bar, !carrying);
    setHidden(this.actions, !carrying);
    if (!profile) {
      setFlag(this.orderIcon, 'icon', 'taxi');
      setText(this.orderTitle, 'Такси');
      setText(this.note, '');
      setText(this.stats, '');
      return;
    }
    const streak = profile.streak > 0 ? profile.streak : 0;
    const bonus = streakBonus(streak);
    if (!carrying) {
      setFlag(this.orderIcon, 'icon', 'taxi');
      const wait = profile.cooldownUntilMs - serverNow;
      setText(this.orderTitle, wait > 0 ? `Новый заказ через ${countdown(wait)}` : 'Свободен');
      setText(this.note, wait > 0 ? '' : 'Остановитесь у метки заказа — пассажир или посылка');
      setText(this.stats, streak > 0 ? `Серия: ${streak} | Бонус: +${bonus}\u00a0%` : '');
      return;
    }
    const parcel = profile.orderKind === CargoKind.Parcel;
    if (profile.orderId !== this.shownOrder) {
      this.shownOrder = profile.orderId;
      const rider = passenger(profile.orderId);
      setFlag(this.orderIcon, 'icon', parcel ? 'parcel' : 'passenger');
      setText(this.orderTitle, parcel ? 'Доставка' : 'Поездка');
      setText(this.whoLabel, parcel ? 'Груз:' : 'Пассажир:');
      setText(this.who, parcel ? 'посылка' : rider.name);
      setFlag(this.face, 'portrait', parcel ? null : String(rider.portrait));
      setFlag(this.face, 'icon', parcel ? 'parcel' : null);
      setText(this.where, this.placeName(profile.orderX, profile.orderZ));
    }
    const clock = orderClock(serverNow, profile.orderTipMs, profile.orderDeadlineMs);
    setFlag(this.order, 'clock', clock.phase);
    fill(this.barSegments, litSegments(clock.left, orderSegments));
    setText(
      this.clockLabel,
      clock.phase === 'tip' ? 'Чаевые:' : clock.phase === 'late' ? 'Опоздание' : 'Время:'
    );
    setText(this.clockOut, clock.phase === 'late' ? '−50 %' : clock.text);
    setText(
      this.note,
      `Оплата ${money(profile.orderReward)}${clock.phase === 'tip' ? ' + чаевые' : ''}`
    );
    setText(
      this.stats,
      [`Качество: ${profile.quality}\u00a0%`, `Серия: ${streak}`, `Бонус: +${bonus}\u00a0%`].join(
        ' | '
      )
    );
  }
}
