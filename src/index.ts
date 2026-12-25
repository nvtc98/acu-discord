import {
  Client,
  Events,
  GatewayIntentBits,
  Partials,
} from "discord.js";
import {
  CARDS,
  CARD_INDEX,
  COLLECTIBLE_CARDS,
  COLLECTIBLE_CARD_INDEX,
} from "./data/cards";
import { JsonPlayerRepo } from "./db/json-repo";
import { loadConfig } from "./config";
import type { AppContext } from "./discord/command";
import { handleInteraction } from "./discord/dispatch";
import { logDirectMessages } from "./log/inbound";
import { JsonlLogger } from "./log/logger";
import { ASSETS_DIR } from "./paths";

const config = loadConfig();
const repo = await JsonPlayerRepo.open(config.dataFile);
const log = new JsonlLogger(config.logDir, config.timezone, config.logContent);
// Loaded lazily so a missing native canvas build only disables images instead of crashing the bot.
let images: AppContext["images"] = null;
try {
  const { createImageRenderer } = await import("./render/renderer");
  images = await createImageRenderer({
    assetsDir: ASSETS_DIR,
  });
  console.log("Image rendering enabled");
} catch (error) {
  console.warn(
    `Image rendering unavailable, falling back to text embeds: ${(error as Error).message}`,
  );
}

const ctx: AppContext = {
  repo,
  cards: CARDS,
  cardIndex: CARD_INDEX,
  collectibleCards: COLLECTIBLE_CARDS,
  collectibleCardIndex: COLLECTIBLE_CARD_INDEX,
  rng: Math.random,
  timezone: config.timezone,
  images,
  log,
};

// DirectMessages lets the bot see replies in its own DMs (not a privileged intent);
// Partials.Channel is required because DM channels are not cached when the bot starts.
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.DirectMessages],
  partials: [Partials.Channel],
});
logDirectMessages(client, log);

client.on(Events.InteractionCreate, (interaction) =>
  handleInteraction(interaction, ctx),
);

client.once(Events.ClientReady, (ready) =>
  console.log(`Online as ${ready.user.tag}`),
);

async function shutdown(signal: string): Promise<void> {
  console.log(`${signal}: saving data and shutting down...`);
  await client.destroy();
  await Promise.all([repo.flush(), log.flush()]);
  process.exit(0);
}
process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));

await client.login(config.token);
