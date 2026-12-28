import { generateKeyPairSync, sign } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPlayer } from "../src/game/player";
import { sessions, setBattleStepDelay } from "../src/discord/battle-session";
import { resetLiveGateMessages, setStorySleep } from "../src/discord/commands/story";
import { setFetchAvatar } from "../src/render/avatar";
import { COLLECTIBLE_CARDS, COLLECTIBLE_CARD_INDEX } from "../src/data/cards";
import { ensureStory } from "../src/story/engine";
import { GATE } from "../src/story/prologue";
import { createInteractionHandler } from "../src/serverless/handler";
import { PgPlayerRepo } from "../src/serverless/pg-repo";
import { acquireUserLock, loadSession } from "../src/serverless/stores";
import type { Sql } from "../src/serverless/sql";
import { testSql } from "./serverless-helpers";

const APP = "823859055796944907";
const USER = "111111111111111111";
const DM = "222222222222222222";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const publicHex = Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url").toString("hex");

interface Call {
  method: string;
  path: string;
  body: any;
}

/** Stands in for Discord's REST API and remembers every message it was asked to show. */
function fakeDiscord() {
  const calls: Call[] = [];
  let nextId = 900000000000000000n;
  const author = { id: APP, username: "bot", discriminator: "0", bot: true, avatar: null };
  const message = (body: any) => ({
    id: String(++nextId),
    channel_id: DM,
    author,
    content: body?.content ?? "",
    components: body?.components ?? [],
    embeds: body?.embeds ?? [],
    attachments: [],
    mentions: [],
    mention_roles: [],
    timestamp: new Date().toISOString(),
    type: 0,
  });
  const makeRequest = async (url: string, init: any) => {
    const path = new URL(url).pathname.replace("/api/v10", "");
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    calls.push({ method: init.method, path, body });
    const json = (value: unknown) =>
      new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
    if (path.endsWith("/callback") || path.endsWith("/typing") || init.method === "DELETE")
      return new Response(null, { status: 204 });
    if (path === "/users/@me/channels")
      return json({ id: DM, type: 1, recipients: [{ id: USER, username: "u", discriminator: "0", avatar: null }] });
    if (path === "/applications/@me")
      return json({ id: APP, name: "bot", owner: { id: USER, username: "u", discriminator: "0", avatar: null } });
    if (init.method === "GET" && path.endsWith("/messages")) return json([]);
    return json(message(body));
  };
  return { calls, makeRequest: makeRequest as never };
}

let sql: Sql;
let discord: ReturnType<typeof fakeDiscord>;
let interactionCount = 0n;
/** Discord ids carry the time they were made; the handler reads it to know how long it has left. */
const idMadeAt = (ms: number) =>
  String(((BigInt(ms) - 1420070400000n) << 22n) + ++interactionCount);

beforeEach(async () => {
  sql = await testSql();
  discord = fakeDiscord();
  setStorySleep(async () => {});
  setBattleStepDelay(0);
  setFetchAvatar(async () => null);
});
afterEach(() => {
  sessions.clear();
  resetLiveGateMessages();
  setStorySleep();
  setFetchAvatar();
});

function handler(extra: Partial<Parameters<typeof createInteractionHandler>[0]> = {}) {
  const background: Promise<unknown>[] = [];
  const handle = createInteractionHandler({
    sql,
    token: "test.token.value",
    publicKey: publicHex,
    timezone: "Asia/Ho_Chi_Minh",
    logContent: true,
    images: async () => null,
    rest: { makeRequest: discord.makeRequest },
    waitUntil: (p) => void background.push(p),
    lockWaitMs: 50,
    ...extra,
  });
  return { handle, settle: () => Promise.all(background) };
}

function signed(body: unknown, key = privateKey): Request {
  const raw = JSON.stringify(body);
  const timestamp = "1700000000";
  return new Request("https://bot.example/api/interactions", {
    method: "POST",
    body: raw,
    headers: {
      "x-signature-timestamp": timestamp,
      "x-signature-ed25519": sign(null, Buffer.from(timestamp + raw), key).toString("hex"),
    },
  });
}

