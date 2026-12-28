/** The game's music and sounds, all synthesised: there are no audio files to load or license. */

/** Plays into `music` and `effects`. Works on any audio context, so it can also be rendered offline. */
export class Score {
  private readonly noise: AudioBuffer;
  readonly music: GainNode;
  readonly effects: GainNode;
  private readonly room: GainNode;

  constructor(private readonly ctx: BaseAudioContext) {
    const out = ctx.createDynamicsCompressor();
    out.threshold.value = -16;
    out.ratio.value = 5;
    out.connect(ctx.destination);
    this.music = ctx.createGain();
    this.effects = ctx.createGain();
    this.music.connect(out);
    this.effects.connect(out);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const samples = this.noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;

    // A stone hall: noise that dies away over two and a half seconds.
    const echo = ctx.createBuffer(2, ctx.sampleRate * 2.5, ctx.sampleRate);
    for (const channel of [0, 1]) {
      const data = echo.getChannelData(channel);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3;
    }
    const hall = ctx.createConvolver();
    hall.buffer = echo;
    this.room = ctx.createGain();
    this.room.connect(hall).connect(this.music);
  }

  // ---------------------------------------------------------------- building blocks

  /** A gain that rises to `level` and falls silent by `at + length`. */
  private envelope(at: number, attack: number, length: number, level: number, to: AudioNode): GainNode {
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(level, at + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    gain.connect(to);
    return gain;
  }

  private tone(at: number, type: OscillatorType, from: number, to: number, length: number, level: number, out: AudioNode, attack = 0.004): void {
    const wave = this.ctx.createOscillator();
    wave.type = type;
    wave.frequency.setValueAtTime(from, at);
    if (to !== from) wave.frequency.exponentialRampToValueAtTime(to, at + length * 0.8);
    wave.connect(this.envelope(at, attack, length, level, out));
    wave.start(at);
    wave.stop(at + length + 0.02);
  }

  private hiss(at: number, type: BiquadFilterType, from: number, to: number, length: number, level: number, out: AudioNode, attack = 0.003, q = 0.8): void {
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + length);
    source.connect(filter).connect(this.envelope(at, attack, length, level, out));
    source.start(at, Math.random());
    source.stop(at + length + 0.02);
  }

  /** A struck bell: a sine whose brightness fades before its pitch does. */
  private bell(at: number, note: number, length: number, level: number, out: AudioNode, echo = true): void {
    const wave = this.ctx.createOscillator();
    const shimmer = this.ctx.createOscillator();
    const depth = this.ctx.createGain();
    wave.frequency.value = hertz(note);
    shimmer.frequency.value = hertz(note) * 3.01;
    depth.gain.setValueAtTime(hertz(note) * 1.6, at);
    depth.gain.exponentialRampToValueAtTime(1, at + length * 0.4);
    shimmer.connect(depth).connect(wave.frequency);
    const voice = this.envelope(at, 0.005, length, level, out);
    if (echo) voice.connect(this.room);
    wave.connect(voice);
    for (const o of [wave, shimmer]) {
      o.start(at);
      o.stop(at + length + 0.02);
    }
  }

  private drum(at: number, level: number, out: AudioNode, pitch = 120): void {
    this.tone(at, "sine", pitch, 42, 0.42, level, out);
    this.hiss(at, "lowpass", 900, 120, 0.09, level * 0.5, out);
  }

  // ---------------------------------------------------------------- music

  /** Plays one sixteenth of the piece. `heat` runs from 0 on the first screen to 1 in a battle's last turns. */
  step(step: number, at: number, heat: number): void {
    const { music } = this;
    const beat = step % 16;
    const bar = Math.floor(step / 16) % 16;
    const chord = CHORDS[Math.floor(bar / 2)];
    const length = STEP * 32;

    if (step % 32 === 0) {
      const filter = this.ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(320, at);
      filter.frequency.linearRampToValueAtTime(700 + heat * 700, at + length * 0.55);
      filter.frequency.linearRampToValueAtTime(320, at + length);
      const swell = this.ctx.createGain();
      swell.gain.setValueAtTime(0.0001, at);
      swell.gain.linearRampToValueAtTime(0.05, at + 0.9);
      swell.gain.setValueAtTime(0.05, at + length - 0.4);
      swell.gain.linearRampToValueAtTime(0.0001, at + length + 0.8);
      filter.connect(swell).connect(music);
      swell.connect(this.room);
      for (const note of chord)
        for (const detune of [-7, 6]) {
          const wave = this.ctx.createOscillator();
          wave.type = "sawtooth";
          wave.frequency.value = hertz(note);
          wave.detune.value = detune;
          wave.connect(filter);
          wave.start(at);
          wave.stop(at + length + 0.9);
        }
    }

    const melody = MELODY[bar % 8][beat / 2];
    if (melody !== undefined && melody !== null && (heat > 0 || bar % 2 === 0))
      this.bell(at, melody, 1.7, heat > 0 ? 0.075 : 0.06, music);

    if (!heat) return;
    const root = chord[0] - 12;
    const fast = heat > 0.7;
    if (beat % (fast ? 1 : 2) === 0 && !(beat === 14 && bar % 2)) {
      const accent = beat % 8 === 0 ? 1 : beat % 4 === 0 ? 0.75 : 0.5;
      this.tone(at, "triangle", hertz(beat === 6 || beat === 12 ? root + 7 : root), hertz(beat === 6 || beat === 12 ? root + 7 : root), STEP * 1.7, 0.17 * accent, music);
    }
    if (beat === 0 || beat === 6 || beat === 10) this.drum(at, beat ? 0.2 : 0.3, music);
    if (bar % 4 === 3 && beat >= 12) this.drum(at, 0.12 + (beat - 12) * 0.035, music, 170);
    if (beat === 4 || beat === 12) this.hiss(at, "bandpass", 1900, 1300, 0.11, 0.075, music);
    if (heat > 0.4 && beat % 4 === 2) this.hiss(at, "highpass", 7500, 7500, 0.04, 0.035, music);
    if (fast && beat % 2) this.hiss(at, "highpass", 8500, 8500, 0.025, 0.022, music);
    // The upper voice joins once the battle is under way.
    if (heat > 0.4 && beat % 4 !== 0 && beat % 2 === 0) this.bell(at, chord[(beat / 2) % chord.length] + 12, 0.5, 0.022, music);
  }

