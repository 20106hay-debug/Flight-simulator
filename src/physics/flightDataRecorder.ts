import { CameraViewMode } from '../types/flight';

export interface FdrSampleFrame {
  timestampSec: number;

  // Aircraft world ECEF kinematics
  posX: number;
  posY: number;
  posZ: number;
  velX: number;
  velY: number;
  velZ: number;
  quatX: number;
  quatY: number;
  quatZ: number;
  quatW: number;

  // Control surfaces & inputs
  pitchInput: number;
  rollInput: number;
  yawInput: number;
  throttle: number;
  flapsLevel: number;
  gearDeployProgress: number;
  gearCompression: number;
  noseWheelSteerRad: number;
  airbrake: boolean;

  // Telemetry snapshot
  speedKmh: number;
  speedKnots: number;
  iasKnots: number;
  tasKnots: number;
  mach: number;
  altitudeMeters: number;
  altitudeFeet: number;
  vsiFpm: number;
  aoaDeg: number;
  pitchDeg: number;
  rollDeg: number;
  headingDeg: number;
  gForce: number;
  latitude: number;
  longitude: number;
  gearDown: boolean;
  wheelBrakes: boolean;
  isOnGround: boolean;
  windSpeedKnots: number;
  windDirectionDeg: number;
  driftDeg: number;
  fpaDeg: number;
  airDensityRatio: number;
  thermalGlowIntensity: number;
  plasmaHeatIntensity: number;
  oatCelsius: number;
  stagnationTempCelsius: number;
  skinTempCelsius: number;
  thermalLoadRatio: number;
  brakeTempRatio: number;
  rcsActive: boolean;
  rcsPitch: number;
  rcsRoll: number;
  rcsYaw: number;

  // Recorded camera pose (floating-origin local + dynamic FOV)
  camMode: CameraViewMode;
  camPosX: number;
  camPosY: number;
  camPosZ: number;
  camQuatX: number;
  camQuatY: number;
  camQuatZ: number;
  camQuatW: number;
  camFov: number;
}

export interface FdrBufferSummary {
  frameCount: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  maxMach: number;
  maxG: number;
  maxAltitudeM: number;
  minAltitudeM: number;
  maxSpeedKnots: number;
}

export interface FdrTelemetryPoint {
  offsetSec: number;
  altitudeMeters: number;
  speedKnots: number;
  mach: number;
  gForce: number;
  throttlePct: number;
}

export type ReplaySpeedMultiplier = 0.5 | 1 | 2 | 4;

export type FlightDebriefGrade = 'S' | 'A' | 'B' | 'C' | 'D';

export interface LandingDebriefReport {
  grade: FlightDebriefGrade;
  score: number; // 0..100
  title: string;
  touchdownVsiFpm: number | null;
  peakSpeedKnots: number;
  peakMach: number;
  peakG: number;
  maxAltitudeM: number;
  durationSec: number;
  advice: string[];
  timestampMs: number;
}

export interface FlightDebriefInput {
  touchdownVsiFpm: number | null;
  peakSpeedKnots: number;
  peakMach: number;
  peakG: number;
  maxAltitudeM: number;
  durationSec: number;
  maxSafeG?: number;
  hasActiveFault?: boolean;
  nowMs?: number;
}

/**
 * Pure landing / flight debrief evaluator producing a tiered grade (S-D),
 * 0..100 score, and actionable Traditional Chinese improvement advice.
 */
