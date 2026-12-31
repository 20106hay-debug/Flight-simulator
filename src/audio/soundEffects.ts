// Procedural Web Audio API multi-layer aviation soundscape synthesizer
// Features: Master gain & dynamics limiter, aircraft-differentiated propulsion acoustics,
// cockpit canopy insulation & Mach transition, weather rain/storm/thunder layers,
// continuous tire ground-roll texture, actuation cues, and restrained caution alerts.

export type AircraftAudioCategory = 'fighter' | 'airliner' | 'attacker' | 'hypersonic' | 'rocket';

export function getAircraftAudioCategory(aircraftId?: string): AircraftAudioCategory {
  switch (aircraftId) {
    case 'x15':
      return 'rocket';
    case 'darkstar':
      return 'hypersonic';
    case 'a350':
      return 'airliner';
    case 'a10':
      return 'attacker';
    default:
      return 'fighter';
  }
}

export interface EngineAudioInput {
  category: AircraftAudioCategory;
  throttle: number;
  speedRatio: number;
  mach: number;
  airbrake: boolean;
  gearDown: boolean;
  aoaDeg: number;
  turbulenceIntensity: number;
  isOnGround: boolean;
  hasAfterburner: boolean;
  reverseThrustActive: boolean;
  airDensityRatio: number;
  isOnPavedRunway: boolean;
  rcsActivity: number;
  inCockpit?: boolean;
  scramjetActive?: boolean;
  precipitationType?: 'none' | 'rain' | 'storm' | 'snow';
  precipitationIntensity?: number;
  windShearIntensity?: number;
  inCloudFactor?: number;
  icingLevel?: number;
  dynamicPressureKpa?: number;
}

export interface EngineAudioProfile {
  coreFreqHz: number;
  coreGain: number;
  n1FreqHz: number;
  n1Gain: number;
  rumbleGain: number;
  abNoiseGain: number;
  abCutoffHz: number;
  windGain: number;
  windCutoffHz: number;
  rcsGain: number;
  rcsFreqHz: number;
  rainGain: number;
  rainCutoffHz: number;
  muffleCutoffHz: number;
}

export interface EngineAudioOptions {
  aircraftId?: string;
  inCockpit?: boolean;
  scramjetActive?: boolean;
  precipitationType?: 'none' | 'rain' | 'storm' | 'snow';
  precipitationIntensity?: number;
  windShearIntensity?: number;
  inCloudFactor?: number;
  icingLevel?: number;
  dynamicPressureKpa?: number;
}

export interface FlightAlertEvalInput {
  isOnGround: boolean;
  isStalled: boolean;
  aoaDeg: number;
  mach: number;
  maxMach: number;
  speedKmh: number;
  maxSpeedKmh: number;
  gForce: number;
  maxSafeG: number;
  unlimitedLimits?: boolean;
}

export interface FlightAlertState {
  stallActive: boolean;
  stallProximity: number; // 0..1 pre-stall buffet cue
  overspeedActive: boolean;
  highGActive: boolean;
}

