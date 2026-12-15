/**
 * Spell Duel - procedural sound engine (Web Audio API, zero dependencies).
 *
 * Every sound is synthesized live at runtime: oscillators, generated noise,
 * filters, envelopes, and a generated reverb impulse. No audio files, no samples.
 *
 * - SSR-safe: every export is a no-op when there is no window / AudioContext.
 * - Lazily creates the AudioContext on the first call and resumes it on the
 *   first user gesture (browsers block audio until then).
 * - Master bus: gain -> compressor -> soft limiter -> destination, so stacked
 *   sounds never clip.
 */

export type Element =
  | "fire" | "ice" | "lightning" | "earth" | "wind"
  | "water" | "shadow" | "light" | "arcane" | "nature";

export type Tier = "common" | "uncommon" | "rare" | "epic" | "legendary" | "mythic";

export const ELEMENTS: readonly Element[] = [
  "fire", "ice", "lightning", "earth", "wind", "water", "shadow", "light", "arcane", "nature",
];
export const TIERS: readonly Tier[] = ["common", "uncommon", "rare", "epic", "legendary", "mythic"];

const STORAGE_KEY = "spellduel.audio";

interface Settings { muted: boolean; volume: number }

const hasWindow = (): boolean => typeof window !== "undefined" && typeof document !== "undefined";

function getAC(): typeof AudioContext | null {
  if (!hasWindow()) return null;
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function loadSettings(): Settings {
  const def: Settings = { muted: false, volume: 0.8 };
  if (!hasWindow()) return def;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return def;
    const p = JSON.parse(raw) as Partial<Settings>;
    return {
      muted: typeof p.muted === "boolean" ? p.muted : def.muted,
      volume: typeof p.volume === "number" && isFinite(p.volume) ? clamp(p.volume, 0, 1) : def.volume,
    };
  } catch {
    return def;
  }
}

function saveSettings(): void {
  if (!hasWindow()) return;
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch { /* private mode */ }
}

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

let settings: Settings = loadSettings();

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

interface Engine {
  ctx: AudioContext;
  /** where sounds connect (start of master chain) */
  bus: GainNode;
  dry: GainNode;
  wet: GainNode;
  conv: ConvolverNode;
  master: GainNode;
  noiseWhite: AudioBuffer;
  noisePink: AudioBuffer;
  noiseBrown: AudioBuffer;
}

let engine: Engine | null = null;
let gestureHooked = false;
/** set true if the runtime has no Web Audio at all */
let unavailable = false;

function makeNoise(ctx: BaseAudioContext, seconds: number, color: "white" | "pink" | "brown"): AudioBuffer {
  const n = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  if (color === "white") {
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  } else if (color === "brown") {
    let last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    }
  } else {
    // Paul Kellet pink filter
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
  }
  // normalize to peak 1
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
  if (peak > 0) for (let i = 0; i < n; i++) d[i] /= peak;
  return buf;
}

/** Generated impulse response: stereo decaying noise, darkened over time, with a few early reflections. */
function makeImpulse(ctx: BaseAudioContext, seconds: number, decay: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.floor(sr * seconds);
  const ir = ctx.createBuffer(2, n, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const env = Math.pow(1 - t, decay);
      const w = Math.random() * 2 - 1;
      // progressively darker tail (one-pole lowpass whose coefficient falls over time)
      const a = 0.55 - 0.45 * t;
      lp += a * (w - lp);
      d[i] = lp * env;
    }
    // short fade-in avoids a click
    const fade = Math.floor(sr * 0.004);
    for (let i = 0; i < fade; i++) d[i] *= i / fade;
  }
  // early reflections
  const taps = [0.011, 0.019, 0.031, 0.043];
  for (let k = 0; k < taps.length; k++) {
    const idx = Math.floor(taps[k] * sr);
    if (idx < n) {
      ir.getChannelData(k % 2)[idx] += 0.5 * Math.pow(0.7, k);
      ir.getChannelData((k + 1) % 2)[idx + 7 < n ? idx + 7 : idx] += 0.35 * Math.pow(0.7, k);
    }
  }
  return ir;
}

function limiterCurve(): Float32Array<ArrayBuffer> {
  // linear up to 0.7, then smoothly approaches 0.98
  const N = 2048;
  const c = new Float32Array(N);
  const knee = 0.7, ceil = 0.98;
  for (let i = 0; i < N; i++) {
    const x = (i / (N - 1)) * 2 - 1;
    const a = Math.abs(x);
    let y: number;
    if (a <= knee) y = a;
    else y = knee + (ceil - knee) * Math.tanh((a - knee) / (ceil - knee));
    c[i] = Math.sign(x) * y;
  }
  return c;
}

function buildChain(ctx: AudioContext): Engine {
  const bus = ctx.createGain();
  bus.gain.value = 1;

  const dry = ctx.createGain();
  dry.gain.value = 1;
  bus.connect(dry);

  const conv = ctx.createConvolver();
  conv.normalize = true;
  conv.buffer = makeImpulse(ctx, 2.6, 2.6);
  const wet = ctx.createGain();
  wet.gain.value = 1;
  const wetTone = ctx.createBiquadFilter();
  wetTone.type = "highpass";
  wetTone.frequency.value = 180;
  bus.connect(conv);
  conv.connect(wetTone);
  wetTone.connect(wet);

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -10;
  comp.knee.value = 6;
  comp.ratio.value = 8;
  comp.attack.value = 0.003;
  comp.release.value = 0.18;

  const limiter = ctx.createWaveShaper();
  limiter.curve = limiterCurve();
  limiter.oversample = "4x";

  const master = ctx.createGain();
  master.gain.value = settings.muted ? 0 : settings.volume;

  dry.connect(comp);
  wet.connect(comp);
  comp.connect(limiter);
  limiter.connect(master);
  master.connect(ctx.destination);

  return {
    ctx, bus, dry, wet, conv, master,
    noiseWhite: makeNoise(ctx, 2, "white"),
    noisePink: makeNoise(ctx, 2, "pink"),
    noiseBrown: makeNoise(ctx, 3, "brown"),
  };
}

