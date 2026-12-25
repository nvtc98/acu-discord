/** The side bot's entry on Vercel, bundled apart from the game so that it starts fast. */
import { requireEnv } from "../config";
import { createSayHandler } from "./say";

let handler: ReturnType<typeof createSayHandler> | null = null;

export function POST(request: Request): Promise<Response> {
  handler ??= createSayHandler(requireEnv("SAY_PUBLIC_KEY"));
  return handler(request);
}
