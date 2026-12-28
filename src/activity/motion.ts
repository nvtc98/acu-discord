/** Timing helpers for the battle, and the sparks drawn over it. */
export const reduced = matchMedia("(prefers-reduced-motion: reduce)");

/** Movement is skipped when nobody can see it, or when the player asked for less of it. */
export const still = (): boolean => document.hidden || reduced.matches;

export const EASE = {
  out: "cubic-bezier(.2,.8,.2,1)",
  in: "cubic-bezier(.55,0,.9,.45)",
  inOut: "cubic-bezier(.6,0,.3,1)",
  /** Drives in hard, goes a little too far, settles. */
  shove: "cubic-bezier(.3,1.25,.45,1)",
  back: "cubic-bezier(.3,1.6,.5,1)",
} as const;

export const wait = (ms: number): Promise<void> =>
  still() ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));

/** Plays keyframes and resolves when they end, or at once when movement is off. */
export async function play(
  target: Element,
  frames: Keyframe[],
  options: KeyframeAnimationOptions,
): Promise<void> {
  if (still()) return;
  await target.animate(frames, { fill: "backwards", ...options }).finished.catch(() => undefined);
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  span: number;
  size: number;
  color: string;
  ring: boolean;
}

export class Sparks {
  readonly canvas = document.createElement("canvas");
  private readonly ctx = this.canvas.getContext("2d")!;
  private sparks: Spark[] = [];
  private last = 0;
  private frame = 0;

  constructor() {
    this.canvas.className = "sparks";
    this.canvas.setAttribute("aria-hidden", "true");
  }

  resize(width: number, height: number): void {
    const ratio = Math.min(2, devicePixelRatio);
    this.canvas.width = width * ratio;
    this.canvas.height = height * ratio;
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  /** Throws sparks from a line `width` wide around (x, y); `angle` is where they mostly go, in radians. */
  burst(
    x: number,
    y: number,
    options: { count: number; colors: string[]; angle?: number; spread?: number; speed?: number; width?: number; size?: number },
  ): void {
    if (still()) return;
    const { count, colors, angle = -Math.PI / 2, spread = Math.PI, speed = 180, width = 0, size = 2.4 } = options;
    for (let i = 0; i < count; i++) {
      const a = angle + (Math.random() - 0.5) * spread;
      const v = speed * (0.35 + Math.random());
      this.sparks.push({
        x: x + (Math.random() - 0.5) * width,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life: 0,
        span: 0.35 + Math.random() * 0.45,
        size: size * (0.5 + Math.random()),
        color: colors[i % colors.length],
        ring: false,
      });
    }
    this.start();
  }

  /** A ring that opens where a card lands. */
  ring(x: number, y: number, size: number, color: string): void {
    if (still()) return;
    this.sparks.push({ x, y, vx: 0, vy: 0, life: 0, span: 0.42, size, color, ring: true });
    this.start();
  }

  private start(): void {
    if (this.frame) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number): void => {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const { ctx } = this;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.restore();
    ctx.globalCompositeOperation = "lighter";
    this.sparks = this.sparks.filter((s) => (s.life += dt) < s.span);
    for (const s of this.sparks) {
      const t = s.life / s.span;
      ctx.globalAlpha = (1 - t) ** 1.5;
      if (s.ring) {
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 3 * (1 - t) + 0.5;
        const grow = s.size * (0.5 + 0.45 * (1 - (1 - t) ** 3));
        ctx.beginPath();
        ctx.ellipse(s.x, s.y, grow, grow * 0.55, 0, 0, Math.PI * 2);
        ctx.stroke();
        continue;
      }
      s.vx *= 1 - 2.6 * dt;
      s.vy = s.vy * (1 - 2.6 * dt) + 260 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.size * (1 - t * 0.6);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x - s.vx * 0.03, s.y - s.vy * 0.03);
      ctx.stroke();
    }
    this.frame = this.sparks.length ? requestAnimationFrame(this.tick) : 0;
    if (!this.frame) ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  };
}
