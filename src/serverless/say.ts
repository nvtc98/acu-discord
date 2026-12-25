/**
 * The side bot: a second Discord application that only has /say. It answers in the HTTP response, so it
 * needs no token and no database, just its own public key.
 */
import { discordPublicKey, verifyRequest } from "./verify";

export function createSayHandler(publicKeyHex: string) {
  const publicKey = discordPublicKey(publicKeyHex);
  return async function handle(request: Request): Promise<Response> {
    const body = await request.text();
    if (
      !verifyRequest(
        publicKey,
        body,
        request.headers.get("x-signature-ed25519"),
        request.headers.get("x-signature-timestamp"),
      )
    )
      return new Response("invalid request signature", { status: 401 });

    const data = JSON.parse(body);
    if (data.type === 1) return Response.json({ type: 1 });

    const content = data.data?.options?.find((o: { name: string }) => o.name === "content")?.value;
    if (data.type !== 2 || data.data?.name !== "say" || typeof content !== "string")
      return new Response("unsupported interaction", { status: 400 });

    // Repeat the text verbatim but never ping @everyone, @here, roles or users through the bot.
    return Response.json({ type: 4, data: { content, allowed_mentions: { parse: [] } } });
  };
}
