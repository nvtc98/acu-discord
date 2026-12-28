/** The twelve bargain cards: half a second each, and quieter than an eternal card. */
import { board, gainers, leavers, pop, sources, type Cast, type Effect, type Place, type Table } from "./cast";
import { play, wait } from "./motion";
import type { BargainSound } from "./score";
import {
  band, bolt, both, comet, crystal, fade, glow, hump, inn, line, many, mix, out, over, petal, placed, random, ring, shape, span, star, twinkle, way,
  type Brush, type Point,
} from "./stage";

const TAU = Math.PI * 2;

/** The places of the given cards, for those on the table. */
const placesOf = (on: Table, uids: number[]): Place[] => uids.flatMap((uid) => {
  const actor = on.actor(uid);
  return actor ? [on.at(actor)] : [];
});

/** Lights that travel from one place to others, each with something that happens when it arrives. */
function send(
  on: Table,
  ms: number,
  trips: { from: Point | (() => Point); to: Point; bow?: number }[],
  look: { color: string; size: number; leave: number; arrive: number; land?: (ctx: Brush, at: Point, p: number, i: number) => void },
): void {
  void on.stage.paint("front", ms, (ctx, t) => {
    trips.forEach(({ from, to, bow = 0.2 }, i) => {
      const path = way(typeof from === "function" ? from() : from, to, bow);
      const late = Math.min(0.12, i * 0.02);
      comet(ctx, path, both(span(t, look.leave + late, look.arrive + late)), look.size, look.color);
      const p = span(t, look.arrive + late, 1);
      if (p > 0 && p < 1) look.land?.(ctx, to, p, i);
    });
  });
}

/** A card that swells for a moment, in the light of its own effect. */
const swell = (on: Table, cast: Cast, size: number, filter: string, ms = 420): void => {
  for (const { actor } of sources(on, cast))
    void play(actor.body, [{ transform: "none", filter: "none" }, { transform: `scale(${size})`, filter, offset: 0.4 }, { transform: "none", filter: "none" }], { duration: ms, easing: "ease-out" });
};

/** A ring of moss-green light and fireflies runs round the card as it waits in hand, and its price drops. */
const ancient: Effect = {
  hit: 120,
  ms: 500,
  show(on, cast) {
    const T = 500;
    const mine = sources(on, cast);
    const { x, y } = on.hand(cast.seat);
    // The enemy's is only a line in the log: its light shows by their hand, not on a card.
    const places: Place[] = mine.length ? mine.map((m) => m.at) : [{ x, y, w: 60, h: 60 }];
    for (const { x, y, w, h } of places) {
      const half = (near: boolean) => (ctx: Brush, t: number) => {
        placed(ctx, x, y - h * 0.06, -0.24, 1, () => {
          const head = 0.2 + t * TAU * 1.15;
          for (let i = 0; i < 44; i++) {
            const a = head - i * 0.085;
            if (Math.sin(a) > 0 !== near) continue;
            const point = (b: number) => ({ x: Math.cos(b) * w * 0.68, y: Math.sin(b) * h * 0.17 });
            const alpha = (1 - i / 44) * fade(t, 0.12, 0.35);
            line(ctx, [point(a), point(a - 0.09)], w * 0.05 * (1 - i / 60), "#3fbf78", alpha * 0.6);
            line(ctx, [point(a), point(a - 0.09)], w * 0.018, i < 12 ? "#fff3b8" : "#a8f5c0", alpha);
          }
          if (Math.sin(head) > 0 === near) glow(ctx, Math.cos(head) * w * 0.68, Math.sin(head) * h * 0.17, w * 0.16, "#e8ff9a", fade(t, 0.12, 0.35));
        });
      };
      const flies = many(9, () => ({ x: random(-0.55, 0.55) * w, y: random(-0.2, 0.5) * h, up: random(0.2, 0.5) * h, at: random(0, 0.35), beat: random(0, 6) }));
      on.stage.paint("behind", T, half(false));
      on.stage.paint("front", T, (ctx, t, s) => {
        half(true)(ctx, t);
        for (const f of flies) {
          const p = span(t, f.at, f.at + 0.6);
          glow(ctx, x + f.x + Math.sin(s * 9 + f.beat) * w * 0.05, y + f.y - f.up * p, w * 0.05 + 3, "#ffe58a", hump(p));
        }
      });
    }
    for (const { actor, at } of mine) {
      void pop(actor, ".cost", 120);
      void wait(140).then(() => on.say("−1", { x: at.x - at.w * 0.3, y: at.y - at.h * 0.3 }, "gain"));
    }
  },
};

