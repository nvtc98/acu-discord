/**
 * Moonlit, Starlit and Sunlit Eyes: the card leaps into the sky, draws in the power it destroys, shoots it
 * down into every card that gains, and slams back onto the table. As grand as an eternal card, and longer.
 */
import { board, gainers, leavers, sources, type Actor, type Cast, type Effect, type Place, type Table } from "./cast";
import { play, wait } from "./motion";
import type { BargainSound } from "./score";
import {
  both, comet, fade, glow, hump, inn, line, many, mix, out, petal, placed, random, ring, shape, span, star, twinkle, way,
  type Brush, type Point,
} from "./stage";

const TAU = Math.PI * 2;
const T = 1500;
/** The moments of the flight, as shares of its length. */
const UP = 0.24;
const FULL = 0.5;
const HIT = 0.7;
const DOWN = 0.87;

interface Sky {
  /** Darkens the table, so that the card in the sky is the only light. */
  night: string;
  color: string;
  core: string;
  /** What shines behind the card. `full` runs from 0 to 1 while it draws in power. */
  aura(ctx: Brush, at: Place, full: number, t: number, s: number): void;
  /** One splinter of light flying off a card that was hit: `a` its direction, `p` how far it is. */
  splinter(ctx: Brush, x: number, y: number, a: number, p: number, w: number): void;
}

/** Paints around a card without covering it, as if behind it but above all others. */
function around(ctx: Brush, { x, y, w, h }: Place, paint: () => void): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(-5000, -5000, 10000, 10000);
  ctx.roundRect(x - w / 2, y - h / 2, w, h, w * 0.07);
  ctx.clip("evenodd");
  paint();
  ctx.restore();
}

/** Where the picture of a card is at this moment: it flies while its place on the table stays. */
const aloft = (on: Table, actor: Actor): Place => on.at({ ...actor, el: actor.body });

const placesOf = (on: Table, uids: number[]): Place[] =>
  uids.flatMap((uid) => {
    const actor = on.actor(uid);
    return actor ? [on.at(actor)] : [];
  });

