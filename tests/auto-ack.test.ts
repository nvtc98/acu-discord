import { describe, expect, it } from "vitest";
import { MessageFlags } from "discord.js";
import { autoAck } from "../src/serverless/auto-ack";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Records what reaches Discord, with discord.js's replied/deferred bookkeeping. */
function fake(component = false) {
  const calls: [string, unknown?][] = [];
  const i: any = {
    replied: false,
    deferred: false,
    isMessageComponent: () => component,
    isModalSubmit: () => false,
    isAutocomplete: () => false,
  };
  for (const name of ["reply", "update", "followUp", "editReply", "deleteReply", "showModal", "deferReply", "deferUpdate"])
    i[name] = async (payload?: unknown) => {
      calls.push([name, payload]);
      if (name === "reply" || name === "update") i.replied = true;
      if (name.startsWith("defer")) i.deferred = true;
    };
  return { i, calls, names: () => calls.map(([n]) => n) };
}

describe("autoAck", () => {
  it("leaves a fast answer alone", async () => {
    const { i, names } = fake();
    autoAck(i, { afterMs: 30, ephemeral: true });
    await i.reply({ content: "hi" });
    await wait(60);
    expect(names()).toEqual(["reply"]);
  });

  it("defers a slow command and turns the reply into an edit", async () => {
    const { i, calls, names } = fake();
    const ack = autoAck(i, { afterMs: 10, ephemeral: true });
    await wait(30);
    await ack.acked;
    await i.reply({ content: "hi", flags: MessageFlags.Ephemeral });
    expect(names()).toEqual(["deferReply", "editReply"]);
    expect(calls[0][1]).toEqual({ flags: MessageFlags.Ephemeral });
    expect(calls[1][1]).toEqual({ content: "hi" });
  });

  it("keeps a private message private when the deferral was public", async () => {
    const { i, names } = fake();
    autoAck(i, { afterMs: 10, ephemeral: false });
    await wait(30);
    await i.reply({ content: "secret", flags: MessageFlags.Ephemeral });
    expect(names()).toEqual(["deferReply", "deleteReply", "followUp"]);
  });

  it("defers a slow button and turns update into an edit, reply into a follow-up", async () => {
    const { i, names } = fake(true);
    autoAck(i, { afterMs: 10, ephemeral: true });
    await wait(30);
    await i.update({ content: "new board" });
    await i.reply({ content: "not your turn", flags: MessageFlags.Ephemeral });
    await i.deferUpdate();
    expect(names()).toEqual(["deferUpdate", "editReply", "followUp"]);
  });

  it("resolves acked on the first answer", async () => {
    const { i } = fake();
    const ack = autoAck(i, { afterMs: 1000, ephemeral: true });
    await i.showModal({});
    await ack.acked;
    ack.cancel();
  });
});
