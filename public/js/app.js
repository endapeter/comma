import { PitchDetector, vibrato } from './pitch.js';
import {
  Scale, TEMPERAMENTS, TRANSPOSITIONS, INSTRUMENTS, RATIOS, nameParts, parseScala, parseStrings,
  describeInterval, beatRate, centsBetween, ratioCents, mod,
} from './tuning.js';
import { Drone, VOICES } from './drone.js';
import {
  Metronome, MIN_BPM, MAX_BPM, RAMPS, QUIETS, CLICKS, tempoMark, groupings, plainAccents, groupAccents, tapTempo,
} from './metronome.js';
import {
  LevelMeter, OFFSET, SOUNDS, LIMIT, aWeighting, doseOf, safeSeconds, timeText, zone, nearestSound, pascals, intensity,
} from './loudness.js';

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const setHTML = (el, html) => { if (el._html !== html) { el._html = html; el.innerHTML = html; } };

/* ---------- settings ---------- */

const DEFAULTS = {
  a4: 440, temperament: 'equal', tonic: 0, spelling: 'key', naming: 'english', transpose: 'C', scala: null,
  instrument: 'none', custom: 'C2 G2 D3 A3', tolerance: 3, response: 'normal', theme: 'sunny',
  tab: 'tune', panel: 'trace', rootMidi: 57,
  droneMidi: 57, stack: ['P5'], droneTuning: 'pure', voice: 'warm', volume: 0.6,
  bpm: 96, beats: 4, accents: [3, 2, 2, 2], sub: 1, against: 0, ramp: 0, quiet: 0, click: 'click',
  loudPanel: 'life',
};
let state = { ...DEFAULTS };
try { state = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('comma') || '{}') }; } catch { /* start fresh */ }
const save = () => { try { localStorage.setItem('comma', JSON.stringify(state)); } catch { /* private mode */ } };

let scale, strings, lockedString = null, capturedRoot = null;

function rebuild() {
  scale = new Scale(state);
  const inst = INSTRUMENTS.find((i) => i.id === state.instrument) || INSTRUMENTS[0];
  strings = (inst.strings || parseStrings(state.custom) || []).map((m) => scale.fromMidi(m));
  if (lockedString !== null && lockedString >= strings.length) lockedString = null;
  live.index = null;
  trace.length = 0;
}

/* ---------- formatting ---------- */

const glyph = (id) => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
function noteHTML(note, { octave = true } = {}) {
  const p = nameParts(note, state.naming);
  const arrows = p.arrows ? `<span class="arr">${glyph(p.arrows > 0 ? 'up' : 'down').repeat(Math.abs(p.arrows))}</span>` : '';
  const acc = p.acc ? glyph(p.acc > 0 ? 'sharp' : 'flat').repeat(Math.abs(p.acc)) : '';
  return `<span class="nt">${arrows}${p.name}${acc}${octave ? `<sub>${p.octave}</sub>` : ''}</span>`;
}
function noteText(note, { octave = true } = {}) {
  const p = nameParts(note, state.naming);
  const acc = p.acc > 0 ? ' sharp'.repeat(p.acc) : ' flat'.repeat(-p.acc);
  const arr = p.arrows > 0 ? ' up'.repeat(p.arrows) : ' down'.repeat(-p.arrows);
  return p.name + acc + arr + (octave ? ' ' + p.octave : '');
}
const signed = (v, d = 1) => {
  const s = Math.abs(v).toFixed(d);
  return (Number(s) === 0 ? '' : v > 0 ? '+' : '−') + s;
};
const hzText = (v) => v.toFixed(v < 1000 ? 2 : 1);

function summaryHTML() {
  const bits = [`A ${state.a4}`];
  const t = scale.short;
  bits.push(esc(t) + (scale.kind === 'twelve' && state.temperament !== 'equal' || scale.kind === 'free' ? ` on ${noteHTML(scale.pitchClass(state.tonic), { octave: false })}` : ''));
  if (state.transpose !== 'C') bits.push(TRANSPOSITIONS.find((x) => x.id === state.transpose).name.replace('♭', `<span class="nt">${glyph('flat')}</span>`));
  if (state.instrument !== 'none') bits.push(INSTRUMENTS.find((i) => i.id === state.instrument).name);
  return bits.join(' · ');
}

/* ---------- audio ---------- */

// Listening, the drone and the metronome use separate audio contexts. On iPhones the microphone
// prompt interrupts any context that already exists, and it may never recover,
// so the listening context is only made once the microphone is granted.
let mic = null, starting = false, detector = null, buffer = null, micWanted = false, micError = '', wake = null;
let toneCtx = null, clickCtx = null;
const drone = new Drone();
const metro = new Metronome(() => state, (bpm) => { state.bpm = bpm; renderTempo(); });
const sounding = () => drone.playing || metro.playing;
let pausedForDrone = false;
// While the microphone is on, iPhones send web audio to the earpiece speaker.
const IPHONE = /iPhone|iPod|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const MAX_REBUILDS = 2;

const newContext = () => new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
function session(type) { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* unsupported */ } }

function toneContext() {
  if (!toneCtx || !['running', 'suspended'].includes(toneCtx.state)) {
    toneCtx?.close().catch(() => {});
    toneCtx = newContext();
  }
  if (toneCtx.state !== 'running') toneCtx.resume().catch(() => {});
  return toneCtx;
}

/** Start the drone, or restart it after the microphone changes where sound goes. */
function sound() {
  if (IPHONE && toneCtx) { toneCtx.close().catch(() => {}); toneCtx = null; }
  drone.start(toneContext(), state.volume, IPHONE && !!mic);
  pushDrone();
}

/** A context for the clicks, made fresh so it follows wherever sound goes now. */
function clickContext() {
  clickCtx?.close().catch(() => {});
  clickCtx = newContext();
  clickCtx.resume().catch(() => {});
  return clickCtx;
}

/** Point everything that is playing at the right speaker after the microphone changes. */
function reroute() {
  if (IPHONE) {
    if (drone.playing) sound();
    if (metro.playing) metro.attach(clickContext(), !!mic);
  } else {
    if (drone.playing) toneContext();
    if (metro.playing) clickCtx.resume().catch(() => {});
  }
}

/** Keep the screen on while listening or playing. */
async function keepAwake() {
  const want = !!mic || sounding();
  try {
    if (want && !wake && !document.hidden) {
      wake = await navigator.wakeLock?.request('screen');
      wake?.addEventListener('release', () => { wake = null; });
      if (!mic && !sounding()) keepAwake();
    } else if (!want && wake) { const w = wake; wake = null; await w.release(); }
  } catch { /* not allowed now */ }
}

/** Attach a fresh context to the microphone stream already held in `mic`. */
function connectMic() {
  mic.ctx?.close().catch(() => {});
  const ctx = newContext();
  const source = ctx.createMediaStreamSource(mic.stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 16384;
  // A silent path to the output, so every browser keeps the graph running.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  source.connect(analyser).connect(mute).connect(ctx.destination);
  // A second path, weighted like the ear, measures loudness.
  const weighted = ctx.createAnalyser();
  weighted.fftSize = 16384;
  aWeighting(ctx.sampleRate).reduce((from, [b, a]) => from.connect(ctx.createIIRFilter(b, a)), source).connect(weighted).connect(mute);
  ctx.resume().catch(() => {});
  Object.assign(mic, { ctx, source, analyser, weighted, heardAt: 0, ok: false, since: performance.now() / 1000 });
  detector = new PitchDetector(ctx.sampleRate, 16384);
  buffer = new Float32Array(16384);
}

async function startMic() {
  micWanted = true; micError = '';
  if (mic || starting) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    micWanted = false;
    micError = 'This browser can’t use the microphone here.';
    return renderIdle();
  }
  starting = true;
  session('auto');
  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    if (micWanted) {
      const own = { stream, rebuilds: 0, meter: new LevelMeter(IPHONE ? OFFSET.iphone : OFFSET.other) };
      mic = own;
      mic.label = stream.getAudioTracks()[0].label;
      connectMic();
      stream.getAudioTracks()[0].addEventListener('ended', () => { if (mic === own) stopMic(); });
      pausedForDrone = false;
      reroute();
      renderDrone();
      keepAwake();
    } else stream.getTracks().forEach((t) => t.stop());
  } catch (e) {
    stream?.getTracks().forEach((t) => t.stop());
    mic = null; micWanted = false;
    if (sounding()) session('playback');
    micError = e.name === 'NotAllowedError' ? 'The microphone is blocked. Allow it for this app in your phone’s settings.'
      : e.name === 'NotFoundError' ? 'No microphone found.' : 'The microphone didn’t start.';
  }
  starting = false;
  renderIdle();
}

