/** What opens over the first screen: the shop, the collection, the deck, one card up close, and cards just received. */
import { VARIANTS, DEFAULT_VARIANT } from "../data/variants";
import { DECK_SIZE, type CardDef } from "../engine/types";
import { SHOP_CARD_PRICE, SHOP_VARIANT_PRICE } from "../game/shop";
import { normalize } from "../util/text";
import { cardButton, cardView, face, fitCards } from "./card";
import { button, el, keepFocus } from "./dom";
import { sound } from "./sound";
import type { ActivityPlayer, Granted, ManageReply, ManageRequest } from "./types";

/** Every card a player can own; filled in by the build (scripts/activity-page.ts). */
declare const __CARDS__: CardDef[];
const byCost = (a: CardDef, b: CardDef) => a.cost - b.cost || a.name.localeCompare(b.name, "en");
export const COLLECTIBLE: readonly CardDef[] = [...__CARDS__].sort(byCost);

export interface Game {
  /** Always the latest. */
  player(): ActivityPlayer;
  /** Sends a request and redraws the first screen. Throws an error whose message suits the player. */
  send(request: ManageRequest): Promise<ManageReply>;
}

/** Redraws every open panel, since one can change what another shows. */
const open = new Map<HTMLDialogElement, () => void>();
const redraw = () => open.forEach((draw, dialog) => keepFocus(dialog, draw));

interface Panel {
  dialog: HTMLDialogElement;
  /** The only part that scrolls. */
  body: HTMLElement;
  foot: HTMLElement;
  /** Does one thing at a time, and says so in the panel when it fails. */
  attempt(work: () => Promise<void>): void;
  show(draw: () => void): void;
}

function panel(game: Game, title: string, className: string): Panel {
  const dialog = document.createElement("dialog");
  dialog.className = `panel ${className}`;
  dialog.setAttribute("aria-label", title);
  const gold = el("span", "purse");
  const alert = el("p", "error");
  alert.setAttribute("role", "alert");
  const body = el("div", "panel-body");
  const foot = el("footer", "panel-foot");
  dialog.append(
    el("header", "panel-head", el("h2", "", title), gold, button("Close", "", () => dialog.close())),
    alert,
    body,
    foot,
  );

  const opener = document.activeElement as HTMLElement | null;
  const host = opener?.closest("dialog") ?? document.getElementById("app")!;
  const key = opener?.dataset.key;
  dialog.addEventListener("close", () => {
    open.delete(dialog);
    dialog.remove();
    // What opened it may have been drawn anew since.
    if (key) host.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus();
  });
  // Only the backdrop is outside all of the dialog's children.
  dialog.addEventListener("click", (event) => event.target === dialog && dialog.close());

  let busy = false;
  return {
    dialog,
    body,
    foot,
    attempt(work) {
      if (busy) return;
      busy = true;
      dialog.setAttribute("aria-busy", "true");
      alert.textContent = "";
      work()
        .catch((error: Error) => (alert.textContent = error.message))
        .finally(() => {
          busy = false;
          dialog.removeAttribute("aria-busy");
        });
    },
    show(draw) {
      const all = () => {
        gold.textContent = `${game.player().coins} gold`;
        draw();
      };
      all();
      open.set(dialog, all);
      document.body.append(dialog);
      dialog.showModal();
    },
  };
}

function cardGrid(): HTMLElement {
  const grid = el("ul", "grid");
  fitCards(grid);
  return grid;
}

