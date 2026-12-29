/** The Activity's API on Vercel, bundled apart from the bot so that it starts fast. */
import { waitUntil } from "@vercel/functions";
import { requireEnv } from "../config";
import { createActivityHandler } from "./activity";
import type { StoryChat } from "./activity-battle";
import { neonSql, type Sql } from "./sql";

let handler: ReturnType<typeof createActivityHandler> | null = null;

const timezone = () => process.env.BOT_TZ?.trim() || "Asia/Ho_Chi_Minh";

/** Loaded on first use: it brings in the whole bot, which signing in and playing do not need. */
function lazyChat(sql: Sql): StoryChat {
  let loaded: Promise<StoryChat> | null = null;
  const load = () =>
    (loaded ??= import("./activity-chat").then(({ createStoryChat }) =>
      createStoryChat({
        sql,
        token: requireEnv("DISCORD_TOKEN"),
        applicationId: requireEnv("DISCORD_CLIENT_ID"),
        timezone: timezone(),
      }),
    ));
  return {
    lesson: async (...said) => (await load()).lesson(...said),
    scene: async (...said) => (await load()).scene(...said),
  };
}

/** The application id, which the page needs before it can talk to Discord. It is not a secret. */
export function GET(): Response {
  return Response.json({ clientId: requireEnv("DISCORD_CLIENT_ID") });
}

export function POST(request: Request): Promise<Response> {
  handler ??= create();
  return handler(request);
}

function create(): ReturnType<typeof createActivityHandler> {
  const sql = neonSql(requireEnv("DATABASE_URL"));
  return createActivityHandler({
    sql,
    chat: lazyChat(sql),
    waitUntil,
    clientId: requireEnv("DISCORD_CLIENT_ID"),
    clientSecret: requireEnv("DISCORD_CLIENT_SECRET"),
    botToken: requireEnv("DISCORD_TOKEN"),
    timezone: timezone(),
  });
}
