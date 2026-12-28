/** The Activity's API on Vercel, bundled apart from the bot so that it starts fast. */
import { requireEnv } from "../config";
import { createActivityHandler } from "./activity";
import { neonSql } from "./sql";

let handler: ReturnType<typeof createActivityHandler> | null = null;

/** The application id, which the page needs before it can talk to Discord. It is not a secret. */
export function GET(): Response {
  return Response.json({ clientId: requireEnv("DISCORD_CLIENT_ID") });
}

export function POST(request: Request): Promise<Response> {
  handler ??= createActivityHandler({
    sql: neonSql(requireEnv("DATABASE_URL")),
    clientId: requireEnv("DISCORD_CLIENT_ID"),
    clientSecret: requireEnv("DISCORD_CLIENT_SECRET"),
    botToken: requireEnv("DISCORD_TOKEN"),
    timezone: process.env.BOT_TZ?.trim(),
  });
  return handler(request);
}