function ascend(on: Table, cast: Cast, look: Sky, from: Point[], goals: Place[]): void {
  const flyers = sources(on, cast);
  flyers.forEach(({ actor, at: home }, n) => {
    const { w, h } = home;
    // Up the window, but never out of it: the enemy's back row comes towards the player instead.
    const lift = Math.max(h * 0.84, home.y - h) - home.y;
    const high = { translate: `0 ${lift}px`, scale: "1.5" };
    void play(actor.el, [{ zIndex: 70 }, { zIndex: 70 }], { duration: T });
    // `translate` and `scale` leave `transform` to whatever else moves the card meanwhile.
    void play(
      actor.body,
      [
        { translate: "0 0", scale: "1", rotate: "0deg", filter: "brightness(1)", easing: "ease-out" },
        { translate: `0 ${h * 0.06}px`, scale: "1.06 .88", rotate: "0deg", filter: "brightness(1.2)", offset: 0.07, easing: "cubic-bezier(.1,.8,.3,1)" },
        { ...high, rotate: "-5deg", filter: "brightness(1.25)", offset: UP, easing: "ease-in-out" },
        { translate: `0 ${lift - h * 0.05}px`, scale: "1.55", rotate: "3deg", filter: "brightness(1.5)", offset: FULL, easing: "ease-out" },
        { translate: `0 ${lift + h * 0.05}px`, scale: "1.68", rotate: "0deg", filter: "brightness(2)", offset: 0.55, easing: "ease-in-out" },
        { ...high, rotate: "0deg", filter: "brightness(1.4)", offset: 0.78, easing: "cubic-bezier(.7,0,1,.6)" },
        { translate: "0 0", scale: "1.1 .86", rotate: "0deg", filter: "brightness(1.7)", offset: DOWN, easing: "ease-out" },
        { translate: "0 0", scale: ".97 1.05", rotate: "0deg", filter: "brightness(1.1)", offset: 0.94 },
        { translate: "0 0", scale: "1", rotate: "0deg", filter: "brightness(1)" },
      ],
      { duration: T },
    );
    void wait(T * DOWN).then(() => on.shake(7));

    const shots = goals.filter((g) => Math.hypot(g.x - home.x, g.y - home.y) > 4);
    const sparks = many(26, () => ({ a: random(0, TAU), r: random(0.9, 2.1), at: random(0.1, 0.5), size: random(0.05, 0.12) }));
    on.stage.paint("front", T, (ctx, t, s) => {
      const at = aloft(on, actor);
      const full = span(t, UP, FULL);
      const flight = fade(t, UP * 0.8, 0.2);

      around(ctx, at, () => {
        if (!n) {
          ctx.globalAlpha = flight * 0.62;
          ctx.fillStyle = look.night;
          ctx.fillRect(-5000, -5000, 10000, 10000);
          ctx.globalAlpha = 1;
        }
        // The shadow it leaves on the table.
        placed(ctx, home.x, home.y, 0, 1, () => {
          ctx.globalAlpha = flight * 0.5;
          ctx.fillStyle = "#000000";
          ctx.beginPath();
          ctx.ellipse(0, h * 0.3, w * 0.55, h * 0.16, 0, 0, TAU);
          ctx.fill();
        });
        const trail = Math.sin(Math.PI * span(t, 0.05, UP + 0.08));
        line(ctx, [{ x: home.x, y: home.y + h * 0.3 }, at], w * 0.7, look.color, trail * 0.22);
        line(ctx, [{ x: home.x, y: home.y + h * 0.3 }, at], w * 0.24, look.core, trail * 0.4);
        ctx.globalAlpha = span(t, 0.1, UP) * (1 - span(t, 0.76, DOWN));
        look.aura(ctx, at, full, t, s);
        ctx.globalAlpha = 1;
        for (const { a, r, at: late, size } of sparks) {
          const p = span(t, late, late + 0.16);
          const far = r * w * (1 - inn(p)) + w * 0.3;
          glow(ctx, at.x + Math.cos(a + p) * far, at.y + Math.sin(a + p) * far, w * size, look.core, hump(p));
        }
      });

      // Power streams in from what is destroyed.
      from.forEach((source, i) =>
        many(3, (k) => {
          const late = (i % 6) * 0.012 + k * 0.035;
          comet(ctx, way(source, at, (i % 2 ? 1 : -1) * (0.16 + k * 0.08)), inn(span(t, UP - 0.02 + late, FULL - 0.1 + late)) * 0.6 + span(t, UP - 0.02 + late, FULL - 0.1 + late) * 0.4, w * 0.2, look.color, look.core);
        }),
      );
      // It is full: a flash, then the volley.
      const flash = span(t, FULL, FULL + 0.14);
      if (flash > 0 && flash < 1) {
        glow(ctx, at.x, at.y, w * 2.6 * out(flash), look.core, 1 - flash);
        ring(ctx, at.x, at.y, w * 3 * out(flash), w * 3 * out(flash), w * 0.09 * (1 - flash), look.core, 1 - flash);
      }
      shots.forEach((goal, i) => {
        const late = (i / Math.max(1, shots.length)) * 0.06;
        const bow = (i % 2 ? 1 : -1) * 0.14;
        const path = way(at, goal, bow);
        const start = FULL + 0.03 + late;
        const p = both(span(t, start, HIT - 0.06 + late));
        const beam = many(17, (k) => path((k / 16) * p));
        const dim = 1 - span(t, HIT + late, HIT + 0.1 + late);
        if (p > 0 && dim > 0) {
          line(ctx, beam, w * 0.3, look.color, dim * 0.3);
          line(ctx, beam, w * 0.13, look.color, dim * 0.8);
          line(ctx, beam, w * 0.05, look.core, dim);
        }
        many(3, (k) => comet(ctx, path, both(span(t, start + k * 0.035, HIT - 0.06 + late + k * 0.035)), w * (0.34 - k * 0.05), look.color, look.core));
      });
    });

    // Back on the table.
    const base = home.y + h * 0.42;
    on.stage.paint("front", 420, (ctx, t) => {
      ring(ctx, home.x, base, w * 1.7 * out(t), w * 0.55 * out(t), w * 0.1 * (1 - t), look.core, 1 - t);
      ring(ctx, home.x, base, w * 1.2 * out(t), w * 0.38 * out(t), w * 0.06 * (1 - t), look.color, 1 - t);
      glow(ctx, home.x, home.y, w * 1.6, look.color, 1 - t);
      many(14, (i) => look.splinter(ctx, home.x, home.y, (i / 14) * TAU, t, w * 1.15));
    }, T * DOWN);
  });

  // Every card that gains takes the light in: a pillar, a shock and splinters.
  goals.forEach((goal, i) => {
    const { x, y } = goal;
    const w = goal.w || flyers[0]?.at.w || 60;
    const h = goal.h || w;
    on.stage.paint("front", 560, (ctx, t) => {
      const wide = w * 0.5 * (1 - inn(t));
      const pillar = ctx.createLinearGradient(0, y + h * 0.5, 0, y - h * 1.5);
      pillar.addColorStop(0, `${look.core}d0`);
      pillar.addColorStop(0.4, `${look.color}80`);
      pillar.addColorStop(1, `${look.color}00`);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      shape(ctx, [{ x: x - wide, y: y + h * 0.5 }, { x: x + wide, y: y + h * 0.5 }, { x: x + wide * 0.7, y: y - h * 1.5 }, { x: x - wide * 0.7, y: y - h * 1.5 }], pillar, (1 - t) ** 2 * 0.6);
      ctx.restore();
      glow(ctx, x, y, w * 1.3 * out(span(t, 0, 0.4)), look.core, (1 - t) ** 2 * 0.75);
      ring(ctx, x, y, w * 1.05 * out(t), w * 1.05 * out(t), w * 0.08 * (1 - t), look.core, 1 - t);
      many(10, (k) => look.splinter(ctx, x, y, (k / 10) * TAU + i, t, w));
    }, T * (HIT - 0.06 + (i / Math.max(1, goals.length)) * 0.06));
  });
}

