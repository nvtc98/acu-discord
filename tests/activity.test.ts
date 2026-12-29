import { describe, expect, it } from "vitest";
import { CARD_INDEX, CARDS, COLLECTIBLE_CARDS } from "../src/data/cards";
import { entryPointCommands } from "../src/discord/entry-point";
import { grantCard, type Player } from "../src/game/player";
import { createActivityHandler } from "../src/serverless/activity";
import { PgPlayerRepo } from "../src/serverless/pg-repo";
import { acquireUserLock, loadSession, saveSession } from "../src/serverless/stores";
import type { StoryChat } from "../src/serverless/activity-battle";
import { readToken } from "../src/serverless/activity-token";
import { COLLECTIBLE_CARD_INDEX } from "../src/data/cards";
import type { CardDef, GameEvent, GameState, Seat } from "../src/engine/types";
import { newBattle } from "../src/game/battle";
import { ensureStory } from "../src/story/engine";
import { mulberry32 } from "../src/util/rng";
import type { BattleReply, BattleView, ManageReply } from "../src/activity/types";
import { deckOf, def, emptyGame, give, instance, setLane } from "./engine-helpers";
import { testSql } from "./serverless-helpers";

const USER = "123456789012345678";
let OWNER = USER;

/** Discord's side of the sign-in: only the code "good" is worth a token. */
function fakeDiscord(calls: { url: string; init?: RequestInit }[] = []): typeof fetch {
  return async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith("/oauth2/token"))
      return new URLSearchParams(String(init?.body)).get("code") === "good"
        ? Response.json({ access_token: "user-token" })
        : Response.json({ error: "invalid_grant" }, { status: 400 });
    if (url.endsWith("/applications/@me")) return Response.json({ owner: { id: OWNER } });
    return Response.json({ id: USER, username: "chuong", global_name: "Chuong", avatar: "abc" });
  };
}

const post = (body: string) =>
  new Request("https://bot.example/api/activity", { method: "POST", body });

/** What the bot was asked to say in the player's DM. */
const said: { lines?: readonly string[]; scene?: string; old?: string | null }[] = [];
const chat: StoryChat = {
  lesson: async (_id, lines) => void said.push({ lines }),
  scene: async (_user, p) => void said.push({ scene: p.story!.node, old: p.story!.liveMessageId }),
};

