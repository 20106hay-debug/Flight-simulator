import type { AltitudeWindSample } from './flightModel';

export type WeatherPreset =
  | 'clear'
  | 'partly_cloudy'
  | 'mist'
  | 'cloud_deck'
  | 'overcast'
  | 'rain'
  | 'storm'
  | 'snow';

export type PrecipitationType = 'none' | 'rain' | 'storm' | 'snow';
export type TurbulenceLevel = 'auto' | 'calm' | 'moderate' | 'severe';
export type WindShearLevel = 'auto' | 'off' | 'moderate' | 'strong';

export interface WeatherState {
  mode: 'auto' | 'manual';
  preset: WeatherPreset;
  cloudDensity: number; // 0.0 (clear) .. 1.0 (solid overcast)
  windSpeedKnots: number; // 0 .. 120 KT (used when mode === 'manual')
  windDirectionDeg: number; // 0 .. 359 meteorological FROM azimuth
  precipitationType: PrecipitationType;
  precipitationIntensity: number; // 0.0 .. 1.0
  fogBoost?: number; // 0.0 .. 1.0 optional low-altitude mist/haze boost
  turbulenceLevel?: TurbulenceLevel;
  windShearLevel?: WindShearLevel;
}

export interface WeatherShaderParams {
  cloudCoverage: number; // 0 .. 1
  overcastDim: number; // 0 .. 0.72
  stormDarkness: number; // 0 .. 1
  wetness: number; // 0 .. 1
  snowCover: number; // 0 .. 1
  visibilityScale: number; // 0.25 .. 1.0
  precipFogFactor: number; // 0 .. 1
  lightningFlash: number; // 0 .. 1
  precipFallSpeedMs: number;
  runwayFrictionMult: number; // 0.62 .. 1.0
  metarCode: string;
}

export interface WeatherPresetMeta {
  id: WeatherPreset;
  label: string;
  shortLabel: string;
  cloudDensity: number;
  windSpeedKnots: number;
  windDirectionDeg: number;
  precipitationType: PrecipitationType;
  precipitationIntensity: number;
  defaultAutoWind: boolean;
  fogBoost?: number;
  turbulenceLevel?: TurbulenceLevel;
  windShearLevel?: WindShearLevel;
}

export const WEATHER_PRESETS: ReadonlyArray<WeatherPresetMeta> = [
  {
    id: 'clear',
    label: '晴空萬里',
    shortLabel: '晴空',
    cloudDensity: 0.06,
    windSpeedKnots: 8,
    windDirectionDeg: 220,
    precipitationType: 'none',
    precipitationIntensity: 0,
    defaultAutoWind: false,
  },
  {
    id: 'partly_cloudy',
    label: '微雲晴好',
    shortLabel: '疏雲',
    cloudDensity: 0.35,
    windSpeedKnots: 18,
    windDirectionDeg: 255,
    precipitationType: 'none',
    precipitationIntensity: 0,
    defaultAutoWind: true,
  },
  {
    id: 'mist',
    label: '薄霧低能見',
    shortLabel: '薄霧',
    cloudDensity: 0.42,
    windSpeedKnots: 12,
    windDirectionDeg: 205,
    precipitationType: 'none',
    precipitationIntensity: 0,
    defaultAutoWind: false,
    fogBoost: 0.62,
    turbulenceLevel: 'calm',
    windShearLevel: 'off',
  },
  {
    id: 'cloud_deck',
    label: '多層穿雲',
    shortLabel: '穿雲',
    cloudDensity: 0.88,
    windSpeedKnots: 28,
    windDirectionDeg: 265,
    precipitationType: 'none',
    precipitationIntensity: 0,
    defaultAutoWind: false,
    fogBoost: 0.34,
    turbulenceLevel: 'moderate',
    windShearLevel: 'moderate',
  },
  {
    id: 'overcast',
    label: '厚雲密布',
    shortLabel: '陰雲',
    cloudDensity: 0.84,
    windSpeedKnots: 24,
    windDirectionDeg: 290,
    precipitationType: 'none',
    precipitationIntensity: 0,
    defaultAutoWind: false,
  },
  {
    id: 'rain',
    label: '鋒面降雨',
    shortLabel: '降雨',
    cloudDensity: 0.88,
    windSpeedKnots: 32,
    windDirectionDeg: 245,
    precipitationType: 'rain',
    precipitationIntensity: 0.72,
    defaultAutoWind: false,
  },
  {
    id: 'storm',
    label: '強雷暴風切',
    shortLabel: '雷暴',
    cloudDensity: 0.98,
    windSpeedKnots: 58,
    windDirectionDeg: 270,
    precipitationType: 'storm',
    precipitationIntensity: 0.96,
    defaultAutoWind: false,
  },
  {
    id: 'snow',
    label: '寒流降雪',
    shortLabel: '降雪',
    cloudDensity: 0.86,
    windSpeedKnots: 22,
    windDirectionDeg: 340,
    precipitationType: 'snow',
    precipitationIntensity: 0.78,
    defaultAutoWind: false,
  },
];