/** The hand turns to moonlight and the moon waxes with it, from a sliver to full. */
const moonlit: Effect = {
  hit: T * HIT,
  ms: T,
  show(on, cast) {
    const held = cast.seat === "bottom" ? cast.before.me.hand.map((c) => c.uid) : [];
    const hand: Point[] = held.length ? placesOf(on, held) : [on.hand(cast.seat)];
    const gone = dissolve(on, held, "brightness(2.6) saturate(.2)");
    const stars = many(40, () => ({ x: random(-3.4, 3.4), y: random(-3, 3), r: random(0.02, 0.06), beat: random(0, TAU) }));
    ascend(on, cast, {
      night: "#040b22",
      color: "#7db8ff",
      core: "#eaf5ff",
      aura(ctx, { x, y, w }, full, _t, s) {
        const r = w * 0.98;
        for (const p of stars) glow(ctx, x + p.x * w, y + p.y * w, p.r * w * 2, "#cfe6ff", 0.5 + 0.5 * Math.sin(s * 7 + p.beat));
        glow(ctx, x, y, r * 2.5, "#7db8ff", 0.55 + 0.45 * full);
        placed(ctx, x, y, -0.4, 1, () => {
          // The dark side, then the lit one, whose inner edge moves across.
          ctx.fillStyle = "#1a2c52";
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, TAU);
          ctx.fill();
          const edge = mix(0.8, -1, both(full));
          const lit = ctx.createRadialGradient(r * 0.2, -r * 0.2, 0, 0, 0, r);
          lit.addColorStop(0, "#ffffff");
          lit.addColorStop(0.7, "#dcebff");
          lit.addColorStop(1, "#a9ccf5");
          ctx.fillStyle = lit;
          ctx.beginPath();
          ctx.arc(0, 0, r, -Math.PI / 2, Math.PI / 2);
          ctx.ellipse(0, 0, r * Math.abs(edge), r, 0, Math.PI / 2, -Math.PI / 2, edge > 0);
          ctx.fill();
          ctx.clip();
          for (const [cx, cy, c] of [[0.72, -0.5, 0.16], [0.8, 0.25, 0.1], [-0.78, 0.2, 0.15], [-0.55, -0.72, 0.1], [0.4, 0.84, 0.12], [-0.3, 0.88, 0.08]]) {
            ctx.fillStyle = "#8fb2dd70";
            ctx.beginPath();
            ctx.arc(cx * r, cy * r, c * r, 0, TAU);
            ctx.fill();
          }
        });
        ring(ctx, x, y, r * 1.22, r * 1.22, w * 0.02, "#dcebff", 0.5);
      },
      splinter: (ctx, x, y, a, p, w) => petal(ctx, x + Math.cos(a) * w * 0.95 * out(p), y + Math.sin(a) * w * 0.95 * out(p) + p * p * w * 0.3, a + Math.PI / 2 + p * 2, w * 0.1, "#ffffff", 1 - p),
    }, hand, placesOf(on, gainers(cast)));
    return gone;
  },
};

