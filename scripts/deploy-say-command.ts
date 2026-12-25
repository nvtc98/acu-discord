/** Registers /say, and only /say, for the side bot. Replaces that application's global commands. */
import { REST, Routes } from "discord.js";
import { requireEnv } from "../src/config";
import { sayCommand } from "../src/discord/commands/say";

const rest = new REST().setToken(requireEnv("SAY_BOT_TOKEN"));
await rest.put(Routes.applicationCommands(requireEnv("SAY_CLIENT_ID")), {
  body: [sayCommand.data.toJSON()],
});
console.log("Registered /say for the side bot (usable in servers and DMs).");
