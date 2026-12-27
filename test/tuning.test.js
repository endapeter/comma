import test from 'node:test';
import assert from 'node:assert/strict';
import { Scale, TEMPERAMENTS, nameParts, parseScala, parseStrings, describeInterval, beatRate } from '../public/js/tuning.js';

const near = (a, b, tol = 0.02, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} vs ${b}`);
const cents = (id) => TEMPERAMENTS.find((t) => t.id === id).cents;
const show = (n, sys) => { const p = nameParts(n, sys); return '^'.repeat(Math.max(0, p.arrows)) + 'v'.repeat(Math.max(0, -p.arrows)) + p.name + (p.acc > 0 ? '#'.repeat(p.acc) : 'b'.repeat(-p.acc)) + p.octave; };

test('historical temperaments match published cents', () => {
  const known = {
    werck3: [0, 90.225, 192.18, 294.135, 390.225, 498.045, 588.27, 696.09, 792.18, 888.27, 996.09, 1092.18],
    kirn3: [0, 90.225, 193.157, 294.135, 386.314, 498.045, 590.224, 696.578, 792.18, 889.735, 996.09, 1088.269],
    vallotti: [0, 94.135, 196.09, 298.045, 392.18, 501.955, 592.18, 698.045, 796.09, 894.135, 1000, 1090.225],
    young2: [0, 90.225, 196.09, 294.135, 392.18, 498.045, 588.27, 698.045, 792.18, 894.135, 996.09, 1090.225],
    mean4: [0, 76.049, 193.157, 310.265, 386.314, 503.422, 579.471, 696.578, 772.627, 889.735, 1006.843, 1082.892],
    pyth: [0, 90.225, 203.91, 294.135, 407.82, 498.045, 611.73, 701.955, 792.18, 905.865, 996.09, 1109.775],
  };
  for (const [id, list] of Object.entries(known)) list.forEach((c, i) => near(cents(id)[i], c, 0.02, `${id}[${i}]`));
});

test('A4 is exactly the reference in every temperament and on every tonic', () => {
  for (const t of TEMPERAMENTS) for (let tonic = 0; tonic < 12; tonic++) {
    const s = new Scale({ a4: 442, temperament: t.id, tonic });
    near(s.hz(s.fromMidi(69)), 442, 1e-9, t.id);
    assert.equal(show(s.note(s.fromMidi(69), false)).replace(/[^A-G]/g, '').length, 1);
  }
});

test('every scale maps its own notes back to themselves', () => {
  for (const t of TEMPERAMENTS) {
    const s = new Scale({ temperament: t.id, tonic: 7 });
    for (let i = -60; i < 60; i++) { const n = s.nearest(s.hz(i)); assert.equal(n.index, i); near(n.cents, 0, 1e-6); }
  }
});

test('spelling follows the key, including octave numbers at C flat', () => {
  const names = (o) => { const s = new Scale(o); return [60, 61, 63, 66, 70, 71].map((m) => show(s.note(s.fromMidi(m)))).join(' '); };
  assert.equal(names({ tonic: 0 }), 'C4 Db4 Eb4 F#4 Bb4 B4');
  assert.equal(names({ tonic: 0, spelling: 'sharp' }), 'C4 C#4 D#4 F#4 A#4 B4');
  const gb = new Scale({ tonic: 1 }); // D flat: flat seventh is C flat
  assert.equal(show(gb.note(gb.fromMidi(71))), 'Cb5');
  const m = new Scale({ temperament: 'mean4' });
  assert.equal(show(m.note(m.fromMidi(68))), 'G#4');
});

test('transposition gives written pitch', () => {
  const w = (transpose, midi) => { const s = new Scale({ transpose }); return show(s.note(s.fromMidi(midi))); };
  assert.equal(w('Bb', 70), 'C5');
  assert.equal(w('Eb', 51), 'C4');
  assert.equal(w('F', 53), 'C4');
  assert.equal(w('A', 69), 'C5');
  const e = new Scale({ transpose: 'Bb', temperament: 'edo31' });
  assert.equal(show(e.note(e.fromMidi(69))), 'B4');
});

test('equal divisions are named with ups and downs', () => {
  const s = new Scale({ temperament: 'edo31', spelling: 'sharp' });
  const c = s.fromMidi(60);
  assert.deepEqual([0, 1, 2, 5, 13, 18].map((i) => show(s.note(c + i))), ['C4', '^C4', 'C#4', 'D4', 'F4', 'G4']);
});

test('German and solfege names', () => {
  assert.equal(show({ letter: 'B', acc: -1, arrows: 0, octave: 3 }, 'german'), 'B3');
  assert.equal(show({ letter: 'B', acc: 0, arrows: 0, octave: 3 }, 'german'), 'H3');
  assert.equal(show({ letter: 'E', acc: -1, arrows: 0, octave: 3 }, 'german'), 'Es3');
  assert.equal(show({ letter: 'D', acc: -1, arrows: 0, octave: 3 }, 'german'), 'Des3');
  assert.equal(show({ letter: 'G', acc: 1, arrows: 0, octave: 3 }, 'solfege'), 'Sol#3');
});

test('Scala files, including non-octave repeats', () => {
  const bp = parseScala('! bp.scl\n!\nBohlen-Pierce just\n 3\n!\n 9/7 third\n 5/3\n 3/1\n');
  near(bp.period, 1901.955); near(bp.cents[1], 435.084);
  const s = new Scale({ temperament: 'scala', scala: bp });
  near(s.nearest(s.hz(4)).cents, 0, 1e-6);
  assert.throws(() => parseScala('hello'));
  assert.throws(() => parseScala('x\n3\n100.0\n1200.0\n'));
});

test('custom strings', () => {
  assert.deepEqual(parseStrings('C2 G2 D3 a3 F#3 Bb1'), [36, 43, 50, 57, 54, 34]);
  assert.equal(parseStrings('C2 H4'), null);
});

test('intervals and beats', () => {
  const d = describeInterval(220, 220 * 2 ** (400 / 1200));
  assert.equal(d.name, 'Major third');
  assert.deepEqual(d.near.map((r) => `${r.a}/${r.b}`), ['81/64', '5/4', '9/7']);
  near(d.near[1].off, 13.686);
  assert.equal(describeInterval(220, 439).name, 'Octave');
  assert.equal(describeInterval(220, 219).name, 'Unison');
  assert.equal(describeInterval(220, 165).octaves, -1);
  near(beatRate(261.6256, 329.6276, [5, 4]), 10.38, 0.02); // the classic equal-tempered C-E
});