/** One card up close, with its variants to look at, use and buy. */
export function openCard(game: Game, def: CardDef): void {
  const { dialog, body, foot, attempt, show } = panel(game, def.name, "one-card");
  let shown = game.player().cards[def.id]?.active ?? DEFAULT_VARIANT;

  const send = (action: "use-variant" | "buy-variant") =>
    attempt(async () => {
      const variant = shown;
      await game.send({ action, card: def.id, variant });
      // Bought to be seen, so it is put on at once.
      if (action === "buy-variant") await game.send({ action: "use-variant", card: def.id, variant });
      sound("reveal");
      redraw();
    });

  show(() => {
    const { coins, cards } = game.player();
    const owned = cards[def.id];
    const variants = el("ul", "variants");
    for (const { id, name, purchasable } of VARIANTS) {
      const has = owned?.variants.includes(id);
      if (!has && !purchasable) continue;
      const state = !owned ? "" : id === owned.active ? "In use" : has ? "Owned" : `${SHOP_VARIANT_PRICE} gold`;
      const pick = button("", "variant", () => {
        shown = id;
        redraw();
      });
      pick.append(el("span", `swatch variant-${id}`), el("strong", "", name), el("span", "note", state));
      pick.setAttribute("aria-pressed", String(id === shown));
      pick.dataset.key = `variant-${id}`;
      variants.append(el("li", "", pick));
    }
    body.replaceChildren(
      el("div", "whole", face(cardView(def, shown))),
      el(
        "div",
        "about",
        el("p", "", owned ? "You own this card." : "You don't own this card yet. New cards come from the daily pack and the shop."),
        variants,
      ),
    );

    foot.replaceChildren();
    if (!owned || shown === owned.active) return;
    const has = owned.variants.includes(shown);
    const act = has
      ? button("Use this variant", "primary", () => send("use-variant"))
      : button(`Buy for ${SHOP_VARIANT_PRICE} gold`, "primary", () => send("buy-variant"));
    act.dataset.key = "act";
    if (!has && coins < SHOP_VARIANT_PRICE) {
      act.disabled = true;
      foot.append(el("p", "note", "Not enough gold."));
    }
    foot.append(act);
  });
  dialog.scrollTop = 0;
}

/** The player's own cards, or every card there is, with those not unlocked yet face down after the others. */
export function openCards(game: Game, which: "collection" | "cards"): void {
  const mine = which === "collection";
  const { body, dialog, show } = panel(game, mine ? "Your collection" : "All cards", "browse");
  const search = document.createElement("input");
  search.type = "search";
  search.placeholder = "Search by name";
  search.setAttribute("aria-label", "Search by name");
  const count = el("p", "note");
  count.setAttribute("role", "status");
  const grid = cardGrid();
  body.before(el("div", "filter", search, count));
  body.append(grid);

  const draw = () => {
    const { cards, collectible } = game.player();
    const wanted = normalize(search.value);
    // A search only looks through the player's own cards: finding a face-down one would give away its name.
    const found = COLLECTIBLE.filter((def) => cards[def.id] && normalize(def.name).includes(wanted));
    const faceDown = mine || wanted ? 0 : collectible - found.length;
    count.textContent = wanted ? `${found.length} found` : `${found.length} of ${collectible} ${mine ? "cards" : "unlocked"}`;
    grid.replaceChildren(
      ...found.map((def) => el("li", "", cardButton(def, cards[def.id].active, () => openCard(game, def)))),
      ...Array.from({ length: faceDown }, () => {
        const item = el("li", "", el("span", "mini back"));
        // The count above already says how many there are.
        item.setAttribute("aria-hidden", "true");
        return item;
      }),
    );
    if (!found.length && !faceDown)
      grid.append(el("li", "empty", wanted ? "You have no card by that name." : "No cards yet. Your story and the daily pack bring the first ones."));
  };
  search.addEventListener("input", () => {
    draw();
    body.scrollTop = 0;
  });
  show(draw);
  // On a touch screen the keyboard would cover the cards the player came for.
  dialog.querySelector<HTMLElement>(matchMedia("(hover: hover)").matches ? "input" : ".panel-head button")!.focus();
}

