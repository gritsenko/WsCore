import { CargoKind, CityAction, type CityNotice, type CityProfile } from '../CityBridge';
import type { EdgeArrow, Rect } from './Arrow';
import { el, setFlag, setHidden, setText } from './Dom';
import { money, orderClock, streakBonus, countdown } from './Format';
import { GaragePanel } from './GaragePanel';
import { toastFor, type NoticeContext } from './Notices';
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
  /** The own car's colour. */
  paint: number;
  /** The car stands on the garage pad. */
  atGarage: boolean;
}

const cargoName = (kind: CargoKind) => (kind === CargoKind.Parcel ? 'Посылка' : 'Пассажир');

/**
 * Everything drawn over the game as DOM: money, the order, damage, the arrow to the target,
 * messages and the garage. Panels let clicks through; only buttons take them.
 */
export class Hud {
  private readonly columns = [...document.querySelectorAll<HTMLElement>('.column, .gauges')];
  private readonly moneyOut = document.querySelector<HTMLElement>('#money')!;
  private readonly saveHint = document.querySelector<HTMLElement>('#save-hint')!;
  private readonly order = document.querySelector<HTMLElement>('#order')!;
  private readonly damage = document.querySelector<HTMLElement>('#damage')!;
  private readonly damageFill = this.damage.querySelector<HTMLElement>('i > b')!;
  private readonly damageOut = this.damage.querySelector<HTMLElement>('output')!;
  private readonly arrow = document.querySelector<HTMLElement>('#arrow')!;
  private readonly arrowTip = this.arrow.querySelector<HTMLElement>('i')!;
  private readonly arrowText = this.arrow.querySelector<HTMLElement>('span')!;
  private readonly wrecked = document.querySelector<HTMLElement>('#wrecked')!;
  private readonly toasts = new Toasts(document.querySelector<HTMLElement>('#toasts')!);
  private readonly garage: GaragePanel;
  private readonly orderIcon = el('i', 'order-icon');
  private readonly orderTitle = el('strong');
  private readonly orderPay = el('output', 'order-pay');
  private readonly orderBar = el('div', 'order-bar');
  private readonly orderBarFill = el('b');
  private readonly orderBarTip = el('u');
  private readonly orderTime = el('span', 'order-time');
  private readonly orderNote = el('p', 'order-note');
  private readonly orderCancel = el('button', 'order-cancel', 'Отменить заказ');
  private profile: CityProfile | null = null;
  /** The garage was closed by hand: stays closed until the car leaves the pad or moves. */
  private dismissed = false;
  private shownDamage = -1;

  constructor(
    private readonly root: HTMLElement,
    private readonly actions: HudActions
  ) {
    const head = el('div', 'order-head');
    head.append(this.orderIcon, this.orderTitle, this.orderPay);
    const timer = el('div', 'order-timer');
    this.orderBar.append(this.orderBarTip, this.orderBarFill);
    timer.append(this.orderBar, this.orderTime);
    this.orderCancel.type = 'button';
    this.orderCancel.addEventListener('click', () => {
      actions.act(CityAction.CancelOrder, 0);
      actions.focusGame();
    });
    this.order.append(head, timer, this.orderNote, this.orderCancel);

    const garage = document.querySelector<HTMLElement>('#garage')!;
    // A click anywhere on the panel would take the keyboard from the game: give it back.
    garage.addEventListener('click', () => actions.focusGame());
    this.garage = new GaragePanel(
      garage,
      (action, arg) => {
        actions.act(action, arg);
        actions.focusGame();
      },
      () => {
        this.dismissed = true;
        this.showGarage(false);
        actions.focusGame();
      }
    );
  }

  /** The garage covers the screen on phones: the game should let go of the keys. */
  get garageOpen(): boolean {
    return this.garage.isOpen;
  }

  /** Where the corner panels are (a little padded): the arrow keeps off them. */
  panels(): Rect[] {
    const pad = 18;
    return this.columns.map(column => {
      const box = column.getBoundingClientRect();
      return {
        left: box.left - pad,
        top: box.top - pad,
        right: box.right + pad,
        bottom: box.bottom + pad + 14, // the distance label hangs below the arrow
      };
    });
  }

