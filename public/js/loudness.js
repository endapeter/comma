// Sound level, safe listening time and everyday comparisons.
//
// Limits: NIOSH 98-126. 85 dB(A) for 8 hours a day, half the time for every 3 dB more, never above 140.
// Under 70 dB(A) is safe around the clock (EPA 1974).
// Everyday levels: CDC and NIDCD. Band rehearsal: average measured in a NIOSH study of music teachers and students.

export const LIMIT = 85, SAFE = 70, CEILING = 140;
const DAY = 86400, WORKDAY = 28800;
const THRESHOLD = 80; // quieter sound doesn't count towards the day's dose

/* Added to a level in dB below full scale to get dB SPL.
   Browsers don't report how sensitive a microphone is, but iPhones vary little from one to the next:
   120 matches an iPhone 17 compared with the NIOSH meter app. Android asks phone makers for an
   RMS of 2500 out of 32768 at 90 dB, which is 112. */
export const OFFSET = { iphone: 120, other: 112 };

export const SOUNDS = [
  [140, 'Airplane engine at takeoff'], [120, 'Siren right beside you'], [110, 'Rock concert'], [100, 'Subway train arriving'],
  [95, 'Motorcycle'], [88, 'Band rehearsal'], [85, 'Lawn mower'], [70, 'Washing machine'],
  [60, 'Normal conversation'], [40, 'Refrigerator hum'], [30, 'Whisper'],
].map(([db, name]) => ({ db, name }));
export const nearestSound = (db) => SOUNDS.reduce((a, b) => (Math.abs(b.db - db) < Math.abs(a.db - db) ? b : a));

/** Seconds a day you can spend at a level. */
export const safeSeconds = (db) => (db >= CEILING ? 0 : WORKDAY / 2 ** ((db - LIMIT) / 3));
/** Share of the day's limit used by some seconds at a level. */
export const doseOf = (db, seconds) => (db < THRESHOLD ? 0 : db >= CEILING ? 1 : seconds / safeSeconds(db));

/** A length of time in words, always rounded down. */
export function timeText(seconds) {
  const s = Math.floor(seconds + 1e-6);
  if (s >= DAY) return 'All day';
  if (s < 1) return seconds > 0 ? 'Under 1 s' : 'None';
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, r = s % 60;
  if (h) return m ? `${h} h ${m} min` : `${h} h`;
  if (m) return m < 10 && r ? `${m} min ${r} s` : `${m} min`;
  return `${r} s`;
}

/** safe, fine, high or danger */
export const zone = (db) => (db >= 100 ? 'danger' : db >= LIMIT ? 'high' : db > SAFE ? 'fine' : 'safe');

export const pascals = (db) => 20e-6 * 10 ** (db / 20);
export const intensity = (db) => 1e-12 * 10 ** (db / 10);

/** The A-weighting curve, which hears as the ear does, as three filters in a row: [feedforward, feedback]. */
export function aWeighting(rate) {
  const k = 2 * rate, w = [20.598997, 107.65265, 737.86223, 12194.217].map((f) => 2 * Math.PI * f);
  const section = (p, q, high) => {
    const a0 = (k + p) * (k + q);
    return [high ? [k * k / a0, -2 * k * k / a0, k * k / a0] : [p * q / a0, 2 * p * q / a0, p * q / a0],
      [1, ((p - k) * (k + q) + (k + p) * (q - k)) / a0, ((p - k) * (q - k)) / a0]];
  };
  const all = [section(w[0], w[0], true), section(w[1], w[2], true), section(w[3], w[3], false)];
  const g = 1 / gainAt(all, 1000, rate); // 0 dB at 1 kHz
  all[0][0] = all[0][0].map((v) => v * g);
  return all;
}
export function gainAt(sections, hz, rate) {
  const at = (c) => { const t = (2 * Math.PI * hz) / rate; return Math.hypot(c[0] + c[1] * Math.cos(t) + c[2] * Math.cos(2 * t), c[1] * Math.sin(t) + c[2] * Math.sin(2 * t)); };
  return sections.reduce((g, [b, a]) => g * at(b) / at(a), 1);
}

/** Turns chunks of A-weighted samples into steady readings. */
export class LevelMeter {
  constructor(offset) { this.offset = offset; this.energy = 0; this.seconds = 0; this.slow = this.fast = null; this.max = -Infinity; this.clippedFor = Infinity; }
  toDb(power) { return 10 * Math.log10(power + 1e-14) + this.offset; }
  /** samples: the newest ones, covering dt seconds. peak: loudest raw sample, to catch an overloaded microphone. */
  add(samples, dt, peak = 0) {
    let sum = 0;
    for (const v of samples) sum += v * v;
    const p = sum / samples.length;
    this.slow = this.slow === null ? p : this.slow + (p - this.slow) * (1 - Math.exp(-dt));
    this.fast = this.fast === null ? p : this.fast + (p - this.fast) * (1 - Math.exp(-dt / 0.125));
    this.energy += p * dt; this.seconds += dt;
    this.clippedFor = peak >= 0.98 ? 0 : this.clippedFor + dt;
    this.max = Math.max(this.max, this.level);
  }
  get level() { return this.toDb(this.slow ?? 0); }
  get quick() { return this.toDb(this.fast ?? 0); }
  get average() { return this.toDb(this.energy / (this.seconds || 1)); }
  get clipped() { return this.clippedFor < 1.5; }
}