export function computeFlightAlertState(input: FlightAlertEvalInput): FlightAlertState {
  if (input.isOnGround) {
    return { stallActive: false, stallProximity: 0, overspeedActive: false, highGActive: false };
  }
  const absAoa = Math.abs(Number.isFinite(input.aoaDeg) ? input.aoaDeg : 0);
  const stallProximity = input.isStalled ? 1 : clamp((absAoa - 14) / 7, 0, 1);
  const maxMach = Math.max(0.4, Number.isFinite(input.maxMach) ? input.maxMach : 2.0);
  const maxSpeedKmh = Math.max(250, Number.isFinite(input.maxSpeedKmh) ? input.maxSpeedKmh : 2200);
  const machRatio = Math.max(0, Number.isFinite(input.mach) ? input.mach : 0) / maxMach;
  const speedRatio = Math.max(0, Number.isFinite(input.speedKmh) ? input.speedKmh : 0) / maxSpeedKmh;
  const overspeedActive = input.unlimitedLimits ? false : machRatio > 1.03 || speedRatio > 1.04;
  const maxSafeG = Math.max(2.3, Number.isFinite(input.maxSafeG) ? input.maxSafeG : 9.0);
  const highGActive = input.unlimitedLimits
    ? false
    : (Number.isFinite(input.gForce) ? input.gForce : 1.0) > maxSafeG * 0.92;
  return {
    stallActive: Boolean(input.isStalled),
    stallProximity,
    overspeedActive,
    highGActive,
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function computeEngineAudioProfile(input: EngineAudioInput): EngineAudioProfile {
  const thr = clamp(Number.isFinite(input.throttle) ? input.throttle : 0, 0, 1);
  const speedNorm = clamp(Number.isFinite(input.speedRatio) ? input.speedRatio : 0, 0, 3.0);
  const mach = Math.max(0, Number.isFinite(input.mach) ? input.mach : 0);
  const airDensity = clamp(Number.isFinite(input.airDensityRatio) ? input.airDensityRatio : 1, 0.0001, 1.3);
  const densityGain = 0.22 + 0.78 * Math.sqrt(clamp(airDensity, 0.04, 1.25));
  const inCockpit = Boolean(input.inCockpit);
  const supersonicCockpitShift = inCockpit && !input.isOnGround && mach >= 1.02 ? clamp((mach - 1.0) / 0.6, 0, 1) : 0;

  let coreFreqHz = 110;
  let coreGain = 0.03;
  let n1FreqHz = 600;
  let n1Gain = 0.01;
  let rumbleGain = 0.03;
  let abNoiseGain = 0;
  let abCutoffHz = 340;
  let rcsGain = 0;
  let rcsFreqHz = 1800;

  const transonicBuffet = !input.isOnGround ? Math.max(0, 1 - Math.abs(mach - 1.0) / 0.048) * 0.058 : 0;
  const unpavedMult = !input.isOnPavedRunway ? 1.5 : 1.0;
  const groundRumbleBoost = input.isOnGround ? Math.min(0.08, speedNorm * 0.18 * unpavedMult) : 0;

  if (input.category === 'rocket') {
    const rocketThr = thr > 0.04 ? 0.35 + thr * 0.65 : 0;
    coreFreqHz = 48 + thr * 68;
    coreGain = rocketThr > 0 ? 0.03 + thr * 0.065 : 0.004;
    n1FreqHz = 300;
    n1Gain = 0;
    rumbleGain = (rocketThr > 0 ? 0.08 + thr * 0.21 : 0.008) + transonicBuffet;
    abNoiseGain = rocketThr > 0 ? 0.09 + thr * 0.20 : 0;
    abCutoffHz = 280 + thr * 190;

    const clampedRcs = clamp(input.rcsActivity, 0, 1);
    rcsFreqHz = 1750 + clampedRcs * 1350;
    rcsGain = clampedRcs > 0.025 ? 0.03 + clampedRcs * 0.14 : 0;
  } else if (input.category === 'hypersonic') {
    const scram = Boolean(input.scramjetActive) || (!input.isOnGround && mach >= 2.85 && thr > 0.7);
    const abFactor = thr > 0.85 ? (thr - 0.85) / 0.15 : 0;
    if (scram) {
      // TBCC Scramjet high-velocity combustor resonance + plasma stream
      coreFreqHz = 148 + thr * 220 + Math.min(240, mach * 42);
      coreGain = 0.045 + thr * 0.095;
      n1FreqHz = 920 + thr * 980;
      n1Gain = 0.006 + thr * 0.012;
      rumbleGain = 0.065 + thr * 0.13 + transonicBuffet;
      abNoiseGain = 0.10 + thr * 0.16;
      abCutoffHz = 520 + Math.min(480, mach * 75);
    } else {
      coreFreqHz = 92 + thr * 250 + speedNorm * 130;
      coreGain = 0.028 + thr * 0.10;
      n1FreqHz = 540 + thr * 1380 + mach * 160;
      n1Gain = 0.008 + thr * 0.024;
      rumbleGain = 0.028 + thr * 0.055 + abFactor * 0.17 + groundRumbleBoost + transonicBuffet;
      abNoiseGain = abFactor * 0.16;
      abCutoffHz = 360 + abFactor * 160;
    }
  } else if (input.category === 'airliner') {
    const revFactor = input.reverseThrustActive ? 1.0 : 0;
    // Trent XWB widebody high-bypass buzzsaw & deep fan growl
    coreFreqHz = 54 + thr * 132 + speedNorm * 58 + revFactor * 36;
    coreGain = 0.024 + thr * 0.08 + revFactor * 0.042;
    n1FreqHz = 260 + thr * 620 + revFactor * 185;
    n1Gain = 0.012 + thr * 0.022 + revFactor * 0.012;
    rumbleGain = 0.028 + thr * 0.052 + revFactor * 0.125 + groundRumbleBoost * 0.85;
    abNoiseGain = revFactor * 0.145 + (thr > 0.88 ? (thr - 0.88) * 0.25 : 0);
    abCutoffHz = 290 + revFactor * 240;
  } else if (input.category === 'attacker') {
    // A-10C TF34 twin high-bypass turbofans: unmistakable high compressor whine + steady low-speed thrust
    coreFreqHz = 76 + thr * 175 + speedNorm * 70;
    coreGain = 0.025 + thr * 0.085;
    n1FreqHz = 460 + thr * 860 + mach * 120;
    n1Gain = 0.014 + thr * 0.032;
    rumbleGain = 0.024 + thr * 0.046 + groundRumbleBoost;
    abNoiseGain = thr > 0.9 ? (thr - 0.9) * 0.3 : 0;
    abCutoffHz = 310;
  } else {
    // Supersonic fighters (F-16 / F-22 / Su-57 / F-14)
    const abFactor = input.hasAfterburner && thr > 0.85 ? (thr - 0.85) / 0.15 : 0;
    coreFreqHz = 96 + thr * 270 + speedNorm * 135;
    coreGain = 0.028 + thr * 0.105;
    n1FreqHz = 580 + thr * 1450 + mach * 180;
    n1Gain = 0.008 + thr * 0.027;
    rumbleGain = 0.025 + thr * 0.05 + abFactor * 0.18 + groundRumbleBoost + transonicBuffet;
    abNoiseGain = abFactor * 0.16;
    abCutoffHz = 340 + abFactor * 180;
  }

  // Ahead of shockwave inside cockpit, aft exhaust roar softens cleanly while airframe slipstream remains clear
  if (supersonicCockpitShift > 0) {
    const aftDamp = 1 - supersonicCockpitShift * 0.42;
    rumbleGain *= aftDamp;
    abNoiseGain *= aftDamp;
  }

  // Slipstream, drag devices, AoA separation buffet, wind shear, and atmospheric icing vibration
  const aoaBuffet = Math.max(0, (Math.abs(input.aoaDeg) - 10) / 14) * 0.048;
  const dragNoise = (input.airbrake ? 0.062 : 0) + (input.gearDown ? 0.034 : 0) + (input.reverseThrustActive ? 0.05 : 0);
  const shearNoise =
    clamp(Math.max(input.turbulenceIntensity, input.windShearIntensity ?? 0), 0, 1) * 0.068;
  const icingBuffet = !input.isOnGround && (input.icingLevel ?? 0) > 0.12 ? (input.icingLevel ?? 0) * 0.025 : 0;
  const windDensityScale =
    input.category === 'rocket' ? Math.max(0.012, Math.sqrt(Math.max(0.0002, airDensity))) : densityGain;
  const reentryRush =
    mach > 2.6 && !input.isOnGround
      ? Math.min(0.11, (mach - 2.6) * 0.024 * Math.sqrt(clamp(airDensity / 0.012, 0, 1)))
      : 0;

  const qBarKpa =
    input.dynamicPressureKpa !== undefined && Number.isFinite(input.dynamicPressureKpa)
      ? Math.max(0, input.dynamicPressureKpa)
      : null;
  const qWindBoost = qBarKpa !== null ? Math.min(0.11, Math.sqrt(qBarKpa / 38) * 0.085) : 0;
  const cockpitWindAtten = inCockpit ? 0.78 : 1.0;

  const cloudAudio = clamp(input.inCloudFactor ?? 0, 0, 1);
  const cloudWindDamp = 1 - cloudAudio * 0.24; // humid air softens sharp hiss
  const cloudRumbleLift = cloudAudio * 0.022;
  const windGain = Math.min(
    0.25,
    ((speedNorm * 0.052 +
      qWindBoost +
      dragNoise * Math.min(1, speedNorm * 1.4) +
      aoaBuffet +
      shearNoise +
      cloudRumbleLift +
      icingBuffet) *
      windDensityScale +
      reentryRush) *
      cockpitWindAtten
  );
  const windCutoffHz =
    (420 +
      speedNorm * 900 +
      (qBarKpa !== null ? Math.min(520, Math.sqrt(qBarKpa) * 58) : 0) +
      (input.airbrake ? 300 : 0) +
      (input.reverseThrustActive ? 220 : 0) +
      Math.max(input.turbulenceIntensity, input.windShearIntensity ?? 0) * 280) *
    (1 + Math.min(0.45, Math.max(0, mach - 1.8) * 0.12)) *
    (input.isOnGround && !input.isOnPavedRunway ? 0.8 : 1.0) *
    (0.65 + 0.35 * densityGain) *
    cloudWindDamp *
    (inCockpit ? 0.72 : 1.0);

  // Canopy rain / storm / snow acoustic layer (strongest when precipitation is active inside troposphere)
  const precipType = input.precipitationType ?? 'none';
  const precipInt = precipType === 'none' ? 0 : clamp(input.precipitationIntensity ?? 0, 0, 1);
  const precipDensityAtten = clamp(airDensity / 0.32, 0, 1);
  let rainGain = 0;
  let rainCutoffHz = 1800;
  if (precipInt > 0.02 && precipDensityAtten > 0.05) {
    const typeScale = precipType === 'storm' ? 1.15 : precipType === 'rain' ? 0.92 : 0.38;
    const speedPatter = 0.55 + Math.min(0.75, speedNorm * 0.8);
    rainGain = clamp(precipInt * typeScale * speedPatter * (inCockpit ? 0.095 : 0.055) * precipDensityAtten, 0, 0.14);
    rainCutoffHz =
      precipType === 'snow'
        ? 950 + speedNorm * 450
        : (inCockpit ? 2100 : 1550) + speedNorm * 950 + (precipType === 'storm' ? 350 : 0);
  }

  // Acoustic canopy insulation low-pass filter
  const muffleCutoffHz = inCockpit
    ? (input.category === 'airliner' ? 1150 : 1550) - supersonicCockpitShift * 260
    : 19000;

  return {
    coreFreqHz,
    coreGain,
    n1FreqHz,
    n1Gain,
    rumbleGain,
    abNoiseGain,
    abCutoffHz,
    windGain,
    windCutoffHz,
    rcsGain,
    rcsFreqHz,
    rainGain,
    rainCutoffHz,
    muffleCutoffHz,
  };
}

function loadSavedAudioVolume(): number {
  try {
    if (typeof localStorage === 'undefined') return 0.8;
    const raw = localStorage.getItem('sim_audio_volume');
    if (raw === null) return 0.8;
    const parsed = parseFloat(raw);
    return Number.isFinite(parsed) ? clamp(parsed, 0, 1) : 0.8;
  } catch {
    return 0.8;
  }
}

function saveAudioVolume(vol: number): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('sim_audio_volume', vol.toFixed(2));
    }
  } catch {
    // Ignore storage restriction
  }
}

