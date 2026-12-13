/**
 * 纯 Web Audio 实时合成音效（零音频文件）
 * 破风=白噪声扫频带通；金属=高频正弦泛音短衰减；掉落=五声音阶琶音
 */
export class AudioSynth {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private ambientTimer: number | null = null;
  enabled = true;

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);

    const len = this.ctx.sampleRate * 1.0;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
  }

  resume() {
    if (this.ctx && this.ctx.state === "suspended") void this.ctx.resume();
  }

  private now() { return this.ctx!.currentTime; }

  /* ---------------- 破风：噪声 + 带通扫频 ---------------- */
  slash(intensity = 1, pitch = 1) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx, t = this.now();
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 1;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 1.1;
    bp.frequency.setValueAtTime(1400 * pitch, t);
    bp.frequency.exponentialRampToValueAtTime(260 * pitch, t + 0.18);
    const g = ctx.createGain();
    const vol = 0.22 * intensity;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    src.connect(bp).connect(g).connect(this.master!);
    src.start(t);
    src.stop(t + 0.26);
  }

  /* ---------------- 命中：闷响 + 短噪声 ---------------- */
  hit(heavy = false) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx, t = this.now();
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    const f0 = heavy ? 110 : 180;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.4, t + 0.13);
    const g = ctx.createGain();
    g.gain.setValueAtTime(heavy ? 0.3 : 0.18, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    osc.connect(g).connect(this.master!);
    osc.start(t);
    osc.stop(t + 0.18);

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = heavy ? 1400 : 2400;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.16, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    src.connect(lp).connect(ng).connect(this.master!);
    src.start(t);
    src.stop(t + 0.1);
  }

  /* ---------------- 金属碰撞：两个高频短衰减 ---------------- */
  metal() {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx, t = this.now();
    [880, 1318, 1760].forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = i === 2 ? "sine" : "triangle";
      o.frequency.value = f * (0.98 + Math.random() * 0.04);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.11 / (i + 1), t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3 + i * 0.06);
      o.connect(g).connect(this.master!);
      o.start(t);
      o.stop(t + 0.42);
    });
  }

  /* ---------------- 轻功：上扬风声 ---------------- */
  dash() {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx, t = this.now();
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 2.2;
    bp.frequency.setValueAtTime(420, t);
    bp.frequency.exponentialRampToValueAtTime(1700, t + 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    src.connect(bp).connect(g).connect(this.master!);
    src.start(t);
    src.stop(t + 0.3);
  }

  /* ---------------- 绝学：低频轰鸣 + 上扬 ---------------- */
  ultimate(mode: "slash" | "blast" | "arrow" = "slash") {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx, t = this.now();
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    const base = mode === "blast" ? 70 : mode === "arrow" ? 220 : 120;
    o.frequency.setValueAtTime(base, t);
    o.frequency.exponentialRampToValueAtTime(base * (mode === "arrow" ? 3 : 0.6), t + 0.5);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(400, t);
    lp.frequency.exponentialRampToValueAtTime(2600, t + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.2, t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    o.connect(lp).connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + 0.75);
    this.slash(1.6, 0.7);
  }

  /* ---------------- 拾取：五声音阶琶音（古筝/编钟） ---------------- */
  pickup(rarity: number) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66];
    const notes = Math.min(3 + rarity * 2, 7);
    const gap = rarity >= 3 ? 0.075 : 0.09;
    for (let i = 0; i < notes; i++) {
      const t = this.now() + i * gap;
      const o = ctx.createOscillator();
      o.type = i % 2 ? "sine" : "triangle";
      o.frequency.value = scale[i % scale.length] * (rarity >= 4 ? 1 : 0.5) * (i > 4 ? 2 : 1);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.14, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      o.connect(g).connect(this.master!);
      o.start(t);
      o.stop(t + 1.0);
    }
    if (rarity >= 3) this.metal();
  }

  hurt() {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx, t = this.now();
    const o = ctx.createOscillator();
    o.type = "square";
    o.frequency.setValueAtTime(300, t);
    o.frequency.exponentialRampToValueAtTime(90, t + 0.2);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.16, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + 0.26);
  }

  roar() {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx, t = this.now();
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(48, t + 1.1);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 520;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.3, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.3);
    o.connect(lp).connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + 1.35);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 300;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.18, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
    src.connect(bp).connect(ng).connect(this.master!);
    src.start(t);
    src.stop(t + 1.0);
  }

  /** 极简江湖氛围：随机五声音阶拨弦 */
  startAmbient() {
    if (!this.ctx || this.ambientTimer !== null) return;
    const pent = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25];
    const pluck = () => {
      if (!this.ctx || !this.enabled) return;
      const ctx = this.ctx, t = this.now();
      const f = pent[Math.floor(Math.random() * pent.length)] * (Math.random() < 0.35 ? 2 : 1);
      const o = ctx.createOscillator();
      o.type = "triangle";
      o.frequency.value = f;
      const o2 = ctx.createOscillator();
      o2.type = "sine";
      o2.frequency.value = f * 2.01;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.045, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.9);
      o.connect(g); o2.connect(g); g.connect(this.master!);
      o.start(t); o2.start(t);
      o.stop(t + 2); o2.stop(t + 2);
    };
    this.ambientTimer = window.setInterval(() => {
      if (Math.random() < 0.72) pluck();
    }, 2400);
    pluck();
  }
}

export const audio = new AudioSynth();
