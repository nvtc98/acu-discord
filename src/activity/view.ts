/** The first screen: who is playing, what they can do, and their deck laid out along the foot of the table. */
import type { Difficulty } from "../engine/ai";
import { PACK_SIZE, DAILY_COINS } from "../game/gacha";
import { SHOP_CARD_PRICE } from "../game/shop";
import { art, cardButton, fitCards } from "./card";
import { avatar, button, el, type Child } from "./dom";
import { COLLECTIBLE } from "./panels";
import { soundButton } from "./sound";
import type { Home } from "./types";

export type Feature = "daily" | "shop" | "collection" | "deck" | "cards";

export interface HomeActions {
  resume(): void;
  story(): void;
  practice(difficulty: Difficulty): void;
  duel(): void;
  open(feature: Feature): void;
  inspect(cardId: string): void;
}

const stat = (label: string, value: string) => el("div", "stat", el("dt", "", label), el("dd", "", value));

function bar({ player }: Home): HTMLElement {
  return el(
    "header",
    "bar",
    avatar(player.name, player.avatarUrl),
    el("h1", "", player.name),
    el(
      "dl",
      "stats",
      stat("Gold", String(player.coins)),
      stat("Won", String(player.wins)),
      stat("Lost", String(player.losses)),
      stat("Cards", `${player.owned}/${player.collectible}`),
    ),
    soundButton(),
  );
}

function choices({ player, battle }: Home, actions: HomeActions): HTMLElement {
  const box = el("section", "choices");
  // Hidden from players until duels open to everyone.
  const duels = player.duels
    ? [el("h2", "", "Duel a player"), el("p", "note", "Only you and your team can see this."), button("Find an opponent", "", actions.duel)]
    : [];
  if (battle) {
    box.append(
      el("h2", "", battle.opponent.name),
      el("p", "", `Your battle is on turn ${battle.turn} of ${battle.maxTurns}.`),
      button("Continue battle", "primary", actions.resume),
      ...duels,
    );
    return box;
  }
  if (player.duel)
    box.append(
      el("h2", "", player.duel),
      el("p", "", "Waiting for you in the cave."),
      button(`Fight ${player.duel}`, "primary", actions.story),
    );
  if (player.practice) {
    const levels = el("div", "levels");
    for (const [label, level] of [["Easy", "easy"], ["Normal", "normal"], ["Hard", "hard"]] as const)
      levels.append(button(label, "", () => actions.practice(level)));
    box.append(el("h2", "", "Practice battle"), levels);
  }
  box.append(...duels);
  if (!box.childElementCount)
    box.append(
      el("h2", "", player.started ? "No battle right now" : "Your story comes first"),
      el("p", "", player.started ? "Use /story with the bot to go on." : "Use /story with the bot to get your first cards."),
    );
  return box;
}

const DAILY = {
  ready: `${PACK_SIZE} cards and ${DAILY_COINS} gold are ready`,
  claimed: "Claimed. Come back tomorrow",
  locked: "Opens once your story starts",
  complete: "You have every card and variant",
};

function features({ player }: Home, actions: HomeActions): HTMLElement {
  const list = el("ul", "tiles");
  const back = () => el("span", "mini back");
  const pictures = (cards: { def: Parameters<typeof art>[0] }[]) =>
    cards.slice(0, 3).map(({ def }) => el("span", "mini", art(def)));
  const tile = (feature: Feature, title: string, note: string, fan: HTMLElement[], className = "") => {
    const picture = el("span", "fan", ...fan);
    picture.setAttribute("aria-hidden", "true");
    const node = button("", `tile ${className}`, () => actions.open(feature));
    node.append(el("span", "tile-text", el("strong", "", title), el("span", "", note)), picture);
    node.dataset.key = feature;
    list.append(el("li", "", node));
    return node;
  };
  const owned = COLLECTIBLE.filter((def) => player.cards[def.id]).map((def) => ({ def }));
  // Cards not unlocked yet stay face down.
  const missing = COLLECTIBLE.filter((def) => !player.cards[def.id]).map(back);

  tile("daily", "Daily pack", DAILY[player.daily], [back(), back(), back()], player.daily === "ready" ? "ready-now" : "").disabled =
    player.daily !== "ready";
  tile("shop", "Shop", `Cards from ${SHOP_CARD_PRICE} gold`, [back()]);
  tile("collection", "Collection", `${player.owned} owned`, pictures(owned.slice(-3)));
  tile("deck", "Deck", player.borrowed ? "Not full yet" : "Choose your cards", pictures(player.deck));
  tile("cards", "All cards", `${player.collectible} to find`, [...missing, ...pictures(owned)].slice(0, 3));
  return list;
}

function tray({ player }: Home, actions: HomeActions): HTMLElement {
  const section = el("section", "tray", el("h2", "", "Your deck"));
  if (player.borrowed) {
    const guests = `${player.borrowed} borrowed ${player.borrowed === 1 ? "card" : "cards"}`;
    section.append(
      el("p", "note", player.deck.length ? `In battle, ${guests} will fill the rest.` : `You have no cards yet, so you would battle with ${guests}.`),
    );
  }
  if (!player.deck.length) return section;
  const strip = el("ul", "strip");
  for (const { def, variant } of player.deck)
    strip.append(el("li", "", cardButton(def, variant, () => actions.inspect(def.id))));
  // A mouse wheel only turns one way, and here that way leads along the cards.
  strip.addEventListener(
    "wheel",
    (event) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      event.preventDefault();
      strip.scrollLeft += event.deltaMode ? event.deltaY * 40 : event.deltaY;
    },
    { passive: false },
  );
  fitCards(strip);
  section.append(strip);
  return section;
}

export function homeView(home: Home, actions: HomeActions, error = ""): Child[] {
  const root = el("div", "home", bar(home));
  if (error) {
    const alert = el("p", "error", error);
    alert.setAttribute("role", "alert");
    root.append(alert);
  }
  root.append(el("div", "middle", choices(home, actions), features(home, actions)), tray(home, actions));
  return [root];
}

export function messageView(text: string, retry?: () => void): Child[] {
  const box = el("div", "message", el("p", "", text));
  if (retry) box.append(button("Try again", "primary", retry));
  return [box];
}