  // ---------------------------------------------------------------- sounds

  play(sound: Sound, at: number, strength = 1): void {
    const { effects: out } = this;
    switch (sound) {
      case "click":
        this.tone(at, "triangle", 620, 420, 0.07, 0.3, out);
        break;
      case "pick":
        this.hiss(at, "bandpass", 900, 2600, 0.13, 0.55, out, 0.02);
        this.tone(at, "sine", 330, 470, 0.1, 0.2, out);
        break;
      case "back":
        this.hiss(at, "bandpass", 2200, 700, 0.16, 0.5, out, 0.02);
        break;
      case "draw":
        this.hiss(at, "bandpass", 1500, 4200, 0.15, 0.55, out, 0.04, 1.4);
        break;
      case "reveal":
        this.hiss(at, "bandpass", 500, 2400, 0.36, 0.3, out, 0.2);
        this.tone(at + 0.2, "triangle", 196, 185, 0.5, 0.09, out);
        break;
      case "land":
        this.drum(at, 0.65, out, 150);
        this.hiss(at, "lowpass", 2600, 300, 0.13, 0.2, out);
        break;
      case "ram":
        this.drum(at, 1.1, out, 190);
        this.hiss(at, "lowpass", 3800, 240, 0.26, 0.7, out);
        this.tone(at, "sawtooth", 95, 38, 0.32, 0.26, out);
        break;
      case "knock":
        this.tone(at, "square", 210 - strength * 26, 90, 0.09, 0.09, out);
        this.drum(at, 0.3, out, 210 - strength * 20);
        break;
      case "fall":
        this.tone(at, "sine", 900, 95, 0.95, 0.1, out, 0.05);
        this.tone(at, "triangle", 905, 90, 0.95, 0.06, out, 0.05);
        this.hiss(at, "bandpass", 2600, 260, 0.95, 0.18, out, 0.12);
        this.drum(at + 0.92, 0.4, out, 80);
        break;
      case "shatter":
        this.hiss(at, "highpass", 1800, 5200, 0.4, 0.26, out);
        [88, 93, 97, 102].forEach((note, i) => this.bell(at + i * 0.035, note, 0.4, 0.05, out, false));
        this.drum(at, 0.35, out, 140);
        break;
      case "ability":
        [74, 81, 86].forEach((note, i) => this.bell(at + i * 0.06, note, 0.8, 0.07, out, false));
        break;
      case "my-turn":
        this.bell(at, 62, 1.5, 0.13, out, false);
        this.bell(at + 0.13, 69, 1.5, 0.12, out, false);
        break;
      case "foe-turn":
        this.bell(at, 50, 1.5, 0.15, out, false);
        this.bell(at + 0.13, 51, 1.3, 0.08, out, false);
        break;
      case "tide-good":
        [65, 69, 74].forEach((note, i) => this.bell(at + i * 0.09, note, 0.8, 0.08, out, false));
        break;
      case "tide-bad":
        [62, 58, 53].forEach((note, i) => this.bell(at + i * 0.11, note, 0.9, 0.09, out, false));
        break;
      case "won":
        [62, 66, 69, 74, 78, 81, 86].forEach((note, i) => this.bell(at + i * 0.12, note, 2.4, 0.12, out, false));
        for (const i of [0, 0.36, 0.72]) this.drum(at + i, 0.45, out);
        break;
      case "lost":
        [62, 61, 57, 53, 50].forEach((note, i) => this.bell(at + i * 0.26, note, 2.2, 0.12, out, false));
        this.drum(at + 1.05, 0.5, out, 90);
        break;
    }
  }
}

export type Sound =
  | "click" | "pick" | "back" | "draw" | "reveal" | "land" | "ram" | "knock" | "fall" | "shatter"
  | "ability" | "my-turn" | "foe-turn" | "tide-good" | "tide-bad" | "won" | "lost";

const hertz = (note: number): number => 440 * 2 ** ((note - 69) / 12);

/** Seconds in a sixteenth, at 92 beats a minute. */
export const STEP = 60 / 92 / 4;

/** D minor, two bars each; the E flat before the last chord gives it its unease. */
const CHORDS = [
  [50, 57, 62, 65],
  [46, 58, 62, 65],
  [43, 58, 62, 67],
  [45, 57, 61, 64],
  [50, 57, 62, 65],
  [41, 57, 60, 65],
  [51, 55, 58, 63],
  [45, 57, 61, 67],
];

const _ = null;
/** Eighth notes over eight bars; the second pass meets other chords. */
const MELODY: (number | null)[][] = [
  [74, _, _, 77, _, _, 76, _],
  [74, _, 69, _, _, _, _, _],
  [70, _, _, 74, _, _, 77, _],
  [76, _, 74, _, _, _, _, _],
  [79, _, _, 77, _, _, 74, _],
  [70, _, 67, _, _, _, 69, _],
  [73, _, _, 76, _, _, 81, _],
  [79, _, 76, _, 73, _, _, _],
];
