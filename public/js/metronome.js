// A metronome that schedules clicks on the audio clock, a little ahead of time.
import { routeOutput } from './drone.js';

export const MIN_BPM = 20;
export const MAX_BPM = 300;

// Where the clicks fall inside one beat.
export const SUBDIVISIONS = {
  1: [0], 2: [0, 1 / 2], swing: [0, 2 / 3], 3: [0, 1 / 3, 2 / 3], 4: [0, 1 / 4, 2 / 4, 3 / 4], 5: [0, 1 / 5, 2 / 5, 3 / 5, 4 / 5],
};
// add: beats per minute gained every `bars` bars
export const RAMPS = [{ add: 0, bars: 0 }, { add: 1, bars: 2 }, { add: 1, bars: 4 }, { add: 2, bars: 4 }, { add: 5, bars: 4 }, { add: 5, bars: 8 }, { add: 10, bars: 8 }];
// The last `quiet` bars of every `of` are silent
export const QUIETS = [{ quiet: 0, of: 1 }, { quiet: 1, of: 2 }, { quiet: 1, of: 4 }, { quiet: 2, of: 4 }, { quiet: 4, of: 8 }];

const MARKS = [[40, 'Grave'], [60, 'Largo'], [66, 'Larghetto'], [76, 'Adagio'], [108, 'Andante'], [120, 'Moderato'], [156, 'Allegro'], [176, 'Vivace'], [200, 'Presto'], [Infinity, 'Prestissimo']];
export const tempoMark = (bpm) => MARKS.find(([below]) => bpm < below)[1];

/** Every way to write n as an ordered sum of 2s and 3s. */
export function groupings(n) {
  if (n === 0) return [[]];
  if (n < 2) return [];
  return [2, 3].flatMap((g) => groupings(n - g).map((rest) => [g, ...rest]));
}

// Accents: 3 strong, 2 normal, 1 soft, 0 silent
export function plainAccents(beats) { return Array.from({ length: beats }, (_, i) => (i ? 2 : 3)); }
export function groupAccents(groups) {
  return groups.flatMap((g, k) => Array.from({ length: g }, (_, i) => (i ? 1 : k ? 2 : 3)));
}

/** The clicks inside one beat: [{ at: fraction of the beat, kind, level }]. */
export function beatEvents(beat, { beats, accents, sub, against }) {
  const out = [];
  const level = accents[beat];
  for (const at of SUBDIVISIONS[sub] || SUBDIVISIONS[1]) {
    if (at === 0) { if (level) out.push({ at, kind: 'beat', level }); } else out.push({ at, kind: 'sub', level: 1 });
  }
  for (let k = 0; k < against; k++) {
    // Whole-number arithmetic keeps shared beats exactly together.
    if (Math.floor((k * beats) / against) === beat) out.push({ at: ((k * beats) % against) / against, kind: 'cross', level: 2, index: k });
  }
  return out;
}

/** Average tempo from tap times in seconds, or null until there are two. */
export function tapTempo(times) {
  let from = times.length - 1;
  while (from > 0 && times[from] - times[from - 1] < 2.5 && times.length - from < 8) from--;
  const run = times.slice(from > 0 && times[from + 1] - times[from] >= 2.5 ? from + 1 : from);
  if (run.length < 2) return null;
  const bpm = (60 * (run.length - 1)) / (run[run.length - 1] - run[0]);
  return Math.round(Math.min(MAX_BPM, Math.max(MIN_BPM, bpm)));
}

export const CLICKS = [{ id: 'click', name: 'Click' }, { id: 'wood', name: 'Wood' }, { id: 'beep', name: 'Beep' }];
const VOICES = {
  click: { hz: { beat3: 2600, beat2: 1900, beat1: 1900, sub: 1500, cross: 3500 }, decay: 0.006, noise: 0.5, over: 1.7 },
  wood: { hz: { beat3: 1250, beat2: 940, beat1: 940, sub: 760, cross: 1680 }, decay: 0.022, noise: 0.12, over: 2.57 },
  beep: { hz: { beat3: 1760, beat2: 1320, beat1: 1320, sub: 1100, cross: 2200 }, decay: 0.035, noise: 0, over: 0 },
};
const LEVEL = { beat3: 0.95, beat2: 0.6, beat1: 0.3, sub: 0.2, cross: 0.55 };

