/** The six eternal cards: a signature each, a little over a second long at most. */
import { pop, sources, type Actor, type Cast, type Effect, type Table } from "./cast";
import { play, wait } from "./motion";
import type { EternalSound } from "./score";
import {
  band, both, comet, fade, flame, glow, hump, inn, line, many, mix, out, over, petal, placed, random, ring, shape, span, star, twinkle, way,
  type Brush, type Point,
} from "./stage";

const TAU = Math.PI * 2;

// ---------------------------------------------------------------- Ocean Eyes

/** Leaps, dives through the water that has opened under it, and leaves only its eyes, then nothing. */
function dive(on: Table, actor: Actor, cast: Cast): Promise<void> {
  const T = 1150;
  const { x, y, w, h } = on.at(actor);
  /** The surface, low on the card's own cell. */
  const top = y + h * 0.34;
  const deck = on.deck(cast.seat);
  actor.el.style.zIndex = "55";
  void play(
    actor.body,
    [
      { transform: "none", easing: "ease-out" },
      { transform: "translateY(3%) scale(1.05, .94)", offset: 0.09, easing: "cubic-bezier(.2,.7,.4,1)" },
      { transform: "translateY(-25%) rotate(-5deg) scale(1.05)", filter: "brightness(1.25)", offset: 0.29, easing: "cubic-bezier(.6,0,.9,.6)" },
      { transform: "translateY(98%) rotate(4deg) scale(.98)", filter: "brightness(.75) saturate(1.3)", offset: 0.56 },
      { transform: "translateY(98%) rotate(4deg) scale(.98)", filter: "brightness(.75) saturate(1.3)" },
    ],
    { duration: T, fill: "both" },
  );
  // Once it is clear of the surface, nothing below the surface shows. The cut stays put while the card moves.
  const cut = { clipPath: "inset(-90% -90% 16% -90%)" };
  void play(actor.el, [cut, cut], { duration: T * 0.74, delay: T * 0.26, fill: "forwards" });

  const rain = many(12, () => ({ x: random(-0.75, 0.75) * w, at: random(0, 0.22), long: random(0.18, 0.4) * h }));
  on.stage.paint("behind", T, (ctx, t, s) => {
    const open = over(span(t, 0, 0.18)) * (1 - inn(span(t, 0.8, 1)));
    const rx = w * 0.8 * open;
    const ry = h * 0.15 * open;
    if (rx <= 1) return;
    placed(ctx, x, top, 0, 1, () => {
      ctx.save();
      ctx.scale(1, ry / rx);
      const deep = ctx.createRadialGradient(0, 0, rx * 0.1, 0, 0, rx);
      for (const [at, color] of [[0, "#01081f"], [0.55, "#06288a"], [0.88, "#2f8cf0"], [1, "#bfe6ff"]] as const) deep.addColorStop(at, color);
      ctx.fillStyle = deep;
      ctx.beginPath();
      for (let i = 0; i <= 48; i++) {
        const a = (i / 48) * TAU;
        const r = rx * (1 + 0.035 * Math.sin(a * 5 + s * 16) + 0.025 * Math.sin(a * 9 - s * 21));
        ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.fill();
      ctx.restore();
    });
    for (let i = 0; i < 5; i++) {
      const p = span(t, 0.36 + i * 0.09, 0.72 + i * 0.09);
      if (p > 0) ring(ctx, x, top, rx * (0.75 + 0.95 * out(p)), ry * (0.75 + 1.1 * out(p)), 3 * (1 - p) + 0.6, "#9fd8ff", (1 - p) * 0.9);
    }
    glow(ctx, x, top, w * 1.1 * open, "#1f6be0", 0.5);
  });

  /** How high the crown stands at each point of its rim: uneven, with sharp tips. */
  const rim = many(73, (i) => {
    const a = (i / 72) * TAU;
    const tip = (0.5 + 0.5 * Math.cos(11 * a + 0.9 * Math.sin(3 * a))) ** 4;
    return 0.42 + 0.14 * Math.sin(5 * a + 1) + tip * (0.5 + 0.28 * Math.sin(2 * a + 2.2));
  });
  const drops = many(80, (i) => ({
    at: i < 54 ? random(0.35, 0.43) : random(0.56, 0.64),
    dx: i < 54 ? random(-2.6, 2.6) * w : random(-0.7, 0.7) * w,
    up: random(1.4, 3.5) * h,
    r: 0.007 * w + 0.03 * w * Math.random() ** 2.5,
    x: random(-0.4, 0.4) * w,
  }));
  const foam = many(44, () => ({ x: random(-0.62, 0.62) * w, y: random(-0.02, 0.035) * h, r: random(0.012, 0.05) * w, beat: random(0, 9) }));
  const home = way({ x, y: top }, deck, deck.x < x ? 0.28 : -0.28);
  on.stage.paint("front", T, (ctx, t, s) => {
    for (const drop of rain) {
      const p = span(t, drop.at, drop.at + 0.1);
      if (p > 0 && p < 1) line(ctx, [{ x: x + drop.x, y: top - (1 - p) * h - drop.long }, { x: x + drop.x, y: top - (1 - p) * h }], 1.4, "#a9d4ff", 0.6);
      else if (p === 1) {
        const q = span(t, drop.at + 0.1, drop.at + 0.24);
        ring(ctx, x + drop.x * 0.8, top, w * 0.1 * q, h * 0.022 * q, 1, "#cfeaff", 1 - q);
      }
    }
    // The near half of the pool lies over whatever is below it.
    const open = over(span(t, 0, 0.18)) * (1 - inn(span(t, 0.8, 1)));
    if (open > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(x, top, w * 0.8 * open, Math.max(0, h * 0.15 * open), 0, 0, Math.PI);
      ctx.fillStyle = "#0b3fae99";
      ctx.fill();
      ctx.strokeStyle = "#c9ecff";
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    }
    // The crown: a thin wall of water thrown up all round, the far side first.
    const p = span(t, 0.35, 0.7);
    if (p > 0 && p < 1) {
      const lift = Math.sin(Math.PI * p ** 0.62);
      for (const near of [false, true]) {
        const foot: Point[] = [];
        const edge: Point[] = [];
        for (let i = near ? 0 : 36; i <= (near ? 36 : 72); i++) {
          const a = (i / 72) * TAU;
          const wide = 0.52 + 0.34 * p;
          const high = h * 0.6 * lift * rim[i] * (near ? 0.8 : 1);
          foot.push({ x: x + Math.cos(a) * w * wide, y: top + Math.sin(a) * h * 0.13 * wide });
          edge.push({ x: x + Math.cos(a) * w * (wide + 0.26 * lift * rim[i]), y: top + Math.sin(a) * h * 0.13 * wide - high });
        }
        const water = ctx.createLinearGradient(0, top, 0, top - h * 0.6 * lift);
        water.addColorStop(0, "#1d6fe03a");
        water.addColorStop(0.3, "#4da6f799");
        water.addColorStop(0.75, "#c4e8ffd0");
        water.addColorStop(1, "#ffffff");
        shape(ctx, [...foot, ...edge.reverse()], water, near ? 0.72 : 0.95);
        line(ctx, edge, 1.5, "#ffffff", 0.9 * (1 - p));
        // Streaks where the wall is drawn thin.
        foot.reverse().forEach((f, i) => i % 3 === 0 && line(ctx, [f, edge[i]], 1, "#e4f6ff", 0.42 * (1 - p)));
      }
    }
    const churn = fade(span(t, 0.34, 0.66), 0.12, 0.4);
    if (churn > 0)
      for (const f of foam) {
        const bob = Math.sin(s * 34 + f.beat);
        ctx.globalAlpha = churn * 0.9;
        ctx.fillStyle = bob > 0 ? "#ffffff" : "#bfe4ff";
        ctx.beginPath();
        ctx.arc(x + f.x, top + f.y + bob * 2, f.r * churn, 0, TAU);
        ctx.fill();
      }
    ctx.globalAlpha = 1;
    // Water closes over it and throws one last column up.
    const c = span(t, 0.57, 0.8);
    if (c > 0 && c < 1) {
      const high = h * 0.46 * hump(c);
      const half = w * 0.05;
      const water = ctx.createLinearGradient(0, top, 0, top - high);
      water.addColorStop(0, "#3f97f000");
      water.addColorStop(0.4, "#8fcdffd0");
      water.addColorStop(1, "#ffffff");
      ctx.fillStyle = water;
      ctx.beginPath();
      ctx.moveTo(x - half * 4, top);
      ctx.bezierCurveTo(x - half * 0.6, top, x - half * 0.7, top - high * 0.6, x - half * 0.8, top - high);
      ctx.arc(x, top - high, half * 0.8, Math.PI, 0);
      ctx.bezierCurveTo(x + half * 0.7, top - high * 0.6, x + half * 0.6, top, x + half * 4, top);
      ctx.fill();
      // A bead leaves the tip.
      glow(ctx, x, top - high - h * 0.13 * c, half * 2.4, "#bfe6ff");
      line(ctx, [{ x, y: top - high - h * 0.13 * c }, { x: x + 0.01, y: top - high - h * 0.13 * c }], half * 1.3, "#ffffff");
    }
    for (const d of drops) {
      const age = ((t - d.at) * T) / 1000;
      if (age < 0) continue;
      const vy = -d.up + 8.5 * h * age;
      const px = x + d.x + d.dx * age;
      const py = top - d.up * age + 4.25 * h * age * age;
      if (py > top + h * 0.06) continue;
      line(ctx, [{ x: px, y: py }, { x: px - d.dx * 0.012, y: py - vy * 0.012 }], d.r * 2, "#8ccbff", 0.85);
      line(ctx, [{ x: px, y: py }, { x: px - 0.01, y: py }], d.r * 1.2, "#ffffff");
    }
    // Its eyes, looking up from the deep.
    const look = fade(span(t, 0.62, 0.98), 0.25, 0.45);
    const sink = h * 0.045 * span(t, 0.62, 0.98);
    for (const side of [-1, 1])
      placed(ctx, x + side * w * 0.13, top + h * 0.03 + sink, side * 0.16, 1, () => {
        glow(ctx, 0, 0, w * 0.2, "#49b8ff", look);
        ctx.globalAlpha = look;
        ctx.fillStyle = "#f4fcff";
        ctx.beginPath();
        ctx.ellipse(0, 0, w * 0.055, h * 0.012, 0, 0, TAU);
        ctx.fill();
      });
    comet(ctx, home, both(span(t, 0.66, 0.95)), w * 0.2, "#4aa8ff");
    const there = span(t, 0.93, 1);
    if (there > 0) ring(ctx, deck.x, deck.y, 34 * out(there), 20 * out(there), 2, "#bfe6ff", 1 - there);
  });
  void wait(T * 0.92).then(() => on.say("+1", deck, "gain"));
  return wait(T);
}

const ocean: Effect = {
  hit: 60,
  ms: 1150,
  show: (on, cast) => new Map(sources(on, cast).map(({ actor }) => [actor.card.uid, dive(on, actor, cast)])),
};

// ---------------------------------------------------------------- Astral Eyes

const CIRCUS = ["#e8262f", "#2f5bea", "#ffc928"];

/** A digital circus: the jester glitches, a big top turns behind it, and it juggles a ball to every card in hand. */
const astral: Effect = {
  hit: 640,
  ms: 1120,
  show(on, cast) {
    const T = 1120;
    const hand = cast.seat === "bottom" ? cast.before.me.hand.flatMap((c) => on.actor(c.uid) ?? []) : [];
    const goals: Point[] = hand.length ? hand.map((a) => on.at(a)) : many(Math.min(5, cast.before.opponent.hand), (i) => {
      const { x, y } = on.hand("top");
      return { x: x + (i - 2) * 5, y };
    });
    for (const { actor, at } of sources(on, cast)) {
      const { x, y, w, h } = at;
      const split = (px: number) => `drop-shadow(${px}px 0 #ff2a3ccc) drop-shadow(${-px}px 0 #2f6bffcc)`;
      const jolts = [[-4, 5, 0], [5, -8, 3], [-6, 3, -4], [3, 7, 2], [-3, -6, -2], [2, 4, 1]];
      void play(
        actor.body,
        [
          { transform: "none", filter: "none" },
          ...jolts.map(([dx, px, turn]) => ({ transform: `translateX(${dx}%) rotate(${turn}deg) scale(${1.03 + Math.abs(turn) / 90})`, filter: split(px), easing: "steps(1)" })),
          { transform: "translateY(-7%) rotate(-3deg) scale(1.07)", filter: "brightness(1.3)", offset: 0.5, easing: "ease-in-out" },
          { transform: "translateY(2%) rotate(2deg)", offset: 0.78 },
          { transform: "none", filter: "none" },
        ].map((frame, i) => (i > 0 && i <= jolts.length ? { ...frame, offset: 0.02 + i * 0.045 } : frame)),
        { duration: 900 },
      );
      on.stage.paint("behind", T, (ctx, t, s) => {
        const r = w * 1.35 * over(span(t, 0, 0.24));
        const alpha = 1 - span(t, 0.62, 0.95);
        if (r <= 0 || alpha <= 0) return;
        placed(ctx, x, y, s * 1.7, 1, () => {
          ctx.globalAlpha = alpha * 0.95;
          for (let i = 0; i < 16; i++) {
            const a = (i / 16) * TAU;
            const cloth = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
            cloth.addColorStop(0, CIRCUS[i % 2]);
            cloth.addColorStop(0.72, `${CIRCUS[i % 2]}d0`);
            cloth.addColorStop(1, `${CIRCUS[i % 2]}00`);
            ctx.fillStyle = cloth;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.arc(0, 0, r, a, a + TAU / 16);
            ctx.fill();
          }
          for (let i = 0; i < 16; i++) {
            const a = (i / 16) * TAU;
            const lit = (i + Math.floor(s * 14)) % 2 ? 1 : 0.35;
            glow(ctx, Math.cos(a) * r * 0.8, Math.sin(a) * r * 0.8, w * 0.1, CIRCUS[2], lit);
          }
        });
      });
      const shreds = many(26, () => ({ x: random(-0.62, 0.62) * w, y: random(-0.5, 0.5) * h, w: random(0.08, 0.42) * w, h: random(0.012, 0.04) * h, color: [...CIRCUS, "#ffffff"][Math.floor(random(0, 4))], on: random(0, 0.26) }));
      const paper = many(34, (i) => {
        const a = random(-Math.PI, 0);
        return { dx: Math.cos(a) * random(0.6, 2.4) * w, dy: Math.sin(a) * random(1, 2.7) * h, spin: random(-9, 9), size: random(0.03, 0.055) * w, color: CIRCUS[i % 3] };
      });
      const balls = goals.map((goal, i) => {
        const start = { x: x + (i % 2 ? 0.22 : -0.22) * w, y: y - h * 0.3 };
        const peak = Math.min(start.y, goal.y) - h * 0.75;
        return { start, goal, peak: Math.max(peak, w * 0.1 - h * 0.25), color: CIRCUS[i % 3], at: 0.24 + i * 0.012, end: 0.57 + i * 0.012 };
      });
      on.stage.paint("front", T, (ctx, t, s) => {
        for (const shred of shreds) {
          const age = t - shred.on;
          if (age < 0 || age > 0.055) continue;
          ctx.fillStyle = shred.color;
          ctx.fillRect(x + shred.x - shred.w / 2, y + shred.y, shred.w, shred.h);
        }
        const burst = ((t - 0.3) * T) / 1000;
        if (burst > 0)
          for (const p of paper)
            placed(ctx, x + (p.dx * (1 - Math.exp(-3 * burst))) / 2, y - h * 0.2 + (p.dy * (1 - Math.exp(-3 * burst))) / 2 + 1.1 * h * burst ** 2, p.spin * burst, 1, () => {
              ctx.globalAlpha = 1 - span(t, 0.7, 0.98);
              ctx.fillStyle = p.color;
              ctx.fillRect(-p.size, -p.size * Math.cos(p.spin * burst * 1.6), p.size * 2, p.size * 2 * Math.cos(p.spin * burst * 1.6));
            });
        for (const ball of balls) {
          const p = span(t, ball.at, ball.end);
          if (p > 0 && p < 1) {
            // Thrown up, then falling: slow at the top like the real thing.
            const at = (q: number): Point => ({
              x: mix(ball.start.x, ball.goal.x, q),
              y: (1 - q) ** 2 * ball.start.y + 2 * q * (1 - q) * ball.peak + q * q * ball.goal.y,
            });
            for (let i = 8; i > 0; i--) if (p - i * 0.025 > 0) glow(ctx, at(p - i * 0.025).x, at(p - i * 0.025).y, w * 0.12 * (1 - i / 10), ball.color, 0.35);
            const { x: bx, y: by } = at(p);
            const r = Math.max(6, w * 0.085);
            placed(ctx, bx, by, s * 13, 1, () => {
              ctx.fillStyle = ball.color;
              ctx.beginPath();
              ctx.arc(0, 0, r, 0, TAU);
              ctx.fill();
              ctx.strokeStyle = ball.color === CIRCUS[2] ? CIRCUS[0] : CIRCUS[2];
              ctx.lineWidth = r * 0.42;
              ctx.beginPath();
              ctx.moveTo(-r * 0.95, 0);
              ctx.lineTo(r * 0.95, 0);
              ctx.stroke();
            });
            glow(ctx, bx - r * 0.35, by - r * 0.4, r * 0.7, "#ffffff", 0.9);
          }
          const land = span(t, ball.end, ball.end + 0.28);
          if (land > 0 && land < 1) {
            ring(ctx, ball.goal.x, ball.goal.y, w * 0.6 * out(land), w * 0.6 * out(land), 4 * (1 - land), ball.color, 1 - land);
            for (let i = 0; i < 9; i++) {
              const a = (i / 9) * TAU + ball.at * 40;
              const r = w * 0.62 * out(land);
              placed(ctx, ball.goal.x + Math.cos(a) * r, ball.goal.y + Math.sin(a) * r + land * land * 26, a + land * 7, 1, () => shape(ctx, star(5, w * 0.055, 0.45), CIRCUS[i % 3], 1 - land));
            }
          }
        }
      });
    }
    hand.forEach((actor, i) => {
      const delay = T * (0.57 + i * 0.012);
      void play(actor.body, [{ transform: "none" }, { transform: "translateY(4%) scale(1.03, .95)" }, { transform: "translateY(-8%) scale(.99, 1.03)" }, { transform: "none" }], { duration: 380, delay, easing: "ease-out" });
      void pop(actor, ".cost", delay);
      void wait(delay).then(() => on.say("−1", { x: goals[i].x - on.at(actor).w * 0.3, y: goals[i].y - on.at(actor).h * 0.3 }, "gain"));
    });
    if (!hand.length && goals.length) void wait(T * 0.58).then(() => on.say("−1", on.hand(cast.seat), "gain"));
  },
};

// ---------------------------------------------------------------- Evil Eyes

/** A glass bead against the evil eye: dark blue, white, light blue, black. `open` is how far it is open, `look` where it looks. */
function bead(ctx: Brush, x: number, y: number, r: number, open: number, look: Point): void {
  if (r <= 0 || open <= 0) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, Math.min(1, open));
  const disc = (px: number, py: number, size: number, color: string | CanvasGradient) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(px * r, py * r, size * r, 0, TAU);
    ctx.fill();
  };
  const glass = ctx.createRadialGradient(-r * 0.35, -r * 0.4, 0, 0, 0, r);
  glass.addColorStop(0, "#3f7dff");
  glass.addColorStop(0.55, "#1540c8");
  glass.addColorStop(1, "#071a70");
  disc(0, 0, 1, glass);
  disc(look.x * 0.6, look.y * 0.6, 0.64, "#f7fbff");
  disc(look.x, look.y, 0.43, "#4db8f5");
  disc(look.x * 1.3, look.y * 1.3, 0.21, "#05070f");
  // Light on the glass.
  disc(look.x - 0.07, look.y - 0.09, 0.06, "#ffffff");
  ctx.strokeStyle = "#ffffffb0";
  ctx.lineCap = "round";
  ctx.lineWidth = r * 0.08;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.83, Math.PI * 1.08, Math.PI * 1.42);
  ctx.stroke();
  ctx.restore();
}

