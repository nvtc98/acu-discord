/** Turns the game's music and sounds on and off, and keeps the player's volumes. */
import { button, el } from "./dom";
import { Score, STEP, type Sound } from "./score";

const KEY = "sound";
const volumes = { music: 0.6, effects: 0.8 };
try {
  const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
  for (const kind of ["music", "effects"] as const)
    if (typeof saved[kind] === "number") volumes[kind] = Math.max(0, Math.min(1, saved[kind]));
} catch {
  // Storage can be blocked inside another site's frame. The defaults will do.
}

let ctx: AudioContext | null = null;
let score: Score | null = null;
let heat = 0;
let step = 0;
let next = 0;

/** Schedules the music a little ahead of time, so that a busy page does not make it stumble. */
function schedule(): void {
  if (!ctx || !score || ctx.state !== "running") return;
  if (next < ctx.currentTime) next = ctx.currentTime + 0.06;
  while (next < ctx.currentTime + 0.4) {
    if (volumes.music > 0) score.step(step, next, heat);
    step++;
    next += STEP;
  }
}

/** Browsers allow sound only after the player has touched the page. */
function wake(): void {
  if (!ctx) {
    ctx = new AudioContext();
    score = new Score(ctx);
    apply();
    setInterval(schedule, 100);
  }
  if (ctx.state !== "running" && !document.hidden) void ctx.resume();
}

function apply(): void {
  if (!ctx || !score) return;
  // Squared, because loudness is not heard in proportion to it.
  score.music.gain.setTargetAtTime(volumes.music ** 2, ctx.currentTime, 0.05);
  score.effects.gain.setTargetAtTime(volumes.effects ** 2, ctx.currentTime, 0.05);
}

export function listenForSound(): void {
  // `pointerup` as well: touch screens do not count `pointerdown` as permission.
  for (const type of ["pointerdown", "pointerup", "keydown"]) addEventListener(type, wake, true);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) void ctx?.suspend();
    else void ctx?.resume();
  });
  addEventListener("click", (event) => {
    if ((event.target as Element).closest("button:not(.lane)")) sound("click");
  });
}

export function sound(name: Sound, delayMs = 0, strength = 1): void {
  if (ctx?.state === "running" && score && volumes.effects > 0)
    score.play(name, ctx.currentTime + 0.005 + delayMs / 1000, strength);
}

/** 0 for the calm version of the first screen, up to 1 for the last turns of a battle. */
export function setHeat(value: number): void {
  if (!heat !== !value) step = 0;
  heat = value;
}

const panel = el("div", "sound-panel");
panel.setAttribute("popover", "auto");
panel.setAttribute("aria-label", "Sound");
for (const [kind, label] of [["music", "Music"], ["effects", "Effects"]] as const) {
  const slider = document.createElement("input");
  slider.type = "range";
  slider.max = "100";
  slider.value = String(volumes[kind] * 100);
  slider.addEventListener("input", () => {
    volumes[kind] = Number(slider.value) / 100;
    apply();
    try {
      localStorage.setItem(KEY, JSON.stringify(volumes));
    } catch {
      // Kept for this visit only.
    }
  });
  if (kind === "effects") slider.addEventListener("change", () => sound("land"));
  panel.append(el("label", "", el("span", "", label), slider));
}

/** The button that opens the volume sliders. */
export function soundButton(): HTMLButtonElement {
  return button("Sound", "quiet", () => {
    if (!panel.isConnected) document.body.append(panel);
    (panel as HTMLElement & { togglePopover(): void }).togglePopover();
  });
}
