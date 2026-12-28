/**
 * The effects of single cards: what the table shows at the moment an eternal or bargain card's ability happens.
 * Everything is worked out from the events and the two views the page already has, so nothing here can
 * tell the player more than the log does.
 */
import type { GameEvent } from "../engine/types";
import { board, type Cast, type Effect, type Table } from "./cast";
import { BARGAIN } from "./effects-bargain";
import { ETERNAL } from "./effects-eternal";
import { still, wait } from "./motion";
import type { CardSound } from "./score";
import { sound } from "./sound";
import type { BattleView, CardView } from "./types";

export const EFFECTS: Record<CardSound, Effect> = { ...ETERNAL, ...BARGAIN };
export const hasEffect = (id: string): id is CardSound => Object.hasOwn(EFFECTS, id);

/** Finds the abilities with an effect among a step's events, in the order they happened. */
export function castsOf(events: readonly GameEvent[], before: BattleView, after: BattleView): Cast[] {
  const casts: Cast[] = [];
  const pull = events.findIndex((e) => e.type === "tide_shifted");
  const moved = new Set(events.flatMap((e) => (e.type === "moved" ? [e.uid] : [])));
  events.forEach((event, i) => {
    // Glacial Eyes has no line of its own: its copies are all there is to see.
    if (event.type !== "ability" && event.type !== "cloned") return;
    const { seat, card: { id } } = event;
    if (!hasEffect(id) || casts.some((c) => c.id === id && c.seat === seat)) return;
    const mine = (cards: CardView[]) => cards.filter((c) => c.def.id === id && c.owner === seat).map((c) => c.uid);
    const places = [board(before).map((b) => b.card), before.me.hand, board(after).map((b) => b.card)];
    let self = places.map(mine).find((uids) => uids.length) ?? [];
    if (id === "wicked-eyes") self = self.filter((uid) => moved.has(uid));
    casts.push({ id, seat, self, text: event.type === "ability" ? event.text : "", early: i < pull, events, before, after });
  });
  return casts;
}

/** Between two effects that go off in the same step. They overlap, so that a full board is not a long wait. */
const STAGGER = 120;

export interface Show {
  /** Plays the effects that come before the turn's pull. Resolves when the table may go on. */
  early(): Promise<void>;
  /** Plays the rest. Resolves when the cards may change. */
  late(): Promise<void>;
  /** Cards whose exit an effect takes care of. */
  leaving: Map<number, Promise<void>>;
  /** Resolves when everything started so far is over. */
  over(): Promise<unknown>;
}

export function prepare(on: Table, events: readonly GameEvent[], before: BattleView, after: BattleView): Show {
  const leaving = new Map<number, Promise<void>>();
  const running: Promise<void>[] = [];
  const casts = still() ? [] : castsOf(events, before, after);
  const start = async (group: Cast[]) => {
    const hits = group.map(async (cast, i) => {
      const delay = Math.min(i, 3) * STAGGER;
      const { hit, ms, show } = EFFECTS[cast.id];
      running.push(wait(delay + ms));
      if (delay) await wait(delay);
      sound(cast.id);
      for (const [uid, gone] of show(on, cast) ?? []) leaving.set(uid, gone);
      await wait(hit);
    });
    await Promise.all(hits);
  };
  return {
    early: () => start(casts.filter((c) => c.early)),
    late: () => start(casts.filter((c) => !c.early)),
    leaving,
    over: () => Promise.all(running),
  };
}