/** Three claws rake the card in front, and the beast takes its place. */
const apex: Effect = {
  hit: 190,
  ms: 500,
  show(on, cast) {
    const T = 500;
    // The log puts both halves of the swap right before the ability: the beast's own move, then its prey's.
    const at = cast.events.findIndex((e) => e.type === "ability" && e.card.id === cast.id && e.seat === cast.seat);
    const other = cast.events[at - 1];
    const preys = other?.type === "moved" ? placesOf(on, [other.uid]) : [];
    for (const { actor } of sources(on, cast)) actor.el.style.zIndex = "56";
    swell(on, cast, 1.1, "brightness(1.5) saturate(1.4)", 480);
    for (const { x, y, w, h } of preys.length ? preys : sources(on, cast).map((s) => s.at)) {
      const sparks = many(14, () => ({ a: random(0.2, 1.4), far: random(0.4, 1.1) * w, at: random(0.1, 0.3), r: random(0.03, 0.07) * w }));
      on.stage.paint("front", T, (ctx, t, s) => {
        glow(ctx, x, y, w * 0.9, "#ff3a1c", 0.55 * fade(t, 0.15, 0.6));
        for (const i of [-1, 0, 1]) {
          const from = span(t, 0.42 + i * 0.03, 0.95);
          const to = out(span(t, 0.04 + (i + 1) * 0.035, 0.32 + (i + 1) * 0.035));
          const cut = way({ x: x + (0.42 + i * 0.27) * w, y: y - h * 0.5 }, { x: x + (-0.42 + i * 0.27) * w, y: y + h * 0.48 }, -0.13);
          const edge = (side: number) => many(15, (k) => {
            const q = mix(inn(from), to, k / 14);
            const p = cut(q);
            return { x: p.x + side * w * 0.055 * hump(k / 14), y: p.y + side * w * 0.018 * hump(k / 14) };
          });
          if (to <= from) continue;
          const [left, right] = [edge(-1), edge(1).reverse()];
          line(ctx, [...left, ...right], w * 0.05, "#ff4a1c", 0.7);
          shape(ctx, [...left, ...right], "#fff0c4");
        }
        if (t < 0.5) bolt(ctx, { x: x + w * 0.5, y: y - h * 0.5 }, { x: x - w * 0.45, y: y + h * 0.5 }, Math.floor(s * 26), 1.1, "#ff5a3c", 1 - t * 2);
        for (const e of sparks) {
          const p = out(span(t, e.at, e.at + 0.6));
          glow(ctx, x - Math.cos(e.a) * e.far * p, y + Math.sin(e.a) * e.far * p, e.r * 1.6, "#ff9a3c", p > 0 ? 1 - p : 0);
        }
      });
    }
  },
};

/** A clock face, hands racing forward to turn a card in hand to sand, or back to bring it out again. */
const chronos: Effect = {
  hit: 230,
  ms: 520,
  show(on, cast) {
    const T = 520;
    const back = cast.text.startsWith("summoned");
    const old = new Set(board(cast.before).map((b) => b.card.uid));
    const born = back ? board(cast.after).filter((b) => b.card.owner === cast.seat && !old.has(b.card.uid)).map((b) => on.cell(b.lane, b.cell)) : [];
    const dial = ({ x, y, w }: Place, size: number, start: number) =>
      on.stage.paint("front", T - start, (ctx, t, s) => {
        const show = fade(t, 0.16, 0.35);
        const r = w * size * over(span(t, 0, 0.3));
        const spin = both(t) * TAU * (back ? -1.5 : 1.5);
        glow(ctx, x, y, r * 1.5, "#d9a441", show * 0.7);
        ring(ctx, x, y, r, r, w * 0.035, "#f0c86a", show);
        ring(ctx, x, y, r * 0.84, r * 0.84, 1, "#ffe9b0", show * 0.8);
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * TAU;
          line(ctx, [{ x: x + Math.cos(a) * r * 0.86, y: y + Math.sin(a) * r * 0.86 }, { x: x + Math.cos(a) * r * (i % 3 ? 0.95 : 0.7), y: y + Math.sin(a) * r * (i % 3 ? 0.95 : 0.7) }], i % 3 ? 1.4 : w * 0.028, "#ffe9b0", show);
        }
        for (const [long, turn, thick] of [[0.74, spin, 0.03], [0.48, spin / 12 + 0.9, 0.045]] as const) {
          for (let i = 5; i >= 0; i--) {
            const a = turn - Math.PI / 2 - i * 0.13 * (back ? -1 : 1);
            line(ctx, [{ x, y }, { x: x + Math.cos(a) * r * long, y: y + Math.sin(a) * r * long }], w * thick, i ? "#7fd0ff" : "#fff8e0", show * (i ? 0.22 * (1 - i / 6) : 1));
          }
        }
        // The two crossed bands of light from its picture.
        for (const side of [-1, 1])
          placed(ctx, x, y, side * 0.42, 1, () => {
            const a = side * s * 11;
            for (let i = 0; i < 18; i++)
              line(ctx, [{ x: Math.cos(a - i * 0.12) * r * 1.22, y: Math.sin(a - i * 0.12) * r * 0.3 }, { x: Math.cos(a - (i + 1) * 0.12) * r * 1.22, y: Math.sin(a - (i + 1) * 0.12) * r * 0.3 }], 2.2, side > 0 ? "#ffd772" : "#8fdcff", show * (1 - i / 18));
          });
      }, start);
    for (const { at } of sources(on, cast)) dial(at, 0.52, 0);
    swell(on, cast, 1.04, "brightness(1.3) sepia(.25)");
    for (const cell of born) dial(cell, 0.6, 150);
    if (back) return;

    const gone = cast.seat === "bottom" ? leavers(cast).filter((uid) => cast.before.me.hand.some((c) => c.uid === uid)) : [];
    const from = gone.length ? placesOf(on, gone) : [{ ...on.hand(cast.seat), w: 26, h: 14 }];
    const goal = sources(on, cast)[0]?.at;
    if (goal)
      for (const place of from) {
        const sand = many(46, () => ({ path: way({ x: place.x + random(-0.45, 0.45) * place.w, y: place.y + random(-0.45, 0.45) * place.h }, { x: goal.x + random(-4, 4), y: goal.y }, random(-0.25, 0.25)), at: random(0.08, 0.5), r: random(1, 2.4) }));
        on.stage.paint("front", T, (ctx, t) => {
          for (const g of sand) {
            const p = span(t, g.at, g.at + 0.45);
            if (p <= 0 || p >= 1) continue;
            line(ctx, [g.path(Math.max(0, inn(p) - 0.04)), g.path(inn(p))], g.r, p < 0.6 ? "#e7b75a" : "#fff0c0", fade(p, 0.1, 0.2));
          }
        });
      }
    return new Map(gone.flatMap((uid) => {
      const actor = on.actor(uid);
      if (!actor) return [];
      return [[uid, play(actor.body, [{ filter: "none", clipPath: "inset(0 0 0 0)", opacity: 1 }, { filter: "sepia(1) saturate(1.8) brightness(1.4)", clipPath: "inset(0 0 0 0)", opacity: 1, offset: 0.35 }, { filter: "sepia(1) saturate(2) brightness(1.8)", clipPath: "inset(100% 0 0 0)", opacity: 0.5 }], { duration: 440, fill: "both", easing: "ease-in" })] as const];
    }));
  },
};