/** True once sound is really arriving. Rebuilds the context if it never does. */
function micHealthy(now) {
  let sound = mic.ctx.state === 'running';
  if (sound) {
    sound = false;
    for (let i = buffer.length - 4096; i < buffer.length; i++) if (buffer[i] !== 0) { sound = true; break; }
  }
  if (sound) {
    if (!mic.ok) { mic.ok = true; mic.rebuilds = 0; renderIdle(); }
    mic.since = now;
  } else if (now - mic.since > 1) {
    if (mic.rebuilds < MAX_REBUILDS) { mic.rebuilds++; connectMic(); }
    else if (mic.ok || !mic.stuck) { mic.ok = false; mic.stuck = true; renderIdle(); }
  }
  if (sound) mic.stuck = false;
  return sound;
}

function stopMic(keepWanted = false) {
  if (!keepWanted) micWanted = false;
  if (mic) {
    mic.stream.getTracks().forEach((t) => t.stop());
    mic.ctx.close().catch(() => {});
    mic = null;
    saveDose();
  }
  session(sounding() ? 'playback' : 'auto');
  if (IPHONE) reroute();
  keepAwake();
  live.active = false; live.hz = 0; live.index = null;
  renderIdle();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (mic) stopMic(true); } else {
    if (micWanted) startMic();
    if (drone.playing) toneCtx.resume().catch(() => {});
    if (metro.playing) clickCtx.resume().catch(() => {});
    keepAwake();
  }
});

/* ---------- live pitch ---------- */

const live = { active: false, hz: 0, log: 0, index: null, cents: 0, lastHeard: 0, inSince: 0, inTune: false, strays: 0, started: 0 };
const trace = []; // { t, c, index }
const TAU = { quick: 0.05, normal: 0.13, steady: 0.4 };
const HOLD = 2.5;
const raw = [];
let lastFrame = 0;

function listen(now, dt) {
  mic.analyser.getFloatTimeDomainData(buffer);
  const r = micHealthy(now) ? detector.detect(buffer) : null;
  const good = r && r.clarity > (live.active ? 0.82 : 0.9);
  if (!good) {
    if (live.active && now - live.lastHeard > 0.12) { live.active = false; live.inTune = false; live.inSince = 0; trace.push({ t: now, c: null }); }
    return;
  }
  const lg = Math.log2(r.hz);
  if (live.active && Math.abs(lg - live.log) > 0.06) {
    if (++live.strays < 3) return; // ignore one-frame glitches
  }
  if (!live.active || live.strays >= 3) {
    live.log = lg; live.started = now; live.inSince = 0; raw.length = 0;
    if (!live.active) trace.push({ t: now, c: null });
  } else {
    // Settle fast at the start of a note, then smooth.
    const tau = Math.min(TAU[state.response], 0.02 + (now - live.started) * 0.4);
    live.log += (lg - live.log) * (1 - Math.exp(-dt / tau));
  }
  live.strays = 0;
  live.active = true;
  live.lastHeard = now;
  live.hz = 2 ** live.log;

  const previous = live.index;
  live.index = chooseTarget(live.hz);
  live.cents = centsBetween(scale.hz(live.index), live.hz);
  if (previous !== live.index) live.inSince = 0;
  // A three-reading median keeps single glitches out of the picture.
  raw.push(lg);
  if (raw.length > 3) raw.shift();
  const mid = [...raw].sort((a, b) => a - b)[raw.length >> 1];
  trace.push({ t: now, c: centsBetween(scale.hz(live.index), 2 ** mid), index: live.index });

  const limit = state.tolerance * (live.inTune ? 1.35 : 1);
  if (Math.abs(live.cents) <= limit) {
    if (!live.inSince) live.inSince = now;
    live.inTune = now - live.inSince > 0.25;
  } else { live.inSince = 0; live.inTune = false; }
}

function chooseTarget(hz) {
  if (strings.length) {
    if (lockedString !== null) return strings[lockedString];
    return strings.reduce((a, b) => (Math.abs(centsBetween(scale.hz(a), hz)) <= Math.abs(centsBetween(scale.hz(b), hz)) ? a : b));
  }
  const near = scale.nearest(hz);
  if (live.index !== null && near.index !== live.index && Math.abs(near.index - live.index) === 1) {
    const step = Math.abs(centsBetween(scale.hz(near.index), scale.hz(live.index)));
    if (Math.abs(centsBetween(scale.hz(live.index), hz)) < step * 0.55) return live.index;
  }
  return near.index;
}

/* ---------- tune view ---------- */

const HALF = 50; // cents shown on each side
let nextNumber = 0;

function renderIdle() {
  $('mic').setAttribute('aria-pressed', !!mic);
  $('mic').setAttribute('aria-label', mic ? 'Turn microphone off' : 'Turn microphone on');
  renderTune(performance.now() / 1000, true);
  renderIntervals(true);
  renderLoudness(0, true);
  renderHint();
}

/** What the main button says until sound arrives. */
const idleWords = () => (mic?.stuck ? 'Tap to start listening' : mic ? (mic.ok ? '' : 'Starting') : starting ? 'Starting' : micError ? 'Tap to try again' : 'Tap to listen');
const idleNote = () => (mic?.stuck ? 'The microphone is on, but no sound is coming through yet.' : mic ? '' : micError);

function renderTune(now, force) {
  const fresh = live.index !== null;
  const showing = fresh && (live.active || now - live.lastHeard < HOLD);
  const cl = document.body.classList;
  cl.toggle('live', showing);
  cl.toggle('held', showing && !live.active);
  cl.toggle('intune', live.active && live.inTune && state.tab === 'tune');
  const note = $('note');
  if (!showing) {
    const words = idleWords() || 'Play a note';
    note.className = 'words';
    setHTML(note, words);
    $('target').removeAttribute('aria-label');
    setHTML($('cents'), ''); setHTML($('advice'), idleNote());
    for (const id of ['s-hz', 's-target', 's-third-v']) setHTML($(id), '–');
    markPegs(null);
    return;
  }
  const n = scale.note(live.index);
  const c = live.cents;
  const p = nameParts(n, state.naming);
  note.className = p.name.length + Math.abs(p.acc) * 0.6 + Math.abs(p.arrows) * 0.5 > 1.7 ? 'long' : '';
  setHTML(note, noteHTML(n) + (p.tag ? `<span class="tag">step ${p.tag}</span>` : ''));
  $('target').setAttribute('aria-label', noteText(n));

  if (force || now >= nextNumber) {
    nextNumber = now + 0.1;
    setHTML($('cents'), signed(c, Math.abs(c) < 100 ? 1 : 0));
    const a = Math.abs(c);
    setHTML($('advice'), live.inTune || a <= state.tolerance ? 'In tune'
      : `${a < 8 ? 'A touch' : a < 25 ? 'A bit' : a <= 60 ? 'Very' : 'Far too'} ${c < 0 ? 'flat' : 'sharp'}`);
    setHTML($('s-hz'), `${hzText(live.hz)} Hz`);
    setHTML($('s-target'), `${hzText(scale.hz(live.index))} Hz`);
    const eq = scale.equalOffset(live.index);
    if (state.transpose !== 'C') {
      setHTML($('s-third-l'), 'Sounds');
      setHTML($('s-third-v'), noteHTML(scale.note(live.index, false)));
    } else {
      setHTML($('s-third-l'), 'vs equal');
      setHTML($('s-third-v'), `${signed(c - eq)} ¢`);
    }
    markPegs(live.index);
  }
}

function buildPegs() {
  const el = $('pegs');
  el.hidden = !strings.length;
  el.replaceChildren(...strings.map((idx, i) => {
    const b = document.createElement('button');
    b.innerHTML = noteHTML(scale.note(idx), { octave: true });
    b.setAttribute('aria-label', `${noteText(scale.note(idx))}, lock to this string`);
    b.setAttribute('aria-pressed', lockedString === i);
    b.onclick = () => { lockedString = lockedString === i ? null : i; live.index = null; buildPegs(); };
    return b;
  }));
}
function markPegs(index) {
  if (!strings.length) return;
  [...$('pegs').children].forEach((b, i) => b.classList.toggle('near', index !== null && strings[i] === index && lockedString === null));
}

/* ---------- panels ---------- */