export function evaluateFlightDebrief(input: FlightDebriefInput): LandingDebriefReport {
  const safeVsi =
    input.touchdownVsiFpm !== null && Number.isFinite(input.touchdownVsiFpm)
      ? Math.round(input.touchdownVsiFpm)
      : null;
  const absVsi = safeVsi !== null ? Math.abs(safeVsi) : null;
  const peakSpeedKnots = Math.max(0, Number.isFinite(input.peakSpeedKnots) ? input.peakSpeedKnots : 0);
  const peakMach = Math.max(0, Number.isFinite(input.peakMach) ? input.peakMach : 0);
  const peakG = Math.max(0, Number.isFinite(input.peakG) ? input.peakG : 1);
  const maxAltitudeM = Math.max(0, Number.isFinite(input.maxAltitudeM) ? input.maxAltitudeM : 0);
  const durationSec = Math.max(0, Number.isFinite(input.durationSec) ? input.durationSec : 0);
  const maxSafeG = Math.max(2.5, Number.isFinite(input.maxSafeG ?? 9) ? (input.maxSafeG ?? 9) : 9);

  let score = 96;
  const advice: string[] = [];

  if (absVsi !== null) {
    if (absVsi <= 120) {
      score = 100;
    } else if (absVsi <= 220) {
      score = 92;
    } else if (absVsi <= 360) {
      score = 80;
      advice.push('進場拉飄（Flare）可略為提早，將接地垂直速率壓在 200 fpm 內。');
    } else if (absVsi <= 550) {
      score = 64;
      advice.push('下降率偏高，建議進場時放滿襟翼並維持穩定迎角緩降。');
    } else {
      score = 42;
      advice.push('重著陸警示：請提前減速至進場速，接地前輕拉桿平飄緩衝。');
    }
  } else {
    score = 84;
    advice.push('尚未記錄到跑道接地事件，完成起降航線即可獲得完整落地評分。');
  }

  if (peakG > maxSafeG * 1.05) {
    score -= 12;
    advice.push(`最大過載達 ${peakG.toFixed(1)}G 超出建議上限，建議平順施桿以降低機體疲勞。`);
  } else if (peakG > maxSafeG * 0.9) {
    score -= 4;
    advice.push(`高 G 機動逼近結構上限（${peakG.toFixed(1)}G），請留意能量損失。`);
  }

  if (input.hasActiveFault) {
    score = Math.min(100, score + 6);
    advice.push('已於異常狀態完成處置，建議於地面點擊「全面維修」歸零損耗。');
  }

  if (advice.length === 0) {
    advice.push(
      peakMach >= 1.0
        ? '完美掌控超音速航段與絲滑接地，表現達教官級水準。'
        : '姿態控制與拉飄時機極佳，可挑戰側風或故障進場訓練。'
    );
  }

  const clampedScore = Math.max(0, Math.min(100, Math.round(score)));
  const grade: FlightDebriefGrade =
    clampedScore >= 93
      ? 'S'
      : clampedScore >= 82
      ? 'A'
      : clampedScore >= 70
      ? 'B'
      : clampedScore >= 55
      ? 'C'
      : 'D';

  const titleMap: Record<FlightDebriefGrade, string> = {
    S: '絲滑大師接地',
    A: '穩定優秀進場',
    B: '標準安全落地',
    C: '偏重進場接地',
    D: '重著陸警示',
  };

  return {
    grade,
    score: clampedScore,
    title: absVsi !== null ? titleMap[grade] : '航段飛行摘要',
    touchdownVsiFpm: safeVsi,
    peakSpeedKnots: Math.round(peakSpeedKnots),
    peakMach: Number(peakMach.toFixed(2)),
    peakG: Number(peakG.toFixed(2)),
    maxAltitudeM: Math.round(maxAltitudeM),
    durationSec: Number(durationSec.toFixed(1)),
    advice: advice.slice(0, 3),
    timestampMs: input.nowMs ?? Date.now(),
  };
}