function hookGesture(): void {
  if (gestureHooked || !hasWindow()) return;
  gestureHooked = true;
  const resume = () => {
    if (engine && engine.ctx.state === "suspended") void engine.ctx.resume().catch(() => {});
  };
  for (const ev of ["pointerdown", "touchend", "mousedown", "keydown"]) {
    window.addEventListener(ev, resume, { capture: true, passive: true });
  }
}

/** Returns the engine, creating it on first use. Null when audio is unavailable (SSR, old browser). */
function getEngine(): Engine | null {
  if (unavailable) return null;
  if (engine) {
    if (engine.ctx.state === "suspended") void engine.ctx.resume().catch(() => {});
    return engine;
  }
  const AC = getAC();
  if (!AC) { unavailable = true; return null; }
  try {
    const ctx = new AC();
    engine = buildChain(ctx);
    hookGesture();
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    return engine;
  } catch {
    unavailable = true;
    return null;
  }
}

// ---------------------------------------------------------------------------
// Synth helpers
// ---------------------------------------------------------------------------

type Wave = OscillatorType | PeriodicWave;

interface ToneOpts {
  freq: number;
  /** glide target */
  freqEnd?: number;
  /** exponential glide (default) or linear */
  glideLinear?: boolean;
  type?: Wave;
  start: number;
  /** total length including release */
  dur: number;
  attack?: number;
  /** gain at peak */
  gain?: number;
  /** exponential decay time constant after attack; default = dur/4 */
  decay?: number;
  detune?: number;
  dest: AudioNode;
  /** optional filter inserted before dest */
  filter?: BiquadFilterNode;
  pan?: number;
}

function envGain(ctx: BaseAudioContext, t0: number, dur: number, attack: number, peak: number): GainNode {
  const g = ctx.createGain();
  const a = Math.max(0.001, attack);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(peak, t0 + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.max(dur, a + 0.01));
  return g;
}

function tone(ctx: BaseAudioContext, o: ToneOpts): OscillatorNode {
  const osc = ctx.createOscillator();
  if (typeof o.type === "string" || o.type === undefined) osc.type = (o.type as OscillatorType) ?? "sine";
  else osc.setPeriodicWave(o.type);
  osc.frequency.setValueAtTime(Math.max(1, o.freq), o.start);
  if (o.freqEnd !== undefined) {
    if (o.glideLinear) osc.frequency.linearRampToValueAtTime(Math.max(1, o.freqEnd), o.start + o.dur);
    else osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.freqEnd), o.start + o.dur);
  }
  if (o.detune) osc.detune.value = o.detune;
  const g = envGain(ctx, o.start, o.dur, o.attack ?? 0.005, o.gain ?? 0.3);
  let head: AudioNode = osc;
  if (o.filter) { osc.connect(o.filter); head = o.filter; }
  head.connect(g);
  let tail: AudioNode = g;
  if (o.pan !== undefined && typeof ctx.createStereoPanner === "function") {
    const p = ctx.createStereoPanner();
    p.pan.value = clamp(o.pan, -1, 1);
    g.connect(p);
    tail = p;
  }
  tail.connect(o.dest);
  osc.start(o.start);
  osc.stop(o.start + o.dur + 0.05);
  return osc;
}

interface NoiseOpts {
  start: number;
  dur: number;
  attack?: number;
  gain?: number;
  color?: "white" | "pink" | "brown";
  filter?: BiquadFilterType;
  freq?: number;
  freqEnd?: number;
  q?: number;
  dest: AudioNode;
  pan?: number;
  rate?: number;
}

function noise(e: Engine, o: NoiseOpts): AudioBufferSourceNode {
  const ctx = e.ctx;
  const src = ctx.createBufferSource();
  const color = o.color ?? "white";
  src.buffer = color === "white" ? e.noiseWhite : color === "pink" ? e.noisePink : e.noiseBrown;
  src.loop = true;
  src.loopStart = 0;
  // random offset so repeats don't sound identical
  const offset = Math.random() * 1.0;
  if (o.rate) src.playbackRate.value = o.rate;
  let head: AudioNode = src;
  if (o.filter) {
    const f = ctx.createBiquadFilter();
    f.type = o.filter;
    f.frequency.setValueAtTime(o.freq ?? 1000, o.start);
    if (o.freqEnd !== undefined) f.frequency.exponentialRampToValueAtTime(Math.max(10, o.freqEnd), o.start + o.dur);
    f.Q.value = o.q ?? 1;
    src.connect(f);
    head = f;
  }
  const g = envGain(ctx, o.start, o.dur, o.attack ?? 0.005, o.gain ?? 0.3);
  head.connect(g);
  let tail: AudioNode = g;
  if (o.pan !== undefined && typeof ctx.createStereoPanner === "function") {
    const p = ctx.createStereoPanner();
    p.pan.value = clamp(o.pan, -1, 1);
    g.connect(p);
    tail = p;
  }
  tail.connect(o.dest);
  src.start(o.start, offset);
  src.stop(o.start + o.dur + 0.05);
  return src;
}

/** Short burst of band-passed noise (crackle, tick, click). */
function burst(e: Engine, start: number, dur: number, freq: number, q: number, gain: number, dest: AudioNode, type: BiquadFilterType = "bandpass"): void {
  noise(e, { start, dur, attack: 0.001, gain, filter: type, freq, q, dest });
}

