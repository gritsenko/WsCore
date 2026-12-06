import { CityAction, type CityProfile } from '../CityBridge';
import { carSpecs } from '../Driving';
import { carModel, playerLook } from '../world/CarModel';
import { cityPalette } from '../world/Materials';
import { drawSideView } from './CarSprite';
import { el, setFlag, setHidden, setText } from './Dom';
import { money } from './Format';
import { carOffer, carPerk, carStats, repairOffer } from './GarageRules';

interface Card {
  root: HTMLElement;
  sprite: HTMLCanvasElement;
  damage: HTMLElement;
  action: HTMLButtonElement;
}

/**
 * The garage: a card per car (its look in the driver's paint, four bars, what it earns more
 * on; buy / select) and the repair of the car driven. It only asks — the server decides and
 * answers with a new profile and a notice.
 */
export class GaragePanel {
  private readonly money: HTMLElement;
  private readonly repair: HTMLButtonElement;
  private readonly cards: Card[] = [];
  private paint = -1;
  private open = false;

  constructor(
    private readonly root: HTMLElement,
    act: (action: CityAction, arg: number) => void,
    onClose: () => void
  ) {
    const header = el('header', 'garage-head');
    header.append(el('h2', '', 'Гараж'));
    this.money = el('output', 'garage-money');
    const close = el('button', 'garage-close', 'Поехали');
    close.type = 'button';
    close.addEventListener('click', onClose);
    header.append(this.money, close);

    const list = el('div', 'garage-cars');
    for (const spec of carSpecs) {
      const card = el('article', 'car-card');
      const sprite = el('canvas', 'car-sprite');
      sprite.setAttribute('aria-hidden', 'true');
      const stats = el('dl', 'car-stats');
      for (const stat of carStats(spec)) {
        const row = el('div');
        const bar = el('dd');
        const fill = el('i');
        fill.style.width = `${Math.round(stat.value * 100)}%`;
        bar.append(fill);
        row.append(el('dt', '', stat.label), bar);
        stats.append(row);
      }
      const damage = el('p', 'car-damage');
      const action = el('button', 'car-action');
      action.type = 'button';
      action.addEventListener('click', () => {
        const kind = action.dataset.kind;
        if (kind === 'buy') act(CityAction.Buy, spec.id);
        else if (kind === 'select') act(CityAction.Select, spec.id);
      });
      card.append(
        sprite,
        el('h3', '', spec.name),
        el('p', 'car-perk', carPerk(spec)),
        stats,
        damage,
        action
      );
      list.append(card);
      this.cards.push({ root: card, sprite, damage, action });
    }

    this.repair = el('button', 'garage-repair');
    this.repair.type = 'button';
    this.repair.addEventListener('click', () => act(CityAction.Repair, 0));
    const footer = el('footer', 'garage-foot');
    footer.append(this.repair);
    root.append(header, list, footer);
  }

  get isOpen(): boolean {
    return this.open;
  }

  setOpen(open: boolean): void {
    this.open = open;
    setHidden(this.root, !open);
  }

  /** @param paint the driver's colour: every car in the garage is shown in it. */
  render(profile: CityProfile, paint: number): void {
    setText(this.money, money(profile.money));
    if (paint !== this.paint) {
      this.paint = paint;
      const palette = cityPalette(paint);
      for (const [index, card] of this.cards.entries())
        drawSideView(card.sprite, carModel(playerLook(carSpecs[index].id)), palette);
    }
    for (const [index, card] of this.cards.entries()) {
      const spec = carSpecs[index];
      const offer = carOffer(profile, spec);
      setFlag(card.root, 'state', offer.kind);
      setText(card.action, offer.label);
      setFlag(card.action, 'kind', offer.kind);
      card.action.disabled =
        offer.kind === 'selected' || (offer.kind === 'buy' && !offer.affordable);
      const damage = profile.damage[spec.id] ?? 0;
      setText(card.damage, offer.kind === 'buy' ? '' : damage > 0 ? `Урон ${damage} %` : 'Цела');
      setFlag(card.damage, 'level', damage >= 70 ? 'bad' : damage >= 35 ? 'worn' : null);
    }
    const offer = repairOffer(profile);
    setText(this.repair, offer.label);
    this.repair.disabled = !offer.enabled;
  }
}