export function createEmptyFdrFrame(): FdrSampleFrame {
  return {
    timestampSec: 0,
    posX: 0,
    posY: 0,
    posZ: 0,
    velX: 0,
    velY: 0,
    velZ: 0,
    quatX: 0,
    quatY: 0,
    quatZ: 0,
    quatW: 1,
    pitchInput: 0,
    rollInput: 0,
    yawInput: 0,
    throttle: 0,
    flapsLevel: 0,
    gearDeployProgress: 0,
    gearCompression: 0,
    noseWheelSteerRad: 0,
    airbrake: false,
    speedKmh: 0,
    speedKnots: 0,
    iasKnots: 0,
    tasKnots: 0,
    mach: 0,
    altitudeMeters: 0,
    altitudeFeet: 0,
    vsiFpm: 0,
    aoaDeg: 0,
    pitchDeg: 0,
    rollDeg: 0,
    headingDeg: 0,
    gForce: 1,
    latitude: 0,
    longitude: 0,
    gearDown: false,
    wheelBrakes: false,
    isOnGround: false,
    windSpeedKnots: 0,
    windDirectionDeg: 0,
    driftDeg: 0,
    fpaDeg: 0,
    airDensityRatio: 1,
    thermalGlowIntensity: 0,
    plasmaHeatIntensity: 0,
    oatCelsius: 15,
    stagnationTempCelsius: 15,
    skinTempCelsius: 15,
    thermalLoadRatio: 0,
    brakeTempRatio: 0,
    rcsActive: false,
    rcsPitch: 0,
    rcsRoll: 0,
    rcsYaw: 0,
    camMode: 'chase',
    camPosX: 0,
    camPosY: 6,
    camPosZ: 34,
    camQuatX: 0,
    camQuatY: 0,
    camQuatZ: 0,
    camQuatW: 1,
    camFov: 65,
  };
}