export function openDeck(game: Game): void {
  const { dialog, body, foot, attempt, show } = panel(game, "Your deck", "browse");
  const { deck, cards } = game.player();
  // The deck may hold a card that can no longer be collected; it stays available here.
  const extra = deck.map((c) => c.def).filter((def) => !COLLECTIBLE.some((c) => c.id === def.id));
  const owned = [...COLLECTIBLE.filter((def) => cards[def.id]), ...extra].sort(byCost);
  if (owned.length < DECK_SIZE) {
    body.append(
      el(
        "p",
        "",
        `You own ${owned.length} different ${owned.length === 1 ? "card" : "cards"}, and a deck needs ${DECK_SIZE}. Until then, battles fill the empty places with borrowed cards. The daily pack and the shop bring more.`,
      ),
    );
    return show(() => {});
  }

  const chosen = new Set(deck.map((c) => c.def.id));
  const before = [...chosen].sort().join();
  const grid = cardGrid();
  const count = el("p", "");
  count.setAttribute("role", "status");
  const save = button("Save deck", "primary", () =>
    attempt(async () => {
      await game.send({ action: "set-deck", cards: [...chosen] });
      sound("land");
      dialog.close();
    }),
  );
  body.append(grid);
  foot.append(count, save);

  const nodes = owned.map((def) => {
    const node = cardButton(def, cards[def.id]?.active ?? DEFAULT_VARIANT, () => {
      if (chosen.has(def.id)) chosen.delete(def.id);
      else if (chosen.size < DECK_SIZE) chosen.add(def.id);
      else return;
      mark();
    });
    grid.append(el("li", "", node));
    return [def.id, node] as const;
  });
  const mark = () => {
    const full = chosen.size === DECK_SIZE;
    for (const [id, node] of nodes) {
      node.setAttribute("aria-pressed", String(chosen.has(id)));
      node.setAttribute("aria-disabled", String(full && !chosen.has(id)));
    }
    count.textContent = `${chosen.size} of ${DECK_SIZE} chosen${full ? ". Take one out to swap it." : ""}`;
    save.disabled = !full || [...chosen].sort().join() === before;
  };
  show(mark);
}

export function openShop(game: Game): void {
  const { body, attempt, show } = panel(game, "Shop", "browse");
  const buy = button(`Buy for ${SHOP_CARD_PRICE} gold`, "primary", () =>
    attempt(async () => {
      const reply = await game.send({ action: "buy-card" });
      redraw();
      openReceived(game, "Card bought", reply, `${SHOP_CARD_PRICE} gold spent.`);
    }),
  );
  buy.dataset.key = "buy";
  const short = el("p", "note");
  const grid = cardGrid();
  const heading = el("div", "", el("h3", "", "Variants"), el("p", "note", `Pick a card to see it in other colours. Each costs ${SHOP_VARIANT_PRICE} gold.`));
  body.append(
    el("div", "offer", el("span", "mini back"), el("div", "", el("h3", "", "A random card"), el("p", "note", "One you don't have, or a new variant of one you do."), short), buy),
    heading,
    grid,
  );
  show(() => {
    const { coins, cards } = game.player();
    buy.disabled = coins < SHOP_CARD_PRICE;
    short.textContent = buy.disabled ? `You need ${SHOP_CARD_PRICE - coins} more gold.` : "";
    const open = COLLECTIBLE.filter((def) => {
      const owned = cards[def.id];
      return owned && VARIANTS.some((v) => v.purchasable && !owned.variants.includes(v.id));
    });
    heading.hidden = !open.length;
    grid.replaceChildren(...open.map((def) => el("li", "", cardButton(def, cards[def.id].active, () => openCard(game, def)))));
  });
}

const outcome = ({ kind, variant, refund }: Granted): string =>
  kind === "new"
    ? "New card"
    : kind === "variant-unlocked"
      ? `New variant: ${VARIANTS.find((v) => v.id === variant)?.name ?? variant}`
      : `Already complete: ${refund} gold back`;

/** Cards just received, turned over one after another. */
export function openReceived(game: Game, title: string, reply: ManageReply, summary: string): void {
  const { body, foot, dialog, show } = panel(game, title, "received");
  const row = el("ul", "spread");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  reply.granted.forEach((card, i) => {
    const inner = el("div", "body", face(cardView(card.def, card.variant)));
    const item = el("li", "", el("div", "piece", inner), el("strong", "", card.def.name), el("span", "note", outcome(card)));
    row.append(item);
    if (still) return;
    const delay = 250 + i * 320;
    inner.append(el("div", "backside"));
    inner.animate([{ transform: "rotateY(180deg)" }, { transform: "rotateY(0)" }], {
      duration: 520,
      delay,
      fill: "backwards",
      easing: "cubic-bezier(0.3, 1.2, 0.5, 1)",
    });
    for (const label of [...item.children].slice(1))
      label.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, delay: delay + 350, fill: "backwards" });
    sound("reveal", delay);
  });
  fitCards(row);
  body.append(row);
  if (reply.storyMoved) body.append(el("p", "", "Your story goes on in the chat. Use /story with the bot."));
  foot.append(el("p", "", summary), button("Done", "primary", () => dialog.close()));
  show(() => {});
  foot.querySelector("button")!.focus();
}
