import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";

/** Pressing this opens the Activity (the web page inside Discord). Handled in dispatch.ts. */
export const OPEN_ACTIVITY = "activity:open";

/** Sends the player to the Activity for a battle. `underway` is for one that has already begun. */
export function activityInvite(underway = false) {
  return {
    content: underway
      ? "**Your duel is still going.** Open the game to continue."
      : "**A duel awaits.** Open the game to play.",
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(OPEN_ACTIVITY)
          .setLabel("Open the game")
          .setStyle(ButtonStyle.Primary),
      ),
    ],
  };
}
