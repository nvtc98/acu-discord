/**
 * Battles played in the Activity. They are the same stored sessions the chat uses, so a battle can be
 * started in one and continued in the other. The server runs the rules; the page only sends moves.
 */
import type {
  ActivityPlayer,
  BattleReply,
  BattleRequest,
  BattleStep,
  BattleView,
  CardView,
  Home,
  ManageReply,
  ManageRequest,
} from "../activity/types";
import { CARDS, CARD_INDEX, COLLECTIBLE_CARDS, COLLECTIBLE_CARD_INDEX } from "../data/cards";
import { DEFAULT_VARIANT } from "../data/variants";
import type { Session } from "../discord/battle-session";
import type { Difficulty } from "../engine/ai";
import { advanceAiBeats } from "../engine/ai-playback";
import { describeEvents } from "../engine/events";
import {
  canPlay,
  effectivePower,
  endTurn,
  forfeit,
  instanceCost,
  instancePower,
  playCard,
  totalPower,
} from "../engine/rules";
import {
  MAX_TURNS,
  type CardInstance,
  type GameEvent,
  type GameState,
  type LaneIndex,
} from "../engine/types";
import {
  caveDuel,
  humanActedThisTurn,
  loggable,
  newBattle,
  pushLog,
  resumeStoryBattle,
  toStoryBattleState,
  variantsOf,
} from "../game/battle";
import { opponentDeck, resolveDeck } from "../game/deck";
import { todayKey } from "../game/gacha";
import { hasPlayed, type Player } from "../game/player";
import { applyBattleResult, type Outcome } from "../game/rewards";
import type { Logger } from "../log/logger";
import { resolveStoryBattle } from "../story/engine";
import type { Rng } from "../util/rng";
import { dailyState, isManageRequest, manage } from "./activity-player";
import type { ActivityUser } from "./activity-token";
import { PgPlayerRepo } from "./pg-repo";
import { Refusal } from "./refusal";
import type { Sql } from "./sql";
import { acquireUserLock, deleteSession, loadSession, saveSession } from "./stores";

const LANES: readonly LaneIndex[] = [0, 1, 2];
const DIFFICULTIES: readonly Difficulty[] = ["easy", "normal", "hard"];
/** Long enough for the slowest move, short enough that a crashed request does not block for long. */
const LOCK_SECONDS = 30;

function describePlayer(user: ActivityUser, player: Player, rng: Rng, today: string): ActivityPlayer {
  // Guests are drawn at random for each battle, so only their number means anything here.
  const { cards, guests } = resolveDeck(player, COLLECTIBLE_CARDS, CARD_INDEX, rng);
  const variants = variantsOf(player);
  return {
    name: user.name,
    avatarUrl: user.avatarUrl,
    started: hasPlayed(player),
    coins: player.coins,
    wins: player.wins,
    losses: player.losses,
    owned: Object.keys(player.cards).filter((id) => COLLECTIBLE_CARD_INDEX.has(id)).length,
    collectible: COLLECTIBLE_CARDS.length,
    cards: player.cards,
    daily: dailyState(player, today),
    deck: cards
      .slice(0, cards.length - guests.length)
      .map((def) => ({ def, variant: variants[def.id] || DEFAULT_VARIANT })),
    borrowed: guests.length,
    duel: atCaveDuel(player) ? caveDuel(player, { collectibleCards: COLLECTIBLE_CARDS, cardIndex: CARD_INDEX, rng }).opponentName : null,
    practice: user.owner,
  };
}

const atCaveDuel = (player: Player): boolean => player.story?.node === "cave_battle";

