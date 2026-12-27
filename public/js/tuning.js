// Temperaments, just ratios, note spelling and transposition.

const FIFTH = 1200 * Math.log2(3 / 2);
const PYTH_COMMA = 12 * FIFTH - 8400;
const SYNT_COMMA = 1200 * Math.log2(81 / 80);
export const mod = (a, n) => ((a % n) + n) % n;
export const centsBetween = (from, to) => 1200 * Math.log2(to / from);
export const ratioCents = ([a, b]) => 1200 * Math.log2(a / b);

// Position on the line of fifths for each chromatic degree above a tonic.
const DEGREE_FIFTHS = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];
const SHARP_FIFTHS = [0, 7, 2, 9, 4, -1, 6, 1, 8, 3, 10, 5];
const FLAT_FIFTHS = [0, -5, 2, -3, 4, -1, -6, 1, -4, 3, -2, 5];
const MEANTONE_FIFTHS = [0, 7, 2, -3, 4, -1, 6, 1, 8, 3, -2, 5];
export const TONIC_FIFTHS = DEGREE_FIFTHS;

function fromChain(fifths, size) {
  return fifths.map((f) => mod(f * size, 1200));
}

/** Twelve fifths C-G-D-A-E-B-F♯-C♯-G♯-E♭-B♭-F, each narrowed by some cents. */
function fromCircle(narrow) {
  const cents = new Array(12).fill(0);
  let at = 0, pc = 0;
  for (let i = 0; i < 11; i++) {
    at = mod(at + FIFTH - narrow[i], 1200);
    pc = mod(pc + 7, 12);
    cents[pc] = at;
  }
  return cents;
}

const p4 = PYTH_COMMA / 4, p6 = PYTH_COMMA / 6, s4 = SYNT_COMMA / 4;
const JUST = [[1, 1], [16, 15], [9, 8], [6, 5], [5, 4], [4, 3], [45, 32], [3, 2], [8, 5], [5, 3], [9, 5], [15, 8]];

export const TEMPERAMENTS = [
  { id: 'equal', name: 'Equal', cents: DEGREE_FIFTHS.map((_, i) => i * 100) },
  { id: 'just', name: '5-limit just', cents: JUST.map(ratioCents) },
  { id: 'pyth', name: 'Pythagorean', cents: fromChain(DEGREE_FIFTHS, FIFTH) },
  { id: 'mean4', name: '¼-comma meantone', short: '¼-comma', cents: fromChain(MEANTONE_FIFTHS, FIFTH - s4), fifths: MEANTONE_FIFTHS },
  { id: 'mean6', name: '⅙-comma meantone', short: '⅙-comma', cents: fromChain(MEANTONE_FIFTHS, FIFTH - SYNT_COMMA / 6), fifths: MEANTONE_FIFTHS },
  { id: 'werck3', name: 'Werckmeister III', cents: fromCircle([p4, p4, p4, 0, 0, p4, 0, 0, 0, 0, 0]) },
  { id: 'kirn3', name: 'Kirnberger III', cents: fromCircle([s4, s4, s4, s4, 0, 0, PYTH_COMMA - SYNT_COMMA, 0, 0, 0, 0]) },
  { id: 'vallotti', name: 'Vallotti', cents: fromCircle([p6, p6, p6, p6, p6, 0, 0, 0, 0, 0, 0]) },
  { id: 'young2', name: 'Young II', cents: fromCircle([p6, p6, p6, p6, p6, p6, 0, 0, 0, 0, 0]) },
  { id: 'edo19', name: '19 equal', edo: 19, fifth: 11 },
  { id: 'edo24', name: '24 equal', edo: 24, fifth: 14 },
  { id: 'edo31', name: '31 equal', edo: 31, fifth: 18 },
  { id: 'edo53', name: '53 equal', edo: 53, fifth: 31 },
];

// Written pitch = sounding pitch moved by `semis`, which is `fifths` on the line of fifths.
export const TRANSPOSITIONS = [
  { id: 'C', name: 'Concert', semis: 0, fifths: 0 },
  { id: 'Bb', name: 'B♭', semis: 2, fifths: 2, hint: 'trumpet, clarinet' },
  { id: 'Eb', name: 'E♭', semis: 9, fifths: 3, hint: 'alto sax' },
  { id: 'F', name: 'F', semis: 7, fifths: 1, hint: 'horn' },
  { id: 'A', name: 'A', semis: 3, fifths: -3, hint: 'A clarinet' },
];

