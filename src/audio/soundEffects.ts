// Procedural Web Audio API sound synthesizer for fighter jet flight simulator
class SoundEngine {
  private ctx: AudioContext | null = null;
  private isMuted: boolean = false;
  private engineOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private rumbleSource: AudioBufferSourceNode | null = null;
  private rumbleGain: GainNode | null = null;
  private stallOsc: OscillatorNode | null = null;
  private stallGain: GainNode | null = null;
  private initialized: boolean = false;

  public init() {
    if (this.initialized) return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      // Jet Turbine spool synthesizer (FM modulation or dual oscillator)
      this.engineOsc = this.ctx.createOscillator();
      this.engineOsc.type = 'sawtooth';
      this.engineOsc.frequency.setValueAtTime(120, this.ctx.currentTime);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(350, this.ctx.currentTime);
      filter.Q.setValueAtTime(3.0, this.ctx.currentTime);

      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.setValueAtTime(0.05, this.ctx.currentTime);

      this.engineOsc.connect(filter);
      filter.connect(this.engineGain);
      this.engineGain.connect(this.ctx.destination);
      this.engineOsc.start();

      // Low rumble noise for afterburner
      const bufferSize = this.ctx.sampleRate * 2;
      const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        output[i] = Math.random() * 2 - 1;
      }

      this.rumbleSource = this.ctx.createBufferSource();
      this.rumbleSource.buffer = noiseBuffer;
      this.rumbleSource.loop = true;

      const rumbleFilter = this.ctx.createBiquadFilter();
      rumbleFilter.type = 'lowpass';
      rumbleFilter.frequency.setValueAtTime(140, this.ctx.currentTime);

      this.rumbleGain = this.ctx.createGain();
      this.rumbleGain.gain.setValueAtTime(0.03, this.ctx.currentTime);

      this.rumbleSource.connect(rumbleFilter);
      rumbleFilter.connect(this.rumbleGain);
      this.rumbleGain.connect(this.ctx.destination);
      this.rumbleSource.start();

      // Stall warning oscillator
      this.stallOsc = this.ctx.createOscillator();
      this.stallOsc.type = 'square';
      this.stallOsc.frequency.setValueAtTime(800, this.ctx.currentTime);
      this.stallGain = this.ctx.createGain();
      this.stallGain.gain.setValueAtTime(0.0, this.ctx.currentTime);
      this.stallOsc.connect(this.stallGain);
      this.stallGain.connect(this.ctx.destination);
      this.stallOsc.start();

      this.initialized = true;
    } catch {
      // AudioContext may be blocked before gesture
    }
  }

  public resume() {
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
    if (this.ctx && this.engineGain && this.rumbleGain) {
      if (muted) {
        this.engineGain.gain.setValueAtTime(0, this.ctx.currentTime);
        this.rumbleGain.gain.setValueAtTime(0, this.ctx.currentTime);
      }
    }
  }

  public updateEngine(throttle: number, speedRatio: number) {
    if (!this.initialized || !this.ctx || this.isMuted) return;

    const basePitch = 100 + throttle * 280 + speedRatio * 150;
    this.engineOsc?.frequency.setTargetAtTime(basePitch, this.ctx.currentTime, 0.08);

    const targetGain = 0.03 + throttle * 0.12;
    this.engineGain?.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.08);

    // Rumble increases dramatically when afterburner engages (> 0.85 throttle)
    const afterburnerFactor = throttle > 0.85 ? (throttle - 0.85) / 0.15 : 0;
    const rumbleGainValue = 0.03 + throttle * 0.05 + afterburnerFactor * 0.2;
    this.rumbleGain?.gain.setTargetAtTime(rumbleGainValue, this.ctx.currentTime, 0.08);
  }

  public setStallAlarm(active: boolean) {
    if (!this.initialized || !this.ctx || this.isMuted) return;
    const now = this.ctx.currentTime;
    if (active) {
      // Periodic beeping tone
      const cycle = Math.sin(now * 12);
      this.stallGain?.gain.setValueAtTime(cycle > 0 ? 0.15 : 0.0, now);
    } else {
      this.stallGain?.gain.setValueAtTime(0.0, now);
    }
  }

  public playCannonBurst() {
    if (!this.ctx || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(140 + Math.random() * 60, now);
      osc.frequency.exponentialRampToValueAtTime(30, now + 0.06);

      gain.gain.setValueAtTime(0.3, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.08);
    } catch {}
  }

  public playMissileLaunch() {
    if (!this.ctx || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      // White noise blast + frequency whoosh
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(200, now);
      osc.frequency.exponentialRampToValueAtTime(800, now + 0.35);

      gain.gain.setValueAtTime(0.4, now);
      gain.gain.linearRampToValueAtTime(0.5, now + 0.1);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.6);
    } catch {}
  }

  public playSonicBoom() {
    if (!this.ctx || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const triggerShockPulse = (offsetSec: number, startHz: number, peakGain: number) => {
        if (!this.ctx) return;
        const t = now + offsetSec;
        const osc = this.ctx.createOscillator();
        const subGain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(startHz, t);
        osc.frequency.exponentialRampToValueAtTime(20, t + 0.34);

        subGain.gain.setValueAtTime(0.001, t);
        subGain.gain.linearRampToValueAtTime(peakGain, t + 0.012);
        subGain.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
        osc.connect(subGain);
        subGain.connect(this.ctx.destination);
        osc.start(t);
        osc.stop(t + 0.44);

        // Broadband supersonic pressure crack filtered through low-mid band
        const len = Math.floor(this.ctx.sampleRate * 0.28);
        const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const ch = buf.getChannelData(0);
        for (let i = 0; i < len; i++) {
          ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (this.ctx.sampleRate * 0.075));
        }
        const noise = this.ctx.createBufferSource();
        noise.buffer = buf;
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(480, t);
        filter.frequency.exponentialRampToValueAtTime(75, t + 0.26);
        const nGain = this.ctx.createGain();
        nGain.gain.setValueAtTime(peakGain * 0.9, t);
        nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
        noise.connect(filter);
        filter.connect(nGain);
        nGain.connect(this.ctx.destination);
        noise.start(t);
      };

      // Dual N-wave shock signature (bow shock + tail shock ~90ms apart)
      triggerShockPulse(0.0, 105, 0.52);
      triggerShockPulse(0.09, 82, 0.44);
    } catch {}
  }

  public playExplosion() {
    if (!this.ctx || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(90, now);
      osc.frequency.exponentialRampToValueAtTime(20, now + 0.4);

      gain.gain.setValueAtTime(0.5, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.5);
    } catch {}
  }

  public playTargetLock() {
    if (!this.ctx || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1200, now);

      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.1);
    } catch {}
  }

  public playRingPass() {
    if (!this.ctx || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, now); // D5
      osc.frequency.setValueAtTime(880, now + 0.1); // A5

      gain.gain.setValueAtTime(0.25, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.35);
    } catch {}
  }

  public playFlareLaunch() {
    if (!this.ctx || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(980, now);
      osc.frequency.exponentialRampToValueAtTime(320, now + 0.18);

      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.22);
    } catch {}
  }
}

export const soundEngine = new SoundEngine();
