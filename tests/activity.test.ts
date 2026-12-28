import { describe, expect, it } from "vitest";
import { COLLECTIBLE_CARDS } from "../src/data/cards";
import { entryPointCommands } from "../src/discord/entry-point";
import { grantCard } from "../src/game/player";
import { createActivityHandler } from "../src/serverless/activity";
import { PgPlayerRepo } from "../src/serverless/pg-repo";
import { testSql } from "./serverless-helpers";

const USER = "123456789012345678";

/** Discord's side of the sign-in: only the code "good" is worth a token. */
function fakeDiscord(calls: { url: string; init?: RequestInit }[] = []): typeof fetch {
  return async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith("/oauth2/token"))
      return new URLSearchParams(String(init?.body)).get("code") === "good"
        ? Response.json({ access_token: "user-token" })
        : Response.json({ error: "invalid_grant" }, { status: 400 });
    return Response.json({ id: USER, username: "chuong", global_name: "Chuong", avatar: "abc" });
  };
}

const post = (body: string) =>
  new Request("https://bot.example/api/activity", { method: "POST", body });

async function setup(fetchImpl = fakeDiscord()) {
  const sql = await testSql();
  const handle = createActivityHandler({ sql, clientId: "42", clientSecret: "shh", fetch: fetchImpl });
  return { sql, handle };
}

describe("the Activity's sign-in", () => {
  it("shows who is playing, with their real progress and deck", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const { sql, handle } = await setup(fakeDiscord(calls));
    const repo = new PgPlayerRepo(sql);
    await repo.load([USER]);
    const player = repo.get(USER);
    for (const card of COLLECTIBLE_CARDS.slice(0, 3)) grantCard(player, card);
    player.coins = 70;
    await repo.save(player);

    const response = await handle(post(JSON.stringify({ code: "good" })));
    expect(response.status).toBe(200);
    const text = await response.text();
    const data = JSON.parse(text);
    expect(data).toMatchObject({
      name: "Chuong",
      avatarUrl: `https://cdn.discordapp.com/avatars/${USER}/abc.png?size=128`,
      started: true,
      coins: 70,
      owned: 3,
      collectible: COLLECTIBLE_CARDS.length,
      borrowed: 13,
    });
    expect(data.deck.map((c: { name: string }) => c.name).sort()).toEqual(
      COLLECTIBLE_CARDS.slice(0, 3).map((c) => c.name).sort(),
    );
    expect(text).not.toContain("user-token");
    const form = new URLSearchParams(String(calls[0].init?.body));
    expect(Object.fromEntries(form)).toEqual({
      client_id: "42",
      client_secret: "shh",
      grant_type: "authorization_code",
      code: "good",
    });
  });

  it("does not create a record for someone who never played", async () => {
    const { sql, handle } = await setup();
    const data = await (await handle(post(JSON.stringify({ code: "good" })))).json();
    expect(data).toMatchObject({ started: false, deck: [], owned: 0 });
    expect(await sql("SELECT id FROM players")).toEqual([]);
  });

  it("refuses a code Discord does not accept", async () => {
    const { handle } = await setup();
    expect((await handle(post(JSON.stringify({ code: "forged" })))).status).toBe(401);
  });

  it.each(["", "null", "{}", '{"code":5}'])("refuses the malformed body %j", async (body) => {
    const { handle } = await setup();
    expect((await handle(post(body))).status).toBe(400);
  });

  it("reports Discord being down as a gateway error", async () => {
    const { handle } = await setup(async () => new Response("oops", { status: 503 }));
    expect((await handle(post(JSON.stringify({ code: "good" })))).status).toBe(502);
  });
});

describe("the Launch command when commands are re-registered", () => {
  it("is kept, and only it", () => {
    const launch = {
      id: "9", application_id: "42", version: "1", type: 4, name: "launch", description: "",
      handler: 2, integration_types: [0, 1], contexts: [0, 1, 2], name_localizations: null,
    };
    expect(entryPointCommands([{ id: "1", type: 1, name: "story" }, launch])).toEqual([
      { type: 4, name: "launch", description: "", handler: 2, integration_types: [0, 1], contexts: [0, 1, 2] },
    ]);
    expect(entryPointCommands([])).toEqual([]);
  });
});
