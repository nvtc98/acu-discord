import { beforeEach, describe, expect, it } from "vitest";
import type { BattleView, DuelLobby, DuelReply } from "../src/activity/types";
import { createActivityHandler } from "../src/serverless/activity";
import type { Sql } from "../src/serverless/sql";
import { mulberry32 } from "../src/util/rng";
import { testSql } from "./serverless-helpers";

const ANN = "100000000000000001";
const BEN = "100000000000000002";
const EVE = "100000000000000003"; // not in the team
const DAN = "100000000000000004"; // in the team, not in the room

let sql: Sql;
let clock: number;
let handle: ReturnType<typeof createActivityHandler>;
beforeEach(async () => {
  sql = await testSql();
  clock = 1_000_000;
  handle = createActivityHandler({
    sql, clientId: "42", clientSecret: "shh", botToken: "bot", rng: mulberry32(3), now: () => clock,
    fetch: (async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/oauth2/token"))
        return Response.json({ access_token: new URLSearchParams(String(init?.body)).get("code") });
      if (url.endsWith("/applications/@me"))
        return Response.json({ team: { members: [ANN, BEN, DAN].map((id) => ({ user: { id } })) } });
      if (url.includes("/activity-instances/"))
        return url.endsWith("/applications/42/activity-instances/room")
          ? Response.json({ users: [ANN, BEN, EVE] })
          : Response.json({ message: "404: Not Found", code: 0 }, { status: 404 });
      const id = new Headers(init?.headers).get("authorization")!.replace("Bearer ", "");
      return Response.json({ id, username: `name-${id.at(-1)}`, global_name: null, avatar: null });
    }) as typeof fetch,
  });
});

const post = (body: object) => handle(new Request("https://bot.example/", { method: "POST", body: JSON.stringify(body) }));
async function join(id: string) {
  const { token, player } = await (await post({ code: id })).json();
  const send = (request: object) => post({ token, ...request });
  const ask = async <T = DuelReply>(request: object): Promise<T> => {
    const response = await send(request);
    if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
    return response.json();
  };
  return { player, send, ask, lobby: (action = "duel-lobby", more = {}) => ask<DuelLobby>({ action, instance: "room", ...more }) };
}
type Person = Awaited<ReturnType<typeof join>>;

/** Two people in a duel; `mover` is the one whose turn it is. */
async function duel() {
  const [ann, ben] = [await join(ANN), await join(BEN)];
  await ann.lobby("duel-challenge");
  const [{ id }] = (await ben.lobby()).challenges;
  expect((await ben.lobby("duel-accept", { duel: id })).playing).toBe(id);
  const watch = (who: Person, since = -1) => who.ask({ action: "duel-watch", duel: id, since });
  const annFirst = (await watch(ann)).battle.active === "bottom";
  return { id, ann, ben, watch, mover: annFirst ? ann : ben, other: annFirst ? ben : ann };
}
const playable = (view: BattleView) => view.me.hand.find((c) => c.lanes.length > 0);

