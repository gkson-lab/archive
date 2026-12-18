// Procedural audio: the blast arrives at the listener with the real shock-arrival delay.
export class Audio {
  ctx: AudioContext | null = null;
  enabled = true;
  private noise: AudioBuffer | null = null;
  private master: GainNode | null = null;
  private fire: { src: AudioBufferSourceNode; g: GainNode; f: BiquadFilterNode } | null = null;

  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain(); this.master.gain.value = 0.8;
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -18; comp.ratio.value = 6;
      this.master.connect(comp).connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 4;
      this.noise = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = this.noise.getChannelData(c);
        let b = 0;
        for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; b = 0.985 * b + 0.15 * w; d[i] = b * 0.6 + w * 0.15; }
      }
    } catch { this.ctx = null; }
  }

  /** Blast: intensity 0..1 (log of overpressure at the listener). */
  boom(intensity: number, big: boolean) {
    if (!this.enabled || !this.ctx || !this.noise || !this.master) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const I = Math.max(0.05, Math.min(1, intensity));
    // crack
    const s1 = ctx.createBufferSource(); s1.buffer = this.noise;
    const f1 = ctx.createBiquadFilter(); f1.type = 'lowpass'; f1.frequency.setValueAtTime(4000 * I + 600, now); f1.frequency.exponentialRampToValueAtTime(120, now + 1.5);
    const g1 = ctx.createGain(); g1.gain.setValueAtTime(0.0001, now); g1.gain.exponentialRampToValueAtTime(1.2 * I, now + 0.015); g1.gain.exponentialRampToValueAtTime(0.0001, now + (big ? 3 : 1.6));
    s1.connect(f1).connect(g1).connect(this.master); s1.start(now); s1.stop(now + 4);
    // rumble
    const s2 = ctx.createBufferSource(); s2.buffer = this.noise; s2.loop = true;
    const f2 = ctx.createBiquadFilter(); f2.type = 'lowpass'; f2.frequency.value = big ? 90 : 140; f2.Q.value = 0.8;
    const g2 = ctx.createGain(); const dur = big ? 14 : 6;
    g2.gain.setValueAtTime(0.0001, now); g2.gain.exponentialRampToValueAtTime(1.6 * I, now + 0.25); g2.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    s2.connect(f2).connect(g2).connect(this.master); s2.start(now); s2.stop(now + dur + 0.2);
    // sub thump
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(52, now); o.frequency.exponentialRampToValueAtTime(22, now + 1.6);
    const g3 = ctx.createGain(); g3.gain.setValueAtTime(0.0001, now); g3.gain.exponentialRampToValueAtTime(0.9 * I, now + 0.03); g3.gain.exponentialRampToValueAtTime(0.0001, now + 2.2);
    o.connect(g3).connect(this.master); o.start(now); o.stop(now + 2.5);
  }

  /** Continuous fire roar level 0..1 */
  setFire(level: number) {
    if (!this.ctx || !this.noise || !this.master) return;
    if (!this.fire) {
      const src = this.ctx.createBufferSource(); src.buffer = this.noise; src.loop = true;
      const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 300; f.Q.value = 0.5;
      const g = this.ctx.createGain(); g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master); src.start();
      this.fire = { src, g, f };
    }
    const v = this.enabled ? Math.min(0.5, level) : 0;
    this.fire.g.gain.setTargetAtTime(v, this.ctx.currentTime, 0.4);
  }
}
