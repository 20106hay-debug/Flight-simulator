import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AircraftConfig } from '../types/flight';
import { getAircraftProfile } from '../data/aircraftConfigs';
import {
  AircraftMeshBundle,
  CockpitUpdateParams,
  ExhaustGroundClearanceContext,
  HeatDistortionShader,
  applyLuminousExhaustBlending,
  buildCockpitDetailGroup,
  computeHeatDistortionIntensity,
  computeSequentialGearDoorFraction,
  computeTerrainPlumeDeflection,
  createAircraftExternalLightsSystem,
  createHeadlessTextureFallback,
  createInstrumentGlassCoverMaterial,
  getAircraftSurfacePbrMaps,
  getCockpitPbrMaps,
  getTitaniumHeatTintTexture,
  getTireTreadTexture,
} from './jetShared';
import {
  configureSurfaceTexture,
  createX15InconelSkinTextureHiRes,
  ensurePlanarBoxUvs,
  normalizeExtrudeWingUvs,
} from './aircraftMaterials';

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstepRange(v: number, edge0: number, edge1: number): number {
  const t = clamp01((v - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export interface X15VacuumPlumeParams {
  firing: boolean;
  throttleNorm: number;
  pressureRatio: number;
  vacuumExpansion: number;
  bellFlare: number;
  plumeLengthScale: number;
  coreWidthScale: number;
  outerWidthScale: number;
  diamondSharpness: number;
  shockFrequency: number;
  coreBrightness: number;
  smokeOpacity: number;
}

/**
 * Pure atmospheric-pressure-driven XLR99 rocket plume expansion solver:
 * - Dense atmosphere (0–30 km): tight high-pressure jet with bright orange-white core,
 *   5 crisp Mach shock diamonds, and heavy LOX/NH3 exhaust condensation smoke trail.
 * - Near-vacuum (30–100+ km): ambient pressure -> 0 causes under-expanded wide bell/fan plume
 *   with luminous white-blue nozzle core, violet/golden-orange shear envelope, and feathered dissipation.
 */
export function computeX15VacuumPlumeParams(
  throttle: number,
  mach: number,
  airDensityRatio?: number,
  altitudeMeters?: number
): X15VacuumPlumeParams {
  const thr = Number.isFinite(throttle) ? clamp01(throttle) : 0;
  const safeMach = Number.isFinite(mach) ? Math.max(0, mach) : 0;
  const firing = thr > 0.03;

  let pressureRatio = 1.0;
  if (typeof airDensityRatio === 'number' && Number.isFinite(airDensityRatio)) {
    pressureRatio = clamp01(airDensityRatio);
  } else if (typeof altitudeMeters === 'number' && Number.isFinite(altitudeMeters)) {
    pressureRatio = clamp01(Math.exp(-Math.max(0, altitudeMeters) / 7200));
  }

  const altVacuum =
    typeof altitudeMeters === 'number' && Number.isFinite(altitudeMeters)
      ? smoothstepRange(altitudeMeters, 24000, 76000)
      : 0;
  const densityVacuum = smoothstepRange(0.055 - pressureRatio, 0.0, 0.0545);
  const vacuumExpansion = clamp01(Math.max(altVacuum, densityVacuum));

  const machStretch = 1.0 + Math.min(0.75, Math.max(0, safeMach - 0.8) * 0.14);
  const bellFlare = 0.22 + vacuumExpansion * 3.15 + thr * 0.18;
  const plumeLengthScale = (0.42 + thr * 1.18) * machStretch * (1.0 + vacuumExpansion * 0.34);
  const coreWidthScale = (0.76 + thr * 0.34) * (1.0 + vacuumExpansion * 0.55);
  const outerWidthScale = (0.88 + thr * 0.44) * (1.0 + vacuumExpansion * 1.65);

  const diamondRaw = firing ? smoothstepRange(thr, 0.24, 0.85) : 0;
  const diamondSharpness = diamondRaw * (1.0 - vacuumExpansion * 0.82);
  const shockFrequency = THREE.MathUtils.lerp(5.2, 2.1, vacuumExpansion);
  const coreBrightness = firing ? 0.45 + thr * 0.55 : 0;
  const smokeOpacity = firing ? clamp01(pressureRatio * (0.35 + thr * 0.65) * (1.0 - vacuumExpansion * 0.92)) : 0;

  return {
    firing,
    throttleNorm: thr,
    pressureRatio,
    vacuumExpansion,
    bellFlare,
    plumeLengthScale,
    coreWidthScale,
    outerWidthScale,
    diamondSharpness,
    shockFrequency,
    coreBrightness,
    smokeOpacity,
  };
}

export interface X15ThermalGlowAppearance {
  emissiveHex: string;
  emissiveIntensity: number;
  glowColorHex: string;
  glowOpacity: number;
}

export const X15_THERMAL_PART = {
  COOL: 0,
  FUSELAGE: 1,
  SIDE_FAIRING: 2,
  WING: 3,
  STABILATOR: 4,
  UPPER_FIN: 5,
  VENTRAL_FIN: 6,
  NOSE_SENSOR: 7,
  LEAD_STRIP: 8,
  FAIRING_CAP: 9,
} as const;

export type X15ThermalPartKind = (typeof X15_THERMAL_PART)[keyof typeof X15_THERMAL_PART];

/**
 * Pure deterministic aerodynamic stagnation & leading-edge heat-flux evaluator [0..1]
 * evaluated in each structural sub-part's exact local coordinate space so heat concentrates
 * tightly on the Q-Ball nose, swept wing/stabilator/fin leading edges, and fairing nose caps
 * while keeping mid/aft Inconel-X fuselage, dorsal spine, flaps, and leeward panels cool.
 */
export function computeX15StagnationHeatFlux(
  partKind: X15ThermalPartKind,
  x: number,
  y: number,
  z: number,
  nx: number = 0,
  ny: number = 0,
  nz: number = -1
): number {
  const nLen = Math.hypot(nx, ny, nz) || 1;
  const nnz = nz / nLen;

  switch (partKind) {
    case X15_THERMAL_PART.COOL:
      return 0;
    case X15_THERMAL_PART.FUSELAGE: {
      const noseZone = smoothstepRange(-z, 4.45, 6.55);
      const fwdDot = Math.max(0, -nnz);
      const noseStag = Math.pow(noseZone, 1.55) * (0.76 + 0.16 * fwdDot);
      const windwardBelly = smoothstepRange(-y, -0.05, 0.58) * smoothstepRange(-z, -1.2, 5.8);
      const bellySlip = Math.pow(windwardBelly, 1.85) * 0.22;
      return clamp01(Math.max(noseStag, bellySlip));
    }
    case X15_THERMAL_PART.SIDE_FAIRING: {
      const shoulder = smoothstepRange(-z, 2.95, 4.25);
      return clamp01(Math.pow(shoulder, 1.6) * 0.36);
    }
    case X15_THERMAL_PART.WING: {
      const tSpan = clamp01((x - 0.76) / 2.64);
      const zLE = -0.55 + tSpan * 2.0;
      const dAft = Math.max(0, z - zLE) * 0.797;
      const rootMask = smoothstepRange(x, 0.68, 0.94);
      const leHeat = Math.exp(-dAft / 0.17) * 0.94 * rootMask;
      const tipHeat =
        Math.exp(-Math.max(0, 3.4 - x) / 0.07) *
        Math.exp(-Math.max(0, z - 1.45) / 0.65) *
        0.46;
      return clamp01(Math.max(leHeat, tipHeat));
    }
    case X15_THERMAL_PART.STABILATOR: {
      const tSpan = clamp01(x / 1.75);
      const zLE = -0.58 + tSpan * 1.06;
      const dAft = Math.max(0, z - zLE) * 0.855;
      const rootMask = smoothstepRange(x, 0, 0.18);
      return clamp01(Math.exp(-dAft / 0.115) * 0.84 * rootMask);
    }
    case X15_THERMAL_PART.UPPER_FIN: {
      const tH = clamp01((y - 0.56) / 1.68);
      const zLE = 4.37 + tH * 1.5;
      const dAft = Math.max(0, z - zLE) * 0.746;
      const baseMask = smoothstepRange(y, 0.52, 0.72);
      return clamp01(Math.exp(-dAft / 0.15) * 0.86 * baseMask);
    }
    case X15_THERMAL_PART.VENTRAL_FIN: {
      const tD = clamp01(-y / 1.04);
      const zLE = -1.32 + tD * 1.08;
      const dAft = Math.max(0, z - zLE) * 0.694;
      const rootMask = smoothstepRange(-y, 0.02, 0.18);
      return clamp01(Math.exp(-dAft / 0.14) * 0.82 * rootMask);
    }
    case X15_THERMAL_PART.NOSE_SENSOR: {
      const fwdFace = Math.max(0, -nnz);
      const sphereStag = 0.84 + 0.16 * fwdFace;
      const coneAxial = 0.84 + 0.12 * smoothstepRange(-z, -0.125, 0.825);
      return clamp01(Math.max(sphereStag, coneAxial));
    }
    case X15_THERMAL_PART.LEAD_STRIP: {
      const windward = Math.pow(clamp01(-nnz * 0.52 + 0.48), 1.55);
      return clamp01(windward * 0.96);
    }
    case X15_THERMAL_PART.FAIRING_CAP: {
      const axial = smoothstepRange(-z, -0.725, 0.725);
      return clamp01(0.36 + 0.56 * Math.pow(axial, 1.15));
    }
    default:
      return 0;
  }
}

function annotateX15ThermalGeometry(
  geo: THREE.BufferGeometry,
  partKind: X15ThermalPartKind
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  if (!pos) return geo;
  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }
  const norm = geo.getAttribute('normal');
  const count = pos.count;
  const partAttr = new Float32Array(count);
  const fluxAttr = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    partAttr[i] = partKind;
    const nx = norm ? norm.getX(i) : 0;
    const ny = norm ? norm.getY(i) : 0;
    const nz = norm ? norm.getZ(i) : -1;
    fluxAttr[i] = computeX15StagnationHeatFlux(
      partKind,
      pos.getX(i),
      pos.getY(i),
      pos.getZ(i),
      nx,
      ny,
      nz
    );
  }

  geo.setAttribute('aThermalPart', new THREE.BufferAttribute(partAttr, 1));
  geo.setAttribute('aHeatFlux', new THREE.BufferAttribute(fluxAttr, 1));
  return geo;
}

const _cDarkCherry = new THREE.Color('#450a0a');
const _cDeepCrimson = new THREE.Color('#991b1b');
const _cRedOrange = new THREE.Color('#ea580c');
const _cOrangeAmber = new THREE.Color('#fb923c');
const _cWorkThermal = new THREE.Color();

/**
 * Maps aerodynamic reentry/hypersonic heating (0..1) to physical blackbody radiation:
 * 15–45%: deep cherry/crimson (#450a0a -> #991b1b)
 * 45–75%: red to red-orange (#dc2626 -> #ea580c)
 * 75–100%: localized incandescent orange-amber (#f97316 -> #fb923c), avoiding flat yellow washout.
 */
export function computeX15ThermalColorAndEmissive(thermalIntensity: number): X15ThermalGlowAppearance {
  const heat = Number.isFinite(thermalIntensity) ? clamp01(thermalIntensity) : 0;
  if (heat <= 0.015) {
    return {
      emissiveHex: '#000000',
      emissiveIntensity: 0,
      glowColorHex: '#450a0a',
      glowOpacity: 0,
    };
  }

  if (heat < 0.38) {
    _cWorkThermal.copy(_cDarkCherry).lerp(_cDeepCrimson, heat / 0.38);
  } else if (heat < 0.74) {
    _cWorkThermal.copy(_cDeepCrimson).lerp(_cRedOrange, (heat - 0.38) / 0.36);
  } else {
    _cWorkThermal.copy(_cRedOrange).lerp(_cOrangeAmber, (heat - 0.74) / 0.26);
  }
  const hex = `#${_cWorkThermal.getHexString()}`;
  return {
    emissiveHex: hex,
    emissiveIntensity: Number((0.28 + Math.pow(heat, 1.38) * 2.18).toFixed(3)),
    glowColorHex: hex,
    glowOpacity: Number((0.03 + Math.pow(heat, 1.15) * 0.23).toFixed(3)),
  };
}

function createX15VacuumPlumeMaterial(isCore: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uThrottle: { value: 0 },
      uVacuumExpansion: { value: 0 },
      uBellFlare: { value: 0.25 },
      uShockFreq: { value: 5.2 },
      uDiamondSharpness: { value: 0 },
      uMach: { value: 0 },
      uIsCore: { value: isCore ? 1.0 : 0.0 },
    },
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying float vAxial;
      varying float vAngle;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      uniform float uTime;
      uniform float uThrottle;
      uniform float uVacuumExpansion;
      uniform float uBellFlare;
      uniform float uShockFreq;
      uniform float uDiamondSharpness;
      uniform float uIsCore;

      void main() {
        float axial = clamp(position.z, 0.0, 1.0);
        vAxial = axial;
        float angle = atan(position.y, position.x);
        vAngle = angle;

        // Under-expanded vacuum bell / fan contour as ambient pressure -> 0
        float bellCurve = pow(axial, mix(0.88, 0.56, uVacuumExpansion));
        float lowAltTaper = 1.0 - smoothstep(0.42, 1.0, axial) * (1.0 - uVacuumExpansion * 0.82) * (0.48 - 0.14 * uIsCore);
        float vacuumFlare = 1.0 + uBellFlare * bellCurve * mix(1.0, 0.48, uIsCore);

        // Standing Mach shock cell constriction / bulge in dense air
        float shockWave = sin(axial * 3.14159265 * uShockFreq * 2.0) * uDiamondSharpness * 0.13 * (1.0 - axial * 0.6);

        // High-frequency exhaust shear-layer turbulence
        float pulseSpeed = 42.0 + uThrottle * 24.0;
        float flutter = sin(axial * 18.0 - uTime * pulseSpeed + cos(angle * 2.0)) * (0.03 + 0.05 * axial);

        float radScale = max(0.08, (lowAltTaper * vacuumFlare) + shockWave + flutter);

        vec3 displaced = position;
        displaced.xy *= radScale;

        // Approximate analytical normal correction for smooth Fresnel edge feathering
        vec3 n = normalize(vec3(normal.x, normal.y, normal.z - 0.18 * uBellFlare * (1.0 - axial)));
        vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
        vViewNormal = normalize(normalMatrix * n);
        vViewDir = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      varying float vAxial;
      varying float vAngle;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      uniform float uTime;
      uniform float uThrottle;
      uniform float uVacuumExpansion;
      uniform float uShockFreq;
      uniform float uDiamondSharpness;
      uniform float uIsCore;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2D(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        #include <logdepthbuf_fragment>
        float axial = clamp(vAxial, 0.0, 1.0);
        float ndotv = abs(dot(normalize(vViewNormal), normalize(vViewDir)));

        // Soft Fresnel feathering removes any cone silhouette outline
        float fresnelPow = mix(1.35, 1.85, uVacuumExpansion);
        float radialFeather = pow(clamp(ndotv, 0.0, 1.0), fresnelPow);

        float flow = uTime * (14.0 + uThrottle * 14.0);
        float turb = noise2D(vec2(axial * 10.0 - flow, cos(vAngle) * 2.2 + sin(vAngle) * 2.2));
        float fineTurb = noise2D(vec2(axial * 22.0 - flow * 1.45, sin(vAngle * 2.0) * 3.0));
        float plasmaNoise = 0.74 + 0.26 * (turb * 0.65 + fineTurb * 0.35);

        // Axial luminosity envelope: intense at XLR99 nozzle lip, smoothly feathering into cosmos
        float nozzleHot = exp(-axial * mix(4.2, 2.8, uVacuumExpansion));
        float axialFade = smoothstep(0.0, 0.035, axial) * pow(1.0 - smoothstep(0.08, 1.0, axial), mix(1.45, 2.05, uVacuumExpansion));
        float machNode = pow(max(0.0, cos(axial * 3.14159265 * uShockFreq)), 6.0) * uDiamondSharpness;

        // Dense atmosphere colors: fiery orange-amber -> bright shock peach -> violet trace
        vec3 atmoCoreCol = mix(vec3(1.0, 0.96, 0.88), vec3(0.74, 0.90, 1.0), smoothstep(0.05, 0.55, axial));
        vec3 atmoOuterCol = mix(vec3(1.0, 0.56, 0.14), vec3(0.96, 0.38, 0.10), smoothstep(0.12, 0.65, axial));
        atmoOuterCol = mix(atmoOuterCol, vec3(0.68, 0.42, 0.92), smoothstep(0.55, 0.98, axial) * 0.55);

        // Vacuum colors: incandescent white-blue nozzle -> violet/indigo shock -> golden-amber dissipation
        vec3 vacCoreCol = mix(vec3(0.95, 0.98, 1.0), vec3(0.45, 0.80, 1.0), smoothstep(0.06, 0.48, axial));
        vacCoreCol = mix(vacCoreCol, vec3(0.76, 0.64, 1.0), smoothstep(0.45, 0.92, axial));
        vec3 vacOuterCol = mix(vec3(0.74, 0.86, 1.0), vec3(0.68, 0.52, 0.98), smoothstep(0.08, 0.45, axial));
        vacOuterCol = mix(vacOuterCol, vec3(0.98, 0.72, 0.32), smoothstep(0.42, 0.88, axial) * 0.72);

        vec3 baseCol = uIsCore > 0.5
          ? mix(atmoCoreCol, vacCoreCol, uVacuumExpansion)
          : mix(atmoOuterCol, vacOuterCol, uVacuumExpansion);

        vec3 diamondCol = mix(vec3(0.86, 0.96, 1.0), vec3(1.0, 0.88, 0.62), smoothstep(0.25, 0.85, axial));
        vec3 finalCol = baseCol + diamondCol * (machNode * 0.85) + vec3(1.0, 0.96, 0.92) * (nozzleHot * 0.45);

        float coreGain = uIsCore > 0.5 ? (0.46 + uThrottle * 0.52) : (0.28 + uThrottle * 0.48);
        float vacuumDim = mix(1.0, 0.68, uVacuumExpansion * (1.0 - uIsCore * 0.5));
        float tailClip = 1.0 - smoothstep(0.66, 0.99, axial);
        float alpha = clamp((axialFade * 0.92 + nozzleHot * 0.42 + machNode * 0.35) * tailClip * radialFeather * plasmaNoise * coreGain * vacuumDim, 0.0, 0.96);

        if (alpha < 0.004) discard;
        gl_FragColor = vec4(finalCol, alpha);
      }
    `,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

function createX15VacuumPlumeMaterialSafe(isCore: boolean): THREE.ShaderMaterial {
  return applyLuminousExhaustBlending(createX15VacuumPlumeMaterial(isCore));
}

function createX15MachDiamondMaterial(): THREE.ShaderMaterial {
  return applyLuminousExhaustBlending(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uVacuumSoftness: { value: 0 },
        uPhaseOffset: { value: 0 },
        uWarmColor: { value: new THREE.Color('#fdba74') },
      },
      vertexShader: `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        varying vec3 vViewNormal;
        varying vec3 vViewDir;
        varying vec3 vLocalPos;
        void main() {
          vLocalPos = position;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vViewNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
          #include <logdepthbuf_vertex>
        }
      `,
      fragmentShader: `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        varying vec3 vViewNormal;
        varying vec3 vViewDir;
        varying vec3 vLocalPos;
        uniform float uTime;
        uniform float uOpacity;
        uniform float uVacuumSoftness;
        uniform float uPhaseOffset;
        uniform vec3 uWarmColor;

        void main() {
          #include <logdepthbuf_fragment>
          float ndotv = abs(dot(normalize(vViewNormal), normalize(vViewDir)));
          float coreCenter = pow(clamp(ndotv, 0.0, 1.0), mix(1.55, 2.35, uVacuumSoftness));
          float pulse = 0.88 + 0.12 * sin(uTime * 56.0 + uPhaseOffset);
          vec3 col = mix(uWarmColor, vec3(0.92, 0.97, 1.0), smoothstep(0.35, 0.92, ndotv));
          float alpha = clamp(coreCenter * uOpacity * pulse, 0.0, 0.95);
          if (alpha < 0.005) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthTest: true,
      depthWrite: false,
    })
  );
}