export const INSTRUMENTS = [
  { id: 'none', name: 'Any note', strings: [] },
  { id: 'guitar', name: 'Guitar', strings: [40, 45, 50, 55, 59, 64] },
  { id: 'dropd', name: 'Guitar, drop D', strings: [38, 45, 50, 55, 59, 64] },
  { id: 'dadgad', name: 'Guitar, DADGAD', strings: [38, 45, 50, 55, 57, 62] },
  { id: 'bass', name: 'Bass', strings: [28, 33, 38, 43] },
  { id: 'uke', name: 'Ukulele', strings: [67, 60, 64, 69] },
  { id: 'violin', name: 'Violin', strings: [55, 62, 69, 76] },
  { id: 'viola', name: 'Viola', strings: [48, 55, 62, 69] },
  { id: 'cello', name: 'Cello', strings: [36, 43, 50, 57] },
  { id: 'mandolin', name: 'Mandolin', strings: [55, 62, 69, 76] },
  { id: 'banjo', name: 'Banjo, open G', strings: [67, 50, 55, 59, 62] },
  { id: 'custom', name: 'My own', strings: null },
];

/** "D2 A2 F#3" to MIDI numbers. Returns null when any word is not a note. */
export function parseStrings(text) {
  const words = text.trim().split(/[\s,]+/).filter(Boolean);
  if (!words.length || words.length > 12) return null;
  const out = [];
  for (const w of words) {
    const m = /^([A-Ga-g])([#♯b♭]?)(-?\d)$/.exec(w);
    if (!m) return null;
    const pc = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1].toUpperCase()];
    const acc = m[2] === '' ? 0 : '#♯'.includes(m[2]) ? 1 : -1;
    out.push(12 * (Number(m[3]) + 1) + pc + acc);
  }
  return out;
}

/** Parse a Scala .scl file. Throws an Error with a readable message. */
export function parseScala(text) {
  const lines = text.split(/\r?\n/).filter((l) => !l.startsWith('!'));
  const name = (lines[0] || '').trim() || 'Scala scale';
  const count = parseInt(lines[1], 10);
  if (!(count >= 1 && count <= 400)) throw new Error('This file has no valid note count, so it may not be a Scala scale.');
  const pitches = [];
  for (const line of lines.slice(2)) {
    if (pitches.length === count) break;
    const word = line.trim().split(/\s+/)[0];
    if (!word) continue;
    let c;
    if (word.includes('.')) c = parseFloat(word);
    else if (/^\d+(\/\d+)?$/.test(word)) { const [a, b = 1] = word.split('/').map(Number); c = 1200 * Math.log2(a / b); }
    if (!Number.isFinite(c)) throw new Error(`Could not read the pitch "${word}".`);
    pitches.push(c);
  }
  if (pitches.length !== count) throw new Error(`Expected ${count} pitches but found ${pitches.length}.`);
  const period = pitches.pop();
  if (!(period > 0)) throw new Error('The last pitch must be the repeat interval, above 1/1.');
  const cents = [0, ...pitches].map((c) => mod(c, period)).sort((a, b) => a - b);
  return { name: name.slice(0, 40), cents, period };
}

const LETTERS = 'FCGDAEB';
const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function fifthsToNote(f, midi) {
  const letter = LETTERS[mod(f + 1, 7)];
  const acc = Math.floor((f + 1) / 7);
  return { letter, acc, arrows: 0, octave: Math.round((midi - acc - LETTER_PC[letter]) / 12) - 1 };
}

/** A playable scale: maps frequencies to notes and back.
 *  opts: { a4, temperament, tonic (pitch class), spelling, transpose, scala } */
