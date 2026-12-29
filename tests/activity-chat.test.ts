import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { COLLECTIBLE_CARDS, COLLECTIBLE_CARD_INDEX } from "../src/data/cards";
import { resetLiveGateMessages, setStorySleep } from "../src/discord/commands/story";
import { createPlayer } from "../src/game/player";
import { createStoryChat } from "../src/serverless/activity-chat";
import { loadLiveGate } from "../src/serverless/stores";
import { ensureStory } from "../src/story/engine";
import { testSql } from "./serverless-helpers";

const APP = "823859055796944907";
const USER = "111111111111111111";
const DM = "222222222222222222";

beforeEach(() => setStorySleep(async () => {}));
afterEach(() => {
  setStorySleep();
  resetLiveGateMessages();
});

async function setup(closed = false) {
  const calls: { method: string; path: string; body: any }[] = [];
  let id = 900000000000000000n;
  const json = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
  const makeRequest = async (url: string, init: any) => {
    const path = new URL(url).pathname.replace("/api/v10", "");
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    calls.push({ method: init.method, path, body });
    if (path === "/users/@me/channels")
      return closed
        ? json({ code: 50007, message: "Cannot send messages to this user" }, 403)
        : json({ id: DM, type: 1, recipients: [{ id: USER, username: "u", discriminator: "0", avatar: null }] });
    if (path.endsWith("/typing")) return new Response(null, { status: 204 });
    return json({
      id: String(++id), channel_id: DM, author: { id: APP, username: "bot", discriminator: "0", bot: true, avatar: null },
      content: body?.content ?? "", components: body?.components ?? [], embeds: [], attachments: [], mentions: [],
      mention_roles: [], timestamp: new Date().toISOString(), type: 0,
    });
  };
  const sql = await testSql();
  const chat = createStoryChat({
    sql, token: "test.token.value", applicationId: APP, timezone: "Asia/Ho_Chi_Minh", rest: { makeRequest: makeRequest as never },
  });
  const player = createPlayer(USER);
  ensureStory(player, { cards: COLLECTIBLE_CARDS, cardIndex: COLLECTIBLE_CARD_INDEX, rng: Math.random });
  Object.assign(player.story!, { node: "cave_loss", liveMessageId: "800000000000000000" });
  const sent = () => calls.filter((c) => c.method === "POST" && c.path === `/channels/${DM}/messages`).map((c) => c.body);
  return { sql, chat, player, calls, sent };
}

describe("the story's chat, reached from the Activity", () => {
  it("sends the new scene, and takes the button off the invitation", async () => {
    const { sql, chat, player, calls, sent } = await setup();
    await chat.scene({ id: USER, username: "u" }, player);
    expect(sent().at(-1).components[0].components[0]).toMatchObject({ label: "Try again", custom_id: "story:cave_loss:c:0" });
    expect(calls.find((c) => c.method === "PATCH")).toMatchObject({
      path: `/channels/${DM}/messages/800000000000000000`,
      body: { components: [] },
    });
    // Known to the bot, so that the next /story can take these buttons off.
    expect(await loadLiveGate(sql, USER)).toMatch(/^9000/);
    // The copy it was given may be out of date by now.
    expect(await sql("SELECT id FROM players")).toEqual([]);
  });

  it("sends the lessons in order", async () => {
    const { chat, sent } = await setup();
    await chat.lesson(USER, ["one", "two"]);
    expect(sent().map((m) => m.content)).toEqual(["one", "two"]);
  });

  it("stays quiet when the player's DMs are closed", async () => {
    const { chat, player, sent } = await setup(true);
    await chat.scene({ id: USER, username: "u" }, player);
    await chat.lesson(USER, ["one"]);
    expect(sent()).toEqual([]);
  });
});
