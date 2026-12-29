/**
 * Duels between two people in the same Activity. Kept apart from the battles against the bot: a duel
 * belongs to both players, so it has a row of its own, and each write only goes through if nobody else
 * wrote in between. Nothing here runs by itself: the turn's time limit is applied whenever either player asks.
 */
import { randomBytes } from "node:crypto";
import type { BattleStep, DuelLobby, DuelReply, DuelRequest } from "../activity/types";
import { CARD_INDEX, COLLECTIBLE_CARDS } from "../data/cards";
import type { VariantId } from "../data/variants";
import { canPlay, endTurn, forfeit, newGame, playCard, type Step } from "../engine/rules";
import { opponentOf, type GameEvent, type GameState, type LaneIndex, type Seat } from "../engine/types";
import { variantsOf } from "../game/battle";
import { resolveDeck } from "../game/deck";
import { mirrorEvent, mirrorState } from "../game/mirror";
import type { Logger } from "../log/logger";
import type { Rng } from "../util/rng";
import { viewOf, visible } from "./activity-battle";
import { mayDuel, type ActivityUser } from "./activity-token";
import { PgPlayerRepo } from "./pg-repo";
import { Refusal } from "./refusal";
import type { Sql } from "./sql";

const TURN_MS = 60_000;
/** Given on top without saying so: the other player's move takes a while to arrive and be shown. */
const GRACE_MS = 6_000;
/** This many turns in a row run out, and the player loses. */
const MISSES = 2;
/** After this long without a word from either player the duel is dropped, with no winner. */
const ABANDONED_MS = 30 * 60_000;
/** A challenge is only shown while the one who made it is still looking at the page. */
const CHALLENGE_SECONDS = 20;
/** Moves kept for a player who has not seen them yet; one further behind is just shown the board. */
const KEPT = 12;
const LANES: readonly LaneIndex[] = [0, 1, 2];

interface Side {
  name: string;
  avatarUrl: string | null;
  variants: Record<string, VariantId>;
  missed: number;
  /** The last version this player is known to have. */
  seen: number;
}

interface DuelData {
  sides: Record<Seat, Side>;
  state: GameState;
  /** The latest moves, as seen from the bottom. The last one led to the duel's present version. */
  moves: { version: number; events: GameEvent[]; state: GameState }[];
  /** When the running turn began, in epoch milliseconds. */
  turnBegan: number;
}

interface Row {
  id: string;
  instance: string;
  host: string;
  guest: string | null;
  status: "waiting" | "playing" | "over";
  version: number;
  data: DuelData | { host: Pick<Side, "name" | "avatarUrl"> };
}
type Duel = Row & { guest: string; data: DuelData };

const ENDED = new Refusal(410, "This duel has ended.");