/** A small galaxy turns on the card and lets go one crystal for each ally. */
const cosmic: Effect = {
  hit: 250,
  ms: 500,
  show(on, cast) {
    const T = 500;
    const mine = sources(on, cast);
    const allies = board(cast.before).filter((b) => b.card.owner === cast.seat && (mine.length > 1 || !cast.self.includes(b.card.uid)));
    const goals = placesOf(on, allies.map((b) => b.card.uid));
    swell(on, cast, 1.05, "brightness(1.35) saturate(1.3)");
    for (const { at: { x, y, w, h } } of mine) {
      on.stage.paint("front", T, (ctx, t, s) => {
        const show = fade(t, 0.15, 0.5);
        glow(ctx, x, y - h * 0.12, w * 0.75, "#8a3dff", show * 0.8);
        for (let i = 0; i < 54; i++) {
          const q = i / 54;
          const a = (i % 2) * Math.PI + q * 4.6 - s * 9;
          const r = w * 0.56 * q * out(span(t, 0, 0.3));
          glow(ctx, x + Math.cos(a) * r, y - h * 0.12 + Math.sin(a) * r * 0.62, w * (0.075 - 0.035 * q), i % 3 ? "#6fb4ff" : "#ff7ae8", show);
        }
      });
      const paths = goals.map((to) => way({ x, y: y - h * 0.12 }, to, to.x < x ? 0.22 : -0.22));
      on.stage.paint("front", T, (ctx, t, s) => {
        paths.forEach((path, i) => {
          const p = both(span(t, 0.12 + i * 0.012, 0.52 + i * 0.012));
          if (p > 0 && p < 1) {
            const at = path(p);
            for (let k = 1; k < 7; k++) glow(ctx, path(Math.max(0, p - k * 0.04)).x, path(Math.max(0, p - k * 0.04)).y, w * 0.11 * (1 - k / 8), "#a45cff", 0.5);
            crystal(ctx, at.x, at.y, s * 9 + i, w * 0.26, w * 0.12, "#c9b0ff", "#5b2fd6");
          }
          const land = span(t, 0.52 + i * 0.012, 1);
          if (land <= 0 || land >= 1) return;
          twinkle(ctx, goals[i].x, goals[i].y, w * 0.34 * hump(land), "#c07bff", 1 - land * 0.5, land);
          ring(ctx, goals[i].x, goals[i].y, w * 0.5 * out(land), w * 0.5 * out(land), 2.4 * (1 - land), "#d9b8ff", 1 - land);
        });
      });
    }
  },
};