export const DEFAULT_WEATHER_STATE: WeatherState = {
  mode: 'auto',
  preset: 'partly_cloudy',
  cloudDensity: 0.35,
  windSpeedKnots: 18,
  windDirectionDeg: 255,
  precipitationType: 'none',
  precipitationIntensity: 0,
};

export function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

export function normalizeDirectionDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const wrapped = Math.round(deg) % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

export function applyWeatherPreset(preset: WeatherPreset): WeatherState {
  const meta = WEATHER_PRESETS.find((p) => p.id === preset) || WEATHER_PRESETS[1];
  return {
    mode: meta.defaultAutoWind ? 'auto' : 'manual',
    preset: meta.id,
    cloudDensity: meta.cloudDensity,
    windSpeedKnots: meta.windSpeedKnots,
    windDirectionDeg: meta.windDirectionDeg,
    precipitationType: meta.precipitationType,
    precipitationIntensity: meta.precipitationIntensity,
    ...(meta.fogBoost !== undefined ? { fogBoost: meta.fogBoost } : {}),
    ...(meta.turbulenceLevel !== undefined ? { turbulenceLevel: meta.turbulenceLevel } : {}),
    ...(meta.windShearLevel !== undefined ? { windShearLevel: meta.windShearLevel } : {}),
  };
}

/**
 * Resolve effective 3D wind vector for aerodynamics, terrain cloud puffs, sky UV advection,
 * and precipitation particle drift.
 * In 'auto' mode, preserves physically grounded altitude Ekman + jetstream profile.
 * In 'manual' mode, honors user-configured wind speed (0..120 KT) and meteorological FROM heading.
 */
export function resolveWeatherWind(
  baseWind: AltitudeWindSample,
  weather: WeatherState,
  altitudeMeters: number = 0
): AltitudeWindSample {
  if (weather.mode === 'auto') {
    return baseWind;
  }

  const speedKnots = Math.max(0, Math.min(120, Number.isFinite(weather.windSpeedKnots) ? weather.windSpeedKnots : 0));
  const speedMs = speedKnots * 0.514444;
  const directionDeg = normalizeDirectionDeg(weather.windDirectionDeg);

  // Meteorological wind direction is FROM azimuth -> airflow blows TOWARD (directionDeg + 180)
  const fromRad = (directionDeg * Math.PI) / 180;
  const eastMs = -Math.sin(fromRad) * speedMs;
  const northMs = -Math.cos(fromRad) * speedMs;

  const h = Number.isFinite(altitudeMeters) ? Math.max(0, altitudeMeters) : 0;
  const densityVisScale = h > 24000 ? Math.max(0.22, Math.exp(-(h - 24000) / 26000)) : 1.0;
  const uvRate = 0.00014 * densityVisScale;

  return {
    speedMs: Number(speedMs.toFixed(2)),
    speedKnots: Math.round(speedKnots),
    directionDeg,
    eastMs: Number(eastMs.toFixed(2)),
    northMs: Number(northMs.toFixed(2)),
    jetStreamFactor: baseWind.jetStreamFactor,
    uvOffsetPerSec: {
      u: eastMs * uvRate,
      v: northMs * uvRate,
    },
  };
}

/**
 * Deterministic atmospheric sheet-lightning pulse strictly during active thunderstorms.
 */
export function computeStormLightningFlash(
  precipitationType: PrecipitationType,
  intensity: number,
  elapsedSec: number
): number {
  if (precipitationType !== 'storm' || intensity <= 0.12 || !Number.isFinite(elapsedSec)) {
    return 0;
  }
  const cycleSec = 7.4;
  const phase = ((elapsedSec % cycleSec) + cycleSec) % cycleSec;
  // Crisp natural double-stroke lightning bolt at t = 0.35s and t = 0.58s per cycle
  const pulseA = Math.exp(-Math.pow((phase - 0.35) / 0.065, 2));
  const pulseB = Math.exp(-Math.pow((phase - 0.58) / 0.09, 2)) * 0.72;
  return clamp01((pulseA + pulseB) * (0.45 + 0.55 * clamp01(intensity)));
}