function createX15RcsJetMaterial(): THREE.ShaderMaterial {
  return applyLuminousExhaustBlending(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uActivity: { value: 0 },
      },
      vertexShader: `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        varying float vAxial;
        varying float vAngle;
        varying vec3 vViewNormal;
        varying vec3 vViewDir;
        uniform float uTime;
        uniform float uActivity;
        void main() {
          float axial = clamp(position.y, 0.0, 1.0);
          vAxial = axial;
          vAngle = atan(position.z, position.x);
          float flare = 0.42 + pow(axial, 0.62) * (1.55 + uActivity * 0.75);
          float buzz = 1.0 + 0.08 * sin(axial * 24.0 - uTime * 68.0);
          vec3 p = position;
          p.xz *= flare * buzz;
          vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
          vViewNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
          #include <logdepthbuf_vertex>
        }
      `,
      fragmentShader: `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        varying float vAxial;
        varying float vAngle;
        varying vec3 vViewNormal;
        varying vec3 vViewDir;
        uniform float uTime;
        uniform float uActivity;
        void main() {
          #include <logdepthbuf_fragment>
          float ndotv = abs(dot(normalize(vViewNormal), normalize(vViewDir)));
          float feather = pow(clamp(ndotv, 0.0, 1.0), 1.35);
          float axialFade = smoothstep(0.0, 0.04, vAxial) * pow(1.0 - vAxial, 1.65);
          float shockRing = 0.75 + 0.25 * cos(vAxial * 26.0 - uTime * 54.0);
          vec3 col = mix(vec3(1.0, 1.0, 1.0), vec3(0.68, 0.90, 1.0), smoothstep(0.1, 0.85, vAxial));
          float alpha = clamp(axialFade * feather * shockRing * (0.35 + uActivity * 0.65), 0.0, 0.92);
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
}

function createX15ThermalSheathMaterial(): THREE.ShaderMaterial {
  return applyLuminousExhaustBlending(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uHeatColor: { value: new THREE.Color('#991b1b') },
      },
      vertexShader: `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        varying vec3 vViewNormal;
        varying vec3 vViewDir;
        varying vec3 vLocalNormal;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vLocalNormal = normal;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vViewNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
          #include <logdepthbuf_vertex>
        }
      `,
      fragmentShader: `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        varying vec3 vViewNormal;
        varying vec3 vViewDir;
        varying vec3 vLocalNormal;
        varying vec2 vUv;
        uniform float uTime;
        uniform float uOpacity;
        uniform vec3 uHeatColor;
        void main() {
          #include <logdepthbuf_fragment>
          if (uOpacity <= 0.002) discard;
          float ndotv = abs(dot(normalize(vViewNormal), normalize(vViewDir)));
          // High-power edge feathering eliminates visible cylinder/sphere silhouette seams
          float edgeFeather = pow(clamp(ndotv, 0.0, 1.0), 2.15);
          float windwardMask = smoothstep(-0.35, 0.75, -normalize(vLocalNormal).z);
          float pulse = 0.93 + 0.07 * sin(uTime * 17.0 + vUv.y * 10.0);
          vec3 amberEdge = vec3(1.0, 0.42, 0.08);
          vec3 col = mix(uHeatColor * 0.92, amberEdge, clamp(edgeFeather * 0.35, 0.0, 0.45));
          float alpha = clamp(edgeFeather * (0.45 + 0.55 * windwardMask) * uOpacity * pulse, 0.0, 0.24);
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
}