function render(ctx, voice, key) {
  const rate = ctx.sampleRate, n = Math.ceil(rate * 0.16);
  const buf = ctx.createBuffer(1, n, rate), x = buf.getChannelData(0);
  const w = (2 * Math.PI * voice.hz[key]) / rate;
  let seed = 7;
  for (let i = 0; i < n; i++) {
    seed = (seed * 16807) % 2147483647;
    const t = i / rate, env = Math.exp(-t / voice.decay) * Math.min(1, i / 12);
    let v = Math.sin(w * i);
    if (voice.over) v = 0.7 * v + 0.3 * Math.sin(w * voice.over * i) * Math.exp(-t / (voice.decay * 0.6));
    x[i] = LEVEL[key] * env * (v + voice.noise * (seed / 1073741824 - 1) * Math.exp(-t / 0.002)) / (1 + voice.noise);
  }
  return buf;
}

export class Metronome {
  /** settings() returns the live { bpm, beats, accents, sub, against, ramp, quiet, click };
   *  onTempo(bpm) hears about tempo gained by speeding up. */
  constructor(settings, onTempo) { this.settings = settings; this.onTempo = onTempo; this.playing = false; this.shown = []; }

  start(ctx, viaElement = false) {
    this.attach(ctx, viaElement);
    this.beat = 0; this.bar = 0;
    this.playing = true;
    this.tick();
    this.timer = setInterval(() => this.tick(), 25);
  }

  /** Use (or move to) an audio context, carrying on from the next beat. */
  attach(ctx, viaElement) {
    this.ctx = ctx;
    this.buffers = {};
    this.shown = [];
    this.live = new Set();
    this.out = ctx.createGain();
    routeOutput(this, this.out, viaElement);
    this.next = ctx.currentTime + 0.08;
  }

  buffer(key, id) {
    const name = id + key;
    return (this.buffers[name] ||= render(this.ctx, VOICES[id] || VOICES.click, key));
  }

  tick() {
    if (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') return;
    const now = this.ctx.currentTime;
    if (this.next < now - 0.05) this.next = now + 0.05; // woke up late: carry on rather than rush to catch up
    const hidden = typeof document !== 'undefined' && document.hidden;
    this.advance(now + (hidden ? 1.6 : 0.12)); // timers slow down in the background
  }

  /** Schedule every beat that starts before `until`. */
  advance(until) {
    while (this.next < until) {
      let s = this.settings();
      if (this.beat >= s.beats) this.beat = 0;
      if (this.beat === 0 && this.bar > 0) {
        const ramp = RAMPS[s.ramp] || RAMPS[0];
        if (ramp.add && this.bar % ramp.bars === 0 && s.bpm < MAX_BPM) { this.onTempo?.(Math.min(MAX_BPM, s.bpm + ramp.add)); s = this.settings(); }
      }
      const length = 60 / s.bpm;
      const q = QUIETS[s.quiet] || QUIETS[0];
      const silent = this.bar % q.of >= q.of - q.quiet && q.quiet > 0;
      this.shown.push({ time: this.next, beat: this.beat, silent });
      if (!silent) {
        for (const e of beatEvents(this.beat, s)) {
          const key = e.kind === 'beat' ? `beat${e.level}` : e.kind;
          const when = this.next + e.at * length;
          const src = this.ctx.createBufferSource();
          src.buffer = this.buffer(key, s.click);
          src.connect(this.out);
          src.start(when);
          this.live.add(src);
          src.onended = () => this.live.delete(src);
          if (e.kind === 'cross') this.shown.push({ time: when, cross: e.index });
        }
      }
      this.next += length;
      this.beat++;
      if (this.beat >= s.beats) { this.beat = 0; this.bar++; }
    }
  }

  /** Beats that have become audible since the last call. */
  heard() {
    const now = this.ctx.currentTime - (this.ctx.outputLatency || this.ctx.baseLatency || 0);
    this.shown.sort((a, b) => a.time - b.time);
    let n = 0;
    while (n < this.shown.length && this.shown[n].time <= now) n++;
    return this.shown.splice(0, n);
  }

  stop() {
    if (!this.playing) return;
    clearInterval(this.timer);
    for (const s of this.live) { try { s.stop(); } catch { /* already over */ } }
    this.live.clear();
    this.shown = [];
    this.playing = false;
  }
}