/** Send a node into the reverb with given amount. */
function send(e: Engine, node: AudioNode, amount: number): GainNode {
  const g = e.ctx.createGain();
  g.gain.value = amount;
  node.connect(g);
  g.connect(e.conv);
  return g;
}

/**
 * Per-sound level trims, tuned from headless-Chrome peak/RMS measurements so
 * the sounds sit at similar loudness (short ticks/clicks are intentionally lower).
 */
const LEVEL: Record<string, number> = {
  cast_fire: 2.0, cast_ice: 1.25, cast_lightning: 1.0, cast_earth: 1.0, cast_wind: 1.5,
  cast_water: 1.9, cast_shadow: 1.35, cast_light: 1.25, cast_arcane: 2.4, cast_nature: 1.45,
  reveal_common: 1.3, reveal_uncommon: 1.9, reveal_rare: 1.7, reveal_epic: 1.4, reveal_legendary: 1.3, reveal_mythic: 1.15,
  impact_common: 1.3, impact_uncommon: 1.2, impact_rare: 1.1, impact_epic: 1.1, impact_legendary: 1.05, impact_mythic: 1.0,
  tick: 1.5, tick_urgent: 1.3, tick_final: 1.15, fizzle: 1.4, victory: 1.15, defeat: 1.7, ui_click: 1.6,
  ambient: 1.0,
};

/** A per-sound output node that goes to dry, and optionally to reverb. */
function out(e: Engine, reverb = 0, level = 1): GainNode {
  const g = e.ctx.createGain();
  g.gain.value = level;
  g.connect(e.dry);
  if (reverb > 0) send(e, g, reverb);
  return g;
}

/** Bell-like tone: sine + inharmonic partials (FM-ish additive), fast attack, long decay. */
function bell(e: Engine, dest: AudioNode, start: number, freq: number, dur: number, gain: number, brightness = 1): void {
  const ctx = e.ctx;
  const partials: Array<[number, number, number]> = [
    [1, 1, 1],
    [2.0, 0.35 * brightness, 0.6],
    [2.76, 0.22 * brightness, 0.45],
    [5.4, 0.1 * brightness, 0.25],
  ];
  for (const [ratio, amp, dec] of partials) {
    if (freq * ratio > ctx.sampleRate / 2 - 100) continue;
    tone(ctx, { freq: freq * ratio, start, dur: dur * dec, attack: 0.003, gain: gain * amp, dest, type: "sine" });
  }
}

/** Karplus-Strong plucked string rendered into a buffer (woody / harp pluck). */
function pluckBuffer(ctx: BaseAudioContext, freq: number, dur: number, damp: number, bright: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.floor(sr * dur);
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  const period = Math.max(2, Math.round(sr / freq));
  const line = new Float32Array(period);
  let prev = 0;
  for (let i = period - 1; i >= 0; i--) {
    const w = Math.random() * 2 - 1;
    prev = prev + bright * (w - prev); // lowpassed excitation = softer, woodier
    line[i] = prev;
  }
  let idx = 0;
  for (let i = 0; i < n; i++) {
    const cur = line[idx];
    const next = line[(idx + 1) % period];
    d[i] = cur;
    line[idx] = damp * 0.5 * (cur + next);
    idx = (idx + 1) % period;
  }
  // fade tail
  const fade = Math.min(n, Math.floor(sr * 0.05));
  for (let i = 0; i < fade; i++) d[n - 1 - i] *= i / fade;
  return buf;
}

function playBuffer(ctx: BaseAudioContext, buf: AudioBuffer, start: number, gain: number, dest: AudioNode, rate = 1): void {
  const s = ctx.createBufferSource();
  s.buffer = buf;
  s.playbackRate.value = rate;
  const g = ctx.createGain();
  g.gain.value = gain;
  s.connect(g);
  g.connect(dest);
  s.start(start);
}

const midi = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

// ---------------------------------------------------------------------------
// Element casts
// ---------------------------------------------------------------------------

function castFire(e: Engine): void {
  const d = out(e, 0.15, LEVEL.cast_fire);
  const t = e.ctx.currentTime + 0.01;
  // whoosh: bandpass sweep up then the tail falls
  noise(e, { start: t, dur: 0.55, attack: 0.08, gain: 0.55, color: "pink", filter: "bandpass", freq: 350, freqEnd: 2600, q: 1.2, dest: d });
  noise(e, { start: t + 0.3, dur: 0.45, attack: 0.02, gain: 0.35, color: "pink", filter: "bandpass", freq: 2200, freqEnd: 500, q: 1.0, dest: d });
  // low roar body
  noise(e, { start: t, dur: 0.7, attack: 0.1, gain: 0.35, color: "brown", filter: "lowpass", freq: 400, dest: d });
  // crackles: random short high bursts
  for (let i = 0; i < 14; i++) {
    const at = t + 0.05 + Math.random() * 0.6;
    burst(e, at, 0.008 + Math.random() * 0.02, 1800 + Math.random() * 4000, 2.5, 0.25 + Math.random() * 0.3, d);
  }
}

function castIce(e: Engine): void {
  const d = out(e, 0.45, LEVEL.cast_ice);
  const ctx = e.ctx;
  const t = ctx.currentTime + 0.01;
  // glassy shimmer: cluster of high inharmonic sines with slow beating
  const base = [2093, 2637, 3136, 3951, 4699];
  base.forEach((f, i) => {
    tone(ctx, { freq: f, start: t + i * 0.035, dur: 0.9 - i * 0.08, attack: 0.01, gain: 0.12, dest: d, type: "sine", pan: (i - 2) * 0.25 });
    tone(ctx, { freq: f * 1.004, start: t + i * 0.035, dur: 0.9 - i * 0.08, attack: 0.01, gain: 0.08, dest: d, type: "sine" });
  });
  // crystalline crack at the start
  burst(e, t, 0.03, 6000, 3, 0.25, d, "highpass");
  // frosty noise sparkle
  noise(e, { start: t, dur: 0.8, attack: 0.05, gain: 0.12, filter: "highpass", freq: 7000, dest: d });
}

