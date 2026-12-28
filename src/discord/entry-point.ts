import { ApplicationCommandType } from "discord.js";

const FIELDS = [
  "type",
  "name",
  "description",
  "handler",
  "integration_types",
  "contexts",
] as const;

/**
 * The "Launch" command Discord adds to an application with Activities enabled. Registering commands
 * replaces the whole list, so it has to be sent back along with ours.
 */
export function entryPointCommands(registered: readonly any[]): Record<string, unknown>[] {
  return registered
    .filter((c) => c.type === ApplicationCommandType.PrimaryEntryPoint)
    .map((c) => Object.fromEntries(FIELDS.filter((f) => c[f] != null).map((f) => [f, c[f]])));
}