export class Scale {
  constructor(opts) {
    const { a4 = 440, temperament = 'equal', tonic = 0, spelling = 'key', transpose = 'C', scala = null } = opts;
    this.a4 = a4;
    this.tonic = tonic;
    this.spelling = spelling;
    this.shift = TRANSPOSITIONS.find((t) => t.id === transpose) || TRANSPOSITIONS[0];
    let t = TEMPERAMENTS.find((x) => x.id === temperament);
    if (temperament === 'scala' && scala) {
      const twelve = scala.cents.length === 12 && Math.abs(scala.period - 1200) < 0.01;
      t = twelve ? { id: 'scala', name: scala.name, cents: scala.cents } : { id: 'scala', name: scala.name, free: scala };
    }
    t = t || TEMPERAMENTS[0];
    this.t = t;
    this.name = t.name;
    this.short = t.short || t.name;
    if (t.edo) {
      this.kind = 'edo';
      this.period = 1200;
      this.cents = Array.from({ length: t.edo }, (_, i) => (i * 1200) / t.edo);
      this.base = a4; // index 0 is A4
    } else if (t.free) {
      this.kind = 'free';
      this.period = t.free.period;
      this.cents = t.free.cents;
      this.base = a4 * 2 ** ((mod(tonic - 9, 12) - 12) / 12); // 1/1 sits on the tonic below A4
    } else {
      this.kind = 'twelve';
      this.period = 1200;
      this.cents = t.cents;
      const degA = mod(9 - tonic, 12);
      this.baseMidi = 69 - degA;
      this.base = a4 * 2 ** (-t.cents[degA] / 1200); // A4 is always exactly the reference
    }
  }

  hz(index) {
    const n = this.cents.length;
    const d = mod(index, n);
    return this.base * 2 ** ((this.cents[d] + ((index - d) / n) * this.period) / 1200);
  }

  /** Nearest scale note to a frequency. */
  nearest(hz) {
    const c = centsBetween(this.base, hz);
    const n = this.cents.length;
    const turn = Math.floor(c / this.period);
    let best = null;
    for (let i = turn * n - 1; i <= (turn + 1) * n; i++) {
      const off = centsBetween(this.hz(i), hz);
      if (!best || Math.abs(off) < Math.abs(best.cents)) best = { index: i, cents: off };
    }
    return best;
  }

  equalHz(midi) { return this.a4 * 2 ** ((midi - 69) / 12); }

  fromMidi(midi) {
    return this.kind === 'twelve' ? midi - this.baseMidi : this.nearest(this.equalHz(midi)).index;
  }

  /** Cents from this note up to the nearest 12-tone equal pitch. */
  equalOffset(index) {
    const hz = this.hz(index);
    const m = 69 + 12 * Math.log2(hz / this.a4);
    const midi = this.kind === 'twelve' ? index + this.baseMidi : Math.round(m);
    return (midi - m) * 100;
  }

  /** Spelled note as written for the chosen instrument (or as it sounds). */
  note(index, written = true) {
    const shift = written ? this.shift : TRANSPOSITIONS[0];
    if (this.kind === 'edo') return this.edoNote(index, shift);
    let midi, degreeFifths = DEGREE_FIFTHS, tag;
    if (this.kind === 'free') {
      midi = Math.round(69 + 12 * Math.log2(this.hz(index) / this.a4));
      tag = `${mod(index, this.cents.length)}/${this.cents.length}`;
    } else {
      midi = index + this.baseMidi;
      degreeFifths = this.t.fifths || DEGREE_FIFTHS;
    }
    const out = midi + shift.semis;
    let f;
    if (this.spelling === 'sharp') f = SHARP_FIFTHS[mod(out, 12)];
    else if (this.spelling === 'flat') f = FLAT_FIFTHS[mod(out, 12)];
    else f = TONIC_FIFTHS[this.tonic] + degreeFifths[mod(midi - this.tonic, 12)] + shift.fifths;
    return { ...fifthsToNote(f, out), tag };
  }

  edoNote(index, shift) {
    const n = this.t.edo, fifth = this.t.fifth;
    const sharp = 7 * fifth - 4 * n;
    const octaves = (shift.semis - 7 * shift.fifths) / 12;
    const steps = index + mod(3 * fifth, n) + shift.fifths * fifth + octaves * n; // from C4
    let best = null;
    for (let i = 0; i < 7; i++) {
      const at = mod((i - 1) * fifth, n);
      for (let acc = -1; acc <= 1; acc++) {
        for (let arrows = -3; arrows <= 3; arrows++) {
          const base = at + acc * sharp + arrows;
          if (mod(steps - base, n)) continue;
          const wrong = (this.spelling === 'sharp' && acc < 0) || (this.spelling === 'flat' && acc > 0);
          const cost = Math.abs(acc) * 1.2 + Math.abs(arrows) + (wrong ? 0.5 : 0);
          if (!best || cost < best.cost) best = { cost, letter: LETTERS[i], acc, arrows, octave: 4 + (steps - base) / n };
        }
      }
    }
    return best;
  }