/** Splinters fly from the edge the card was pushed over to the other lanes, and ice grows round its copies. */
const glacial: Effect = {
  hit: 150,
  ms: 560,
  show(on, cast) {
    const T = 560;
    const played = cast.events.find((e) => e.type === "played");
    const born = cast.events.flatMap((e) => (e.type === "cloned" && e.seat === cast.seat && e.card.id === cast.id ? [on.cell(e.lane, e.cell)] : []));
    if (played?.type === "played") {
      const edge = on.cell(played.lane, played.seat === "bottom" ? 0 : 2);
      const from = { x: edge.x, y: edge.y + (played.seat === "bottom" ? -0.4 : 0.4) * edge.h };
      const shards = born.flatMap((to) => many(4, () => ({ path: way(from, { x: to.x + random(-0.3, 0.3) * to.w, y: to.y + random(-0.3, 0.3) * to.h }, random(-0.3, 0.3)), late: random(0, 0.07), size: random(0.14, 0.26) * to.w })));
      on.stage.paint("front", 300, (ctx, t) => {
        for (const { path, late, size } of shards) {
          const p = both(span(t, late, 0.85 + late));
          if (p <= 0 || p >= 1) continue;
          const at = path(p);
          const ahead = path(Math.min(1, p + 0.03));
          for (let k = 1; k < 6; k++) glow(ctx, path(Math.max(0, p - k * 0.04)).x, path(Math.max(0, p - k * 0.04)).y, size * (0.7 - k * 0.09), "#6fc8ff", 0.5);
          crystal(ctx, at.x, at.y, Math.atan2(ahead.y - at.y, ahead.x - at.x) - Math.PI / 2, size, size * 0.4, "#f2fcff", "#6bbcf0");
        }
      });
    }
    for (const { x, y, w, h } of born) {
      const spikes = many(18, (i) => {
        const side = i % 4;
        const u = random(-0.48, 0.48);
        const [px, py, turn] = [[u * w, -h * 0.5, 0], [w * 0.5, u * h, Math.PI / 2], [u * w, h * 0.5, Math.PI], [-w * 0.5, u * h, -Math.PI / 2]][side];
        return { x: px, y: py, turn: turn + random(-0.35, 0.35), long: random(0.1, 0.2) * w, late: random(0, 0.14) };
      });
      const flakes = many(12, () => ({ x: random(-0.7, 0.7) * w, y: random(-0.6, 0.4) * h, r: random(0.03, 0.06) * w, spin: random(-3, 3) }));
      on.stage.paint("front", T - 140, (ctx, t) => {
        const melt = span(t, 0.5, 0.95);
        glow(ctx, x, y, w, "#58b8ff", 0.5 * fade(t, 0.1, 0.7));
        for (const s of spikes) {
          const grown = over(span(t, 0.02 + s.late, 0.3 + s.late));
          if (grown > 0) crystal(ctx, x + s.x, y + s.y, s.turn, s.long * 2 * grown, s.long * 0.5 * grown, "#f4fdff", "#7cc6f2", (1 - melt) * 0.95);
        }
        for (const f of flakes)
          placed(ctx, x + f.x, y + f.y + t * h * 0.28, f.spin * t, 1, () => {
            for (let i = 0; i < 3; i++) line(ctx, [{ x: Math.cos((i * Math.PI) / 3) * f.r, y: Math.sin((i * Math.PI) / 3) * f.r }, { x: -Math.cos((i * Math.PI) / 3) * f.r, y: -Math.sin((i * Math.PI) / 3) * f.r }], 1.3, "#ffffff", fade(t, 0.2, 0.4));
          });
      }, 140);
    }
  },
};

/** Magma runs over from the meter, the giant swells with it, and stones and chain links break off. */
const goliath: Effect = {
  hit: 250,
  ms: 520,
  show(on, cast) {
    const T = 520;
    const gain = Number(/gained (\d+)/.exec(cast.text)?.[1] ?? 0);
    const force = gain / 10;
    for (const { actor, at: { x, y, w, h } } of sources(on, cast)) {
      if (gain) send(on, T, many(3, (i) => ({ from: on.mark, to: { x, y }, bow: [-0.24, 0.02, 0.24][i] })), { color: "#ff6a1c", size: w * (0.14 + 0.12 * force), leave: 0.02, arrive: 0.42 });
      const big = 1.05 + 0.13 * force;
      void play(
        actor.body,
        [
          { transform: "none", filter: "none" },
          { transform: "scale(.97)", filter: "brightness(.9)", offset: 0.3, easing: "cubic-bezier(.2,1.4,.4,1)" },
          { transform: `scale(${big}) rotate(-1deg)`, filter: "brightness(1.5) saturate(1.4)", offset: 0.6 },
          { transform: `scale(${mix(1, big, 0.6)}) rotate(1deg)`, offset: 0.78 },
          { transform: "none", filter: "none" },
        ],
        { duration: T },
      );
      const stones = many(Math.round(8 + 12 * force), (i) => ({ dx: random(-1.5, 1.5) * w, up: random(0.6, 1.9) * h, x: random(-0.5, 0.5) * w, y: random(-0.45, 0.45) * h, size: random(0.03, 0.075) * w, spin: random(-14, 14), link: i % 4 === 0 }));
      on.stage.paint("behind", T, (ctx, t) => glow(ctx, x, y, w * (0.9 + 0.6 * force), "#ff5a14", fade(span(t, 0.3, 1), 0.25, 0.6)));
      on.stage.paint("front", T, (ctx, t) => {
        const age = ((t - 0.42) * T) / 1000;
        if (age <= 0) return;
        const left = 1 - span(t, 0.7, 1);
        // Molten cracks run out from the eye.
        for (let i = 0; i < 7; i++) {
          const a = (i / 7) * TAU + 0.35;
          const long = w * (i % 2 ? 0.24 : 0.32) * out(span(t, 0.42, 0.62));
          const points = many(5, (k) => {
            const turn = a + (k % 2 ? 0.16 : -0.12);
            return { x: x + Math.cos(turn) * (0.15 * w + (long * k) / 4), y: y - h * 0.12 + Math.sin(turn) * (0.15 * w + (long * k) / 4) };
          });
          band(ctx, points, (q) => w * 0.035 * (1 - q), "#ff5a14", left * 0.75);
          band(ctx, points, (q) => w * 0.014 * (1 - q), "#ffe6a0", left);
        }
        for (const r of stones)
          placed(ctx, x + r.x + r.dx * age, y + r.y - r.up * age + 5.5 * h * age * age, r.spin * age, 1, () => {
            if (r.link) return ring(ctx, 0, 0, r.size * 1.5, r.size, r.size * 0.5, "#b9a596", left);
            shape(ctx, [{ x: -r.size, y: -r.size * 0.3 }, { x: 0, y: -r.size }, { x: r.size, y: 0 }, { x: r.size * 0.3, y: r.size }, { x: -r.size * 0.7, y: r.size * 0.7 }], "#4a3a34", left);
            line(ctx, [{ x: -r.size, y: -r.size * 0.3 }, { x: 0, y: -r.size }, { x: r.size, y: 0 }], 1.5, "#ff9a4a", left);
          });
      });
    }
  },
};