export function computeWeatherShaderParams(
  weather: WeatherState,
  elapsedSec: number = 0,
  altitudeMeters: number = 0
): WeatherShaderParams {
  const cloudCoverage = clamp01(weather.cloudDensity);
  const precipInt =
    weather.precipitationType === 'none' ? 0 : clamp01(weather.precipitationIntensity);

  // Above weather tropopause (~12.5km), storm haze & precipitation attenuate cleanly
  const altTropoFade =
    altitudeMeters > 11000
      ? clamp01(1 - (altitudeMeters - 11000) / 3500)
      : 1.0;

  const isRain = weather.precipitationType === 'rain';
  const isStorm = weather.precipitationType === 'storm';
  const isSnow = weather.precipitationType === 'snow';

  const wetness = isStorm
    ? Math.min(1, 0.52 + precipInt * 0.48)
    : isRain
    ? Math.min(1, 0.35 + precipInt * 0.62)
    : 0;

  const snowCover = isSnow ? Math.min(1, 0.32 + precipInt * 0.68) : 0;

  const stormDarkness = isStorm
    ? clamp01(0.45 + precipInt * 0.55)
    : isRain
    ? clamp01(0.18 + precipInt * 0.34)
    : isSnow
    ? clamp01(0.12 + precipInt * 0.2)
    : 0;

  const overcastDim = clamp01(
    Math.max(0, cloudCoverage - 0.35) * 0.48 + stormDarkness * 0.38
  ) * 0.72;

  const extraFogBoost = clamp01(weather.fogBoost ?? 0);
  const precipFogFactor = clamp01(
    (Math.max(0, cloudCoverage - 0.6) * 0.42 +
      extraFogBoost * 0.68 +
      precipInt * (isStorm ? 0.78 : isSnow ? 0.68 : 0.58)) *
      altTropoFade
  );

  const visibilityScale = Math.max(0.25, 1.0 - precipFogFactor * 0.72);
  const lightningFlash = computeStormLightningFlash(
    weather.precipitationType,
    precipInt,
    elapsedSec
  ) * altTropoFade;

  const precipFallSpeedMs = isSnow
    ? 2.8 + precipInt * 2.2
    : isStorm
    ? 24.0 + precipInt * 8.0
    : 18.0 + precipInt * 6.0;

  // Wet or snowy runways noticeably lengthen braking rollouts
  const runwayFrictionMult = isSnow
    ? Math.max(0.58, 0.78 - precipInt * 0.2)
    : isStorm || isRain
    ? Math.max(0.7, 0.9 - precipInt * 0.2)
    : 1.0;

  const cloudCode =
    cloudCoverage < 0.15
      ? 'SKC'
      : cloudCoverage < 0.42
      ? 'FEW'
      : cloudCoverage < 0.68
      ? 'SCT'
      : cloudCoverage < 0.88
      ? 'BKN'
      : 'OVC';

  const wxCode =
    precipInt <= 0.05
      ? 'NSW'
      : isStorm
      ? '+TSRA'
      : isRain
      ? precipInt > 0.65
        ? '+RA'
        : '-RA'
      : precipInt > 0.65
      ? '+SN'
      : '-SN';

  return {
    cloudCoverage,
    overcastDim,
    stormDarkness,
    wetness,
    snowCover,
    visibilityScale,
    precipFogFactor,
    lightningFlash,
    precipFallSpeedMs,
    runwayFrictionMult,
    metarCode: `${cloudCode} ${Math.round(cloudCoverage * 100)}% · ${wxCode}`,
  };
}

export function formatCompassCardinal(deg: number): string {
  const d = normalizeDirectionDeg(deg);
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(d / 45) % 8];
}

export interface DynamicWindSample extends AltitudeWindSample {
  baseSpeedKnots: number;
  gustKnots: number;
  shearIntensity: number; // 0..1 combined low-level / convective / jetstream shear
  lowLevelShear: number; // 0..1 boundary-layer wind shear (< 450 m AGL)
  jetstreamTurbulence: number; // 0..1 high-altitude clear-air turbulence (8.5–13.5 km)
  verticalDraftMs: number; // +updraft / -downdraft m/s
}

export interface DynamicWindContext {
  timeSec: number;
  latDeg?: number;
  lonDeg?: number;
  isOnGround?: boolean;
  aglMeters?: number;
}

