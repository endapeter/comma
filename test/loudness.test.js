import test from 'node:test';
import assert from 'node:assert/strict';
import { safeSeconds, doseOf, timeText, zone, nearestSound, pascals, aWeighting, gainAt, LevelMeter } from '../public/js/loudness.js';

test('safe times match the NIOSH table', () => {
  const table = { 82: '16 h', 85: '8 h', 88: '4 h', 90: '2 h 31 min', 91: '2 h', 94: '1 h', 97: '30 min', 100: '15 min', 110: '1 min 29 s', 130: 'Under 1 s', 140: 'None', 70: 'All day' };
  for (const [db, text] of Object.entries(table)) assert.equal(timeText(safeSeconds(Number(db))), text, `${db} dB`);
  assert.equal(Math.round(safeSeconds(120)), 9);
});
test('dose adds up', () => {
  assert.equal(doseOf(85, 28800), 1);
  assert.equal(doseOf(88, 3600) + doseOf(91, 3600), 0.75);
  assert.equal(doseOf(79, 1e6), 0);
});
test('zones and comparisons', () => {
  assert.deepEqual([70, 84, 85, 99, 100].map(zone), ['safe', 'fine', 'high', 'high', 'danger']);
  assert.equal(nearestSound(62).name, 'Normal conversation');
  assert.ok(Math.abs(pascals(94) - 1) < 0.01);
});
test('A-weighting follows the standard curve', () => {
  const standard = { 31.5: -39.4, 63: -26.2, 125: -16.1, 250: -8.6, 500: -3.2, 1000: 0, 2000: 1.2, 4000: 1.0, 8000: -1.1 };
  for (const rate of [44100, 48000]) for (const [hz, db] of Object.entries(standard)) {
    const got = 20 * Math.log10(gainAt(aWeighting(rate), Number(hz), rate));
    assert.ok(Math.abs(got - db) < (hz > 4000 ? 1 : 0.3), `${hz} Hz at ${rate}: ${got.toFixed(2)}`);
  }
});
test('the meter reads a known tone, its average and overload', () => {
  const m = new LevelMeter(120), chunk = (a) => Float32Array.from({ length: 4800 }, (_, i) => a * Math.sin((2 * Math.PI * i) / 48));
  const a = Math.SQRT2 * 10 ** (-50 / 20); // 70 dB
  for (let i = 0; i < 50; i++) m.add(chunk(a), 0.1);
  assert.ok(Math.abs(m.level - 70) < 0.01);
  for (let i = 0; i < 50; i++) m.add(chunk(a * 10), 0.1); // 90 dB for as long
  assert.ok(Math.abs(m.level - 90) < 0.1);
  assert.ok(Math.abs(m.average - 87.03) < 0.05);
  assert.equal(m.clipped, false);
  m.add(chunk(1), 0.1, 1);
  assert.equal(m.clipped, true);
});