const base = () => ({
  id: idMadeAt(Date.now()),
  application_id: APP,
  token: "tok",
  version: 1,
  context: 1,
  channel_id: DM,
  channel: { id: DM, type: 1, recipients: [] },
  user: { id: USER, username: "u", discriminator: "0", avatar: null },
  entitlements: [],
  authorizing_integration_owners: {},
});

const command = (name: string, options: unknown[] = []) => ({
  ...base(),
  type: 2,
  data: { id: "333333333333333333", name, type: 1, options },
});

const press = (customId: string, messageId: string, values?: string[]) => ({
  ...base(),
  type: 3,
  data: values
    ? { custom_id: customId, component_type: 3, values }
    : { custom_id: customId, component_type: 2 },
  message: {
    id: messageId,
    channel_id: DM,
    author: { id: APP, username: "bot", discriminator: "0", bot: true, avatar: null },
    content: "",
    attachments: [],
    embeds: [],
    components: [],
    mentions: [],
    mention_roles: [],
    timestamp: new Date().toISOString(),
    type: 0,
  },
});

/** Delivers one interaction to a fresh handler with empty process memory, as a new function instance would. */
async function send(body: unknown) {
  sessions.clear();
  resetLiveGateMessages();
  const { handle, settle } = handler();
  const response = await handle(signed(body));
  await settle();
  return response;
}

const errors = async () =>
  sql("SELECT data FROM logs WHERE type = 'error' AND NOT (data->>'error' LIKE 'benign%')");

const player = async () => {
  const repo = new PgPlayerRepo(sql);
  await repo.load([USER]);
  return repo.get(USER);
};

/** Every message payload shown to the player so far, newest last. */
const shown = () =>
  discord.calls
    .filter((c) => c.body && c.method !== "DELETE" && !c.path.endsWith("/typing"))
    .map((c) => (c.path.endsWith("/callback") ? c.body.data : c.body))
    .filter(Boolean);

const buttons = (payload: any): any[] => (payload.components ?? []).flatMap((r: any) => r.components);