function applyX15BlackbodyThermalShader(
  mat: THREE.MeshStandardMaterial,
  thermalUniforms: { uThermalLevel: { value: number } },
  cacheKey: string
): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uThermalLevel = thermalUniforms.uThermalLevel;
    shader.vertexShader =
      `attribute float aThermalPart;\nattribute float aHeatFlux;\nvarying float vThermalPart;\nvarying float vVertexHeatFlux;\nvarying vec3 vThermalGeoPos;\nvarying vec3 vThermalGeoNormal;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvThermalPart = aThermalPart;\nvVertexHeatFlux = aHeatFlux;\nvThermalGeoPos = position;\nvThermalGeoNormal = normal;`
      );
    shader.fragmentShader =
      `varying float vThermalPart;\nvarying float vVertexHeatFlux;\nvarying vec3 vThermalGeoPos;\nvarying vec3 vThermalGeoNormal;\nuniform float uThermalLevel;\n` +
      `float x15EvalPixelHeatFlux(float partKind, vec3 p, vec3 n) {\n` +
      `  float pk = floor(partKind + 0.5);\n` +
      `  vec3 nn = normalize(n + vec3(0.0, 0.0, -1e-5));\n` +
      `  if (pk < 0.5) {\n` +
      `    return 0.0;\n` +
      `  } else if (pk < 1.5) {\n` +
      `    float noseZone = smoothstep(-4.45, -6.55, p.z);\n` +
      `    float fwdDot = max(0.0, -nn.z);\n` +
      `    float noseStag = pow(noseZone, 1.55) * (0.76 + 0.16 * fwdDot);\n` +
      `    float windwardBelly = smoothstep(0.05, -0.58, p.y) * smoothstep(1.2, -5.8, p.z);\n` +
      `    float bellySlip = pow(windwardBelly, 1.85) * 0.22;\n` +
      `    return clamp(max(noseStag, bellySlip), 0.0, 1.0);\n` +
      `  } else if (pk < 2.5) {\n` +
      `    float shoulder = smoothstep(-2.95, -4.25, p.z);\n` +
      `    return clamp(pow(shoulder, 1.60) * 0.36, 0.0, 1.0);\n` +
      `  } else if (pk < 3.5) {\n` +
      `    float tSpan = clamp((p.x - 0.76) / 2.64, 0.0, 1.0);\n` +
      `    float zLE = -0.55 + tSpan * 2.00;\n` +
      `    float dAft = max(0.0, p.z - zLE) * 0.797;\n` +
      `    float rootMask = smoothstep(0.68, 0.94, p.x);\n` +
      `    float leHeat = exp(-dAft / 0.17) * 0.94 * rootMask;\n` +
      `    float tipHeat = exp(-max(0.0, 3.40 - p.x) / 0.07) * exp(-max(0.0, p.z - 1.45) / 0.65) * 0.46;\n` +
      `    return clamp(max(leHeat, tipHeat), 0.0, 1.0);\n` +
      `  } else if (pk < 4.5) {\n` +
      `    float tSpan = clamp(p.x / 1.75, 0.0, 1.0);\n` +
      `    float zLE = -0.58 + tSpan * 1.06;\n` +
      `    float dAft = max(0.0, p.z - zLE) * 0.855;\n` +
      `    float rootMask = smoothstep(0.0, 0.18, p.x);\n` +
      `    return clamp(exp(-dAft / 0.115) * 0.84 * rootMask, 0.0, 1.0);\n` +
      `  } else if (pk < 5.5) {\n` +
      `    float tH = clamp((p.y - 0.56) / 1.68, 0.0, 1.0);\n` +
      `    float zLE = 4.37 + tH * 1.50;\n` +
      `    float dAft = max(0.0, p.z - zLE) * 0.746;\n` +
      `    float baseMask = smoothstep(0.52, 0.72, p.y);\n` +
      `    return clamp(exp(-dAft / 0.15) * 0.86 * baseMask, 0.0, 1.0);\n` +
      `  } else if (pk < 6.5) {\n` +
      `    float tD = clamp(-p.y / 1.04, 0.0, 1.0);\n` +
      `    float zLE = -1.32 + tD * 1.08;\n` +
      `    float dAft = max(0.0, p.z - zLE) * 0.694;\n` +
      `    float rootMask = smoothstep(0.02, 0.18, -p.y);\n` +
      `    return clamp(exp(-dAft / 0.14) * 0.82 * rootMask, 0.0, 1.0);\n` +
      `  } else if (pk < 7.5) {\n` +
      `    float sphereStag = 0.84 + 0.16 * max(0.0, -nn.z);\n` +
      `    float coneAxial = 0.84 + 0.12 * smoothstep(0.125, -0.825, p.z);\n` +
      `    return clamp(max(sphereStag, coneAxial), 0.0, 1.0);\n` +
      `  } else if (pk < 8.5) {\n` +
      `    return clamp(pow(clamp(-nn.z * 0.52 + 0.48, 0.0, 1.0), 1.55) * 0.96, 0.0, 1.0);\n` +
      `  } else {\n` +
      `    return clamp(0.36 + 0.56 * pow(smoothstep(0.725, -0.725, p.z), 1.15), 0.0, 1.0);\n` +
      `  }\n` +
      `}\n` +
      `vec3 x15BlackbodyRadiance(float localTemp) {\n` +
      `  if (localTemp <= 0.06) return vec3(0.0);\n` +
      `  vec3 darkCherry = vec3(0.055, 0.002, 0.002);\n` +
      `  vec3 deepCrimson = vec3(0.34, 0.011, 0.008);\n` +
      `  vec3 redOrange = vec3(0.84, 0.088, 0.004);\n` +
      `  vec3 brightOrange = vec3(0.98, 0.215, 0.012);\n` +
      `  vec3 amberCore = vec3(1.00, 0.365, 0.036);\n` +
      `  vec3 col = mix(darkCherry, deepCrimson, smoothstep(0.06, 0.32, localTemp));\n` +
      `  col = mix(col, redOrange, smoothstep(0.32, 0.62, localTemp));\n` +
      `  col = mix(col, brightOrange, smoothstep(0.62, 0.84, localTemp));\n` +
      `  col = mix(col, amberCore, smoothstep(0.84, 1.00, localTemp));\n` +
      `  float radiance = 0.22 + pow(clamp((localTemp - 0.06) / 0.94, 0.0, 1.0), 1.65) * 1.95;\n` +
      `  return col * radiance;\n` +
      `}\n` +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (uThermalLevel > 0.01) {
          float pxFlux = mix(vVertexHeatFlux, x15EvalPixelHeatFlux(vThermalPart, vThermalGeoPos, vThermalGeoNormal), 0.92);
          float localTemp = clamp(uThermalLevel * pxFlux, 0.0, 1.0);
          float surfaceContrast = 0.82 + 0.18 * clamp(dot(diffuseColor.rgb, vec3(0.35)) * 3.2, 0.0, 1.0);
          totalEmissiveRadiance += x15BlackbodyRadiance(localTemp) * surfaceContrast;
        }`
      );
  };
  mat.customProgramCacheKey = () => cacheKey;
}

function mergeStaticX15Parts(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const prepared = geometries.map((g) => {
    const c = g.index ? g.toNonIndexed() : g.clone();
    if (!c.getAttribute('normal')) c.computeVertexNormals();
    ensurePlanarBoxUvs(c, 2.4);
    if (!c.getAttribute('aThermalPart') || !c.getAttribute('aHeatFlux')) {
      annotateX15ThermalGeometry(c, X15_THERMAL_PART.COOL);
    }
    for (const attr of Object.keys(c.attributes)) {
      if (
        attr !== 'position' &&
        attr !== 'normal' &&
        attr !== 'uv' &&
        attr !== 'aThermalPart' &&
        attr !== 'aHeatFlux'
      ) {
        c.deleteAttribute(attr);
      }
    }
    return c;
  });
  const merged = mergeGeometries(prepared, false);
  for (const g of prepared) g.dispose();
  return merged;
}

function createX15RetroInstrumentTexture(): {
  texture: THREE.Texture;
  ctx: CanvasRenderingContext2D | null;
} {
  if (typeof document === 'undefined') {
    return { texture: createHeadlessTextureFallback('#111827', true), ctx: null };
  }
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  tex.anisotropy = 8;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return { texture: tex, ctx };
}

function drawX15RetroPanel(
  ctx: CanvasRenderingContext2D,
  mach: number,
  gForce: number,
  throttle: number,
  pitchDeg: number,
  rollDeg: number,
  rcsActive: boolean,
  altitudeMeters: number = 0,
  thermalGlowIntensity: number = 0,
  skinTempCelsius?: number,
  thermalLoadRatio?: number,
  thermalWarn?: boolean
): void {
  const w = 1024;
  const h = 512;

  // Vintage painted-steel slate background
  const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
  bgGrad.addColorStop(0, '#141921');
  bgGrad.addColorStop(1, '#0b0e14');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle recessed sub-panel borders & corner screw heads
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, w - 16, h - 16);
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 2;
  ctx.strokeRect(18, 18, 308, 398);
  ctx.strokeRect(338, 18, 348, 398);
  ctx.strokeRect(698, 18, 308, 398);

  const drawScrew = (sx: number, sy: number) => {
    ctx.beginPath();
    ctx.arc(sx, sy, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#475569';
    ctx.fill();
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(sx - 3.5, sy - 2.5);
    ctx.lineTo(sx + 3.5, sy + 2.5);
    ctx.stroke();
  };
  for (const sx of [30, 314, 350, 674, 710, 994]) {
    drawScrew(sx, 30);
    drawScrew(sx, 404);
  }

  const drawSingleDial = (
    cx: number,
    cy: number,
    r: number,
    title: string,
    frac: number,
    readout: string,
    accent: string,
    warnFrom = 0.8
  ) => {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r + 6, 0, Math.PI * 2);
    ctx.fillStyle = '#1e2530';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#05070b';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#64748b';
    ctx.stroke();

    for (let i = 0; i <= 20; i++) {
      const u = i / 20;
      const a = Math.PI * 0.75 + u * Math.PI * 1.5;
      const major = i % 2 === 0;
      const r0 = r * (major ? 0.72 : 0.81);
      const r1 = r * 0.91;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.lineWidth = major ? 3 : 1.5;
      ctx.strokeStyle = u >= warnFrom ? '#ef4444' : major ? '#e2e8f0' : '#94a3b8';
      ctx.stroke();
    }

    const clampedFrac = Math.max(0, Math.min(1, frac));
    const needleAng = Math.PI * 0.75 + clampedFrac * Math.PI * 1.5;
    ctx.beginPath();
    ctx.moveTo(cx - Math.cos(needleAng) * (r * 0.18), cy - Math.sin(needleAng) * (r * 0.18));
    ctx.lineTo(cx + Math.cos(needleAng) * (r * 0.82), cy + Math.sin(needleAng) * (r * 0.82));
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = accent;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#e2e8f0';
    ctx.fill();

    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 16px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(title, cx, cy - r * 0.34);

    // Drum readout inset
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(cx - r * 0.48, cy + r * 0.28, r * 0.96, 28);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cx - r * 0.48, cy + r * 0.28, r * 0.96, 28);
    ctx.fillStyle = accent;
    ctx.font = 'bold 18px monospace';
    ctx.fillText(readout, cx, cy + r * 0.28 + 20);
    ctx.restore();
  };

  // 1. Top-Left: Inertial Mach Indicator (0 - 7.0)
  drawSingleDial(172, 122, 86, 'INERTIAL MACH', mach / 7.0, `M ${mach.toFixed(2)}`, '#fbbf24', 0.86);

  // 2. Bottom-Left: 3-Needle High-Altitude Altimeter (0 - 120 km)
  const altKm = Math.max(0, altitudeMeters / 1000);
  {
    const cx = 172;
    const cy = 318;
    const r = 84;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r + 6, 0, Math.PI * 2);
    ctx.fillStyle = '#1e2530';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#05070b';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#64748b';
    ctx.stroke();

    for (let i = 0; i < 50; i++) {
      const a = -Math.PI / 2 + (i / 50) * Math.PI * 2;
      const major = i % 5 === 0;
      const r0 = r * (major ? 0.72 : 0.82);
      const r1 = r * 0.92;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.lineWidth = major ? 2.5 : 1.2;
      ctx.strokeStyle = major ? '#f8fafc' : '#94a3b8';
      ctx.stroke();
      if (major) {
        const num = i / 5;
        ctx.fillStyle = '#cbd5e1';
        ctx.font = 'bold 14px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(num), cx + Math.cos(a) * (r * 0.56), cy + Math.sin(a) * (r * 0.56));
      }
    }
    ctx.textBaseline = 'alphabetic';

    // 10km broad pointer (1 rev = 100 km)
    const a10km = -Math.PI / 2 + ((altKm / 100) % 1) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a10km) * (r * 0.46), cy + Math.sin(a10km) * (r * 0.46));
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#38bdf8';
    ctx.stroke();

    // 1km medium pointer (1 rev = 10 km)
    const a1km = -Math.PI / 2 + ((altKm / 10) % 1) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a1km) * (r * 0.68), cy + Math.sin(a1km) * (r * 0.68));
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#f8fafc';
    ctx.stroke();

    // 100m fast thin pointer (1 rev = 1 km)
    const a100m = -Math.PI / 2 + (altKm % 1) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a100m) * (r * 0.86), cy + Math.sin(a100m) * (r * 0.86));
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fbbf24';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 7, 0, Math.PI * 2);
    ctx.fillStyle = '#e2e8f0';
    ctx.fill();

    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('ALT KM', cx, cy - 26);

    ctx.fillStyle = '#0b1220';
    ctx.fillRect(cx - 46, cy + 20, 92, 24);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cx - 46, cy + 20, 92, 24);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 16px monospace';
    ctx.fillText(`${altKm.toFixed(1)} KM`, cx, cy + 37);
    ctx.restore();
  }

  // 3. Center: Authentic 1960s Spherical 8-Ball FDAI (Flight Director Attitude Indicator)
  {
    const adiX = 512;
    const adiY = 205;
    const adiR = 132;

    ctx.fillStyle = '#1e2530';
    ctx.beginPath();
    ctx.arc(adiX, adiY, adiR + 10, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.arc(adiX, adiY, adiR, 0, Math.PI * 2);
    ctx.clip();

    ctx.translate(adiX, adiY);
    ctx.rotate((-rollDeg * Math.PI) / 180);
    const pitchOffset = Math.max(-105, Math.min(105, pitchDeg * 2.2));

    // Sky hemisphere (1960s slate cobalt) & Ground hemisphere (ochre/umber)
    ctx.fillStyle = '#1d4ed8';
    ctx.fillRect(-adiR * 1.6, -adiR * 2.2 + pitchOffset, adiR * 3.2, adiR * 2.2);
    ctx.fillStyle = '#451a03';
    ctx.fillRect(-adiR * 1.6, pitchOffset, adiR * 3.2, adiR * 2.2);

    // Horizon line & pitch ladder bars
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-adiR * 1.3, pitchOffset);
    ctx.lineTo(adiR * 1.3, pitchOffset);
    ctx.stroke();

    ctx.font = 'bold 14px monospace';
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    for (const deg of [-40, -20, -10, 10, 20, 40]) {
      const yLine = pitchOffset - deg * 2.2;
      const halfSpan = Math.abs(deg) % 20 === 0 ? 44 : 26;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(-halfSpan, yLine);
      ctx.lineTo(halfSpan, yLine);
      ctx.stroke();
      if (Math.abs(deg) % 20 === 0) {
        ctx.fillText(String(Math.abs(deg)), -halfSpan - 18, yLine + 5);
        ctx.fillText(String(Math.abs(deg)), halfSpan + 18, yLine + 5);
      }
    }

    // Center meridian vertical line on sphere
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -adiR * 1.4);
    ctx.lineTo(0, adiR * 1.4);
    ctx.stroke();
    ctx.restore();

    // Spherical vignette lighting for true 3D 8-Ball curvature
    const sphereShade = ctx.createRadialGradient(adiX - 36, adiY - 36, adiR * 0.15, adiX, adiY, adiR);
    sphereShade.addColorStop(0, 'rgba(255,255,255,0.12)');
    sphereShade.addColorStop(0.65, 'rgba(0,0,0,0.08)');
    sphereShade.addColorStop(1, 'rgba(0,0,0,0.62)');
    ctx.fillStyle = sphereShade;
    ctx.beginPath();
    ctx.arc(adiX, adiY, adiR, 0, Math.PI * 2);
    ctx.fill();

    // Bezel ring & top bank angle index marks
    ctx.beginPath();
    ctx.arc(adiX, adiY, adiR, 0, Math.PI * 2);
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#64748b';
    ctx.stroke();

    for (const deg of [-60, -45, -30, -15, 0, 15, 30, 45, 60]) {
      const rad = ((deg - 90) * Math.PI) / 180;
      const rIn = adiR - 10;
      const rOut = adiR + 2;
      ctx.beginPath();
      ctx.moveTo(adiX + Math.cos(rad) * rIn, adiY + Math.sin(rad) * rIn);
      ctx.lineTo(adiX + Math.cos(rad) * rOut, adiY + Math.sin(rad) * rOut);
      ctx.lineWidth = deg === 0 ? 4 : 2;
      ctx.strokeStyle = deg === 0 ? '#fbbf24' : '#e2e8f0';
      ctx.stroke();
    }

    // Fixed golden-amber aircraft bore symbol & crosshairs
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(adiX - 52, adiY);
    ctx.lineTo(adiX - 14, adiY);
    ctx.lineTo(adiX, adiY + 14);
    ctx.lineTo(adiX + 14, adiY);
    ctx.lineTo(adiX + 52, adiY);
    ctx.stroke();

    // FDAI Title + Ballistic Slip/Pitch Digital Strip
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 16px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('SPHERICAL FDAI  (8-BALL)', adiX, 46);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(`PITCH ${pitchDeg >= 0 ? '+' : ''}${pitchDeg.toFixed(0)}°   BANK ${rollDeg.toFixed(0)}°`, adiX, 376);

    // Slip tube bar below 8-Ball
    ctx.fillStyle = '#05070b';
    ctx.fillRect(adiX - 72, 386, 144, 18);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 2;
    ctx.strokeRect(adiX - 72, 386, 144, 18);
    const slipX = adiX + Math.max(-54, Math.min(54, rollDeg * 0.45));
    ctx.beginPath();
    ctx.arc(slipX, 395, 7, 0, Math.PI * 2);
    ctx.fillStyle = '#e2e8f0';
    ctx.fill();
  }

  // 4. Top-Right: XLR99 Chamber Pressure + LOX / NH3 Propellant Columns
  drawSingleDial(804, 122, 82, 'XLR99 PSI', throttle, `${Math.round(throttle * 600)}`, '#fb923c', 0.92);

  // Twin vertical LOX & NH3 propellant columns
  const drawPropBar = (bx: number, label: string, frac: number, color: string) => {
    ctx.fillStyle = '#05070b';
    ctx.fillRect(bx, 50, 32, 138);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, 50, 32, 138);
    const fillH = Math.round(130 * Math.max(0.08, Math.min(1, frac)));
    ctx.fillStyle = color;
    ctx.fillRect(bx + 4, 50 + 134 - fillH, 24, fillH);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(label, bx + 16, 206);
  };
  const propFrac = Math.max(0.18, 0.96 - throttle * 0.14);
  drawPropBar(908, 'LOX', propFrac, '#38bdf8');
  drawPropBar(954, 'NH3', propFrac * 0.97, '#fbbf24');

  // 5. Bottom-Right: Inconel-X Skin Thermal Load Gauge
  const tempC =
    skinTempCelsius !== undefined
      ? Math.round(skinTempCelsius)
      : Math.round(65 + Math.max(thermalGlowIntensity, Math.max(0, (mach - 2.0) / 4.7)) * 1180);
  const thermalFrac =
    thermalLoadRatio !== undefined
      ? Math.max(0, Math.min(1, thermalLoadRatio))
      : Math.max(0, Math.min(1, (tempC - 50) / 1300));
  drawSingleDial(
    852,
    318,
    84,
    'INCONEL °C',
    thermalFrac,
    `${tempC}°C`,
    thermalWarn || thermalFrac >= 0.85 ? '#ef4444' : thermalFrac > 0.45 ? '#f97316' : '#38bdf8',
    0.85
  );

  // 6. Bottom Annunciator Bar: G-Load, Ballistic RCS Cluster, N2 & Thermal Caution
  ctx.fillStyle = '#0f1622';
  ctx.fillRect(18, 428, 988, 66);
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(18, 428, 988, 66);

  const drawLamp = (lx: number, ly: number, lw: number, text: string, active: boolean, activeBg: string, activeFg: string) => {
    ctx.fillStyle = active ? activeBg : '#070a10';
    ctx.fillRect(lx, ly, lw, 42);
    ctx.strokeStyle = active ? activeFg : '#334155';
    ctx.lineWidth = 2;
    ctx.strokeRect(lx, ly, lw, 42);
    ctx.fillStyle = active ? activeFg : '#475569';
    ctx.font = 'bold 17px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(text, lx + lw / 2, ly + 27);
  };

  drawLamp(34, 440, 180, `ACCEL ${gForce.toFixed(1)}G`, Math.abs(gForce) > 4.5, '#451a03', '#fbbf24');
  drawLamp(228, 440, 250, rcsActive ? 'BALLISTIC RCS: ON' : 'RCS: AERO STBY', rcsActive, '#082f49', '#38bdf8');
  drawLamp(492, 440, 155, 'NOSE P/Y', rcsActive, '#082f49', '#7dd3fc');
  drawLamp(661, 440, 155, 'WING ROLL', rcsActive, '#082f49', '#7dd3fc');
  const skinWarnActive = Boolean(thermalWarn) || tempC >= 850;
  drawLamp(830, 440, 160, skinWarnActive ? 'SKIN HEAT!' : 'N2: 98% OK', skinWarnActive, '#450a0a', '#f87171');
}

/**
 * Procedural 1:1 North American X-15A-2 Hypersonic Rocket Plane (15.45m length, 6.80m wingspan).
 * Features Q-Ball nose sensor + needle pitot, cylindrical Inconel-X hull with sharp sunlit rim contrast,
 * full-length side fairings, thin stubby trapezoidal wings, differential rolling horizontal stabilators,
 * thick wedge upper/lower vertical fins, dual nosewheel + twin aft tail skids, atmospheric-pressure
 * Vacuum Plume Expansion shader + 5 glowing Mach Diamonds, PBR emissive + radiative thermal leading edges,
 * and 8 supersonic cold-gas RCS shock-jet thrusters.
 */
export function buildX15RocketPlaneMesh(
  paintSchemeIndex: number = 0,
  config?: AircraftConfig
): AircraftMeshBundle {
  const profile = getAircraftProfile('x15');
  const scheme =
    (config?.paintSchemes || profile.paintSchemes)[paintSchemeIndex] ||
    profile.paintSchemes[0];
  const hullHex = scheme?.hullColor ?? '#12151a';
  const accentHex = scheme?.accentColor ?? '#f59e0b';
  const canopyHex = scheme?.canopyColor ?? '#1e293b';

  const group = new THREE.Group();
  group.name = 'x15_rocket_plane';

  const inconelMaps = getAircraftSurfacePbrMaps('inconel-rocket');
  const nozzleMaps = getAircraftSurfacePbrMaps('titanium-nozzle');
  const strutMaps = getAircraftSurfacePbrMaps('landing-strut');
  const tireMaps = getAircraftSurfacePbrMaps('tire-tread');

  const hullTex = createX15InconelSkinTextureHiRes(hullHex, accentHex);
  const nozzleTintTex = getTitaniumHeatTintTexture();
  const tireTex = getTireTreadTexture();

  const hullMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: hullTex,
    normalMap: inconelMaps.normalMap,
    normalScale: new THREE.Vector2(0.92, 0.92),
    bumpMap: inconelMaps.bumpMap,
    bumpScale: 0.016,
    roughnessMap: inconelMaps.roughnessMap,
    metalnessMap: inconelMaps.metalnessMap,
    roughness: 0.44,
    metalness: 0.78,
    envMapIntensity: 1.32,
    emissive: '#000000',
    emissiveIntensity: 0,
  });

  // Physically localized Inconel-X stagnation & leading-edge blackbody heating:
  // glows purely along Q-Ball nose, swept leading edges, and fairing caps while preserving
  // dark Inconel-X patina, rivets, and NASA/USAF markings across mid/aft fuselage and dorsal spine.
  const hullThermalUniforms = {
    uThermalLevel: { value: 0 },
  };
  applyX15BlackbodyThermalShader(hullMat, hullThermalUniforms, 'x15-localized-inconel-thermal-v2');

  const accentMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    normalMap: inconelMaps.normalMap,
    normalScale: new THREE.Vector2(0.5, 0.5),
    roughness: 0.38,
    metalness: 0.46,
    envMapIntensity: 1.25,
  });

  const stencilWhiteMat = new THREE.MeshStandardMaterial({
    color: '#f8fafc',
    roughness: 0.34,
    metalness: 0.22,
    envMapIntensity: 1.15,
  });

  const photogrammetryYellowMat = new THREE.MeshStandardMaterial({
    color: '#facc15',
    roughness: 0.32,
    metalness: 0.2,
    envMapIntensity: 1.15,
  });

  const noseSensorMat = new THREE.MeshStandardMaterial({
    color: '#2a2e38',
    normalMap: nozzleMaps.normalMap,
    roughness: 0.30,
    metalness: 0.88,
    envMapIntensity: 1.4,
    emissive: '#000000',
    emissiveIntensity: 0,
  });
  applyX15BlackbodyThermalShader(noseSensorMat, hullThermalUniforms, 'x15-nose-sensor-blackbody-v2');

  const leadingEdgeThermalMat = new THREE.MeshStandardMaterial({
    color: '#1b1f27',
    normalMap: inconelMaps.normalMap,
    roughness: 0.36,
    metalness: 0.84,
    envMapIntensity: 1.38,
    emissive: '#000000',
    emissiveIntensity: 0,
  });
  applyX15BlackbodyThermalShader(leadingEdgeThermalMat, hullThermalUniforms, 'x15-leading-edge-blackbody-v2');

  const nozzleMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: nozzleTintTex,
    normalMap: nozzleMaps.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: nozzleMaps.roughnessMap,
    metalnessMap: nozzleMaps.metalnessMap,
    roughness: 0.30,
    metalness: 0.92,
    envMapIntensity: 1.45,
  });

  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: canopyHex,
    metalness: 0.25,
    roughness: 0.08,
    transmission: 0.42,
    transparent: true,
    opacity: 0.78,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
  });

  const strutMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    normalMap: strutMaps.normalMap,
    roughnessMap: strutMaps.roughnessMap,
    metalnessMap: strutMaps.metalnessMap,
    roughness: 0.34,
    metalness: 0.84,
  });

  const tireMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: tireTex,
    normalMap: tireMaps.normalMap,
    roughnessMap: tireMaps.roughnessMap,
    metalnessMap: tireMaps.metalnessMap,
    roughness: 0.86,
    metalness: 0.08,
  });

  // 1. Cylindrical Inconel-X Fuselage (15.45m nose-to-tail, z = -7.72 .. +7.72)
  const hullGeos: THREE.BufferGeometry[] = [];
  const fusePts = [
    new THREE.Vector2(0.11, -6.55),
    new THREE.Vector2(0.32, -5.85),
    new THREE.Vector2(0.56, -4.60),
    new THREE.Vector2(0.68, -3.10),
    new THREE.Vector2(0.72, -1.20),
    new THREE.Vector2(0.73, 2.40),
    new THREE.Vector2(0.71, 5.60),
    new THREE.Vector2(0.66, 7.28),
  ];
  const fuseGeo = new THREE.LatheGeometry(fusePts, 28);
  fuseGeo.rotateX(Math.PI / 2);
  annotateX15ThermalGeometry(fuseGeo, X15_THERMAL_PART.FUSELAGE);
  hullGeos.push(fuseGeo);

  const cockpitFairingGeo = new THREE.CylinderGeometry(0.46, 0.56, 3.6, 18);
  cockpitFairingGeo.rotateX(Math.PI / 2);
  cockpitFairingGeo.scale(0.92, 0.72, 1.0);
  cockpitFairingGeo.translate(0, 0.42, -3.10);
  annotateX15ThermalGeometry(cockpitFairingGeo, X15_THERMAL_PART.COOL);
  hullGeos.push(cockpitFairingGeo);

  const dorsalSpineGeo = new THREE.BoxGeometry(0.46, 0.34, 6.2);
  dorsalSpineGeo.translate(0, 0.54, 1.65);
  annotateX15ThermalGeometry(dorsalSpineGeo, X15_THERMAL_PART.COOL);
  hullGeos.push(dorsalSpineGeo);

  for (const side of [-1, 1] as const) {
    const fairingGeo = new THREE.CylinderGeometry(0.24, 0.27, 11.4, 14);
    fairingGeo.rotateX(Math.PI / 2);
    fairingGeo.scale(1.05, 0.88, 1.0);
    fairingGeo.translate(side * 0.72, -0.02, 1.45);
    annotateX15ThermalGeometry(fairingGeo, X15_THERMAL_PART.SIDE_FAIRING);
    hullGeos.push(fairingGeo);
  }

  const staticFuselage = new THREE.Mesh(mergeStaticX15Parts(hullGeos), hullMat);
  staticFuselage.name = 'x15_fuselage_main';
  staticFuselage.castShadow = true;
  staticFuselage.receiveShadow = true;
  group.add(staticFuselage);

  // Separate heated side-fairing nose caps + crisp NASA / USAF livery trim bands
  for (const side of [-1, 1] as const) {
    const capGeo = new THREE.ConeGeometry(0.24, 1.45, 14);
    capGeo.rotateX(-Math.PI / 2);
    capGeo.scale(1.05, 0.88, 1.0);
    annotateX15ThermalGeometry(capGeo, X15_THERMAL_PART.FAIRING_CAP);
    const fairingCap = new THREE.Mesh(capGeo, leadingEdgeThermalMat);
    fairingCap.name = side < 0 ? 'x15_fairing_nose_cap_left' : 'x15_fairing_nose_cap_right';
    fairingCap.position.set(side * 0.72, -0.02, -4.95);
    fairingCap.castShadow = true;
    group.add(fairingCap);

    const fairingTag = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, 9.6), accentMat);
    fairingTag.name = side < 0 ? 'x15_side_fairing_left' : 'x15_side_fairing_right';
    fairingTag.position.set(side * 0.96, -0.02, 1.45);
    group.add(fairingTag);

    const whiteStencilBar = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.14, 1.85), stencilWhiteMat);
    whiteStencilBar.position.set(side * 0.975, 0.06, -1.65);
    group.add(whiteStencilBar);
  }

  // Yellow calibration & photogrammetry roll reference collar behind Q-Ball nose
  const noseCalibBand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.325, 0.345, 0.16, 20, 1, true),
    photogrammetryYellowMat
  );
  noseCalibBand.rotation.x = Math.PI / 2;
  noseCalibBand.position.set(0, 0, -5.85);
  group.add(noseCalibBand);

  const forwardWhiteBand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.425, 0.445, 0.22, 20, 1, true),
    stencilWhiteMat
  );
  forwardWhiteBand.rotation.x = Math.PI / 2;
  forwardWhiteBand.position.set(0, 0, -5.35);
  group.add(forwardWhiteBand);

  // 2. Signature Q-Ball Nose Sensor & Needle Pitot Air-Data Boom
  const qBallGroup = new THREE.Group();
  qBallGroup.name = 'x15_qball_nose';
  qBallGroup.position.set(0, 0, -6.58);

  const noseConeGeo = new THREE.ConeGeometry(0.18, 0.95, 18);
  noseConeGeo.rotateX(-Math.PI / 2);
  noseConeGeo.translate(0, 0, -0.35);
  annotateX15ThermalGeometry(noseConeGeo, X15_THERMAL_PART.NOSE_SENSOR);
  const noseConeMesh = new THREE.Mesh(noseConeGeo, noseSensorMat);

  const qBallGeo = new THREE.SphereGeometry(0.13, 18, 14);
  annotateX15ThermalGeometry(qBallGeo, X15_THERMAL_PART.NOSE_SENSOR);
  const qBallSphere = new THREE.Mesh(qBallGeo, noseSensorMat);
  qBallSphere.position.set(0, 0, -0.78);

  const pitotBase = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.036, 0.56, 10), nozzleMat);
  pitotBase.rotation.x = Math.PI / 2;
  pitotBase.position.set(0, 0, -1.06);

  const pitotNeedle = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.018, 0.62, 8), nozzleMat);
  pitotNeedle.rotation.x = Math.PI / 2;
  pitotNeedle.position.set(0, 0, -1.52);

  qBallGroup.add(noseConeMesh, qBallSphere, pitotBase, pitotNeedle);
  group.add(qBallGroup);

  // 3. Narrow Dual-Pane Elliptical Cockpit Windows + Retro Analog & Digital Telemetry Cockpit
  const cockpitOccludingMeshes: THREE.Object3D[] = [];
  const windshieldGroup = new THREE.Group();
  windshieldGroup.name = 'x15_cockpit_canopy';
  windshieldGroup.position.set(0, 0.58, -4.70);

  const canopyShellGeo = new THREE.SphereGeometry(0.45, 18, 12);
  canopyShellGeo.scale(0.84, 0.58, 2.35);
  annotateX15ThermalGeometry(canopyShellGeo, X15_THERMAL_PART.COOL);
  const canopyShell = new THREE.Mesh(canopyShellGeo, hullMat);
  canopyShell.position.set(0, -0.04, 0.35);
  windshieldGroup.add(canopyShell);

  const centerSpineGeo = new THREE.BoxGeometry(0.065, 0.09, 1.15);
  annotateX15ThermalGeometry(centerSpineGeo, X15_THERMAL_PART.COOL);
  const centerCanopySpine = new THREE.Mesh(centerSpineGeo, hullMat);
  centerCanopySpine.position.set(0, 0.16, -0.18);
  windshieldGroup.add(centerCanopySpine);

  for (const side of [-1, 1] as const) {
    const paneGeo = new THREE.PlaneGeometry(0.24, 0.42);
    const pane = new THREE.Mesh(paneGeo, canopyMat);
    pane.position.set(side * 0.15, 0.14, -0.22);
    pane.rotation.set(-1.12, side * 0.24, -side * 0.16);
    windshieldGroup.add(pane);
  }
  group.add(windshieldGroup);
  cockpitOccludingMeshes.push(windshieldGroup);

  const retroPanelRes = createX15RetroInstrumentTexture();
  const retroPanelMat = new THREE.MeshStandardMaterial({
    map: retroPanelRes.texture,
    emissiveMap: retroPanelRes.texture,
    emissive: '#ffffff',
    emissiveIntensity: 0.92,
    roughness: 0.26,
    metalness: 0.15,
  });

  const x15Cockpit = buildCockpitDetailGroup({
    position: new THREE.Vector3(0, 0.44, -4.65),
    scale: 0.78,
    hudColorHex: '#fbbf24',
    mfdColorHex: '#f59e0b',
    visorColorHex: '#d97706',
    helmetColorHex: '#e2e8f0',
    sidestick: true,
    armoredWindshield: true,
    wideCombiner: false,
    lowProfileCanopy: true,
    cockpitVariant: 'x15',
    canopyOpticsPreset: 'x15-quartz',
  });

  const vintageMaps = getCockpitPbrMaps('vintage-panel');
  const tubMat = new THREE.MeshStandardMaterial({
    color: '#283140',
    normalMap: vintageMaps.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: vintageMaps.roughnessMap,
    metalnessMap: vintageMaps.metalnessMap,
    roughness: 0.68,
    metalness: 0.42,
    envMapIntensity: 1.15,
  });
  const dialBezelMat = new THREE.MeshStandardMaterial({
    color: '#2b3340',
    normalMap: vintageMaps.normalMap,
    roughness: 0.36,
    metalness: 0.82,
    envMapIntensity: 1.25,
  });
  const switchChromeMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    roughness: 0.24,
    metalness: 0.90,
  });
  const x15DialGlassMat = createInstrumentGlassCoverMaterial({
    tintHex: '#fbbf24',
    isCircularDial: true,
  });

  // Prominent 1960s eye-line analog dashboard + recessed backing + 3D extruded dial bezels
  const dashFrame = new THREE.Mesh(new THREE.BoxGeometry(0.49, 0.23, 0.032), tubMat);
  dashFrame.position.set(0, -0.155, -0.625);
  dashFrame.rotation.x = -0.22;
  const retroPanelMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.205), retroPanelMat);
  retroPanelMesh.name = 'x15_retro_analog_panel';
  retroPanelMesh.position.set(0, -0.155, -0.606);
  retroPanelMesh.rotation.x = -0.22;
  x15Cockpit.detailGroup.add(dashFrame, retroPanelMesh);

  // 3D circular bezel rings matching the 1024x512 layout (center 8-Ball + 4 flanking dials)
  const x15PanelAnchor = new THREE.Group();
  x15PanelAnchor.position.set(0, -0.155, -0.604);
  x15PanelAnchor.rotation.x = -0.22;
  const dialSpecs: Array<[number, number, number]> = [
    [0, 0.0205, 0.0593],        // Center 8-Ball FDAI
    [-0.1527, 0.0537, 0.0386],  // Mach
    [-0.1527, -0.0248, 0.0377], // 3-Needle Altimeter
    [0.1312, 0.0537, 0.0368],   // XLR99 Chamber PSI
    [0.1527, -0.0248, 0.0377],  // Inconel Skin Thermal
  ];
  dialSpecs.forEach(([dx, dy, dr], idx) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(dr, 0.0040, 8, 28), dialBezelMat);
    ring.position.set(dx, dy, 0.003);
    x15PanelAnchor.add(ring);

    if (idx === 0) {
      // Slightly domed vintage watch-crystal cover over the center 8-Ball FDAI
      const domeR = dr * 1.414;
      const fdaiGlassGeo = new THREE.SphereGeometry(domeR, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.24);
      fdaiGlassGeo.rotateX(Math.PI / 2);
      const fdaiGlass = new THREE.Mesh(fdaiGlassGeo, x15DialGlassMat);
      fdaiGlass.name = 'x15_fdai_dome_glass';
      fdaiGlass.scale.set(1, 1, 0.35);
      fdaiGlass.position.set(dx, dy, 0.004 - domeR * Math.cos(Math.PI * 0.24) * 0.35);
      fdaiGlass.renderOrder = 6;
      x15PanelAnchor.add(fdaiGlass);
    } else {
      const dialGlass = new THREE.Mesh(new THREE.CircleGeometry(dr * 0.96, 22), x15DialGlassMat);
      dialGlass.name = `x15_dial_glass_${idx}`;
      dialGlass.position.set(dx, dy, 0.0055);
      dialGlass.renderOrder = 6;
      x15PanelAnchor.add(dialGlass);
    }
  });
  // Tactile lower toggle switches along bottom dash frame lip (below annunciator strip)
  for (let s = 0; s < 5; s++) {
    const swX = -0.16 + s * 0.08;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.0052, 0.0062, 0.008, 8), dialBezelMat);
    base.rotation.x = Math.PI / 2;
    base.position.set(swX, -0.109, 0.005);
    const bat = new THREE.Mesh(new THREE.CylinderGeometry(0.0020, 0.0028, 0.015, 6), switchChromeMat);
    bat.rotation.x = Math.PI / 2 + (s % 2 === 0 ? -0.35 : 0.35);
    bat.position.set(swX, -0.109, 0.014);
    x15PanelAnchor.add(base, bat);
  }
  x15Cockpit.detailGroup.add(x15PanelAnchor);

  const tubBacking = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.32, 0.06), tubMat);
  tubBacking.position.set(0, -0.18, -0.71);
  tubBacking.rotation.x = -0.22;
  const tubFloor = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.04, 0.96), tubMat);
  tubFloor.position.set(0, -0.37, -0.26);
  const tubSideL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.32, 1.05), tubMat);
  tubSideL.position.set(-0.30, -0.20, -0.28);
  const tubSideR = tubSideL.clone();
  tubSideR.position.x = 0.30;
  // Iconic X-15 narrow V-arch dual-pane eyebrow divider kept clear of center HUD sightline
  const x15CenterPost = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.24, 0.032), dialBezelMat);
  x15CenterPost.name = 'x15_interior_center_post';
  x15CenterPost.position.set(0, 0.23, -0.58);
  x15CenterPost.rotation.x = -0.92;
  x15Cockpit.interiorFrameGroup.add(tubBacking, tubFloor, tubSideL, tubSideR, x15CenterPost);

  group.add(x15Cockpit.detailGroup);
  cockpitOccludingMeshes.push(...x15Cockpit.occludingMeshes);

  // 4. Short Stubby Thin Trapezoidal Main Wings + Heated Inconel-X Leading Edge Caps + Flaps
  const rightWingShape = new THREE.Shape();
  rightWingShape.moveTo(0.76, -0.55);
  rightWingShape.lineTo(3.40, 1.45);
  rightWingShape.lineTo(3.40, 2.75);
  rightWingShape.lineTo(0.76, 3.35);
  rightWingShape.closePath();

  const wingGeoR = new THREE.ExtrudeGeometry(rightWingShape, {
    depth: 0.085,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.015,
  });
  wingGeoR.rotateX(Math.PI / 2);
  normalizeExtrudeWingUvs(wingGeoR, 2.6);
  annotateX15ThermalGeometry(wingGeoR, X15_THERMAL_PART.WING);

  const rightWing = new THREE.Mesh(wingGeoR, hullMat);
  rightWing.name = 'x15_wing_right';
  rightWing.position.set(0, -0.02, 1.35);
  rightWing.castShadow = true;
  rightWing.receiveShadow = true;
  group.add(rightWing);

  const leftWing = rightWing.clone();
  leftWing.name = 'x15_wing_left';
  leftWing.scale.set(-1, 1, 1);
  group.add(leftWing);

  // Flush PBR Leading-Edge Thermal Armor Strips along left/right wings (glows only along forward stagnation ridge)
  const wingLeadGeo = annotateX15ThermalGeometry(
    new THREE.CylinderGeometry(0.044, 0.044, 3.32, 10),
    X15_THERMAL_PART.LEAD_STRIP
  );
  for (const side of [-1, 1] as const) {
    const leadEdgeCap = new THREE.Mesh(wingLeadGeo, leadingEdgeThermalMat);
    leadEdgeCap.name = side < 0 ? 'x15_wing_lead_pbr_left' : 'x15_wing_lead_pbr_right';
    leadEdgeCap.position.set(side * 2.08, -0.055, 1.80);
    leadEdgeCap.rotation.z = Math.PI / 2;
    leadEdgeCap.rotation.y = side * -0.64;
    group.add(leadEdgeCap);
  }

  const flapGeo = annotateX15ThermalGeometry(
    new THREE.BoxGeometry(2.15, 0.06, 0.44),
    X15_THERMAL_PART.COOL
  );
  const flapPivots: THREE.Group[] = [];
  for (const side of [-1, 1] as const) {
    const flapPivot = new THREE.Group();
    flapPivot.name = side < 0 ? 'x15_flap_left' : 'x15_flap_right';
    flapPivot.position.set(side * 1.98, -0.05, 4.35);
    flapPivot.rotation.y = side * 0.22;
    const flapMesh = new THREE.Mesh(flapGeo, hullMat);
    flapMesh.position.set(0, 0, 0.20);
    flapPivot.add(flapMesh);
    group.add(flapPivot);
    flapPivots.push(flapPivot);
  }

  // 5. Differential All-Moving Anhedral Horizontal Stabilators ("Rolling Tail")
  const thermalSheathMat = createX15ThermalSheathMaterial();
  const stabilatorPivots: { side: number; pivot: THREE.Group }[] = [];
  const stabLeadGlowGeo = new THREE.CylinderGeometry(0.044, 0.044, 1.96, 10, 1, true);
  for (const side of [-1, 1] as const) {
    const stabShape = new THREE.Shape();
    stabShape.moveTo(0, -0.58);
    stabShape.lineTo(1.75, 0.48);
    stabShape.lineTo(1.75, 1.32);
    stabShape.lineTo(0, 1.05);
    stabShape.closePath();

    const stabGeo = new THREE.ExtrudeGeometry(stabShape, {
      depth: 0.075,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.012,
    });
    stabGeo.rotateX(Math.PI / 2);
    normalizeExtrudeWingUvs(stabGeo, 2.2);
    annotateX15ThermalGeometry(stabGeo, X15_THERMAL_PART.STABILATOR);

    const pivot = new THREE.Group();
    pivot.name = side < 0 ? 'horizontal_stabilator_left' : 'horizontal_stabilator_right';
    pivot.position.set(side * 0.72, -0.08, 6.45);
    pivot.rotation.z = side * -0.26;
    const stabMesh = new THREE.Mesh(stabGeo, hullMat);
    if (side < 0) stabMesh.scale.set(-1, 1, 1);

    const stabLeadGlow = new THREE.Mesh(stabLeadGlowGeo, thermalSheathMat);
    stabLeadGlow.name = side < 0 ? 'x15_thermal_glow_stab_left' : 'x15_thermal_glow_stab_right';
    stabLeadGlow.position.set(side * 0.88, -0.038, -0.05);
    stabLeadGlow.rotation.z = Math.PI / 2;
    stabLeadGlow.rotation.y = side * -0.545;
    stabLeadGlow.visible = false;

    pivot.add(stabMesh, stabLeadGlow);
    group.add(pivot);
    stabilatorPivots.push({ side, pivot });
  }

  // 6. Signature Thick-Wedge Upper & Retractable Lower Ventral Vertical Fins + Leading-Edge Thermal Armor
  const upperFinShape = new THREE.Shape();
  upperFinShape.moveTo(-1.85, 0);
  upperFinShape.lineTo(-0.35, 1.68);
  upperFinShape.lineTo(0.88, 1.68);
  upperFinShape.lineTo(0.88, 0);
  upperFinShape.closePath();

  const upperFinGeo = new THREE.ExtrudeGeometry(upperFinShape, {
    depth: 0.22,
    bevelEnabled: false,
  });
  upperFinGeo.rotateY(Math.PI / 2);
  upperFinGeo.translate(-0.11, 0.56, 6.22);
  const uPos = upperFinGeo.attributes.position;
  for (let i = 0; i < uPos.count; i++) {
    const zVal = uPos.getZ(i);
    if (zVal < 6.45) {
      uPos.setX(i, uPos.getX(i) * 0.16);
    }
  }
  uPos.needsUpdate = true;
  upperFinGeo.computeVertexNormals();
  normalizeExtrudeWingUvs(upperFinGeo, 2.2);
  annotateX15ThermalGeometry(upperFinGeo, X15_THERMAL_PART.UPPER_FIN);

  const upperFin = new THREE.Mesh(upperFinGeo, hullMat);
  upperFin.name = 'x15_upper_fin';
  group.add(upperFin);

  // Upper fin leading-edge thermal cap + crisp white NASA vertical tail stripe
  const upperFinLeadGeo = annotateX15ThermalGeometry(
    new THREE.CylinderGeometry(0.036, 0.042, 2.22, 10),
    X15_THERMAL_PART.LEAD_STRIP
  );
  const upperFinLeadEdge = new THREE.Mesh(upperFinLeadGeo, leadingEdgeThermalMat);
  upperFinLeadEdge.name = 'x15_upper_fin_lead_pbr';
  upperFinLeadEdge.position.set(0, 1.40, 5.14);
  upperFinLeadEdge.rotation.x = 0.72;
  group.add(upperFinLeadEdge);

  const upperFinYellowStripe = new THREE.Mesh(new THREE.BoxGeometry(0.225, 0.16, 1.24), photogrammetryYellowMat);
  upperFinYellowStripe.position.set(0, 1.96, 6.48);
  group.add(upperFinYellowStripe);

  const rudderPivot = new THREE.Group();
  rudderPivot.name = 'x15_rudder';
  rudderPivot.position.set(0, 1.38, 7.10);
  const rudderGeo = annotateX15ThermalGeometry(
    new THREE.BoxGeometry(0.18, 1.56, 0.36),
    X15_THERMAL_PART.COOL
  );
  const rudderSlab = new THREE.Mesh(rudderGeo, hullMat);
  rudderSlab.position.set(0, 0, 0.18);
  const speedbrakeL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.35, 0.38), nozzleMat);
  speedbrakeL.position.set(-0.12, -0.05, 0.14);
  const speedbrakeR = speedbrakeL.clone();
  speedbrakeR.position.x = 0.12;
  rudderPivot.add(rudderSlab, speedbrakeL, speedbrakeR);
  group.add(rudderPivot);

  const ventralFinPivot = new THREE.Group();
  ventralFinPivot.name = 'x15_ventral_fin';
  ventralFinPivot.position.set(0, -0.58, 6.25);

  const ventralShape = new THREE.Shape();
  ventralShape.moveTo(-1.32, 0);
  ventralShape.lineTo(-0.24, -1.04);
  ventralShape.lineTo(0.84, -1.04);
  ventralShape.lineTo(0.84, 0);
  ventralShape.closePath();

  const ventralGeo = new THREE.ExtrudeGeometry(ventralShape, {
    depth: 0.20,
    bevelEnabled: false,
  });
  ventralGeo.rotateY(Math.PI / 2);
  ventralGeo.translate(-0.10, 0, 0);
  const vPos = ventralGeo.attributes.position;
  for (let i = 0; i < vPos.count; i++) {
    if (vPos.getZ(i) < 0.22) {
      vPos.setX(i, vPos.getX(i) * 0.16);
    }
  }
  vPos.needsUpdate = true;
  ventralGeo.computeVertexNormals();
  normalizeExtrudeWingUvs(ventralGeo, 2.0);
  annotateX15ThermalGeometry(ventralGeo, X15_THERMAL_PART.VENTRAL_FIN);
  const ventralFinMesh = new THREE.Mesh(ventralGeo, hullMat);

  const ventralLeadGeo = annotateX15ThermalGeometry(
    new THREE.CylinderGeometry(0.032, 0.038, 1.46, 10),
    X15_THERMAL_PART.LEAD_STRIP
  );
  const ventralLeadEdge = new THREE.Mesh(ventralLeadGeo, leadingEdgeThermalMat);
  ventralLeadEdge.name = 'x15_ventral_fin_lead_pbr';
  ventralLeadEdge.position.set(0, -0.52, -0.78);
  ventralLeadEdge.rotation.x = -0.78;

  const ventralThermalGlow = new THREE.Mesh(
    new THREE.CylinderGeometry(0.044, 0.050, 1.44, 10, 1, true),
    thermalSheathMat
  );
  ventralThermalGlow.name = 'x15_thermal_glow_ventral_fin';
  ventralThermalGlow.position.set(0, -0.52, -0.78);
  ventralThermalGlow.rotation.x = -0.78;
  ventralThermalGlow.visible = false;

  ventralFinPivot.add(ventralFinMesh, ventralLeadEdge, ventralThermalGlow);
  group.add(ventralFinPivot);

  // 7. Thiokol XLR99 Rocket Bell Nozzle, Dynamic Vacuum Plume Shader & 5 Glowing Mach Diamonds
  const nozzleBell = new THREE.Mesh(
    new THREE.CylinderGeometry(0.46, 0.56, 0.95, 24, 1, false),
    nozzleMat
  );
  nozzleBell.name = 'x15_xlr99_nozzle';
  nozzleBell.rotation.x = Math.PI / 2;
  nozzleBell.position.set(0, 0, 7.45);
  group.add(nozzleBell);

  // Inner glowing rocket nozzle liner wall (double-walled nozzle depth from rear/oblique/underside angles)
  const innerNozzlePts = [
    new THREE.Vector2(0.32, -0.42),
    new THREE.Vector2(0.41, -0.05),
    new THREE.Vector2(0.56, 0.44),
  ];
  const innerNozzleGeo = new THREE.LatheGeometry(innerNozzlePts, 20);
  innerNozzleGeo.rotateX(Math.PI / 2);
  innerNozzleGeo.computeVertexNormals();
  const innerNozzleMat = new THREE.MeshStandardMaterial({
    color: '#1e1b2e',
    emissive: '#fb923c',
    emissiveIntensity: 0.72,
    metalness: 0.72,
    roughness: 0.52,
    side: THREE.BackSide,
  });
  const innerNozzleWall = new THREE.Mesh(innerNozzleGeo, innerNozzleMat);
  innerNozzleWall.name = 'x15_xlr99_nozzle_inner';
  innerNozzleWall.position.set(0, 0, 7.45);
  innerNozzleWall.userData.noShadow = true;
  group.add(innerNozzleWall);

  // 3D hemispherical combustion chamber core dome recessed inside nozzle (replaces flat CircleGeometry)
  const aftGlowMat = applyLuminousExhaustBlending(
    new THREE.MeshBasicMaterial({
      color: '#fb923c',
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const chamberDomeGeo = new THREE.SphereGeometry(0.42, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.58);
  chamberDomeGeo.rotateX(Math.PI / 2);
  chamberDomeGeo.scale(1, 1, 0.62);
  const chamberCore = new THREE.Mesh(chamberDomeGeo, aftGlowMat);
  chamberCore.name = 'x15_chamber_core_dome';
  chamberCore.position.set(0, 0, 7.66);
  chamberCore.renderOrder = 6;
  chamberCore.frustumCulled = false;
  chamberCore.userData.noShadow = true;
  group.add(chamberCore);

  const afterburnerFlames: THREE.Mesh[] = [];
  const heatHazeMeshes: THREE.Mesh[] = [];
  const machDiamondMeshes: THREE.Mesh[] = [];
  const machDiamondRings: THREE.Mesh[] = [];

  const plumeAnchor = new THREE.Group();
  plumeAnchor.position.set(0, 0, 7.92);
  group.add(plumeAnchor);

  // Subdivided open cylindrical plasma tube (z in [0, 1]) allowing smooth vertex bell flare in vacuum
  const outerPlumeGeo = new THREE.CylinderGeometry(0.56, 0.56, 1.0, 28, 24, true);
  outerPlumeGeo.translate(0, 0.5, 0);
  outerPlumeGeo.rotateX(Math.PI / 2);
  outerPlumeGeo.computeVertexNormals();
  const outerPlumeMat = createX15VacuumPlumeMaterialSafe(false);
  const outerPlume = new THREE.Mesh(outerPlumeGeo, outerPlumeMat);
  outerPlume.name = 'x15_rocket_plume_outer';
  outerPlume.renderOrder = 7;
  outerPlume.frustumCulled = false;
  outerPlume.userData.noShadow = true;
  plumeAnchor.add(outerPlume);
  afterburnerFlames.push(outerPlume);

  const innerCoreGeo = new THREE.CylinderGeometry(0.30, 0.30, 1.0, 24, 20, true);
  innerCoreGeo.translate(0, 0.5, 0);
  innerCoreGeo.rotateX(Math.PI / 2);
  innerCoreGeo.computeVertexNormals();
  const innerCoreMat = createX15VacuumPlumeMaterialSafe(true);
  const innerCore = new THREE.Mesh(innerCoreGeo, innerCoreMat);
  innerCore.name = 'x15_rocket_plume_core';
  innerCore.renderOrder = 8;
  innerCore.frustumCulled = false;
  innerCore.userData.noShadow = true;
  plumeAnchor.add(innerCore);
  afterburnerFlames.push(innerCore);

  // Volumetric 3-fin cruciform plasma core for solid side/underside rocket silhouette
  const x15FinPositions: number[] = [];
  const x15FinUvs: number[] = [];
  const x15FinIndices: number[] = [];
  let x15FinVert = 0;
  for (const ang of [0, Math.PI / 3, (2 * Math.PI) / 3]) {
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const zSteps = [0.0, 0.25, 0.62, 1.0];
    const halfW = [0.38, 0.44, 0.28, 0.04];
    for (let i = 0; i < zSteps.length; i++) {
      x15FinPositions.push(-halfW[i] * ca, -halfW[i] * sa, zSteps[i]);
      x15FinUvs.push(zSteps[i], 0);
      x15FinPositions.push(halfW[i] * ca, halfW[i] * sa, zSteps[i]);
      x15FinUvs.push(zSteps[i], 1);
    }
    for (let i = 0; i < zSteps.length - 1; i++) {
      const a = x15FinVert + i * 2;
      x15FinIndices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    x15FinVert += zSteps.length * 2;
  }
  const x15CrossFinGeo = new THREE.BufferGeometry();
  x15CrossFinGeo.setAttribute('position', new THREE.Float32BufferAttribute(x15FinPositions, 3));
  x15CrossFinGeo.setAttribute('uv', new THREE.Float32BufferAttribute(x15FinUvs, 2));
  x15CrossFinGeo.setIndex(x15FinIndices);
  x15CrossFinGeo.computeVertexNormals();
  const x15CrossFinMat = applyLuminousExhaustBlending(
    new THREE.MeshBasicMaterial({
      color: '#fde68a',
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const x15CrossFinMesh = new THREE.Mesh(x15CrossFinGeo, x15CrossFinMat);
  x15CrossFinMesh.name = 'x15_plume_cross_fins';
  x15CrossFinMesh.renderOrder = 8;
  x15CrossFinMesh.frustumCulled = false;
  x15CrossFinMesh.userData.noShadow = true;
  plumeAnchor.add(x15CrossFinMesh);

  // 5 Standing Hypersonic Mach Diamonds inside rocket plume with Fresnel-feathered shock plasma shader + shock rings
  const diamondGeo = new THREE.SphereGeometry(0.24, 16, 12);
  diamondGeo.scale(0.86, 0.86, 2.05);
  const diamondRingGeo = new THREE.TorusGeometry(0.28, 0.048, 8, 18);
  for (let d = 0; d < 5; d++) {
    const dMat = createX15MachDiamondMaterial();
    dMat.uniforms.uPhaseOffset.value = d * 1.35;
    dMat.uniforms.uWarmColor.value.set(d < 2 ? '#bae6fd' : '#fdba74');
    const dMesh = new THREE.Mesh(diamondGeo, dMat);
    dMesh.name = `x15_mach_diamond_${d}`;
    dMesh.position.set(0, 0, 0.85 + d * 1.12);
    const shrink = Math.max(0.42, 1.0 - d * 0.13);
    dMesh.scale.set(shrink, shrink, shrink * 1.25);
    dMesh.renderOrder = 9;
    dMesh.frustumCulled = false;
    dMesh.userData.noShadow = true;
    plumeAnchor.add(dMesh);
    machDiamondMeshes.push(dMesh);

    const rMat = applyLuminousExhaustBlending(
      new THREE.MeshBasicMaterial({
        color: d < 2 ? '#bae6fd' : '#fdba74',
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    const rMesh = new THREE.Mesh(diamondRingGeo, rMat);
    rMesh.name = `x15_mach_diamond_ring_${d}`;
    rMesh.position.copy(dMesh.position);
    rMesh.scale.setScalar(shrink);
    rMesh.renderOrder = 9;
    rMesh.frustumCulled = false;
    rMesh.userData.noShadow = true;
    plumeAnchor.add(rMesh);
    machDiamondRings.push(rMesh);
  }

  const heatGeo = new THREE.CylinderGeometry(0.75, 1.25, 1.0, 20, 16, true);
  heatGeo.translate(0, 0.5, 0);
  heatGeo.rotateX(Math.PI / 2);
  heatGeo.computeVertexNormals();
  const heatUvAttr = heatGeo.getAttribute('uv');
  for (let i = 0; i < heatUvAttr.count; i++) {
    const v = heatUvAttr.getY(i);
    heatUvAttr.setXY(i, 1 - v, heatUvAttr.getX(i));
  }
  heatUvAttr.needsUpdate = true;

  const heatMat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.clone(HeatDistortionShader.uniforms),
    vertexShader: HeatDistortionShader.vertexShader,
    fragmentShader: HeatDistortionShader.fragmentShader,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
  });
  const heatMesh = new THREE.Mesh(heatGeo, heatMat);
  heatMesh.name = 'exhaust_heat_haze';
  heatMesh.renderOrder = 5;
  heatMesh.frustumCulled = false;
  heatMesh.scale.set(1.0, 1.0, 6.2);
  plumeAnchor.add(heatMesh);
  heatHazeMeshes.push(heatMesh);

  const rocketPointLight = new THREE.PointLight('#fb923c', 0, 42);
  rocketPointLight.position.set(0, 0, 8.6);
  group.add(rocketPointLight);

  // 8. Hypersonic Aerodynamic Friction Boundary Halos (Q-Ball Nose + Wing & Tail Leading Edges)
  const noseThermalGlow = new THREE.Mesh(new THREE.SphereGeometry(0.19, 18, 14), thermalSheathMat);
  noseThermalGlow.name = 'x15_thermal_glow_nose';
  noseThermalGlow.scale.set(1.02, 1.02, 2.15);
  noseThermalGlow.position.set(0, 0, -7.14);
  noseThermalGlow.renderOrder = 5;
  noseThermalGlow.frustumCulled = false;
  noseThermalGlow.visible = false;
  group.add(noseThermalGlow);

  const wingLeadGlowGeo = new THREE.CylinderGeometry(0.056, 0.056, 3.30, 12, 1, true);
  for (const side of [-1, 1] as const) {
    const wingLeadGlow = new THREE.Mesh(wingLeadGlowGeo, thermalSheathMat);
    wingLeadGlow.name = side < 0 ? 'x15_thermal_glow_wing_left' : 'x15_thermal_glow_wing_right';
    wingLeadGlow.position.set(side * 2.08, -0.055, 1.80);
    wingLeadGlow.rotation.z = Math.PI / 2;
    wingLeadGlow.rotation.y = side * -0.64;
    wingLeadGlow.renderOrder = 5;
    wingLeadGlow.frustumCulled = false;
    wingLeadGlow.visible = false;
    group.add(wingLeadGlow);
  }

  const upperFinThermalGlow = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.052, 2.18, 12, 1, true), thermalSheathMat);
  upperFinThermalGlow.name = 'x15_thermal_glow_upper_fin';
  upperFinThermalGlow.position.set(0, 1.40, 5.14);
  upperFinThermalGlow.rotation.x = 0.72;
  upperFinThermalGlow.renderOrder = 5;
  upperFinThermalGlow.frustumCulled = false;
  upperFinThermalGlow.visible = false;
  group.add(upperFinThermalGlow);

  // 9. High-Altitude Cold-Gas Nitrogen RCS Thruster Shock Plumes (4 Nose Pitch/Yaw + 4 Wingtip Roll)
  const rcsPlumeGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.85, 14, 12, true);
  rcsPlumeGeo.translate(0, 0.425, 0);
  rcsPlumeGeo.computeVertexNormals();
  const makeRcsPlume = (name: string, pos: [number, number, number], rot: [number, number, number]) => {
    const mat = createX15RcsJetMaterial();
    const m = new THREE.Mesh(rcsPlumeGeo, mat);
    m.name = name;
    m.position.set(...pos);
    m.rotation.set(...rot);
    m.visible = false;
    m.renderOrder = 6;
    m.frustumCulled = false;
    group.add(m);
    return m;
  };
  const rcsNoseUp = makeRcsPlume('x15_rcs_nose_pitch_up', [0, 0.25, -6.05], [0, 0, 0]);
  const rcsNoseDown = makeRcsPlume('x15_rcs_nose_pitch_down', [0, -0.25, -6.05], [Math.PI, 0, 0]);
  const rcsNoseLeft = makeRcsPlume('x15_rcs_nose_yaw_left', [-0.25, 0, -6.05], [0, 0, Math.PI / 2]);
  const rcsNoseRight = makeRcsPlume('x15_rcs_nose_yaw_right', [0.25, 0, -6.05], [0, 0, -Math.PI / 2]);
  const rcsWingLeftUp = makeRcsPlume('x15_rcs_wing_left_up', [-3.15, 0.04, 3.25], [0, 0, 0]);
  const rcsWingLeftDown = makeRcsPlume('x15_rcs_wing_left_down', [-3.15, -0.06, 3.25], [Math.PI, 0, 0]);
  const rcsWingRightUp = makeRcsPlume('x15_rcs_wing_right_up', [3.15, 0.04, 3.25], [0, 0, 0]);
  const rcsWingRightDown = makeRcsPlume('x15_rcs_wing_right_down', [3.15, -0.06, 3.25], [Math.PI, 0, 0]);

  // 10. Unique X-15 Landing Gear: Dual Nosewheel (-5.40m) + Twin Aft Tail Skids (+5.45m)
  const gearGroup = new THREE.Group();
  gearGroup.name = 'x15_landing_gear';
  const hipY = profile.gearGeometry.hipY;
  const bottomY = -profile.gearGeometry.wheelBottomOffsetM;
  const wheelR = profile.gearGeometry.wheelRadiusM;
  const fullStrutDrop = Math.abs(bottomY - hipY);
  const maxOleoTravel = fullStrutDrop * 0.15;
  const refMainAxleDrop = fullStrutDrop - fullStrutDrop * 0.198;
  const refFootX = profile.gearGeometry.trackX * 0.66;
  const cosMainStrut = refMainAxleDrop / Math.hypot(refFootX, refMainAxleDrop);

  const nosePivot = new THREE.Group();
  nosePivot.name = 'nose_gear_pivot';
  nosePivot.position.set(0, hipY, profile.gearGeometry.noseZ);

  const noseUpperBarrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.065, 0.058, fullStrutDrop * 0.65, 12),
    strutMat
  );
  noseUpperBarrel.position.set(0, -fullStrutDrop * 0.32, 0);

  const nosePiston = new THREE.Group();
  nosePiston.name = 'nose_oleo_piston';
  nosePiston.position.set(0, -(fullStrutDrop - wheelR), 0);

  const noseChromeShaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.042, 0.042, fullStrutDrop * 0.45, 12),
    strutMat
  );
  noseChromeShaft.position.set(0, fullStrutDrop * 0.22, 0);
  nosePiston.add(noseChromeShaft);

  const noseSteerFork = new THREE.Group();
  noseSteerFork.name = 'nose_steer_fork';
  const forkYoke = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.10), strutMat);
  forkYoke.position.set(0, 0.12, 0);
  noseSteerFork.add(forkYoke);

  const noseWheelPair = new THREE.Group();
  noseWheelPair.name = 'nose_wheel_tire';
  for (const ws of [-1, 1] as const) {
    const tireGeo = new THREE.CylinderGeometry(wheelR, wheelR, 0.10, 18);
    tireGeo.rotateZ(Math.PI / 2);
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.position.set(ws * 0.11, 0, 0);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.10, 0.11, 12), strutMat);
    hub.rotation.z = Math.PI / 2;
    hub.position.set(ws * 0.11, 0, 0);
    noseWheelPair.add(tire, hub);
  }
  noseSteerFork.add(noseWheelPair);
  nosePiston.add(noseSteerFork);
  nosePivot.add(noseUpperBarrel, nosePiston);

  const noseDoorGeo = annotateX15ThermalGeometry(new THREE.BoxGeometry(0.32, 0.04, 1.05), X15_THERMAL_PART.COOL);
  const noseDoor = new THREE.Mesh(noseDoorGeo, hullMat);
  noseDoor.position.set(0, -0.40, profile.gearGeometry.noseZ + 0.58);
  gearGroup.add(nosePivot, noseDoor);

  const skidData: Array<{
    side: -1 | 1;
    pivot: THREE.Group;
    piston: THREE.Group;
    shoe: THREE.Group;
    door: THREE.Mesh;
  }> = [];

  const skidDoorGeo = annotateX15ThermalGeometry(new THREE.BoxGeometry(0.26, 0.04, 1.15), X15_THERMAL_PART.COOL);
  for (const side of [-1, 1] as const) {
    const skidPivot = new THREE.Group();
    skidPivot.name = side < 0 ? 'x15_tail_skid_left' : 'x15_tail_skid_right';
    skidPivot.rotation.order = 'XZY';
    skidPivot.position.set(side * profile.gearGeometry.trackX, hipY, profile.gearGeometry.mainZ);

    const upperLeg = new THREE.Mesh(
      new THREE.CylinderGeometry(0.068, 0.056, fullStrutDrop * 0.72, 12),
      strutMat
    );
    upperLeg.position.set(0, -fullStrutDrop * 0.34, 0);
    upperLeg.rotation.z = side * -0.14;

    const dragBrace = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.036, 1.05, 8),
      strutMat
    );
    dragBrace.rotation.x = 0.68;
    dragBrace.position.set(0, -0.45, -0.35);

    const skidPiston = new THREE.Group();
    skidPiston.name = side < 0 ? 'main_oleo_piston_left' : 'main_oleo_piston_right';
    skidPiston.position.set(0, -(fullStrutDrop - 0.06), 0);

    const innerRod = new THREE.Mesh(
      new THREE.CylinderGeometry(0.044, 0.044, fullStrutDrop * 0.45, 10),
      strutMat
    );
    innerRod.position.set(0, fullStrutDrop * 0.22, 0);
    skidPiston.add(innerRod);

    const skidShoeGroup = new THREE.Group();
    skidShoeGroup.name = side < 0 ? 'main_wheel_tire_left' : 'main_wheel_tire_right';
    const shoePlate = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.86), nozzleMat);
    const shoeFrontCurved = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 0.22), nozzleMat);
    shoeFrontCurved.position.set(0, 0.05, -0.48);
    shoeFrontCurved.rotation.x = 0.45;
    skidShoeGroup.add(shoePlate, shoeFrontCurved);

    skidPiston.add(skidShoeGroup);
    skidPivot.add(upperLeg, dragBrace, skidPiston);

    const skidDoor = new THREE.Mesh(skidDoorGeo, hullMat);
    skidDoor.position.set(side * (profile.gearGeometry.trackX * 0.72), -0.36, profile.gearGeometry.mainZ - 0.45);

    gearGroup.add(skidPivot, skidDoor);
    skidData.push({ side, pivot: skidPivot, piston: skidPiston, shoe: skidShoeGroup, door: skidDoor });
  }
  // Clean landing-gear shadows: struts & tires cast without self-shadow acne; thin doors/skid shoes never cast stray blobs
  gearGroup.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj === noseUpperBarrel || obj === noseChromeShaft) {
      obj.castShadow = true;
      obj.receiveShadow = false;
      obj.userData.disableSelfShadow = true;
    } else if (obj.parent === noseWheelPair) {
      obj.castShadow = true;
      obj.receiveShadow = false;
      obj.userData.disableSelfShadow = true;
    } else {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.userData.noShadow = true;
    }
  });
  group.add(gearGroup);

  // 11. External Lighting System (terrain-flush ground shadow is projected globally by App.tsx)
  const extLights = createAircraftExternalLightsSystem(group, {
    portNav: { pos: new THREE.Vector3(-3.36, -0.02, 2.55) },
    stbdNav: { pos: new THREE.Vector3(3.36, -0.02, 2.55) },
    tailWhite: { pos: new THREE.Vector3(0, 2.24, 7.12) },
    strobes: [{ pos: new THREE.Vector3(0, 2.24, 7.05) }],
    beacons: [
      { pos: new THREE.Vector3(0, 0.82, -1.65) },
      { pos: new THREE.Vector3(0, -0.68, -1.45) },
    ],
    landingLights: [
      {
        pos: new THREE.Vector3(0, -0.45, -5.25),
        pitchDownRad: 0.14,
        length: 14,
        radius: 2.0,
      },
    ],
  });

  const muzzleFlash = new THREE.PointLight('#fbbf24', 0, 12);
  muzzleFlash.position.set(0, 0, -7.8);
  group.add(muzzleFlash);

  let ventralRetractProgress = 1.0;
  let lastDaylight = 1.0;
  let lastGearDown = true;

  const updateGear = (
    progress: number,
    wheelSpinDeltaRad: number,
    groundCompression: number = 0,
    steerAngleRad: number = 0,
    noseCompression: number = groundCompression,
    _brakeTempRatio: number = 0
  ) => {
    const p = THREE.MathUtils.clamp(progress, 0, 1);
    const doorOpen = computeSequentialGearDoorFraction(p);
    // Struts only move inside [0.24 -> 0.78] while bay doors remain 100% open
    const travel = THREE.MathUtils.smoothstep(p, 0.24, 0.78);

    gearGroup.visible = p > 0.015;
    if (!gearGroup.visible) {
      ventralRetractProgress = 0;
      ventralFinPivot.rotation.x = 0;
      ventralFinPivot.position.y = -0.58;
      ventralFinPivot.visible = true;
      return;
    }

    // Dual nosewheel swings AFT (+Z) cleanly into forward lower bay with telescoping compression
    nosePivot.rotation.x = -(1 - travel) * 1.50;
    noseDoor.rotation.z = -doorOpen * 1.25;
    noseSteerFork.rotation.y = p > 0.8 ? THREE.MathUtils.clamp(steerAngleRad, -0.65, 0.65) : 0;
    noseWheelPair.rotation.x -= wheelSpinDeltaRad;

    const nComp = (p > 0.85 ? THREE.MathUtils.clamp(noseCompression, 0, 1) : 0) * maxOleoTravel;
    const nTuck = (1 - travel) * maxOleoTravel * 1.15;
    nosePiston.position.y = -(fullStrutDrop - wheelR) + Math.max(nComp, nTuck);

    const mComp = (p > 0.85 ? THREE.MathUtils.clamp(groundCompression, 0, 1) : 0) * cosMainStrut * maxOleoTravel;
    const mTuck = (1 - travel) * maxOleoTravel * 1.2;
    for (const sk of skidData) {
      // Twin tail skids fold INBOARD + FORWARD with articulating ankle hinge keeping skid shoes horizontal under side fairings
      sk.pivot.rotation.z = -sk.side * (1 - travel) * 0.42;
      sk.pivot.rotation.x = (1 - travel) * 1.48;
      sk.shoe.rotation.x = -(1 - travel) * 1.48;
      sk.door.rotation.z = sk.side * doorOpen * 1.32;
      sk.piston.position.y = -(fullStrutDrop - 0.06) + Math.max(mComp, mTuck);
    }

    ventralRetractProgress = THREE.MathUtils.smoothstep(p, 0.20, 0.68);
    ventralFinPivot.rotation.x = -ventralRetractProgress * 1.48;
    ventralFinPivot.position.y = -0.58 + ventralRetractProgress * 0.42;
    ventralFinPivot.visible = ventralRetractProgress < 0.96;
  };

  const thermalGlowMeshes: THREE.Object3D[] = [];
  group.traverse((obj) => {
    if (obj.name.startsWith('x15_thermal_glow_')) {
      thermalGlowMeshes.push(obj);
    }
  });

  const applyThermalVisuals = (heatRaw: number, timeSec: number) => {
    const heat = THREE.MathUtils.clamp(heatRaw, 0, 1);
    const appearance = computeX15ThermalColorAndEmissive(heat);

    thermalSheathMat.uniforms.uTime.value = timeSec;
    thermalSheathMat.uniforms.uOpacity.value = appearance.glowOpacity;
    thermalSheathMat.uniforms.uHeatColor.value.set(appearance.glowColorHex);

    hullThermalUniforms.uThermalLevel.value = heat > 0.02 ? heat : 0;
    noseSensorMat.emissive.set('#000000');
    noseSensorMat.emissiveIntensity = 0;
    leadingEdgeThermalMat.emissive.set('#000000');
    leadingEdgeThermalMat.emissiveIntensity = 0;
    hullMat.emissive.set('#000000');
    hullMat.emissiveIntensity = 0;

    const show = heat > 0.02;
    for (const gm of thermalGlowMeshes) {
      gm.visible = show;
    }
  };

  const _x15NozzleLocalDir = new THREE.Vector3(0, 0, 1);
  const _x15DeflectAxis = new THREE.Vector3(-1, 0, 0);

  const updateExhaust = (
    throttle: number,
    mach: number,
    timeSec: number,
    airDensityRatio?: number,
    altitudeMeters?: number,
    groundClearance?: ExhaustGroundClearanceContext
  ) => {
    const plume = computeX15VacuumPlumeParams(throttle, mach, airDensityRatio, altitudeMeters);
    const flicker = 0.95 + Math.sin(timeSec * 46) * 0.03 + Math.cos(timeSec * 73) * 0.02;

    aftGlowMat.color.set(plume.vacuumExpansion > 0.55 ? '#e0f2fe' : plume.throttleNorm > 0.55 ? '#fed7aa' : '#fb923c');
    aftGlowMat.opacity = plume.firing ? 0.52 + plume.throttleNorm * 0.46 : 0.06;

    outerPlume.visible = plume.firing;
    innerCore.visible = plume.firing;

    const rawLenTotal = 7.6 * plume.plumeLengthScale * flicker;
    const plumeRadius = 0.56 * plume.outerWidthScale;
    let lengthScale = 1.0;
    if (groundClearance) {
      const deflection = computeTerrainPlumeDeflection(
        plumeAnchor.position,
        _x15NozzleLocalDir,
        rawLenTotal,
        plumeRadius,
        groundClearance,
        _x15DeflectAxis
      );
      lengthScale = deflection.lengthScale;
      if (deflection.deflectAngleRad > 1e-4) {
        plumeAnchor.quaternion.setFromAxisAngle(_x15DeflectAxis, deflection.deflectAngleRad);
      } else {
        plumeAnchor.quaternion.identity();
      }
    } else {
      plumeAnchor.quaternion.identity();
    }

    const lenTotal = rawLenTotal * lengthScale;
    outerPlume.scale.set(plume.outerWidthScale, plume.outerWidthScale, lenTotal);
    innerCore.scale.set(plume.coreWidthScale, plume.coreWidthScale, lenTotal * 0.72);
    x15CrossFinMesh.visible = plume.firing;
    x15CrossFinMesh.scale.set(plume.outerWidthScale, plume.outerWidthScale, lenTotal * 0.85);
    x15CrossFinMesh.rotation.z = timeSec * 0.7;
    x15CrossFinMat.color.set(plume.vacuumExpansion > 0.45 ? '#c4b5fd' : '#fde68a');
    x15CrossFinMat.opacity = plume.firing ? Math.min(0.45, 0.14 + plume.throttleNorm * 0.28) : 0;
    innerNozzleMat.emissive.set(plume.vacuumExpansion > 0.45 ? '#a78bfa' : '#fb923c');
    innerNozzleMat.emissiveIntensity = plume.firing ? 0.45 + plume.throttleNorm * 1.35 : 0.08;

    outerPlumeMat.uniforms.uTime.value = timeSec;
    outerPlumeMat.uniforms.uThrottle.value = plume.throttleNorm;
    outerPlumeMat.uniforms.uVacuumExpansion.value = plume.vacuumExpansion;
    outerPlumeMat.uniforms.uBellFlare.value = plume.bellFlare;
    outerPlumeMat.uniforms.uShockFreq.value = plume.shockFrequency;
    outerPlumeMat.uniforms.uDiamondSharpness.value = plume.diamondSharpness;
    outerPlumeMat.uniforms.uMach.value = mach;

    innerCoreMat.uniforms.uTime.value = timeSec;
    innerCoreMat.uniforms.uThrottle.value = plume.throttleNorm;
    innerCoreMat.uniforms.uVacuumExpansion.value = plume.vacuumExpansion;
    innerCoreMat.uniforms.uBellFlare.value = plume.bellFlare;
    innerCoreMat.uniforms.uShockFreq.value = plume.shockFrequency;
    innerCoreMat.uniforms.uDiamondSharpness.value = plume.diamondSharpness;
    innerCoreMat.uniforms.uMach.value = mach;

    // 5 Standing Mach Diamonds soften and spread as ambient back-pressure drops
    for (let i = 0; i < machDiamondMeshes.length; i++) {
      const dm = machDiamondMeshes[i];
      const mat = dm.material as THREE.ShaderMaterial;
      const nodeOpacity = plume.diamondSharpness * Math.max(0.24, 0.94 - i * 0.14);
      dm.visible = plume.firing && nodeOpacity > 0.04;
      dm.position.z =
        (0.78 + i * 1.06) *
        Math.min(1.5, 0.70 + plume.throttleNorm * 0.62) *
        (1 + plume.vacuumExpansion * 0.25) *
        lengthScale;
      const shrink = Math.max(0.42, 1.0 - i * 0.13) * (1.0 + plume.vacuumExpansion * 0.45);
      dm.scale.set(shrink, shrink, shrink * (1.2 + plume.throttleNorm * 0.25));
      mat.uniforms.uTime.value = timeSec;
      mat.uniforms.uOpacity.value = nodeOpacity;
      mat.uniforms.uVacuumSoftness.value = plume.vacuumExpansion;

      const rm = machDiamondRings[i];
      if (rm) {
        rm.visible = dm.visible;
        rm.position.copy(dm.position);
        rm.scale.setScalar(shrink * (1.02 + plume.throttleNorm * 0.12));
        (rm.material as THREE.MeshBasicMaterial).opacity = nodeOpacity * 0.46;
      }
    }

    heatMat.uniforms.uTime.value = timeSec;
    heatMat.uniforms.uIntensity.value =
      computeHeatDistortionIntensity(plume.throttleNorm, mach) *
      (plume.firing ? 1.15 : 0.15) *
      (1.0 - plume.vacuumExpansion * 0.65);
    heatMesh.scale.set(
      0.85 + plume.outerWidthScale * 0.45,
      0.85 + plume.outerWidthScale * 0.45,
      5.8 * plume.plumeLengthScale * lengthScale
    );
    heatMesh.visible = plume.firing && plume.vacuumExpansion < 0.92;

    rocketPointLight.color.set(plume.vacuumExpansion > 0.5 ? '#c4b5fd' : '#fb923c');
    rocketPointLight.intensity = plume.firing ? (1.8 + plume.throttleNorm * 4.4) * flicker : 0;
  };

  const updateSurfaces = (
    pitch: number,
    roll: number,
    yaw: number,
    flapsLevel: number,
    airbrake: boolean,
    timeSec: number,
    _aoaDeg: number = 0,
    _bayOpen: boolean = false,
    _firingCannon: boolean = false,
    mach: number = 0,
    _cobraActive: boolean = false,
    _dt: number = 0.016,
    _reverseThrustActive: boolean = false,
    _isOnGround: boolean = false
  ) => {
    const pCmd = THREE.MathUtils.clamp(pitch, -1, 1);
    const rCmd = THREE.MathUtils.clamp(roll, -1, 1);
    const yCmd = THREE.MathUtils.clamp(yaw, -1, 1);

    for (const stab of stabilatorPivots) {
      const diffRoll = stab.side * rCmd * 0.28;
      stab.pivot.rotation.x = THREE.MathUtils.clamp(-pCmd * 0.34 + diffRoll, -0.45, 0.45);
    }

    const flapAngle = (THREE.MathUtils.clamp(flapsLevel, 0, 3) / 3) * 0.56;
    for (const fp of flapPivots) {
      fp.rotation.x = -flapAngle;
    }

    rudderPivot.rotation.y = -yCmd * 0.32;
    const brakeOpen = airbrake ? 0.52 : 0.0;
    speedbrakeL.rotation.y = brakeOpen;
    speedbrakeR.rotation.y = -brakeOpen;

    extLights.update(lastDaylight, timeSec, lastGearDown || gearGroup.visible);
  };

  const updateHypersonicState = (params: {
    rcsActive: boolean;
    rcsPitch: number;
    rcsRoll: number;
    rcsYaw: number;
    thermalGlowIntensity: number;
    timeSec: number;
  }) => {
    const pulse = 0.88 + Math.sin(params.timeSec * 44) * 0.12;
    const setRcsPlume = (mesh: THREE.Mesh, demand: number) => {
      const mag = params.rcsActive ? THREE.MathUtils.clamp(demand, 0, 1) : 0;
      const show = mag > 0.05;
      mesh.visible = show;
      if (show) {
        const mat = mesh.material as THREE.ShaderMaterial;
        mat.uniforms.uTime.value = params.timeSec;
        mat.uniforms.uActivity.value = mag;
        mesh.scale.set(0.85 + mag * 0.45, 0.65 + mag * 1.15 * pulse, 0.85 + mag * 0.45);
      }
    };

    setRcsPlume(rcsNoseDown, Math.max(0, params.rcsPitch));
    setRcsPlume(rcsNoseUp, Math.max(0, -params.rcsPitch));
    setRcsPlume(rcsWingLeftDown, Math.max(0, params.rcsRoll));
    setRcsPlume(rcsWingRightUp, Math.max(0, params.rcsRoll));
    setRcsPlume(rcsWingLeftUp, Math.max(0, -params.rcsRoll));
    setRcsPlume(rcsWingRightDown, Math.max(0, -params.rcsRoll));
    setRcsPlume(rcsNoseLeft, Math.max(0, -params.rcsYaw));
    setRcsPlume(rcsNoseRight, Math.max(0, params.rcsYaw));

    applyThermalVisuals(params.thermalGlowIntensity, params.timeSec);
  };

  let lastRetroRedrawSec = -1;
  const updateCockpit = (params: CockpitUpdateParams) => {
    x15Cockpit.update(params);
    lastDaylight = params.daylightFactor ?? 1.0;
    lastGearDown = params.gearDown ?? true;
    x15DialGlassMat.uniforms.uDaylight.value = THREE.MathUtils.clamp(lastDaylight, 0.05, 1.0);
    x15DialGlassMat.uniforms.uSunGlare.value = THREE.MathUtils.clamp(params.sunGlare ?? lastDaylight * 0.4, 0.05, 1.0);
    if (params.inCockpit && retroPanelRes.ctx && (lastRetroRedrawSec < 0 || params.timeSec - lastRetroRedrawSec >= 0.07)) {
      lastRetroRedrawSec = params.timeSec;
      drawX15RetroPanel(
        retroPanelRes.ctx,
        params.mach ?? 0,
        params.gForce,
        params.throttle,
        params.pitchDeg ?? 0,
        params.rollDeg ?? 0,
        (params.mach ?? 0) > 2.5 || Boolean(params.rcsActive),
        params.altitudeMeters ?? 0,
        params.thermalGlowIntensity ?? 0,
        params.skinTempCelsius,
        params.thermalLoadRatio,
        params.thermalWarn
      );
      retroPanelRes.texture.needsUpdate = true;
    }
    extLights.update(lastDaylight, params.timeSec, lastGearDown);
  };

  const setCockpitMode = (inCockpit: boolean) => {
    for (const m of cockpitOccludingMeshes) {
      m.visible = !inCockpit;
    }
    x15Cockpit.detailGroup.visible = inCockpit;
    x15Cockpit.setInteriorVisible(inCockpit);
  };

  updateGear(0, 0, 0, 0, 0);
  updateExhaust(0, 0, 0);
  setCockpitMode(false);

  return {
    group,
    afterburnerFlames,
    heatHazeMeshes,
    muzzleFlash,
    gearGroup,
    updateGear,
    updateExhaust,
    updateSurfaces,
    updateCockpit,
    updateHypersonicState,
    setCockpitMode,
  };
}
