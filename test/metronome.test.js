import test from 'node:test';
import assert from 'node:assert/strict';
import { Metronome, beatEvents, groupings, groupAccents, plainAccents, tapTempo, tempoMark, RAMPS, QUIETS } from '../public/js/metronome.js';

const base = { bpm: 120, beats: 4, accents: [3, 2, 2, 2], sub: 1, against: 0, ramp: 0, quiet: 0, click: 'wood' };
function run(settings, seconds, change) {
  const s = { ...base, ...settings }, starts = [];
  const node = () => ({ connect: () => node() });
  const ctx = { sampleRate: 8000, currentTime: 0, state: 'running', destination: {}, createGain: node,
    createBuffer: (c, n) => ({ getChannelData: () => new Float32Array(n) }),
    createBufferSource: () => ({ connect() {}, start(t) { starts.push(t); }, stop() {} }) };
  const m = new Metronome(() => s, (bpm) => { s.bpm = bpm; });
  m.attach(ctx, false); m.beat = 0; m.bar = 0; m.next = 0;
  if (change) change(m, s); else m.advance(seconds);
  return { starts: starts.sort((a, b) => a - b), s, m };
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`);

test('ten minutes of beats do not drift', () => {
  const { starts } = run({ bpm: 137 }, 600);
  assert.equal(starts.length, 1370);
  starts.forEach((t, i) => near(t, (i * 60) / 137));
});

test('subdivisions and swing', () => {
  run({ sub: 3 }, 2).starts.forEach((t, i) => near(t, i / 6));
  assert.deepEqual(run({ sub: 'swing' }, 1).starts.map((t) => +t.toFixed(4)), [0, 0.3333, 0.5, 0.8333]);
});

test('cross-rhythms are even and meet on the downbeat', () => {
  for (const [against, beats] of [[3, 2], [4, 3], [5, 4], [7, 4], [3, 6], [12, 11]]) {
    const at = Array.from({ length: beats }, (_, b) => beatEvents(b, { ...base, beats, accents: plainAccents(beats), against }).filter((e) => e.kind === 'cross').map((e) => b + e.at)).flat();
    assert.equal(at.length, against);
    at.forEach((t, k) => near(t, (k * beats) / against));
  }
});

test('speeding up, quiet bars and silent beats', () => {
  const ramp = RAMPS.findIndex((r) => r.add === 5 && r.bars === 4);
  assert.equal(run({ ramp }, 8 + 4 * 4 * 60 / 125 - 0.01).s.bpm, 125);
  assert.equal(run({ ramp, bpm: 298 }, 60).s.bpm, 300);
  const quiet = QUIETS.findIndex((q) => q.quiet === 1 && q.of === 4);
  assert.deepEqual(run({ quiet }, 8).starts.length, 12);
  assert.equal(run({ accents: [3, 0, 2, 0] }, 2).starts.length, 2);
});

test('tempo and meter can change while running', () => {
  const { starts, m } = run({}, 0, (m, s) => { m.advance(1); s.bpm = 60; m.advance(3.5); s.beats = 2; m.advance(5.5); });
  starts.forEach((t, i) => near(t, [0, 0.5, 1, 2, 3, 4, 5][i]));
  assert.ok(m.beat < 2);
});

test('groupings', () => {
  assert.deepEqual(groupings(7).map((g) => g.join('+')), ['2+2+3', '2+3+2', '3+2+2']);
  assert.deepEqual(groupings(5).length, 2);
  assert.deepEqual(groupAccents([2, 2, 3]), [3, 1, 2, 1, 2, 1, 1]);
});

test('tap tempo', () => {
  assert.equal(tapTempo([1]), null);
  assert.equal(tapTempo([0, 0.5, 1.01, 1.5]), 120);
  assert.equal(tapTempo([0, 0.5, 1, 9, 10, 11]), 60);
  assert.equal(tapTempo([0, 9]), null);
  assert.equal(tapTempo([0, 0.01]), 300);
});

test('tempo names', () => {
  assert.deepEqual([30, 50, 72, 96, 112, 132, 168, 184, 240].map(tempoMark), ['Grave', 'Largo', 'Adagio', 'Andante', 'Moderato', 'Allegro', 'Vivace', 'Presto', 'Prestissimo']);
});