/** The deck rises as a stream of stars into a turning wheel, and comes down as a meteor shower. */
const starlit: Effect = {
  hit: T * HIT,
  ms: T,
  show(on, cast) {
    const deck = on.deck(cast.seat);
    const stars = many(70, () => ({ x: random(-4.5, 4.5), y: random(-3.4, 3.4), r: random(0.03, 0.1), beat: random(0, TAU) }));
    ascend(on, cast, {
      night: "#0a0528",
      color: "#8a7dff",
      core: "#efeaff",
      aura(ctx, { x, y, w }, full, t, s) {
        for (const p of stars) twinkle(ctx, x + p.x * w, y + p.y * w, p.r * w * (0.6 + 0.4 * Math.sin(s * 8 + p.beat)), "#a9a2ff", 0.9);
        glow(ctx, x - w * 0.5, y - w * 0.3, w * 2, "#b14dff", 0.5 + 0.3 * full);
        glow(ctx, x + w * 0.5, y + w * 0.3, w * 2, "#4d7dff", 0.5 + 0.3 * full);
        for (const [r, points, turn] of [[1.45, 5, 1.6], [1.12, 7, -2.2]] as const) {
          const size = r * w * out(span(t, 0.1, UP));
          ring(ctx, x, y, size, size, w * 0.025, "#cfc8ff", 0.9);
          const tips = many(points, (i) => ({ x: x + Math.cos((i / points) * TAU + s * turn) * size, y: y + Math.sin((i / points) * TAU + s * turn) * size }));
          line(ctx, many(points + 1, (i) => tips[(i * 2) % points]), w * 0.016, "#b8b0ff", 0.4 + 0.5 * full);
          for (const tip of tips) twinkle(ctx, tip.x, tip.y, w * (0.16 + 0.1 * full), "#b8b0ff", 1, s * 3);
        }
      },
      splinter: (ctx, x, y, a, p, w) => twinkle(ctx, x + Math.cos(a) * w * out(p), y + Math.sin(a) * w * out(p), w * 0.14 * (1 - p), "#c9b8ff", 1 - p, p * 3),
    }, many(6, (i) => ({ x: deck.x + (i - 2.5) * 7, y: deck.y })), placesOf(on, gainers(cast)));
  },
};