/**
 * Resolves spatially and temporally varying 3D atmospheric wind including:
 * - Surface crosswind & low-level wind shear (< 450 m AGL) on takeoff/approach
 * - Weather-scaled gusts & directional wind shift waves
 * - High-altitude tropopause jetstream Clear-Air Turbulence (~8.5–13.5 km)
 * - Smooth vertical updrafts/downdrafts in cumulus & storm cells
 */
export function resolveDynamicWeatherWind(
  baseWind: AltitudeWindSample,
  weather: WeatherState,
  altitudeMeters: number = 0,
  ctx: DynamicWindContext = { timeSec: 0 }
): DynamicWindSample {
  const steady = resolveWeatherWind(baseWind, weather, altitudeMeters);
  const alt = Number.isFinite(altitudeMeters) ? Math.max(0, altitudeMeters) : 0;
  const agl = Number.isFinite(ctx.aglMeters) ? Math.max(0, ctx.aglMeters as number) : alt;
  const t = Number.isFinite(ctx.timeSec) ? ctx.timeSec : 0;
  const spatialPhase = ((ctx.latDeg ?? 25) * 1.7 + (ctx.lonDeg ?? 121) * 2.3) * 0.4;

  // Above 26 km, tropospheric gusts and convective wind shear fade smoothly to serene laminar flow
  const tropoFade = alt > 18000 ? clamp01(1 - (alt - 18000) / 8500) : 1.0;

  const cloud = clamp01(weather.cloudDensity);
  const precipInt = weather.precipitationType === 'none' ? 0 : clamp01(weather.precipitationIntensity);
  const isStorm = weather.precipitationType === 'storm';
  const isRainOrSnow = weather.precipitationType === 'rain' || weather.precipitationType === 'snow';

  // Low-level wind shear (LLWS) strongest between 15m and 420m AGL during wind/storm approaches
  const llwsBand = agl < 480 ? Math.sin(clamp01(agl / 480) * Math.PI) : 0;
  const baseSpeedKts = steady.speedKnots;
  const windEnergyNorm = clamp01(baseSpeedKts / 55);
  const shearOverride = weather.windShearLevel ?? 'auto';
  const shearFloor =
    shearOverride === 'strong' ? 0.78 : shearOverride === 'moderate' ? 0.42 : 0;
  const rawLlws =
    shearOverride === 'off'
      ? 0
      : Math.max(
          llwsBand * (windEnergyNorm * 0.48 + (isStorm ? 0.58 : isRainOrSnow ? 0.26 : cloud * 0.14)),
          shearFloor * (agl < 1800 ? 1.0 : 0.45)
        );
  const lowLevelShear = clamp01(rawLlws * tropoFade);

  // High-altitude Jetstream Clear-Air Turbulence (CAT) around 8,500m .. 13,500m
  const jetDist = (alt - 11000) / 2400;
  const jetBand = Math.exp(-jetDist * jetDist);
  const jetStrength = Math.max(baseWind.jetStreamFactor ?? 0, jetBand * clamp01(baseSpeedKts / 65));
  const jetstreamTurbulence = clamp01(jetBand * (0.22 + jetStrength * 0.72 + (isStorm ? 0.25 : 0)));

  const stormGustCore = isStorm ? 0.42 + precipInt * 0.52 : isRainOrSnow ? 0.16 + precipInt * 0.22 : 0;
  const cloudConvection = Math.max(0, cloud - 0.28) * 0.24;
  const rawGustFactor =
    (0.06 + windEnergyNorm * 0.22 + stormGustCore * 0.42 + cloudConvection + lowLevelShear * 0.32 + jetstreamTurbulence * 0.22) *
    tropoFade;

  // Bounded smooth multi-harmonic gusts (zero sudden spikes)
  const waveA = Math.sin(t * 0.43 + spatialPhase);
  const waveB = Math.sin(t * 1.17 + spatialPhase * 1.6 + 0.9);
  const waveC = Math.cos(t * 2.05 - spatialPhase * 0.7);
  const gustWave = waveA * 0.52 + waveB * 0.33 + waveC * 0.15; // [-1..+1]

  const maxGustSpanKts = Math.min(34, baseSpeedKts * rawGustFactor + (isStorm ? 14 * precipInt * tropoFade : 0));
  const positiveGustKts = Math.max(0, gustWave * maxGustSpanKts);
  const effectiveSpeedKts = Math.max(0, Math.min(145, baseSpeedKts + gustWave * maxGustSpanKts * 0.75));
  const effectiveSpeedMs = effectiveSpeedKts * 0.514444;

  // Smooth directional shear (up to ±14° in LLWS / storms)
  const dirWave = Math.sin(t * 0.31 + spatialPhase * 1.1) * 0.65 + Math.cos(t * 0.89) * 0.35;
  const maxVeerDeg = (3.5 + lowLevelShear * 11.5 + (isStorm ? 7.5 : 0) + jetstreamTurbulence * 5.0) * tropoFade;
  const effectiveDirDeg = normalizeDirectionDeg(steady.directionDeg + dirWave * maxVeerDeg);

  const fromRad = (effectiveDirDeg * Math.PI) / 180;
  const eastMs = -Math.sin(fromRad) * effectiveSpeedMs;
  const northMs = -Math.cos(fromRad) * effectiveSpeedMs;
  const densityVisScale = alt > 24000 ? Math.max(0.22, Math.exp(-(alt - 24000) / 26000)) : 1.0;
  const uvRate = 0.00014 * densityVisScale;

  // Vertical atmospheric drafts (thermals / convective downdrafts, zero when parked on ground)
  const verticalDraftAmp = ctx.isOnGround
    ? 0
    : (cloud * 0.45 + (isStorm ? 2.4 * precipInt : isRainOrSnow ? 0.85 * precipInt : 0) + jetstreamTurbulence * 0.65) *
      tropoFade;
  const verticalDraftMs =
    verticalDraftAmp > 0.02
      ? (Math.sin(t * 0.62 + spatialPhase * 1.9) * 0.65 + Math.cos(t * 1.48) * 0.35) * verticalDraftAmp
      : 0;

  const turbOverride = weather.turbulenceLevel ?? 'auto';
  const turbFloor =
    turbOverride === 'severe' ? 0.76 : turbOverride === 'moderate' ? 0.42 : 0;
  const rawShear =
    turbOverride === 'calm'
      ? lowLevelShear * 0.25
      : Math.max(lowLevelShear, jetstreamTurbulence * 0.85, stormGustCore * 0.9 * tropoFade, turbFloor * tropoFade);
  const shearIntensity = clamp01(rawShear);

  return {
    speedMs: Number(effectiveSpeedMs.toFixed(2)),
    speedKnots: Math.round(effectiveSpeedKts),
    directionDeg: effectiveDirDeg,
    eastMs: Number(eastMs.toFixed(2)),
    northMs: Number(northMs.toFixed(2)),
    jetStreamFactor: steady.jetStreamFactor,
    uvOffsetPerSec: {
      u: eastMs * uvRate,
      v: northMs * uvRate,
    },
    baseSpeedKnots: steady.speedKnots,
    gustKnots: Math.round(steady.speedKnots + maxGustSpanKts * 0.72 + positiveGustKts * 0.15),
    shearIntensity: Number(shearIntensity.toFixed(3)),
    lowLevelShear: Number(lowLevelShear.toFixed(3)),
    jetstreamTurbulence: Number(jetstreamTurbulence.toFixed(3)),
    verticalDraftMs: Number(verticalDraftMs.toFixed(2)),
  };
}