/** A bead against the evil eye opens over a whirlpool, stares at the costliest cards and lashes out: each takes its mark and burns blue. */
const evil: Effect = {
  hit: 660,
  ms: 1160,
  show(on, cast) {
    const T = 1160;
    const mine = cast.after.lanes.flat().filter((c) => c?.owner === cast.seat);
    const cost = Math.max(...mine.map((c) => c!.def.cost));
    const chosen = mine.filter((c) => c!.def.cost === cost).flatMap((c) => on.actor(c!.uid) ?? []);
    for (const { actor, at } of sources(on, cast)) {
      const { x, y, w, h } = at;
      /** On the forehead of the figure in the picture. */
      const eye = { x: x + w * 0.15, y: y - h * 0.32 };
      void play(actor.body, [{ transform: "none", filter: "none" }, { transform: "scale(1.09)", filter: "brightness(.72) contrast(1.25) saturate(1.5)", offset: 0.3 }, { transform: "scale(1.12)", filter: "brightness(1.5)", offset: 0.55 }, { transform: "none", filter: "none" }], { duration: 980, easing: "ease-in-out" });
      on.stage.paint("behind", T, (ctx, t, s) => {
        const show = fade(t, 0.18, 0.35);
        const r = w * 1.45 * out(span(t, 0, 0.3));
        glow(ctx, x, y, r * 1.05, "#0a3bb8", show);
        for (let arm = 0; arm < 9; arm++) {
          const points = many(22, (i) => {
            const q = i / 21;
            const a = (arm / 9) * TAU + (1 - q) * 3.3 + s * 4.6;
            return { x: x + Math.cos(a) * r * q, y: y + Math.sin(a) * r * q };
          });
          band(ctx, points, (q) => w * 0.075 * hump(q), arm % 3 ? "#1238b0" : "#2f8dff", show * 0.7);
          band(ctx, points, (q) => w * 0.018 * hump(q), "#d6f0ff", show * 0.7);
        }
      });
      const lashes = chosen.filter((c) => c !== actor).flatMap((target) =>
        many(3, (i) => ({ goal: on.at(target), bow: [-0.34, 0.05, 0.34][i], beat: random(0, 6), at: 0.3 + i * 0.018 })),
      );
      on.stage.paint("front", T, (ctx, t, s) => {
        for (const lash of lashes) {
          const head = both(span(t, lash.at, 0.57));
          const gone = span(t, 0.66, 0.84);
          if (head <= 0 || gone >= 1) continue;
          const path = way(eye, lash.goal, lash.bow);
          const points = many(27, (i) => {
            const q = mix(gone, head, i / 26);
            const p = path(q);
            const sway = Math.sin(q * 13 - s * 21 + lash.beat) * w * 0.07 * hump(q);
            return { x: p.x + sway, y: p.y + sway * 0.6 };
          });
          const thick = (q: number) => w * 0.05 * (1.1 - q);
          band(ctx, points, (q) => thick(q) * 1.9, "#061a5c", 0.8);
          band(ctx, points, thick, "#2467ff");
          band(ctx, points, (q) => thick(q) * 0.3, "#ffffff");
          if (head < 1) glow(ctx, points[26].x, points[26].y, w * 0.24, "#5cc0ff");
        }
        const open = over(span(t, 0.06, 0.28)) * (1 - inn(span(t, 0.72, 0.92)));
        if (open <= 0) return;
        const r = w * 0.36 * open;
        glow(ctx, eye.x, eye.y, w * 1.05 * open, "#2a6bff", 0.9);
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * TAU + s * 0.8;
          const long = r * 1.15 + w * (0.2 + 0.07 * Math.sin(s * 23 + i * 2.4)) * open;
          line(ctx, [{ x: eye.x + Math.cos(a) * r * 1.1, y: eye.y + Math.sin(a) * r * 1.1 }, { x: eye.x + Math.cos(a) * long, y: eye.y + Math.sin(a) * long }], w * 0.014, i % 2 ? "#ffffff" : "#6cc6ff", 0.7 * open);
        }
        // It looks at each card it has chosen, one after the other.
        const goal = lashes.length ? lashes[Math.min(lashes.length - 1, Math.floor(span(t, 0.2, 0.62) * lashes.length))].goal : eye;
        const far = Math.hypot(goal.x - eye.x, goal.y - eye.y) || 1;
        const stare = span(t, 0.2, 0.3) * 0.13;
        bead(ctx, eye.x, eye.y, r, open, { x: ((goal.x - eye.x) / far) * stare, y: ((goal.y - eye.y) / far) * stare });
      });
    }
    for (const target of chosen) {
      const start = T * 0.55;
      void play(target.body, [{ transform: "none", filter: "none" }, { transform: "scale(1.1) rotate(-1.5deg)", filter: "brightness(1.7) saturate(1.6)", offset: 0.25 }, { transform: "scale(1.03) rotate(1deg)", filter: "brightness(1.2)", offset: 0.6 }, { transform: "none", filter: "none" }], { duration: 500, delay: start, easing: "ease-out" });
      const { w, h } = on.at(target);
      const tongues = many(70, (i) => ({ side: i % 4, u: random(0, 1), at: random(0, 0.5), high: random(0.12, 0.42), r: random(0.06, 0.15), sway: random(0, 6) }));
      on.stage.paint("front", T - start, (ctx, t, s) => {
        const { x, y } = on.at(target);
        for (const f of tongues) {
          const p = span(t, f.at, f.at + 0.5);
          if (p <= 0 || p >= 1) continue;
          const px = f.side < 2 ? (f.u - 0.5) * w : (f.side === 2 ? -0.5 : 0.5) * w;
          const py = f.side < 2 ? 0.5 * h - f.side * h : (f.u - 0.5) * h;
          const fx = x + px + Math.sin(s * 15 + f.sway) * w * 0.05 * p;
          const fy = y + py - h * f.high * out(p);
          const r = w * f.r * (1 - p) * 1.35;
          const lean = Math.sin(s * 19 + f.sway) * 0.45;
          glow(ctx, fx, fy, r * 2.2, "#1450ff", 0.7 * (1 - p));
          flame(ctx, fx, fy, r, lean, "#1f5cff", 0.8 * (1 - p));
          flame(ctx, fx, fy + r * 0.15, r * 0.55, lean, "#9be4ff", 0.75 * (1 - p));
        }
        // The mark of the bead, pressed onto the card.
        const press = out(span(t, 0, 0.2));
        ctx.globalAlpha = 1 - span(t, 0.5, 0.85);
        bead(ctx, x, y - h * 0.24, w * mix(0.42, 0.2, press), Math.min(1, press * 3), { x: 0, y: 0 });
      }, start);
    }
  },
};