/** A crescent rises on the card; the hand gives up its light, which settles on the board as petals. */
const moonlit: Effect = {
  hit: 240,
  ms: 560,
  show(on, cast) {
    const T = 560;
    const hand = cast.seat === "bottom" ? placesOf(on, cast.before.me.hand.map((c) => c.uid)) : [{ ...on.hand("top"), w: 0, h: 0 }];
    const goals = placesOf(on, gainers(cast));
    swell(on, cast, 1.04, "brightness(1.35)", 520);
    for (const { at: { x, y, w, h } } of sources(on, cast)) {
      const moon = { x, y: y - h * 0.24 };
      on.stage.paint("behind", T, (ctx, t) => glow(ctx, x, y, w * 1.25, "#7fb4ea", 0.8 * fade(t, 0.25, 0.4)));
      on.stage.paint("front", T, (ctx, t) => {
        const show = fade(t, 0.2, 0.35);
        const rise = h * 0.16 * (1 - out(span(t, 0, 0.35)));
        const r = w * 0.25;
        for (const lean of [-0.34, 0, 0.34]) {
          const beam = ctx.createLinearGradient(0, moon.y, 0, moon.y + h * 0.85);
          beam.addColorStop(0, "#e6f4ffa0");
          beam.addColorStop(1, "#9fc8f000");
          shape(ctx, [{ x: x - r * 0.3, y: moon.y }, { x: x + r * 0.3, y: moon.y }, { x: x + lean * w * 1.5 + r * 0.7, y: moon.y + h * 0.85 }, { x: x + lean * w * 1.5 - r * 0.7, y: moon.y + h * 0.85 }], beam, show * 0.5);
        }
        glow(ctx, moon.x, moon.y + rise, r * 2.6, "#bfe0ff", show);
        placed(ctx, moon.x, moon.y + rise, -0.45, 1, () => {
          ctx.globalAlpha = show;
          ctx.fillStyle = "#f7fbff";
          ctx.beginPath();
          ctx.arc(0, 0, r, 0.5 * Math.PI, 1.5 * Math.PI, false);
          ctx.ellipse(0, 0, r * 0.45, r, 0, 1.5 * Math.PI, 0.5 * Math.PI, true);
          ctx.fill();
        });
      });
    }
    if (!goals.length || !hand.length) return;
    // Every card in hand gives a light, and every card that gained gets one.
    const trips = many(Math.max(hand.length, goals.length), (i) => ({ from: hand[i % hand.length], to: goals[i % goals.length], bow: i % 2 ? 0.22 : -0.18 }));
    const w = goals[0].w;
    send(on, T, trips, {
      color: "#a9d2ff", size: w * 0.17, leave: 0.06, arrive: 0.5,
      land: (ctx, at, p, i) => {
        glow(ctx, at.x, at.y, w * 0.6, "#cfe6ff", 0.8 * (1 - p));
        for (let k = 0; k < 7; k++) {
          const a = (k / 7) * TAU + i;
          petal(ctx, at.x + Math.cos(a) * w * 0.5 * out(p), at.y + Math.sin(a) * w * 0.5 * out(p) + p * p * w * 0.2, a + Math.PI / 2 + p, w * 0.075, "#ffffff", 1 - p);
        }
      },
    });
  },
};

/** Blue and golden current runs in from the cards on either side, and a ring of crystals locks. */
const nexus: Effect = {
  hit: 250,
  ms: 520,
  show(on, cast) {
    const T = 520;
    const spots = board(cast.before);
    swell(on, cast, 1.06, "brightness(1.4) saturate(1.2)", 480);
    for (const { actor, at: { x, y, w, h } } of sources(on, cast)) {
      const mine = spots.find((b) => b.card.uid === actor.card.uid);
      const sides = mine?.lane === 1 ? placesOf(on, spots.filter((b) => b.cell === mine.cell && b.lane !== 1).map((b) => b.card.uid)) : [];
      const eye = { x, y: y - h * 0.12 };
      const linked = sides.length > 0;
      on.stage.paint("front", T, (ctx, t, s) => {
        const show = fade(t, 0.12, 0.4) * (linked ? 1 : 0.55);
        sides.forEach((side, i) => {
          const color = side.x < x ? "#3f9dff" : "#ffb52e";
          const reach = out(span(t, 0.02, 0.3));
          const tip = { x: mix(side.x, eye.x, reach), y: mix(side.y, eye.y, reach) };
          const live = 1 - span(t, 0.5, 0.75);
          bolt(ctx, side, tip, Math.floor(s * 30) + i * 7, Math.max(1.2, w * 0.018), color, live);
          bolt(ctx, side, tip, Math.floor(s * 24) + i * 13 + 3, Math.max(0.8, w * 0.01), color, live * 0.7);
          glow(ctx, side.x, side.y, w * 0.5, color, live * 0.8);
          glow(ctx, tip.x, tip.y, w * 0.28, color, live);
        });
        glow(ctx, eye.x, eye.y, w * 0.6 * out(span(t, 0.25, 0.5)), "#ffe08a", show * (linked ? 0.9 : 0.4));
        const r = w * mix(1.05, 0.52, over(span(t, 0, 0.45)));
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * TAU + (1 - out(span(t, 0, 0.5))) * 2.4 + s * 0.8;
          crystal(ctx, eye.x + Math.cos(a) * r, eye.y + Math.sin(a) * r, a + Math.PI / 2, w * 0.24, w * 0.11, i % 2 ? "#ffe39a" : "#8fc4ff", i % 2 ? "#d28a12" : "#1f4fd0", show);
        }
        const lock = span(t, 0.45, 0.9);
        if (linked && lock > 0) ring(ctx, eye.x, eye.y, w * 0.8 * out(lock), w * 0.8 * out(lock), 3.5 * (1 - lock), "#fff0b8", 1 - lock);
      });
    }
  },
};