function castLightning(e: Engine): void {
  const d = out(e, 0.25, LEVEL.cast_lightning);
  const ctx = e.ctx;
  const t = ctx.currentTime + 0.005;
  // zap: fast downward saw sweep
  tone(ctx, { freq: 3200, freqEnd: 180, start: t, dur: 0.16, attack: 0.001, gain: 0.3, dest: d, type: "sawtooth" });
  // electric buzz (square, jittery)
  const buzz = tone(ctx, { freq: 110, start: t, dur: 0.35, attack: 0.002, gain: 0.12, dest: d, type: "square" });
  const lfo = ctx.createOscillator();
  lfo.type = "square";
  lfo.frequency.value = 38;
  const lg = ctx.createGain();
  lg.gain.value = 25;
  lfo.connect(lg);
  lg.connect(buzz.frequency);
  lfo.start(t);
  lfo.stop(t + 0.4);
  // crack: sharp noise transient + a couple of after-cracks
  burst(e, t, 0.05, 3500, 0.8, 0.7, d, "highpass");
  burst(e, t + 0.07, 0.03, 2500, 1, 0.35, d, "highpass");
  burst(e, t + 0.13, 0.04, 2000, 1, 0.25, d, "highpass");
  // thunder tail
  noise(e, { start: t + 0.05, dur: 0.5, attack: 0.01, gain: 0.3, color: "brown", filter: "lowpass", freq: 500, freqEnd: 120, dest: d });
}

function castEarth(e: Engine): void {
  const d = out(e, 0.2, LEVEL.cast_earth);
  const ctx = e.ctx;
  const t = ctx.currentTime + 0.01;
  // low rumble
  noise(e, { start: t, dur: 1.0, attack: 0.12, gain: 0.8, color: "brown", filter: "lowpass", freq: 220, freqEnd: 90, dest: d });
  tone(ctx, { freq: 48, freqEnd: 36, start: t, dur: 0.95, attack: 0.08, gain: 0.45, dest: d, type: "sine" });
  // grinding stones: amplitude-modulated low noise
  const grind = noise(e, { start: t + 0.05, dur: 0.8, attack: 0.1, gain: 0.25, color: "pink", filter: "bandpass", freq: 300, q: 2, dest: d });
  void grind;
  // rock cracks
  for (let i = 0; i < 5; i++) burst(e, t + 0.1 + Math.random() * 0.6, 0.03, 700 + Math.random() * 600, 3, 0.25, d);
}

function castWind(e: Engine): void {
  const d = out(e, 0.3, LEVEL.cast_wind);
  const t = e.ctx.currentTime + 0.01;
  // filtered noise sweeps, two passes
  noise(e, { start: t, dur: 0.6, attack: 0.15, gain: 0.6, color: "pink", filter: "bandpass", freq: 400, freqEnd: 3000, q: 3, dest: d, pan: -0.4 });
  noise(e, { start: t + 0.35, dur: 0.65, attack: 0.1, gain: 0.55, color: "pink", filter: "bandpass", freq: 3200, freqEnd: 500, q: 3, dest: d, pan: 0.4 });
  noise(e, { start: t + 0.1, dur: 0.8, attack: 0.2, gain: 0.2, color: "white", filter: "highpass", freq: 5000, dest: d });
}

function castWater(e: Engine): void {
  const d = out(e, 0.3, LEVEL.cast_water);
  const ctx = e.ctx;
  const t = ctx.currentTime + 0.01;
  // splash wash
  noise(e, { start: t, dur: 0.7, attack: 0.03, gain: 0.3, color: "pink", filter: "bandpass", freq: 1500, freqEnd: 600, q: 0.8, dest: d });
  // bubbles: short sine blips with fast upward pitch sweep
  for (let i = 0; i < 12; i++) {
    const at = t + 0.03 + Math.random() * 0.6;
    const f = 300 + Math.random() * 700;
    const len = 0.04 + Math.random() * 0.06;
    tone(ctx, { freq: f, freqEnd: f * (1.6 + Math.random() * 0.8), start: at, dur: len, attack: 0.004, gain: 0.18 + Math.random() * 0.1, dest: d, pan: Math.random() * 1.2 - 0.6 });
  }
}

function castShadow(e: Engine): void {
  const d = out(e, 0.5, LEVEL.cast_shadow);
  const ctx = e.ctx;
  const t = ctx.currentTime + 0.01;
  // dark detuned drone: low saws through a closing lowpass
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(900, t);
  lp.frequency.exponentialRampToValueAtTime(180, t + 1.0);
  lp.Q.value = 4;
  lp.connect(d);
  const root = 55; // A1
  for (const det of [-18, -7, 6, 17]) {
    tone(ctx, { freq: root, start: t, dur: 1.05, attack: 0.15, gain: 0.14, dest: lp, type: "sawtooth", detune: det });
  }
  tone(ctx, { freq: root * 1.4142, start: t + 0.05, dur: 0.95, attack: 0.2, gain: 0.08, dest: lp, type: "sawtooth", detune: 9 }); // tritone = eerie
  // reversed-feeling whisper swell
  noise(e, { start: t, dur: 0.9, attack: 0.5, gain: 0.18, color: "pink", filter: "bandpass", freq: 1200, freqEnd: 400, q: 2, dest: d });
}

