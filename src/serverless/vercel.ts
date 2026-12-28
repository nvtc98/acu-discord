/** Entry points on Vercel; bundled into dist/ by scripts/build-vercel.ts and re-exported from api/. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { waitUntil } from "@vercel/functions";
import type { AppContext } from "../discord/command";
import { requireEnv } from "../config";
import { ASSETS_DIR, BUILD_ASSETS_DIR } from "../paths";
import { syncAllDms } from "./cron";
import { createInteractionHandler } from "./handler";
import { gatewayPresence } from "./presence";
import { neonSql } from "./sql";

const timezone = () => process.env.BOT_TZ?.trim() || "Asia/Ho_Chi_Minh";
const logContent = () => process.env.LOG_CONTENT?.trim().toLowerCase() !== "false";

async function createImages(): Promise<AppContext["images"]> {
  try {
    const { createImageRenderer } = await import("../render/renderer");
    const smallCards = join(BUILD_ASSETS_DIR, "cards");
    return await createImageRenderer({
      assetsDir: ASSETS_DIR,
      cardsDir: existsSync(smallCards) ? smallCards : undefined,
    });
  } catch (error) {
    console.warn(`Image rendering unavailable: ${(error as Error).message}`);
    return null;
  }
}

let handler: ((request: Request) => Promise<Response>) | null = null;
let images: ReturnType<typeof createImages> | null = null;

export function POST(request: Request): Promise<Response> {
  handler ??= createInteractionHandler({
    connectPresence: gatewayPresence(requireEnv("DISCORD_TOKEN")),
    sql: neonSql(requireEnv("DATABASE_URL")),
    token: requireEnv("DISCORD_TOKEN"),
    publicKey: requireEnv("DISCORD_PUBLIC_KEY"),
    timezone: timezone(),
    logContent: logContent(),
    images: () => (images ??= createImages()),
    // The Activity cannot sign anyone in without this, so there is nothing to offer.
    activity: Boolean(process.env.DISCORD_CLIENT_SECRET?.trim()),
    waitUntil,
  });
  return handler(request);
}

/** The daily job. Vercel sends CRON_SECRET with it, so strangers cannot trigger it. */
export async function GET(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`)
    return new Response("unauthorized", { status: 401 });
  const synced = await syncAllDms({
    sql: neonSql(requireEnv("DATABASE_URL")),
    token: requireEnv("DISCORD_TOKEN"),
    timezone: timezone(),
    logContent: logContent(),
  });
  return Response.json({ synced });
}