export function viewOf(session: Session, state: GameState = session.state): BattleView {
  const { bottom, top } = state.players;
  const mine = state.active === "bottom" && !state.winner;
  const card = (c: CardInstance, now: Pick<CardView, "cost" | "power" | "lanes">): CardView => ({
    uid: c.uid,
    owner: c.owner,
    def: c.def,
    variant: (c.owner === "bottom" && session.variants[c.def.id]) || DEFAULT_VARIANT,
    ...now,
  });
  return {
    id: session.id,
    origin: session.origin,
    opponent: {
      name: session.opponentName ?? "The Enemy",
      portrait: session.opponentPortrait,
      hand: top.hand.length,
      deck: top.deck.length,
      power: totalPower(state, "top"),
    },
    me: {
      hand: bottom.hand.map((c) =>
        card(c, {
          cost: instanceCost(state, "bottom", c),
          power: instancePower(c),
          lanes: mine ? LANES.filter((lane) => canPlay(state, c.uid, lane).ok) : [],
        }),
      ),
      deck: bottom.deck.length,
      energy: bottom.energy,
      power: totalPower(state, "bottom"),
    },
    lanes: state.lanes.map((cells, lane) =>
      cells.map((c) => c && card(c, { cost: c.def.cost, power: effectivePower(state, lane, c), lanes: [] })),
    ),
    balance: state.balance,
    total: state.bottomStartHP + state.topStartHP,
    even: state.bottomStartHP,
    turn: Math.min(state.turnsPlayed + 1, MAX_TURNS),
    maxTurns: MAX_TURNS,
    active: state.active,
    winner: state.winner,
    canReset:
      mine && session.turnSnapshot !== null && humanActedThisTurn(state, session.turnSnapshot),
  };
}

/** Ability texts that name a card from the enemy's hand or deck, and what the player is told instead. */
const ENEMY_SECRETS: readonly (readonly [RegExp, string])[] = [
  [/^destroyed .+ from its hand$/, "destroyed a card from its hand"], // Chronos Eyes
  [/^reduced the cost of .+ in your deck by 1$/, "reduced the cost of a card in its deck by 1"], // Gentle Eyes
  [/^dug .+ from the top of the deck$/, "dug a card from the top of the deck"], // Watcher's Eyes
  [/^destroyed .+ from your deck$/, "destroyed a card from its deck"], // Numb Eyes
];
/** Ancient Eyes says this from the hand, so the event alone gives away that the enemy holds it. */
const FROM_THE_HAND = "grew cheaper while waiting in hand";

/**
 * Leaves out what the player must not know: the enemy's draws, what it burned, and the names of cards
 * in its hand and deck. The chat words the same events itself and does show those names.
 */
const visible = (events: readonly GameEvent[]): GameEvent[] =>
  events.flatMap((e) => {
    if (!("seat" in e) || e.seat !== "top") return [e];
    if (e.type === "drew" || e.type === "burned") return [];
    if (e.type !== "ability") return [e];
    if (e.text === FROM_THE_HAND) return [];
    const secret = ENEMY_SECRETS.find(([pattern]) => pattern.test(e.text));
    return [secret ? { ...e, text: secret[1] } : e];
  });