function castLight(e: Engine): void {
  const d = out(e, 0.6, LEVEL.cast_light);
  const ctx = e.ctx;
  const t = ctx.currentTime + 0.01;
  // bright bell chord: D major add9 high
  [74, 78, 81, 86, 88].forEach((m, i) => bell(e, d, t + i * 0.025, midi(m), 1.3, 0.13, 1.2));
  // shimmer
  noise(e, { start: t, dur: 0.9, attack: 0.05, gain: 0.06, filter: "highpass", freq: 8000, dest: d });
  tone(ctx, { freq: midi(98), start: t, dur: 0.8, attack: 0.02, gain: 0.04, dest: d });
}

function castArcane(e: Engine): void {
  const d = out(e, 0.5, LEVEL.cast_arcane);
  const ctx = e.ctx;
  const t = ctx.currentTime + 0.01;
  // sparkly rising arpeggio (whole tone-ish, mysterious)
  const notes = [72, 76, 78, 82, 84, 88, 90, 94];
  notes.forEach((m, i) => {
    const at = t + i * 0.055;
    tone(ctx, { freq: midi(m), start: at, dur: 0.35, attack: 0.003, gain: 0.12, dest: d, type: "triangle", pan: (i % 2 ? 0.3 : -0.3) });
    tone(ctx, { freq: midi(m) * 3.01, start: at, dur: 0.12, attack: 0.002, gain: 0.03, dest: d });
  });
  // magic swirl underneath
  tone(ctx, { freq: midi(48), freqEnd: midi(60), start: t, dur: 0.6, attack: 0.05, gain: 0.1, dest: d, type: "sine" });
}

function castNature(e: Engine): void {
  const d = out(e, 0.3, LEVEL.cast_nature);
  const ctx = e.ctx;
  const t = ctx.currentTime + 0.01;
  // woody plucks: pentatonic harp-like run
  const notes = [62, 65, 67, 69, 72, 74];
  notes.forEach((m, i) => {
    const buf = pluckBuffer(ctx, midi(m), 0.6, 0.985, 0.35);
    playBuffer(ctx, buf, t + i * 0.07, 0.35, d);
  });
  // leaves rustle
  noise(e, { start: t, dur: 0.6, attack: 0.1, gain: 0.08, color: "pink", filter: "highpass", freq: 4000, dest: d });
}

const CASTS: Record<Element, (e: Engine) => void> = {
  fire: castFire, ice: castIce, lightning: castLightning, earth: castEarth, wind: castWind,
  water: castWater, shadow: castShadow, light: castLight, arcane: castArcane, nature: castNature,
};

// ---------------------------------------------------------------------------
// Tiers
// ---------------------------------------------------------------------------

const tierIndex = (tier: Tier): number => Math.max(0, TIERS.indexOf(tier));

function normTier(tier: string): Tier {
  const t = String(tier).toLowerCase().replace("mythical", "mythic") as Tier;
  return TIERS.includes(t) ? t : "common";
}

function normElement(el: string): Element {
  const k = String(el).toLowerCase() as Element;
  return ELEMENTS.includes(k) ? k : "arcane";
}

/** Impact: the hit landing. Escalates from dull thud (common) to huge boom + shimmer (mythic). */
function impact(e: Engine, tier: Tier): void {
  const i = tierIndex(tier);
  const ctx = e.ctx;
  const t = ctx.currentTime + 0.005;
  const reverb = 0.05 + i * 0.12;
  const d = out(e, reverb, LEVEL["impact_" + tier]);
  if (i === 0) {
    // common impact: deep body thud (distinct from the mid woodblock reveal)
    tone(ctx, { freq: 95, freqEnd: 32, start: t, dur: 0.28, attack: 0.002, gain: 0.62, dest: d, type: "sine" });
    tone(ctx, { freq: 180, freqEnd: 70, start: t, dur: 0.12, attack: 0.001, gain: 0.22, dest: d, type: "triangle" });
    burst(e, t, 0.055, 220, 0.9, 0.4, d, "lowpass");
    noise(e, { start: t, dur: 0.16, attack: 0.002, gain: 0.12, color: "brown", filter: "lowpass", freq: 400, dest: d });
    return;
  }
  // body thud: pitch-dropping sine, deeper and longer for higher tiers
  const startF = 150 - i * 12;
  const len = 0.18 + i * 0.07;
  tone(ctx, { freq: startF, freqEnd: 40 - i * 2, start: t, dur: len, attack: 0.002, gain: 0.55 + i * 0.05, dest: d });
  burst(e, t, 0.03 + i * 0.005, 800 + i * 500, 0.7, 0.25 + i * 0.05, d, "highpass");
  // debris noise
  noise(e, { start: t, dur: 0.2 + i * 0.08, attack: 0.003, gain: 0.15 + i * 0.03, color: "pink", filter: "lowpass", freq: 1200 + i * 600, freqEnd: 300, dest: d });
  // magical ring from rare up
  if (i >= 2) {
    const chordByTier: number[][] = [[], [], [67, 74], [64, 67, 71, 76], [62, 69, 74, 78, 81], [60, 67, 72, 76, 79, 84]];
    chordByTier[i].forEach((m, k) => bell(e, d, t + 0.02 + k * 0.015, midi(m + 12), 0.6 + i * 0.25, 0.06 + i * 0.01, 0.8 + i * 0.1));
  }
  // mythic: extra sub boom + shimmering noise tail
  if (i === 5) {
    tone(ctx, { freq: 60, freqEnd: 28, start: t, dur: 1.2, attack: 0.005, gain: 0.5, dest: d });
    noise(e, { start: t + 0.05, dur: 1.2, attack: 0.05, gain: 0.06, filter: "highpass", freq: 6000, dest: d });
  }
}

