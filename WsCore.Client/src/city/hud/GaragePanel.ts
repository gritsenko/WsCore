import { CityAction, type CityProfile } from '../net/Wire';
import { carSpecs } from '../Driving';
import { el, fill, litSegments, segments, setFlag, setHidden, setText } from './Dom';
import { money } from './Format';
import { carOffer, carPerk, carStats, repairOffer } from './GarageRules';

/** Segments in a stat bar. */
const statSegments = 10;

interface Card {
  root: HTMLElement;
  damage: HTMLElement;
  action: HTMLButtonElement;
  actionIcon: HTMLElement;
  actionText: HTMLElement;
}

/** A button with a pixel icon (hud/sprites/buttons.png) and its words. */
function iconButton(
  className: string,
  icon: string,
  text = ''
): { button: HTMLButtonElement; icon: HTMLElement; text: HTMLElement } {
  const button = el('button', className);
  button.type = 'button';
  const picture = el('i', 'bicon');
  picture.dataset.bicon = icon;
  const words = el('span', '', text);
  button.append(picture, words);
  return { button, icon: picture, text: words };
}

/** The button icon for what a car's card offers. */
const offerIcon = { selected: 'check', select: 'go', buy: 'credit' } as const;

/**
 * The garage: a card per car (its picture, four bars of segments — green where it is the
 * best of the cars, red where the worst — what it earns more on; buy / select) and the
 * repair of the car driven. It only asks — the server decides and answers with a new
 * profile and a notice.
 */
export class GaragePanel {
  private readonly money: HTMLElement;
  private readonly repair: HTMLButtonElement;
  private readonly repairText: HTMLElement;
  private readonly cards: Card[] = [];
  private open = false;

  constructor(
    private readonly root: HTMLElement,
    act: (action: CityAction, arg: number) => void,
    onClose: () => void
  ) {
    const tab = el('div', 'tab');
    tab.append(el('span', '', 'Гараж'));
    const header = el('header', 'garage-head');
    const icon = el('i', 'icon');
    icon.dataset.icon = 'garage';
    header.append(icon, el('h2', '', 'Гараж и ремонт'));
    this.money = el('output', 'garage-money well');
    const { button: close } = iconButton('garage-close button good', 'go', 'Поехали');
    close.addEventListener('click', onClose);
    header.append(this.money, close);

    const list = el('div', 'garage-cars');
    for (const spec of carSpecs) {
      const card = el('article', 'car-card well');
      const picture = el('i', 'car-pic');
      picture.dataset.car = String(spec.id);
      picture.setAttribute('aria-hidden', 'true');
      const stats = el('dl', 'car-stats');
      for (const stat of carStats(spec)) {
        const row = el('div');
        const bar = segments(el('dd'), statSegments);
        bar.dataset.tone = stat.tone;
        fill(bar, litSegments(stat.value, statSegments));
        bar.setAttribute('aria-label', `${Math.round(stat.value * 100)} %`);
        row.append(el('dt', '', stat.label), bar);
        stats.append(row);
      }
      const damage = el('p', 'car-damage');
      const made = iconButton('car-action button', 'go');
      const action = made.button;
      action.addEventListener('click', () => {
        const kind = action.dataset.kind;
        if (kind === 'buy') act(CityAction.Buy, spec.id);
        else if (kind === 'select') act(CityAction.Select, spec.id);
      });
      card.append(
        picture,
        el('h3', '', spec.name),
        el('p', 'car-perk', carPerk(spec)),
        stats,
        damage,
        action
      );
      list.append(card);
      this.cards.push({
        root: card,
        damage,
        action,
        actionIcon: made.icon,
        actionText: made.text,
      });
    }

    const repair = iconButton('garage-repair button good', 'wrench');
    this.repair = repair.button;
    this.repairText = repair.text;
    this.repair.addEventListener('click', () => act(CityAction.Repair, 0));
    const footer = el('footer', 'garage-foot');
    footer.append(this.repair);
    root.append(tab, header, list, footer);
  }

  get isOpen(): boolean {
    return this.open;
  }

  setOpen(open: boolean): void {
    this.open = open;
    setHidden(this.root, !open);
  }

  render(profile: CityProfile): void {
    setText(this.money, money(profile.money));
    for (const [index, card] of this.cards.entries()) {
      const spec = carSpecs[index];
      const offer = carOffer(profile, spec);
      setFlag(card.root, 'state', offer.kind);
      setText(card.actionText, offer.label);
      setFlag(card.actionIcon, 'bicon', offerIcon[offer.kind]);
      setFlag(card.action, 'kind', offer.kind);
      card.action.disabled =
        offer.kind === 'selected' || (offer.kind === 'buy' && !offer.affordable);
      const damage = profile.damage[spec.id] ?? 0;
      setText(card.damage, offer.kind === 'buy' ? '' : damage > 0 ? `Урон ${damage} %` : 'Цела');
      setFlag(card.damage, 'level', damage >= 70 ? 'bad' : damage >= 35 ? 'worn' : null);
    }
    const offer = repairOffer(profile);
    setText(this.repairText, offer.label);
    this.repair.disabled = !offer.enabled;
  }
}
