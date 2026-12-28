/** Two canvases for the cards' own effects, one under the cards and one over them, and the brushes for them. */
import { still, wait } from "./motion";

export interface Point {
  x: number;
  y: number;
}
export type Brush = CanvasRenderingContext2D;
/** Draws one moment: `t` runs from 0 to 1, `s` is the time gone by in seconds. */
type Paint = (ctx: Brush, t: number, s: number) => void;

interface Act {
  paint: Paint;
  /** Set at the first frame, so that a page that stalls just then does not skip the beginning. */
  start?: number;
  delay: number;
  ms: number;
}

class Layer {
  readonly canvas = document.createElement("canvas");
  private readonly ctx = this.canvas.getContext("2d")!;
  private acts: Act[] = [];
  private frame = 0;

  constructor(name: string) {
    this.canvas.className = `stage ${name}`;
    this.canvas.setAttribute("aria-hidden", "true");
  }

  resize(width: number, height: number): void {
    const ratio = Math.min(2, devicePixelRatio);
    this.canvas.width = width * ratio;
    this.canvas.height = height * ratio;
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  add(ms: number, paint: Paint, delay: number): void {
    this.acts.push({ paint, ms, delay });
    this.frame ||= requestAnimationFrame(this.tick);
  }

  private readonly tick = (): void => {
    const now = performance.now();
    const { ctx, canvas } = this;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    this.acts = this.acts.filter((act) => now < (act.start ??= now + act.delay) + act.ms);
    for (const { paint, start = now, ms } of this.acts) {
      if (now < start) continue;
      ctx.save();
      paint(ctx, (now - start) / ms, (now - start) / 1000);
      ctx.restore();
    }
    this.frame = this.acts.length ? requestAnimationFrame(this.tick) : 0;
  };
}

export class Stage {
  private readonly under = new Layer("under");
  private readonly over = new Layer("over");
  readonly behind = this.under.canvas;
  readonly front = this.over.canvas;

  resize(width: number, height: number): void {
    this.under.resize(width, height);
    this.over.resize(width, height);
  }

  /** Resolves when the time is up, even if the page was hidden and nothing was drawn. */
  paint(where: "behind" | "front", ms: number, paint: Paint, delay = 0): Promise<void> {
    if (still()) return Promise.resolve();
    (where === "behind" ? this.under : this.over).add(ms, paint, delay);
    return wait(delay + ms);
  }
}

// ---------------------------------------------------------------- time

const TAU = Math.PI * 2;
/** How far `t` has come between `from` and `to`, from 0 to 1. */
export const span = (t: number, from: number, to: number): number => Math.max(0, Math.min(1, (t - from) / (to - from)));
export const out = (t: number): number => 1 - (1 - t) ** 3;
export const inn = (t: number): number => t * t * t;
export const both = (t: number): number => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
/** Goes past its end a little, then settles. */
export const over = (t: number): number => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;
/** Up and down again. */
export const hump = (t: number): number => Math.sin(Math.PI * t);
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Quickly in at the start, slowly out at the end. */
export const fade = (t: number, rise = 0.15, fall = 0.4): number => Math.min(span(t, 0, rise), 1 - span(t, 1 - fall, 1));

export const random = (low: number, high: number): number => low + Math.random() * (high - low);
export const many = <T>(count: number, make: (i: number) => T): T[] => Array.from({ length: count }, (_, i) => make(i));

/** A bowed way from one point to another; `bow` is how far it swings out, as a share of its length. */
export function way(from: Point, to: Point, bow = 0): (t: number) => Point {
  const cx = (from.x + to.x) / 2 - (to.y - from.y) * bow;
  const cy = (from.y + to.y) / 2 + (to.x - from.x) * bow;
  return (t) => ({
    x: (1 - t) ** 2 * from.x + 2 * t * (1 - t) * cx + t * t * to.x,
    y: (1 - t) ** 2 * from.y + 2 * t * (1 - t) * cy + t * t * to.y,
  });
}

// ---------------------------------------------------------------- brushes

const halos = new Map<string, HTMLCanvasElement>();
/** A soft light. Kept as a picture for each colour, since gradients are slow to make. `color` is #rrggbb. */
export function glow(ctx: Brush, x: number, y: number, r: number, color: string, alpha = 1): void {
  if (r <= 0 || alpha <= 0) return;
  let halo = halos.get(color);
  if (!halo) {
    halo = document.createElement("canvas");
    halo.width = halo.height = 64;
    const brush = halo.getContext("2d")!;
    const light = brush.createRadialGradient(32, 32, 0, 32, 32, 32);
    for (const [at, a] of [[0, "ff"], [0.25, "a0"], [0.55, "38"], [1, "00"]] as const) light.addColorStop(at, color + a);
    brush.fillStyle = light;
    brush.fillRect(0, 0, 64, 64);
    halos.set(color, halo);
  }
  ctx.save();
  ctx.globalAlpha *= Math.min(1, alpha);
  ctx.globalCompositeOperation = "lighter";
  ctx.drawImage(halo, x - r, y - r, r * 2, r * 2);
  ctx.restore();
}

/** Runs `draw` with the origin moved, turned and scaled. */
export function placed(ctx: Brush, x: number, y: number, turn: number, scale: number, draw: () => void): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  ctx.scale(scale, scale);
  draw();
  ctx.restore();
}

