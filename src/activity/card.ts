/** How a card looks. The stylesheet swaps the drawn frame for larger letters where a card is small. */
import { cardFaction, cardText } from "../engine/abilities";
import type { CardDef } from "../engine/types";
import { button, el } from "./dom";
import type { CardView } from "./types";

/** Ids of the cards that have artwork; filled in by the build (scripts/activity-assets.ts). */
declare const __ART__: string[];
const ART = new Set(__ART__);
const GEN = "/activity/gen";

/** Small whole numbers that are always the same for a card, for its stand-in artwork. */
function traits(id: string): (n: number) => number {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return (n) => {
    h = Math.imul(h ^ (h >>> 13), 1540483477) >>> 0;
    return h % n;
  };
}

let eyes = 0;

/** Cards without artwork get an eye of their own. Only numbers go into the markup. */
function eye(id: string): SVGElement {
  const t = traits(id);
  const hue = t(360);
  const second = (hue + 25 + t(60)) % 360;
  const lid = 17 + t(12);
  const pupil = [
    `<ellipse cx="50" cy="60" rx="2.6" ry="13"/>`,
    `<circle cx="50" cy="60" r="6.5"/>`,
    `<path d="M50 48 53.5 60 50 72 46.5 60Z"/>`,
    `<rect x="38" y="57.5" width="24" height="5" rx="2.5"/>`,
  ][t(4)];
  const rays = 8 + t(9);
  const spokes = Array.from({ length: rays }, (_, i) => {
    const a = (i / rays) * Math.PI * 2;
    const at = (r: number) => `${50 + Math.cos(a) * r} ${60 + Math.sin(a) * r}`;
    return `M${at(8)}L${at(14)}`;
  }).join("");
  const lashes = Array.from({ length: 3 + t(4) }, (_, i) => i)
    .map((i) => {
      const r = 34 + i * 7;
      return `<circle cx="50" cy="60" r="${r}" fill="none" stroke="hsl(${second} 50% 60% / ${0.16 - i * 0.022})" stroke-width=".7" stroke-dasharray="${2 + t(14)} ${2 + t(7)}"/>`;
    })
    .join("");
  // Of its own: a gradient shared with an eye that is hidden would not be drawn.
  const key = eyes++;
  const holder = document.createElement("template");
  holder.innerHTML = `<svg class="art" viewBox="0 0 100 140" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <radialGradient id="b-${key}" cx=".5" cy=".43" r=".8"><stop offset="0" stop-color="hsl(${hue} 45% 24%)"/><stop offset=".55" stop-color="hsl(${second} 45% 11%)"/><stop offset="1" stop-color="#07060a"/></radialGradient>
      <radialGradient id="i-${key}"><stop offset="0" stop-color="hsl(${second} 90% 78%)"/><stop offset=".6" stop-color="hsl(${hue} 75% 50%)"/><stop offset="1" stop-color="hsl(${hue} 80% 18%)"/></radialGradient>
    </defs>
    <rect width="100" height="140" fill="url(#b-${key})"/>${lashes}
    <path d="M14 60Q50 ${60 - lid * 1.7} 86 60Q50 ${60 + lid * 1.7} 14 60Z" fill="#0b0910" stroke="hsl(${second} 45% 62%)" stroke-width="1.6"/>
    <circle cx="50" cy="60" r="15.5" fill="url(#i-${key})"/>
    <path d="${spokes}" stroke="hsl(${second} 90% 82% / .55)" stroke-width="1"/>
    <g fill="#050407">${pupil}</g><circle cx="45" cy="54" r="2.2" fill="#fff" opacity=".8"/>
  </svg>`;
  return holder.content.firstElementChild as SVGElement;
}

export function art(def: CardDef): Element {
  if (!ART.has(def.id)) return eye(def.id);
  const image = document.createElement("img");
  image.className = "art";
  image.alt = "";
  image.draggable = false;
  image.decoding = "async";
  image.onerror = () => image.replaceWith(eye(def.id));
  image.src = `${GEN}/cards/${def.id}.webp`;
  return image;
}

/** The rules text, with its "Active:" or "Passive:" in bold. Longer rules are set smaller, to stay in their panel. */
function rules(def: CardDef): HTMLElement {
  const text = cardText(def);
  const [, label, rest] = /^(\w[\w ]*:)?\s*([\s\S]*)$/.exec(text) ?? [];
  const size = text.length > 105 ? " longest" : text.length > 80 ? " long" : "";
  return el("p", `text${size}`, ...(label ? [el("strong", "", label), " "] : []), rest ?? "");
}

/** The front of a card, laid out as in the chat. Rebuilt only when the card becomes another one. */
export function face(card: CardView): HTMLElement {
  const faction = cardFaction(card.def);
  const frame = document.createElement("img");
  frame.className = "frame";
  frame.alt = "";
  frame.draggable = false;
  frame.src = `${GEN}/frames/${faction === "botuoi" ? "botuoi" : card.variant}.webp`;
  return el(
    "div",
    `front variant-${card.variant} ${faction}`,
    art(card.def),
    frame,
    el("span", "name", card.def.name),
    rules(card.def),
    el("span", "cost", String(card.cost)),
    el("span", "power", String(card.power)),
  );
}

export const describe = (card: CardView): string =>
  [`${card.def.name}, cost ${card.cost}, power ${card.power}.`, cardText(card.def)].join(" ").trim();

/** A card that is not in a battle. */
export const cardView = (def: CardDef, variant: string): CardView => ({
  uid: 0, owner: "bottom", def, variant, cost: def.cost, power: def.power, lanes: [],
});

/** A card to press, for lists of cards. */
export function cardButton(def: CardDef, variant: string, onClick: () => void): HTMLButtonElement {
  const card = cardView(def, variant);
  const node = button("", "piece card-button", onClick);
  node.append(el("div", "body", face(card)));
  node.setAttribute("aria-label", describe(card));
  node.dataset.key = `card-${def.id}`;
  return node;
}

/** Narrower than this, in pixels, a drawn card's rules cannot be read, so it takes the simpler face with larger letters. */
export const READABLE = 150;
/** Below this width the rules would hide the art and still be too small to read. */
export const TINY = 76;

/** Keeps the cards of a list on the face that suits their size. */
export function fitCards(list: HTMLElement): void {
  new ResizeObserver(() => {
    const width = list.querySelector<HTMLElement>(".piece")?.offsetWidth;
    if (!width) return;
    list.classList.toggle("compact", width < READABLE);
    list.classList.toggle("tiny", width < TINY);
  }).observe(list);
}

export const portrait = (key: string) => `${GEN}/portraits/${key}.webp`;
