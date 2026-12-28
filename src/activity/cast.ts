/** What an effect of a card knows about the ability it shows, and what it may touch on the table. */
import type { GameEvent, Seat } from "../engine/types";
import { play } from "./motion";
import type { CardSound } from "./score";
import type { Point, Stage } from "./stage";
import type { BattleView, CardView } from "./types";

/** Where something is on the table, and how large. */
export interface Place extends Point {
  w: number;
  h: number;
}

/** A card on the table. */
export interface Actor {
  el: HTMLElement;
  body: HTMLElement;
  card: CardView;
}

/** What the battle lends to an effect. */
export interface Table {
  stage: Stage;
  /** The card with this uid, in the player's hand or on the board. */
  actor(uid: number): Actor | undefined;
  /** Where a card is at this moment, even while it moves. */
  at(actor: Actor): Place;
  cell(lane: number, cell: number): Place;
  /** A side's deck, hand and the mark on the meter. Neither the enemy's hand nor a deck shows any cards. */
  deck(seat: Seat): Point;
  hand(seat: Seat): Point;
  mark(): Point;
  /** A blow that the whole table feels. */
  shake(strength: number): void;
  say(text: string, at: Point, kind: "gain" | "loss"): void;
}

/** One card's ability going off. Copies of a card that go off together share a cast. */
export interface Cast {
  id: CardSound;
  seat: Seat;
  /** The cards it comes from. */
  self: number[];
  /** What the log says it did, without the card's name. */
  text: string;
  /** Before the turn's pull on the meter, instead of after it. */
  early: boolean;
  events: readonly GameEvent[];
  before: BattleView;
  after: BattleView;
}

export interface Effect {
  /** Milliseconds until the ability takes hold: the cards change then. */
  hit: number;
  /** Milliseconds until it is over. */
  ms: number;
  /** May take over how cards leave the table: by uid, when they are gone. */
  show(on: Table, cast: Cast): Map<number, Promise<void>> | void;
}

export interface Located {
  card: CardView;
  lane: number;
  cell: number;
}
export const board = (view: BattleView): Located[] =>
  view.lanes.flatMap((cells, lane) => cells.flatMap((card, cell) => (card ? [{ card, lane, cell }] : [])));
/** A side's cards the page can see: those on the board and, for the player, the hand. */
const seen = (view: BattleView, seat: Seat): CardView[] => [
  ...board(view).map((b) => b.card).filter((c) => c.owner === seat),
  ...(seat === "bottom" ? view.me.hand : []),
];

/** A side's cards that are worth more after the step than before it. */
export function gainers({ before, after, seat }: Cast): number[] {
  const old = new Map(seen(before, seat).map((c) => [c.uid, c.power]));
  return seen(after, seat).filter((c) => c.power > (old.get(c.uid) ?? Infinity)).map((c) => c.uid);
}

/** A side's cards that left the page during the step. */
export function leavers({ before, after, seat }: Cast): number[] {
  const left = new Set(seen(after, seat).map((c) => c.uid));
  return seen(before, seat).filter((c) => !left.has(c.uid)).map((c) => c.uid);
}

/** Where the ability comes from. */
export const sources = (on: Table, cast: Cast): { actor: Actor; at: Place }[] =>
  cast.self.flatMap((uid) => {
    const actor = on.actor(uid);
    return actor ? [{ actor, at: on.at(actor) }] : [];
  });

/** Makes one number on a card jump. */
export const pop = (actor: Actor, what: ".cost" | ".power", delay: number): Promise<void> =>
  play(actor.body.querySelector(what)!, [{ transform: "scale(1)" }, { transform: "scale(1.9)", filter: "brightness(1.6)" }, { transform: "scale(1)" }], { duration: 380, delay, easing: "ease-out" });
