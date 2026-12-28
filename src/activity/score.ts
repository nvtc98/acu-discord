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

  /** A card that leaps into the sky, lets go of its power there and slams back down, 1.5 seconds in all. */
  private flight(at: number, out: AudioNode): void {
    this.hiss(at + 0.08, "bandpass", 350, 3200, 0.34, 0.5, out, 0.1);
    this.tone(at + 0.08, "triangle", 110, 520, 0.36, 0.14, out, 0.05);
    this.drum(at + 0.76, 0.8, out, 160);
    this.hiss(at + 0.78, "bandpass", 3800, 700, 0.32, 0.45, out, 0.02);
    this.hiss(at + 1.12, "bandpass", 2200, 400, 0.18, 0.3, out, 0.14);
    this.drum(at + 1.3, 1.1, out, 135);
    this.hiss(at + 1.3, "lowpass", 3400, 240, 0.35, 0.5, out);
  }

  private drum(at: number, level: number, out: AudioNode, pitch = 120): void {
    this.tone(at, "sine", pitch, 42, 0.42, level, out);
    this.hiss(at, "lowpass", 900, 120, 0.09, level * 0.5, out);
  }

  /**
   * A cow: a reed-like voice through the two resonances of a mouth that opens from "mmm" to "ooo" and shuts again.
   * The pitch runs through `from`, `peak` and `to`.
   */
  private moo(at: number, [from, peak, to]: readonly [number, number, number], length: number, level: number, out: AudioNode): void {
    const { ctx } = this;
    const end = at + length;
    const voice = ctx.createOscillator();
    voice.type = "sawtooth";
    voice.frequency.setValueAtTime(from, at);
    voice.frequency.linearRampToValueAtTime(peak, at + length * 0.35);
    voice.frequency.exponentialRampToValueAtTime(to, end);
    const wobble = ctx.createOscillator();
    const sway = ctx.createGain();
    wobble.frequency.value = 6;
    sway.gain.value = peak * 0.022;
    wobble.connect(sway).connect(voice.frequency);

    const breath = ctx.createGain();
    breath.gain.setValueAtTime(0.0001, at);
    breath.gain.linearRampToValueAtTime(level * 0.45, at + length * 0.1);
    breath.gain.linearRampToValueAtTime(level, at + length * 0.35);
    breath.gain.linearRampToValueAtTime(level * 0.7, at + length * 0.7);
    breath.gain.linearRampToValueAtTime(0.0001, end);
    breath.connect(out);
    // A small cow has a small mouth, whose resonances lie higher.
    const mouth = Math.min(1.5, Math.max(0.85, (peak / 160) ** 0.4));
    for (const [shut, open, q, share] of [[230, 470, 3, 1], [560, 930, 5, 0.75], [2100, 2400, 6, 0.16]]) {
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.Q.value = q;
      filter.frequency.setValueAtTime(shut * mouth, at);
      filter.frequency.linearRampToValueAtTime(open * mouth, at + length * 0.4);
      filter.frequency.linearRampToValueAtTime(shut * mouth, end);
      const part = ctx.createGain();
      part.gain.value = share;
      voice.connect(filter).connect(part).connect(breath);
    }
    for (const o of [voice, wobble]) {
      o.start(at);
      o.stop(end + 0.02);
    }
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

  /** `strength` is how far along a chain a knock is and, for a cow, its size from 0 to 3. */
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

      // The Bò Tuôi, see src/activity/cows.ts.
      case "moo": {
        const [pitch, length] = COWS[strength];
        this.moo(at, [pitch * 0.8, pitch, pitch * 0.68], length, 0.55, out);
        if (strength === 3) this.hiss(at + 0.1, "lowpass", 500, 1800, 0.9, 0.3, out, 0.35);
        break;
      }
      case "moo-up": {
        const [pitch, length] = COWS[strength];
        this.hiss(at, "bandpass", 300, 2600, 0.42, 0.35, out, 0.36);
        this.moo(at + 0.1, [pitch * 0.6, pitch * 1.25, pitch * 1.1], length, 0.62, out);
        this.drum(at + 0.42, 0.5, out, 110);
        break;
      }
      case "moo-fall": {
        const [pitch] = COWS[strength];
        this.moo(at, [pitch * 1.25, pitch * 1.5, pitch * 0.5], 1, 0.5, out);
        break;
      }
      case "moo-hurt": {
        const [pitch] = COWS[strength];
        this.moo(at, [pitch * 1.3, pitch * 1.75, pitch * 1.2], 0.3, 0.55, out);
        break;
      }

      // The abilities of single cards, in time with src/activity/effects-*.ts.
      case "ocean-eyes":
        this.hiss(at + 0.08, "bandpass", 500, 1700, 0.34, 0.22, out, 0.2);
        this.drum(at + 0.41, 0.8, out, 130);
        this.hiss(at + 0.41, "lowpass", 5200, 380, 0.6, 0.75, out, 0.008);
        this.hiss(at + 0.46, "highpass", 3200, 6500, 0.5, 0.14, out, 0.05);
        [0.68, 0.74, 0.79, 0.86, 0.92].forEach((late, i) => this.tone(at + late, "sine", 260 + i * 70, 620 + i * 120, 0.07, 0.13, out));
        this.bell(at + 1.04, 81, 0.8, 0.07, out);
        break;
      case "astral-eyes":
        [0, 0.05, 0.09, 0.15, 0.2].forEach((late, i) => this.tone(at + late, "square", [880, 220, 1320, 330, 990][i], [440, 660, 330, 990, 220][i], 0.045, 0.07, out));
        this.tone(at + 0.27, "triangle", 300, 1250, 0.3, 0.16, out);
        [86, 90, 93, 98].forEach((note, i) => this.bell(at + 0.64 + i * 0.05, note, 0.45, 0.075, out, false));
        break;
      case "evil-eyes":
        this.tone(at, "sawtooth", 46, 98, 0.75, 0.2, out, 0.3);
        this.tone(at, "sine", 311, 293, 0.8, 0.07, out, 0.25);
        this.hiss(at + 0.3, "bandpass", 350, 3000, 0.36, 0.4, out, 0.26, 1.6);
        this.drum(at + 0.66, 0.8, out, 105);
        this.hiss(at + 0.66, "lowpass", 2400, 260, 0.48, 0.35, out);
        break;
      case "gentle-eyes":
        [69, 74, 76, 81, 85, 88].forEach((note, i) => this.bell(at + i * 0.085, note, 1.1, 0.055, out));
        this.hiss(at + 0.35, "bandpass", 1800, 3600, 0.6, 0.07, out, 0.3);
        break;
      case "stella-eyes":
        this.hiss(at, "bandpass", 260, 1500, 0.46, 0.4, out, 0.38);
        this.bell(at + 0.4, 74, 0.5, 0.08, out);
        this.tone(at + 0.5, "sawtooth", 1100, 170, 0.26, 0.12, out, 0.05);
        this.drum(at + 0.74, 1.1, out, 170);
        this.hiss(at + 0.74, "lowpass", 4600, 260, 0.4, 0.6, out);
        this.bell(at + 0.75, 62, 1, 0.1, out);
        break;
      case "wicked-eyes":
        this.tone(at, "sine", 130, 330, 0.55, 0.26, out, 0.16);
        this.tone(at + 0.45, "sine", 340, 98, 0.66, 0.24, out, 0.1);
        this.tone(at + 0.46, "triangle", 512, 148, 0.6, 0.05, out, 0.12);
        this.hiss(at, "lowpass", 380, 900, 1, 0.24, out, 0.4);
        [0.3, 0.38, 0.52, 0.61, 0.7].forEach((late, i) => this.tone(at + late, "sine", 300 + i * 60, 700 + i * 90, 0.06, 0.07, out));
        break;
      case "ancient-eyes":
        [62, 69].forEach((note, i) => this.bell(at + i * 0.1, note, 0.6, 0.06, out, false));
        this.hiss(at, "bandpass", 700, 1500, 0.3, 0.09, out, 0.1);
        break;
      case "apex-eyes":
        [0.02, 0.06, 0.1].forEach((late) => this.hiss(at + late, "bandpass", 3600, 900, 0.11, 0.3, out, 0.01, 1.5));
        this.tone(at, "sawtooth", 105, 58, 0.3, 0.14, out, 0.04);
        break;
      case "chronos-eyes":
        [0, 0.08, 0.15, 0.21, 0.26].forEach((late, i) => this.tone(at + late, "square", i % 2 ? 1500 : 1900, 1100, 0.022, 0.09, out));
        this.bell(at + 0.28, 57, 0.6, 0.07, out, false);
        break;
      case "cosmic-eyes":
        this.tone(at, "sine", 220, 660, 0.3, 0.1, out, 0.1);
        [81, 88].forEach((note, i) => this.bell(at + 0.24 + i * 0.05, note, 0.5, 0.05, out, false));
        break;
      case "glacial-eyes":
        this.hiss(at, "highpass", 5200, 8000, 0.2, 0.1, out, 0.08);
        [95, 100, 98, 103].forEach((note, i) => this.bell(at + 0.2 + i * 0.028, note, 0.3, 0.045, out, false));
        break;
      case "goliath-eyes":
        this.tone(at, "sawtooth", 38, 74, 0.34, 0.2, out, 0.16);
        this.drum(at + 0.25, 0.6, out, 92);
        this.hiss(at + 0.25, "lowpass", 1300, 200, 0.26, 0.3, out);
        break;
      case "moonlit-eyes":
        this.flight(at, out);
        [69, 74, 77, 81, 86].forEach((note, i) => this.bell(at + 0.34 + i * 0.08, note, 1.1, 0.07, out));
        this.tone(at + 0.3, "sine", 220, 440, 0.55, 0.12, out, 0.3);
        [93, 89, 86, 84, 81].forEach((note, i) => this.bell(at + 0.98 + i * 0.035, note, 0.9, 0.075, out));
        break;
      case "nexus-eyes":
        this.hiss(at, "bandpass", 2600, 4600, 0.2, 0.2, out, 0.01, 2.5);
        this.tone(at, "sawtooth", 170, 340, 0.2, 0.06, out);
        this.bell(at + 0.24, 74, 0.6, 0.08, out, false);
        break;
      case "phantom-eyes":
        this.hiss(at, "bandpass", 420, 1900, 0.42, 0.26, out, 0.2, 2.2);
        this.tone(at, "sine", 440, 311, 0.42, 0.06, out, 0.14);
        break;
      case "starlit-eyes":
        this.flight(at, out);
        for (let i = 0; i < 9; i++) this.bell(at + 0.34 + i * 0.045, [74, 78, 81, 85, 86, 90, 93, 97, 98][i], 0.5, 0.05, out, false);
        [0.8, 0.86, 0.92, 0.98].forEach((late, i) => this.tone(at + late, "triangle", 2100 - i * 180, 320, 0.24, 0.1, out));
        [98, 93, 90, 86].forEach((note, i) => this.bell(at + 1.0 + i * 0.04, note, 0.9, 0.07, out));
        break;
      case "sunlit-eyes":
        this.flight(at, out);
        this.tone(at + 0.25, "sawtooth", 73, 147, 0.55, 0.16, out, 0.25);
        this.hiss(at + 0.3, "lowpass", 900, 4200, 0.45, 0.55, out, 0.12);
        [62, 66, 69, 74].forEach((note) => this.bell(at + 0.76, note, 1.4, 0.075, out));
        [78, 81, 86].forEach((note, i) => this.bell(at + 1.02 + i * 0.04, note, 1, 0.08, out));
        break;
      case "venom-eyes":
        [0, 0.07, 0.15].forEach((late, i) => this.tone(at + late, "sine", 190 + i * 45, 90 + i * 20, 0.1, 0.13, out));
        this.hiss(at + 0.05, "bandpass", 1500, 600, 0.3, 0.08, out, 0.06, 2);
        break;
    }
  }
}

export type EternalSound = "ocean-eyes" | "astral-eyes" | "evil-eyes" | "gentle-eyes" | "stella-eyes" | "wicked-eyes";
export type BargainSound =
  | "ancient-eyes" | "apex-eyes" | "chronos-eyes" | "cosmic-eyes" | "glacial-eyes" | "goliath-eyes"
  | "moonlit-eyes" | "nexus-eyes" | "phantom-eyes" | "starlit-eyes" | "sunlit-eyes" | "venom-eyes";
/** Cards with a sound and an effect of their own, by card id. */
export type CardSound = EternalSound | BargainSound;

export type CowSound = "moo" | "moo-up" | "moo-fall" | "moo-hurt";

export type Sound =
  | "click" | "pick" | "back" | "draw" | "reveal" | "land" | "ram" | "knock" | "fall" | "shatter"
  | "ability" | "my-turn" | "foe-turn" | "tide-good" | "tide-bad" | "won" | "lost" | CardSound | CowSound;

/** Pitch in hertz and length in seconds of a cow's moo, by its size. */
const COWS = [
  [265, 0.5],
  [180, 0.7],
  [145, 0.85],
  [105, 1.15],
] as const;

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
