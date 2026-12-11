export interface GoogleMapsWeatherAtmosphere {
  cloudCoverage: number;
  overcastDim: number;
  stormDarkness: number;
  snowCover: number;
  precipFogFactor: number;
  wetness?: number;
  lightningFlash?: number;
  hazeColorHex?: string;
}

export interface GoogleMapsTerrainVisualContext {
  elevationBand?: string;
  slopeDeg?: number;
  terrainContrastBoost?: number;
  coastalMistFactor?: number;
  alpineCrispFactor?: number;
}

export interface GoogleMapsVisualStyleInput {
  timeOfDay: 'noon' | 'sunset' | 'night';
  altitudeMeters: number;
  headingDeg: number;
  pitchDeg?: number;
  rollDeg?: number;
  weatherAtmosphere?: GoogleMapsWeatherAtmosphere;
  terrainContext?: GoogleMapsTerrainVisualContext;
}

export interface GoogleMapsVisualStyleOutput {
  filterCss: string;
  atmosphereGradient: string;
  horizonFogGradient: string;
  solarGlowGradient: string;
  coastalMistGradient: string;
  detailOverlayOpacity: number;
  macroDetailOpacity: number;
  wetSpecularOpacity: number;
  nightVignetteOpacity: number;
  lightningOverlayOpacity: number;
  map2dTiltDeg: number;
  horizonAnchorPct: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function hexToRgbTriplet(hex?: string, fallback: [number, number, number] = [159, 210, 249]): [number, number, number] {
  if (!hex || !/^#?[0-9a-fA-F]{6}$/.test(hex)) return fallback;
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

/**
 * Computes synchronized atmospheric gradients, pitch-responsive horizon fog blending,
 * solar scattering, slope-aware contrast, and dual-scale low-altitude micro-grain
 * for the Google Maps background layer.
 */
export function computeGoogleMapsVisualStyle(
  input: GoogleMapsVisualStyleInput
): GoogleMapsVisualStyleOutput {
  const {
    timeOfDay,
    altitudeMeters,
    headingDeg,
    pitchDeg = 0,
    weatherAtmosphere,
    terrainContext,
  } = input;
  const overcastDim = clamp(weatherAtmosphere?.overcastDim ?? 0, 0, 1);
  const stormDark = clamp(weatherAtmosphere?.stormDarkness ?? 0, 0, 1);
  const snowCover = clamp(weatherAtmosphere?.snowCover ?? 0, 0, 1);
  const precipFog = clamp(weatherAtmosphere?.precipFogFactor ?? 0, 0, 1);
  const wetness = clamp(weatherAtmosphere?.wetness ?? precipFog * 0.85, 0, 1);
  const lightningFlash = clamp(weatherAtmosphere?.lightningFlash ?? 0, 0, 1);

  const terrainContrastBoost = clamp(terrainContext?.terrainContrastBoost ?? 0, 0, 1);
  const coastalMistFactor = clamp(terrainContext?.coastalMistFactor ?? 0, 0, 1);
  const alpineCrispFactor = clamp(terrainContext?.alpineCrispFactor ?? 0, 0, 1);

  const lowAltRatio = 1 - clamp((altitudeMeters - 80) / 1450, 0, 1);
  const midAltRatio = 1 - clamp((altitudeMeters - 240) / 3400, 0, 1);
  const highAltRatio = clamp((altitudeMeters - 1200) / 18000, 0, 1);

  const baseBrightness =
    (timeOfDay === 'night' ? 0.34 : timeOfDay === 'sunset' ? 0.84 : 0.98) +
    lightningFlash * 0.28 +
    alpineCrispFactor * 0.03;
  const baseContrast =
    (timeOfDay === 'night' ? 1.18 : timeOfDay === 'sunset' ? 1.09 : 1.04) +
    lowAltRatio * 0.06 +
    terrainContrastBoost * 0.11 +
    alpineCrispFactor * 0.04;
  const baseSaturate =
    (timeOfDay === 'night' ? 0.72 : timeOfDay === 'sunset' ? 1.18 : 1.06) +
    terrainContrastBoost * 0.05;

  const wxBrightness = Math.max(0.24, baseBrightness * (1 - overcastDim * 0.44 - stormDark * 0.24));
  const wxSaturate = Math.max(
    0.22,
    baseSaturate * (1 - overcastDim * 0.52 - snowCover * 0.5)
  );

  const filterCss =
    timeOfDay === 'night'
      ? `brightness(${wxBrightness.toFixed(2)}) contrast(${baseContrast.toFixed(2)}) saturate(${wxSaturate.toFixed(2)}) hue-rotate(8deg)`
      : timeOfDay === 'sunset'
      ? `brightness(${wxBrightness.toFixed(2)}) contrast(${baseContrast.toFixed(2)}) sepia(0.20) saturate(${wxSaturate.toFixed(2)})`
      : `brightness(${wxBrightness.toFixed(2)}) contrast(${baseContrast.toFixed(2)}) saturate(${wxSaturate.toFixed(2)})`;

  const defaultHaze: [number, number, number] =
    timeOfDay === 'night'
      ? [11, 20, 44]
      : timeOfDay === 'sunset'
      ? [226, 126, 76]
      : [152, 202, 242];
  const [hr, hg, hb] = hexToRgbTriplet(weatherAtmosphere?.hazeColorHex, defaultHaze);

  const stormTopAlpha = Math.min(0.84, 0.28 + overcastDim * 0.5 + stormDark * 0.32);
  const stormMidAlpha = Math.min(0.74, 0.16 + overcastDim * 0.4 + stormDark * 0.24 + precipFog * 0.22);
  const snowTopAlpha = Math.min(0.7, 0.18 + snowCover * 0.44);

  const atmosphereGradient =
    timeOfDay === 'night'
      ? 'linear-gradient(180deg, rgba(5, 10, 26, 0.62) 0%, rgba(12, 24, 52, 0.38) 46%, rgba(4, 10, 22, 0.20) 100%)'
      : snowCover > 0.15
      ? `linear-gradient(180deg, rgba(164, 180, 198, ${snowTopAlpha.toFixed(2)}) 0%, rgba(203, 213, 225, ${(snowTopAlpha * 0.68).toFixed(2)}) 50%, rgba(226, 232, 240, ${(snowCover * 0.24).toFixed(2)}) 100%)`
      : stormDark > 0.15 || overcastDim > 0.22
      ? `linear-gradient(180deg, rgba(24, 34, 48, ${stormTopAlpha.toFixed(2)}) 0%, rgba(51, 65, 85, ${stormMidAlpha.toFixed(2)}) 48%, rgba(30, 41, 59, ${(precipFog * 0.28).toFixed(2)}) 100%)`
      : timeOfDay === 'sunset'
      ? 'linear-gradient(180deg, rgba(44, 30, 72, 0.36) 0%, rgba(226, 118, 62, 0.26) 44%, rgba(16, 18, 36, 0.12) 100%)'
      : 'linear-gradient(180deg, rgba(130, 195, 246, 0.30) 0%, rgba(176, 218, 248, 0.15) 44%, rgba(12, 34, 64, 0.04) 100%)';

  // Pitch-responsive horizon aerial-perspective haze band synced to Three.js hazeColorHex
  const horizonAnchorPct = Number(clamp(34 + pitchDeg * 0.65 - highAltRatio * 7, 14, 58).toFixed(1));
  const midStopPct = Math.min(82, horizonAnchorPct + 24);
  const fadeEndPct = Math.min(96, horizonAnchorPct + 48);
  const horizonCenterAlpha = clamp(
    (timeOfDay === 'night' ? 0.32 : 0.28) +
      precipFog * 0.38 +
      overcastDim * 0.18 +
      highAltRatio * 0.16 +
      coastalMistFactor * 0.12,
    0.16,
    0.82
  );
  const horizonFogGradient = `linear-gradient(180deg, rgba(${hr}, ${hg}, ${hb}, ${(horizonCenterAlpha * 0.56).toFixed(2)}) 0%, rgba(${hr}, ${hg}, ${hb}, ${horizonCenterAlpha.toFixed(2)}) ${horizonAnchorPct}%, rgba(${hr}, ${hg}, ${hb}, ${(horizonCenterAlpha * 0.36).toFixed(2)}) ${midStopPct.toFixed(1)}%, rgba(${hr}, ${hg}, ${hb}, 0.0) ${fadeEndPct.toFixed(1)}%)`;

  const coastalAlpha = clamp(coastalMistFactor * lowAltRatio * (timeOfDay === 'night' ? 0.14 : 0.24), 0, 0.28);
  const coastalMistGradient =
    coastalAlpha > 0.015
      ? `linear-gradient(180deg, rgba(${hr}, ${hg}, ${hb}, 0) 38%, rgba(${hr}, ${hg}, ${hb}, ${coastalAlpha.toFixed(3)}) 68%, rgba(${hr}, ${hg}, ${hb}, 0) 96%)`
      : 'none';

  // Directional solar scattering glow anchored horizontally relative to sun azimuth (~258° sunset, ~148° noon)
  const sunAzimuthDeg = timeOfDay === 'sunset' ? 258 : 148;
  let relAngle = ((sunAzimuthDeg - headingDeg + 540) % 360) - 180;
  relAngle = clamp(relAngle, -95, 95);
  const sunXPct = clamp(50 + (relAngle / 75) * 42, 6, 94);
  const sunScatterStrength =
    timeOfDay === 'night'
      ? 0.0
      : (timeOfDay === 'sunset' ? 0.34 : 0.14) * (1 - overcastDim * 0.85) * (1 - Math.abs(relAngle) / 115);
  const solarGlowGradient =
    sunScatterStrength > 0.01
      ? `radial-gradient(ellipse 46% 24% at ${sunXPct.toFixed(1)}% ${Math.max(16, horizonAnchorPct - 2).toFixed(1)}%, ${
          timeOfDay === 'sunset'
            ? `rgba(255, 154, 76, ${sunScatterStrength.toFixed(2)})`
            : `rgba(255, 248, 224, ${sunScatterStrength.toFixed(2)})`
        } 0%, rgba(255, 190, 120, 0) 72%)`
      : 'none';

  // Dual-scale close-range tactile micro-detail overlays (fine grain <1.5km + macro strata <3.6km)
  const detailOverlayOpacity = Number(
    (
      0.18 *
      lowAltRatio *
      (1 + terrainContrastBoost * 0.28) *
      (timeOfDay === 'night' ? 0.5 : 1 - snowCover * 0.35)
    ).toFixed(3)
  );
  const macroDetailOpacity = Number(
    (
      0.11 *
      midAltRatio *
      (1 + terrainContrastBoost * 0.34) *
      (timeOfDay === 'night' ? 0.45 : 1 - snowCover * 0.25)
    ).toFixed(3)
  );
  const wetSpecularOpacity = Number(
    (wetness * lowAltRatio * (timeOfDay === 'night' ? 0.10 : 0.18)).toFixed(3)
  );

  const nightVignetteOpacity =
    timeOfDay === 'night' ? 0.42 : Number((0.12 + stormDark * 0.16).toFixed(2));
  const lightningOverlayOpacity = Number((lightningFlash * 0.24).toFixed(3));
  const map2dTiltDeg = Number(clamp(16 + pitchDeg * 0.12 - highAltRatio * 5, 10, 24).toFixed(1));

  return {
    filterCss,
    atmosphereGradient,
    horizonFogGradient,
    solarGlowGradient,
    coastalMistGradient,
    detailOverlayOpacity,
    macroDetailOpacity,
    wetSpecularOpacity,
    nightVignetteOpacity,
    lightningOverlayOpacity,
    map2dTiltDeg,
    horizonAnchorPct,
  };
}
