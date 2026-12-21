export interface PilotHeadState {
  verticalSagM: number;
  fwdSurgeM: number;
  lateralLeanM: number;
  bankTiltRad: number;
  lookTurnYawRad: number;
  lookTurnPitchRad: number;
}

export function createPilotHeadState(): PilotHeadState {
  return {
    verticalSagM: 0,
    fwdSurgeM: 0,
    lateralLeanM: 0,
    bankTiltRad: 0,
    lookTurnYawRad: 0,
    lookTurnPitchRad: 0,
  };
}

export interface PilotHeadInput {
  dt: number;
  isOnGround: boolean;
  gForce: number;
  throttle: number;
  mach: number;
  rollInput: number;
  pitchInput: number;
  yawInput: number;
  rollDeg: number;
  driftDeg: number;
  airbrake: boolean;
  turbulenceIntensity: number;
  speedKmh: number;
  isOnPavedRunway: boolean;
  touchdownJolt: number;
  cannonRecoilTimer: number;
  freeLookYawOffset: number;
  freeLookPitchOffset: number;
  hasRocketEngine?: boolean;
  thermalGlowIntensity?: number;
  thermalLoadRatio?: number;
  aoaDeg?: number;
  isStalled?: boolean;
  sonicBoomImpulse?: number;
}