  /** The twelve pitch classes from C, spelled, for pickers. Sounding pitch. */
  pitchClass(pc) { return this.note(this.fromMidi(60 + pc), false); }
}

const SOLFEGE = { C: 'Do', D: 'Re', E: 'Mi', F: 'Fa', G: 'Sol', A: 'La', B: 'Si' };

/** Split a note into { name, acc, arrows, octave } for the chosen naming system. */
export function nameParts(note, system = 'english') {
  const { letter, acc, arrows, octave, tag } = note;
  if (system === 'solfege') return { name: SOLFEGE[letter], acc, arrows, octave, tag };
  if (system === 'german') {
    let name = letter === 'B' ? 'H' : letter;
    if (letter === 'B' && acc === -1) name = 'B';
    else if (acc > 0) name += 'is'.repeat(acc);
    else if (acc < 0) name = (letter === 'E' || letter === 'A' ? name + 's' : name + 'es') + 'es'.repeat(-acc - 1);
    return { name, acc: 0, arrows, octave, tag };
  }
  return { name: letter, acc, arrows, octave, tag };
}

export const INTERVAL_NAMES = ['Unison', 'Minor second', 'Major second', 'Minor third', 'Major third', 'Perfect fourth', 'Tritone', 'Perfect fifth', 'Minor sixth', 'Major sixth', 'Minor seventh', 'Major seventh', 'Octave'];

export const RATIOS = [
  [1, 1, 'pure unison'], [81, 80, 'syntonic comma'], [128, 125, 'diesis'], [25, 24, 'chromatic semitone'], [256, 243, 'Pythagorean limma'],
  [16, 15, 'pure semitone'], [12, 11, 'undecimal neutral second'], [10, 9, 'small whole tone'], [9, 8, 'large whole tone'], [8, 7, 'septimal whole tone'],
  [7, 6, 'septimal minor third'], [32, 27, 'Pythagorean minor third'], [6, 5, 'pure minor third'], [11, 9, 'neutral third'],
  [5, 4, 'pure major third'], [81, 64, 'Pythagorean major third'], [9, 7, 'septimal major third'], [21, 16, 'septimal fourth'],
  [4, 3, 'pure fourth'], [27, 20, 'acute fourth'], [11, 8, '11th harmonic'], [7, 5, 'septimal tritone'], [45, 32, 'augmented fourth'], [64, 45, 'diminished fifth'],
  [10, 7, 'large septimal tritone'], [40, 27, 'wolf fifth'], [3, 2, 'pure fifth'], [14, 9, 'septimal minor sixth'],
  [128, 81, 'Pythagorean minor sixth'], [8, 5, 'pure minor sixth'], [13, 8, '13th harmonic'], [5, 3, 'pure major sixth'], [27, 16, 'Pythagorean major sixth'],
  [12, 7, 'septimal major sixth'], [7, 4, 'harmonic seventh'], [16, 9, 'Pythagorean minor seventh'], [9, 5, 'pure minor seventh'],
  [11, 6, 'neutral seventh'], [15, 8, 'pure major seventh'], [243, 128, 'Pythagorean major seventh'], [2, 1, 'pure octave'],
].map(([a, b, name]) => ({ a, b, name, cents: ratioCents([a, b]) }));

/** Describe the interval from root to hz, folded into one octave. */
export function describeInterval(root, hz) {
  const total = centsBetween(root, hz);
  let octaves = Math.floor((total + 50) / 1200);
  let cents = total - octaves * 1200;
  if (cents < 50 && octaves >= 1) { cents += 1200; octaves--; }
  const semis = Math.min(12, Math.max(0, Math.round(cents / 100)));
  const near = RATIOS.map((r) => ({ ...r, off: cents - r.cents })).sort((x, y) => Math.abs(x.off) - Math.abs(y.off)).slice(0, 3);
  return { total, octaves, cents, semis, name: INTERVAL_NAMES[semis], near, pythagorean: semis === 12 ? 1200 : TEMPERAMENTS[2].cents[semis] };
}

/** Beats per second between the lowest shared overtones of a ratio a/b. */
export function beatRate(root, hz, [a, b]) {
  return Math.abs(b * hz - a * root);
}