class SoundEngine {
  private ctx: AudioContext | null = null;
  private isMuted: boolean = false;
  private volume: number = loadSavedAudioVolume();
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private envMuffleFilter: BiquadFilterNode | null = null;

  private engineOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private n1WhineOsc: OscillatorNode | null = null;
  private n1WhineGain: GainNode | null = null;
  private rumbleSource: AudioBufferSourceNode | null = null;
  private rumbleGain: GainNode | null = null;
  private abNoiseSource: AudioBufferSourceNode | null = null;
  private abFilter: BiquadFilterNode | null = null;
  private abNoiseGain: GainNode | null = null;
  private windSource: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private groundRollSource: AudioBufferSourceNode | null = null;
  private groundRollFilter: BiquadFilterNode | null = null;
  private groundRollGain: GainNode | null = null;
  private stallOsc: OscillatorNode | null = null;
  private stallGain: GainNode | null = null;
  private gpwsOsc: OscillatorNode | null = null;
  private gpwsGain: GainNode | null = null;
  private thermalWarnOsc: OscillatorNode | null = null;
  private thermalWarnGain: GainNode | null = null;
  private icingWarnOsc: OscillatorNode | null = null;
  private icingWarnGain: GainNode | null = null;
  private faultWarnOsc: OscillatorNode | null = null;
  private faultWarnGain: GainNode | null = null;
  private overspeedOsc: OscillatorNode | null = null;
  private overspeedGain: GainNode | null = null;
  private gLocNoiseSource: AudioBufferSourceNode | null = null;
  private gLocFilter: BiquadFilterNode | null = null;
  private gLocGain: GainNode | null = null;
  private rcsNoiseSource: AudioBufferSourceNode | null = null;
  private rcsFilter: BiquadFilterNode | null = null;
  private rcsGain: GainNode | null = null;
  private brakeScrubSource: AudioBufferSourceNode | null = null;
  private brakeScrubFilter: BiquadFilterNode | null = null;
  private brakeScrubGain: GainNode | null = null;
  private boomNoiseBuffer: AudioBuffer | null = null;
  private lastSonicBoomMs: number = -10000;
  private groundSeamAccumM: number = 0;
  private lastOverGChimeMs: number = 0;
  private initialized: boolean = false;

  public init() {
    if (this.initialized) return;
    try {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      const now = this.ctx.currentTime;

      // Master bus -> Anti-clipping DynamicsCompressor -> Output
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.setValueAtTime(-14, now);
      this.compressor.knee.setValueAtTime(12, now);
      this.compressor.ratio.setValueAtTime(6, now);
      this.compressor.attack.setValueAtTime(0.004, now);
      this.compressor.release.setValueAtTime(0.16, now);

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(this.isMuted ? 0 : this.volume, now);
      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.ctx.destination);

      // Cockpit canopy acoustic muffle bus (20 kHz exterior -> ~1.5 kHz cockpit insulated)
      this.envMuffleFilter = this.ctx.createBiquadFilter();
      this.envMuffleFilter.type = 'lowpass';
      this.envMuffleFilter.frequency.setValueAtTime(19000, now);
      this.envMuffleFilter.Q.setValueAtTime(0.7, now);
      this.envMuffleFilter.connect(this.masterGain);

      // 1. Core Jet Turbine Spool Synthesizer
      this.engineOsc = this.ctx.createOscillator();
      this.engineOsc.type = 'sawtooth';
      this.engineOsc.frequency.setValueAtTime(120, now);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(350, now);
      filter.Q.setValueAtTime(2.6, now);

      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.setValueAtTime(0.04, now);

      this.engineOsc.connect(filter);
      filter.connect(this.engineGain);
      this.engineGain.connect(this.envMuffleFilter);
      this.engineOsc.start();

      // 1b. High-frequency N1 Compressor / Buzzsaw Fan Whine
      this.n1WhineOsc = this.ctx.createOscillator();
      this.n1WhineOsc.type = 'sine';
      this.n1WhineOsc.frequency.setValueAtTime(720, now);
      this.n1WhineGain = this.ctx.createGain();
      this.n1WhineGain.gain.setValueAtTime(0.015, now);
      this.n1WhineOsc.connect(this.n1WhineGain);
      this.n1WhineGain.connect(this.envMuffleFilter);
      this.n1WhineOsc.start();

      // Shared 2-second broadband white-noise buffer
      const bufferSize = this.ctx.sampleRate * 2;
      const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        output[i] = Math.random() * 2 - 1;
      }

      // Reusable decaying noise buffer for sonic boom pulses (prevents per-boom GC spikes on mobile)
      const boomLen = Math.floor(this.ctx.sampleRate * 0.28);
      this.boomNoiseBuffer = this.ctx.createBuffer(1, boomLen, this.ctx.sampleRate);
      const boomCh = this.boomNoiseBuffer.getChannelData(0);
      for (let i = 0; i < boomLen; i++) {
        boomCh[i] = (Math.random() * 2 - 1) * Math.exp(-i / (this.ctx.sampleRate * 0.075));
      }

      // 2. Sub-bass Engine Rumble
      this.rumbleSource = this.ctx.createBufferSource();
      this.rumbleSource.buffer = noiseBuffer;
      this.rumbleSource.loop = true;

      const rumbleFilter = this.ctx.createBiquadFilter();
      rumbleFilter.type = 'lowpass';
      rumbleFilter.frequency.setValueAtTime(140, now);

      this.rumbleGain = this.ctx.createGain();
      this.rumbleGain.gain.setValueAtTime(0.03, now);

      this.rumbleSource.connect(rumbleFilter);
      rumbleFilter.connect(this.rumbleGain);
      this.rumbleGain.connect(this.envMuffleFilter);
      this.rumbleSource.start();

      // 2b. Afterburner / Scramjet / Reverser Broadband Roar
      this.abNoiseSource = this.ctx.createBufferSource();
      this.abNoiseSource.buffer = noiseBuffer;
      this.abNoiseSource.loop = true;

