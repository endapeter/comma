// Pitch detection. Pure functions on sample buffers: no DOM, no Web Audio.
//
// 1. A normalised autocorrelation (McLeod's NSDF) finds the period robustly.
// 2. The phase advance of the first few harmonics between two overlapping
//    windows then pins the frequency far more finely than the lag grid can.

const MIN_HZ = 25;
const MAX_HZ = 5000;

class FFT {
  constructor(n) {
    this.n = n;
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.rev[i] = r;
    }
  }

  run(re, im) {
    const { n, cos, sin, rev } = this;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let size = 2; size <= n; size *= 2) {
      const half = size / 2;
      const step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = cos[k * step];
          const wi = -sin[k * step];
          const a = start + k;
          const b = a + half;
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
  }
}

const hannCache = new Map();
function hann(n) {
  if (!hannCache.has(n)) {
    const w = new Float64Array(n);
    let sum = 0;
    for (let i = 0; i < n; i++) { w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / n); sum += w[i]; }
    for (let i = 0; i < n; i++) w[i] /= sum;
    hannCache.set(n, w);
  }
  return hannCache.get(n);
}

/** Windowed Fourier component of x at one arbitrary frequency. */
function component(x, start, len, hz, rate) {
  const w = hann(len);
  const step = (2 * Math.PI * hz) / rate;
  const cs = Math.cos(step), sn = Math.sin(step);
  let c = 1, s = 0, re = 0, im = 0;
  for (let i = 0; i < len; i++) {
    const v = x[start + i] * w[i];
    re += v * c; im -= v * s;
    const nc = c * cs - s * sn;
    s = s * cs + c * sn;
    c = nc;
  }
  return { re, im, amp: 2 * Math.hypot(re, im) };
}

/** Measure the partial nearest `guess` using phase advance across a hop. */
function measurePartial(x, from, n, guess, rate, rounds = 2) {
  const len = (n * 3) >> 2;
  const hop = n - len;
  let hz = guess, amp = 0;
  for (let r = 0; r < rounds; r++) {
    const a = component(x, from, len, hz, rate);
    const b = component(x, from + hop, len, hz, rate);
    const expected = (2 * Math.PI * hz * hop) / rate;
    let d = Math.atan2(b.im, b.re) - Math.atan2(a.im, a.re) - expected;
    d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
    hz += (d * rate) / (2 * Math.PI * hop);
    amp = b.amp;
  }
  return { hz, amp };
}

function parabola(l, c, r) {
  const shift = (l - r) / (2 * (l - 2 * c + r) || 1);
  return { shift, value: c - 0.25 * (l - r) * shift };
}

/** Peak height between samples by windowed-sinc interpolation. Bright high
 *  notes have peaks only a sample or two wide, and a parabola underrates them
 *  enough to pick the octave below. */
function sharpen(out, top) {
  const at = (pos) => {
    let sum = 0;
    const mid = Math.floor(pos);
    for (let i = mid - 15; i <= mid + 16; i++) {
      const d = pos - i;
      if (d === 0) return out[Math.abs(i)];
      const a = Math.PI * d;
      sum += out[Math.abs(i)] * (Math.sin(a) / a) * (0.5 + 0.5 * Math.cos(a / 17));
    }
    return sum;
  };
  let best = 0, value = out[top];
  for (let s = -0.75; s <= 0.75; s += 0.125) {
    const v = at(top + s);
    if (v > value) { value = v; best = s; }
  }
  const fine = parabola(at(top + best - 0.125), at(top + best), at(top + best + 0.125));
  return { shift: best + fine.shift * 0.125, value: fine.value };
}

export class PitchDetector {
  constructor(rate, size = 16384) {
    this.rate = rate;
    this.size = size;
    this.ffts = new Map();
  }

  nsdf(x, from, n) {
    const size = n * 2;
    if (!this.ffts.has(size)) {
      this.ffts.set(size, { fft: new FFT(size), re: new Float64Array(size), im: new Float64Array(size), out: new Float64Array(n) });
    }
    const { fft, re, im, out } = this.ffts.get(size);
    re.fill(0); im.fill(0);
    let mean = 0;
    for (let i = 0; i < n; i++) mean += x[from + i];
    mean /= n;
    let energy = 0;
    for (let i = 0; i < n; i++) { re[i] = x[from + i] - mean; energy += re[i] * re[i]; }
    fft.run(re, im);
    for (let i = 0; i < size; i++) { re[i] = re[i] * re[i] + im[i] * im[i]; im[i] = 0; }
    fft.run(re, im);
    const maxLag = Math.min(n >> 1, Math.ceil(this.rate / MIN_HZ));
    let m = 2 * energy;
    for (let lag = 0; lag < maxLag; lag++) {
      if (lag > 0) {
        const a = x[from + lag - 1] - mean, b = x[from + n - lag] - mean;
        m -= a * a + b * b;
      }
      out[lag] = m > 1e-12 ? (2 * re[lag]) / size / m : 0;
    }
    return { out, maxLag };
  }