/** A second sun over the table burns its allies to ash, and their power falls into the hand as gold. */
const sunlit: Effect = {
  hit: T * HIT,
  ms: T,
  show(on, cast) {
    const lost = new Set(leavers(cast));
    const burnt = board(cast.before).filter((b) => b.card.owner === cast.seat && lost.has(b.card.uid)).map((b) => b.card.uid);
    const victims = placesOf(on, burnt);
    const mine = cast.seat === "bottom";
    const hand = mine
      ? placesOf(on, gainers(cast).filter((uid) => cast.after.me.hand.some((c) => c.uid === uid)))
      : victims.length && cast.after.opponent.hand ? [{ ...on.hand("top"), w: 0, h: 0 }] : [];
    const gone = dissolve(on, burnt, "brightness(2.4) sepia(1) saturate(4)");
    for (const { actor } of sources(on, cast))
      on.stage.paint("front", T * 0.5, (ctx, t, s) => {
        const eye = aloft(on, actor);
        const reach = out(span(t, 0.36, 0.52));
        const dim = 1 - span(t, 0.8, 1);
        for (const v of victims) {
          if (!reach) continue;
          const tip = { x: mix(eye.x, v.x, reach), y: mix(eye.y, v.y, reach) };
          const throb = 1 + 0.25 * Math.sin(s * 60);
          line(ctx, [eye, tip], v.w * 0.3 * throb, "#ff7a1f", dim * 0.4);
          line(ctx, [eye, tip], v.w * 0.14 * throb, "#ffd45a", dim * 0.9);
          line(ctx, [eye, tip], v.w * 0.05, "#ffffff", dim);
          glow(ctx, tip.x, tip.y, v.w * 1.1 * reach, "#ffb02e", dim);
          many(8, (i) => {
            const p = span(t, 0.5 + i * 0.03, 0.74 + i * 0.03);
            glow(ctx, v.x + Math.sin(i * 5) * v.w * 0.45, v.y + v.h * (0.4 - p * 0.9), v.w * 0.13, "#ff9a1f", hump(p));
          });
        }
      });
    ascend(on, cast, {
      night: "#1c0700",
      color: "#ffa21f",
      core: "#fff3c4",
      aura(ctx, { x, y, w }, full, t, s) {
        const grow = out(span(t, 0.08, UP));
        glow(ctx, x, y, w * 3.4 * grow, "#ff7a1f", 0.8);
        for (const [count, turn, long, color] of [[14, 0.9, 2.1, "#ff7a1f"], [18, -0.7, 1.7, "#ffb52e"], [12, 1.4, 1.4, "#fff0a8"]] as const)
          for (let i = 0; i < count; i++) {
            const a = (i / count) * TAU + s * turn;
            const reach = w * long * grow * (1 + 0.18 * full + 0.1 * Math.sin(s * 14 + i * 2));
            const near = { x: x + Math.cos(a - 0.12) * w * 0.7, y: y + Math.sin(a - 0.12) * w * 0.7 };
            const far = { x: x + Math.cos(a + 0.12) * w * 0.7, y: y + Math.sin(a + 0.12) * w * 0.7 };
            shape(ctx, [near, { x: x + Math.cos(a) * reach, y: y + Math.sin(a) * reach }, far], color, 0.75);
          }
        placed(ctx, x, y, 0, 1, () => {
          const disc = ctx.createRadialGradient(0, 0, w * 0.4, 0, 0, w * 1.02);
          disc.addColorStop(0, "#fffbe0");
          disc.addColorStop(0.75, "#ffd45a");
          disc.addColorStop(1, "#ff9a1f");
          ctx.fillStyle = disc;
          ctx.beginPath();
          ctx.arc(0, 0, w * 1.02 * grow, 0, TAU);
          ctx.fill();
        });
      },
      splinter: (ctx, x, y, a, p, w) => placed(ctx, x + Math.cos(a) * w * out(p), y + Math.sin(a) * w * out(p), a, 1, () => shape(ctx, star(4, w * 0.16 * (1 - p), 0.3), "#ffe27a", 1 - p)),
    }, victims, hand);
    return gone;
  },
};

/** Cards that burn up into light while the power is drawn out of them, instead of shattering afterwards. */
function dissolve(on: Table, uids: number[], filter: string): Map<number, Promise<void>> {
  return new Map(
    uids.flatMap((uid, i) => {
      const actor = on.actor(uid);
      if (!actor) return [];
      const gone = play(
        actor.body,
        [
          { filter: "brightness(1)", opacity: 1, scale: "1", translate: "0 0" },
          { filter, opacity: 1, scale: "1.04", translate: "0 0", offset: 0.5 },
          { filter: `${filter} blur(6px)`, opacity: 0, scale: ".86", translate: "0 -14px" },
        ],
        { duration: T * 0.28, delay: T * 0.22 + (i % 6) * 18, easing: "ease-in", fill: "both" },
      );
      return [[uid, gone] as const];
    }),
  );
}

export const SKY = { "moonlit-eyes": moonlit, "starlit-eyes": starlit, "sunlit-eyes": sunlit } satisfies Partial<Record<BargainSound, Effect>>;