export interface CrosswindComponents {
  headwindKnots: number; // + = headwind, - = tailwind
  crosswindKnots: number; // unsigned magnitude >= 0
  crosswindSignedKnots: number; // + = wind FROM right, - = wind FROM left
  crosswindSide: 'L' | 'R' | 'C';
  crabCorrectionDeg: number; // suggested heading offset into wind at 145 KT approach
}

/**
 * Decomposes meteorological wind (FROM azimuth) relative to aircraft or runway heading.
 */
export function computeCrosswindComponents(
  windFromDeg: number,
  windSpeedKnots: number,
  refHeadingDeg: number,
  tasKnots: number = 145
): CrosswindComponents {
  const spd = Math.max(0, Number.isFinite(windSpeedKnots) ? windSpeedKnots : 0);
  const relRad = (((windFromDeg - refHeadingDeg + 540) % 360) - 180) * (Math.PI / 180);
  const headwindKnots = Math.round(Math.cos(relRad) * spd);
  const crossSigned = Math.sin(relRad) * spd;
  const crosswindKnots = Math.round(Math.abs(crossSigned));
  const crosswindSide: 'L' | 'R' | 'C' =
    crosswindKnots < 2 ? 'C' : crossSigned > 0 ? 'R' : 'L';
  const refTas = Math.max(55, tasKnots);
  const crabRad = Math.asin(Math.max(-0.65, Math.min(0.65, crossSigned / refTas)));
  return {
    headwindKnots,
    crosswindKnots,
    crosswindSignedKnots: Math.round(crossSigned),
    crosswindSide,
    crabCorrectionDeg: Number(((crabRad * 180) / Math.PI).toFixed(1)),
  };
}