export function createBattles(options: {
  sql: Sql;
  log: () => Logger;
  /** Decides when a new day, and so a new daily pack, begins. */
  timezone: string;
  rng?: Rng;
  lockWaitMs?: number;
}) {
  const { sql } = options;
  const today = () => todayKey(new Date(), options.timezone);
  const rng = options.rng ?? Math.random;

  async function withLock<T>(userId: string, work: () => Promise<T>): Promise<T> {
    const until = Date.now() + (options.lockWaitMs ?? 4000);
    for (;;) {
      const release = await acquireUserLock(sql, userId, LOCK_SECONDS);
      if (release)
        try {
          return await work();
        } finally {
          await release();
        }
      if (Date.now() >= until)
        throw new Refusal(409, "The bot is still busy with your last action in the chat.");
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  /** The battle in progress, if any: the live one, else the one saved with the story. */
  async function current(player: Player, user: ActivityUser): Promise<Session | null> {
    const live = await loadSession(sql, player.id);
    if (live && !live.state.winner) return live;
    const saved = atCaveDuel(player) ? player.story!.battle : null;
    if (!saved || saved.state.winner) return null;
    const session = resumeStoryBattle(saved, player, user.avatarUrl);
    // Stored at once, so the id the page is given stays valid.
    await saveSession(sql, session);
    return session;
  }

  /** Lets the enemy play while it is its turn, and hands the turn to the player. */
  function enemyTurn(session: Session, events: GameEvent[]): BattleStep[] {
    const playback = advanceAiBeats(session.state, session.difficulty, rng, "bottom");
    session.state = playback.finalState;
    events.push(...playback.events);
    pushLog(session, [...session.log, ...playback.beats.flatMap((b) => b.lines)]);
    const mine = session.state.active === "bottom" && !session.state.winner;
    session.turnSnapshot = mine ? structuredClone(session.state) : null;
    session.turnStartLog = mine ? [...session.log] : null;
    return playback.beats.map((b) => ({ events: visible(b.events), view: viewOf(session, b.state) }));
  }

  /** Stores the battle, or its outcome once it is decided. */
  async function settle(
    session: Session,
    player: Player,
    repo: PgPlayerRepo,
    log: Logger,
    forfeited = false,
  ): Promise<BattleReply["result"]> {
    const story = session.origin === "story" && player.story;
    if (!session.state.winner) {
      session.touched = Date.now();
      await saveSession(sql, session);
      if (story) {
        story.battle = toStoryBattleState(session);
        await repo.save(player);
      }
      return null;
    }
    const outcome: Outcome =
      session.state.winner === "bottom" ? "won" : session.state.winner === "top" ? "lost" : "draw";
    const coins = applyBattleResult(player, session.difficulty, outcome);
    if (story) {
      story.battle ??= toStoryBattleState(session);
      // The story knows only wins and losses. Its next scene waits in the chat.
      resolveStoryBattle(player, outcome === "won" ? "won" : "lost", {
        rng,
        cards: COLLECTIBLE_CARDS,
        cardIndex: COLLECTIBLE_CARD_INDEX,
      });
    }
    // First, so that a repeated request cannot be paid twice.
    await deleteSession(sql, player.id);
    await repo.save(player);
    log.game("battle_ended", {
      userId: player.id,
      battleId: session.id,
      difficulty: session.difficulty,
      winner: session.state.winner,
      rounds: session.state.round,
      turns: session.state.turnsPlayed,
      forfeited,
      coinsAwarded: coins,
      coinsTotal: player.coins,
      origin: session.origin,
      place: "activity",
    });
    return { outcome, coins };
  }

  async function start(
    request: Extract<BattleRequest, { action: "start" }>,
    user: ActivityUser,
    player: Player,
    events: GameEvent[],
    log: Logger,
  ): Promise<{ session: Session; steps: BattleStep[] }> {
    const common = { userId: user.id, playerAvatarUrl: user.avatarUrl };
    const pool = { collectibleCards: COLLECTIBLE_CARDS, cardIndex: CARD_INDEX, rng };
    let setup;
    if (request.mode === "story") {
      if (!atCaveDuel(player)) throw new Refusal(409, "No duel awaits you in the story right now.");
      setup = { ...common, ...caveDuel(player, pool) };
    } else {
      if (!user.owner) throw new Refusal(403, "Battles are part of the story now. Use /story to continue.");
      if (!DIFFICULTIES.includes(request.difficulty)) throw new Refusal(400, "unknown difficulty");
      const deck = resolveDeck(player, COLLECTIBLE_CARDS, CARD_INDEX, rng);
      setup = {
        ...common,
        deck: deck.cards,
        guests: deck.guests,
        opponentDeck: opponentDeck(CARDS, rng),
        difficulty: request.difficulty,
        variants: variantsOf(player),
        playerName: player.story?.name ?? undefined,
      };
    }
    const { session, first } = newBattle(setup, rng);
    log.game("battle_started", {
      userId: user.id,
      battleId: session.id,
      difficulty: session.difficulty,
      first,
      deck: setup.deck.map((c) => c.id),
      guests: setup.guests.map((c) => c.id),
      enemyDeck: setup.opponentDeck.map((c) => c.id),
      origin: session.origin,
      place: "activity",
    });
    const opening: BattleStep = { events: [], view: viewOf(session) };
    return {
      session,
      steps: [opening, ...(session.state.active === "top" ? enemyTurn(session, events) : [])],
    };
  }

  function move(
    request: Exclude<BattleRequest, { action: "home" | "start" }>,
    session: Session,
    events: GameEvent[],
  ): BattleStep[] {
    if (session.state.active !== "bottom") throw new Refusal(409, "It is not your turn.");
    const apply = (step: { state: GameState; events: GameEvent[] }): BattleStep => {
      session.state = step.state;
      session.selectedUid = null;
      events.push(...step.events);
      return { events: visible(step.events), view: viewOf(session) };
    };
    switch (request.action) {
      case "play": {
        const { uid, lane } = request;
        if (!LANES.includes(lane) || !canPlay(session.state, uid, lane).ok)
          throw new Refusal(409, "You can't play that card there right now.");
        const step = apply(playCard(session.state, uid, lane, rng));
        pushLog(session, describeEvents(step.events, "bottom"));
        return [step];
      }
      case "end": {
        const step = apply(endTurn(session.state, rng));
        pushLog(session, [...session.log, ...describeEvents(step.events, "bottom")]);
        return [step, ...enemyTurn(session, events)];
      }
      case "forfeit":
        return [apply(forfeit(session.state, "bottom"))];
      case "reset":
        if (!session.turnSnapshot || !humanActedThisTurn(session.state, session.turnSnapshot))
          throw new Refusal(409, "Nothing to undo.");
        session.state = structuredClone(session.turnSnapshot);
        session.selectedUid = null;
        pushLog(session, session.turnStartLog ?? []);
        return [{ events: [], view: viewOf(session) }];
      default:
        throw new Refusal(400, "unknown action");
    }
  }

  async function home(user: ActivityUser): Promise<Home> {
    const repo = new PgPlayerRepo(sql);
    await repo.load([user.id]);
    const player = repo.get(user.id);
    const battle = await current(player, user);
    return { player: describePlayer(user, player, rng, today()), battle: battle && viewOf(battle) };
  }

  async function act(
    user: ActivityUser,
    request: BattleRequest | ManageRequest,
  ): Promise<Home | BattleReply | ManageReply> {
    if (request.action === "home") return withLock(user.id, () => home(user));
    return withLock(user.id, async () => {
      const log = options.log();
      const repo = new PgPlayerRepo(sql);
      await repo.load([user.id]);
      const player = repo.get(user.id);
      if (isManageRequest(request)) {
        const done = manage(player, user, request, { rng, today: today(), log });
        await repo.save(player);
        await log.flush();
        return { player: describePlayer(user, player, rng, today()), ...done };
      }
      let session = await current(player, user);
      const events: GameEvent[] = [];
      let steps: BattleStep[];
      if (request.action === "start") {
        // Never throws away a battle in progress: the page offers to continue or forfeit it instead.
        if (session) return { battle: viewOf(session), steps: [], result: null };
        ({ session, steps } = await start(request, user, player, events, log));
      } else {
        if (!session || session.id !== request.battle) throw new Refusal(410, "This battle has ended.");
        steps = move(request, session, events);
      }
      for (const event of loggable(events))
        log.game("battle_event", { userId: user.id, battleId: session.id, ...event });
      const result = await settle(session, player, repo, log, request.action === "forfeit");
      await log.flush();
      return { battle: viewOf(session), steps, result };
    });
  }

  return { home: (user: ActivityUser) => withLock(user.id, () => home(user)), act };
}