/** Tier reveal: stinger when the tier badge appears. */
function reveal(e: Engine, tier: Tier): void {
  const i = tierIndex(tier);
  const ctx = e.ctx;
  const t = ctx.currentTime + 0.01;
  if (i === 0) {
    // common reveal: mid woodblock clack (not the deep impact thud)
    const d = out(e, 0.04, LEVEL.reveal_common);
    tone(ctx, { freq: 620, freqEnd: 380, start: t, dur: 0.09, attack: 0.001, gain: 0.35, dest: d, type: "triangle" });
    tone(ctx, { freq: 980, freqEnd: 720, start: t + 0.01, dur: 0.06, attack: 0.001, gain: 0.18, dest: d, type: "sine" });
    burst(e, t, 0.018, 2200, 1.4, 0.22, d, "highpass");
    return;
  }
  const d = out(e, 0.15 + i * 0.13, LEVEL["reveal_" + tier]);
  // uncommon: bright high open fifth; rare: lower richer triad — clearly distinct registers
  const chords: number[][] = [
    [],
    [76, 83],                 // uncommon: high E5–B5 open fifth (sparkly)
    [55, 59, 62],             // rare: low G3–B3–D4 triad (darker, fuller)
    [60, 64, 67, 71],         // epic: major 7
    [60, 64, 67, 71, 74, 78], // legendary: stacked
    [60, 67, 72, 76, 79, 83, 86], // mythic: wide shimmering
  ];
  const chord = chords[i];
  const dur = 0.5 + i * 0.3;
  chord.forEach((m, k) => {
    const at = t + k * (i >= 4 ? 0.04 : 0.015);
    if (i >= 3) bell(e, d, at, midi(m), dur, 0.1, 1 + i * 0.08);
    else {
      const type = i === 1 ? "triangle" : "sine";
      const gain = i === 1 ? 0.16 : 0.18;
      tone(ctx, { freq: midi(m), start: at, dur, attack: 0.01, gain, dest: d, type });
      tone(ctx, { freq: midi(m) * 2, start: at, dur: dur * 0.5, attack: 0.01, gain: i === 1 ? 0.06 : 0.05, dest: d });
    }
  });
  if (i === 1) {
    // uncommon: short high sparkle so it reads brighter than rare
    tone(ctx, { freq: midi(88), start: t + 0.05, dur: 0.25, attack: 0.005, gain: 0.08, dest: d, type: "sine" });
  }
  if (i === 2) {
    // rare: soft low pad under the triad
    tone(ctx, { freq: midi(43), start: t, dur: dur * 0.9, attack: 0.04, gain: 0.12, dest: d, type: "triangle" });
  }
  // bass support from epic up
  if (i >= 3) tone(ctx, { freq: midi(36 + (i === 5 ? 0 : 2)), start: t, dur: dur * 0.8, attack: 0.01, gain: 0.22, dest: d });
  // legendary/mythic: rising shimmer sweep + sparkle
  if (i >= 4) {
    noise(e, { start: t, dur: dur, attack: 0.3, gain: 0.07, filter: "bandpass", freq: 2000, freqEnd: 9000, q: 2, dest: d });
    for (let k = 0; k < 6 + i * 2; k++) {
      const at = t + 0.2 + Math.random() * dur * 0.8;
      tone(ctx, { freq: 3000 + Math.random() * 5000, start: at, dur: 0.12, attack: 0.003, gain: 0.025, dest: d, pan: Math.random() * 1.6 - 0.8 });
    }
  }
  if (i === 5) {
    // mythic choir-ish detuned pad swell
    for (const det of [-12, 0, 12]) tone(ctx, { freq: midi(48), start: t, dur: 2.2, attack: 0.25, gain: 0.07, dest: d, type: "sawtooth", detune: det });
  }
}

// ---------------------------------------------------------------------------
// UI / flow sounds
// ---------------------------------------------------------------------------

function tick(e: Engine, final: boolean, secondsLeft?: number): void {
  const urgNow = final ? 1 : secondsLeft === undefined ? 0 : clamp((5 - secondsLeft) / 4, 0, 1);
  const d = out(e, final ? 0.15 : 0.03, final ? LEVEL.tick_final : urgNow > 0.5 ? LEVEL.tick_urgent : LEVEL.tick);
  const ctx = e.ctx;
  const t = ctx.currentTime + 0.002;
  // urgency 0..1 over the last 5 seconds
  const urg = final ? 1 : secondsLeft === undefined ? 0 : clamp((5 - secondsLeft) / 4, 0, 1);
  const f = 900 + urg * 700 + (final ? 200 : 0);
  // woodblock-ish: short sine blip + click
  tone(ctx, { freq: f, freqEnd: f * 0.8, start: t, dur: 0.06 + urg * 0.02, attack: 0.001, gain: 0.28 + urg * 0.15, dest: d, type: "sine" });
  burst(e, t, 0.012, 2500 + urg * 2000, 2, 0.18 + urg * 0.12, d);
  if (final) {
    // double knock + low warning tone
    tone(ctx, { freq: f * 1.5, start: t + 0.09, dur: 0.07, attack: 0.001, gain: 0.3, dest: d });
    tone(ctx, { freq: 160, freqEnd: 110, start: t, dur: 0.25, attack: 0.003, gain: 0.25, dest: d, type: "triangle" });
  } else if (urg > 0.5) {
    tone(ctx, { freq: f * 1.5, start: t + 0.07, dur: 0.05, attack: 0.001, gain: 0.15 * urg, dest: d });
  }
}