export function line(ctx: Brush, points: Point[], width: number, color: string, alpha = 1): void {
  if (points.length < 2 || alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.beginPath();
  points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.stroke();
  ctx.restore();
}

export function shape(ctx: Brush, points: Point[], color: string | CanvasGradient, alpha = 1): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** A band along `points` whose width changes on the way; `wide` gives half of it, for a share of the length. */
export function band(ctx: Brush, points: Point[], wide: (t: number) => number, color: string | CanvasGradient, alpha = 1): void {
  if (points.length < 3 || alpha <= 0) return;
  const last = points.length - 1;
  const sides = points.map((p, i) => {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(last, i + 1)];
    const long = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const half = wide(i / last) / long;
    return { x: (a.y - b.y) * half, y: (b.x - a.x) * half, p };
  });
  shape(ctx, [...sides.map(({ x, y, p }) => ({ x: p.x + x, y: p.y + y })), ...sides.reverse().map(({ x, y, p }) => ({ x: p.x - x, y: p.y - y }))], color, alpha);
}

/** A tongue of fire standing on (x, y); `lean` bends its tip. */
export function flame(ctx: Brush, x: number, y: number, size: number, lean: number, color: string, alpha = 1): void {
  placed(ctx, x, y, 0, size, () => {
    ctx.globalAlpha *= alpha;
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(lean, -1.7);
    ctx.bezierCurveTo(lean * 0.2 + 0.1, -0.9, 0.75, -0.4, 0.5, 0.2);
    ctx.bezierCurveTo(0.35, 0.6, -0.35, 0.6, -0.5, 0.2);
    ctx.bezierCurveTo(-0.7, -0.35, -0.05 + lean * 0.2, -0.8, lean, -1.7);
    ctx.fill();
  });
}

export function ring(ctx: Brush, x: number, y: number, rx: number, ry: number, width: number, color: string, alpha = 1): void {
  if (rx <= 0 || ry <= 0 || alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

/** A light with a tail, `t` of the way along `path`. */
export function comet(ctx: Brush, path: (t: number) => Point, t: number, size: number, color: string, core = "#ffffff"): void {
  if (t <= 0 || t >= 1) return;
  for (let i = 14; i >= 0; i--) {
    const back = t - i * 0.022;
    if (back < 0) continue;
    const { x, y } = path(back);
    const left = 1 - i / 15;
    glow(ctx, x, y, size * (0.35 + 0.65 * left), color, left * 0.8);
  }
  const { x, y } = path(t);
  glow(ctx, x, y, size * 0.55, core);
}

/** A star with `points` tips; `waist` is how far in it is between them. */
export const star = (points: number, r: number, waist: number, turn = 0): Point[] =>
  many(points * 2, (i) => {
    const a = turn - Math.PI / 2 + (i * Math.PI) / points;
    const reach = i % 2 ? r * waist : r;
    return { x: Math.cos(a) * reach, y: Math.sin(a) * reach };
  });

export function twinkle(ctx: Brush, x: number, y: number, r: number, color: string, alpha = 1, turn = 0): void {
  if (r <= 0 || alpha <= 0) return;
  glow(ctx, x, y, r * 1.5, color, alpha * 0.7);
  placed(ctx, x, y, turn, 1, () => shape(ctx, star(4, r, 0.16), "#ffffff", Math.min(1, alpha)));
}

/** A cut stone standing on its tip, lit from the left. */
export function crystal(ctx: Brush, x: number, y: number, turn: number, length: number, width: number, light: string, dark: string, alpha = 1): void {
  placed(ctx, x, y, turn, 1, () => {
    const top = { x: 0, y: -length / 2 };
    const end = { x: 0, y: length / 2 };
    const at = -length * 0.18;
    shape(ctx, [top, { x: -width / 2, y: at }, end], light, alpha);
    shape(ctx, [top, { x: width / 2, y: at }, end], dark, alpha);
    line(ctx, [top, end], Math.max(0.6, width * 0.07), "#ffffff", alpha * 0.7);
  });
}

export function petal(ctx: Brush, x: number, y: number, turn: number, size: number, color: string, alpha = 1): void {
  placed(ctx, x, y, turn, size, () => {
    ctx.globalAlpha *= alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, -1);
    ctx.bezierCurveTo(0.8, -0.6, 0.6, 0.6, 0, 1);
    ctx.bezierCurveTo(-0.6, 0.6, -0.8, -0.6, 0, -1);
    ctx.fill();
  });
}

/** Lightning that jumps about: `beat` picks its shape. */
export function bolt(ctx: Brush, from: Point, to: Point, beat: number, width: number, color: string, alpha = 1): void {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const nx = -(to.y - from.y) / length;
  const ny = (to.x - from.x) / length;
  const steps = Math.max(4, Math.round(length / 18));
  const points = many(steps + 1, (i) => {
    const t = i / steps;
    // A cheap even spread of numbers between -1 and 1, the same for the same beat.
    const swing = ((Math.abs(Math.sin((i + 1) * 12.9898 + beat * 78.233)) * 43758.5453) % 2) - 1;
    const off = swing * Math.min(14, length * 0.12) * hump(t);
    return { x: mix(from.x, to.x, t) + nx * off, y: mix(from.y, to.y, t) + ny * off };
  });
  line(ctx, points, width * 5, color, alpha * 0.25);
  line(ctx, points, width * 2.2, color, alpha * 0.8);
  line(ctx, points, width, "#ffffff", alpha);
}