export function createDuels(options: {
  sql: Sql;
  log: () => Logger;
  /** Asks Discord whether someone is in that running Activity. The page's word is not enough. */
  inInstance(instance: string, userId: string): Promise<boolean>;
  rng?: Rng;
  now?: () => number;
}) {
  const { sql } = options;
  const rng = options.rng ?? Math.random;
  const now = options.now ?? Date.now;

  /** The duel someone is in, or the challenge they made. */
  async function mine(userId: string): Promise<Row | null> {
    const [row] = await sql<Row>(
      "SELECT * FROM duels WHERE (host = $1 OR guest = $1) AND status <> 'over' ORDER BY status LIMIT 1", // 'playing' first
      [userId],
    );
    return row ?? null;
  }

  /** Writes the duel if it is still at the version it was read at. */
  async function store(duel: Duel, from: number): Promise<boolean> {
    const rows = await sql(
      `UPDATE duels SET guest = $3, status = $4, winner = $5, version = $6, data = $7::jsonb
       WHERE id = $1 AND version = $2 AND status <> 'over' RETURNING id`,
      [duel.id, from, duel.guest, duel.status, winnerId(duel), duel.version, JSON.stringify(duel.data)],
    );
    return rows.length > 0;
  }

  const winnerId = ({ host, guest, data }: Duel): string | null =>
    data.state.winner === "bottom" ? host : data.state.winner === "top" ? guest : data.state.winner;

  function advance(duel: Duel, { state, events }: Step): void {
    const { data } = duel;
    if (state.active !== data.state.active) data.turnBegan = now();
    data.state = state;
    duel.version++;
    data.moves.push({ version: duel.version, events, state });
    if (state.winner) duel.status = "over";
  }

  /** Ends a turn that ran out of time. Returns whether anything changed. */
  function applyClock(duel: Duel): boolean {
    const { data } = duel;
    const late = now() - data.turnBegan - TURN_MS - GRACE_MS;
    if (duel.status !== "playing" || late < 0) return false;
    if (late > ABANDONED_MS) {
      duel.status = "over";
      duel.version++;
      return true;
    }
    const { active } = data.state;
    const lost = ++data.sides[active].missed >= MISSES;
    advance(duel, lost ? forfeit(data.state, active) : endTurn(data.state, rng));
    return true;
  }

  function logEnd(log: Logger, duel: Duel): void {
    const { state } = duel.data;
    log.game("duel_ended", {
      duelId: duel.id,
      host: duel.host,
      guest: duel.guest,
      winner: winnerId(duel),
      wentFirst: state.first === "bottom" ? duel.host : duel.guest,
      reason: duel.data.moves.at(-1)?.events.flatMap((e) => (e.type === "game_over" ? [e.reason] : []))[0] ?? "abandoned",
      turns: state.turnsPlayed,
    });
  }

  /** What one player may see of the duel, with everything that happened after version `since`. */
  function replyFor(duel: Duel, seat: Seat, since: number): DuelReply {
    const { data } = duel;
    const mirrored = seat === "top";
    const foe = data.sides[opponentOf(seat)];
    const total = data.state.bottomStartHP + data.state.topStartHP;
    const view = (state: GameState) =>
      viewOf({
        id: duel.id,
        origin: "duel",
        state: mirrored ? mirrorState(state) : state,
        variants: data.sides[seat].variants,
        foeVariants: foe.variants,
        opponentName: foe.name,
        opponentPortrait: null,
        opponentAvatarUrl: foe.avatarUrl,
        turnSnapshot: null,
      });
    const unseen = data.moves.filter((m) => m.version > since);
    const steps: BattleStep[] =
      unseen[0]?.version === since + 1
        ? unseen.map((m) => ({
            events: visible(mirrored ? m.events.map((e) => mirrorEvent(e, total)) : m.events),
            view: view(m.state),
          }))
        : [];
    const battle = view(data.state);
    return {
      battle,
      steps,
      result: battle.winner && { outcome: battle.winner === "draw" ? "draw" : battle.winner === "bottom" ? "won" : "lost", coins: 0 },
      version: duel.version,
      left: Math.max(0, data.turnBegan + TURN_MS - now()),
    };
  }

  /** Reads the duel, lets `change` make a move, and stores it; starts over when the other player got in between. */
  async function withDuel(
    user: ActivityUser,
    id: string,
    since: number,
    change?: (duel: Duel, seat: Seat) => void,
  ): Promise<DuelReply> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const [row] = await sql<Row>("SELECT * FROM duels WHERE id = $1 AND $2 IN (host, guest)", [String(id), user.id]);
      if (!row || row.status === "waiting") throw ENDED;
      const duel = row as Duel;
      const from = duel.version;
      const seat: Seat = duel.host === user.id ? "bottom" : "top";
      const side = duel.data.sides[seat];
      let refusal: unknown;
      let changed = applyClock(duel);
      if (change)
        try {
          if (duel.status === "over") throw ENDED;
          change(duel, seat);
          side.missed = 0;
          changed = true;
        } catch (error) {
          refusal = error; // a turn that ran out is still stored
        }
      if (changed) {
        side.seen = Math.max(side.seen, Math.min(since, from));
        const seenByBoth = Math.min(duel.data.sides.bottom.seen, duel.data.sides.top.seen);
        duel.data.moves = duel.data.moves.filter((m) => m.version > seenByBoth).slice(-KEPT);
        if (!(await store(duel, from))) continue;
        if (duel.status === "over") {
          const log = options.log();
          logEnd(log, duel);
          await log.flush();
        }
      }
      if (refusal) throw refusal;
      if (duel.status === "over" && !duel.data.state.winner) throw ENDED;
      return replyFor(duel, seat, since);
    }
    throw new Refusal(409, "The table is busy. Try again.");
  }

  async function lobby(user: ActivityUser, instance: string): Promise<DuelLobby> {
    let own = await mine(user.id);
    if (own?.status === "playing") {
      const duel = own as Duel;
      // One that both left long ago should not stand in the way of a new one.
      if (now() - duel.data.turnBegan > TURN_MS + GRACE_MS + ABANDONED_MS) {
        await withDuel(user, duel.id, duel.version).catch((error) => {
          if (error !== ENDED) throw error;
        });
        own = null;
      }
    } else if (own && own.instance !== instance) {
      await cancel(user);
      own = null;
    } else if (own) {
      await sql("UPDATE duels SET seen_at = now() WHERE id = $1", [own.id]);
    }
    const open = await sql<Row>(
      `SELECT * FROM duels WHERE instance = $1 AND status = 'waiting' AND host <> $2
       AND seen_at > now() - make_interval(secs => $3) ORDER BY created_at LIMIT 20`,
      [instance, user.id, CHALLENGE_SECONDS],
    );
    const [record] = await sql<{ won: number; lost: number }>(
      `SELECT count(*) FILTER (WHERE winner = $1)::int AS won,
              count(*) FILTER (WHERE winner NOT IN ($1, 'draw'))::int AS lost
       FROM duels WHERE status = 'over' AND $1 IN (host, guest)`,
      [user.id],
    );
    return {
      playing: own?.status === "playing" ? own.id : null,
      waiting: own?.status === "waiting",
      challenges: open.map(({ id, data }) => ({ id, ...(data as { host: Side }).host })),
      ...record,
    };
  }

  const cancel = (user: ActivityUser) =>
    sql("DELETE FROM duels WHERE host = $1 AND status = 'waiting'", [user.id]);

  async function challenge(user: ActivityUser, instance: string): Promise<void> {
    const side = { host: { name: user.name, avatarUrl: user.avatarUrl } };
    if (await mine(user.id)) return;
    // Two presses at once make one challenge: the table allows a player only one that is not over.
    await sql(
      `INSERT INTO duels (id, instance, host, status, data) VALUES ($1, $2, $3, 'waiting', $4::jsonb) ON CONFLICT DO NOTHING`,
      [randomBytes(8).toString("hex"), instance, user.id, JSON.stringify(side)],
    );
  }

  async function accept(user: ActivityUser, instance: string, id: string): Promise<void> {
    if ((await mine(user.id))?.status === "playing") throw new Refusal(409, "You are already in a duel.");
    const [row] = await sql<Row>(
      `SELECT * FROM duels WHERE id = $1 AND instance = $2 AND status = 'waiting' AND host <> $3
       AND seen_at > now() - make_interval(secs => $4)`,
      [String(id), instance, user.id, CHALLENGE_SECONDS],
    );
    if (!row) throw new Refusal(409, "That challenge is no longer open.");

    const repo = new PgPlayerRepo(sql);
    await repo.load([row.host, user.id]);
    const seat = (playerId: string, who: Pick<Side, "name" | "avatarUrl">) => {
      const player = repo.get(playerId);
      const side: Side = { name: who.name, avatarUrl: who.avatarUrl, variants: variantsOf(player), missed: 0, seen: 0 };
      return { side, deck: resolveDeck(player, COLLECTIBLE_CARDS, CARD_INDEX, rng).cards };
    };
    const bottom = seat(row.host, (row.data as { host: Side }).host);
    const top = seat(user.id, user);
    const first: Seat = rng() < 0.5 ? "bottom" : "top";
    const { state } = newGame({ bottom: bottom.deck, top: top.deck }, first, rng);
    const duel: Duel = {
      ...row,
      guest: user.id,
      status: "playing",
      version: 1,
      data: { sides: { bottom: bottom.side, top: top.side }, state, moves: [], turnBegan: now() },
    };
    await cancel(user);
    if (!(await store(duel, row.version))) throw new Refusal(409, "That challenge is no longer open.");
    const log = options.log();
    log.game("duel_started", {
      duelId: duel.id,
      host: duel.host,
      guest: duel.guest,
      wentFirst: first === "bottom" ? duel.host : duel.guest,
      hostDeck: bottom.deck.map((c) => c.id),
      guestDeck: top.deck.map((c) => c.id),
    });
    await log.flush();
  }

  return async function act(user: ActivityUser, request: DuelRequest): Promise<DuelLobby | DuelReply> {
    if (!mayDuel(user)) throw new Refusal(403, "Duels between players are not open yet.");
    switch (request.action) {
      case "duel-lobby":
      case "duel-challenge":
      case "duel-cancel":
      case "duel-accept": {
        const instance = String(request.instance ?? "");
        if (!instance || !(await options.inInstance(instance, user.id)))
          throw new Refusal(403, "Discord does not see you in this Activity. Close it and open it again.");
        if (request.action === "duel-challenge") await challenge(user, instance);
        if (request.action === "duel-cancel") await cancel(user);
        if (request.action === "duel-accept") await accept(user, instance, request.duel);
        return lobby(user, instance);
      }
    }
    const since = Number.isInteger(request.since) ? request.since : -1;
    const onTurn = (move: (state: GameState) => Step) => (duel: Duel, seat: Seat) => {
      if (duel.data.state.active !== seat) throw new Refusal(409, "It is not your turn.");
      advance(duel, move(duel.data.state));
    };
    switch (request.action) {
      case "duel-watch":
        return withDuel(user, request.duel, since);
      case "duel-play": {
        const { uid, lane } = request;
        return withDuel(user, request.duel, since, onTurn((state) => {
          if (!LANES.includes(lane) || !canPlay(state, uid, lane).ok)
            throw new Refusal(409, "You can't play that card there right now.");
          return playCard(state, uid, lane, rng);
        }));
      }
      case "duel-end":
        return withDuel(user, request.duel, since, onTurn((state) => endTurn(state, rng)));
      case "duel-forfeit":
        return withDuel(user, request.duel, since, (duel, seat) => advance(duel, forfeit(duel.data.state, seat)));
      default:
        throw new Refusal(400, "unknown action");
    }
  };
}