export interface AirframeIcingInput {
  prevIcingLevel: number; // 0..1
  oatCelsius: number;
  skinTempCelsius: number;
  cloudDensity: number;
  inCloudFactor?: number;
  precipitationType: PrecipitationType;
  precipitationIntensity: number;
  altitudeMeters: number;
  antiIceEnabled: boolean;
  dt: number;
}

export interface AirframeIcingStep {
  icingLevel: number; // 0..1
  inIcingConditions: boolean;
  liftMult: number; // 0.76..1.0
  dragDeltaCd: number; // 0..0.036
  criticalAoaLossDeg: number; // 0..4.8
  stallSpeedMult: number; // 1.0..1.15
}

/**
 * Simulates structural airframe icing accumulation in supercooled clouds/precipitation
 * and thermal shedding via kinetic heating or pilot-commanded Anti-Ice bleed air.
 */
export function stepAirframeIcing(input: AirframeIcingInput): AirframeIcingStep {
  const prev = clamp01(input.prevIcingLevel);
  const dt = Math.max(0, Math.min(0.25, Number.isFinite(input.dt) ? input.dt : 0));
  const alt = Math.max(0, Number.isFinite(input.altitudeMeters) ? input.altitudeMeters : 0);
  const oat = Number.isFinite(input.oatCelsius) ? input.oatCelsius : 15;
  const skin = Number.isFinite(input.skinTempCelsius) ? input.skinTempCelsius : oat;
  const cloud = clamp01(input.cloudDensity);
  const precipInt = input.precipitationType === 'none' ? 0 : clamp01(input.precipitationIntensity);
  const inCloud = clamp01(input.inCloudFactor ?? 0);

  // Cloud deck moisture envelope (650m .. 7800m) + precipitation liquid water content
  const cloudBandFactor =
    alt >= 600 && alt <= 8200 ? Math.sin(clamp01((alt - 600) / 7600) * Math.PI) : 0;
  const precipMoisture =
    input.precipitationType === 'snow'
      ? precipInt * 0.75
      : input.precipitationType === 'storm'
      ? precipInt * 1.15
      : input.precipitationType === 'rain'
      ? precipInt * 0.95
      : 0;
  const cloudMoisture = Math.max(inCloud, cloudBandFactor * Math.max(0, (cloud - 0.42) / 0.58) * 0.72);
  const moisture = clamp01(Math.max(precipMoisture, cloudMoisture));

  // Supercooled droplet band: -24°C .. +2°C (peaks around -12°C .. -2°C); kinetic skin > +6°C prevents ice
  const tempWindow =
    oat <= 2.0 && oat >= -26.0
      ? clamp01(1 - Math.abs(oat + 7.5) / 17.5)
      : 0;
  const skinFreezeAllowance = skin < 6.0 ? clamp01((6.0 - skin) / 6.0) : 0;
  const altCeilingFade = alt > 11000 ? clamp01(1 - (alt - 11000) / 2500) : 1.0;

  const icingPotential = moisture * tempWindow * skinFreezeAllowance * altCeilingFade;
  const inIcingConditions = icingPotential > 0.14;

  let nextIcing = prev;
  if (input.antiIceEnabled) {
    // Wing leading-edge bleed-air & windshield heat melt existing ice and block further accretion
    nextIcing = Math.max(0, prev - 0.17 * dt);
  } else if (skin > 6.0 || oat > 3.0) {
    // Aerodynamic kinetic heating or warm air sheds ice naturally
    const warmMeltRate = 0.055 + Math.max(0, (skin - 6.0) * 0.012) + Math.max(0, (oat - 3.0) * 0.008);
    nextIcing = Math.max(0, prev - warmMeltRate * dt);
  } else if (inIcingConditions) {
    // Accretion rate (~22–45 seconds to reach severe icing in freezing storm/cloud)
    const accumRate = 0.014 + icingPotential * 0.032;
    nextIcing = Math.min(1, prev + accumRate * dt);
  } else if (alt > 12500 || moisture < 0.05) {
    // Very slow sublimation in dry air
    nextIcing = Math.max(0, prev - 0.004 * dt);
  }

  const icingLevel = Number(clamp01(nextIcing).toFixed(4));
  const liftMult = 1.0 - icingLevel * 0.24;
  const dragDeltaCd = icingLevel * 0.036;
  const criticalAoaLossDeg = icingLevel * 4.8;
  const stallSpeedMult = 1.0 / Math.sqrt(Math.max(0.68, liftMult));

  return {
    icingLevel,
    inIcingConditions,
    liftMult,
    dragDeltaCd,
    criticalAoaLossDeg,
    stallSpeedMult,
  };
}

