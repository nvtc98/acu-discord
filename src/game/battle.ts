/** The parts of a battle that do not depend on where it is played (chat or Activity). */
import { randomBytes } from "node:crypto";
import { NPC_INDEX, npcDeck } from "../data/npcs";
import type { VariantId } from "../data/variants";
import type { Session } from "../discord/battle-session";
import type { Difficulty } from "../engine/ai";
import { seedGuaranteedOpening } from "../engine/opening";
import { newGame } from "../engine/rules";
import type { CardDef, GameEvent, GameState, Seat } from "../engine/types";
import type { StoryBattleState } from "../story/types";
import type { Rng } from "../util/rng";
import { resolveDeck } from "./deck";
import type { Player } from "./player";

export const MAX_LOG_LINES = 14;

export const pushLog = (session: Session, lines: string[]): void => {
  session.log = lines.slice(-MAX_LOG_LINES);
};

/**
 * Whether the human has changed anything this turn (plays spend energy and/or shrink the hand; a
 * draw or Phoenix rebirth mints a new uid). Single source of truth for both canReset and the reset
 * guard; never an identity comparison (meaningless after a clone).
 */
export function humanActedThisTurn(cur: GameState, snap: GameState): boolean {
  const c = cur.players.bottom,
    s = snap.players.bottom;
  return (
    c.hand.length !== s.hand.length ||
    c.energy !== s.energy ||
    cur.nextUid !== snap.nextUid
  );
}

/** Engine events reduced to ids, so the log stays small and can be replayed. */
function compactEvent(event: GameEvent): Record<string, unknown> {
  const e = event as Record<string, unknown>;
  const out: Record<string, unknown> = { ...e };
  if ("card" in e) out.card = (e.card as { id: string }).id;
  if ("destroyed" in e && e.destroyed)
    out.destroyed = {
      card: (e.destroyed as { card: { id: string } }).card.id,
      owner: (e.destroyed as { owner: string }).owner,
    };
  return out;
}

/** A battle's events as they go into the log. The enemy's draws and overflow burns carry nothing worth keeping. */
export const loggable = (events: readonly GameEvent[]): Record<string, unknown>[] =>
  events
    .filter((e) => !((e.type === "drew" || e.type === "burned") && e.seat === "top"))
    .map(compactEvent);

/** Serialise the live session into the persisted StoryBattleState (variants/avatar are not stored). */
export function toStoryBattleState(session: Session): StoryBattleState {
  return {
    kind: "cave",
    state: structuredClone(session.state),
    selectedUid: session.selectedUid,
    log: [...session.log],
    difficulty: session.difficulty,
    opponentPortrait: session.opponentPortrait,
  };
}

export interface NewBattleOpts {
  userId: string;
  deck: CardDef[];
  opponentDeck: CardDef[];
  difficulty: Difficulty;
  variants: Record<string, VariantId>;
  guests?: CardDef[];
  first?: Seat;
  /** Card ids to force into the opponent's (top seat) opening hand. Omitted = none. GENERAL per-NPC. */
  opponentGuaranteedOpening?: readonly string[];
  /** true = the opponent (top seat) takes the first turn, unless an explicit `first` overrides it. GENERAL per-NPC. */
  opponentGoesFirst?: boolean;
  /** Where this battle came from. Defaults to "practice" (owner /battle). */
  origin?: "practice" | "story";
  /** Opponent portrait asset key (e.g. "enemy1"); null/omitted = placeholder. */
  opponentPortrait?: string | null;
  /** The viewer's Discord avatar URL; null/omitted = placeholder. */
  playerAvatarUrl?: string | null;
  /** Raw player HUD name; omitted = renderer's "You" default. */
  playerName?: string;
  /** Raw opponent HUD name; omitted = renderer's "The Enemy" default. */
  opponentName?: string;
}

/**
 * Deals a new battle, with any guaranteed opening cards. When the opponent moves first the session is
 * returned at the start of that turn, which the caller then plays.
 */
