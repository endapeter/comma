import test from 'node:test';
import assert from 'node:assert/strict';
import { PitchDetector, vibrato } from '../public/js/pitch.js';

const N = 16384;
let seed = 1;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const VOICES = {
  sine: [1],
  bright: [1, .8, .7, .6, .5, .4, .35, .3, .25, .2],
  'weak fundamental': [.06, 1, .7, .6, .4, .3, .2],
  hollow: [1, .02, .5, .02, .3, .01, .2],
};
export function tone(f, amps, { rate = 48000, noise = 0, start = 0, B = 0, n = N } = {}) {
  const x = new Float32Array(n);
  const g = 0.3 / amps.reduce((a, b) => a + b);
  amps.forEach((a, j) => {
    const k = j + 1, h = k * f * Math.sqrt(1 + B * k * k);
    if (h > rate / 2) return;
    for (let i = 0; i < n; i++) x[i] += g * a * Math.sin((2 * Math.PI * h * (i + start)) / rate + k * k);
  });
  if (noise) for (let i = 0; i < n; i++) x[i] += noise * rand();
  return x;
}
const err = (hz, f) => 1200 * Math.log2(hz / f);

for (const rate of [44100, 48000]) for (const [name, amps] of Object.entries(VOICES)) {
  test(`steady tones within 0.5 cents: ${name} at ${rate}`, (t) => {
    const d = new PitchDetector(rate);
    let worst = 0, at = 0;
    for (let m = 28; m <= 108; m += 0.37) {
      const f = 440 * 2 ** ((m - 69) / 12);
      const r = d.detect(tone(f, amps, { rate }));
      assert.ok(r, `nothing found at ${f}`);
      const e = Math.abs(err(r.hz, f));
      if (e > worst) { worst = e; at = f; }
    }
    t.diagnostic(`worst ${worst.toFixed(3)} cents at ${at.toFixed(1)} Hz`);
    assert.ok(worst < 0.5, `${worst} at ${at}`);
  });
}

test('noisy tones: averaged reading within 0.5 cents', (t) => {
  const d = new PitchDetector(48000);
  let worst = 0;
  for (const f of [41.2, 82.41, 196, 440, 1318.5, 3520]) {
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += err(d.detect(tone(f, VOICES.bright, { noise: 0.02, start: i * 800 })).hz, f) / 12;
    worst = Math.max(worst, Math.abs(sum));
  }
  t.diagnostic(`worst ${worst.toFixed(3)} cents`);
  assert.ok(worst < 0.5);
});

test('noise and silence are not pitches', () => {
  const d = new PitchDetector(48000);
  assert.equal(d.detect(new Float32Array(N)), null);
  const x = new Float32Array(N).map(() => rand() * 0.1);
  const r = d.detect(x);
  assert.ok(!r || r.clarity < 0.6);
});

test('partials of a stiff string are measured, not assumed', (t) => {
  const d = new PitchDetector(48000), B = 0.0004, f = 110;
  const list = d.partials(tone(f, VOICES.bright, { B }), f * Math.sqrt(1 + B));
  for (const p of list.slice(0, 10)) {
    const want = 600 * Math.log2((1 + B * p.k * p.k) / (1 + B));
    assert.ok(p.heard && Math.abs(p.cents - want) < 0.3, `partial ${p.k}: ${p.cents} vs ${want}`);
  }
  const sine = d.partials(tone(440, [1]), 440);
  assert.deepEqual(sine.filter((p) => p.heard).map((p) => p.k), [1]);
});

test('vibrato rate and width survive the whole chain', (t) => {
  const rate = 48000, d = new PitchDetector(rate), f = 440, depth = 30, vr = 5.8;
  const n = rate * 2, x = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) { ph += (2 * Math.PI * f * 2 ** ((depth * Math.sin((2 * Math.PI * vr * i) / rate)) / 1200)) / rate; x[i] = 0.2 * Math.sin(ph) + 0.1 * Math.sin(2 * ph); }
  const pts = [];
  for (let end = N; end <= n; end += 800) pts.push({ t: end / rate, c: err(d.detect(x.subarray(end - N, end)).hz, f) });
  const v = vibrato(pts.slice(-80));
  t.diagnostic(`rate ${v.rate.toFixed(2)} Hz (true 5.8), width ${v.width.toFixed(1)} cents (true 60)`);
  assert.ok(Math.abs(v.rate - vr) < 0.15 && Math.abs(v.width - 60) < 5);
  assert.equal(vibrato(pts.map((p) => ({ t: p.t, c: rand() }))), null);
});