describe("duels between people", () => {
  it("are hidden from, and refused to, everyone outside the team", async () => {
    const eve = await join(EVE);
    expect(eve.player.duels).toBe(false);
    for (const action of ["duel-lobby", "duel-challenge", "duel-accept", "duel-watch", "duel-end"])
      expect((await eve.send({ action, instance: "room", duel: "x", since: 0 })).status).toBe(403);
    expect((await join(ANN)).player.duels).toBe(true);
    expect(await sql("SELECT id FROM duels")).toEqual([]);
  });

  it("take Discord's word, not the page's, for who is in the room", async () => {
    expect((await (await join(DAN)).send({ action: "duel-challenge", instance: "room" })).status).toBe(403);
    expect((await (await join(ANN)).send({ action: "duel-challenge", instance: "elsewhere" })).status).toBe(403);
  });

  it("show a challenge to the others until it is withdrawn, or its maker is gone", async () => {
    const [ann, ben] = [await join(ANN), await join(BEN)];
    expect(await ann.lobby("duel-challenge")).toMatchObject({ waiting: true, playing: null, challenges: [] });
    await ann.lobby("duel-challenge"); // twice makes one
    const { challenges } = await ben.lobby();
    expect(challenges).toEqual([{ id: expect.any(String), name: "name-1", avatarUrl: null }]);
    expect((await ann.send({ action: "duel-accept", instance: "room", duel: challenges[0].id })).status).toBe(409);

    await sql("UPDATE duels SET seen_at = now() - interval '1 minute'");
    expect((await ben.lobby()).challenges).toEqual([]);
    expect((await ben.send({ action: "duel-accept", instance: "room", duel: challenges[0].id })).status).toBe(409);
    await ann.lobby(); // still there after all
    expect((await ben.lobby()).challenges).toHaveLength(1);
    expect(await ann.lobby("duel-cancel")).toMatchObject({ waiting: false });
    expect((await ben.lobby()).challenges).toEqual([]);
  });

  it("show each player the same table from their own side, and nothing of the other's hand", async () => {
    const { ann, ben, watch } = await duel();
    const [a, b] = [(await watch(ann)).battle, (await watch(ben)).battle];
    expect([a.active, b.active].sort()).toEqual(["bottom", "top"]);
    expect(a.opponent).toMatchObject({ name: "name-2", hand: b.me.hand.length, deck: b.me.deck });
    expect(b.opponent).toMatchObject({ name: "name-1", hand: a.me.hand.length, deck: a.me.deck });
    expect(JSON.stringify(a.opponent)).not.toContain(b.me.hand[0].def.name);
    expect(a).not.toHaveProperty("state");
  });

  it("play out to the end, each move reaching the other side once and mirrored", async () => {
    const { id, ann, ben, watch } = await duel();
    const versions = new Map<Person, number>([[ann, 1], [ben, 1]]);
    let turn = (await watch(ann)).battle.active === "bottom" ? ann : ben;
    let last: DuelReply | null = null;
    let plays = 0;
    for (let i = 0; i < 300 && !(last as DuelReply | null)?.result; i++) {
      const me: Person = turn;
      const foe = me === ann ? ben : ann;
      const { battle } = await watch(me, versions.get(me));
      const card = playable(battle);
      const since = versions.get(me)!;
      const reply: DuelReply = await me.ask(
        card
          ? { action: "duel-play", duel: id, since, uid: card.uid, lane: card.lanes[0] }
          : { action: "duel-end", duel: id, since },
      );
      last = reply;
      expect(reply.steps).toHaveLength(1);
      expect(reply.version).toBe(since + 1);
      const seen = await watch(foe, versions.get(foe));
      expect(seen.steps).toHaveLength(1);
      expect(seen.battle.lanes.map((l) => l.map((c) => c?.uid))).toEqual(
        reply.battle.lanes.map((l) => l.map((c) => c?.uid).reverse()),
      );
      expect(seen.battle.balance).toBe(seen.battle.total - reply.battle.balance);
      if (card) {
        plays++;
        expect(seen.steps[0].events.find((e) => e.type === "played")).toMatchObject({ seat: "top", uid: card.uid });
      }
      for (const e of seen.steps[0].events) if (e.type === "drew") expect(e.seat).toBe("bottom");
      expect((await watch(foe, seen.version)).steps).toEqual([]);
      versions.set(me, reply.version).set(foe, seen.version);
      if (reply.battle.active === "top") turn = foe;
    }
    expect(plays).toBeGreaterThan(3);
    const results = [(await watch(ann)).result!.outcome, (await watch(ben)).result!.outcome];
    expect(results[0] === "draw" ? ["draw", "draw"] : ["lost", "won"]).toEqual([...results].sort());
    // Neither gold nor the record against the bot changes.
    expect(await sql("SELECT id FROM players")).toEqual([]);
    const { playing, won, lost } = await ann.lobby();
    expect(playing).toBeNull();
    expect([won, lost]).toEqual(results[0] === "won" ? [1, 0] : results[0] === "lost" ? [0, 1] : [0, 0]);
    expect((await ann.send({ action: "duel-end", duel: id, since: 0 })).status).toBe(410);
    expect(await sql("SELECT type FROM logs WHERE type LIKE 'duel%' ORDER BY id")).toEqual([{ type: "duel_started" }, { type: "duel_ended" }]);
  }, 60_000);

  it("refuse moves out of turn, against the rules, or by a stranger", async () => {
    const { id, mover, other, watch } = await duel();
    const before = await watch(mover);
    expect((await other.send({ action: "duel-end", duel: id, since: 1 })).status).toBe(409);
    expect((await mover.send({ action: "duel-play", duel: id, since: 1, uid: 999, lane: 0 })).status).toBe(409);
    expect((await mover.send({ action: "duel-reset", duel: id, since: 1 })).status).toBe(400);
    expect((await (await join(DAN)).send({ action: "duel-watch", duel: id, since: 1 })).status).toBe(410);
    expect(await watch(mover)).toEqual(before);
  });

  it("let only one of two moves sent at once through", async () => {
    const { id, mover, watch } = await duel();
    const end = () => mover.send({ action: "duel-end", duel: id, since: 1 });
    const statuses = (await Promise.all([end(), end()])).map((r) => r.status);
    expect(statuses.sort()).toEqual([200, 409]);
    expect((await watch(mover)).version).toBe(2);
  });

  it("pass the turn when time is up, and end the duel the second time in a row", async () => {
    const { id, mover, other, watch } = await duel();
    clock += 61_000;
    expect((await watch(mover, 1)).left).toBe(0);
    expect((await watch(other, 1)).version).toBe(1); // the seconds of grace
    clock += 6_000;
    const passed = await watch(other, 1);
    expect(passed).toMatchObject({ left: 60_000, version: 2, battle: { active: "bottom" } });
    expect(passed.steps).toHaveLength(1);
    // A move made too late is refused, and does not undo the passing.
    expect((await mover.send({ action: "duel-end", duel: id, since: 1 })).status).toBe(409);
    await other.ask({ action: "duel-end", duel: id, since: 2 });
    clock += 67_000;
    expect((await watch(other, 3)).result).toEqual({ outcome: "won", coins: 0 });
    expect((await watch(mover, 1)).result).toEqual({ outcome: "lost", coins: 0 });
  });

  it("end when a player gives up, even on the other's turn", async () => {
    const { id, mover, other, watch } = await duel();
    expect((await other.ask({ action: "duel-forfeit", duel: id, since: 1 })).result!.outcome).toBe("lost");
    const seen = await watch(mover, 1);
    expect(seen.result!.outcome).toBe("won");
    expect(seen.steps[0].events).toEqual([{ type: "game_over", winner: "bottom", reason: "forfeit" }]);
  });

  it("are dropped without a winner once both players are long gone", async () => {
    const { ann } = await duel();
    clock += 3_600_000;
    expect(await ann.lobby()).toMatchObject({ playing: null, won: 0, lost: 0 });
    expect(await ann.lobby("duel-challenge")).toMatchObject({ waiting: true });
  });
});