const NEBULA = ["#7a4bd8", "#2fa3a8", "#e07a4a", "#b84a86", "#4a78e0"];

/** The glass head fills with nebula, and the hand is breathed into the deck instead of breaking. */
const phantom: Effect = {
  hit: 260,
  ms: 520,
  show(on, cast) {
    const T = 520;
    const deck = on.deck(cast.seat);
    for (const { actor, at: { x, y, w, h } } of sources(on, cast)) {
      void play(actor.body, [{ opacity: 1, filter: "none" }, { opacity: 0.45, filter: "brightness(1.5) hue-rotate(60deg) blur(1.5px)", offset: 0.4 }, { opacity: 1, filter: "none" }], { duration: 460, easing: "ease-in-out" });
      const puffs = many(16, (i) => ({ a: random(0, TAU), r: random(0.05, 0.5), size: random(0.25, 0.5) * w, color: NEBULA[i % 5] }));
      on.stage.paint("front", T, (ctx, t, s) => {
        const show = fade(t, 0.2, 0.5);
        const wide = 0.75 + 0.4 * out(t);
        for (const p of puffs) glow(ctx, x + Math.cos(p.a + s * 2.4) * p.r * w * wide, y + Math.sin(p.a + s * 2.4) * p.r * h * wide, p.size, p.color, show * 0.6);
        // A soap-thin shell, its colours sliding round.
        placed(ctx, x, y, 0, 1, () => {
          for (let i = 0; i < 24; i++) {
            const a = (i / 24) * TAU;
            const point = (b: number) => ({ x: Math.cos(b) * w * 0.6 * wide, y: Math.sin(b) * h * 0.55 * wide });
            line(ctx, [point(a), point(a + TAU / 24 + 0.02)], 2.4 * (1 - t) + 0.6, `hsl(${(i * 15 + s * 500) % 360} 80% 78%)`, show);
          }
        });
      });
    }
    const gone = cast.seat === "bottom" ? leavers(cast).filter((uid) => cast.before.me.hand.some((c) => c.uid === uid)) : [];
    if (!gone.length) {
      const hand = on.hand(cast.seat);
      on.stage.paint("front", T, (ctx, t, s) => {
        for (let i = 0; i < 22; i++) {
          const p = span(t, i * 0.012, 0.65 + i * 0.012);
          const a = i * 0.9 + s * 14;
          glow(ctx, mix(hand.x, deck.x, both(p)) + Math.cos(a) * 24 * hump(p), mix(hand.y, deck.y, both(p)) + Math.sin(a) * 15 * hump(p), 13, NEBULA[i % 5], hump(p));
        }
      });
    }
    return new Map(gone.flatMap((uid, i) => {
      const actor = on.actor(uid);
      if (!actor) return [];
      const at = on.at(actor);
      // The card's own scale is under this one, so distances are measured in it.
      const scale = at.w / (actor.el.offsetWidth || at.w);
      const to = { x: (deck.x - at.x) / scale, y: (deck.y - at.y) / scale };
      void on.stage.paint("front", 340, (ctx, t) => {
        const p = inn(span(t, 0.05, 0.95));
        for (let k = 0; k < 6; k++) {
          const q = Math.max(0, p - k * 0.05);
          glow(ctx, mix(at.x, deck.x, q), mix(at.y, deck.y, q), at.w * 0.5 * (1 - q * 0.75) * (1 - k / 8), NEBULA[(i + k) % 5], 0.5 * hump(Math.max(0.02, t)));
        }
      }, i * 22);
      return [[uid, play(actor.body, [{ transform: "none", filter: "none", opacity: 1 }, { transform: "scale(1.05) rotate(3deg)", filter: "brightness(1.4) hue-rotate(50deg)", opacity: 0.9, offset: 0.25, easing: "cubic-bezier(.6,0,.9,.6)" }, { transform: `translate(${to.x}px, ${to.y}px) rotate(${i % 2 ? 50 : -50}deg) scale(.12)`, filter: "brightness(1.8) hue-rotate(110deg) blur(2px)", opacity: 0.1 }], { duration: 300, delay: i * 22, fill: "both" })] as const];
    }));
  },
};