function fizzle(e: Engine): void {
  const d = out(e, 0.1, LEVEL.fizzle);
  const ctx = e.ctx;
  const t = ctx.currentTime + 0.005;
  // deflating "pfft": noise through a falling lowpass
  noise(e, { start: t, dur: 0.5, attack: 0.008, gain: 0.55, color: "pink", filter: "lowpass", freq: 5000, freqEnd: 250, dest: d });
  // sad downward slide
  tone(ctx, { freq: 420, freqEnd: 90, start: t + 0.03, dur: 0.45, attack: 0.01, gain: 0.16, dest: d, type: "triangle" });
  // little sputter at the end
  burst(e, t + 0.42, 0.03, 500, 1.5, 0.2, d);
}

function victory(e: Engine): void {
  const d = out(e, 0.45, LEVEL.victory);
  const ctx = e.ctx;
  const t = ctx.currentTime + 0.01;
  // brass-like fanfare: G4 C5 E5 G5, then held C major chord
  const seq: Array<[number, number, number]> = [[67, 0, 0.14], [72, 0.14, 0.14], [76, 0.28, 0.14], [79, 0.42, 0.3]];
  const brass = (m: number, at: number, len: number, g: number) => {
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(800, at);
    lp.frequency.exponentialRampToValueAtTime(3500, at + 0.06);
    lp.frequency.exponentialRampToValueAtTime(1200, at + len);
    lp.connect(d);
    tone(ctx, { freq: midi(m), start: at, dur: len, attack: 0.015, gain: g, dest: lp, type: "sawtooth", detune: -6 });
    tone(ctx, { freq: midi(m), start: at, dur: len, attack: 0.015, gain: g, dest: lp, type: "sawtooth", detune: 6 });
  };
  seq.forEach(([m, off, len]) => brass(m, t + off, len, 0.12));
  [60, 64, 67, 72, 76, 79].forEach((m) => brass(m, t + 0.74, 1.1, 0.07));
  // timpani-ish hit
  tone(ctx, { freq: 110, freqEnd: 50, start: t + 0.74, dur: 0.6, attack: 0.003, gain: 0.4, dest: d });
  // sparkle
  [84, 88, 91].forEach((m, k) => bell(e, d, t + 0.8 + k * 0.08, midi(m), 0.8, 0.05));
}

function defeat(e: Engine): void {
  const d = out(e, 0.5, LEVEL.defeat);
  const ctx = e.ctx;
  const t = ctx.currentTime + 0.01;
  // descending minor sting: A3, F3, D3, then low rumble
  const seq: Array<[number, number]> = [[57, 0], [53, 0.28], [50, 0.56]];
  seq.forEach(([m, off], k) => {
    const len = k === 2 ? 1.1 : 0.3;
    for (const det of [-8, 8]) {
      tone(ctx, { freq: midi(m), start: t + off, dur: len, attack: 0.02, gain: 0.12, dest: d, type: "sawtooth", detune: det });
    }
    tone(ctx, { freq: midi(m - 12), start: t + off, dur: len, attack: 0.02, gain: 0.12, dest: d, type: "triangle" });
  });
  noise(e, { start: t + 0.56, dur: 1.0, attack: 0.05, gain: 0.3, color: "brown", filter: "lowpass", freq: 300, dest: d });
}

function uiClick(e: Engine): void {
  const d = out(e, 0.05, LEVEL.ui_click);
  const ctx = e.ctx;
  const t = ctx.currentTime + 0.002;
  tone(ctx, { freq: 1400, freqEnd: 900, start: t, dur: 0.045, attack: 0.001, gain: 0.2, dest: d, type: "triangle" });
  burst(e, t, 0.01, 4000, 2, 0.12, d);
}

// ---------------------------------------------------------------------------
// Ambient
// ---------------------------------------------------------------------------

interface Ambient { stop: () => void; gain: GainNode }
let ambient: Ambient | null = null;