/**
 * Estimates meteorological runway/IFR visibility in meters for HUD, Weather Panel, and Fog synchronization.
 */
export function computeIfrVisibilityMeters(
  shaderParams: WeatherShaderParams,
  inCloudFactor: number = 0,
  altitudeMeters: number = 0
): number {
  if (altitudeMeters > 15500) {
    return 50000;
  }
  const baseVisM = 48000 * Math.pow(clamp01(shaderParams.visibilityScale), 2.15);
  const cloudAtten = 1 - clamp01(inCloudFactor) * 0.88;
  return Math.round(Math.max(320, Math.min(50000, baseVisM * cloudAtten)));
}

export interface LowAltitudeSafetyInput {
  isOnGround: boolean;
  gearDown: boolean;
  altitudeMeters: number;
  vsiFpm: number;
  speedKmh?: number;
}

export interface LowAltitudeSafetyCue {
  gpwsPullUp: boolean;
  gearWarning: boolean;
  lowAltitudeCaution: boolean;
  level: 'none' | 'caution' | 'pull_up';
  label: string;
}

/**
 * Evaluates low-altitude & approach terrain safety cues (GPWS) consistently across
 * cockpit annunciator lamps, audio alarms, and HUD banners without interfering with flight controls.
 */
export function evaluateLowAltitudeSafetyCue(input: LowAltitudeSafetyInput): LowAltitudeSafetyCue {
  if (input.isOnGround) {
    return {
      gpwsPullUp: false,
      gearWarning: false,
      lowAltitudeCaution: false,
      level: 'none',
      label: '',
    };
  }

  const alt = Number.isFinite(input.altitudeMeters) ? Math.max(0, input.altitudeMeters) : 0;
  const vsi = Number.isFinite(input.vsiFpm) ? input.vsiFpm : 0;
  const speed = Number.isFinite(input.speedKmh) ? Math.max(0, input.speedKmh ?? 0) : 300;

  // High sink-rate terrain closure: either clean <650m at <-1800 fpm, or gear-down <380m at <-2400 fpm
  const gpwsPullUp =
    (!input.gearDown && alt < 650 && vsi < -1800) ||
    (input.gearDown && alt < 380 && vsi < -2400);

  if (gpwsPullUp) {
    return {
      gpwsPullUp: true,
      gearWarning: !input.gearDown && alt < 240,
      lowAltitudeCaution: true,
      level: 'pull_up',
      label: `🚨 PULL UP · TERRAIN ! (${Math.round(vsi)} fpm)`,
    };
  }

  // Approach gear-up caution: descending below 160m AGL at approach speeds with gear retracted
  const gearWarning = !input.gearDown && alt < 160 && vsi < -350 && speed < 440;
  if (gearWarning) {
    return {
      gpwsPullUp: false,
      gearWarning: true,
      lowAltitudeCaution: true,
      level: 'caution',
      label: `⚠️ TOO LOW · CHECK GEAR (${Math.round(alt)}m)`,
    };
  }

  const lowAltitudeCaution = alt < 200;
  if (lowAltitudeCaution) {
    return {
      gpwsPullUp: false,
      gearWarning: false,
      lowAltitudeCaution: true,
      level: 'caution',
      label: `⚠️ LOW ALTITUDE / 接近地表 (${Math.round(alt)}m)`,
    };
  }

  return {
    gpwsPullUp: false,
    gearWarning: false,
    lowAltitudeCaution: false,
    level: 'none',
    label: '',
  };
}

export interface SmoothWeatherVisualState {
  fogDensity: number;
  fogR: number;
  fogG: number;
  fogB: number;
  inCloudFactor: number;
  ambientScatterBoost: number;
  farClipScale: number;
}