      this.abFilter = this.ctx.createBiquadFilter();
      this.abFilter.type = 'lowpass';
      this.abFilter.frequency.setValueAtTime(340, now);

      this.abNoiseGain = this.ctx.createGain();
      this.abNoiseGain.gain.setValueAtTime(0.0, now);

      this.abNoiseSource.connect(this.abFilter);
      this.abFilter.connect(this.abNoiseGain);
      this.abNoiseGain.connect(this.envMuffleFilter);
      this.abNoiseSource.start();

      // 3. Aerodynamic Slipstream & Wind Shear Buffet Layer
      this.windSource = this.ctx.createBufferSource();
      this.windSource.buffer = noiseBuffer;
      this.windSource.loop = true;

      this.windFilter = this.ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.frequency.setValueAtTime(520, now);
      this.windFilter.Q.setValueAtTime(1.1, now);

      this.windGain = this.ctx.createGain();
      this.windGain.gain.setValueAtTime(0.0, now);

      this.windSource.connect(this.windFilter);
      this.windFilter.connect(this.windGain);
      this.windGain.connect(this.envMuffleFilter);
      this.windSource.start();

      // 3b. Rain / Storm Canopy Patter & Snow Hiss Layer
      this.rainSource = this.ctx.createBufferSource();
      this.rainSource.buffer = noiseBuffer;
      this.rainSource.loop = true;

      this.rainFilter = this.ctx.createBiquadFilter();
      this.rainFilter.type = 'bandpass';
      this.rainFilter.frequency.setValueAtTime(1850, now);
      this.rainFilter.Q.setValueAtTime(0.95, now);

      this.rainGain = this.ctx.createGain();
      this.rainGain.gain.setValueAtTime(0.0, now);

      this.rainSource.connect(this.rainFilter);
      this.rainFilter.connect(this.rainGain);
      this.rainGain.connect(this.envMuffleFilter);
      this.rainSource.start();

      // 3c. Continuous Runway / Unpaved Tire Ground Roll Rumble
      this.groundRollSource = this.ctx.createBufferSource();
      this.groundRollSource.buffer = noiseBuffer;
      this.groundRollSource.loop = true;

      this.groundRollFilter = this.ctx.createBiquadFilter();
      this.groundRollFilter.type = 'lowpass';
      this.groundRollFilter.frequency.setValueAtTime(180, now);

      this.groundRollGain = this.ctx.createGain();
      this.groundRollGain.gain.setValueAtTime(0.0, now);

      this.groundRollSource.connect(this.groundRollFilter);
      this.groundRollFilter.connect(this.groundRollGain);
      this.groundRollGain.connect(this.envMuffleFilter);
      this.groundRollSource.start();

      // 4. Stall Warning Oscillator (cockpit avionics -> masterGain)
      this.stallOsc = this.ctx.createOscillator();
      this.stallOsc.type = 'square';
      this.stallOsc.frequency.setValueAtTime(800, now);
      this.stallGain = this.ctx.createGain();
      this.stallGain.gain.setValueAtTime(0.0, now);
      this.stallOsc.connect(this.stallGain);
      this.stallGain.connect(this.masterGain);
      this.stallOsc.start();

      // 5. GPWS Terrain Warning Oscillator
      this.gpwsOsc = this.ctx.createOscillator();
      this.gpwsOsc.type = 'sawtooth';
      this.gpwsOsc.frequency.setValueAtTime(740, now);
      this.gpwsGain = this.ctx.createGain();
      this.gpwsGain.gain.setValueAtTime(0.0, now);
      this.gpwsOsc.connect(this.gpwsGain);
      this.gpwsGain.connect(this.masterGain);
      this.gpwsOsc.start();

      // 5b. Thermal Caution Tone (High-Mach Skin Overheat)
      this.thermalWarnOsc = this.ctx.createOscillator();
      this.thermalWarnOsc.type = 'triangle';
      this.thermalWarnOsc.frequency.setValueAtTime(920, now);
      this.thermalWarnGain = this.ctx.createGain();
      this.thermalWarnGain.gain.setValueAtTime(0.0, now);
      this.thermalWarnOsc.connect(this.thermalWarnGain);
      this.thermalWarnGain.connect(this.masterGain);
      this.thermalWarnOsc.start();

      // 5c. Icing Caution Tone (Subtle amber alert when structural ice builds without Anti-Ice)
      this.icingWarnOsc = this.ctx.createOscillator();
      this.icingWarnOsc.type = 'sine';
      this.icingWarnOsc.frequency.setValueAtTime(640, now);
      this.icingWarnGain = this.ctx.createGain();
      this.icingWarnGain.gain.setValueAtTime(0.0, now);
      this.icingWarnOsc.connect(this.icingWarnGain);
      this.icingWarnGain.connect(this.masterGain);
      this.icingWarnOsc.start();

      // 5d. System Fault Master Caution / Warning Tone (caution / warning / critical)
      this.faultWarnOsc = this.ctx.createOscillator();
      this.faultWarnOsc.type = 'sawtooth';
      this.faultWarnOsc.frequency.setValueAtTime(520, now);
      this.faultWarnGain = this.ctx.createGain();
      this.faultWarnGain.gain.setValueAtTime(0.0, now);
      this.faultWarnOsc.connect(this.faultWarnGain);
      this.faultWarnGain.connect(this.masterGain);
      this.faultWarnOsc.start();

      // 5d. Overspeed Clacker / Alert Oscillator (cockpit avionics -> masterGain)
      this.overspeedOsc = this.ctx.createOscillator();
      this.overspeedOsc.type = 'square';
      this.overspeedOsc.frequency.setValueAtTime(1180, now);
      this.overspeedGain = this.ctx.createGain();
      this.overspeedGain.gain.setValueAtTime(0.0, now);
      this.overspeedOsc.connect(this.overspeedGain);
      this.overspeedGain.connect(this.masterGain);
      this.overspeedOsc.start();

      // 6. Physiological >7G Heavy Anti-G Breathing Layer
      this.gLocNoiseSource = this.ctx.createBufferSource();
      this.gLocNoiseSource.buffer = noiseBuffer;
      this.gLocNoiseSource.loop = true;
      this.gLocFilter = this.ctx.createBiquadFilter();
      this.gLocFilter.type = 'bandpass';
      this.gLocFilter.frequency.setValueAtTime(520, now);
      this.gLocFilter.Q.setValueAtTime(2.6, now);
      this.gLocGain = this.ctx.createGain();
      this.gLocGain.gain.setValueAtTime(0.0, now);
      this.gLocNoiseSource.connect(this.gLocFilter);
      this.gLocFilter.connect(this.gLocGain);
      this.gLocGain.connect(this.masterGain);
      this.gLocNoiseSource.start();