// ---------------------------------------------------------------- Gentle Eyes

/** The stars of Scorpius, as shares of a card, and which of them are joined. */
const SCORPIUS = [[0.3, -0.4], [0.37, -0.29], [0.34, -0.16], [0.2, -0.26], [0.1, -0.16], [0.05, -0.03], [0.02, 0.1], [-0.02, 0.23], [-0.12, 0.32], [-0.26, 0.33], [-0.36, 0.25], [-0.35, 0.13], [-0.25, 0.1]];
const JOINED = [[0, 3], [1, 3], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 8], [8, 9], [9, 10], [10, 11], [11, 12]];
const BLOOMS = ["#fff4e4", "#ffd3c0", "#f9b9cb", "#fbe3ee", "#e6efd2"];

/** Silk winds around it, its constellation lights up, and petals from the bouquet drift over to the deck. */
const gentle: Effect = {
  hit: 420,
  ms: 1180,
  show(on, cast) {
    const T = 1180;
    const deck = on.deck(cast.seat);
    for (const { actor, at } of sources(on, cast)) {
      const { x, y, w, h } = at;
      void play(actor.body, [{ transform: "none", filter: "none" }, { transform: "translateY(-3%) scale(1.04)", filter: "brightness(1.18)", offset: 0.4 }, { transform: "none", filter: "none" }], { duration: 1050, easing: "ease-in-out" });
      const silk = (near: boolean) => (ctx: Brush, t: number, s: number) => {
        const from = both(span(t, 0.42, 0.95));
        const to = both(span(t, 0, 0.55));
        for (const half of [0, 1]) {
          const at = (u: number) => {
            const a = u * TAU * 1.35 + half * Math.PI + s * 1.6;
            return { x: x + Math.cos(a) * w * (0.68 + 0.05 * Math.sin(u * 9)), y: y + h * 0.56 - u * h * 1.12 + Math.sin(a) * h * 0.07, near: Math.sin(a) > 0, flat: Math.abs(Math.sin(a + 0.5)) };
          };
          for (let i = 0; i < 60; i++) {
            const u = i / 60;
            if (u < from || u > to) continue;
            const a = at(u);
            if (a.near !== near) continue;
            const b = at(u + 1 / 58);
            const wide = w * (0.02 + 0.075 * a.flat) * hump(span(u, from - 0.05, to + 0.05)) ** 0.5;
            shape(ctx, [{ x: a.x, y: a.y - wide }, { x: b.x, y: b.y - wide }, { x: b.x, y: b.y + wide }, { x: a.x, y: a.y + wide }], `hsl(${262 - 34 * a.flat} 88% ${42 + 34 * a.flat}%)`, near ? 0.8 : 0.95);
            line(ctx, [{ x: a.x, y: a.y - wide }, { x: b.x, y: b.y - wide }], 1.2, "#f0f3ff", 0.9);
            line(ctx, [{ x: a.x, y: a.y + wide * 0.45 }, { x: b.x, y: b.y + wide * 0.45 }], 1, "#c5d6ff", 0.4);
          }
        }
      };
      on.stage.paint("behind", T, (ctx, t, s) => {
        glow(ctx, x, y, w * 1.35, "#6a5cf0", 0.8 * fade(t, 0.3, 0.4));
        silk(false)(ctx, t, s);
      });
      const bouquet = { x: x - w * 0.24, y: y + h * 0.16 };
      const loose = many(26, (i) => ({ a: random(-2.9, -0.1), reach: random(0.6, 1.5) * w, at: random(0.12, 0.36), spin: random(-5, 5), size: random(0.035, 0.065) * w, color: BLOOMS[i % 5], sway: random(0, 6) }));
      const sent = many(11, (i) => ({ path: way(bouquet, { x: deck.x + random(-9, 9), y: deck.y + random(-5, 5) }, (deck.x < x ? 1 : -1) * random(0.12, 0.42)), at: 0.36 + i * 0.02, size: random(0.045, 0.07) * w, color: BLOOMS[i % 5], spin: random(-8, 8) }));
      on.stage.paint("front", T, (ctx, t, s) => {
        silk(true)(ctx, t, s);
        const dim = 1 - span(t, 0.72, 0.95);
        JOINED.forEach(([a, b], i) => {
          const p = out(span(t, 0.08 + i * 0.03, 0.2 + i * 0.03));
          const [ax, ay] = SCORPIUS[a];
          const [bx, by] = SCORPIUS[b];
          if (p > 0) line(ctx, [{ x: x + ax * w, y: y + ay * h }, { x: x + mix(ax, bx, p) * w, y: y + mix(ay, by, p) * h }], Math.max(1.2, w * 0.012), "#cfd8ff", 0.95 * dim);
        });
        SCORPIUS.forEach(([sx, sy], i) => {
          const p = over(span(t, 0.05 + i * 0.03, 0.15 + i * 0.03));
          // Antares, the scorpion's heart, is the red one.
          const heart = i === 4;
          twinkle(ctx, x + sx * w, y + sy * h, w * (heart ? 0.12 : 0.075) * p * (1 + 0.18 * Math.sin(s * 17 + i)), heart ? "#ff8a9a" : "#9fb2ff", dim);
        });
        for (const f of loose) {
          const p = span(t, f.at, f.at + 0.62);
          if (p <= 0 || p >= 1) continue;
          const r = f.reach * out(p);
          petal(ctx, bouquet.x + Math.cos(f.a) * r + Math.sin(s * 5 + f.sway) * w * 0.06, bouquet.y + Math.sin(f.a) * r * 0.9 + p * p * h * 0.6, f.spin * p + f.sway, f.size, f.color, fade(p, 0.1, 0.35));
        }
        for (const f of sent) {
          const p = both(span(t, f.at, f.at + 0.4));
          if (p <= 0 || p >= 1) continue;
          const at = f.path(p);
          glow(ctx, at.x, at.y, f.size * 2.6, "#b9a8ff", 0.5);
          petal(ctx, at.x, at.y, f.spin * p, f.size * (1 - 0.3 * p), f.color, fade(p, 0.1, 0.12));
        }
        const there = span(t, 0.82, 1);
        if (there > 0) {
          glow(ctx, deck.x, deck.y, 46, "#a99bff", hump(there));
          for (let i = 0; i < 7; i++) petal(ctx, deck.x + Math.cos((i / 7) * TAU) * 26 * out(there), deck.y + Math.sin((i / 7) * TAU) * 18 * out(there), (i / 7) * TAU + Math.PI / 2, 5, BLOOMS[i % 5], 1 - there);
        }
      });
    }
    void wait(T * 0.84).then(() => on.say("−1", deck, "gain"));
  },
};