export function createInitialSmoothWeatherVisualState(): SmoothWeatherVisualState {
  return {
    fogDensity: 0.000014,
    fogR: 0.62,
    fogG: 0.82,
    fogB: 0.98,
    inCloudFactor: 0,
    ambientScatterBoost: 0,
    farClipScale: 1.0,
  };
}

function hexToUnitRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [0.62, 0.82, 0.98];
  const n = Number.parseInt(clean, 16);
  if (!Number.isFinite(n)) return [0.62, 0.82, 0.98];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function unitRgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  return (
    '#' +
    toByte(r).toString(16).padStart(2, '0') +
    toByte(g).toString(16).padStart(2, '0') +
    toByte(b).toString(16).padStart(2, '0')
  );
}

/**
 * Frame-rate-independent exponential smoother for cloud-entry fog density, cloud-mist color,
 * subtle interior scatter light (preventing blackout during cloud penetration), and visibility-scaled far clip.
 */
export function stepSmoothWeatherTransition(
  prev: SmoothWeatherVisualState,
  target: {
    dt: number;
    baseFogDensity: number;
    baseHazeColorHex: string;
    cloudLitColorHex: string;
    cloudFogDensityBoost: number;
    targetInCloudFactor: number;
    precipFogFactor: number;
    stormDarkness: number;
    visibilityMeters: number;
    altitudeMeters: number;
  }
): { state: SmoothWeatherVisualState; fogColorHex: string } {
  const dt = Math.max(0, Math.min(0.25, Number.isFinite(target.dt) ? target.dt : 0.016));
  const alphaFast = dt <= 0 ? 0 : 1 - Math.exp(-dt * 2.8);
  const alphaColor = dt <= 0 ? 0 : 1 - Math.exp(-dt * 2.1);

  // Smoothly blend fog density and cap maximum optical density so cockpit/aircraft never black out
  const mistBoost = target.altitudeMeters < 14000 ? clamp01(target.precipFogFactor) * 0.00024 : 0;
  const targetFogDensity = Math.min(
    0.00095,
    Math.max(0.000001, target.baseFogDensity + target.cloudFogDensityBoost + mistBoost)
  );
  const nextFogDensity = prev.fogDensity + (targetFogDensity - prev.fogDensity) * alphaFast;
  const nextInCloud =
    prev.inCloudFactor + (clamp01(target.targetInCloudFactor) - prev.inCloudFactor) * alphaFast;

  // Blend haze toward lit sunlit/storm cloud mist color (maintaining legible brightness floor)
  const [hr, hg, hb] = hexToUnitRgb(target.baseHazeColorHex);
  const [cr, cg, cb] = hexToUnitRgb(target.cloudLitColorHex);
  const cloudColorMix = clamp01(nextInCloud * 0.72 + clamp01(target.precipFogFactor) * 0.25);
  const stormAtten = 1 - clamp01(target.stormDarkness) * 0.28;
  const targetR = Math.max(0.26, hr + (cr * stormAtten - hr) * cloudColorMix);
  const targetG = Math.max(0.30, hg + (cg * stormAtten - hg) * cloudColorMix);
  const targetB = Math.max(0.35, hb + (cb * stormAtten - hb) * cloudColorMix);
  const nextR = prev.fogR + (targetR - prev.fogR) * alphaColor;
  const nextG = prev.fogG + (targetG - prev.fogG) * alphaColor;
  const nextB = prev.fogB + (targetB - prev.fogB) * alphaColor;

  // Subtle internal scattering bounce inside clouds keeps fuselage & HUD legible
  const targetScatter = clamp01(nextInCloud * (1 - clamp01(target.stormDarkness) * 0.45)) * 0.34;
  const nextScatter = prev.ambientScatterBoost + (targetScatter - prev.ambientScatterBoost) * alphaFast;

  // Gently pull far-plane horizon ratio in thick fog without clipping orbital curvature at high altitude
  const targetFarScale =
    target.altitudeMeters > 16000
      ? 1.0
      : Math.max(0.45, Math.min(1.0, 0.45 + clamp01(target.visibilityMeters / 30000) * 0.55));
  const nextFarScale = prev.farClipScale + (targetFarScale - prev.farClipScale) * alphaColor;

  const state: SmoothWeatherVisualState = {
    fogDensity: nextFogDensity,
    fogR: nextR,
    fogG: nextG,
    fogB: nextB,
    inCloudFactor: nextInCloud,
    ambientScatterBoost: nextScatter,
    farClipScale: nextFarScale,
  };
  return {
    state,
    fogColorHex: unitRgbToHex(nextR, nextG, nextB),
  };
}