describe("interactions endpoint", () => {
  it("rejects a bad signature", async () => {
    const other = generateKeyPairSync("ed25519").privateKey;
    const response = await handler().handle(signed({ type: 1 }, other));
    expect(response.status).toBe(401);
  });

  it("answers Discord's ping", async () => {
    const response = await handler().handle(signed({ type: 1 }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ type: 1 });
  });

  it("answers a command through the callback endpoint with 202", async () => {
    const response = await send(command("profile"));
    expect(response.status).toBe(202);
    const callback = discord.calls.find((c) => c.path.endsWith("/callback"))!;
    expect(callback.body.type).toBe(4);
    expect(await errors()).toEqual([]);
    const rows = await sql("SELECT type FROM logs ORDER BY id");
    expect(rows.map((r: any) => r.type)).toEqual(["interaction", "bot_response"]);
  });

  it("tells the player to wait while their previous request is still running", async () => {
    await acquireUserLock(sql, USER, 60);
    await send(command("profile"));
    const callback = discord.calls.find((c) => c.path.endsWith("/callback"))!;
    expect(callback.body.data.content).toMatch(/still/i);
  });

  it("releases the lock after each request", async () => {
    await send(command("profile"));
    expect(await acquireUserLock(sql, USER, 60)).not.toBeNull();
  });

  it("plays a practice battle across separate requests", async () => {
    await send(command("battle"));
    const first = await loadSession(sql, USER);
    expect(first).not.toBeNull();

    await send(press(`battle:${first!.id}:forfeit`, "900000000000000500"));
    expect(await errors()).toEqual([]);
    expect(await loadSession(sql, USER)).toBeNull();
    expect((await player()).losses).toBe(1);
  });

  it("keeps the story and its battle going across separate requests", async () => {
    await send(command("story"));
    const gate = shown().find((p) => buttons(p).some((b) => b.label === GATE.readyYes))!;
    const gateButton = buttons(gate).find((b) => b.label === GATE.readyYes);
    const [live] = await sql<{ message_id: string }>("SELECT message_id FROM live_gates WHERE user_id = $1", [USER]);
    await send(press(gateButton.custom_id, live.message_id));
    expect((await player()).story).not.toBeNull();

    // Jump to the cave duel, then resume it through /story.
    const repo = new PgPlayerRepo(sql);
    await repo.load([USER]);
    const p = repo.get(USER) ?? createPlayer(USER);
    p.story!.node = "cave_battle";
    p.story!.caveWon = true; // no tutorial waits in this walk
    await repo.save(p);
    await send(command("story"));
    const [gate2] = await sql<{ message_id: string }>("SELECT message_id FROM live_gates WHERE user_id = $1", [USER]);
    await send(press("story:gate:resume", gate2.message_id));
    const battle = await loadSession(sql, USER);
    expect(battle?.origin).toBe("story");

    await send(press(`battle:${battle!.id}:forfeit`, "900000000000000501"));
    expect(await errors()).toEqual([]);
    expect(await loadSession(sql, USER)).toBeNull();
    // The story-side end work ran: it needs the rebuilt onStoryEnd callback.
    expect((await player()).story!.node).toBe("cave_loss");
    expect(await sql("SELECT 1 FROM logs WHERE type = 'battle_ended' AND data->>'origin' = 'story'")).toHaveLength(1);
  });

  it("finishes the tutorial when Continue arrives in another request", async () => {
    const seed = new PgPlayerRepo(sql);
    await seed.load([USER]);
    const p = createPlayer(USER);
    await seed.save(p);
    await send(command("story"));
    const [gate] = await sql<{ message_id: string }>("SELECT message_id FROM live_gates WHERE user_id = $1", [USER]);
    await send(press("story:gate:begin", gate.message_id));
    await seed.load([USER]);
    const started = seed.get(USER);
    started.story!.node = "cave_battle";
    await seed.save(started);
    await send(command("story"));
    const [gate2] = await sql<{ message_id: string }>("SELECT message_id FROM live_gates WHERE user_id = $1", [USER]);

    // A fresh duel with the tutorial: this request parks on the Continue button.
    sessions.clear();
    resetLiveGateMessages();
    const first = handler();
    await first.handle(signed(press("story:gate:resume", gate2.message_id)));
    let finished = false;
    const whole = first.settle().then(() => (finished = true));
    const continueShown = () =>
      shown().filter((m) => buttons(m).some((b) => b.custom_id === "story:tut:continue")).length;
    while (continueShown() === 0) await new Promise((r) => setTimeout(r, 20));

    let pressed = 0;
    while (!finished) {
      if (continueShown() > pressed) {
        pressed = continueShown();
        const other = handler();
        await other.handle(signed(press("story:tut:continue", "900000000000000600")));
        await other.settle();
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    await whole;

    expect(pressed).toBeGreaterThan(0);
    expect(await errors()).toEqual([]);
    expect((await loadSession(sql, USER))?.origin).toBe("story");
  }, 30_000);

  it("reads back what the player typed in the DM", async () => {
    await send(command("profile"));
    const since = await sql<{ value: string }>("SELECT value FROM settings WHERE key = 'dm_sync_since'");
    expect(since).toHaveLength(1);
    expect(discord.calls.some((c) => c.method === "GET" && c.path === `/channels/${DM}/messages`)).toBe(true);
  });
});

describe("online status", () => {
  it("shows the bot online after a command and offline when the stay ends", async () => {
    const events: string[] = [];
    const { handle, settle } = handler({
      sleep: async () => {},
      connectPresence: async () => {
        events.push("online");
        return async () => void events.push("offline");
      },
    });

    await handle(signed(command("profile")));
    await settle();

    expect(events).toEqual(["online", "offline"]);
  });
});

describe("a cold start", () => {
  it("acknowledges at once when most of Discord's 3 seconds are already gone", async () => {
    let finishLoading!: () => void;
    const loading = new Promise<void>((resolve) => (finishLoading = resolve));
    const { handle, settle } = handler({ images: () => loading.then(() => null) });
    const started = Date.now();
    const response = handle(signed({ ...command("profile"), id: idMadeAt(started - 2000) }));
    await response;
    expect(Date.now() - started).toBeLessThan(1000);
    expect(discord.calls.find((c) => c.path.endsWith("/callback"))?.body.type).toBe(5);

    finishLoading();
    await settle();
    expect(discord.calls.some((c) => c.method === "PATCH" && c.body?.embeds?.length)).toBe(true);
  });

  it("still answers directly when there is time", async () => {
    const { handle, settle } = handler();
    await handle(signed(command("profile")));
    await settle();
    expect(discord.calls.find((c) => c.path.endsWith("/callback"))?.body.type).toBe(4);
  });
});

describe("inviting the player to the Activity", () => {
  const sendTo = async (body: unknown) => {
    sessions.clear();
    resetLiveGateMessages();
    const { handle, settle } = handler({ activity: true });
    await handle(signed(body));
    await settle();
  };
  const callback = () => discord.calls.find((c) => c.path.endsWith("/callback"))!.body;
  const invite = () =>
    shown().find((p) => buttons(p).some((b) => b.custom_id === "activity:open"));

  it("offers the game window for /battle, and still plays in chat on request", async () => {
    await sendTo(command("battle", [{ name: "difficulty", type: 3, value: "hard" }]));
    expect(await loadSession(sql, USER)).toBeNull();
    const classic = buttons(invite()).find((b) => b.custom_id !== "activity:open");

    await sendTo(press(classic.custom_id, "900000000000000500"));
    expect(await errors()).toEqual([]);
    expect((await loadSession(sql, USER))?.difficulty).toBe("hard");
  });

  it("opens the Activity on the press, without waiting for a busy player's lock", async () => {
    await acquireUserLock(sql, USER, 60);
    await sendTo(press("activity:open", "900000000000000500"));
    expect(callback().type).toBe(12);
    expect(await errors()).toEqual([]);
  });

  it("never defers the opening press, even when it arrives late", async () => {
    await sendTo({ ...press("activity:open", "900000000000000500"), id: idMadeAt(Date.now() - 2000) });
    expect(discord.calls.filter((c) => c.path.endsWith("/callback")).map((c) => c.body.type)).toEqual([12]);
  });

  it("offers the game window for the story's duel, which can still be fought in chat", async () => {
    const repo = new PgPlayerRepo(sql);
    await repo.load([USER]);
    const p = repo.get(USER);
    ensureStory(p, { cards: COLLECTIBLE_CARDS, cardIndex: COLLECTIBLE_CARD_INDEX, rng: Math.random });
    Object.assign(p.story!, { node: "cave_battle", caveWon: true });
    await repo.save(p);

    await sendTo(command("story"));
    const gate = shown().find((m) => buttons(m).some((b) => b.custom_id === "story:gate:resume"));
    const [gateLive] = await sql<{ message_id: string }>("SELECT message_id FROM live_gates WHERE user_id = $1", [USER]);
    await sendTo(press(buttons(gate)[0].custom_id, gateLive.message_id));
    expect(invite()).toBeDefined();
    expect(await loadSession(sql, USER)).toBeNull();

    const classic = buttons(invite()).find((b) => b.custom_id !== "activity:open");
    const inviteId = (await player()).story!.liveMessageId!;
    await sendTo(press(classic.custom_id, inviteId));
    expect(await errors()).toEqual([]);
    expect((await loadSession(sql, USER))?.origin).toBe("story");

    // An old invitation must not start a second duel.
    const before = (await loadSession(sql, USER))!.id;
    await sendTo(press(classic.custom_id, inviteId));
    expect((await loadSession(sql, USER))!.id).toBe(before);

    // Coming back to a duel in progress offers the game window again, and the chat goes on with the same duel.
    discord.calls.length = 0;
    await sendTo(command("story"));
    const again = shown().find((m) => buttons(m).some((b) => b.custom_id === "story:gate:resume"));
    const [live] = await sql<{ message_id: string }>("SELECT message_id FROM live_gates WHERE user_id = $1", [USER]);
    await sendTo(press(buttons(again)[0].custom_id, live.message_id));
    expect(invite()?.content).toContain("still going");
    const chat = buttons(invite()).find((b) => b.custom_id !== "activity:open");
    discord.calls.length = 0;
    await sendTo(press(chat.custom_id, (await player()).story!.liveMessageId!));
    expect(await errors()).toEqual([]);
    expect(invite()).toBeUndefined();
    expect(shown().some((m) => buttons(m).some((b) => b.custom_id.startsWith("battle:")))).toBe(true);
    expect((await loadSession(sql, USER))!.id).toBe(before);
  }, 30_000);
});