const canvas = $('canvas');
let g = canvas.getContext('2d');
let css = {};
function readColors() {
  const s = getComputedStyle(canvas); // the display has its own colors
  for (const k of ['ink', 'you', 'good', 'line', 'soft', 'well', 'lock', 'bg']) css[k] = s.getPropertyValue('--' + k).trim();
}
/** Size a canvas to its box and draw on it from now on. */
function fit(canvas = $('canvas')) {
  g = canvas.getContext('2d');
  const dpr = Math.min(3, devicePixelRatio || 1);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  return [w, h];
}
const font = (px, w = 700) => `${w} ${px}px Archivo, sans-serif`;

function drawTrace(now) {
  const [w, h] = fit();
  const span = 7, left = 30;
  const y = (c) => h / 2 - (Math.max(-HALF, Math.min(HALF, c)) / HALF) * (h / 2 - 9);
  const x = (t) => w - 6 - ((now - t) / span) * (w - left - 6);
  g.fillStyle = css.good;
  g.fillRect(left, y(state.tolerance), w - left, y(-state.tolerance) - y(state.tolerance));
  g.fillStyle = css.ink; g.font = font(12); g.textAlign = 'right'; g.textBaseline = 'middle';
  g.strokeStyle = css.line; g.lineWidth = 1.5;
  for (const c of [50, 25, 0, -25, -50]) {
    g.beginPath(); g.moveTo(left, y(c)); g.lineTo(w, y(c)); g.stroke();
    if (c % 50 === 0) g.fillText(c > 0 ? '+50' : c < 0 ? '−50' : '0', left - 5, y(c));
  }
  while (trace.length && now - trace[0].t > span) trace.shift();
  g.strokeStyle = document.body.classList.contains('intune') ? css.lock : css.you;
  g.lineWidth = 2; g.lineJoin = g.lineCap = 'round';
  g.beginPath();
  let last = null;
  for (const p of trace) {
    if (p.c === null) { last = null; continue; }
    if (last && last.index === p.index) g.lineTo(x(p.t), y(p.c)); else g.moveTo(x(p.t), y(p.c));
    last = p;
  }
  g.stroke();
  const recent = [];
  for (let i = trace.length - 1; i >= 0 && now - trace[i].t < 1.3; i--) {
    if (trace[i].c === null || trace[i].index !== live.index) break;
    recent.unshift(trace[i]);
  }
  if (now >= noteDue) {
    noteDue = now + 0.25;
    const v = live.active ? vibrato(recent) : null;
    setHTML($('panel-note'), v ? `Vibrato ${v.rate.toFixed(1)} per second, ${Math.round(v.width)} cents wide` : 'Pitch over the last 7 seconds');
  }
}
let noteDue = 0;

/* The meter. Two circles over a ruler of cents: the outlined one is the note, the blue one is you.
   Flat sits to the left, sharp to the right, and in tune the two become one.
   Both send out rings that only settle when they line up. */
let shown = 0; // cents where your circle is drawn, eased towards the real value
const RULER = 36;
function drawMeter(now, dt) {
  const [w, h] = fit($('dial'));
  const cl = document.body.classList, on = cl.contains('live'), tuned = cl.contains('intune');
  const cx = w / 2, mid = (h - RULER) / 2, base = h - RULER, r = $('target').offsetWidth / 2;
  const x = (c) => cx + (Math.max(-HALF, Math.min(HALF, c)) / HALF) * (cx - 24);
  shown += ((on ? live.cents : 0) - shown) * (1 - Math.exp(-dt / 0.05));
  const you = x(shown), dim = cl.contains('held') ? 0.45 : 1, mine = tuned ? css.lock : css.you;

  g.save();
  g.beginPath(); g.rect(0, 0, w, base); g.clip();
  const rings = (at, color, strength) => {
    g.strokeStyle = color; g.lineWidth = 1.3;
    for (let i = 1; i < 18; i++) { g.globalAlpha = strength * (1 - i / 18) ** 1.4; g.beginPath(); g.arc(at, mid, r + i * 8.5, 0, 7); g.stroke(); }
    g.globalAlpha = 1;
  };
  rings(cx, tuned ? css.lock : css.ink, on ? 0.75 * dim : 0.4);
  if (on && !tuned) {
    rings(you, css.you, 0.95 * dim);
    g.globalAlpha = dim; g.fillStyle = css.you; g.beginPath(); g.arc(you, mid, r, 0, 7); g.fill();
  }
  // Let the rings fade out towards the header and the ruler
  g.globalCompositeOperation = 'destination-out';
  for (const [from, to] of [[0, mid - r], [base, mid + r]]) {
    const fade = g.createLinearGradient(0, from, 0, to);
    fade.addColorStop(0, '#000'); fade.addColorStop(0.9, 'transparent');
    g.fillStyle = fade; g.fillRect(0, Math.min(from, to), w, Math.abs(to - from));
  }
  g.restore();

  // The ruler shares its scale with the circles, so the marker is always under the middle of yours
  g.fillStyle = css.good; g.fillRect(x(-state.tolerance), base + 6, x(state.tolerance) - x(-state.tolerance), 12);
  g.strokeStyle = css.ink; g.lineWidth = 1.5; g.font = font(11, 600); g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let c = -50; c <= 50; c += 5) {
    const big = c % 25 === 0;
    g.globalAlpha = big ? 1 : 0.55;
    g.beginPath(); g.moveTo(x(c), base + 6); g.lineTo(x(c), base + (big ? 18 : c % 10 ? 10 : 14)); g.stroke();
  }
  g.globalAlpha = 1;
  const eq = on ? scale.equalOffset(live.index) : 0, showEq = Math.abs(eq) > 0.05 && Math.abs(eq) < HALF;
  g.fillStyle = css.soft;
  for (const c of [-50, -25, 0, 25, 50]) if (!showEq || Math.abs(x(c) - x(eq)) > 34) g.fillText(c ? signed(c, 0) : '0', Math.max(27, Math.min(w - 27, x(c))), base + 28);
  if (showEq) { g.fillStyle = css.ink; g.beginPath(); g.moveTo(x(eq), base + 14); g.lineTo(x(eq) - 5, base + 21); g.lineTo(x(eq) + 5, base + 21); g.fill(); g.fillText('equal', x(eq), base + 28.5); }
  if (on) { g.globalAlpha = dim; g.fillStyle = mine; g.beginPath(); g.roundRect(you - 2.5, base + 1, 5, 22, 2.5); g.fill(); g.globalAlpha = 1; }
}

const phases = [0, 0, 0];
function drawStrobe(now, dt) {
  const [w, h] = fit();
  const on = document.body.classList.contains('live');
  const target = live.index !== null ? scale.hz(live.index) : 0;
  const gap = 5, bh = (h - gap * 2) / 3;
  for (let b = 0; b < 3; b++) {
    const mult = 2 ** b;
    if (live.active) phases[b] = mod(phases[b] + (live.hz - target) * mult * dt, 1);
    const count = 4 * mult, cell = w / count, y = b * (bh + gap);
    g.save();
    g.beginPath(); g.rect(0, y, w, bh); g.clip();
    g.fillStyle = css.well; g.fillRect(0, y, w, bh);
    g.fillStyle = on ? css.ink : css.line;
    for (let i = -1; i <= count; i++) g.fillRect((i + phases[b]) * cell, y, cell / 2, bh);
    g.restore();
  }
  setHTML($('panel-note'), !on ? 'Stripes stand still when you’re in tune'
    : Math.abs(live.hz - target) < 0.05 ? 'Holding still' : `Drifting ${live.hz > target ? 'right, sharp' : 'left, flat'} by ${Math.abs(live.hz - target).toFixed(2)} Hz`);
}

const parts = [];
let partsFrom = 0;
function drawPartials(now) {
  const [w, h] = fit();
  if (live.active && mic) {
    if (partsFrom !== live.started) { parts.length = 0; partsFrom = live.started; }
    if (now - live.started > 0.15) for (const p of detector.partials(buffer, live.hz)) {
      const db = 20 * Math.log10(p.amp + 1e-9), o = parts[p.k - 1];
      if (!o) parts[p.k - 1] = { k: p.k, db, cents: p.cents, heard: p.heard ? 1 : 0 };
      else { o.db += (db - o.db) * 0.2; o.heard += ((p.heard ? 1 : 0) - o.heard) * 0.15; if (p.heard) o.cents += (p.cents - o.cents) * 0.12; }
    }
  } else if (!document.body.classList.contains('live')) parts.length = 0;
  const n = 12, cw = w / n, base = h - 34;
  const top = Math.max(-90, ...parts.map((p) => p.db));
  g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  for (let i = 0; i < n; i++) {
    const p = parts[i], cx = (i + 0.5) * cw, ok = p && p.heard > 0.5;
    const bh = ok ? Math.max(4, (1 - Math.min(1, (top - p.db) / 60)) * (base - 4)) : 4;
    g.fillStyle = ok ? (i === 0 ? css.you : css.ink) : css.line;
    g.beginPath(); g.roundRect(cx - cw * 0.32, base - bh, cw * 0.64, bh, 1); g.fill();
    g.fillStyle = css.ink;
    g.font = font(13, 800); g.fillText(i + 1, cx, h - 19);
    g.font = font(11, 600);
    if (ok) g.fillText(i === 0 ? '0' : signed(p.cents, Math.abs(p.cents) < 9.95 ? 1 : 0), cx, h - 4);
  }
  setHTML($('panel-note'), parts.length ? 'Overtones and their cents from pure' : 'Overtone strength, and cents from pure');
}