/** The deck goes up in shooting stars, and each comes down on a card that gained. */
const starlit: Effect = {
  hit: 290,
  ms: 580,
  show(on, cast) {
    const T = 580;
    const deck = on.deck(cast.seat);
    const goals = placesOf(on, gainers(cast));
    swell(on, cast, 1.05, "brightness(1.35)");
    for (const { at: { x, y, w, h } } of sources(on, cast)) {
      const lights = many(12, (i) => ({ a: (i / 12) * TAU, r: random(0.5, 0.78), late: random(0, 0.3), size: random(0.06, 0.13) }));
      on.stage.paint("front", T, (ctx, t, s) => {
        glow(ctx, x, y - h * 0.12, w * 0.8, "#7a7dff", 0.6 * fade(t, 0.2, 0.5));
        for (const l of lights) {
          const p = span(t, l.late, l.late + 0.6);
          twinkle(ctx, x + Math.cos(l.a + s * 0.9) * l.r * w, y - h * 0.08 + Math.sin(l.a + s * 0.9) * l.r * w * 1.1, w * l.size * hump(p), "#b8b0ff", p < 1 ? 1 : 0);
        }
      });
    }
    const w = goals[0]?.w ?? 60;
    const paths = goals.map((to, i) => way(deck, to, (to.x > deck.x ? -1 : 1) * (0.2 + (i % 3) * 0.06)));
    on.stage.paint("front", T, (ctx, t, s) => {
      const burst = span(t, 0, 0.45);
      glow(ctx, deck.x, deck.y, 70 * out(burst), "#a9a2ff", 1 - burst);
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * TAU;
        twinkle(ctx, deck.x + Math.cos(a) * 44 * out(burst), deck.y + Math.sin(a) * 26 * out(burst), 7 * (1 - burst), "#cfc8ff", 1 - burst, s * 4);
      }
      paths.forEach((path, i) => {
        const late = Math.min(0.1, i * 0.014);
        const p = inn(span(t, 0.05 + late, 0.52 + late)) * 0.35 + span(t, 0.05 + late, 0.52 + late) * 0.65;
        comet(ctx, path, p, w * 0.17, "#8f8cff");
        if (p > 0 && p < 1) twinkle(ctx, path(p).x, path(p).y, w * 0.17, "#dcd6ff", 1, s * 9);
        const land = span(t, 0.52 + late, 1);
        if (land <= 0 || land >= 1) return;
        const { x, y } = goals[i];
        twinkle(ctx, x, y, w * 0.42 * hump(land), "#a9a2ff", 1, land * 0.8);
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * TAU + i;
          twinkle(ctx, x + Math.cos(a) * w * 0.55 * out(land), y + Math.sin(a) * w * 0.55 * out(land), w * 0.09 * (1 - land), "#e6c8ff", 1 - land);
        }
      });
    });
  },
};

/** The sun flares up behind the card, its beams burn the others down, and the gold rains into the hand. */
const sunlit: Effect = {
  hit: 230,
  ms: 620,
  show(on, cast) {
    const T = 620;
    const lost = new Set(leavers(cast));
    const victims = placesOf(on, board(cast.before).filter((b) => b.card.owner === cast.seat && lost.has(b.card.uid)).map((b) => b.card.uid));
    const hand = cast.seat === "bottom" ? placesOf(on, gainers(cast).filter((uid) => cast.after.me.hand.some((c) => c.uid === uid))) : cast.after.opponent.hand ? [{ ...on.hand("top"), w: 0, h: 0 }] : [];
    swell(on, cast, 1.07, "brightness(1.5) saturate(1.2)", 560);
    for (const { at: { x, y, w, h } } of sources(on, cast)) {
      const eye = { x, y: y - h * 0.12 };
      on.stage.paint("behind", T, (ctx, t, s) => {
        const show = fade(t, 0.12, 0.45);
        glow(ctx, x, y, w * 1.7, "#ffb02e", show);
        for (let i = 0; i < 18; i++) {
          const a = (i / 18) * TAU + s * 0.7;
          const long = w * (i % 2 ? 1.05 : 1.35) * out(span(t, 0, 0.3));
          const side = 0.075;
          shape(ctx, [{ x: x + Math.cos(a - side) * w * 0.4, y: y + Math.sin(a - side) * w * 0.4 }, { x: x + Math.cos(a) * long, y: y + Math.sin(a) * long * 1.15 }, { x: x + Math.cos(a + side) * w * 0.4, y: y + Math.sin(a + side) * w * 0.4 }], i % 2 ? "#ffd86b" : "#ff9a1f", show * 0.9);
        }
      });
      on.stage.paint("front", T, (ctx, t, s) => {
        const beam = out(span(t, 0.08, 0.3));
        const dim = 1 - span(t, 0.42, 0.62);
        for (const v of victims) {
          const tip = { x: mix(eye.x, v.x, beam), y: mix(eye.y, v.y, beam) };
          const throb = 1 + 0.25 * Math.sin(s * 60);
          line(ctx, [eye, tip], w * 0.15 * throb, "#ff9a1f", dim * 0.45 * Math.sign(beam));
          line(ctx, [eye, tip], w * 0.07 * throb, "#ffe07a", dim * 0.9 * Math.sign(beam));
          line(ctx, [eye, tip], w * 0.026, "#ffffff", dim * Math.sign(beam));
          glow(ctx, tip.x, tip.y, w * 0.65 * beam, "#ffc23c", dim);
        }
        glow(ctx, eye.x, eye.y, w * 0.6, "#fff0a8", fade(t, 0.1, 0.5));
      });
    }
    for (const uid of lost) {
      const actor = on.actor(uid);
      if (actor && victims.length) void play(actor.body, [{ filter: "none" }, { filter: "brightness(1.9) sepia(.6) saturate(1.8)" }], { duration: 230, easing: "ease-in" });
    }
    if (!victims.length || !hand.length) return;
    const size = victims[0].w;
    const trips = many(Math.max(victims.length, hand.length), (i) => ({ from: victims[i % victims.length], to: hand[i % hand.length], bow: i % 2 ? 0.18 : -0.18 }));
    send(on, T, trips, {
      color: "#ffb52e", size: size * 0.19, leave: 0.4, arrive: 0.76,
      land: (ctx, at, p) => {
        glow(ctx, at.x, at.y, size * 0.8, "#ffd05a", 1 - p);
        placed(ctx, at.x, at.y, p, 1, () => shape(ctx, star(8, size * 0.55 * out(p), 0.42), "#ffe9a8", 0.8 * (1 - p)));
      },
    });
  },
};

