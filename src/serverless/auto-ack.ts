import { MessageFlags } from "discord.js";

const METHODS = [
  "reply",
  "update",
  "deferReply",
  "deferUpdate",
  "showModal",
  "launchActivity",
  "respond",
  "editReply",
  "followUp",
  "deleteReply",
] as const;

export interface AutoAckOptions {
  /** Defer if nothing has answered by then. Unset: never defer (modals cannot follow a deferral). */
  afterMs?: number;
  /** Whether a command's deferred reply is only visible to the caller. Ignored for buttons and menus. */
  ephemeral: boolean;
}

/**
 * Discord drops an interaction that is not answered within 3 seconds, and a cold start plus a database
 * or image render can take longer. When time runs short this defers on the command's behalf, and
 * translates the command's later `reply`/`update` into the matching follow-on call, so commands need
 * no changes. `acked` resolves once Discord has received the first answer.
 */
export function autoAck(interaction: object, options: AutoAckOptions) {
  const target = interaction as Record<string, any>;
  const original: Record<string, (payload?: unknown) => Promise<unknown>> = {};
  for (const name of METHODS)
    if (typeof target[name] === "function") original[name] = target[name].bind(target);

  let markAcked!: () => void;
  const acked = new Promise<void>((resolve) => (markAcked = resolve));
  const ack = async (answer: Promise<unknown>) => {
    const result = await answer;
    markAcked();
    return result;
  };

  let claimed = false;
  /** Set once the timer has deferred: which kind of deferral. */
  let deferred: Promise<"reply" | "update"> | null = null;

  const timer =
    options.afterMs === undefined
      ? undefined
      : setTimeout(() => {
          if (claimed) return;
          claimed = true;
          const onComponent =
            target.isMessageComponent() || (target.isModalSubmit() && target.isFromMessage());
          const answer = onComponent
            ? original.deferUpdate()
            : original.deferReply(options.ephemeral ? { flags: MessageFlags.Ephemeral } : {});
          deferred = ack(answer).then(() => (onComponent ? "update" : "reply"));
          deferred.catch(() => undefined); // surfaces when the command awaits it
        }, options.afterMs);

  /** Runs `first` if the command got there before the timer, otherwise `later`. */
  const answering =
    (name: string, later: (kind: "reply" | "update", payload: any) => Promise<unknown>) =>
    async (payload?: unknown) => {
      if (!deferred) {
        claimed = true;
        return ack(original[name](payload));
      }
      return later(await deferred, payload);
    };

  if (original.reply)
    target.reply = answering("reply", async (kind, payload) => {
      if (kind === "update") return original.followUp(payload);
      const message = typeof payload === "string" ? { content: payload } : { ...payload };
      const ephemeral = Boolean((message.flags ?? 0) & MessageFlags.Ephemeral);
      if (ephemeral === options.ephemeral) {
        delete message.flags;
        return original.editReply(message);
      }
      // A deferral's visibility cannot be changed: drop it and answer with a new message.
      await original.deleteReply();
      return original.followUp(payload);
    });
  if (original.update)
    target.update = answering("update", (_kind, payload) => original.editReply(payload));
  for (const name of ["deferReply", "deferUpdate"])
    if (original[name]) target[name] = answering(name, async () => undefined);
  for (const name of ["showModal", "launchActivity", "respond"])
    if (original[name]) target[name] = answering(name, (_kind, payload) => original[name](payload));
  for (const name of ["editReply", "followUp", "deleteReply"])
    if (original[name])
      target[name] = async (payload?: unknown) => {
        if (deferred) await deferred;
        return original[name](payload);
      };

  return { acked, cancel: () => clearTimeout(timer) };
}