async function setup(fetchImpl = fakeDiscord()) {
  said.length = 0;
  const sql = await testSql();
  const handle = createActivityHandler({ sql, clientId: "42", clientSecret: "shh", botToken: "bot", rng: mulberry32(7), lockWaitMs: 50, fetch: fetchImpl, chat });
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
    const data = JSON.parse(text).player;
    expect(data).toMatchObject({
      name: "Chuong",
      avatarUrl: `https://cdn.discordapp.com/avatars/${USER}/abc.png?size=128`,
      started: true,
      coins: 70,
      owned: 3,
      collectible: COLLECTIBLE_CARDS.length,
      borrowed: 13,
    });
    expect(data.deck.map((c: { def: { name: string } }) => c.def.name).sort()).toEqual(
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
    const data = (await (await handle(post(JSON.stringify({ code: "good" })))).json()).player;
    expect(data).toMatchObject({ started: false, deck: [], owned: 0 });
    expect(await sql("SELECT id FROM players")).toEqual([]);
  });

  it("refuses a code Discord does not accept", async () => {
    const { handle } = await setup();
    expect((await handle(post(JSON.stringify({ code: "forged" })))).status).toBe(401);
  });

  it("refuses a forged or altered session", async () => {
    const { handle } = await setup();
    const { token } = await (await handle(post(JSON.stringify({ code: "good" })))).json();
    const [payload, signature] = token.split(".");
    const other = Buffer.from(Buffer.from(payload, "base64url").toString().replace(USER, "999999999999999999")).toString("base64url");
    for (const bad of [`${other}.${signature}`, `${payload}.`, "x", 5, null])
      expect((await handle(post(JSON.stringify({ token: bad, action: "home" })))).status).toBe(401);
    expect(readToken("shh", token, Date.now() + 13 * 3600_000)).toBeNull();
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

/** Signs in and returns a way to send moves. */
async function player(prepare?: (p: Player) => void) {
  const { sql, handle } = await setup();
  const read = async () => {
    const repo = new PgPlayerRepo(sql);
    await repo.load([USER]);
    return { repo, player: repo.get(USER) };
  };
  if (prepare) {
    const { repo, player } = await read();
    prepare(player);
    await repo.save(player);
  }
  const { token, ...home } = await (await handle(post(JSON.stringify({ code: "good" })))).json();
  const send = (request: object) => handle(post(JSON.stringify({ token, ...request })));
  const ask = async (request: object): Promise<BattleReply> => {
    const response = await send(request);
    if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
    return response.json();
  };
  return { sql, home, send, ask, player: async () => (await read()).player };
}

describe("battles in the Activity", () => {
  const atDuel = (p: Player) => {
    ensureStory(p, { cards: COLLECTIBLE_CARDS, cardIndex: COLLECTIBLE_CARD_INDEX, rng: Math.random });
    p.story!.node = "cave_battle";
  };
  const playable = (view: BattleView) => view.me.hand.find((c) => c.lanes.length > 0);

  /** Plays the first card that fits, then ends the turn, until someone wins. */
  async function playOut(ask: (r: object) => Promise<BattleReply>, reply: BattleReply) {
    for (let i = 0; i < 200 && !reply.result; i++) {
      const card = playable(reply.battle);
      reply = await ask(
        card
          ? { action: "play", battle: reply.battle.id, uid: card.uid, lane: card.lanes[0] }
          : { action: "end", battle: reply.battle.id },
      );
    }
    return reply;
  }

  it("plays a practice battle to its end and pays out once", async () => {
    const { ask, send, sql, player: read } = await player();
    const started = await ask({ action: "start", mode: "practice", difficulty: "easy" });
    expect(started.battle.active).toBe("bottom");
    const last = await playOut(ask, started);
    expect(last.result).not.toBeNull();
    expect(await loadSession(sql, USER)).toBeNull();
    const after = await read();
    expect(after.coins).toBe(last.result!.coins);
    expect(after.wins + after.losses).toBe(last.result!.outcome === "draw" ? 0 : 1);
    expect((await send({ action: "end", battle: last.battle.id })).status).toBe(410);
    expect((await read()).coins).toBe(after.coins);
  });

  it("never shows the enemy's hand, draws or either deck", async () => {
    const { ask } = await player();
    let reply = await ask({ action: "start", mode: "practice", difficulty: "normal" });
    for (let i = 0; i < 3 && !reply.result; i++) {
      for (const step of reply.steps)
        for (const event of step.events)
          if (event.type === "drew" || event.type === "burned") expect(event.seat).toBe("bottom");
      expect(reply.battle.opponent.hand).toEqual(expect.any(Number));
      expect(reply.battle.opponent.deck).toEqual(expect.any(Number));
      expect(reply.battle.me.deck).toEqual(expect.any(Number));
      expect(reply.battle).not.toHaveProperty("state");
      reply = await ask({ action: "end", battle: reply.battle.id });
    }
  });

  describe("the enemy's abilities", () => {
    const card = (id: string): CardDef => CARD_INDEX.get(id)!;
    const secrets = (kind: string) => Array.from({ length: 3 }, (_, i) => def(`secret ${kind} ${i}`, 6 + i, 3 + i));
    const isAbility = (e: GameEvent) => e.type === "ability";

    /**
     * Ends the player's turn in a battle where `seat` has `on` on the board, cards in hand and a deck.
     * Nobody can play a card for two turns, so all that happens comes from abilities.
     */
    async function endTurnWith(
      { ask, sql }: Awaited<ReturnType<typeof player>>,
      seat: Seat,
      on: CardDef | null,
      hand: CardDef[] = [],
    ) {
      const { session } = newBattle(
        { userId: USER, deck: [], opponentDeck: [], difficulty: "easy", variants: {}, first: "bottom" },
        mulberry32(1),
      );
      const state: GameState = (session.state = emptyGame("bottom", []));
      const total = state.bottomStartHP + state.topStartHP;
      // The seat is losing, which some abilities ask for.
      state.balance = seat === "top" ? total * 0.7 : total * 0.3;
      state.turnLock = 3;
      if (on) setLane(state, 0, [null, instance(on, seat), null]);
      for (const c of hand) give(state, seat, c);
      state.players[seat].deck = deckOf(secrets("deck"));
      await saveSession(sql, session);
      return ask({ action: "end", battle: session.id });
    }
    const texts = (reply: BattleReply, seat: Seat) =>
      reply.steps
        .flatMap((s) => s.events)
        .flatMap((e) => (e.type === "ability" && e.seat === seat ? [`${e.card.name} ${e.text}`] : []));

    it.each([
      ["chronos-eyes", "destroyed a card from its hand"],
      ["gentle-eyes", "reduced the cost of a card in its deck by 1"],
      ["watchers-eyes", "dug a card from the top of the deck"],
      ["numb-eyes", "destroyed a card from its deck"],
    ])("says what %s did without naming the card", async (id, text) => {
      const reply = await endTurnWith(await player(), "top", card(id), secrets("hand"));
      expect(texts(reply, "top")).toEqual([`${card(id).name} ${text}`]);
    });

    it("says nothing of an Ancient Eyes waiting in its hand", async () => {
      const reply = await endTurnWith(await player(), "top", null, [card("ancient-eyes")]);
      expect(reply.steps.length).toBeGreaterThan(1);
      expect(JSON.stringify(reply)).not.toContain("Ancient Eyes");
    });

    it("still names the cards in the player's own lines", async () => {
      const mine = await player();
      const line = async (id: string) =>
        texts(await endTurnWith(mine, "bottom", card(id), [card("ancient-eyes")]), "bottom").join("; ");
      expect(await line("chronos-eyes")).toContain("destroyed Ancient Eyes from its hand");
      expect(await line("gentle-eyes")).toMatch(/reduced the cost of SECRET DECK \d in your deck by 1/);
      expect(await line("watchers-eyes")).toMatch(/dug SECRET DECK \d from the top of the deck/);
      expect(await line("numb-eyes")).toMatch(/destroyed SECRET DECK \d from your deck/);
      expect(await line("numb-eyes")).toContain("Ancient Eyes grew cheaper while waiting in hand");
    });

    it("never names a hidden card, whichever card the enemy has on the board", async () => {
      const mine = await player();
      let abilities = 0;
      for (const on of CARDS) {
        const hand = [...secrets("hand"), card("ancient-eyes")];
        const reply = await endTurnWith(mine, "top", on, hand);
        for (const { events, view } of reply.steps) {
          abilities += events.filter(isAbility).length;
          // Only a card that came to the board, by a summon, is no longer hidden.
          const seen = new Set(view.lanes.flat().flatMap((c) => (c ? [c.def.name] : [])));
          const said = JSON.stringify(events);
          for (const { name } of [...hand, ...secrets("deck")])
            if (!seen.has(name)) expect(said, `${on.name} gives away ${name}`).not.toContain(name);
        }
      }
      expect(abilities).toBeGreaterThan(20);
    }, 60_000);
  });

  it("refuses a move the rules do not allow, and leaves the battle as it was", async () => {
    const { ask, send, sql } = await player();
    const { battle } = await ask({ action: "start", mode: "practice", difficulty: "easy" });
    const before = JSON.stringify((await loadSession(sql, USER))!.state);
    for (const move of [{ uid: 9999, lane: 0 }, { uid: battle.me.hand[0].uid, lane: 7 }])
      expect((await send({ action: "play", battle: battle.id, ...move })).status).toBe(409);
    expect((await send({ action: "cheat", battle: battle.id })).status).toBe(400);
    expect(JSON.stringify((await loadSession(sql, USER))!.state)).toBe(before);
  });

  it("undoes the turn's plays", async () => {
    const { ask } = await player();
    let reply = await ask({ action: "start", mode: "practice", difficulty: "easy" });
    while (!playable(reply.battle)) reply = await ask({ action: "end", battle: reply.battle.id });
    const before = reply.battle;
    const card = playable(before)!;
    const played = await ask({ action: "play", battle: before.id, uid: card.uid, lane: card.lanes[0] });
    expect(played.battle.canReset).toBe(true);
    const undone = await ask({ action: "reset", battle: before.id });
    expect(undone.battle).toEqual(before);
  });

  it("offers a battle in progress again instead of dropping it", async () => {
    const { ask, send } = await player();
    const { battle } = await ask({ action: "start", mode: "practice", difficulty: "easy" });
    expect((await ask({ action: "start", mode: "practice", difficulty: "hard" })).battle.id).toBe(battle.id);
    expect((await (await send({ action: "home" })).json()).battle.id).toBe(battle.id);
  });

  it("fights the story's duel and moves the story on", async () => {
    const { ask, home, player: read } = await player(atDuel);
    expect(home.player.duel).toBe("SPD");
    const started = await ask({ action: "start", mode: "story" });
    // SPD moves first, so its turn is there to be played back.
    expect(started.steps.length).toBeGreaterThan(1);
    expect((await read()).story!.battle).not.toBeNull();
    const last = await playOut(ask, started);
    expect((await read()).story!.node).toBe(last.result!.outcome === "won" ? "victory_praise" : "cave_loss");
  });

  it("goes on in the chat when the duel ends, letting the new scene's buttons work", async () => {
    const { ask, player: read } = await player((p) => {
      atDuel(p);
      p.story!.liveMessageId = "invite";
    });
    const { battle } = await ask({ action: "start", mode: "story" });
    said.length = 0;
    await ask({ action: "forfeit", battle: battle.id });
    expect(said).toEqual([{ scene: "cave_loss", old: "invite" }]);
    expect((await read()).story).toMatchObject({ node: "cave_loss", liveMessageId: null });
  });

  it("teaches the first duel once, in the game and in the chat", async () => {
    const { ask, player: read } = await player(atDuel);
    const lessons = (reply: BattleReply) => reply.steps.flatMap((s) => s.say ?? []);
    const started = await ask({ action: "start", mode: "story" });
    expect(lessons(started)[0]).toContain("I shall teach thee");
    expect(started.steps[1].say).toBeDefined(); // the board is explained before SPD moves
    expect(started.steps.at(-1)!.say!.join()).toContain("Now it is thy move");
    expect(said.flatMap((m) => m.lines ?? [])).toEqual(lessons(started));

    const ended = await ask({ action: "end", battle: started.battle.id });
    expect(ended.steps[0].say).toHaveLength(1);
    expect(lessons(ended)).toHaveLength(1);
    const again = await ask({ action: "end", battle: started.battle.id });
    expect(lessons(again)).toEqual([]);
    expect((await read()).story!.tutorial).toMatchObject({ goal: true, play: true, endTurn: true });
  });

  it("teaches nothing in practice or once the duel has been won", async () => {
    const practice = await player();
    await practice.ask({ action: "start", mode: "practice", difficulty: "easy" });
    const won = await player((p) => {
      atDuel(p);
      p.story!.caveWon = true;
    });
    expect((await won.ask({ action: "start", mode: "story" })).steps.some((s) => s.say)).toBe(false);
    expect(said).toEqual([]);
  });

  it("finishes an enemy turn that the chat left half done", async () => {
    const { sql, send } = await player();
    const { session } = newBattle(
      { userId: USER, deck: COLLECTIBLE_CARDS.slice(0, 16), opponentDeck: COLLECTIBLE_CARDS.slice(0, 16), difficulty: "easy", variants: {}, first: "top" },
      mulberry32(1),
    );
    await saveSession(sql, session);
    expect((await (await send({ action: "home" })).json()).battle.active).toBe("bottom");
    expect((await loadSession(sql, USER))!.state.active).toBe("bottom");
  });

  it("keeps practice for the owner, and the duel for its place in the story", async () => {
    OWNER = "555555555555555555";
    try {
      const { home, send } = await player();
      expect(home.player).toMatchObject({ practice: false, duel: null });
      expect((await send({ action: "start", mode: "practice", difficulty: "easy" })).status).toBe(403);
      expect((await send({ action: "start", mode: "story" })).status).toBe(409);
    } finally {
      OWNER = USER;
    }
  });

  it("waits its turn while the chat is handling the same player", async () => {
    const { send, sql } = await player();
    await acquireUserLock(sql, USER, 60);
    expect((await send({ action: "start", mode: "practice", difficulty: "easy" })).status).toBe(409);
  });
});

describe("the Activity between battles", () => {
  const started = (coins = 0, cards = 0) => (p: Player) => {
    ensureStory(p, { cards: COLLECTIBLE_CARDS, cardIndex: COLLECTIBLE_CARD_INDEX, rng: Math.random });
    p.story!.starterClaimed = true;
    p.coins = coins;
    for (const card of COLLECTIBLE_CARDS.slice(0, cards)) grantCard(p, card);
  };
  const first = COLLECTIBLE_CARDS[0];

  it("gives the daily pack once a day", async () => {
    const { home, send, player: stored } = await player(started());
    expect(home.player.daily).toBe("ready");
    const reply: ManageReply = await (await send({ action: "daily" })).json();
    expect(reply.granted).toHaveLength(3);
    expect(reply.storyMoved).toBe(false);
    expect(reply.player).toMatchObject({ daily: "claimed", coins: 20, owned: 3 });
    expect((await send({ action: "daily" })).status).toBe(409);
    expect(await stored()).toMatchObject({ coins: 20 });
    expect(Object.keys((await stored()).cards)).toHaveLength(3);
  });

  it("moves on a story that waits for the daily pack", async () => {
    const { send, player: stored } = await player((p) => {
      started()(p);
      Object.assign(p.story!, { node: "victory_roster", awaitingDaily: true });
    });
    expect(await (await send({ action: "daily" })).json()).toMatchObject({ storyMoved: true });
    expect((await stored()).story).toMatchObject({ node: "victory_daily_done", awaitingDaily: false });
    expect(said).toMatchObject([{ scene: "victory_daily_done" }]);
  });

  it("keeps the daily pack closed, and stores nothing, before the story starts", async () => {
    const { home, send, sql } = await player();
    expect(home.player.daily).toBe("locked");
    expect((await send({ action: "daily" })).status).toBe(409);
    expect(await sql("SELECT id FROM players")).toEqual([]);
  });

  it("sells cards and variants for gold, and only while there is enough", async () => {
    const { send, player: stored } = await player(started(140, 1));
    expect((await send({ action: "buy-variant", card: first.id, variant: "red" })).status).toBe(200);
    expect((await send({ action: "buy-variant", card: first.id, variant: "red" })).status).toBe(409);
    expect((await stored()).cards[first.id]).toEqual({ variants: ["metal", "red"], active: "metal" });
    const bought: ManageReply = await (await send({ action: "buy-card" })).json();
    expect(bought.granted).toHaveLength(1);
    expect(bought.player.coins).toBe(0);
    expect((await send({ action: "buy-card" })).status).toBe(409);
  });

  it("shows a card in a variant the player owns, and in no other", async () => {
    const { send, player: stored } = await player((p) => {
      started(0, 1)(p);
      grantCard(p, first);
    });
    expect((await send({ action: "use-variant", card: first.id, variant: "blue" })).status).toBe(200);
    expect((await send({ action: "use-variant", card: first.id, variant: "red" })).status).toBe(409);
    expect((await stored()).cards[first.id].active).toBe("blue");
  });

  it("saves a deck of 16 different owned cards, and nothing else", async () => {
    const { send, player: stored } = await player(started(0, 18));
    const ids = COLLECTIBLE_CARDS.map((c) => c.id);
    const deck = ids.slice(2, 18);
    expect((await send({ action: "set-deck", cards: deck })).status).toBe(200);
    for (const cards of [ids.slice(0, 15), [...ids.slice(0, 15), ids[0]], [...ids.slice(0, 15), ids[30]], "x", [...ids.slice(0, 15), "constructor"]])
      expect((await send({ action: "set-deck", cards })).status).toBe(400);
    expect((await stored()).deck).toEqual(deck);
  });

  it("refuses cards and actions it does not know", async () => {
    const { send } = await player(started(500, 1));
    expect((await send({ action: "buy-variant", card: "nope", variant: "red" })).status).toBe(400);
    expect((await send({ action: "buy-variant", card: first.id, variant: "gold" })).status).toBe(409);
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