/* ---------- intervals view ---------- */

const rootHz = () => (capturedRoot ? capturedRoot : scale.hz(scale.fromMidi(state.rootMidi)));
const LABELS = new Set(['1/1', '9/8', '6/5', '5/4', '4/3', '7/5', '3/2', '8/5', '5/3', '7/4', '15/8']);
const ratioLabel = (r) => `${r.a}/${r.b}`;

/** A point on a dial of radius r, starting at the top; turn 1 is a full circle. */
const onDial = (turn, r) => [r * Math.sin(turn * 2 * Math.PI), -r * Math.cos(turn * 2 * Math.PI)].map((v) => Number(v.toFixed(3)));

const DIAL = 80;
function buildOctave() {
  const line = (turn, r1, r2) => `M${onDial(turn, r1).join(' ')}L${onDial(turn, r2).join(' ')}`;
  const semis = Array.from({ length: 12 }, (_, i) => line(i / 12, DIAL - 6, DIAL - 10)).join('');
  // The octave lands back on the unison at the top.
  const dots = RATIOS.filter((r) => r.b !== 1 || r.a === 1).map((r) => {
    const [x, y] = onDial(r.cents / 1200, DIAL), size = Math.max(1.5, 5.5 - 0.5 * Math.log2(r.a * r.b));
    const [lx, ly] = onDial(r.cents / 1200, DIAL + 13);
    return `<circle class="dot" data-r="${ratioLabel(r)}" cx="${x}" cy="${y}" r="${size.toFixed(2)}"/>`
      + (LABELS.has(ratioLabel(r)) ? `<text x="${lx}" y="${ly}">${ratioLabel(r)}</text>` : '');
  }).join('');
  $('octave').innerHTML = `<svg viewBox="-100 -100 200 200" aria-hidden="true"><circle class="ring" r="${DIAL}"/><path class="semi" d="${semis}"/><path class="swept" id="swept"/>${dots}<circle class="me" id="me" r="6" visibility="hidden"/></svg>`;
}
/** Fill the arc from the root to where you are. */
function sweep(cents) {
  $('me').setAttribute('visibility', cents === null ? 'hidden' : 'visible');
  if (cents === null) { $('swept').setAttribute('d', ''); return; }
  const turn = cents / 1200, [x, y] = onDial(turn, DIAL), [hx, hy] = onDial(turn / 2, DIAL), way = turn < 0 ? 0 : 1;
  $('me').setAttribute('cx', x); $('me').setAttribute('cy', y);
  $('swept').setAttribute('d', `M0 ${-DIAL}A${DIAL} ${DIAL} 0 0 ${way} ${hx} ${hy}A${DIAL} ${DIAL} 0 0 ${way} ${x} ${y}`);
}

let nextInterval = 0;
function renderIntervals(force) {
  if (state.tab !== 'intervals') return;
  const now = performance.now() / 1000;
  const showing = live.hz > 0 && (live.active || now - live.lastHeard < 6) && live.index !== null;
  $('root-capture').disabled = !live.active && !!mic;
  setHTML($('root-capture'), mic ? 'Use the note I’m playing' : 'Turn on microphone');
  if (!showing) {
    sweep(null);
    if (force || $('iv-name')._html !== 'Play against the root') {
      setHTML($('iv-name'), 'Play against the root');
      setHTML($('iv-cents'), '');
      setHTML($('ratios'), [[5, 4], [4, 3], [3, 2]].map(([a, b]) => { const r = RATIOS.find((x) => x.a === a && x.b === b); return `<li><b>${a}/${b}</b><span>${r.name}</span><span>${r.cents.toFixed(1)} ¢</span></li>`; }).join(''));
      setHTML($('compare'), compareHTML(null));
      $('octave').querySelectorAll('.hit').forEach((d) => d.classList.remove('hit'));
    }
    return;
  }
  const d = describeInterval(rootHz(), live.hz);
  sweep(d.cents);
  if (!force && now < nextInterval) return;
  nextInterval = now + 0.12;
  setHTML($('iv-name'), d.name);
  const oct = d.octaves ? `, ${Math.abs(d.octaves)} octave${Math.abs(d.octaves) > 1 ? 's' : ''} ${d.octaves > 0 ? 'up' : 'down'}` : '';
  setHTML($('iv-cents'), `${d.cents.toFixed(1).replace(/^-(0\.0)$/, '$1').replace('-', '−')}<small>cents${oct}</small>`);
  setHTML($('ratios'), d.near.map((r) => `<li><b>${ratioLabel(r)}</b><span>${r.name}</span><span class="${Math.abs(r.off) <= state.tolerance ? 'ok' : ''}">${Math.abs(r.off) <= state.tolerance ? 'on it' : signed(r.off) + ' ¢'}</span></li>`).join(''));
  const best = d.near[0].a === 2 && d.near[0].b === 1 ? '1/1' : ratioLabel(d.near[0]);
  $('octave').querySelectorAll('.dot').forEach((dot) => dot.classList.toggle('hit', dot.dataset.r === best));
  setHTML($('compare'), compareHTML(d));
}
function compareHTML(d) {
  const cols = [['Equal', d && d.semis * 100], ['Pythagorean', d && d.pythagorean]];
  if (state.temperament !== 'equal' && state.temperament !== 'pyth') {
    let mine = null;
    if (d) {
      const a = scale.hz(scale.nearest(rootHz()).index), b = scale.hz(scale.nearest(live.hz).index);
      mine = centsBetween(a, b) - d.octaves * 1200;
    }
    cols.push([esc(scale.short), mine]);
  } else {
    cols.push(['Pure', d && (d.semis === 12 ? 1200 : ratioCents(PURE[d.semis]))]);
  }
  return cols.map(([n, c]) => `<span><small>${n}</small><b>${c === null ? '–' : c.toFixed(1)}</b><small>${d ? signed(d.cents - c) : 'cents'}</small></span>`).join('');
}
const PURE = [[1, 1], [16, 15], [9, 8], [6, 5], [5, 4], [4, 3], [45, 32], [3, 2], [8, 5], [5, 3], [9, 5], [15, 8]];

function renderRoot() {
  const hz = rootHz();
  const near = scale.nearest(hz);
  setHTML($('root-name'), `<span>${noteHTML(scale.note(near.index))}</span><span>${capturedRoot ? `${signed(near.cents)} ¢, ` : ''}${hzText(hz)} Hz</span>`);
  buildPads($('root-pads'), capturedRoot ? null : mod(state.rootMidi, 12), (pc) => {
    capturedRoot = null; state.rootMidi = 48 + pc; save(); renderRoot(); renderIntervals(true);
  });
}

function buildPads(el, selected, pick) {
  el.replaceChildren(...Array.from({ length: 12 }, (_, pc) => {
    // Pads are in written pitch order for the player's instrument.
    const shift = scale.shift.semis;
    const sounding = mod(pc - shift, 12);
    const n = scale.note(scale.fromMidi(60 + sounding));
    const b = document.createElement('button');
    b.innerHTML = noteHTML(n, { octave: false });
    b.setAttribute('aria-label', noteText(n, { octave: false }));
    b.setAttribute('aria-pressed', selected === sounding);
    b.onclick = () => pick(sounding);
    return b;
  }));
}

/* ---------- drone view ---------- */

