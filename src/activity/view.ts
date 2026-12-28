/** Everything but the battle itself: who is playing, what they can start, and plain messages. */
import type { Difficulty } from "../engine/ai";
import { describe, face } from "./card";
import { avatar, button, el, type Child } from "./dom";
import { soundButton } from "./sound";
import type { CardView, Home } from "./types";

export interface HomeActions {
  resume(): void;
  story(): void;
  practice(difficulty: Difficulty): void;
}

const stat = (label: string, value: string) => el("div", "stat", el("dt", "", label), el("dd", "", value));

function deck({ player }: Home): HTMLElement {
  const section = el("section", "deck");
  if (player.deck.length) {
    const list = el("ul", "deck-cards");
    for (const { def, variant } of player.deck) {
      const card: CardView = { uid: 0, owner: "bottom", def, variant, cost: def.cost, power: def.power, lanes: [] };
      const item = el("li", "piece mine", el("div", "body", face(card)));
      item.setAttribute("aria-label", describe(card));
      item.title = describe(card);
      list.append(item);
    }
    section.append(el("h2", "", "Your deck"), list);
  }
  if (player.borrowed) {
    const guests = `${player.borrowed} borrowed ${player.borrowed === 1 ? "card" : "cards"}`;
    section.append(
      el("p", "note", player.deck.length ? `In battle, ${guests} will fill the rest.` : `You have no cards yet, so you would battle with ${guests}.`),
    );
  }
  return section;
}

function choices({ player, battle }: Home, actions: HomeActions): HTMLElement {
  const box = el("div", "choices");
  if (battle) {
    box.append(
      el("p", "", `Your battle with ${battle.opponent.name} is on turn ${battle.turn} of ${battle.maxTurns}.`),
      button("Continue battle", "primary", actions.resume),
    );
    return box;
  }
  if (player.duel)
    box.append(el("p", "", `${player.duel} is waiting for you in the cave.`), button(`Fight ${player.duel}`, "primary", actions.story));
  if (player.practice) {
    const levels = el("div", "levels");
    for (const [label, level] of [["Easy", "easy"], ["Normal", "normal"], ["Hard", "hard"]] as const)
      levels.append(button(label, "", () => actions.practice(level)));
    box.append(el("p", "", "Practice battle"), levels);
  }
  if (!box.childElementCount)
    box.append(
      el(
        "p",
        "",
        player.started
          ? "No battle is waiting for you. Use /story with the bot to go on."
          : "You haven't started yet. Use /story with the bot to get your first cards.",
      ),
    );
  return box;
}

export function homeView(home: Home, actions: HomeActions, error = ""): Child[] {
  const { player } = home;
  const side = el("div", "home-side", el("header", "", avatar(player.name, player.avatarUrl), el("h1", "", player.name), soundButton()));
  if (error) {
    const alert = el("p", "error", error);
    alert.setAttribute("role", "alert");
    side.append(alert);
  }
  side.append(choices(home, actions));
  if (!player.started) return [el("div", "home", side)];
  side.append(
    el(
      "dl",
      "stats",
      stat("Gold", String(player.coins)),
      stat("Won", String(player.wins)),
      stat("Lost", String(player.losses)),
      stat("Cards", `${player.owned} of ${player.collectible}`),
    ),
  );
  return [el("div", "home", side, deck(home))];
}

export function messageView(text: string, retry?: () => void): Child[] {
  const box = el("div", "message", el("p", "", text));
  if (retry) box.append(button("Try again", "primary", retry));
  return [box];
}