export interface PilotHeadOutput {
  verticalSagM: number;
  fwdSurgeM: number;
  lateralLeanM: number;
  bankTiltRad: number;
  lookTurnYawRad: number;
  lookTurnPitchRad: number;
  vibrationAmpM: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

/**
 * Pure frame-rate-independent DCS/MSFS-inspired pilot neck inertia, G-compression,
 * centrifugal lateral sway, look-into-turn anticipation, and airframe buffet vibration.
 */
export function computePilotHeadDynamics(
  state: PilotHeadState,
  input: PilotHeadInput
): PilotHeadOutput {
  const dt = clamp(Number.isFinite(input.dt) ? input.dt : 0.016, 0.0001, 0.1);
  const gDelta = Number.isFinite(input.gForce) ? input.gForce - 1.0 : 0;

  // High positive G compresses torso/neck downward & pushes helmet back; negative G floats upward slightly
  const targetSag = input.isOnGround
    ? 0
    : clamp(gDelta * 0.0115, -0.048, 0.072);
  const rocketThrustSurge = input.hasRocketEngine && input.throttle > 0.04 ? input.throttle * 0.022 : 0;
  const targetSurge = clamp(
    (input.throttle - 0.55) * 0.032 + Math.max(0, gDelta) * 0.004 + rocketThrustSurge,
    -0.02,
    0.052
  );

  // Centrifugal lateral lean & subtle head roll into turn/sideslip
  const slipFactor = clamp((input.driftDeg || 0) / 14, -1, 1);
  const rollCmd = clamp(input.rollInput || 0, -1, 1);
  const yawCmd = clamp(input.yawInput || 0, -1, 1);

  const targetLateral = input.isOnGround
    ? clamp(-yawCmd * 0.018, -0.025, 0.025)
    : clamp(-rollCmd * 0.026 - slipFactor * 0.022, -0.042, 0.042);

  const targetBankTilt = input.isOnGround
    ? 0
    : clamp(-rollCmd * 0.038 - slipFactor * 0.024, -0.058, 0.058);

  // Look-into-turn anticipation scales down automatically if pilot is actively free-looking off-axis
  const freeLookMag = Math.hypot(input.freeLookYawOffset || 0, input.freeLookPitchOffset || 0);
  const lookAssistScale = input.isOnGround ? 0.15 : clamp(1 - freeLookMag / 0.45, 0.15, 1.0);

  const bankRad = ((input.rollDeg || 0) * Math.PI) / 180;
  const bankTurnSin = Math.sin(clamp(bankRad, -1.3, 1.3));
  const targetTurnYaw =
    clamp((-bankTurnSin * 0.055 - rollCmd * 0.024 - yawCmd * 0.02) * lookAssistScale, -0.085, 0.085);
  const targetTurnPitch =
    clamp((Math.max(0, input.pitchInput || 0) * 0.032 + Math.max(0, gDelta) * 0.0065) * lookAssistScale, -0.02, 0.048);

  state.verticalSagM = damp(state.verticalSagM, targetSag, 8.2, dt);
  state.fwdSurgeM = damp(state.fwdSurgeM, targetSurge, 6.8, dt);
  state.lateralLeanM = damp(state.lateralLeanM, targetLateral, 7.5, dt);
  state.bankTiltRad = damp(state.bankTiltRad, targetBankTilt, 7.8, dt);
  state.lookTurnYawRad = damp(state.lookTurnYawRad, targetTurnYaw, 4.5, dt);
  state.lookTurnPitchRad = damp(state.lookTurnPitchRad, targetTurnPitch, 5.2, dt);

  // Multi-source cockpit micro-vibration (kept compact & crisp so HUD symbology never blurs)
  const buffetWindow = !input.isOnGround ? Math.max(0, 1 - Math.abs((input.mach || 0) - 0.995) / 0.05) : 0;
  const highGShudder = !input.isOnGround ? Math.max(0, ((input.gForce || 1) - 4.8) / 4.2) * 0.022 : 0;
  const abRumble = input.throttle > 0.85 ? ((input.throttle - 0.85) / 0.15) * 0.017 : 0;
  const rocketChamberRumble =
    input.hasRocketEngine && input.throttle > 0.05 ? (0.008 + input.throttle * 0.018) : 0;
  const hypersonicThermalBuffet =
    !input.isOnGround && (input.thermalGlowIntensity ?? 0) > 0.08
      ? clamp(input.thermalGlowIntensity ?? 0, 0, 1) * 0.012
      : 0;
  const thermalStressShudder =
    !input.isOnGround && (input.thermalLoadRatio ?? 0) > 0.78
      ? clamp(((input.thermalLoadRatio ?? 0) - 0.78) / 0.28, 0, 1.25) * 0.011
      : 0;
  const airbrakeBuffet = !input.isOnGround && input.airbrake && input.speedKmh > 260
    ? clamp((input.speedKmh - 260) / 700, 0.15, 1.0) * 0.014
    : 0;
  const turbShake = !input.isOnGround ? clamp(input.turbulenceIntensity || 0, 0, 1.5) * 0.02 : 0;
  const groundRollVib = input.isOnGround && input.speedKmh > 18
    ? Math.min(1, input.speedKmh / 220) * (input.isOnPavedRunway ? 0.007 : 0.019)
    : 0;
  const touchdownVib = clamp(input.touchdownJolt || 0, 0, 1) * 0.028;
  const cannonVib = input.cannonRecoilTimer > 0 ? clamp(input.cannonRecoilTimer / 0.08, 0, 1) * 0.018 : 0;
  const absAoa = Math.abs(input.aoaDeg ?? 0);
  const stallBuffetVib = !input.isOnGround
    ? (input.isStalled ? 0.019 : absAoa > 15 ? clamp((absAoa - 15) / 10, 0, 1) * 0.012 : 0)
    : 0;
  const sonicBoomVib = clamp(input.sonicBoomImpulse ?? 0, 0, 1) * 0.024;

  // Clamp peak micro-vibration so collimated HUD symbology remains crisp in extreme maneuvers
  const vibrationAmpM = Math.min(
    0.068,
    buffetWindow * 0.026 +
      highGShudder +
      abRumble +
      rocketChamberRumble +
      hypersonicThermalBuffet +
      thermalStressShudder +
      airbrakeBuffet +
      turbShake +
      groundRollVib +
      touchdownVib +
      cannonVib +
      stallBuffetVib +
      sonicBoomVib
  );

  return {
    verticalSagM: state.verticalSagM,
    fwdSurgeM: state.fwdSurgeM,
    lateralLeanM: state.lateralLeanM,
    bankTiltRad: state.bankTiltRad,
    lookTurnYawRad: state.lookTurnYawRad,
    lookTurnPitchRad: state.lookTurnPitchRad,
    vibrationAmpM,
  };
}

export interface NdcCorner {
  x: number;
  y: number;
  z: number;
}

export interface CollimatedHudProjectionInput {
  cornersNdc: [NdcCorner, NdcCorner, NdcCorner, NdcCorner];
  boresightNdc: NdcCorner;
  viewportWidth: number;
  viewportHeight: number;
  daylightFactor: number;
  sunFacingScore?: number; // 0..1 when looking near sun
}

export interface CollimatedHudOpticsState {
  inCockpit: boolean;
  visible: boolean;
  /** Screen percentage bounding box of the physical 3D combiner glass [0..100] */
  clipLeftPct: number;
  clipTopPct: number;
  clipRightPct: number;
  clipBottomPct: number;
  /** Collimated boresight pixel offset relative to screen center */
  boresightOffsetXPx: number;
  boresightOffsetYPx: number;
  /** True boresight screen percentage [0..100] */
  boresightXPct: number;
  boresightYPct: number;
  /** Adaptive combiner phosphor brightness & daylight contrast [0.65..1.35] */
  contrastFactor: number;
  /** Subtle dichroic glare wash intensity [0..1] when sun hits combiner */
  glareWash: number;
}

/**
 * Converts projected 3D combiner glass corners and aircraft infinity boresight
 * into exact screen-space clipping aperture + collimated optical reticle shift.
 */
export function computeCollimatedHudProjection(
  input: CollimatedHudProjectionInput
): CollimatedHudOpticsState {
  const vw = Math.max(1, input.viewportWidth);
  const vh = Math.max(1, input.viewportHeight);
  const day = clamp(Number.isFinite(input.daylightFactor) ? input.daylightFactor : 1, 0.05, 1);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let validCount = 0;

  for (let i = 0; i < 4; i++) {
    const c = input.cornersNdc[i];
    if (!Number.isFinite(c.x) || !Number.isFinite(c.y) || !Number.isFinite(c.z)) continue;
    // Points behind near plane (z > 1) are outside forward view cone
    if (c.z < -1.0 || c.z > 1.0) continue;
    validCount++;
    const xPct = (c.x * 0.5 + 0.5) * 100;
    const yPct = (-c.y * 0.5 + 0.5) * 100;
    if (xPct < minX) minX = xPct;
    if (xPct > maxX) maxX = xPct;
    if (yPct < minY) minY = yPct;
    if (yPct > maxY) maxY = yPct;
  }

  const b = input.boresightNdc;
  const bInFront = Number.isFinite(b.z) && b.z >= -1 && b.z <= 1;
  const boresightXPct = bInFront ? (b.x * 0.5 + 0.5) * 100 : 50;
  const boresightYPct = bInFront ? (-b.y * 0.5 + 0.5) * 100 : 50;

  const clipLeftPct = validCount >= 2 ? clamp(minX, 0, 100) : 0;
  const clipRightPct = validCount >= 2 ? clamp(maxX, 0, 100) : 0;
  const clipTopPct = validCount >= 2 ? clamp(minY, 0, 100) : 0;
  const clipBottomPct = validCount >= 2 ? clamp(maxY, 0, 100) : 0;

  const visible =
    validCount >= 2 &&
    bInFront &&
    clipRightPct - clipLeftPct > 2.5 &&
    clipBottomPct - clipTopPct > 2.5;

  const boresightOffsetXPx = bInFront ? ((boresightXPct - 50) / 100) * vw : 0;
  const boresightOffsetYPx = bInFront ? ((boresightYPct - 50) / 100) * vh : 0;

  // Noon sunlight boosts HUD phosphor luminance to remain crisp; night softens glow to preserve NVG dark adaptation
  const contrastFactor = clamp(0.76 + day * 0.44, 0.72, 1.25);
  const sunFacing = clamp(input.sunFacingScore ?? 0, 0, 1);
  const glareWash = clamp(day * (0.14 + sunFacing * 0.42), 0.03, 0.65);

  return {
    inCockpit: true,
    visible,
    clipLeftPct,
    clipTopPct,
    clipRightPct,
    clipBottomPct,
    boresightOffsetXPx,
    boresightOffsetYPx,
    boresightXPct,
    boresightYPct,
    contrastFactor,
    glareWash,
  };
}

export type CanopyOpticsPresetId =
  | 'gold-ito'
  | 'emerald-ar'
  | 'cyan-ar'
  | 'airliner-heated'
  | 'x15-quartz'
  | 'hypersonic-quartz'
  | 'armored-clear';

export interface AircraftCanopyOpticsSpec {
  presetId: CanopyOpticsPresetId;
  coatingHex: string;
  coatingStrength: number;
  fresnelF0: number;
  fresnelPower: number;
  interiorReflectGain: number;
  hasWipers: boolean;
  dualPaneSplit: boolean;
  panelMullions: number;
  hudEdgeHex: string;
  hudTintHex: string;
}

const CANOPY_OPTICS_SPECS: Record<CanopyOpticsPresetId, AircraftCanopyOpticsSpec> = {
  // F-16 Have Glass / F-22 Stealth Gold-Indium-Tin-Oxide EMI canopy coating (crystal clear center, subtle warm amber grazing edge)
  'gold-ito': {
    presetId: 'gold-ito',
    coatingHex: '#f5c542',
    coatingStrength: 0.34,
    fresnelF0: 0.016,
    fresnelPower: 4.3,
    interiorReflectGain: 0.24,
    hasWipers: false,
    dualPaneSplit: false,
    panelMullions: 0,
    hudEdgeHex: '#34d399',
    hudTintHex: '#00ff66',
  },
  // Su-57 Emerald/Cyan anti-reflective radar-absorbing canopy film
  'emerald-ar': {
    presetId: 'emerald-ar',
    coatingHex: '#2dd4bf',
    coatingStrength: 0.28,
    fresnelF0: 0.015,
    fresnelPower: 4.2,
    interiorReflectGain: 0.22,
    hasWipers: false,
    dualPaneSplit: false,
    panelMullions: 0,
    hudEdgeHex: '#2dd4bf',
    hudTintHex: '#18f0d8',
  },
  // F-14 / Carrier optical-grade multi-layer anti-glare canopy
  'cyan-ar': {
    presetId: 'cyan-ar',
    coatingHex: '#67e8f9',
    coatingStrength: 0.22,
    fresnelF0: 0.014,
    fresnelPower: 4.4,
    interiorReflectGain: 0.20,
    hasWipers: false,
    dualPaneSplit: false,
    panelMullions: 2,
    hudEdgeHex: '#34d399',
    hudTintHex: '#00ff41',
  },
  // A350-900 XWB electrically-heated 6-pane curved laminated windscreen with dual wipers
  'airliner-heated': {
    presetId: 'airliner-heated',
    coatingHex: '#67e8f9',
    coatingStrength: 0.24,
    fresnelF0: 0.018,
    fresnelPower: 3.9,
    interiorReflectGain: 0.26,
    hasWipers: true,
    dualPaneSplit: false,
    panelMullions: 6,
    hudEdgeHex: '#38bdf8',
    hudTintHex: '#22d3ee',
  },
  // North American X-15 thick fused-quartz twin V-arch narrow high-temp windows
  'x15-quartz': {
    presetId: 'x15-quartz',
    coatingHex: '#fbbf24',
    coatingStrength: 0.30,
    fresnelF0: 0.022,
    fresnelPower: 3.7,
    interiorReflectGain: 0.28,
    hasWipers: false,
    dualPaneSplit: true,
    panelMullions: 2,
    hudEdgeHex: '#fbbf24',
    hudTintHex: '#f59e0b',
  },
  // SR-72 Darkstar deep cobalt-violet hypersonic heat-resistant quartz glazing
  'hypersonic-quartz': {
    presetId: 'hypersonic-quartz',
    coatingHex: '#818cf8',
    coatingStrength: 0.30,
    fresnelF0: 0.019,
    fresnelPower: 4.0,
    interiorReflectGain: 0.25,
    hasWipers: false,
    dualPaneSplit: false,
    panelMullions: 2,
    hudEdgeHex: '#38bdf8',
    hudTintHex: '#60a5fa',
  },
  // A-10 Armored flat center windscreen + side acrylic bubble
  'armored-clear': {
    presetId: 'armored-clear',
    coatingHex: '#93c5fd',
    coatingStrength: 0.20,
    fresnelF0: 0.015,
    fresnelPower: 4.1,
    interiorReflectGain: 0.22,
    hasWipers: false,
    dualPaneSplit: false,
    panelMullions: 3,
    hudEdgeHex: '#34d399',
    hudTintHex: '#00ff41',
  },
};

export function getAircraftCanopyOpticsSpec(aircraftId: string): AircraftCanopyOpticsSpec {
  switch (aircraftId) {
    case 'f16':
    case 'f22':
      return CANOPY_OPTICS_SPECS['gold-ito'];
    case 'su57':
      return CANOPY_OPTICS_SPECS['emerald-ar'];
    case 'f14':
      return CANOPY_OPTICS_SPECS['cyan-ar'];
    case 'a350':
      return CANOPY_OPTICS_SPECS['airliner-heated'];
    case 'x15':
      return CANOPY_OPTICS_SPECS['x15-quartz'];
    case 'darkstar':
      return CANOPY_OPTICS_SPECS['hypersonic-quartz'];
    case 'a10':
    default:
      return CANOPY_OPTICS_SPECS['armored-clear'];
  }
}

export function getCanopyOpticsPresetSpec(presetId: CanopyOpticsPresetId): AircraftCanopyOpticsSpec {
  return CANOPY_OPTICS_SPECS[presetId] ?? CANOPY_OPTICS_SPECS['armored-clear'];
}

export interface CanopyWeatherInput {
  precipitationType: 'none' | 'rain' | 'snow' | 'storm';
  precipitationIntensity: number;
  cloudDensity: number;
  altitudeMeters: number;
  speedKmh: number;
  daylightFactor: number;
  sunFacingScore: number;
  hasWipers?: boolean;
  timeSec?: number;
  defogActive?: boolean;
  icingLevel?: number;
  antiIceEnabled?: boolean;
}

export interface CanopyWeatherOutput {
  wetness: number;
  snowMix: number;
  cloudMist: number;
  sunGlare: number;
  speedStreak: number;
  wiperActive: boolean;
  wiperPhase: number;
  wiperAngleRad: number;
  defogLevel: number;
  streakShearFactor: number;
  rainDropDensity: number;
}

/**
 * Computes physical cockpit canopy shader uniforms from live weather, altitude cloud band,
 * airspeed droplet streaking, solar glare incidence, thermal defogger clearance, airframe icing, and airliner wipers.
 */
export function computeCanopyWeatherState(input: CanopyWeatherInput): CanopyWeatherOutput {
  const precipInt = clamp(input.precipitationIntensity || 0, 0, 1);
  const isPrecip = input.precipitationType !== 'none' && precipInt > 0.02;
  const isSnow = input.precipitationType === 'snow';
  const alt = Math.max(0, input.altitudeMeters || 0);
  const icing = clamp(input.icingLevel ?? 0, 0, 1);

  // Cloud deck band (~900m - 3600m) creates wispy condensation mist on windscreen edges when passing through clouds
  const inCloudBand =
    alt > 750 && alt < 3900
      ? Math.sin(clamp((alt - 750) / 3150, 0, 1) * Math.PI)
      : 0;
  const cloudDensity = clamp(input.cloudDensity || 0, 0, 1);
  const cloudMist = clamp(
    Math.max(inCloudBand * Math.max(0, (cloudDensity - 0.25) / 0.75) * 0.85, icing * 0.65),
    0,
    1
  );

  const precipAboveCeiling = alt > 4800 ? clamp(1 - (alt - 4800) / 2000, 0, 1) : 1;
  const wetness = isPrecip
    ? clamp((isSnow ? precipInt * 0.42 : precipInt) * precipAboveCeiling + cloudMist * 0.25, 0, 1)
    : clamp(cloudMist * 0.35, 0, 1);

  const rawSnowMix = isSnow && isPrecip ? clamp(precipInt * precipAboveCeiling, 0, 1) : 0;
  const snowMix = clamp(Math.max(rawSnowMix, icing * 0.88), 0, 1);
  const speedKmh = Math.max(0, input.speedKmh || 0);
  const speedStreak = clamp(speedKmh / 680, 0.05, 1.0);
  const streakShearFactor = clamp((speedKmh - 90) / 520, 0.0, 1.0);
  const rainDropDensity = isPrecip ? clamp(wetness * (0.45 + precipInt * 0.55), 0, 1) : clamp(wetness * 0.65, 0, 1);

  const day = clamp(input.daylightFactor ?? 1, 0.05, 1);
  const sunGlare = clamp(day * (0.28 + clamp(input.sunFacingScore || 0, 0, 1) * 0.72), 0.05, 1.0);

  // Thermal defogging keeps central heated windscreen glass crystal-clear while outer sills/edges retain realistic condensation/frost
  const defogEnabled = input.defogActive ?? true;
  const baseDefog = defogEnabled ? clamp(0.68 + clamp(speedKmh / 900, 0, 0.26), 0.65, 0.94) : 0.15;
  const antiIceActive = Boolean(input.antiIceEnabled);
  const frostNarrowing = !antiIceActive && icing > 0.04 ? icing * 0.36 : 0;
  const defogLevel = clamp(antiIceActive ? Math.max(baseDefog, 0.86) : baseDefog - frostNarrowing, 0.15, 0.96);

  // Dual-speed airliner windshield wipers activate during active precipitation or dense low-altitude mist below ~540 km/h
  const wiperCapable = Boolean(input.hasWipers);
  const wiperNeeded = wetness > 0.06 || snowMix > 0.08 || cloudMist > 0.32;
  const wiperActive = wiperCapable && wiperNeeded && speedKmh < 540;
  const t = Number.isFinite(input.timeSec) ? (input.timeSec as number) : 0;
  const sweepFreqHz = input.precipitationType === 'storm' ? 1.55 : 1.05;
  const wiperPhase = wiperActive ? 0.5 - 0.5 * Math.cos(t * Math.PI * 2 * sweepFreqHz) : 0;
  // Magnitude of swing from horizontal sill park (1.38 rad outboard) up to 0.25 rad upright sweep
  const wiperAngleRad = wiperActive ? -1.36 + wiperPhase * 1.12 : -1.38;

  return {
    wetness,
    snowMix,
    cloudMist,
    sunGlare,
    speedStreak,
    wiperActive,
    wiperPhase,
    wiperAngleRad,
    defogLevel,
    streakShearFactor,
    rainDropDensity,
  };
}