const STACK = [
  ['m2', 'Minor 2nd', 1, 16, 15], ['M2', 'Major 2nd', 2, 9, 8], ['m3', 'Minor 3rd', 3, 6, 5],
  ['M3', 'Major 3rd', 4, 5, 4], ['P4', '4th', 5, 4, 3], ['TT', 'Tritone', 6, 45, 32],
  ['P5', '5th', 7, 3, 2], ['m6', 'Minor 6th', 8, 8, 5], ['M6', 'Major 6th', 9, 5, 3],
  ['h7', 'Harmonic 7th', 10, 7, 4], ['m7', 'Minor 7th', 10, 9, 5], ['M7', 'Major 7th', 11, 15, 8],
  ['P-4', '4th below', -5, 3, 4], ['P-8', 'Octave below', -12, 1, 2], ['P8', 'Octave above', 12, 2, 1],
].map(([id, name, semis, a, b]) => ({ id, name, semis, a, b }));

const droneRoot = () => scale.hz(scale.fromMidi(state.droneMidi));
const stackHz = (s) => (state.droneTuning === 'pure' ? (droneRoot() * s.a) / s.b : scale.hz(scale.fromMidi(state.droneMidi + s.semis)));
function pushDrone() {
  const tones = new Map([['root', droneRoot()]]);
  for (const s of STACK) if (state.stack.includes(s.id)) tones.set(s.id, stackHz(s));
  drone.set(tones, state.voice);
}
function toggleDrone() {
  if (drone.playing) { drone.stop(); pausedForDrone = false; }
  else {
    // Letting go of the microphone is what gives an iPhone its main speaker back.
    if (IPHONE && mic) { stopMic(); pausedForDrone = true; }
    if (!mic && !starting) session('playback');
    sound();
  }
  keepAwake();
  renderDrone();
}

function renderHint() {
  const text = !drone.playing ? ''
    : mic ? 'Wear headphones to tune against the drone, or the microphone will hear it too.'
      : pausedForDrone ? 'Microphone off so the main speaker can play. With headphones, turn it back on.' : '';
  setHTML($('drone-hint'), text);
  $('drone-hint').hidden = !text;
}

const WAVES = 10;
$('waves').innerHTML = Array.from({ length: WAVES }, (_, i) => `<circle r="${47 + i * 4.8}"/><circle class="lit" r="${47 + i * 4.8}"/>`).join('');
function renderVolume() {
  $('level').textContent = (state.volume * 100).toFixed(0);
  $('waves').querySelectorAll('.lit').forEach((ring, i) => { ring.style.opacity = Math.max(0, Math.min(1, state.volume * WAVES - i)) * (1 - i * 0.05); });
  $('memo').parentElement.parentElement.classList.toggle('running', !!drone.playing);
}
function renderDrone() {
  const idx = scale.fromMidi(state.droneMidi);
  const n = scale.note(idx);
  setHTML($('play-note'), noteHTML(n));
  setHTML($('play-word'), drone.playing ? 'Stop' : 'Play');
  $('play').setAttribute('aria-pressed', !!drone.playing);
  $('play').setAttribute('aria-label', `${drone.playing ? 'Stop' : 'Play'} ${noteText(n)} drone`);
  $('droning').hidden = !drone.playing;
  renderVolume();
  const tones = [['Root', 0], ...STACK.filter((s) => state.stack.includes(s.id)).map((s) => [s.name, s])].map(([name, s]) => [name, s ? stackHz(s) : droneRoot()]).sort((x, y) => y[1] - x[1]);
  $('memo').className = tones.length > 5 ? 'many' : '';
  setHTML($('memo'), tones.map(([name, hz]) => `<li>${noteHTML(scale.note(scale.nearest(hz).index))}<span>${hzText(hz)}</span><small>${name}</small></li>`).join(''));
  setHTML($('oct'), `Octave ${n.octave}`);
  $('volume').value = state.volume;
  const pc = mod(state.droneMidi, 12);
  buildPads($('drone-pads'), pc, (p) => { state.droneMidi += p - pc; save(); pushDrone(); renderDrone(); });
  segment($('voices'), VOICES.map((v) => [v.id, v.name]), state.voice, (v) => { state.voice = v; save(); pushDrone(); renderDrone(); });
  segment($('drone-tuning'), [['pure', 'Pure'], ['scale', 'My tuning']], state.droneTuning, (v) => { state.droneTuning = v; save(); pushDrone(); renderDrone(); });
  $('stack').replaceChildren(...STACK.map((s) => {
    const b = document.createElement('button');
    const on = state.stack.includes(s.id);
    const beats = beatRate(droneRoot(), stackHz(s), [s.a, s.b]);
    const info = state.droneTuning === 'pure' ? `${s.a}/${s.b}` : s.a > 16 ? `${Math.abs(centsBetween(droneRoot(), stackHz(s))).toFixed(1)} ¢` : beats < 0.05 ? 'no beats' : `beats ${beats.toFixed(1)} Hz`;
    b.innerHTML = `${s.name}<small>${info}</small>`;
    b.setAttribute('aria-pressed', on);
    b.onclick = () => { state.stack = on ? state.stack.filter((x) => x !== s.id) : [...state.stack, s.id]; save(); pushDrone(); renderDrone(); };
    return b;
  }));
  renderHint();
}

function segment(el, items, selected, pick) {
  el.replaceChildren(...items.map(([id, label]) => {
    const b = document.createElement('button');
    b.innerHTML = label;
    b.setAttribute('aria-pressed', id === selected);
    b.onclick = () => pick(id);
    return b;
  }));
}

/* ---------- metronome view ---------- */

// Notes drawn as [stems, beams, tuplet number].
const RHYTHMS = [
  [1, 'Beats', 1, 0, ''], [2, 'Halves', 2, 1, ''], [3, 'Triplets', 3, 1, '3'], ['swing', 'Swing', 2, 0, '3'], [4, 'Quarters', 4, 2, ''], [5, 'Quintuplets', 5, 2, '5'],
];
function rhythmSVG(stems, beams, tuplet, swing) {
  const gap = stems > 3 ? 8 : 11, w = (stems - 1) * gap + 10, x = (i) => 3.5 + i * gap;
  let out = '';
  for (let i = 0; i < stems; i++) out += `<ellipse cx="${x(i)}" cy="27" rx="3.400" ry="2.500" transform="rotate(-20 ${x(i)} 27)" fill="currentColor"/><path d="M${x(i) + 2.8} 26V11"/>`;
  for (let b = 0; b < beams; b++) out += `<path d="M${x(0) + 2.8} ${12 + b * 4}H${x(stems - 1) + 2.8}" stroke-width="2.400"/>`;
  if (swing) out += `<path d="M${x(1) + 2.8} 11c0 3.500 4 4 3.300 8.500"/>`;
  if (tuplet) out += `<text x="${(x(0) + x(stems - 1)) / 2 + 2.8}" y="7.500" text-anchor="middle">${tuplet}</text>`;
  return `<svg viewBox="0 0 ${w + (swing ? 3 : 0)} 31" aria-hidden="true">${out}</svg>`;
}

const LEVELS = ['silent', 'soft', 'normal', 'strong'];
let tempoBefore = null; // where a speeding-up run began
let bar = 0, metroStart = 0;

const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
function groupOptions() {
  return [{ name: 'Even', accents: plainAccents(state.beats) },
    ...(state.beats >= 4 ? groupings(state.beats).map((g) => ({ name: g.join('+'), accents: groupAccents(g) })) : [])];
}
const step = (list, at, by) => list[mod(at + by, list.length)];

// Each option is a label, its current value and what the two buttons do.
const OPTIONS = [
  ['Beats in a bar', () => String(state.beats), (by) => {
    const wasGrouped = groupOptions().findIndex((o) => same(o.accents, state.accents)) !== 0;
    state.beats = Math.min(12, Math.max(1, state.beats + by));
    state.accents = wasGrouped && groupOptions()[1] ? groupOptions()[1].accents : plainAccents(state.beats);
  }],
  ['Grouping', () => groupOptions().find((o) => same(o.accents, state.accents))?.name || 'Your own', (by) => {
    const all = groupOptions(), at = all.findIndex((o) => same(o.accents, state.accents));
    state.accents = at < 0 ? all[0].accents : step(all, at, by).accents;
  }],
  ['Cross-rhythm', () => (state.against ? `${state.against} over ${state.beats}` : 'Off'), (by) => {
    const all = [0, ...Array.from({ length: 11 }, (_, i) => i + 2)].filter((n) => n !== state.beats);
    state.against = step(all, Math.max(0, all.indexOf(state.against)), by);
  }],
  ['Quiet bars', () => { const q = QUIETS[state.quiet]; return q.quiet ? `${q.quiet} in every ${q.of}` : 'Off'; }, (by) => { state.quiet = mod(state.quiet + by, QUIETS.length); }],
  ['Speed up', () => { const r = RAMPS[state.ramp]; return r.add ? `+${r.add} per ${r.bars} bars` : 'Off'; }, (by) => { state.ramp = mod(state.ramp + by, RAMPS.length); }],
  ['Sound', () => CLICKS.find((c) => c.id === state.click).name, (by) => { state.click = step(CLICKS, CLICKS.findIndex((c) => c.id === state.click), by).id; }],
];