// ---------------------------------------------------------------- Stella Eyes

/** Embers of every destroyed card gather into one red star, which is hurled at the mark on the meter. */
const stella: Effect = {
  hit: 740,
  ms: 1120,
  show(on, cast) {
    const T = 1120;
    let mark = on.mark();
    const up = cast.seat === "bottom" ? -1 : 1;
    for (const { actor, at } of sources(on, cast)) {
      const { x, y, w, h } = at;
      const heart = { x, y: y - h * 0.12 };
      void play(
        actor.body,
        [
          { transform: "none", filter: "none" },
          { transform: "scale(1.06)", filter: "brightness(1.35) saturate(1.3)", offset: 0.36 },
          { transform: "scale(.96)", filter: "brightness(1.1)", offset: 0.45 },
          { transform: `translate(${mark.x < x ? 5 : -5}%, 2%) scale(1.02)`, filter: "brightness(2)", offset: 0.5 },
          { transform: "none", filter: "none" },
        ],
        { duration: 1000, easing: "ease-in-out" },
      );
      const embers = many(46, (i) => {
        const a = random(0, TAU);
        const far = random(1.4, 3.4) * w;
        return { path: way({ x: x + Math.cos(a) * far, y: y + Math.sin(a) * far }, heart, random(-0.5, 0.5)), at: random(0, 0.2), size: random(0.03, 0.07) * w, spin: random(-9, 9), color: ["#e3202b", "#ff5a4d", "#f7ece6", "#5c0d14"][i % 4] };
      });
      on.stage.paint("behind", T, (ctx, t) => {
        glow(ctx, x, y, w * 1.4 * out(span(t, 0.05, 0.4)), "#d0141f", 0.85 * (1 - span(t, 0.46, 0.7)));
      });
      on.stage.paint("front", T, (ctx, t, s) => {
        // The mark may still be on its way from the turn's own pull. After the blow it moves on alone.
        if (t < 0.66) mark = on.mark();
        const flight = way(heart, mark, 0.1 * up);
        for (const e of embers) {
          const p = span(t, e.at, e.at + 0.2);
          if (p <= 0 || p >= 1) continue;
          const at = e.path(p ** 1.7);
          const back = e.path(Math.max(0, p - 0.09) ** 1.7);
          line(ctx, [back, at], e.size * 0.7, "#ff4a3a", 0.5 * fade(p, 0.25, 0.1));
          placed(ctx, at.x, at.y, e.spin * p, 1, () => shape(ctx, [{ x: 0, y: -e.size * 1.5 }, { x: e.size, y: e.size * 0.7 }, { x: -e.size * 0.8, y: e.size }], e.color, fade(p, 0.25, 0.1)));
        }
        const grown = over(span(t, 0.12, 0.4));
        const go = inn(span(t, 0.46, 0.66));
        if (grown > 0 && t < 0.66) {
          const r = w * 0.46 * grown * (1 - 0.35 * go);
          for (let i = 9; i >= 0; i--) {
            const back = Math.max(0, go - i * 0.05);
            if (i && back <= 0) continue;
            const p = flight(back);
            glow(ctx, p.x, p.y, r * (1.9 - i * 0.13), "#ff2a35", 0.75 * (1 - i / 10));
          }
          const p = flight(go);
          placed(ctx, p.x, p.y, s * 5 + go * 9, 1, () => {
            shape(ctx, star(5, r * 1.14, 0.46), "#fff3ec");
            shape(ctx, star(5, r, 0.44), "#e0141f");
            // Facets, so that it reads as a cut stone and not a sticker.
            star(5, r, 0.44).forEach((tip, i, all) => i % 2 === 0 && shape(ctx, [{ x: 0, y: 0 }, tip, all[(i + 1) % 10]], "#8d0a14", 0.75));
          });
          glow(ctx, p.x, p.y, r * 0.7, "#ffd9cc", 0.8);
        }
        const hit = span(t, 0.66, 1);
        if (hit <= 0) return;
        const blast = out(hit);
        glow(ctx, mark.x, mark.y, 130 * (1 - hit) + 20, "#ff3a35", 1 - hit);
        ring(ctx, mark.x, mark.y, 95 * blast, 95 * blast, 6 * (1 - hit) + 0.5, "#ffe2d6", 1 - hit);
        ring(ctx, mark.x, mark.y, 60 * blast, 60 * blast, 9 * (1 - hit) + 0.5, "#e0141f", 1 - hit);
        placed(ctx, mark.x, mark.y, 0.3, 1, () => shape(ctx, star(5, 78 * blast, 0.3), "#ff5a4d", (1 - hit) * 0.7));
        // The shove itself runs along the meter, toward the other side.
        for (let i = 0; i < 9; i++) {
          const run = 24 + 120 * out(span(hit, i * 0.03, 0.7 + i * 0.03));
          line(ctx, [{ x: mark.x + (i - 4) * 4, y: mark.y + up * run * 0.45 }, { x: mark.x + (i - 4) * 4, y: mark.y + up * run }], 2.4, i % 2 ? "#ffd9cc" : "#ff4a3a", (1 - hit) * 0.95);
        }
      });
    }
  },
};

