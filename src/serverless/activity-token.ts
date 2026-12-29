import { createHmac, timingSafeEqual } from "node:crypto";

/** The signed-in person, as confirmed by Discord. */
export interface ActivityUser {
  id: string;
  name: string;
  avatarUrl: string | null;
  /** The application's owner or a member of its team. */
  owner: boolean;
}

/**
 * Duels between people are hidden from players for now: only the application's owner and its team see
 * and play them. Return true here to open them to everyone.
 */
export const mayDuel = (user: ActivityUser): boolean => user.owner;

const LIFETIME_MS = 12 * 60 * 60 * 1000;

const sign = (secret: string, payload: string) =>
  createHmac("sha256", secret).update(`activity-session.${payload}`).digest();

/** A session kept by the page, so that each move does not go through Discord's sign-in again. */
export function issueToken(secret: string, user: ActivityUser, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ user, until: now + LIFETIME_MS })).toString("base64url");
  return `${payload}.${sign(secret, payload).toString("base64url")}`;
}

/** The person a token was issued to, or null when it is forged, damaged or expired. */
export function readToken(secret: string, token: unknown, now = Date.now()): ActivityUser | null {
  if (typeof token !== "string") return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const given = Buffer.from(signature, "base64url");
  const expected = sign(secret, payload);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const { user, until } = JSON.parse(Buffer.from(payload, "base64url").toString());
  return until > now ? user : null;
}