function setBpm(v) {
  if (Number.isFinite(v)) { state.bpm = Math.round(Math.min(MAX_BPM, Math.max(MIN_BPM, v))); tempoBefore = null; save(); }
  renderTempo();
}
function renderTempo() {
  if (document.activeElement !== $('bpm')) $('bpm').value = state.bpm;
  $('tempo').value = state.bpm;
  setHTML($('mark'), metro.playing && bar ? `${tempoMark(state.bpm)}, bar ${bar}` : tempoMark(state.bpm));
  setHTML($('beat-ms'), `${Math.round(60000 / state.bpm)} ms`);
}
function buildMetro() {
  $('metro-options').replaceChildren(...OPTIONS.map(([label, , change]) => {
    const d = document.createElement('div');
    d.innerHTML = `<button aria-label="${label}, previous">‹</button><p role="status"><small>${label}</small><b></b></p><button aria-label="${label}, next">›</button>`;
    const go = (by) => () => { change(by); save(); renderMetro(); };
    d.children[0].onclick = go(-1);
    d.children[2].onclick = go(1);
    return d;
  }));
  segment($('subs'), RHYTHMS.map(([id, , ...draw]) => [id, rhythmSVG(...draw, id === 'swing')]), state.sub, () => {});
  [...$('subs').children].forEach((b, i) => {
    b.setAttribute('aria-label', RHYTHMS[i][1]);
    b.onclick = () => { state.sub = RHYTHMS[i][0]; save(); renderMetro(); };
  });
}
const place = (el, turn) => { const [x, y] = onDial(turn, 1); el.style.setProperty('--x', x); el.style.setProperty('--y', y); };
/** The polygon that joins n even beats around the bar. */
const INNER = 76; // the second pulse sits just inside the bar
const shape = (n, r, cls) => (n > 1 ? `<path class="shape ${cls}" d="M${Array.from({ length: n }, (_, i) => onDial(i / n, r).join(' ')).join('L')}Z"/>` : '');
let hand = null;
/** Turn the hand from one beat to the next in the time that beat lasts. */
function turnHand(beat) {
  const at = 360 / state.beats;
  hand?.cancel();
  hand = $('hand').animate([{ transform: `rotate(${beat * at}deg)` }, { transform: `rotate(${(beat + 1) * at}deg)` }], { duration: 60000 / state.bpm, fill: 'forwards' });
}
function renderMetro() {
  if (state.against === state.beats) state.against = 0;
  $('beats').replaceChildren(...state.accents.map((level, i) => {
    const b = document.createElement('button');
    b.dataset.level = level;
    b.innerHTML = `<i></i><span>${i + 1}</span>`;
    place(b, i / state.beats);
    b.setAttribute('aria-label', `Beat ${i + 1}, ${LEVELS[level]}`);
    b.onclick = () => { state.accents = state.accents.map((v, k) => (k === i ? mod(v - 1, 4) : v)); save(); renderMetro(); };
    return b;
  }));
  $('cross').hidden = !state.against;
  setHTML($('cross'), Array.from({ length: state.against }, (_, k) => { const [x, y] = onDial(k / state.against, INNER / 100); return `<i style="--x:${x};--y:${y}"></i>`; }).join(''));
  setHTML($('shapes'), shape(state.beats, 100, '') + shape(state.against, INNER, 'cross'));
  $('metro-top').classList.toggle('playing', metro.playing);
  [...$('metro-options').children].forEach((d, i) => setHTML(d.querySelector('b'), OPTIONS[i][1]()));
  [...$('subs').children].forEach((b, i) => b.setAttribute('aria-pressed', RHYTHMS[i][0] === state.sub));
  $('metro-play').setAttribute('aria-pressed', metro.playing);
  setHTML($('metro-play'), metro.playing ? 'Stop' : 'Start');
  $('ticking').hidden = !metro.playing;
  renderTempo();
}
function toggleMetro() {
  if (metro.playing) {
    metro.stop();
    if (tempoBefore !== null) { state.bpm = tempoBefore; tempoBefore = null; save(); }
    if (!mic && !starting && !sounding()) session('auto');
  } else {
    if (IPHONE && mic) { stopMic(); showTip('clickspeaker'); }
    if (!mic && !starting) session('playback');
    bar = 0; metroStart = performance.now();
    tempoBefore = state.ramp ? state.bpm : null;
    metro.start(clickContext(), IPHONE && !!mic);
  }
  keepAwake();
  renderMetro();
}
function showBeats() {
  const secs = Math.floor((performance.now() - metroStart) / 1000);
  setHTML($('elapsed'), `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`);
  for (const h of metro.heard()) {
    if (h.beat === 0) { bar++; renderTempo(); }
    if (state.tab !== 'metronome') continue;
    if (h.cross !== undefined) { pulse($('cross').children[h.cross]); continue; }
    turnHand(h.beat);
    $('metro-top').classList.toggle('quiet', h.silent);
    [...$('beats').children].forEach((b, i) => b.classList.toggle('on', i === h.beat && !h.silent));
  }
}
function pulse(el) { el?.animate?.([{ transform: 'scale(1.9)' }, { transform: 'scale(1)' }], { duration: 220, easing: 'ease-out' }); }