function startAmbientInternal(e: Engine): void {
  if (ambient) return;
  const ctx = e.ctx;
  const t = ctx.currentTime;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.14, t + 4); // slow fade-in
  g.connect(e.dry);
  send(e, g, 0.55);

  const nodes: Array<AudioScheduledSourceNode> = [];
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  // higher cutoff so laptop speakers hear mid/high content, not only sub mush
  lp.frequency.value = 900;
  lp.Q.value = 0.9;
  lp.connect(g);

  // D minor drone, detuned — quieter sub voices
  const drone: Array<[number, number, OscillatorType]> = [
    [midi(38), -7, "sawtooth"], [midi(38), 6, "sawtooth"],
    [midi(45), 0, "triangle"], [midi(50), -4, "sine"], [midi(53), 5, "sine"],
  ];
  drone.forEach(([f, det, type], i) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.detune.value = det;
    const og = ctx.createGain();
    // sub saws quieter; mid voices carry more of the bed
    og.gain.value = i < 2 ? 0.08 : 0.2;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.031 + i * 0.017;
    const lg = ctx.createGain();
    lg.gain.value = og.gain.value * 0.4;
    lfo.connect(lg);
    lg.connect(og.gain);
    o.connect(og);
    og.connect(lp);
    o.start(t); lfo.start(t);
    nodes.push(o, lfo);
  });

  // mid/high shimmer pad (500–4000 Hz) — airy harmonics for small speakers
  const shimmerBus = ctx.createGain();
  shimmerBus.gain.value = 0.11;
  const shHp = ctx.createBiquadFilter();
  shHp.type = "bandpass";
  shHp.frequency.value = 1400;
  shHp.Q.value = 0.55;
  shimmerBus.connect(shHp);
  shHp.connect(g);
  const shimmerNotes: Array<[number, number, OscillatorType]> = [
    [midi(69), -4, "sine"],
    [midi(72), 5, "triangle"],
    [midi(76), -3, "sine"],
    [midi(81), 4, "sine"],
  ];
  shimmerNotes.forEach(([f, det, type], i) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.detune.value = det;
    const og = ctx.createGain();
    og.gain.value = 0.07;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.047 + i * 0.021;
    const lg = ctx.createGain();
    lg.gain.value = 0.035;
    lfo.connect(lg);
    lg.connect(og.gain);
    o.connect(og);
    og.connect(shimmerBus);
    o.start(t); lfo.start(t);
    nodes.push(o, lfo);
  });
  // soft high harmonic dust
  const dust = ctx.createBufferSource();
  dust.buffer = e.noisePink;
  dust.loop = true;
  const df = ctx.createBiquadFilter();
  df.type = "bandpass";
  df.frequency.value = 2800;
  df.Q.value = 1.2;
  const dg = ctx.createGain();
  dg.gain.value = 0.035;
  dust.connect(df); df.connect(dg); dg.connect(g);
  dust.start(t);
  nodes.push(dust);

  // slow filter movement
  const flfo = ctx.createOscillator();
  flfo.frequency.value = 0.023;
  const flg = ctx.createGain();
  flg.gain.value = 220;
  flfo.connect(flg);
  flg.connect(lp.frequency);
  flfo.start(t);
  nodes.push(flfo);

  // airy wind bed (higher band for laptop clarity)
  const wind = ctx.createBufferSource();
  wind.buffer = e.noisePink;
  wind.loop = true;
  const wf = ctx.createBiquadFilter();
  wf.type = "bandpass";
  wf.frequency.value = 1100;
  wf.Q.value = 0.7;
  const wg = ctx.createGain();
  wg.gain.value = 0.1;
  const wlfo = ctx.createOscillator();
  wlfo.frequency.value = 0.041;
  const wlg = ctx.createGain();
  wlg.gain.value = 0.055;
  wlfo.connect(wlg);
  wlg.connect(wg.gain);
  wind.connect(wf); wf.connect(wg); wg.connect(g);
  wind.start(t); wlfo.start(t);
  nodes.push(wind, wlfo);

  // occasional distant bells — higher / more frequent so ambient isn't only bass
  let timer: ReturnType<typeof setTimeout> | null = null;
  const bells = [81, 84, 86, 88, 91, 93];
  const scheduleBell = () => {
    const wait = 4500 + Math.random() * 8000;
    timer = setTimeout(() => {
      if (!ambient) return;
      const m = bells[Math.floor(Math.random() * bells.length)];
      const bg = ctx.createGain();
      bg.gain.value = 0.28;
      bg.connect(g);
      bell(e, bg, ctx.currentTime + 0.05, midi(m), 3.2, 0.2, 0.55);
      scheduleBell();
    }, wait);
  };
  scheduleBell();

  ambient = {
    gain: g,
    stop: () => {
      if (timer) clearTimeout(timer);
      const now = ctx.currentTime;
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 1.5);
      for (const n of nodes) { try { n.stop(now + 1.6); } catch { /* already stopped */ } }
    },
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function run(fn: (e: Engine) => void): void {
  const e = getEngine();
  if (!e) return;
  try { fn(e); } catch { /* never let audio break the game */ }
}

/** Create/resume the audio context. Call from a click handler if you want audio ready early. */
export function unlockAudio(): void {
  getEngine();
}

export function playCast(element: Element | string): void {
  run((e) => CASTS[normElement(element)](e));
}

export function playImpact(tier: Tier | string): void {
  run((e) => impact(e, normTier(tier)));
}

export function playTierReveal(tier: Tier | string): void {
  run((e) => reveal(e, normTier(tier)));
}

/**
 * Countdown tick. Pass the whole seconds left (e.g. 5, 4, ... 1) to get the
 * more urgent tick automatically in the last 5 seconds. Without an argument it
 * plays the normal tick.
 */
export function playTick(secondsLeft?: number): void {
  run((e) => tick(e, false, secondsLeft));
}

/** Last-second / time's-up tick: higher, louder, double knock. */
export function playFinalTick(): void {
  run((e) => tick(e, true));
}

export function playFizzle(): void {
  run((e) => fizzle(e));
}

export function playVictory(): void {
  run((e) => victory(e));
}

export function playDefeat(): void {
  run((e) => defeat(e));
}

export function playUiClick(): void {
  run((e) => uiClick(e));
}

/** Start the subtle ambient loop (fades in over ~4 s). Safe to call twice. */
export function startAmbient(): void {
  run((e) => startAmbientInternal(e));
}

export function stopAmbient(): void {
  if (ambient) {
    ambient.stop();
    ambient = null;
  }
}

export function isAmbientPlaying(): boolean {
  return ambient !== null;
}

function applyMaster(): void {
  if (!engine) return;
  const target = settings.muted ? 0 : settings.volume;
  const now = engine.ctx.currentTime;
  engine.master.gain.cancelScheduledValues(now);
  engine.master.gain.setTargetAtTime(target, now, 0.02);
}

export function setMuted(muted: boolean): void {
  settings = { ...settings, muted: !!muted };
  saveSettings();
  applyMaster();
}

export function isMuted(): boolean {
  return settings.muted;
}

export function toggleMuted(): boolean {
  setMuted(!settings.muted);
  return settings.muted;
}

/** Volume 0..1 (linear). Saved to localStorage. */
export function setVolume(volume: number): void {
  const v = isFinite(volume) ? clamp(volume, 0, 1) : settings.volume;
  settings = { ...settings, volume: v };
  saveSettings();
  applyMaster();
}

export function getVolume(): number {
  return settings.volume;
}

/** Current AudioContext state, or "unavailable". Handy for debugging. */
export function audioState(): string {
  if (!hasWindow() || !getAC()) return "unavailable";
  return engine ? engine.ctx.state : "not-created";
}

