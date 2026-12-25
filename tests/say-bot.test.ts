import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createSayHandler } from "../src/serverless/say";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const hex = Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url").toString("hex");

function request(body: unknown, key = privateKey) {
  const raw = JSON.stringify(body);
  return new Request("https://bot.example/api/say", {
    method: "POST",
    body: raw,
    headers: {
      "x-signature-timestamp": "1",
      "x-signature-ed25519": sign(null, Buffer.from("1" + raw), key).toString("hex"),
    },
  });
}

const handle = createSayHandler(hex);
const say = { type: 2, data: { name: "say", options: [{ name: "content", type: 3, value: "@everyone hi" }] } };

describe("the /say side bot", () => {
  it("rejects a bad signature", async () => {
    const other = generateKeyPairSync("ed25519").privateKey;
    expect((await handle(request(say, other))).status).toBe(401);
  });

  it("answers Discord's ping", async () => {
    expect(await (await handle(request({ type: 1 }))).json()).toEqual({ type: 1 });
  });

  it("repeats the words without pinging anyone", async () => {
    const response = await handle(request(say));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      type: 4,
      data: { content: "@everyone hi", allowed_mentions: { parse: [] } },
    });
  });

  it("refuses anything else", async () => {
    expect((await handle(request({ type: 2, data: { name: "daily" } }))).status).toBe(400);
  });
});
