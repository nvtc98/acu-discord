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
import type { BattlePhase, Session } from "../discord/battle-session";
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
import { TUTORIAL_INTRO_LINE, tutorialLineFor } from "../story/tutorial";
import type { Rng } from "../util/rng";
import { dailyState, isManageRequest, manage } from "./activity-player";
import { mayDuel, type ActivityUser } from "./activity-token";
import { PgPlayerRepo } from "./pg-repo";
import { Refusal } from "./refusal";
import type { Sql } from "./sql";
import { acquireUserLock, deleteSession, loadSession, saveSession } from "./stores";

/** The player's DM with the bot, where the story is told. */
export interface StoryChat {
  /** What the stranger teaches during the first duel. */
  lesson(userId: string, lines: readonly string[]): Promise<void>;
  /** The scene the player's story is in now. */
  scene(user: { id: string; username: string }, player: Player): Promise<void>;
}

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
    duels: mayDuel(user),
  };
}

const atCaveDuel = (player: Player): boolean => player.story?.node === "cave_battle";

/** What of a battle its view is made from. */
type Viewed = Pick<Session, "id" | "state" | "variants" | "opponentName" | "opponentPortrait" | "turnSnapshot"> & {
  origin: BattleView["origin"];
  opponentAvatarUrl?: string | null;
  foeVariants?: Session["variants"];
};

export function viewOf(session: Viewed, state: GameState = session.state): BattleView {
  const { bottom, top } = state.players;
  const mine = state.active === "bottom" && !state.winner;
  const card = (c: CardInstance, now: Pick<CardView, "cost" | "power" | "lanes">): CardView => ({
    uid: c.uid,
    owner: c.owner,
    def: c.def,
    variant: (c.owner === "bottom" ? session.variants : session.foeVariants)?.[c.def.id] || DEFAULT_VARIANT,
    ...now,
  });
  return {
    id: session.id,
    origin: session.origin,
    opponent: {
      name: session.opponentName ?? "The Enemy",
      portrait: session.opponentPortrait,
      avatarUrl: session.opponentAvatarUrl ?? null,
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
export const visible = (events: readonly GameEvent[]): GameEvent[] =>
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
  chat?: StoryChat;
  /** Keeps the function alive for work that outlasts the response. */
  waitUntil?(work: Promise<unknown>): void;
}) {
  const { sql, chat } = options;
  const today = () => todayKey(new Date(), options.timezone);
  const rng = options.rng ?? Math.random;

  /** Says something in the chat without keeping the page waiting. A failure there never spoils a move. */
  function tell(message: (chat: StoryChat) => Promise<void>): void {
    if (!chat) return;
    const work = message(chat).catch((error) => console.error("Could not go on in the chat:", error));
    options.waitUntil?.(work);
  }

  /** Tells the player's new scene in the chat. Call before saving the player. */
  function continueStory(user: ActivityUser, player: Player): void {
    const told = structuredClone(player);
    tell((chat) => chat.scene({ id: user.id, username: user.name }, told));
    // The new scene's buttons get an id only later. Until then none is known, which lets any button of
    // this scene work; the message that holds the old ones is still named in `told`.
    if (player.story) player.story.liveMessageId = null;
  }

  /** What the stranger teaches at this moment of the first duel, if anything. Also said in the chat. */
  function teach(session: Session, player: Player, phase: BattlePhase): string[] | undefined {
    if (session.origin !== "story" || !player.story || player.story.caveWon) return undefined;
    player.story.tutorial ??= {};
    const lines = tutorialLineFor({ phase, session }, player);
    if (!lines) return undefined;
    if (phase === "battle-start") lines.unshift(TUTORIAL_INTRO_LINE);
    tell((chat) => chat.lesson(player.id, lines));
    return lines;
  }

  /** The enemy's turn, with the lesson that follows it once the player can move. */
  function enemyTurnTaught(session: Session, player: Player, events: GameEvent[]): BattleStep[] {
    const steps = enemyTurn(session, events);
    if (session.state.winner) return steps;
    const say = teach(session, player, "after-enemy-turn");
    return say ? [...steps, { events: [], view: viewOf(session), say }] : steps;
  }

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
    const saved = atCaveDuel(player) ? player.story!.battle : null;
    const session =
      live && !live.state.winner
        ? live
        : saved && !saved.state.winner
          ? resumeStoryBattle(saved, player, user.avatarUrl)
          : null;
    if (!session) return null;
    // The chat could be cut short during the enemy's turn. Nobody else would finish it.
    const cutShort = session.state.active === "top";
    if (cutShort) enemyTurn(session, []);
    if (session.state.winner) return null;
    // Stored at once, so the id the page is given stays valid.
    if (cutShort || session !== live) await saveSession(sql, session);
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
    user: ActivityUser,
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
      // The story knows only wins and losses.
      const moved = resolveStoryBattle(player, outcome === "won" ? "won" : "lost", {
        rng,
        cards: COLLECTIBLE_CARDS,
        cardIndex: COLLECTIBLE_CARD_INDEX,
      });
      if (moved.ok) continueStory(user, player);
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
    const say = teach(session, player, "battle-start");
    const steps = [opening, ...(say ? [{ ...opening, say }] : [])];
    if (session.state.active === "top") steps.push(...enemyTurnTaught(session, player, events));
    return { session, steps };
  }

  function move(
    request: Exclude<BattleRequest, { action: "home" | "start" }>,
    session: Session,
    player: Player,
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
        const say = teach(session, player, "after-player-end-turn");
        const step = apply(endTurn(session.state, rng));
        pushLog(session, [...session.log, ...describeEvents(step.events, "bottom")]);
        return [say ? { ...step, say } : step, ...enemyTurnTaught(session, player, events)];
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
        if (done.storyMoved) continueStory(user, player);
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
        steps = move(request, session, player, events);
      }
      for (const event of loggable(events))
        log.game("battle_event", { userId: user.id, battleId: session.id, ...event });
      const result = await settle(session, user, player, repo, log, request.action === "forfeit");
      await log.flush();
      return { battle: viewOf(session), steps, result };
    });
  }

  return { home: (user: ActivityUser) => withLock(user.id, () => home(user)), act };
}