// ---------------------------------------------------------------- Wicked Eyes

/** A whale seen from the side, one unit long, swimming right. */
const WHALE = "M.5 .01C.44-.1 .2-.155 0-.13-.16-.11-.3-.045-.43-.012-.49-.05-.54-.12-.62-.15-.605-.08-.58-.03-.55 0-.585 .03-.61 .08-.615 .14-.54 .115-.485 .05-.43 .018-.3 .04-.14 .1 .06 .115 .26 .13 .44 .1 .5 .01Z";
const FIN = "M.17 .07C.12 .18 .02 .28-.09 .31-.07 .22-.02 .13 .04 .08Z";

/** The sea takes the card along: light from above, a shoal circling it, and the whale from its picture passing by. */
const wicked: Effect = {
  hit: 0,
  ms: 1150,
  show(on, cast) {
    const T = 1150;
    for (const { actor, at: first } of sources(on, cast)) {
      const { w, h } = first;
      const turn = cast.seat === "bottom" ? 1 : -1;
      void play(actor.body, [{ filter: "none" }, { filter: "brightness(1.35) saturate(1.3)", offset: 0.4 }, { filter: "brightness(1.6)", offset: 0.62 }, { filter: "none" }], { duration: 1080 });
      const shoal = many(22, (i) => ({ a: (i / 22) * TAU + random(-0.2, 0.2), r: random(0.8, 1.15), up: random(-0.42, 0.42), size: random(0.07, 0.12) * w }));
      const swim = (near: boolean) => (ctx: Brush, t: number, s: number) => {
        const { x, y } = on.at(actor);
        const show = fade(t, 0.15, 0.3);
        for (const fish of shoal) {
          const a = fish.a + turn * s * 5.2;
          if (Math.sin(a) > 0 !== near) continue;
          const wide = w * fish.r * (0.5 + 0.35 * out(span(t, 0, 0.3)) + 0.5 * inn(span(t, 0.65, 1)));
          const heading = -Math.sin(a) * turn;
          placed(ctx, x + Math.cos(a) * wide, y + fish.up * h + Math.sin(a) * h * 0.12, 0, fish.size * (0.8 + 0.3 * Math.sin(a)), () => {
            ctx.scale(heading < 0 ? -1 : 1, 1);
            ctx.globalAlpha = show;
            ctx.fillStyle = near ? "#04303f" : "#0b5a70";
            ctx.strokeStyle = "#8ff2ff";
            ctx.lineWidth = 0.13;
            ctx.beginPath();
            ctx.moveTo(1, 0);
            ctx.quadraticCurveTo(0.2, -0.55, -0.6, 0);
            ctx.lineTo(-1.1, -0.42 + 0.2 * Math.sin(s * 40 + fish.a));
            ctx.lineTo(-0.95, 0);
            ctx.lineTo(-1.1, 0.42 + 0.2 * Math.sin(s * 40 + fish.a));
            ctx.lineTo(-0.6, 0);
            ctx.quadraticCurveTo(0.2, 0.55, 1, 0);
            ctx.stroke();
            ctx.fill();
          });
        }
      };
      on.stage.paint("behind", T, (ctx, t, s) => {
        const { x, y } = on.at(actor);
        const show = fade(t, 0.2, 0.4);
        glow(ctx, x, y, w * 1.6, "#12b5d8", show);
        glow(ctx, x, y - h * 0.3, w * 0.9, "#c9fbff", show * 0.7);
        swim(false)(ctx, t, s);
      });
      const bubbles = many(34, () => ({ x: random(-0.6, 0.6) * w, y: random(-0.1, 0.55) * h, up: random(0.5, 1.3) * h, r: random(0.018, 0.06) * w, at: random(0.05, 0.62), sway: random(0, 6) }));
      const whale = new Path2D(WHALE);
      const fin = new Path2D(FIN);
      on.stage.paint("front", T, (ctx, t, s) => {
        const { x, y } = on.at(actor);
        const show = fade(t, 0.2, 0.4);
        // Shafts of light from the surface.
        for (let i = 0; i < 5; i++) {
          const lean = (i - 2) * w * 0.3 + Math.sin(s * 2 + i) * w * 0.05;
          const shaft = ctx.createLinearGradient(0, y - h * 0.85, 0, y + h * 0.7);
          shaft.addColorStop(0, "#d6fcff00");
          shaft.addColorStop(0.3, "#d6fcff80");
          shaft.addColorStop(1, "#5fe3ff00");
          ctx.globalCompositeOperation = "lighter";
          shape(ctx, [{ x: x + lean * 0.7 - w * 0.05, y: y - h * 0.85 }, { x: x + lean * 0.7 + w * 0.05, y: y - h * 0.85 }, { x: x + lean * 1.3 + w * 0.17, y: y + h * 0.7 }, { x: x + lean * 1.3 - w * 0.09, y: y + h * 0.7 }], shaft, show * 0.55);
          ctx.globalCompositeOperation = "source-over";
        }
        swim(true)(ctx, t, s);
        const p = span(t, 0.08, 0.92);
        placed(ctx, x + turn * mix(-2.1, 2.1, both(p) * 0.5 + p * 0.5) * w, y + turn * mix(0.42, -0.42, p) * h + Math.sin(p * 7) * h * 0.03, -0.2, w * 2.1, () => {
          ctx.scale(turn, 1 + 0.03 * Math.sin(s * 9));
          ctx.globalAlpha = fade(p, 0.14, 0.16) * 0.93;
          const skin = ctx.createLinearGradient(0, -0.16, 0, 0.16);
          skin.addColorStop(0, "#1d87a0");
          skin.addColorStop(0.45, "#0a4254");
          skin.addColorStop(1, "#052430");
          ctx.shadowColor = "#5feaff";
          ctx.shadowBlur = 16;
          ctx.fillStyle = skin;
          ctx.fill(whale);
          ctx.shadowBlur = 0;
          ctx.strokeStyle = "#a6f6ff";
          ctx.lineWidth = 0.007;
          ctx.stroke(whale);
          // The grooves of its throat, its fin and its eye.
          ctx.save();
          ctx.clip(whale);
          ctx.strokeStyle = "#6fd3e655";
          for (let i = 0; i < 6; i++) {
            ctx.beginPath();
            ctx.moveTo(0.5, 0.03 + i * 0.014);
            ctx.quadraticCurveTo(0.25, 0.05 + i * 0.022, -0.08, 0.035 + i * 0.02);
            ctx.stroke();
          }
          ctx.restore();
          ctx.fillStyle = "#083a4b";
          ctx.fill(fin);
          ctx.strokeStyle = "#7fe3f5";
          ctx.stroke(fin);
          ctx.fillStyle = "#eaffff";
          ctx.beginPath();
          ctx.arc(0.33, 0.015, 0.009, 0, TAU);
          ctx.fill();
        });
        for (const b of bubbles) {
          const q = span(t, b.at, b.at + 0.38);
          if (q <= 0 || q >= 1) continue;
          const bx = x + b.x + Math.sin(s * 9 + b.sway) * w * 0.035;
          const by = y + b.y - b.up * q;
          ring(ctx, bx, by, b.r, b.r, 1.3, "#dcfdff", fade(q, 0.1, 0.25));
          glow(ctx, bx - b.r * 0.35, by - b.r * 0.35, b.r * 0.6, "#ffffff", fade(q, 0.1, 0.25));
        }
        // The stroke of its tail as it leaves.
        for (const wave of [0, 0.09]) {
          const q = span(t, 0.56 + wave, 0.9 + wave);
          ring(ctx, x, y, w * 1.05 * out(q), h * 0.75 * out(q), 5 * (1 - q) + 0.4, "#aef6ff", q > 0 ? (1 - q) * 0.9 : 0);
        }
      });
    }
  },
};

export const ETERNAL: Record<EternalSound, Effect> = {
  "ocean-eyes": ocean,
  "astral-eyes": astral,
  "evil-eyes": evil,
  "gentle-eyes": gentle,
  "stella-eyes": stella,
  "wicked-eyes": wicked,
};