  setProfile(profile: CityProfile | null): void {
    this.profile = profile;
  }

  notice(notice: CityNotice, context?: NoticeContext): void {
    const toast = toastFor(notice, context);
    if (toast) this.toasts.show(toast);
  }

  private showGarage(open: boolean): void {
    if (open === this.garage.isOpen) return;
    this.garage.setOpen(open);
    setFlag(this.root, 'garage', open ? '' : null);
  }

  /**
   * @param target where the arrow is and how far the target is, or null for no arrow
   */
  setArrow(target: (EdgeArrow & { distance: number; own: boolean }) | null): void {
    const show = target !== null && !target.inside;
    setHidden(this.arrow, !show);
    if (!show || !target) return;
    this.arrow.style.transform = `translate(${Math.round(target.x)}px, ${Math.round(target.y)}px)`;
    this.arrowTip.style.transform = `rotate(${target.angle.toFixed(3)}rad)`;
    setText(this.arrowText, `${Math.round(target.distance)} м`);
    setFlag(this.arrow, 'own', target.own ? '' : null);
  }

  update(frame: HudFrame): void {
    const profile = this.profile;
    const { driving } = frame;
    this.toasts.update(frame.now);
    setText(this.moneyOut, profile ? money(profile.money) : '— ₽');
    setHidden(this.saveHint, !profile || profile.saved);

    // Damage.
    setHidden(this.damage, !driving);
    if (driving && frame.damage !== this.shownDamage) {
      this.shownDamage = frame.damage;
      this.damageFill.style.width = `${frame.damage}%`;
      setText(this.damageOut, `${frame.damage}%`);
      setFlag(
        this.damage,
        'level',
        frame.damage >= 70 ? 'bad' : frame.damage >= 35 ? 'worn' : null
      );
    }
    const garage = driving && profile !== null && frame.atGarage;
    setHidden(this.wrecked, !(driving && frame.damage >= 100) || garage);

    // The order.
    setHidden(this.order, !driving || !profile);
    if (driving && profile) this.drawOrder(profile, frame.serverNow);

    // The garage opens by itself when the car stops on the pad.
    if (!garage) this.dismissed = false;
    this.showGarage(garage && !this.dismissed);
    if (this.garage.isOpen && profile) this.garage.render(profile, frame.paint);
  }

  private drawOrder(profile: CityProfile, serverNow: number): void {
    const carrying = profile.orderId !== 0;
    setFlag(this.order, 'state', carrying ? 'carrying' : 'free');
    setHidden(this.orderBar.parentElement!, !carrying);
    setHidden(this.orderCancel, !carrying);
    setHidden(this.orderPay, !carrying);
    const streak =
      profile.streak > 0 ? `Серия ${profile.streak} · +${streakBonus(profile.streak)} %` : '';
    if (!carrying) {
      setFlag(this.orderIcon, 'kind', null);
      const wait = profile.cooldownUntilMs - serverNow;
      setText(this.orderTitle, wait > 0 ? `Новый заказ через ${countdown(wait)}` : 'Свободен');
      setText(
        this.orderNote,
        [wait > 0 ? '' : 'Остановитесь у метки заказа', streak].filter(Boolean).join(' · ')
      );
      return;
    }
    setFlag(this.orderIcon, 'kind', profile.orderKind === CargoKind.Parcel ? 'parcel' : 'person');
    setText(this.orderTitle, cargoName(profile.orderKind));
    setText(this.orderPay, money(profile.orderReward));
    const clock = orderClock(serverNow, profile.orderTipMs, profile.orderDeadlineMs);
    setFlag(this.order, 'clock', clock.phase);
    this.orderBarFill.style.width = `${(clock.left * 100).toFixed(1)}%`;
    this.orderBarTip.style.width = `${(clock.tipEdge * 100).toFixed(1)}%`;
    setText(
      this.orderTime,
      clock.phase === 'tip'
        ? `чаевые ${clock.text}`
        : clock.phase === 'late'
          ? 'опоздание'
          : clock.text
    );
    setText(this.orderNote, [`Качество ${profile.quality} %`, streak].filter(Boolean).join(' · '));
  }
}