      // 7. High-altitude Cold-Gas Nitrogen RCS Thruster Puffs
      this.rcsNoiseSource = this.ctx.createBufferSource();
      this.rcsNoiseSource.buffer = noiseBuffer;
      this.rcsNoiseSource.loop = true;
      this.rcsFilter = this.ctx.createBiquadFilter();
      this.rcsFilter.type = 'bandpass';
      this.rcsFilter.frequency.setValueAtTime(1950, now);
      this.rcsFilter.Q.setValueAtTime(1.4, now);
      this.rcsGain = this.ctx.createGain();
      this.rcsGain.gain.setValueAtTime(0.0, now);
      this.rcsNoiseSource.connect(this.rcsFilter);
      this.rcsFilter.connect(this.rcsGain);
      this.rcsGain.connect(this.masterGain);
      this.rcsNoiseSource.start();

      // 8. Continuous Wheel Brake Disc / Anti-Skid Pad Scrub Layer
      this.brakeScrubSource = this.ctx.createBufferSource();
      this.brakeScrubSource.buffer = noiseBuffer;
      this.brakeScrubSource.loop = true;
      this.brakeScrubFilter = this.ctx.createBiquadFilter();
      this.brakeScrubFilter.type = 'bandpass';
      this.brakeScrubFilter.frequency.setValueAtTime(840, now);
      this.brakeScrubFilter.Q.setValueAtTime(2.4, now);
      this.brakeScrubGain = this.ctx.createGain();
      this.brakeScrubGain.gain.setValueAtTime(0.0, now);
      this.brakeScrubSource.connect(this.brakeScrubFilter);
      this.brakeScrubFilter.connect(this.brakeScrubGain);
      this.brakeScrubGain.connect(this.envMuffleFilter);
      this.brakeScrubSource.start();

