import { CargoKind, CityNoticeKind, cityTipFlag, type CityNotice } from '../net/Wire';
import { carSpec } from '../Driving';
import { money } from './Format';

export type ToastTone = 'good' | 'bad' | 'plain';

export interface Toast {
  text: string;
  tone: ToastTone;
}

export interface NoticeContext {
  /** The delivery beat the tip window (also told by `cityTipFlag` in the notice). */
  tipped?: boolean;
}

/** The HUD icon (hud/sprites/icons.png) a notice is shown with. */
export function noticeIcon(kind: CityNoticeKind): string {
  switch (kind) {
    case CityNoticeKind.Delivered:
    case CityNoticeKind.DeliveredLate:
    case CityNoticeKind.Bought:
    case CityNoticeKind.NotEnoughMoney:
      return 'coins';
    case CityNoticeKind.Crash:
    case CityNoticeKind.PedestrianFine:
      return 'crash';
    case CityNoticeKind.Wrecked:
    case CityNoticeKind.NotInGarage:
      return 'garage';
    case CityNoticeKind.Repaired:
    case CityNoticeKind.FreeRepair:
      return 'wrench';
    case CityNoticeKind.OrderTaken:
      return 'flag';
    default:
      return 'taxi';
  }
}

/** The words for one of the server's notices; null for a kind this page does not know. */
export function toastFor(notice: CityNotice, context: NoticeContext = {}): Toast | null {
  const { kind, amount, arg } = notice;
  const car = () => carSpec(arg).name;
  switch (kind) {
    case CityNoticeKind.OrderTaken:
      return {
        text:
          arg === CargoKind.Parcel
            ? 'Посылка в машине — везите к метке'
            : 'Пассажир в машине — везите к метке',
        tone: 'plain',
      };
    case CityNoticeKind.Delivered:
      return {
        text: `+${money(amount)} · ${(arg & cityTipFlag) !== 0 || context.tipped ? 'чаевые' : 'доставлено'}`,
        tone: 'good',
      };
    case CityNoticeKind.DeliveredLate:
      return { text: `+${money(amount)} · опоздание, −50 %`, tone: 'plain' };
    case CityNoticeKind.Crash:
      return { text: `Удар! Урон +${amount} %`, tone: 'bad' };
    case CityNoticeKind.PedestrianFine:
      // With an empty wallet there is nothing to take: the fine can be 0.
      return {
        text:
          amount > 0
            ? `Штраф ${money(amount)} — осторожнее с пешеходами`
            : 'Сбит пешеход — осторожнее!',
        tone: 'bad',
      };
    case CityNoticeKind.Bought:
      return { text: `Куплена: ${car()} · −${money(amount)}`, tone: 'good' };
    case CityNoticeKind.Selected:
      return { text: `Выбрана: ${car()}`, tone: 'plain' };
    case CityNoticeKind.Repaired:
      // Nothing paid: a free repair, which FreeRepair tells of right after.
      return amount > 0 ? { text: `Отремонтировано · −${money(amount)}`, tone: 'good' } : null;
    case CityNoticeKind.NotEnoughMoney:
      return {
        text: amount > 0 ? `Не хватает денег — нужно ${money(amount)}` : 'Не хватает денег',
        tone: 'bad',
      };
    case CityNoticeKind.OrderCancelled:
      return { text: 'Заказ отменён · новый можно взять через 10 с', tone: 'plain' };
    case CityNoticeKind.Wrecked:
      return { text: 'Машина разбита — в гараж', tone: 'bad' };
    case CityNoticeKind.NotInGarage:
      return { text: 'Остановитесь на площадке гаража', tone: 'plain' };
    case CityNoticeKind.FreeRepair:
      // The amount is the percent of damage the insurance took off for free.
      return {
        text:
          amount > 0
            ? `Страховка: −${amount} % урона бесплатно`
            : 'Страховка: такси починено бесплатно',
        tone: 'good',
      };
    default:
      return null;
  }
}