const taps = [];
/** Run now, then repeat while held down. */
function holdable(el, act) {
  let timer;
  const stop = () => clearTimeout(timer);
  el.addEventListener('pointerdown', () => { act(); const again = () => { act(); timer = setTimeout(again, 60); }; stop(); timer = setTimeout(again, 450); });
  for (const e of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(e, stop);
  el.addEventListener('click', (e) => { if (e.detail === 0) act(); }); // keyboard
}

/* ---------- loudness view ---------- */

const today = () => new Date().toDateString();
let dose = { day: today(), used: 0 }, doseSaved = 0;
try { const d = JSON.parse(localStorage.getItem('comma-dose')); if (d?.day === dose.day && d.used >= 0) dose = d; } catch { /* start fresh */ }
function saveDose() { try { localStorage.setItem('comma-dose', JSON.stringify(dose)); } catch { /* private mode */ } }

const weightedBuffer = new Float32Array(16384);
/** Measure the sound since the last frame. Runs on every screen, so a whole practice counts. */
function measureLoudness(now) {
  if (!mic.ok || mic.ctx.state !== 'running') { mic.heardAt = 0; return; }
  if (!mic.heardAt) { mic.heardAt = now + 0.5; return; } // let the microphone settle
  const dt = now - mic.heardAt;
  if (dt <= 0) return;
  mic.heardAt = now;
  mic.weighted.getFloatTimeDomainData(weightedBuffer);
  const from = Math.max(0, 16384 - Math.ceil(dt * mic.ctx.sampleRate));
  let peak = 0;
  for (let i = from; i < 16384; i++) peak = Math.max(peak, Math.abs(buffer[i]));
  mic.meter.add(weightedBuffer.subarray(from), Math.min(1, dt), peak);
  if (dose.day !== today()) dose = { day: today(), used: 0 };
  dose.used += doseOf(mic.meter.level, Math.min(1, dt));
  if (now - doseSaved > 5) { doseSaved = now; saveDose(); }
}

const RINGS = Array.from({ length: 12 }, (_, i) => 30 + i * 10); // one ring for every 10 dB
function buildLoudness() {
  $('loud-rings').innerHTML = RINGS.map((db, i) => `<circle r="${59 + i * 3.6}"/><circle class="lit ${zone(db)}" r="${59 + i * 3.6}"/>`).join('');
  $('sounds').innerHTML = SOUNDS.map(({ db, name }) => `<li class="${zone(db)}"><b>${db}</b><span>${name}</span><span>${timeText(safeSeconds(db))}</span></li>`).join('');
}
const ADVICE = { safe: 'Safe for any time', fine: 'Fine for hours', high: 'Wear ear protection', danger: 'Protect your ears or leave' };
const clock = (secs) => `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`;
/** 0.0000016 as 1.6 × 10⁻⁶ */
function powerHTML(v) {
  const e = Math.floor(Math.log10(v));
  return `${(v / 10 ** e).toFixed(1)} × 10<sup>${String(e).replace('-', '−')}</sup>`;
}
const times = (v) => `${v >= 10 ? Math.round(v).toLocaleString('en-US') : v >= 0.1 ? v.toFixed(1) : v.toPrecision(1)}×`;

let nextLoud = 0;
function renderLoudness(now, force) {
  if (state.tab !== 'loudness') return;
  const meter = mic?.ok && mic.meter.slow !== null ? mic.meter : null;
  const quick = meter ? meter.quick : 0;
  $('loud-rings').querySelectorAll('.lit').forEach((ring, i) => { ring.style.opacity = Math.max(0, Math.min(1, (quick - RINGS[i]) / 10 + 1)); });
  if (!force && now < nextLoud) return;
  nextLoud = now + 0.25;

  const db = meter ? Math.max(0, Math.round(meter.level)) : null;
  // Past this the microphone itself is overloaded, so the real level is at least what it shows.
  const over = !!meter?.clipped;
  const z = over ? 'danger' : db === null ? '' : zone(db);
  $('loud-top').parentElement.dataset.zone = z;
  $('loud-main').classList.toggle('words', !meter);
  setHTML($('loud-db'), meter ? `${over ? '<i>over</i>' : ''}${db}<small>dB(A)</small>` : idleWords() || 'Listening');
  setHTML($('loud-avg'), meter ? `${Math.round(meter.average)} dB` : '–');
  setHTML($('loud-max'), meter ? `${Math.round(meter.max)} dB` : '–');
  setHTML($('loud-time'), meter ? clock(meter.seconds) : '–');
  setHTML($('loud-dose'), `${dose.used > 0 && dose.used < 0.01 ? '&lt;1' : Math.floor(dose.used * 100)}% used`);

  const near = db === null ? null : nearestSound(db);
  [...$('sounds').children].forEach((li, i) => li.classList.toggle('near', SOUNDS[i] === near));
  setHTML($('loud-near'), near ? `Closest to you: ${near.name.toLowerCase()}` : 'Everyday sounds, in dB(A)');
  renderSums(db ?? LIMIT, db !== null);

  if (db === null) {
    setHTML($('loud-stay'), ''); setHTML($('loud-stay-l'), '');
    setHTML($('loud-advice'), idleNote() || 'See how loud it is, and how long you can stay');
    return;
  }
  const left = safeSeconds(db) * Math.max(0, 1 - dose.used), limited = safeSeconds(db) < 86400;
  setHTML($('loud-stay'), over ? 'Move away' : limited && dose.used >= 1 ? 'None left' : limited ? timeText(left) : 'All day');
  setHTML($('loud-stay-l'), over ? 'too loud to measure' : limited ? (dose.used >= 0.01 ? 'left today at this level' : 'a day at this level') : 'at this level');
  const other = IPHONE && mic.label && !/iphone/i.test(mic.label);
  setHTML($('loud-advice'), other ? 'Disconnect your headset to measure' : limited && dose.used >= 1 ? 'Rest your ears today' : ADVICE[z]);
}
function renderSums(db, now) {
  setHTML($('loud-at'), now ? `The numbers behind ${db} dB(A)` : `For example, at ${db} dB(A)`);
  setHTML($('sums'), [
    ['Sound pressure, <i>p</i>', `${pascals(db) < 0.001 ? powerHTML(pascals(db)) : pascals(db).toPrecision(2)} Pa`],
    ['Level = 20 log<sub>10</sub>(<i>p</i> ÷ 20 µPa)', `${db} dB`],
    ['Intensity', `${powerHTML(intensity(db))} W/m<sup>2</sup>`],
    ['Energy, next to conversation at 60 dB', times(10 ** ((db - 60) / 10))],
    ['How loud it seems next to conversation', times(2 ** ((db - 60) / 10))],
    [`Safe time = 8 h ÷ 2<sup>(${db} − 85) ÷ 3</sup>`, timeText(safeSeconds(db))],
    ['3 dB more', '2× the energy, half the time'],
    ['10 dB more', '10× the energy, seems 2× as loud'],
  ].map(([a, b]) => `<li><span>${a}</span><b>${b}</b></li>`).join(''));
}
function showLoudPanel(panel) {
  state.loudPanel = panel; save();
  for (const b of $('loud-panels').children) b.setAttribute('aria-selected', b.dataset.panel === panel);
  for (const p of ['life', 'math']) $(`loud-${p}`).classList.toggle('away', p !== panel);
}

/* ---------- setup sheet ---------- */

let scalaError = '';
function apply(patch) {
  Object.assign(state, patch);
  save(); rebuild(); renderAll(); buildSheet();
}
function buildSheet() {
  const body = $('sheet-body');
  const keep = body.scrollTop;
  const field = (title, ...kids) => {
    const f = document.createElement('fieldset');
    f.innerHTML = `<legend>${title}</legend>`;
    f.append(...kids.filter(Boolean));
    return f;
  };
  const chips = (key, items, cls = '') => {
    const d = document.createElement('div');
    d.className = `chips ${cls}`;
    for (const [value, label] of items) {
      const b = document.createElement('button');
      b.innerHTML = label;
      b.setAttribute('aria-pressed', state[key] === value);
      b.onclick = () => apply({ [key]: value });
      d.append(b);
    }
    return d;
  };
  const para = (text, cls = '') => { const p = document.createElement('p'); p.textContent = text; p.className = cls; return p; };

  const a4 = document.createElement('div');
  a4.className = 'a4';
  a4.innerHTML = `<button aria-label="Lower A4">−</button><input inputmode="decimal" aria-label="A4 in hertz" value="${state.a4}"><button aria-label="Raise A4">+</button>`;
  const setA4 = (v) => { if (Number.isFinite(v)) apply({ a4: Math.round(Math.min(480, Math.max(380, v)) * 10) / 10 }); else buildSheet(); };
  a4.children[0].onclick = () => setA4(state.a4 - 1);
  a4.children[2].onclick = () => setA4(state.a4 + 1);
  a4.children[1].onchange = (e) => setA4(parseFloat(e.target.value.replace(',', '.')));

  const temps = chips('temperament', [...TEMPERAMENTS.map((t) => [t.id, t.name]), ...(state.scala ? [['scala', esc(state.scala.name)]] : [])]);
  const imp = document.createElement('button');
  imp.textContent = state.scala ? 'Import another .scl' : 'Import .scl';
  imp.onclick = () => file.click();
  const file = Object.assign(document.createElement('input'), { type: 'file', hidden: true });
  file.onchange = async () => {
    try { const s = parseScala(await file.files[0].text()); scalaError = ''; apply({ scala: s, temperament: 'scala' }); }
    catch (e) { scalaError = e.message; buildSheet(); }
  };
  temps.append(imp, file);

  let custom = null;
  if (state.instrument === 'custom') {
    custom = document.createElement('div');
    custom.innerHTML = `<input class="text" autocapitalize="characters" autocomplete="off" aria-label="Your strings, low to high" value="${esc(state.custom)}"><p></p>`;
    const msg = custom.querySelector('p');
    msg.textContent = 'Sounding pitches with octaves, for example D2 A2 D3 F#3.';
    custom.querySelector('input').onchange = (e) => {
      if (parseStrings(e.target.value)) apply({ custom: e.target.value });
      else { msg.textContent = 'Write each string as a note and octave, like D2 or F#3, with spaces between (up to 12).'; msg.className = 'bad'; }
    };
  }

  const tonicUsed = scale.kind !== 'edo' && (state.temperament !== 'equal' || state.spelling === 'key');
  body.replaceChildren(
    field('A4 reference, Hz', a4, chips('a4', [415, 430, 440, 442, 443, 466].map((v) => [v, v]), 'even')),
    field('Temperament', temps, scalaError && para(scalaError, 'bad')),
    tonicUsed && field('Key or tonic', chips('tonic', Array.from({ length: 12 }, (_, pc) => [pc, noteHTML(new Scale({ tonic: pc }).pitchClass(pc), { octave: false })])),
      para(state.temperament === 'equal' ? 'Sets how notes are spelled.' : 'The temperament is built on this note. A4 stays at your reference.')),
    field('Written for', chips('transpose', TRANSPOSITIONS.map((t) => [t.id, `${t.name.replace('♭', `<span class="nt">${glyph('flat')}</span>`)}${t.hint ? ` <small>${t.hint}</small>` : ''}`]))),
    field('Instrument', chips('instrument', INSTRUMENTS.map((i) => [i.id, i.name])), custom),
    field('Spelling', chips('spelling', [['key', 'By key'], ['sharp', 'Sharps'], ['flat', 'Flats']])),
    field('Note names', chips('naming', [['english', 'C D E'], ['german', 'C D E H'], ['solfege', 'Do Re Mi']])),
    field('Counts as in tune within', chips('tolerance', [1, 2, 3, 5, 10].map((v) => [v, `${v} ¢`]))),
    field('Response', chips('response', [['quick', 'Quick'], ['normal', 'Normal'], ['steady', 'Steady']])),
    field('Look', chips('theme', [['sunny', 'Light'], ['stage', 'Dark']]))
  );
  body.querySelectorAll('.chips [aria-pressed=true] small').forEach((s) => { s.style.color = 'inherit'; });
  body.scrollTop = keep;
}

/* ---------- explanations ---------- */

const TIPS = {
  cents: () => 'Cents from the target note, 100 to a semitone. The blue circle sits to the left when you’re flat and to the right when you’re sharp. Each small mark is 5 cents.',
  hearing: () => 'The frequency you are playing right now, in vibrations per second.',
  target: () => `Where this note sits in ${scale.name} with A4 at ${state.a4} Hz.`,
  third: () => (state.transpose !== 'C' ? 'The note that actually sounds. The big note is what you read on the page.' : 'How far you are from plain equal temperament, whatever tuning you have chosen.'),
  panel: () => ({
    trace: 'Your pitch over time. The green band is in tune. Hold a note with vibrato to see its speed and full width from low to high.',
    strobe: 'Stripes drift right when you’re sharp and left when you’re flat. Each lower band moves twice as fast, so it shows smaller errors.',
    partials: 'Bars show how strong each overtone is. The number under each says how many cents it sits from an exact multiple of the first. Stiff strings stretch sharp.',
  }[state.panel]),
  ivcents: () => 'The exact size of the interval from the root to you, folded into one octave.',
  octave: () => 'Every dot is a pure ratio. Bigger dots are simpler ratios, which sound smoother. The arc runs from the root to you, and one full turn is an octave.',
  clickspeaker: () => 'The microphone is off so the click can use your main speaker. With headphones on, turn it back on at the top.',
  mark: () => 'The circle is one bar. Tap a beat to change its accent, from strong to silent. Cross-rhythm adds a second even pulse across the bar. Quiet bars go silent to test your inner pulse.',
  average: () => 'The average level since you turned the microphone on. Loud moments count for more, because they carry more energy.',
  loudest: () => 'The loudest level since you turned the microphone on.',
  dose: () => 'How much of a day’s safe sound you have used, from everything Comma heard today on any screen. It starts again at midnight.',
  listened: () => 'How long this measurement has run. Turn the microphone off and on to start again.',
  stay: () => 'From the US workplace limit (NIOSH): 85 dB for 8 hours a day, and half the time for every 3 dB more. Under 70 dB is safe around the clock. This is an estimate, so keep a margin.',
  compare: () => 'How wide the same interval is in each tuning, with your distance from it underneath.',
};
let tipTimer;
function showTip(key) {
  const t = $('tip');
  t.textContent = TIPS[key]();
  t.hidden = false;
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => { t.hidden = true; }, 6000);
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-tip]');
  if (b) showTip(b.dataset.tip); else if (!e.target.closest('#metro-play')) $('tip').hidden = true;
});