/** Slime wells up on every other card and runs down it. It comes back every turn, so it stays small. */
const venom: Effect = {
  hit: 180,
  ms: 480,
  show(on, cast) {
    const T = 480;
    swell(on, cast, 1.05, "brightness(1.35) saturate(1.5)", 400);
    for (const { at: { x, y, w, h } } of sources(on, cast)) {
      const bubbles = many(9, () => ({ x: random(-0.45, 0.45) * w, y: random(-0.1, 0.45) * h, r: random(0.03, 0.075) * w, at: random(0, 0.4) }));
      on.stage.paint("behind", T, (ctx, t) => glow(ctx, x, y, w * (0.8 + 0.6 * out(t)), "#4fe03a", 0.8 * fade(t, 0.2, 0.6)));
      on.stage.paint("front", T, (ctx, t) => {
        for (const b of bubbles) {
          const p = span(t, b.at, b.at + 0.5);
          if (p <= 0 || p >= 1) continue;
          const by = y + b.y - h * 0.32 * p;
          glow(ctx, x + b.x, by, b.r * 1.8, "#6dff3c", 0.6 * hump(p));
          ring(ctx, x + b.x, by, b.r * (0.6 + 0.6 * p), b.r * (0.6 + 0.6 * p), 1.5, "#d6ff9a", 1 - p);
        }
      });
    }
    const struck = board(cast.before).filter((b) => b.card.def.id !== cast.id).flatMap((b) => on.actor(b.card.uid) ?? []);
    for (const actor of struck) {
      void play(actor.body, [{ filter: "none" }, { filter: "sepia(.7) hue-rotate(55deg) saturate(2.2) brightness(.95)", offset: 0.45 }, { filter: "none" }], { duration: T });
      const { w, h } = on.at(actor);
      const runs = many(6, (i) => ({ x: ((i + random(0.2, 0.8)) / 6 - 0.5) * w * 0.94, long: random(0.14, 0.46) * h, wide: random(0.045, 0.085) * w, late: random(0, 0.16) }));
      on.stage.paint("front", T, (ctx, t) => {
        const { x, y } = on.at(actor);
        const top = y - h * 0.5;
        const left = 1 - span(t, 0.66, 1);
        for (const r of runs) {
          const p = both(span(t, 0.04 + r.late, 0.62 + r.late));
          if (p <= 0) continue;
          const end = top + r.long * p;
          const slime = ctx.createLinearGradient(0, top, 0, end + r.wide);
          slime.addColorStop(0, "#1f7a16");
          slime.addColorStop(1, "#a6ff3f");
          ctx.globalAlpha = left * 0.95;
          ctx.fillStyle = slime;
          ctx.beginPath();
          ctx.moveTo(x + r.x - r.wide * 1.5, top);
          ctx.quadraticCurveTo(x + r.x - r.wide * 0.45, top + r.wide, x + r.x - r.wide * 0.45, end);
          ctx.arc(x + r.x, end, r.wide * 0.8, Math.PI * 0.85, Math.PI * 0.15, true);
          ctx.quadraticCurveTo(x + r.x + r.wide * 0.45, top + r.wide, x + r.x + r.wide * 1.5, top);
          ctx.fill();
          glow(ctx, x + r.x, end, r.wide * 2.2, "#7dff3a", left * 0.6);
          glow(ctx, x + r.x - r.wide * 0.25, end - r.wide * 0.2, r.wide * 0.5, "#ffffff", left);
        }
      });
    }
  },
};

export const BARGAIN: Record<BargainSound, Effect> = {
  "ancient-eyes": ancient,
  "apex-eyes": apex,
  "chronos-eyes": chronos,
  "cosmic-eyes": cosmic,
  "glacial-eyes": glacial,
  "goliath-eyes": goliath,
  "moonlit-eyes": moonlit,
  "nexus-eyes": nexus,
  "phantom-eyes": phantom,
  "starlit-eyes": starlit,
  "sunlit-eyes": sunlit,
  "venom-eyes": venom,
};