      this.initialized = true;
    } catch {
      // AudioContext may be blocked before gesture
    }
  }

  private getOutputNode(external: boolean = false): AudioNode | null {
    if (external && this.envMuffleFilter) return this.envMuffleFilter;
    if (this.masterGain) return this.masterGain;
    return this.ctx?.destination ?? null;
  }

  public unlock() {
    this.init();
    this.resume();
  }

  public resume() {
    if (!this.ctx || this.isMuted) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  public suspend() {
    if (!this.ctx) return;
    if (this.ctx.state === 'running') {
      void this.ctx.suspend().catch(() => {});
    }
  }

  public getVolume(): number {
    return this.volume;
  }

  public setVolume(vol: number) {
    this.volume = clamp(Number.isFinite(vol) ? vol : 0.8, 0, 1);
    saveAudioVolume(this.volume);
    if (this.ctx && this.masterGain && !this.isMuted) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
    }
  }

  public isAudioMuted(): boolean {
    return this.isMuted;
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
    if (this.ctx) {
      const t = this.ctx.currentTime;
      if (this.masterGain) {
        this.masterGain.gain.setTargetAtTime(muted ? 0 : this.volume, t, 0.02);
      }
      if (muted) {
        this.engineGain?.gain.setValueAtTime(0, t);
        this.n1WhineGain?.gain.setValueAtTime(0, t);
        this.rumbleGain?.gain.setValueAtTime(0, t);
        this.abNoiseGain?.gain.setValueAtTime(0, t);
        this.windGain?.gain.setValueAtTime(0, t);
        this.rainGain?.gain.setValueAtTime(0, t);
        this.groundRollGain?.gain.setValueAtTime(0, t);
        this.faultWarnGain?.gain.setValueAtTime(0, t);
        this.stallGain?.gain.setValueAtTime(0, t);
        this.gpwsGain?.gain.setValueAtTime(0, t);
        this.thermalWarnGain?.gain.setValueAtTime(0, t);
        this.icingWarnGain?.gain.setValueAtTime(0, t);
        this.overspeedGain?.gain.setValueAtTime(0, t);
        this.gLocGain?.gain.setValueAtTime(0, t);
        this.rcsGain?.gain.setValueAtTime(0, t);
        this.brakeScrubGain?.gain.setValueAtTime(0, t);
      }
    }
  }

  public updateEngine(
    throttle: number,
    speedRatio: number,
    mach: number = 0,
    airbrake: boolean = false,
    gearDown: boolean = false,
    aoaDeg: number = 0,
    turbulenceIntensity: number = 0,
    isOnGround: boolean = false,
    hasAfterburner: boolean = true,
    reverseThrustActive: boolean = false,
    airDensityRatio: number = 1.0,
    isOnPavedRunway: boolean = true,
    isRocketEngine: boolean = false,
    rcsActivity: number = 0,
    opts?: EngineAudioOptions
  ) {
    if (!this.initialized || !this.ctx || this.isMuted) return;
    const now = this.ctx.currentTime;
    const category = opts?.aircraftId
      ? getAircraftAudioCategory(opts.aircraftId)
      : isRocketEngine
      ? 'rocket'
      : hasAfterburner
      ? 'fighter'
      : 'airliner';

    const profile = computeEngineAudioProfile({
      category,
      throttle,
      speedRatio,
      mach,
      airbrake,
      gearDown,
      aoaDeg,
      turbulenceIntensity,
      isOnGround,
      hasAfterburner,
      reverseThrustActive,
      airDensityRatio,
      isOnPavedRunway,
      rcsActivity,
      inCockpit: opts?.inCockpit,
      scramjetActive: opts?.scramjetActive,
      precipitationType: opts?.precipitationType,
      precipitationIntensity: opts?.precipitationIntensity,
      windShearIntensity: opts?.windShearIntensity,
      inCloudFactor: opts?.inCloudFactor,
      icingLevel: opts?.icingLevel,
      dynamicPressureKpa: opts?.dynamicPressureKpa,
    });

    this.envMuffleFilter?.frequency.setTargetAtTime(profile.muffleCutoffHz, now, 0.08);
    this.engineOsc?.frequency.setTargetAtTime(profile.coreFreqHz, now, 0.08);
    this.engineGain?.gain.setTargetAtTime(profile.coreGain, now, 0.08);
    this.n1WhineOsc?.frequency.setTargetAtTime(profile.n1FreqHz, now, 0.1);
    this.n1WhineGain?.gain.setTargetAtTime(profile.n1Gain, now, 0.09);
    this.rumbleGain?.gain.setTargetAtTime(profile.rumbleGain, now, 0.07);
    this.abFilter?.frequency.setTargetAtTime(profile.abCutoffHz, now, 0.07);
    this.abNoiseGain?.gain.setTargetAtTime(profile.abNoiseGain, now, 0.05);

    this.rcsFilter?.Q.setTargetAtTime(1.65, now, 0.04);
    this.rcsFilter?.frequency.setTargetAtTime(profile.rcsFreqHz, now, 0.02);
    this.rcsGain?.gain.setTargetAtTime(profile.rcsGain, now, 0.016);

    this.windFilter?.frequency.setTargetAtTime(profile.windCutoffHz, now, 0.1);
    this.windGain?.gain.setTargetAtTime(profile.windGain, now, 0.09);

    this.rainFilter?.frequency.setTargetAtTime(profile.rainCutoffHz, now, 0.1);
    this.rainGain?.gain.setTargetAtTime(profile.rainGain, now, 0.12);
  }

  public playAfterburnerTransition(igniting: boolean) {
    const out = this.getOutputNode(true);
    if (!this.ctx || !out || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      if (igniting) {
        osc.frequency.setValueAtTime(52, now);
        osc.frequency.exponentialRampToValueAtTime(118, now + 0.14);
        osc.frequency.exponentialRampToValueAtTime(44, now + 0.34);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.24, now + 0.035);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
      } else {
        osc.frequency.setValueAtTime(112, now);
        osc.frequency.exponentialRampToValueAtTime(38, now + 0.24);
        gain.gain.setValueAtTime(0.14, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      }
      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.38);
    } catch {}
  }

  public playReverserTransition(deploying: boolean) {
    const out = this.getOutputNode(true);
    if (!this.ctx || !out || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(deploying ? 420 : 280, now);

      if (deploying) {
        osc.frequency.setValueAtTime(58, now);
        osc.frequency.exponentialRampToValueAtTime(132, now + 0.22);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.18, now + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
      } else {
        osc.frequency.setValueAtTime(118, now);
        osc.frequency.exponentialRampToValueAtTime(46, now + 0.28);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.30);
      }

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.44);
    } catch {}
  }

  public playBellyScrape(intensity: number = 0.7) {
    const out = this.getOutputNode(true);
    if (!this.ctx || !out || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const amp = clamp(intensity, 0.15, 1.0);
      const len = Math.floor(this.ctx.sampleRate * 0.14);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (this.ctx.sampleRate * 0.065));
      }
      const noise = this.ctx.createBufferSource();
      noise.buffer = buf;
      const filt = this.ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(760, now);
      filt.Q.setValueAtTime(1.8, now);
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.22 * amp, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      noise.connect(filt);
      filt.connect(nGain);
      nGain.connect(out);
      noise.start(now);
    } catch {}
  }

  public playDistantThunder(intensity: number = 0.7) {
    const out = this.getOutputNode(true);
    if (!this.ctx || !out || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const amp = clamp(intensity, 0.25, 1.0);
      const len = Math.floor(this.ctx.sampleRate * 1.6);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const t = i / this.ctx.sampleRate;
        const rumbleMod = 0.65 + 0.35 * Math.sin(t * 11.5);
        ch[i] = (Math.random() * 2 - 1) * Math.exp(-t / 0.58) * rumbleMod;
      }
      const noise = this.ctx.createBufferSource();
      noise.buffer = buf;
      const filt = this.ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.setValueAtTime(240, now);
      filt.frequency.exponentialRampToValueAtTime(52, now + 1.45);
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.18 * amp, now + 0.09);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 1.55);
      noise.connect(filt);
      filt.connect(nGain);
      nGain.connect(out);
      noise.start(now);
    } catch {}
  }

  public setStallAlarm(active: boolean, proximity: number = 0) {
    if (!this.initialized || !this.ctx || this.isMuted) return;
    const now = this.ctx.currentTime;
    if (active) {
      const cycle = Math.sin(now * 14);
      this.stallOsc?.frequency.setTargetAtTime(800, now, 0.02);
      this.stallGain?.gain.setValueAtTime(cycle > 0 ? 0.14 : 0.0, now);
    } else if (proximity > 0.35) {
      // Restrained pre-stall approach stick-shaker pulse before critical stall
      const proxNorm = clamp((proximity - 0.35) / 0.65, 0, 1);
      const pulse = (now * 4.5) % 1 < 0.22;
      this.stallOsc?.frequency.setTargetAtTime(520 + proxNorm * 140, now, 0.02);
      this.stallGain?.gain.setTargetAtTime(pulse ? 0.025 + proxNorm * 0.04 : 0.0, now, 0.012);
    } else {
      this.stallGain?.gain.setTargetAtTime(0.0, now, 0.02);
    }
  }

  public setOverspeedAlarm(active: boolean) {
    if (!this.initialized || !this.ctx || this.isMuted) return;
    const now = this.ctx.currentTime;
    if (active) {
      // Crisp aviation overspeed clacker cadence (5.5 Hz short clicks)
      const cycle = (now * 5.5) % 1;
      const clack = cycle < 0.14;
      this.overspeedOsc?.frequency.setTargetAtTime(cycle < 0.07 ? 1280 : 960, now, 0.01);
      this.overspeedGain?.gain.setTargetAtTime(clack ? 0.072 : 0.0, now, 0.008);
    } else {
      this.overspeedGain?.gain.setTargetAtTime(0.0, now, 0.025);
    }
  }

  public setGpwsAlarm(active: boolean) {
    if (!this.initialized || !this.ctx || this.isMuted) return;
    const now = this.ctx.currentTime;
    if (active) {
      const phase = (now * 2.2) % 1;
      const sweepHz = 660 + phase * 480;
      this.gpwsOsc?.frequency.setTargetAtTime(sweepHz, now, 0.02);
      this.gpwsGain?.gain.setValueAtTime(phase < 0.8 ? 0.13 : 0.0, now);
    } else {
      this.gpwsGain?.gain.setValueAtTime(0.0, now);
    }
  }

  public setThermalWarning(active: boolean, loadRatio: number = 0.85) {
    if (!this.initialized || !this.ctx || this.isMuted) return;
    const now = this.ctx.currentTime;
    if (active) {
      // Crisp restrained double-pip cadence (never fatiguing)
      const cycle = (now * 1.4) % 1;
      const pip = cycle < 0.12 || (cycle > 0.22 && cycle < 0.34);
      const urg = clamp((loadRatio - 0.85) / 0.25, 0, 1);
      this.thermalWarnOsc?.frequency.setTargetAtTime(900 + urg * 160, now, 0.02);
      this.thermalWarnGain?.gain.setTargetAtTime(pip ? 0.045 + urg * 0.025 : 0.0, now, 0.015);
    } else {
      this.thermalWarnGain?.gain.setTargetAtTime(0.0, now, 0.04);
    }
  }

  public setIcingCaution(active: boolean) {
    if (!this.initialized || !this.ctx || this.isMuted) return;
    const now = this.ctx.currentTime;
    if (active) {
      // Gentle 0.55 Hz amber caution pulse when structural ice builds without Anti-Ice
      const cycle = (now * 0.55) % 1;
      const chime = cycle < 0.14;
      this.icingWarnOsc?.frequency.setTargetAtTime(640, now, 0.02);
      this.icingWarnGain?.gain.setTargetAtTime(chime ? 0.036 : 0.0, now, 0.02);
    } else {
      this.icingWarnGain?.gain.setTargetAtTime(0.0, now, 0.04);
    }
  }

  /**
   * Timer-free multi-tier system fault alarm strictly gated by mute & running AudioContext.
   */
  public setSystemFaultAlarm(level: 'nominal' | 'caution' | 'warning' | 'critical') {
    if (!this.initialized || !this.ctx || !this.faultWarnGain || !this.faultWarnOsc) return;
    const now = this.ctx.currentTime;
    if (this.isMuted || this.ctx.state !== 'running' || level === 'nominal') {
      this.faultWarnGain.gain.setTargetAtTime(0.0, now, 0.025);
      return;
    }
    if (level === 'caution') {
      const cycle = (now * 0.48) % 1;
      const chirp = cycle < 0.09;
      this.faultWarnOsc.frequency.setTargetAtTime(540, now, 0.02);
      this.faultWarnGain.gain.setTargetAtTime(chirp ? 0.028 : 0.0, now, 0.015);
    } else if (level === 'warning') {
      const cycle = (now * 0.92) % 1;
      const pulse = cycle < 0.14 || (cycle > 0.24 && cycle < 0.36);
      this.faultWarnOsc.frequency.setTargetAtTime(720, now, 0.018);
      this.faultWarnGain.gain.setTargetAtTime(pulse ? 0.048 : 0.0, now, 0.012);
    } else {
      const cycle = (now * 2.1) % 1;
      const altHz = cycle < 0.5 ? 980 : 620;
      const beep = (cycle % 0.5) < 0.32;
      this.faultWarnOsc.frequency.setTargetAtTime(altHz, now, 0.012);
      this.faultWarnGain.gain.setTargetAtTime(beep ? 0.068 : 0.0, now, 0.01);
    }
  }

  public setGForceFeedback(gForce: number, maxSafeG: number = 9.0, unlimitedLimits: boolean = false) {
    if (!this.initialized || !this.ctx || this.isMuted) return;
    const now = this.ctx.currentTime;
    if (unlimitedLimits) {
      this.gLocGain?.gain.setTargetAtTime(0.0, now, 0.04);
      return;
    }
    if (gForce > 7.0) {
      const intensity = Math.min(1.0, (gForce - 7.0) / 2.0);
      const breathEnv = Math.pow(0.5 + 0.5 * Math.sin(now * 8.8), 1.8);
      const cutoff = 420 + breathEnv * 360;
      this.gLocFilter?.frequency.setTargetAtTime(cutoff, now, 0.04);
      this.gLocGain?.gain.setTargetAtTime(0.02 + intensity * 0.12 * breathEnv, now, 0.04);
    } else {
      this.gLocGain?.gain.setTargetAtTime(0.0, now, 0.08);
    }

    // Aircraft-specific Over-G cockpit chime (e.g. A350 > 2.35G vs Fighter > 8.3G)
    const threshold = Math.max(2.3, maxSafeG * 0.92);
    const nowMs = now * 1000;
    if (gForce > threshold && nowMs - this.lastOverGChimeMs > 1800) {
      this.lastOverGChimeMs = nowMs;
      const out = this.getOutputNode(false);
      if (out) {
        try {
          const osc = this.ctx.createOscillator();
          const gain = this.ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(1040, now);
          osc.frequency.setValueAtTime(780, now + 0.09);
          gain.gain.setValueAtTime(0.055, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
          osc.connect(gain);
          gain.connect(out);
          osc.start(now);
          osc.stop(now + 0.24);
        } catch {}
      }
    }
  }

  public playTouchdown(intensity: number = 0.6, isPaved: boolean = true) {
    const out = this.getOutputNode(true);
    if (!this.ctx || !out || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const clampedInt = clamp(intensity, 0.2, 1.0);

      const thud = this.ctx.createOscillator();
      const thudGain = this.ctx.createGain();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(115, now);
      thud.frequency.exponentialRampToValueAtTime(34, now + 0.16);
      thudGain.gain.setValueAtTime(0.28 * clampedInt, now);
      thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      thud.connect(thudGain);
      thudGain.connect(out);
      thud.start(now);
      thud.stop(now + 0.22);

      const len = Math.floor(this.ctx.sampleRate * 0.16);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (this.ctx.sampleRate * 0.055));
      }
      const noise = this.ctx.createBufferSource();
      noise.buffer = buf;
      const filt = this.ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(isPaved ? 2150 : 620, now);
      filt.Q.setValueAtTime(isPaved ? 3.5 : 1.0, now);
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime((isPaved ? 0.22 : 0.18) * clampedInt, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      noise.connect(filt);
      filt.connect(nGain);
      nGain.connect(out);
      noise.start(now);
    } catch {}
  }

  public playRunwaySeamThump(speedRatio: number = 0.5) {
    const out = this.getOutputNode(true);
    if (!this.ctx || !out || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const amp = clamp(speedRatio, 0.18, 1.0);
      for (const offsetSec of [0, 0.048]) {
        const t = now + offsetSec;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(offsetSec === 0 ? 96 : 82, t);
        osc.frequency.exponentialRampToValueAtTime(38, t + 0.055);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.085 * amp, t + 0.006);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.062);
        osc.connect(gain);
        gain.connect(out);
        osc.start(t);
        osc.stop(t + 0.07);
      }
    } catch {}
  }

  public updateGroundRoll(
    dt: number,
    groundSpeedMs: number,
    isOnGround: boolean,
    isOnWater: boolean,
    isOnPavedRunway: boolean,
    wheelBrakes: boolean
  ) {
    if (!this.initialized || !this.ctx || this.isMuted) return;
    const now = this.ctx.currentTime;
    const speed = Math.max(0, groundSpeedMs);

    if (isOnGround && !isOnWater && speed > 2.2) {
      const speedNorm = Math.min(1, speed / 78);
      const rollGain = (0.015 + speedNorm * 0.075) * (isOnPavedRunway ? 1.0 : 1.45);
      const rollFreq = isOnPavedRunway ? 135 + speedNorm * 145 : 220 + speedNorm * 240;
      this.groundRollFilter?.frequency.setTargetAtTime(rollFreq, now, 0.06);
      this.groundRollGain?.gain.setTargetAtTime(rollGain, now, 0.06);
    } else {
      this.groundRollGain?.gain.setTargetAtTime(0, now, 0.06);
    }

    if (isOnGround && !isOnWater && isOnPavedRunway && speed > 6.5) {
      this.groundSeamAccumM += speed * Math.max(0.001, Math.min(0.05, dt));
      if (this.groundSeamAccumM >= 15.0) {
        this.groundSeamAccumM = this.groundSeamAccumM % 15.0;
        this.playRunwaySeamThump(Math.min(1, speed / 82));
      }
    } else {
      this.groundSeamAccumM = 0;
    }

    if (isOnGround && !isOnWater && wheelBrakes && speed > 4.0) {
      const brakeSpeedNorm = Math.min(1, speed / 58);
      this.brakeScrubFilter?.frequency.setTargetAtTime(660 + brakeSpeedNorm * 540, now, 0.05);
      this.brakeScrubGain?.gain.setTargetAtTime(0.025 + brakeSpeedNorm * 0.068, now, 0.04);
    } else {
      this.brakeScrubGain?.gain.setTargetAtTime(0, now, 0.05);
    }
  }

  public playGearActuation(extending: boolean) {
    const out = this.getOutputNode(true);
    if (!this.ctx || !out || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(extending ? 240 : 320, now);
      osc.frequency.linearRampToValueAtTime(extending ? 155 : 215, now + 0.85);
      gain.gain.setValueAtTime(0.075, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.92);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.95);

      const lockTime = now + 1.08;
      const lockOsc = this.ctx.createOscillator();
      const lockGain = this.ctx.createGain();
      lockOsc.type = 'sine';
      lockOsc.frequency.setValueAtTime(extending ? 115 : 145, lockTime);
      lockOsc.frequency.exponentialRampToValueAtTime(42, lockTime + 0.09);
      lockGain.gain.setValueAtTime(0.001, lockTime);
      lockGain.gain.linearRampToValueAtTime(0.14, lockTime + 0.008);
      lockGain.gain.exponentialRampToValueAtTime(0.001, lockTime + 0.11);
      lockOsc.connect(lockGain);
      lockGain.connect(out);
      lockOsc.start(lockTime);
      lockOsc.stop(lockTime + 0.12);
    } catch {}
  }

  public playFlapActuation() {
    const out = this.getOutputNode(true);
    if (!this.ctx || !out || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.linearRampToValueAtTime(290, now + 0.24);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.28);
    } catch {}
  }

  public playAirbrakeActuation(deploying: boolean) {
    const out = this.getOutputNode(true);
    if (!this.ctx || !out || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(deploying ? 260 : 380, now);
      osc.frequency.exponentialRampToValueAtTime(deploying ? 185 : 240, now + 0.18);
      gain.gain.setValueAtTime(0.075, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.22);
    } catch {}
  }

  public playTrimClick() {
    const out = this.getOutputNode(false);
    if (!this.ctx || !out || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(310, now + 0.032);
      gain.gain.setValueAtTime(0.055, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.038);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.045);
    } catch {}
  }

  public playAntiIceToggle(enabled: boolean) {
    const out = this.getOutputNode(false);
    if (!this.ctx || !out || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(enabled ? 540 : 680, now);
      osc.frequency.setValueAtTime(enabled ? 760 : 460, now + 0.06);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.18);
    } catch {}
  }

  public playCannonBurst() {
    const out = this.getOutputNode(true);
    if (!this.ctx || !out || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(140 + Math.random() * 60, now);
      osc.frequency.exponentialRampToValueAtTime(30, now + 0.06);

      gain.gain.setValueAtTime(0.28, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);

      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.08);
    } catch {}
  }

  public playGau8BrrrrtBurst() {
    const out = this.getOutputNode(true);
    if (!this.ctx || !out || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const oscGain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(72 + Math.random() * 14, now);
      osc.frequency.exponentialRampToValueAtTime(34, now + 0.048);
      oscGain.gain.setValueAtTime(0.32, now);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.052);
      osc.connect(oscGain);
      oscGain.connect(out);
      osc.start(now);
      osc.stop(now + 0.056);

      const len = Math.floor(this.ctx.sampleRate * 0.045);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (this.ctx.sampleRate * 0.018));
      }
      const noise = this.ctx.createBufferSource();
      noise.buffer = buf;
      const filt = this.ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(220, now);
      filt.Q.setValueAtTime(1.4, now);
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.26, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.044);
      noise.connect(filt);
      filt.connect(nGain);
      nGain.connect(out);
      noise.start(now);
    } catch {}
  }

  public playMissileLaunch() {
    const out = this.getOutputNode(true);
    if (!this.ctx || !out || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(200, now);
      osc.frequency.exponentialRampToValueAtTime(800, now + 0.35);

      gain.gain.setValueAtTime(0.34, now);
      gain.gain.linearRampToValueAtTime(0.42, now + 0.1);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);

      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.6);
    } catch {}
  }

  public playSonicBoom() {
    const out = this.getOutputNode(true);
    if (!this.ctx || !out || this.isMuted) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (nowMs - this.lastSonicBoomMs < 2600) return;
    this.lastSonicBoomMs = nowMs;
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
        subGain.connect(out);
        osc.start(t);
        osc.stop(t + 0.44);

        if (this.boomNoiseBuffer) {
          const noise = this.ctx.createBufferSource();
          noise.buffer = this.boomNoiseBuffer;
          const filter = this.ctx.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.setValueAtTime(480, t);
          filter.frequency.exponentialRampToValueAtTime(75, t + 0.26);
          const nGain = this.ctx.createGain();
          nGain.gain.setValueAtTime(peakGain * 0.85, t);
          nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
          noise.connect(filter);
          filter.connect(nGain);
          nGain.connect(out);
          noise.start(t);
        }
      };

      triggerShockPulse(0.0, 105, 0.48);
      triggerShockPulse(0.09, 82, 0.40);
    } catch {}
  }

  public playExplosion() {
    const out = this.getOutputNode(true);
    if (!this.ctx || !out || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(90, now);
      osc.frequency.exponentialRampToValueAtTime(20, now + 0.4);

      gain.gain.setValueAtTime(0.42, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);

      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.5);
    } catch {}
  }

  public playTargetLock() {
    const out = this.getOutputNode(false);
    if (!this.ctx || !out || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1200, now);

      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.1);
    } catch {}
  }

  public playRingPass() {
    const out = this.getOutputNode(false);
    if (!this.ctx || !out || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, now);
      osc.frequency.setValueAtTime(880, now + 0.1);

      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.35);
    } catch {}
  }

  public playFlareLaunch() {
    const out = this.getOutputNode(true);
    if (!this.ctx || !out || this.isMuted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(980, now);
      osc.frequency.exponentialRampToValueAtTime(320, now + 0.18);

      gain.gain.setValueAtTime(0.20, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.22);
    } catch {}
  }
  public playStructuralImpact(intensity: number = 0.7, isBreakup: boolean = false) {
    const out = this.getOutputNode(true);
    if (!this.ctx || !out || this.isMuted || this.ctx.state !== 'running') return;
    try {
      const now = this.ctx.currentTime;
      const amp = clamp(intensity, 0.2, 1.0);

      // Low structural hull thud
      const thud = this.ctx.createOscillator();
      const thudGain = this.ctx.createGain();
      thud.type = isBreakup ? 'sawtooth' : 'triangle';
      thud.frequency.setValueAtTime(isBreakup ? 132 : 98, now);
      thud.frequency.exponentialRampToValueAtTime(isBreakup ? 24 : 34, now + (isBreakup ? 0.36 : 0.18));
      thudGain.gain.setValueAtTime((isBreakup ? 0.34 : 0.22) * amp, now);
      thudGain.gain.exponentialRampToValueAtTime(0.001, now + (isBreakup ? 0.42 : 0.2));
      thud.connect(thudGain);
      thudGain.connect(out);
      thud.start(now);
      thud.stop(now + (isBreakup ? 0.44 : 0.22));

      // Metallic crunch / shearing burst
      const dur = isBreakup ? 0.44 : 0.18;
      const len = Math.floor(this.ctx.sampleRate * dur);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const t = i / this.ctx.sampleRate;
        const env = Math.exp(-t / (isBreakup ? 0.16 : 0.065));
        const mod = isBreakup ? 0.7 + 0.3 * Math.sin(t * 95) : 1.0;
        ch[i] = (Math.random() * 2 - 1) * env * mod;
      }
      const noise = this.ctx.createBufferSource();
      noise.buffer = buf;
      const filt = this.ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(isBreakup ? 1280 : 680, now);
      filt.frequency.exponentialRampToValueAtTime(isBreakup ? 310 : 280, now + dur);
      filt.Q.setValueAtTime(isBreakup ? 2.1 : 1.4, now);
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime((isBreakup ? 0.36 : 0.22) * amp, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      noise.connect(filt);
      filt.connect(nGain);
      nGain.connect(out);
      noise.start(now);
    } catch {}
  }
}

export const soundEngine = new SoundEngine();
