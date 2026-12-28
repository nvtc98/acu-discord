/** The battle's log: one styled entry for each thing that happened. */
import { describeEvent } from "../engine/events";
import { LANE_NAMES, type CardDef, type GameEvent, type Seat } from "../engine/types";
import { art } from "./card";
import { el, type Child } from "./dom";

const side = (seat: Seat) => (seat === "bottom" ? "by-me" : "by-foe");
const name = (card: CardDef, seat: Seat) => el("b", side(seat), card.name);

function entry(kind: string, card: CardDef | null, ...text: Child[]): HTMLElement {
  const item = el("li", kind, el("div", "", ...text));
  if (card) item.prepend(el("span", "thumb", art(card)));
  return item;
}

export const note = (text: string): HTMLElement => entry("plain", null, text);

export function logEntry(event: GameEvent): HTMLElement | null {
  switch (event.type) {
    case "turn_started":
      return el("li", `turn-mark ${side(event.seat)}`, event.seat === "bottom" ? "Your turn" : "Enemy turn");
    case "drew":
      return event.seat === "bottom" ? entry("quiet-line", null, "You drew ", name(event.card, "bottom")) : null;
    case "played": {
      const item = entry(
        side(event.seat),
        event.card,
        name(event.card, event.seat),
        el("small", "", `${event.seat === "bottom" ? "You" : "Enemy"}, ${LANE_NAMES[event.lane].toLowerCase()} lane`),
      );
      if (event.destroyed)
        item.lastElementChild!.append(
          el("small", "lost", "Pushed off ", name(event.destroyed.card, event.destroyed.owner)),
        );
      return item;
    }
    case "ability":
      return entry(side(event.seat), event.card, name(event.card, event.seat), el("small", "", `${event.text}.`));
    case "tide_shifted": {
      if (!event.rawDelta) return entry("tide", null, "The Eyes Privilege holds");
      const good = event.rawDelta > 0;
      return entry(
        `tide ${good ? "good" : "bad"}`,
        null,
        el("b", "pull", String(Math.abs(event.rawDelta))),
        el("span", "", `The Eyes Privilege is pulled toward ${good ? "the enemy" : "you"}`),
      );
    }
    default: {
      const line = describeEvent(event, "bottom");
      return line === null ? null : note(line);
    }
  }
}