export function newBattle(opts: NewBattleOpts, rng: Rng): { session: Session; first: Seat } {
  // An explicit `first` always wins; else `opponentGoesFirst` forces "top"; else the random default.
  // When `opponentGoesFirst` resolves the seat, rng() is NOT consumed (preserves the stream for
  // callers that do not opt in; /battle never sets it, so its random first-mover is unchanged).
  const first: Seat =
    opts.first ?? (opts.opponentGoesFirst ? "top" : rng() < 0.5 ? "bottom" : "top");
  const game = newGame({ bottom: opts.deck, top: opts.opponentDeck }, first, rng);
  // Seeded after the deal, so an NPC that moves first already holds its guaranteed card. HOLD only.
  if (opts.opponentGuaranteedOpening?.length)
    seedGuaranteedOpening(game.state, "top", opts.opponentGuaranteedOpening);
  const guests = opts.guests ?? [];
  const session: Session = {
    id: randomBytes(3).toString("hex"),
    state: game.state,
    difficulty: opts.difficulty,
    selectedUid: null,
    variants: opts.variants,
    log: [],
    touched: Date.now(),
    userId: opts.userId,
    origin: opts.origin ?? "practice",
    opponentPortrait: opts.opponentPortrait ?? null,
    playerAvatarUrl: opts.playerAvatarUrl ?? null,
    playerAvatarImage: undefined,
    playerName: opts.playerName,
    opponentName: opts.opponentName,
    turnSnapshot: null,
    turnStartLog: null,
  };
  pushLog(session, [
    first === "bottom" ? "You go first." : "The enemy goes first.",
    ...(guests.length > 0
      ? [
          `${guests.length} guest card${guests.length === 1 ? "" : "s"} fill your deck for this battle. They are not added to your collection.`,
        ]
      : []),
  ]);
  // The snapshot for Reset turn. When the opponent opens, it is taken once that turn has been played.
  if (session.state.active === "bottom" && !session.state.winner) {
    session.turnSnapshot = structuredClone(session.state);
    session.turnStartLog = [...session.log];
  }
  return { session, first };
}

/** Active variant of each owned card, by card id. */
export const variantsOf = (player: Player): Record<string, VariantId> =>
  Object.fromEntries(Object.entries(player.cards).map(([id, owned]) => [id, owned.active]));

const caveOpponent = () => {
  const boSpd = NPC_INDEX.get("bo-spd");
  if (!boSpd) throw new Error('story cave battle: NPC "bo-spd" is not defined');
  return boSpd;
};

/** Rebuilds a session from the battle saved on the player (variants are read anew). */
export function resumeStoryBattle(
  snap: StoryBattleState,
  player: Player,
  playerAvatarUrl: string | null,
): Session {
  return {
    id: randomBytes(3).toString("hex"),
    state: structuredClone(snap.state),
    difficulty: snap.difficulty,
    selectedUid: snap.selectedUid,
    variants: variantsOf(player),
    log: [...snap.log],
    touched: Date.now(),
    origin: "story",
    userId: player.id,
    opponentPortrait: snap.opponentPortrait,
    playerAvatarUrl,
    playerAvatarImage: undefined,
    playerName: player.story?.name ?? undefined,
    opponentName: caveOpponent().name,
    turnSnapshot: null,
    turnStartLog: null,
  };
}

/** The story's duel in the cave, against Bò SPD. */
export function caveDuel(
  player: Player,
  pool: { collectibleCards: CardDef[]; cardIndex: Map<string, CardDef>; rng: Rng },
) {
  const boSpd = caveOpponent();
  const deck = resolveDeck(player, pool.collectibleCards, pool.cardIndex, pool.rng);
  return {
    deck: deck.cards,
    guests: deck.guests,
    opponentDeck: npcDeck(boSpd, pool.cardIndex),
    opponentGuaranteedOpening: boSpd.guaranteedOpening,
    opponentGoesFirst: boSpd.goesFirst,
    difficulty: "normal" as const,
    variants: variantsOf(player),
    origin: "story" as const,
    opponentPortrait: boSpd.portrait,
    playerName: player.story?.name ?? undefined,
    opponentName: boSpd.name,
  };
}
