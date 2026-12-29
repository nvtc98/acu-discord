/**
 * The Activity on this computer, without Discord or the real database: `npm run dev:activity`.
 * Open http://127.0.0.1:3100 to play as the owner, `?as=duel` for the story's duel, `?as=new` for a new player.
 * For a duel between two people, open `?as=owner` and `?as=rival` in two windows.
 * ACTIVITY_PORT picks another port.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { COLLECTIBLE_CARDS, COLLECTIBLE_CARD_INDEX } from "../src/data/cards";
import { grantCard, type Player } from "../src/game/player";
import { createActivityHandler } from "../src/serverless/activity";
import { PgPlayerRepo } from "../src/serverless/pg-repo";
import { ensureStory } from "../src/story/engine";
import { testSql } from "../tests/serverless-helpers";
import { buildPageAssets, buildPageScript } from "./activity-page";

const PORT = Number(process.env.ACTIVITY_PORT ?? 3100);
const IDS: Record<string, string> = { owner: "100000000000000001", duel: "100000000000000002", new: "100000000000000003", rival: "100000000000000004" };
/** About what a move takes in production, so that waiting shows here too. */
const DELAY_MS = 250;

const sql = await testSql();
const repo = new PgPlayerRepo(sql);
for (const who of ["owner", "duel", "rival"]) {
  await repo.load([IDS[who]]);
  const player = repo.get(IDS[who]);
  // Cards with artwork, some twice so that other colours show up too.
  const drawn = COLLECTIBLE_CARDS.filter((card) => existsSync(`assets/cards/${card.id}.png`));
  for (const card of drawn) grantCard(player, card);
  for (const card of drawn.filter((_, i) => i % 3 === 0)) {
    grantCard(player, card);
    const owned = player.cards[card.id];
    owned.active = owned.variants.at(-1)!;
  }
  ensureStory(player, { cards: COLLECTIBLE_CARDS, cardIndex: COLLECTIBLE_CARD_INDEX, rng: Math.random });
  // Opens the daily pack; the gold is enough to try the shop.
  player.story!.starterClaimed = true;
  player.coins = 320;
  if (who === "duel") player.story!.node = "cave_battle";
  await repo.save(player);
}

/** Stands in for Discord: the sign-in code is simply who to be. */
const discord = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith("/oauth2/token"))
    return Response.json({ access_token: new URLSearchParams(String(init?.body)).get("code") });
  if (url.endsWith("/applications/@me")) return Response.json({ team: { members: [{ user: { id: IDS.owner } }, { user: { id: IDS.rival } }] } });
  if (url.includes("/activity-instances/")) return Response.json({ users: Object.values(IDS) });
  const who = new Headers(init?.headers).get("authorization")!.replace("Bearer ", "");
  return Response.json({ id: IDS[who] ?? IDS.new, username: who, global_name: who === "rival" ? "Rival" : "Dev player", avatar: null });
}) as typeof fetch;

/** There is no chat here, so what would be said there is printed. */
const chat = {
  lesson: async (_id: string, lines: readonly string[]) => lines.forEach((line) => console.log(`[chat] ${line}`)),
  scene: async (_user: object, player: Player) => console.log(`[chat] the story goes on at "${player.story?.node}"`),
};

const handle = createActivityHandler({ sql, clientId: "dev", clientSecret: "dev", botToken: "dev", fetch: discord, chat });
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".webp": "image/webp",
  ".ttf": "font/ttf",
};

if (!existsSync("public/activity/gen")) await buildPageAssets();

createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url!, "http://localhost");
    if (pathname === "/api/activity") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
      const answer = await handle(
        new Request("http://localhost/api/activity", { method: "POST", body: Buffer.concat(chunks) }),
      );
      res.writeHead(answer.status, { "content-type": "application/json" }).end(await answer.text());
      return;
    }
    if (pathname === "/") await buildPageScript({ dev: true });
    const file = join("public", normalize(pathname === "/" ? "/index.html" : pathname));
    const body = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error(error);
    res.writeHead(404).end();
  }
}).listen(PORT, "127.0.0.1", () => console.log(`The Activity is at http://127.0.0.1:${PORT}`));
