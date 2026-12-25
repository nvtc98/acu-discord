import { createPublicKey, verify, type KeyObject } from "node:crypto";

/** The fixed DER header that turns a raw 32-byte Ed25519 key into something node:crypto can read. */
const SPKI_PREFIX = "302a300506032b6570032100";

export function discordPublicKey(hex: string): KeyObject {
  return createPublicKey({
    key: Buffer.from(SPKI_PREFIX + hex, "hex"),
    format: "der",
    type: "spki",
  });
}

/** True when Discord signed exactly this body. */
export function verifyRequest(
  key: KeyObject,
  body: string,
  signature: string | null,
  timestamp: string | null,
): boolean {
  if (!signature || !timestamp || !/^[0-9a-f]{128}$/i.test(signature)) return false;
  return verify(null, Buffer.from(timestamp + body), key, Buffer.from(signature, "hex"));
}
