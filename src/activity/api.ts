import type { BattleReply, BattleRequest, DuelLobby, DuelReply, DuelRequest, Home, ManageReply, ManageRequest, SignIn } from "./types";

/** A refusal the server explained in words fit for the player. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

let token = "";

async function post<T>(body: object): Promise<T> {
  const response = await fetch("/api/activity", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.ok) return response.json();
  const { error } = await response.json().catch(() => ({ error: "" }));
  throw new ApiError(response.status, error || "Something went wrong. Try again.");
}

export async function clientId(): Promise<string> {
  const response = await fetch("/api/activity");
  if (!response.ok) throw new Error(`The server answered ${response.status}`);
  return (await response.json()).clientId;
}

export async function signIn(code: string): Promise<Home> {
  const { token: issued, ...home } = await post<SignIn>({ code });
  token = issued;
  return home;
}

export const home = () => post<Home>({ token, action: "home" });
export const battle = (request: Exclude<BattleRequest, { action: "home" }>) =>
  post<BattleReply>({ token, ...request });
type LobbyRequest = Extract<DuelRequest, { instance: string }>;
export const lobby = (request: LobbyRequest) => post<DuelLobby>({ token, ...request });
export const duel = (request: Exclude<DuelRequest, LobbyRequest>) => post<DuelReply>({ token, ...request });
export const manage = (request: ManageRequest) => post<ManageReply>({ token, ...request });
