/** The Discord Activity's API: signs the player in, then takes their moves. */
import type { BattleRequest, DuelRequest, ManageRequest, SignIn } from "../activity/types";
import { createBattles, type StoryChat } from "./activity-battle";
import { createDuels } from "./activity-duel";
import { issueToken, readToken, type ActivityUser } from "./activity-token";
import { DbLogger } from "./db-logger";
import { Refusal } from "./refusal";
import { ensureSchema, type Sql } from "./sql";

const API = "https://discord.com/api/v10";

export interface ActivityOptions {
  sql: Sql;
  clientId: string;
  clientSecret: string;
  /** Used to look up who owns the application. Without it nobody counts as the owner. */
  botToken?: string;
  timezone?: string;
  rng?: () => number;
  lockWaitMs?: number;
  /** Where the story goes on. Without it, it waits for the player's next /story. */
  chat?: StoryChat;
  waitUntil?(work: Promise<unknown>): void;
  now?: () => number;
  fetch?: typeof fetch;
}

interface DiscordUser {
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
}

const json = (body: unknown) =>
  Response.json(body, { headers: { "cache-control": "no-store" } });
const fail = (status: number, error: string) => Response.json({ error }, { status });

export function createActivityHandler(options: ActivityOptions) {
  const { sql, clientId, clientSecret } = options;
  const request = options.fetch ?? fetch;
  const timezone = options.timezone ?? "Asia/Ho_Chi_Minh";
  const battles = createBattles({
    sql,
    timezone,
    rng: options.rng,
    lockWaitMs: options.lockWaitMs,
    chat: options.chat,
    waitUntil: options.waitUntil,
    log: () => new DbLogger(sql, timezone),
  });
  const duels = createDuels({
    sql,
    rng: options.rng,
    now: options.now,
    log: () => new DbLogger(sql, timezone),
    inInstance,
  });

  /** Seen there a moment ago is good enough: the page asks every few seconds. */
  const present = new Map<string, number>();
  async function inInstance(instance: string, userId: string): Promise<boolean> {
    const key = `${instance} ${userId}`;
    if ((present.get(key) ?? 0) > Date.now()) return true;
    const response = await request(
      `${API}/applications/${clientId}/activity-instances/${encodeURIComponent(instance)}`,
      { headers: { authorization: `Bot ${options.botToken}` } },
    );
    if (response.status === 404) return false;
    if (!response.ok) throw new Refusal(502, "Discord is not answering. Try again.");
    const { users } = (await response.json()) as { users: string[] };
    if (!users.includes(userId)) return false;
    if (present.size > 500) present.clear();
    present.set(key, Date.now() + 30_000);
    return true;
  }

  let schema: Promise<void> | null = null;
  const ready = () =>
    (schema ??= ensureSchema(sql).catch((error) => {
      schema = null;
      throw error;
    }));

  /** The application's owner, or everyone in the team that owns it. */
  let owners: Promise<Set<string>> | null = null;
  async function fetchOwners(): Promise<Set<string>> {
    if (!options.botToken) return new Set();
    const response = await request(`${API}/applications/@me`, {
      headers: { authorization: `Bot ${options.botToken}` },
    });
    if (!response.ok) throw new Error(`Could not look up the owner (${response.status})`);
    const app = (await response.json()) as any;
    return new Set(app.team ? app.team.members.map((m: any) => m.user.id) : [app.owner?.id]);
  }
  const isOwner = async (id: string): Promise<boolean> => {
    owners ??= fetchOwners();
    try {
      return (await owners).has(id);
    } catch (error) {
      owners = null; // try again next time
      console.warn((error as Error).message);
      return false;
    }
  };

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

  async function signIn(code: string): Promise<Response> {
    const found = await identify(code);
    if (found instanceof Response) return found;
    const user: ActivityUser = {
      id: found.id,
      name: found.global_name ?? found.username,
      avatarUrl: found.avatar
        ? `https://cdn.discordapp.com/avatars/${found.id}/${found.avatar}.png?size=128`
        : null,
      owner: await isOwner(found.id),
    };
    await ready();
    const result: SignIn = { token: issueToken(clientSecret, user), ...(await battles.home(user)) };
    return json(result);
  }

  return async function handle(incoming: Request): Promise<Response> {
    const body = await incoming.json().catch(() => null);
    try {
      if (typeof body?.code === "string" && body.code) return await signIn(body.code);
      if (body?.token === undefined) return fail(400, "missing code or token");
      const user = readToken(clientSecret, body.token);
      if (!user) return fail(401, "signed out");
      await ready();
      if (String(body.action).startsWith("duel-")) return json(await duels(user, body as DuelRequest));
      return json(await battles.act(user, body as BattleRequest | ManageRequest));
    } catch (error) {
      if (error instanceof Refusal) return fail(error.status, error.message);
      throw error;
    }
  };
}
