/** The Discord Activity's sign-in: turns the code the page got from Discord into that player's own data. */
import type { ActivityPlayer } from "../activity/types";
import {
  CARDS,
  CARD_INDEX,
  COLLECTIBLE_CARDS,
  COLLECTIBLE_CARD_INDEX,
} from "../data/cards";
import { resolveDeck } from "../game/deck";
import { hasPlayed } from "../game/player";
import { PgPlayerRepo } from "./pg-repo";
import { ensureSchema, type Sql } from "./sql";

const API = "https://discord.com/api/v10";

export interface ActivityOptions {
  sql: Sql;
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
}

interface DiscordUser {
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
}

const fail = (status: number, error: string) => Response.json({ error }, { status });

async function readCode(request: Request): Promise<string | null> {
  const body = await request.json().catch(() => null);
  return typeof body?.code === "string" && body.code ? body.code : null;
}

export function createActivityHandler(options: ActivityOptions) {
  const { sql, clientId, clientSecret } = options;
  const request = options.fetch ?? fetch;
  let schema: Promise<void> | null = null;
  const ready = () =>
    (schema ??= ensureSchema(sql).catch((error) => {
      schema = null;
      throw error;
    }));

  /** The page never says who the player is: Discord does, from the code. The token stays on the server. */
  async function identify(code: string): Promise<DiscordUser | Response> {
    const token = await request(`${API}/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "authorization_code",
        code,
      }).toString(),
    });
    if (!token.ok) {
      // The reason (invalid_client = wrong secret, invalid_grant = bad code) is what one needs in the logs.
      console.error(`Activity sign-in refused (${token.status}):`, await token.text());
      return token.status < 500 ? fail(401, "sign-in refused") : fail(502, "Discord unavailable");
    }
    const { access_token } = (await token.json()) as { access_token: string };
    const user = await request(`${API}/users/@me`, {
      headers: { authorization: `Bearer ${access_token}` },
    });
    if (!user.ok) return fail(502, "Discord unavailable");
    return (await user.json()) as DiscordUser;
  }

  return async function handle(incoming: Request): Promise<Response> {
    const code = await readCode(incoming);
    if (!code) return fail(400, "missing code");
    const user = await identify(code);
    if (user instanceof Response) return user;

    await ready();
    const repo = new PgPlayerRepo(sql);
    await repo.load([user.id]);
    const player = repo.get(user.id);
    // Guests are drawn at random for each battle, so only their number means anything here.
    const { cards, guests } = resolveDeck(player, CARDS, CARD_INDEX, Math.random);
    const result: ActivityPlayer = {
      name: user.global_name ?? user.username,
      avatarUrl: user.avatar
        ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`
        : null,
      started: hasPlayed(player),
      coins: player.coins,
      wins: player.wins,
      losses: player.losses,
      owned: Object.keys(player.cards).filter((id) => COLLECTIBLE_CARD_INDEX.has(id)).length,
      collectible: COLLECTIBLE_CARDS.length,
      deck: cards
        .slice(0, cards.length - guests.length)
        .map(({ name, cost, power }) => ({ name, cost, power })),
      borrowed: guests.length,
    };
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  };
}