export function copyFdrFrame(src: FdrSampleFrame, dst: FdrSampleFrame): void {
  dst.timestampSec = src.timestampSec;
  dst.posX = src.posX;
  dst.posY = src.posY;
  dst.posZ = src.posZ;
  dst.velX = src.velX;
  dst.velY = src.velY;
  dst.velZ = src.velZ;
  dst.quatX = src.quatX;
  dst.quatY = src.quatY;
  dst.quatZ = src.quatZ;
  dst.quatW = src.quatW;
  dst.pitchInput = src.pitchInput;
  dst.rollInput = src.rollInput;
  dst.yawInput = src.yawInput;
  dst.throttle = src.throttle;
  dst.flapsLevel = src.flapsLevel;
  dst.gearDeployProgress = src.gearDeployProgress;
  dst.gearCompression = src.gearCompression;
  dst.noseWheelSteerRad = src.noseWheelSteerRad;
  dst.airbrake = src.airbrake;
  dst.speedKmh = src.speedKmh;
  dst.speedKnots = src.speedKnots;
  dst.iasKnots = src.iasKnots;
  dst.tasKnots = src.tasKnots;
  dst.mach = src.mach;
  dst.altitudeMeters = src.altitudeMeters;
  dst.altitudeFeet = src.altitudeFeet;
  dst.vsiFpm = src.vsiFpm;
  dst.aoaDeg = src.aoaDeg;
  dst.pitchDeg = src.pitchDeg;
  dst.rollDeg = src.rollDeg;
  dst.headingDeg = src.headingDeg;
  dst.gForce = src.gForce;
  dst.latitude = src.latitude;
  dst.longitude = src.longitude;
  dst.gearDown = src.gearDown;
  dst.wheelBrakes = src.wheelBrakes;
  dst.isOnGround = src.isOnGround;
  dst.windSpeedKnots = src.windSpeedKnots;
  dst.windDirectionDeg = src.windDirectionDeg;
  dst.driftDeg = src.driftDeg;
  dst.fpaDeg = src.fpaDeg;
  dst.airDensityRatio = src.airDensityRatio;
  dst.thermalGlowIntensity = src.thermalGlowIntensity;
  dst.plasmaHeatIntensity = src.plasmaHeatIntensity;
  dst.oatCelsius = src.oatCelsius;
  dst.stagnationTempCelsius = src.stagnationTempCelsius;
  dst.skinTempCelsius = src.skinTempCelsius;
  dst.thermalLoadRatio = src.thermalLoadRatio;
  dst.brakeTempRatio = src.brakeTempRatio;
  dst.rcsActive = src.rcsActive;
  dst.rcsPitch = src.rcsPitch;
  dst.rcsRoll = src.rcsRoll;
  dst.rcsYaw = src.rcsYaw;
  dst.camMode = src.camMode;
  dst.camPosX = src.camPosX;
  dst.camPosY = src.camPosY;
  dst.camPosZ = src.camPosZ;
  dst.camQuatX = src.camQuatX;
  dst.camQuatY = src.camQuatY;
  dst.camQuatZ = src.camQuatZ;
  dst.camQuatW = src.camQuatW;
  dst.camFov = src.camFov;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngleDeg(a: number, b: number, t: number): number {
  const diff = ((b - a + 540) % 360) - 180;
  return (((a + diff * t) % 360) + 360) % 360;
}

function slerpQuatComponents(
  ax: number,
  ay: number,
  az: number,
  aw: number,
  bx: number,
  by: number,
  bz: number,
  bw: number,
  t: number
): [number, number, number, number] {
  let cosHalfTheta = ax * bx + ay * by + az * bz + aw * bw;
  let tx = bx;
  let ty = by;
  let tz = bz;
  let tw = bw;
  if (cosHalfTheta < 0) {
    cosHalfTheta = -cosHalfTheta;
    tx = -tx;
    ty = -ty;
    tz = -tz;
    tw = -tw;
  }

  let rx: number;
  let ry: number;
  let rz: number;
  let rw: number;
  if (cosHalfTheta > 0.9995) {
    rx = lerp(ax, tx, t);
    ry = lerp(ay, ty, t);
    rz = lerp(az, tz, t);
    rw = lerp(aw, tw, t);
  } else {
    const halfTheta = Math.acos(Math.max(-1, Math.min(1, cosHalfTheta)));
    const sinHalfTheta = Math.sqrt(Math.max(0, 1 - cosHalfTheta * cosHalfTheta));
    if (sinHalfTheta < 1e-5) {
      rx = 0.5 * (ax + tx);
      ry = 0.5 * (ay + ty);
      rz = 0.5 * (az + tz);
      rw = 0.5 * (aw + tw);
    } else {
      const ratioA = Math.sin((1 - t) * halfTheta) / sinHalfTheta;
      const ratioB = Math.sin(t * halfTheta) / sinHalfTheta;
      rx = ax * ratioA + tx * ratioB;
      ry = ay * ratioA + ty * ratioB;
      rz = az * ratioA + tz * ratioB;
      rw = aw * ratioA + tw * ratioB;
    }
  }

  const len = Math.hypot(rx, ry, rz, rw) || 1;
  return [rx / len, ry / len, rz / len, rw / len];
}

export function advanceReplayCursor(
  cursorSec: number,
  dtSec: number,
  speedMultiplier: number,
  startSec: number,
  endSec: number,
  loop: boolean = false
): { nextCursorSec: number; isPlaying: boolean } {
  const safeStart = Math.min(startSec, endSec);
  const safeEnd = Math.max(startSec, endSec);
  const next = cursorSec + Math.max(0, dtSec) * speedMultiplier;
  if (next >= safeEnd) {
    if (loop && safeEnd > safeStart) {
      const span = safeEnd - safeStart;
      const wrapped = safeStart + ((next - safeStart) % span);
      return { nextCursorSec: wrapped, isPlaying: true };
    }
    return { nextCursorSec: safeEnd, isPlaying: false };
  }
  return { nextCursorSec: Math.max(safeStart, next), isPlaying: true };
}

/**
 * Zero-GC fixed-capacity circular ring buffer recording the trailing 60 seconds
 * of aircraft telemetry, world ECEF coordinates, control surfaces, and camera pose.
 */
export class FlightDataRecorder {
  public readonly maxDurationSec: number;
  public readonly sampleIntervalSec: number;
  public readonly capacity: number;

  private readonly slots: FdrSampleFrame[];
  private head = 0;
  private count = 0;
  private lastSampleTimeSec = -Infinity;

  // Session-lifetime flight peaks (4 scalar numbers, zero extra array retention)
  private peakMach = 0;
  private peakSpeedKnots = 0;
  private peakG = 1;
  private peakAltitudeM = 0;
  private lastTouchdownVsiFpm: number | null = null;
  private sessionStartSec: number | null = null;
  private sessionEndSec = 0;

  constructor(maxDurationSec: number = 60, sampleIntervalSec: number = 0.05) {
    this.maxDurationSec = Math.max(1, maxDurationSec);
    this.sampleIntervalSec = Math.max(0.01, sampleIntervalSec);
    // +16 guard slots so integer/float boundary ticks never force premature eviction
    this.capacity = Math.ceil(this.maxDurationSec / this.sampleIntervalSec) + 16;
    this.slots = Array.from({ length: this.capacity }, () => createEmptyFdrFrame());
  }

  public clear(): void {
    this.head = 0;
    this.count = 0;
    this.lastSampleTimeSec = -Infinity;
    this.peakMach = 0;
    this.peakSpeedKnots = 0;
    this.peakG = 1;
    this.peakAltitudeM = 0;
    this.lastTouchdownVsiFpm = null;
    this.sessionStartSec = null;
    this.sessionEndSec = 0;
  }

  /**
   * Approximate worst-case JS heap footprint for this fixed-capacity ring buffer.
   * Each FdrSampleFrame stores ~62 numeric/boolean fields (~560 bytes in V8).
   */
  public getEstimatedMemoryBytes(): number {
    return this.capacity * 560;
  }

  public recordTouchdown(vsiFpm: number): void {
    if (Number.isFinite(vsiFpm)) {
      this.lastTouchdownVsiFpm = Math.round(vsiFpm);
    }
  }

  public getSessionPeaks(): {
    peakMach: number;
    peakSpeedKnots: number;
    peakG: number;
    peakAltitudeM: number;
    lastTouchdownVsiFpm: number | null;
    sessionDurationSec: number;
  } {
    const duration =
      this.sessionStartSec !== null
        ? Math.max(0, this.sessionEndSec - this.sessionStartSec)
        : 0;
    return {
      peakMach: this.peakMach,
      peakSpeedKnots: this.peakSpeedKnots,
      peakG: this.peakG,
      peakAltitudeM: this.peakAltitudeM,
      lastTouchdownVsiFpm: this.lastTouchdownVsiFpm,
      sessionDurationSec: duration,
    };
  }

  public buildDebriefReport(options?: {
    touchdownVsiFpm?: number | null;
    maxSafeG?: number;
    hasActiveFault?: boolean;
  }): LandingDebriefReport {
    const summary = this.getSummary();
    const durationSec =
      this.sessionStartSec !== null
        ? Math.max(summary.durationSec, this.sessionEndSec - this.sessionStartSec)
        : summary.durationSec;
    return evaluateFlightDebrief({
      touchdownVsiFpm:
        options?.touchdownVsiFpm !== undefined
          ? options.touchdownVsiFpm
          : this.lastTouchdownVsiFpm,
      peakSpeedKnots: Math.max(summary.maxSpeedKnots, this.peakSpeedKnots),
      peakMach: Math.max(summary.maxMach, this.peakMach),
      peakG: Math.max(summary.maxG, this.peakG),
      maxAltitudeM: Math.max(summary.maxAltitudeM, this.peakAltitudeM),
      durationSec,
      maxSafeG: options?.maxSafeG,
      hasActiveFault: options?.hasActiveFault,
    });
  }

  public getFrameCount(): number {
    return this.count;
  }

  public getTimeRange(): { startSec: number; endSec: number; durationSec: number } {
    if (this.count === 0) {
      return { startSec: 0, endSec: 0, durationSec: 0 };
    }
    const startSec = this.slots[this.head].timestampSec;
    const tailIdx = (this.head + this.count - 1) % this.capacity;
    const endSec = this.slots[tailIdx].timestampSec;
    return {
      startSec,
      endSec,
      durationSec: Math.max(0, endSec - startSec),
    };
  }

  public getDurationSec(): number {
    return this.getTimeRange().durationSec;
  }

  /**
   * Append a frame in-place (Zero-GC) if the sample interval has elapsed,
   * and evict samples older than `maxDurationSec`.
   */
  public record(timeSec: number, sample: FdrSampleFrame): boolean {
    if (!Number.isFinite(timeSec)) return false;

    if (this.count > 0) {
      const tailIdx = (this.head + this.count - 1) % this.capacity;
      const latestTs = this.slots[tailIdx].timestampSec;
      if (timeSec < latestTs - 0.1) {
        this.clear();
      } else if (timeSec - this.lastSampleTimeSec < this.sampleIntervalSec - 1e-6) {
        return false;
      }
    }

    let writeIdx: number;
    if (this.count < this.capacity) {
      writeIdx = (this.head + this.count) % this.capacity;
      this.count += 1;
    } else {
      writeIdx = this.head;
      this.head = (this.head + 1) % this.capacity;
    }

    const dst = this.slots[writeIdx];
    copyFdrFrame(sample, dst);
    dst.timestampSec = timeSec;
    this.lastSampleTimeSec = timeSec;

    // Update session-lifetime scalar peaks without retaining old slots
    if (this.sessionStartSec === null) this.sessionStartSec = timeSec;
    this.sessionEndSec = timeSec;
    if (dst.mach > this.peakMach) this.peakMach = dst.mach;
    if (dst.speedKnots > this.peakSpeedKnots) this.peakSpeedKnots = dst.speedKnots;
    if (dst.gForce > this.peakG) this.peakG = dst.gForce;
    if (dst.altitudeMeters > this.peakAltitudeM) this.peakAltitudeM = dst.altitudeMeters;

    // Trim frames older than trailing maxDurationSec window
    const cutoff = timeSec - this.maxDurationSec - 1e-6;
    while (this.count > 1 && this.slots[this.head].timestampSec < cutoff) {
      this.head = (this.head + 1) % this.capacity;
      this.count -= 1;
    }

    return true;
  }

  /**
   * Sample interpolated telemetry & camera pose at `queryTimeSec` into caller-owned `out`.
   * Zero allocations on the hot path.
   */
  public sampleInto(queryTimeSec: number, out: FdrSampleFrame): boolean {
    if (this.count === 0) return false;
    if (this.count === 1) {
      copyFdrFrame(this.slots[this.head], out);
      return true;
    }

    const first = this.slots[this.head];
    const lastIdx = (this.head + this.count - 1) % this.capacity;
    const last = this.slots[lastIdx];

    if (queryTimeSec <= first.timestampSec) {
      copyFdrFrame(first, out);
      return true;
    }
    if (queryTimeSec >= last.timestampSec) {
      copyFdrFrame(last, out);
      return true;
    }

    // Binary search in ring order [0 .. count - 1]
    let lo = 0;
    let hi = this.count - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      const midSlot = this.slots[(this.head + mid) % this.capacity];
      if (midSlot.timestampSec <= queryTimeSec) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    const f0 = this.slots[(this.head + lo) % this.capacity];
    const f1 = this.slots[(this.head + hi) % this.capacity];
    const span = f1.timestampSec - f0.timestampSec;
    const alpha = span > 1e-6 ? Math.max(0, Math.min(1, (queryTimeSec - f0.timestampSec) / span)) : 0;

    out.timestampSec = lerp(f0.timestampSec, f1.timestampSec, alpha);
    out.posX = lerp(f0.posX, f1.posX, alpha);
    out.posY = lerp(f0.posY, f1.posY, alpha);
    out.posZ = lerp(f0.posZ, f1.posZ, alpha);
    out.velX = lerp(f0.velX, f1.velX, alpha);
    out.velY = lerp(f0.velY, f1.velY, alpha);
    out.velZ = lerp(f0.velZ, f1.velZ, alpha);

    const [qx, qy, qz, qw] = slerpQuatComponents(
      f0.quatX,
      f0.quatY,
      f0.quatZ,
      f0.quatW,
      f1.quatX,
      f1.quatY,
      f1.quatZ,
      f1.quatW,
      alpha
    );
    out.quatX = qx;
    out.quatY = qy;
    out.quatZ = qz;
    out.quatW = qw;

    out.pitchInput = lerp(f0.pitchInput, f1.pitchInput, alpha);
    out.rollInput = lerp(f0.rollInput, f1.rollInput, alpha);
    out.yawInput = lerp(f0.yawInput, f1.yawInput, alpha);
    out.throttle = lerp(f0.throttle, f1.throttle, alpha);
    out.flapsLevel = alpha < 0.5 ? f0.flapsLevel : f1.flapsLevel;
    out.gearDeployProgress = lerp(f0.gearDeployProgress, f1.gearDeployProgress, alpha);
    out.gearCompression = lerp(f0.gearCompression, f1.gearCompression, alpha);
    out.noseWheelSteerRad = lerp(f0.noseWheelSteerRad, f1.noseWheelSteerRad, alpha);
    out.airbrake = alpha < 0.5 ? f0.airbrake : f1.airbrake;

    out.speedKmh = lerp(f0.speedKmh, f1.speedKmh, alpha);
    out.speedKnots = lerp(f0.speedKnots, f1.speedKnots, alpha);
    out.iasKnots = lerp(f0.iasKnots, f1.iasKnots, alpha);
    out.tasKnots = lerp(f0.tasKnots, f1.tasKnots, alpha);
    out.mach = lerp(f0.mach, f1.mach, alpha);
    out.altitudeMeters = lerp(f0.altitudeMeters, f1.altitudeMeters, alpha);
    out.altitudeFeet = lerp(f0.altitudeFeet, f1.altitudeFeet, alpha);
    out.vsiFpm = lerp(f0.vsiFpm, f1.vsiFpm, alpha);
    out.aoaDeg = lerp(f0.aoaDeg, f1.aoaDeg, alpha);
    out.pitchDeg = lerp(f0.pitchDeg, f1.pitchDeg, alpha);
    out.rollDeg = lerpAngleDeg(f0.rollDeg, f1.rollDeg, alpha);
    // Normalize rollDeg back to [-180, 180]
    if (out.rollDeg > 180) out.rollDeg -= 360;
    out.headingDeg = lerpAngleDeg(f0.headingDeg, f1.headingDeg, alpha);
    out.gForce = lerp(f0.gForce, f1.gForce, alpha);
    out.latitude = lerp(f0.latitude, f1.latitude, alpha);
    out.longitude = lerp(f0.longitude, f1.longitude, alpha);
    out.gearDown = alpha < 0.5 ? f0.gearDown : f1.gearDown;
    out.wheelBrakes = alpha < 0.5 ? f0.wheelBrakes : f1.wheelBrakes;
    out.isOnGround = alpha < 0.5 ? f0.isOnGround : f1.isOnGround;
    out.windSpeedKnots = lerp(f0.windSpeedKnots, f1.windSpeedKnots, alpha);
    out.windDirectionDeg = lerpAngleDeg(f0.windDirectionDeg, f1.windDirectionDeg, alpha);
    out.driftDeg = lerp(f0.driftDeg, f1.driftDeg, alpha);
    out.fpaDeg = lerp(f0.fpaDeg, f1.fpaDeg, alpha);
    out.airDensityRatio = lerp(f0.airDensityRatio, f1.airDensityRatio, alpha);
    out.thermalGlowIntensity = lerp(f0.thermalGlowIntensity, f1.thermalGlowIntensity, alpha);
    out.plasmaHeatIntensity = lerp(f0.plasmaHeatIntensity, f1.plasmaHeatIntensity, alpha);
    out.oatCelsius = lerp(f0.oatCelsius, f1.oatCelsius, alpha);
    out.stagnationTempCelsius = lerp(f0.stagnationTempCelsius, f1.stagnationTempCelsius, alpha);
    out.skinTempCelsius = lerp(f0.skinTempCelsius, f1.skinTempCelsius, alpha);
    out.thermalLoadRatio = lerp(f0.thermalLoadRatio, f1.thermalLoadRatio, alpha);
    out.brakeTempRatio = lerp(f0.brakeTempRatio, f1.brakeTempRatio, alpha);
    out.rcsActive = alpha < 0.5 ? f0.rcsActive : f1.rcsActive;
    out.rcsPitch = lerp(f0.rcsPitch, f1.rcsPitch, alpha);
    out.rcsRoll = lerp(f0.rcsRoll, f1.rcsRoll, alpha);
    out.rcsYaw = lerp(f0.rcsYaw, f1.rcsYaw, alpha);

    out.camMode = alpha < 0.5 ? f0.camMode : f1.camMode;
    out.camPosX = lerp(f0.camPosX, f1.camPosX, alpha);
    out.camPosY = lerp(f0.camPosY, f1.camPosY, alpha);
    out.camPosZ = lerp(f0.camPosZ, f1.camPosZ, alpha);
    const [cqx, cqy, cqz, cqw] = slerpQuatComponents(
      f0.camQuatX,
      f0.camQuatY,
      f0.camQuatZ,
      f0.camQuatW,
      f1.camQuatX,
      f1.camQuatY,
      f1.camQuatZ,
      f1.camQuatW,
      alpha
    );
    out.camQuatX = cqx;
    out.camQuatY = cqy;
    out.camQuatZ = cqz;
    out.camQuatW = cqw;
    out.camFov = lerp(f0.camFov, f1.camFov, alpha);

    return true;
  }

  public getSummary(): FdrBufferSummary {
    if (this.count === 0) {
      return {
        frameCount: 0,
        startSec: 0,
        endSec: 0,
        durationSec: 0,
        maxMach: 0,
        maxG: 1,
        maxAltitudeM: 0,
        minAltitudeM: 0,
        maxSpeedKnots: 0,
      };
    }

    let maxMach = 0;
    let maxG = -Infinity;
    let maxAltitudeM = -Infinity;
    let minAltitudeM = Infinity;
    let maxSpeedKnots = 0;

    for (let i = 0; i < this.count; i++) {
      const f = this.slots[(this.head + i) % this.capacity];
      if (f.mach > maxMach) maxMach = f.mach;
      if (f.gForce > maxG) maxG = f.gForce;
      if (f.altitudeMeters > maxAltitudeM) maxAltitudeM = f.altitudeMeters;
      if (f.altitudeMeters < minAltitudeM) minAltitudeM = f.altitudeMeters;
      if (f.speedKnots > maxSpeedKnots) maxSpeedKnots = f.speedKnots;
    }

    const { startSec, endSec, durationSec } = this.getTimeRange();
    return {
      frameCount: this.count,
      startSec,
      endSec,
      durationSec,
      maxMach,
      maxG: Number.isFinite(maxG) ? maxG : 1,
      maxAltitudeM: Number.isFinite(maxAltitudeM) ? maxAltitudeM : 0,
      minAltitudeM: Number.isFinite(minAltitudeM) ? minAltitudeM : 0,
      maxSpeedKnots,
    };
  }

  /**
   * Export downsampled telemetry time-series (altitude, speed, G-force)
   * relative to the start of the active 60-second buffer for Recharts visualization.
   */
  public exportTelemetrySeries(maxPoints: number = 160): FdrTelemetryPoint[] {
    if (this.count === 0) return [];
    const safeMax = Math.max(2, Math.floor(maxPoints));
    const startSec = this.slots[this.head].timestampSec;
    const points: FdrTelemetryPoint[] = [];

    const pushSlot = (slotIdx: number) => {
      const f = this.slots[(this.head + slotIdx) % this.capacity];
      points.push({
        offsetSec: Number(Math.max(0, f.timestampSec - startSec).toFixed(2)),
        altitudeMeters: Math.round(f.altitudeMeters),
        speedKnots: Math.round(f.speedKnots),
        mach: Number(f.mach.toFixed(2)),
        gForce: Number(f.gForce.toFixed(2)),
        throttlePct: Math.round(f.throttle * 100),
      });
    };

    if (this.count <= safeMax) {
      for (let i = 0; i < this.count; i++) {
        pushSlot(i);
      }
      return points;
    }

    const step = (this.count - 1) / (safeMax - 1);
    let lastPushed = -1;
    for (let p = 0; p < safeMax; p++) {
      const idx = p === safeMax - 1 ? this.count - 1 : Math.round(p * step);
      if (idx !== lastPushed) {
        pushSlot(idx);
        lastPushed = idx;
      }
    }
    return points;
  }
}