/* ---------- wiring ---------- */

function showTab(tab) {
  state.tab = tab; save();
  for (const b of $('tabs').children) { if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
  for (const t of ['tune', 'intervals', 'drone', 'metronome', 'loudness']) $(`view-${t}`).hidden = t !== tab;
  renderAll();
}
function showPanel(panel) {
  state.panel = panel; save(); noteDue = 0;
  for (const b of $('panels').children) b.setAttribute('aria-selected', b.dataset.panel === panel);
  canvas.setAttribute('aria-label', { trace: 'Pitch over time', strobe: 'Strobe tuner', partials: 'Overtone strengths' }[panel]);
}
function renderAll() {
  root.dataset.theme = state.theme;
  readColors();
  setHTML($('summary'), summaryHTML());
  buildPegs();
  renderIdle();
  renderRoot();
  pushDrone();
  renderDrone();
  renderMetro();
  renderIntervals(true);
}

$('tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) showTab(b.dataset.tab); };
$('panels').onclick = (e) => { const b = e.target.closest('button'); if (b) showPanel(b.dataset.panel); };
$('mic').onclick = () => (mic ? stopMic() : startMic());
$('loud-panels').onclick = (e) => { const b = e.target.closest('button'); if (b) showLoudPanel(b.dataset.panel); };
$('target').onclick = $('loud-main').onclick = () => {
  if (!mic) { startMic(); renderIdle(); } else if (!mic.ok) { mic.stuck = false; mic.rebuilds = 0; connectMic(); renderIdle(); }
};
$('play').onclick = toggleDrone;
$('oct-down').onclick = () => { if (state.droneMidi >= 36) { state.droneMidi -= 12; save(); pushDrone(); renderDrone(); } };
$('oct-up').onclick = () => { if (state.droneMidi < 72) { state.droneMidi += 12; save(); pushDrone(); renderDrone(); } };
$('volume').oninput = (e) => { state.volume = Number(e.target.value); save(); drone.setVolume(state.volume); renderVolume(); };
$('metro-play').onclick = toggleMetro;
holdable($('bpm-down'), () => setBpm(state.bpm - 1));
holdable($('bpm-up'), () => setBpm(state.bpm + 1));
$('tempo').oninput = (e) => setBpm(Number(e.target.value));
$('bpm').onchange = (e) => { const v = parseFloat(e.target.value.replace(',', '.')); e.target.blur(); setBpm(v); };
$('tap').addEventListener('pointerdown', (e) => {
  taps.push(e.timeStamp / 1000);
  if (taps.length > 12) taps.shift();
  const bpm = tapTempo(taps);
  if (bpm) setBpm(bpm);
});
$('root-capture').onclick = () => {
  if (!mic) return startMic();
  if (live.active) { capturedRoot = live.hz; renderRoot(); renderIntervals(true); }
};
$('setup').onclick = () => { buildSheet(); $('sheet').showModal(); $('sheet-body').scrollTop = 0; };
$('sheet-close').onclick = () => $('sheet').close();
$('sheet').onclick = (e) => { if (e.target === $('sheet')) $('sheet').close(); };

let themeColor = '';
function frame(ms) {
  const now = ms / 1000, dt = Math.min(0.1, now - lastFrame);
  lastFrame = now;
  if (mic) { listen(now, dt); measureLoudness(now); }
  if (metro.playing) showBeats();
  if (state.tab === 'tune') {
    renderTune(now);
    drawMeter(now, dt);
    ({ trace: drawTrace, strobe: drawStrobe, partials: drawPartials })[state.panel](now, dt);
  } else {
    document.body.classList.remove('intune');
    if (state.tab === 'intervals') renderIntervals();
    if (state.tab === 'loudness') renderLoudness(now);
  }
  const s = getComputedStyle(root).getPropertyValue('--bg').trim();
  if (s !== themeColor) { themeColor = s; document.querySelector('meta[name=theme-color]').content = s; }
  requestAnimationFrame(frame);
}

rebuild();
buildMetro();
buildOctave();
buildLoudness();
showLoudPanel(state.loudPanel);
showPanel(state.panel);
showTab(state.tab);
requestAnimationFrame(frame);
// iOS can leave the page scrolled after its keyboard closes, which lifts the bottom bar.
const settle = () => { if (!sideways.matches && !document.activeElement?.matches('input')) window.scrollTo(0, 0); };
document.addEventListener('focusout', () => setTimeout(settle, 100));
window.addEventListener('pageshow', settle);
const measure = () => { if (!document.activeElement?.matches('input')) root.style.setProperty('--inner', `${window.innerHeight}px`); };
measure();
for (const e of ['resize', 'pageshow', 'orientationchange']) window.addEventListener(e, measure);
document.addEventListener('focusout', () => setTimeout(measure, 100));

// The screens never scroll; only the setup sheet and sliders may move under a finger.
const sideways = matchMedia('(orientation: landscape) and (max-height: 500px)');
document.addEventListener('touchmove', (e) => {
  if (e.cancelable && !sideways.matches && !e.target.closest('.sheet-body, input')) e.preventDefault();
}, { passive: false });
window.addEventListener('scroll', () => { if (!sideways.matches) settle(); });
window.addEventListener('resize', settle);

// Pick up a new release straight away, unless the app is in use.
if (navigator.serviceWorker?.controller) {
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!mic && !starting && !sounding() && !$('sheet').open) location.reload(); });
}
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
