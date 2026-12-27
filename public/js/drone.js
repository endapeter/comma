// Sustained reference tones. One oscillator per voice, all on a shared bus.

const spectrum = (amps) => (ctx) => ctx.createPeriodicWave(new Float32Array(amps.length + 1), Float32Array.from([0, ...amps]));

export const VOICES = [
  { id: 'warm', name: 'Warm', gain: 0.5, wave: spectrum([1, 0.55, 0.3, 0.2, 0.09, 0.07, 0.03, 0.04]) },
  { id: 'reed', name: 'Reed', gain: 0.3, wave: spectrum([1, 0.75, 0.8, 0.55, 0.5, 0.35, 0.3, 0.22, 0.18, 0.12, 0.1, 0.07]) },
  { id: 'pure', name: 'Pure', gain: 0.7, wave: spectrum([1]) },
];

/** Connect a sound source's last node to the speakers. With viaElement it goes through
 *  an <audio> element, which iPhones do not send to the earpiece while the microphone is on. */
export function routeOutput(owner, node, viaElement) {
  const { ctx } = owner;
  if (owner.element) { owner.element.pause(); owner.element.srcObject = null; }
  if (!viaElement) { node.connect(ctx.destination); return; }
  const out = ctx.createMediaStreamDestination();
  node.connect(out);
  owner.element ||= new Audio();
  owner.element.srcObject = out.stream;
  owner.element.play().catch(() => { if (owner.ctx === ctx) node.connect(ctx.destination); });
}

export class Drone {
  constructor() { this.voices = new Map(); }

  start(ctx, volume, viaElement = false) {
    if (this.ctx !== ctx) {
      this.ctx = ctx;
      this.voices.clear();
      this.bus = ctx.createGain();
      this.bus.gain.value = 0;
      const limit = ctx.createDynamicsCompressor();
      limit.threshold.value = -10;
      this.bus.connect(limit);
      routeOutput(this, limit, viaElement);
    }
    this.playing = true;
    this.setVolume(volume);
  }

  setVolume(v) {
    if (this.playing) this.bus.gain.setTargetAtTime(v * v, this.ctx.currentTime, 0.05);
  }

  /** tones: Map of key to frequency. Glides existing voices, adds and drops others. */
  set(tones, voiceId) {
    if (!this.playing) return;
    const { ctx } = this;
    const now = ctx.currentTime;
    const kind = VOICES.find((v) => v.id === voiceId) || VOICES[0];
    for (const [key, v] of this.voices) {
      if (tones.has(key) && v.kind === kind) continue;
      v.gain.gain.setTargetAtTime(0, now, 0.06);
      v.osc.stop(now + 0.5);
      this.voices.delete(key);
    }
    const level = kind.gain / Math.sqrt(tones.size) / 1.6;
    for (const [key, hz] of tones) {
      let v = this.voices.get(key);
      if (!v) {
        const osc = ctx.createOscillator();
        osc.setPeriodicWave(kind.wave(ctx));
        osc.frequency.value = hz;
        const gain = ctx.createGain();
        gain.gain.value = 0;
        osc.connect(gain).connect(this.bus);
        osc.start();
        v = { osc, gain, kind };
        this.voices.set(key, v);
      }
      v.osc.frequency.setTargetAtTime(hz, now, 0.02);
      v.gain.gain.setTargetAtTime(level, now, 0.08);
    }
  }

  stop() {
    if (!this.playing) return;
    this.set(new Map(), null);
    this.playing = false;
  }
}
