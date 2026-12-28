import type { ActivityPlayer } from "./types";

type Child = Node | string;

/** Text only ever goes in as text nodes: names come from players. */
function el(tag: string, className = "", ...children: Child[]): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

const stat = (label: string, value: string) =>
  el("div", "stat", el("dt", "", label), el("dd", "", value));

function avatar(player: ActivityPlayer): HTMLElement {
  const initial = el("span", "avatar", [...player.name][0]?.toUpperCase() ?? "?");
  initial.setAttribute("aria-hidden", "true");
  if (!player.avatarUrl) return initial;
  const image = document.createElement("img");
  image.className = "avatar";
  image.alt = "";
  image.onerror = () => image.replaceWith(initial);
  image.src = player.avatarUrl;
  return image;
}

function deck(player: ActivityPlayer): HTMLElement {
  const list = el("ol", "deck");
  for (const card of player.deck)
    list.append(
      el(
        "li",
        "",
        el("span", "card-name", card.name),
        el("span", "card-numbers", `Cost ${card.cost} · Power ${card.power}`),
      ),
    );
  const section = el("section", "", el("h2", "", "Your deck"));
  if (player.deck.length) section.append(list);
  if (player.borrowed) {
    const guests = `${player.borrowed} borrowed guest ${player.borrowed === 1 ? "card" : "cards"}`;
    section.append(
      el("p", "note", player.deck.length ? `In battle, ${guests} will fill the rest.` : `You have no cards yet, so you would battle with ${guests}.`),
    );
  }
  return section;
}

export function playerView(player: ActivityPlayer): Child[] {
  const header = el("header", "", avatar(player), el("h1", "", player.name));
  if (!player.started)
    return [header, el("p", "note", "You haven't started yet. Use /story with the bot to get your first cards.")];
  return [
    header,
    el("p", "note", "Battles are coming to this window. For now, choose “Play in chat” in your messages with the bot."),
    el(
      "dl",
      "stats",
      stat("Gold", String(player.coins)),
      stat("Wins / Losses", `${player.wins} / ${player.losses}`),
      stat("Cards", `${player.owned}/${player.collectible}`),
    ),
    deck(player),
  ];
}

export function messageView(text: string, retry?: () => void): Child[] {
  const message = el("p", "message", text);
  if (!retry) return [message];
  const button = el("button", "", "Try again");
  button.addEventListener("click", retry);
  return [message, button];
}