  coarse(x, from, n) {
    const { out, maxLag } = this.nsdf(x, from, n);
    const peaks = [];
    let lag = 1;
    while (lag < maxLag && out[lag] > 0) lag++;
    let best = 0;
    while (lag < maxLag - 1) {
      while (lag < maxLag - 1 && out[lag] <= 0) lag++;
      let top = -1;
      while (lag < maxLag - 1 && out[lag] > 0) {
        if (out[lag] > out[lag - 1] && out[lag] >= out[lag + 1] && (top < 0 || out[lag] > out[top])) top = lag;
        lag++;
      }
      if (top > 0) {
        const { shift, value } = top < 160 ? sharpen(out, top) : parabola(out[top - 1], out[top], out[top + 1]);
        peaks.push({ lag: top + shift, value });
        best = Math.max(best, value);
      }
    }
    const pick = peaks.find((p) => p.value >= best * 0.93);
    if (!pick) return null;
    return { hz: this.rate / pick.lag, clarity: Math.min(1, pick.value) };
  }

  /** x holds the newest `size` samples. Returns { hz, clarity, level } or null. */
  detect(x) {
    const { rate, size } = this;
    let sum = 0;
    for (let i = size - 2048; i < size; i++) sum += x[i] * x[i];
    const level = 10 * Math.log10(sum / 2048 + 1e-12);
    if (level < -62) return null;

    let found = this.coarse(x, size - 4096, 4096);
    if (!found || found.hz < 110 || found.clarity < 0.8) found = this.coarse(x, size - 8192, 8192) || found;
    if (!found || found.hz < MIN_HZ || found.hz > MAX_HZ) return null;

    // Short windows follow vibrato, long ones separate the harmonics of low notes.
    const n = found.hz < 50 ? 16384 : found.hz < 100 ? 8192 : found.hz < 200 ? 4096 : 2048;
    let weight = 0, total = 0;
    for (let k = 1; k <= 4 && k * found.hz < rate * 0.45; k++) {
      const p = measurePartial(x, size - n, n, k * found.hz, rate);
      const hz = p.hz / k;
      if (Math.abs(1200 * Math.log2(hz / found.hz)) > 60) continue;
      total += hz * p.amp; weight += p.amp;
    }
    const hz = weight > 1e-6 ? total / weight : found.hz;
    return { hz, clarity: found.clarity, level };
  }

  /** Strength and exact frequency of each overtone of a known fundamental. */
  partials(x, f0, count = 12) {
    const { rate, size } = this;
    const n = f0 < 60 ? 16384 : 8192;
    const from = size - n;
    const list = [];
    let stretch = 1;
    for (let k = 1; k <= count && k * f0 < rate * 0.45; k++) {
      const p = measurePartial(x, from, n, k * f0 * stretch, rate);
      const floor = Math.max(
        component(x, from, n, (k - 0.5) * f0 * stretch, rate).amp,
        component(x, from, n, (k + 0.5) * f0 * stretch, rate).amp
      );
      const drift = 1200 * Math.log2(p.hz / (k * f0));
      const heard = p.amp > 4 * floor && p.amp > 3e-5 && Math.abs(drift) < 80;
      if (heard) stretch = p.hz / (k * f0);
      list.push({ k, hz: p.hz, amp: p.amp, heard });
    }
    const base = list[0]?.heard ? list[0].hz : f0;
    for (const p of list) p.cents = 1200 * Math.log2(p.hz / (p.k * base));
    return list;
  }
}

/** Rate (Hz) and peak-to-peak width (cents) of a regular wobble, or null.
 *  points: [{ t: seconds, c: cents }], oldest first. */
export function vibrato(points) {
  if (points.length < 20) return null;
  const span = points[points.length - 1].t - points[0].t;
  if (span < 0.6) return null;
  // Remove the slow drift with a straight-line fit.
  let st = 0, sc = 0, stt = 0, stc = 0;
  const n = points.length, t0 = points[0].t;
  for (const p of points) { const t = p.t - t0; st += t; sc += p.c; stt += t * t; stc += t * p.c; }
  const slope = (n * stc - st * sc) / (n * stt - st * st || 1);
  const icpt = (sc - slope * st) / n;
  const y = points.map((p) => p.c - icpt - slope * (p.t - t0));
  const total = y.reduce((a, v) => a + v * v, 0);
  if (total / n < 4) return null;
  // Least-squares power of a sinusoid at each candidate rate.
  let best = { power: 0, rate: 0, amp: 0 };
  for (let rate = 3; rate <= 10; rate += 0.05) {
    let c = 0, s = 0;
    for (let i = 0; i < n; i++) {
      const a = 2 * Math.PI * rate * (points[i].t - t0);
      c += y[i] * Math.cos(a); s += y[i] * Math.sin(a);
    }
    const power = (2 * (c * c + s * s)) / n;
    if (power > best.power) best = { power, rate, amp: (2 * Math.hypot(c, s)) / n };
  }
  if (best.power / total < 0.6 || best.rate <= 3.05 || best.rate >= 9.9) return null;
  return { rate: best.rate, width: 2 * best.amp };
}
