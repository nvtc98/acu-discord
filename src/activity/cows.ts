/** The voices of the Bò Tuôi, the enemy's herd: every one of its cards moos, each at its own size. */
import { cardFaction } from "../engine/abilities";
import type { CowSound } from "./score";
import { sound } from "./sound";
import type { CardView } from "./types";

/** From 0, a calf, to 3, the largest of the herd. */
const SIZES: Record<string, number> = { "bo-sieu-phan-ong-cap-1": 0, "bo-sieu-phan-ong-cap-2": 1, "bo-tuoi": 2, "bo-sieu-phan-ong-cap-3": 3 };

/** A herd answers one after another. Past half a second nobody would know which card it was. */
const GAP = 150;
const PATIENCE = 500;
let free = 0;

const size = (card: CardView): number => SIZES[card.def.id] ?? 2;

/** Lets a card moo, if it is a cow. */
export function moo(card: CardView, how: CowSound, delay = 0): void {
  if (cardFaction(card.def) !== "botuoi") return;
  const now = performance.now();
  const at = Math.max(now + delay, free);
  if (at > now + delay + PATIENCE) return;
  free = at + GAP;
  sound(how, at - now, size(card));
}

/** A cow that turned into a larger one. Undo makes it small again, which is nothing to boast about. */
export function grown(before: CardView, card: CardView): void {
  if (size(card) > size(before)) moo(card, "moo-up");
}
