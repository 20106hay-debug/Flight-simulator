import * as THREE from 'three';
import {
  type SurfaceArchetype,
  type AircraftSurfacePbrMaps,
  type CockpitSurfaceArchetype,
  type CockpitSurfacePbrMaps,
  setMaxAircraftTextureAnisotropy,
  createHeadlessTextureFallback,
  configureSurfaceTexture,
  getCachedPbrMaterial,
  getAircraftSurfacePbrMaps,
  getCockpitPbrMaps,
  createAircraftSkinTextureHiRes,
  getTitaniumHeatTintTextureHiRes,
  getTireTreadTextureHiRes,
} from './aircraftMaterials';

export {
  type SurfaceArchetype,
  type AircraftSurfacePbrMaps,
  type CockpitSurfaceArchetype,
  type CockpitSurfacePbrMaps,
  setMaxAircraftTextureAnisotropy,
  createHeadlessTextureFallback,
  getAircraftSurfacePbrMaps,
  getCockpitPbrMaps,
};

import {
  type CanopyOpticsPresetId,
  getCanopyOpticsPresetSpec,
} from '../physics/cockpitOptics';
import {
  computeVolumetricPlumeParams,
  createVolumetricPlumeMaterial,
} from './volumetricPlumeShader';
import { createCollimatedHudMaterial } from './collimatedHudShader';

export interface CockpitUpdateParams {
  daylightFactor: number; // 1.0 noon, ~0.42 sunset, ~0.08 night
  isStalled: boolean;
  gForce: number;
  throttle: number;
  gearTransit: boolean;
  timeSec: number;
  pitch?: number;
  roll?: number;
  yaw?: number;
  inCockpit?: boolean;
  gearDown?: boolean;
  gpwsActive?: boolean;
  airbrake?: boolean;
  pitchDeg?: number;
  rollDeg?: number;
  headingDeg?: number;
  speedKmh?: number;
  mach?: number;
  aoaDeg?: number;
  hasLockedTarget?: boolean;
  weatherWetness?: number;
  isPrecipSnow?: boolean;
  cloudMist?: number;
  sunGlare?: number;
  sunDirLocalX?: number;
  sunDirLocalY?: number;
  sunDirLocalZ?: number;
  wiperActive?: boolean;
  wiperPhase?: number;
  wiperAngleRad?: number;
  defogLevel?: number;
  rcsActive?: boolean;
  altitudeMeters?: number;
  thermalGlowIntensity?: number;
  oatCelsius?: number;
  stagnationTempCelsius?: number;
  skinTempCelsius?: number;
  thermalLoadRatio?: number;
  thermalWarn?: boolean;
  enableReflections?: boolean;
}

export interface AircraftMeshBundle {
  group: THREE.Group;
  afterburnerFlames: THREE.Mesh[];
  heatHazeMeshes: THREE.Mesh[];
  muzzleFlash: THREE.PointLight;
  gearGroup: THREE.Group;
  updateGear: (
    progress: number,
    wheelSpinDeltaRad: number,
    groundCompression?: number,
    steerAngleRad?: number,
    noseCompression?: number,
    brakeTempRatio?: number
  ) => void;
  updateExhaust: (
    throttle: number,
    mach: number,
    timeSec: number,
    airDensityRatio?: number,
    altitudeMeters?: number,
    groundClearance?: ExhaustGroundClearanceContext
  ) => void;
  updateSurfaces: (
    pitch: number,
    roll: number,
    yaw: number,
    flapsLevel: number,
    airbrake: boolean,
    timeSec: number,
    aoaDeg?: number,
    bayOpen?: boolean,
    firingCannon?: boolean,
    mach?: number,
    cobraActive?: boolean,
    dt?: number,
    reverseThrustActive?: boolean,
    isOnGround?: boolean,
    airDensityRatio?: number
  ) => void;
  updateCockpit?: (params: CockpitUpdateParams) => void;
  updateHypersonicState?: (params: {
    rcsActive: boolean;
    rcsPitch: number;
    rcsRoll: number;
    rcsYaw: number;
    thermalGlowIntensity: number;
    timeSec: number;
  }) => void;
  setCockpitMode: (inCockpit: boolean) => void;
  modelSource?: 'builtin' | 'external-glb';
  modelUrl?: string;
  dispose?: () => void;
}

export interface ExhaustNozzleSpec {
  position: THREE.Vector3;
  radius: number;
  length: number;
}

export interface ExhaustGroundClearanceContext {
  cgHeightAboveGroundM: number;
  localGroundNormal: THREE.Vector3;
}

export interface PlumeGroundDeflectionResult {
  deflectAngleRad: number;
  lengthScale: number;
  rotAxis: THREE.Vector3;
  minTipHeightM: number;
}

export function applyLuminousExhaustBlending<T extends THREE.Material>(material: T): T {
  material.transparent = true;
  material.depthTest = true;
  material.depthWrite = false;
  material.blending = THREE.CustomBlending;
  material.blendEquation = THREE.AddEquation;
  material.blendSrc = THREE.SrcAlphaFactor;
  material.blendDst = THREE.OneFactor;
  material.blendEquationAlpha = THREE.AddEquation;
  material.blendSrcAlpha = THREE.OneFactor;
  material.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  if ('fog' in material) {
    (material as unknown as { fog: boolean }).fog = false;
  }
  return material;
}

export function computeTerrainPlumeDeflection(
  nozzlePosInAircraft: { x: number; y: number; z: number },
  plumeDirInAircraft: { x: number; y: number; z: number },
  plumeLengthM: number,
  plumeRadiusM: number,
  groundClearance?: ExhaustGroundClearanceContext,
  outAxis: THREE.Vector3 = new THREE.Vector3(-1, 0, 0)
): PlumeGroundDeflectionResult {
  outAxis.set(-1, 0, 0);
  if (
    !groundClearance ||
    !Number.isFinite(groundClearance.cgHeightAboveGroundM) ||
    !Number.isFinite(plumeLengthM) ||
    plumeLengthM <= 0.05
  ) {
    return {
      deflectAngleRad: 0,
      lengthScale: 1,
      rotAxis: outAxis,
      minTipHeightM: Number.POSITIVE_INFINITY,
    };
  }

  const nx = groundClearance.localGroundNormal.x;
  const ny = groundClearance.localGroundNormal.y;
  const nz = groundClearance.localGroundNormal.z;
  const nLen = Math.hypot(nx, ny, nz);
  if (
    nLen < 1e-4 ||
    groundClearance.cgHeightAboveGroundM > plumeLengthM + Math.abs(nozzlePosInAircraft.z) + 6.0
  ) {
    return {
      deflectAngleRad: 0,
      lengthScale: 1,
      rotAxis: outAxis,
      minTipHeightM: groundClearance.cgHeightAboveGroundM,
    };
  }

  const invN = 1 / nLen;
  const unx = nx * invN;
  const uny = ny * invN;
  const unz = nz * invN;

  const dx = plumeDirInAircraft.x;
  const dy = plumeDirInAircraft.y;
  const dz = plumeDirInAircraft.z;
  const dLen = Math.hypot(dx, dy, dz) || 1;
  const udx = dx / dLen;
  const udy = dy / dLen;
  const udz = dz / dLen;

  const hExit =
    groundClearance.cgHeightAboveGroundM +
    nozzlePosInAircraft.x * unx +
    nozzlePosInAircraft.y * uny +
    nozzlePosInAircraft.z * unz;

  const dirDotN = Math.max(-0.999, Math.min(0.999, udx * unx + udy * uny + udz * unz));
  const safeMargin = Math.max(0.22, plumeRadiusM * 0.65);
  const rawTipHeight = hExit + plumeLengthM * dirDotN;

  if (rawTipHeight >= safeMargin) {
    return { deflectAngleRad: 0, lengthScale: 1, rotAxis: outAxis, minTipHeightM: rawTipHeight };
  }

  const ax = udy * unz - udz * uny;
  const ay = udz * unx - udx * unz;
  const az = udx * uny - udy * unx;
  const axLen = Math.hypot(ax, ay, az);
  if (axLen > 1e-4) {
    outAxis.set(ax / axLen, ay / axLen, az / axLen);
  } else {
    outAxis.set(-1, 0, 0);
  }

  const lengthScale =
    hExit < 0.12 ? Math.max(0.62, Math.min(1.0, 0.72 + Math.max(0, hExit) * 2.3)) : 1.0;
  const effectiveLen = Math.max(plumeLengthM * lengthScale, 0.6);
  const clampedExit = Math.max(-0.25, hExit);
  const neededSin = Math.max(
    -0.95,
    Math.min(0.68, (safeMargin - clampedExit) / effectiveLen)
  );
  const curAngle = Math.asin(dirDotN);
  const targetAngle = Math.asin(neededSin);
  const deflectAngleRad = Math.max(0, Math.min(0.68, targetAngle - curAngle));

  const minTipHeightM = hExit + plumeLengthM * lengthScale * Math.sin(curAngle + deflectAngleRad);

  return { deflectAngleRad, lengthScale, rotAxis: outAxis, minTipHeightM };
}

export interface AfterburnerRingParams {
  active: boolean;
  brightness: number;
  diameterScale: number;
}

export function computeLeadingEdgeFlapAngle(aoaDeg: number, flapsLevel: number): number {
  const safeAoa = Number.isFinite(aoaDeg) ? Math.max(0, aoaDeg) : 0;
  const safeFlaps = Number.isFinite(flapsLevel) ? Math.max(0, Math.min(3, flapsLevel)) : 0;
  const aoaSched = Math.max(0, Math.min(1, (safeAoa - 2.0) / 20.0)) * 0.42;
  const flapSched = (safeFlaps / 3) * 0.36;
  return Number((-Math.max(aoaSched, flapSched)).toFixed(4));
}

export function computeStabilatorPitchAngle(pitch: number): number {
  return -THREE.MathUtils.clamp(pitch, -1, 1) * 0.34;
}

export function computeNozzlePetalPitch(throttle: number): number {
  const thr = Math.max(0, Math.min(1, Number.isFinite(throttle) ? throttle : 0));
  const abOpen = Math.max(0, Math.min(1, (thr - 0.72) / 0.28));
  return Number((-0.25 + thr * 0.14 + abOpen * 0.15).toFixed(4));
}

/**
 * Dynamic hydraulic/aerodynamic blowback stiffness factor for primary control surfaces.
 * Keeps full 1.0 deflection authority at subsonic/approach speeds and smoothly stiffens
 * under high supersonic dynamic pressure to prevent unrealistic full-throw flapping.
 */
export function computeControlSurfaceBlowbackScale(
  mach: number,
  airDensityRatio: number = 1.0
): number {
  const m = Math.max(0, Number.isFinite(mach) ? mach : 0.65);
  const rho = Math.max(0, Math.min(1.5, Number.isFinite(airDensityRatio) ? airDensityRatio : 1.0));
  // Effective dynamic pressure proxy relative to sea-level M=0.72
  const qProxy = m * m * rho;
  const excessQ = Math.max(0, qProxy - 0.52);
  return Number(Math.max(0.56, Math.min(1.0, 1.0 - excessQ * 0.14)).toFixed(4));
}

export interface NozzleThermalEmissiveSpec {
  colorHex: string;
  intensity: number;
}

/**
 * Computes heat-tempered convergent-divergent nozzle throat glow color & intensity.
 * Shifts smoothly from dark cherry-red (low power) -> amber-orange (MIL) -> incandescent white-gold (AB),
 * or cool ionized blue-violet -> cyan-white for hypersonic engines.
 */
export function computeNozzleThermalEmissive(
  throttle: number,
  isHypersonic: boolean = false
): NozzleThermalEmissiveSpec {
  const thr = Math.max(0, Math.min(1, Number.isFinite(throttle) ? throttle : 0));
  const abFactor = Math.max(0, Math.min(1, (thr - 0.72) / 0.28));
  const intensity = Number((0.06 + thr * 0.34 + abFactor * 1.48).toFixed(4));
  if (isHypersonic) {
    if (abFactor > 0.35) return { colorHex: '#bae6fd', intensity };
    if (thr > 0.55) return { colorHex: '#38bdf8', intensity };
    return { colorHex: '#6366f1', intensity };
  }
  if (abFactor > 0.5) return { colorHex: '#ffedd5', intensity };
  if (abFactor > 0.05) return { colorHex: '#fb923c', intensity };
  if (thr > 0.45) return { colorHex: '#ea580c', intensity };
  return { colorHex: '#7c2d12', intensity };
}

export function computeGearDoorOpenFraction(gearProgress: number): number {
  const p = Math.max(0, Math.min(1, Number.isFinite(gearProgress) ? gearProgress : 0));
  const c = Math.max(0, Math.min(1, p / 0.34));
  return c * c * (3 - 2 * c);
}

/**
 * 3-stage sequential main wheel-well bay door timing:
 * 1) Bay doors swing open [0.00 -> 0.24] before gear legs travel
 * 2) Doors hold open [0.24 -> 0.78] while struts extend & lock
 * 3) Inner bay doors close flush [0.78 -> 1.00] once gear is locked down
 */
export function computeSequentialGearDoorFraction(gearProgress: number): number {
  const p = Math.max(0, Math.min(1, Number.isFinite(gearProgress) ? gearProgress : 0));
  if (p <= 0 || p >= 1) return 0;
  if (p < 0.24) {
    const c = p / 0.24;
    return Number((c * c * (3 - 2 * c)).toFixed(4));
  }
  if (p <= 0.78) {
    return 1.0;
  }
  const closeC = (p - 0.78) / 0.22;
  return Number((1.0 - closeC * closeC * (3 - 2 * closeC)).toFixed(4));
}

export function computeHeatDistortionIntensity(throttle: number, mach: number = 0): number {
  const thr = Math.max(0, Math.min(1, Number.isFinite(throttle) ? throttle : 0));
  const m = Math.max(0, Number.isFinite(mach) ? mach : 0);
  const abFactor = Math.max(0, Math.min(1, (thr - 0.72) / 0.28));
  const baseShimmer = 0.12 + Math.pow(thr, 1.15) * 0.52 + abFactor * 0.36;
  const speedCompression = Math.min(0.14, m * 0.045);
  return Math.max(0, Math.min(1.15, baseShimmer + speedCompression));
}

export function computeAfterburnerRingParams(throttle: number): AfterburnerRingParams {
  const thr = Number.isFinite(throttle) ? Math.max(0, Math.min(1, throttle)) : 0;
  if (thr <= 0.85) {
    return { active: false, brightness: 0, diameterScale: 1.0 };
  }
  const ratio = Math.min(1, (thr - 0.85) / 0.15);
  return {
    active: true,
    brightness: Number(Math.pow(ratio, 0.82).toFixed(4)),
    diameterScale: Number((1.0 + ratio * 0.42).toFixed(4)),
  };
}

const cachedPlumeTextures: Record<string, THREE.Texture> = {};
function getExhaustPlumeTexture(variant: 'afterburner' | 'hypersonic' = 'afterburner'): THREE.Texture {
  if (cachedPlumeTextures[variant]) return cachedPlumeTextures[variant];
  if (typeof document === 'undefined') {
    const fallback = createHeadlessTextureFallback('#ffffff', true);
    cachedPlumeTextures[variant] = fallback;
    return fallback;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 256, 0);
  if (variant === 'hypersonic') {
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.18, 'rgba(186, 230, 253, 0.95)');
    grad.addColorStop(0.45, 'rgba(56, 189, 248, 0.72)');
    grad.addColorStop(0.76, 'rgba(99, 102, 241, 0.28)');
    grad.addColorStop(1.0, 'rgba(14, 165, 233, 0.0)');
  } else {
    grad.addColorStop(0.0, 'rgba(255, 252, 244, 1.0)');
    grad.addColorStop(0.11, 'rgba(196, 181, 253, 0.94)');
    grad.addColorStop(0.26, 'rgba(253, 224, 71, 0.92)');
    grad.addColorStop(0.52, 'rgba(249, 115, 22, 0.72)');
    grad.addColorStop(0.78, 'rgba(139, 92, 246, 0.26)');
    grad.addColorStop(1.0, 'rgba(56, 189, 248, 0.0)');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 128);

  for (let y = 0; y < 128; y += 3) {
    const alpha = 0.06 + ((y * 37) % 13) * 0.01;
    ctx.fillStyle = `rgba(255, 245, 225, ${alpha.toFixed(3)})`;
    ctx.fillRect(0, y, 175, 1);
  }

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.RepeatWrapping,
  });
  cachedPlumeTextures[variant] = tex;
  return tex;
}

function getExhaustCrossFinTexture(variant: 'afterburner' | 'hypersonic' = 'afterburner'): THREE.Texture {
  const key = `${variant}_crossfin`;
  if (cachedPlumeTextures[key]) return cachedPlumeTextures[key];
  if (typeof document === 'undefined') {
    const fallback = createHeadlessTextureFallback('#ffffff', true);
    cachedPlumeTextures[key] = fallback;
    return fallback;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 128);

  // Axial brightness gradient (x: 0 nozzle exit -> 1 plume tail)
  const axial = ctx.createLinearGradient(0, 0, 256, 0);
  if (variant === 'hypersonic') {
    axial.addColorStop(0.0, 'rgba(255, 255, 255, 0.95)');
    axial.addColorStop(0.18, 'rgba(186, 230, 253, 0.85)');
    axial.addColorStop(0.48, 'rgba(56, 189, 248, 0.56)');
    axial.addColorStop(0.82, 'rgba(99, 102, 241, 0.16)');
    axial.addColorStop(1.0, 'rgba(14, 165, 233, 0.0)');
  } else {
    axial.addColorStop(0.0, 'rgba(255, 253, 245, 0.96)');
    axial.addColorStop(0.16, 'rgba(254, 240, 138, 0.88)');
    axial.addColorStop(0.42, 'rgba(249, 115, 22, 0.62)');
    axial.addColorStop(0.75, 'rgba(234, 88, 12, 0.22)');
    axial.addColorStop(1.0, 'rgba(139, 92, 246, 0.0)');
  }
  ctx.fillStyle = axial;
  ctx.fillRect(0, 0, 256, 128);

  // Radial Gaussian feather mask so intersecting fins blend with zero hard plane edges
  ctx.globalCompositeOperation = 'destination-in';
  const radial = ctx.createLinearGradient(0, 0, 0, 128);
  radial.addColorStop(0.0, 'rgba(255,255,255,0.0)');
  radial.addColorStop(0.22, 'rgba(255,255,255,0.42)');
  radial.addColorStop(0.5, 'rgba(255,255,255,1.0)');
  radial.addColorStop(0.78, 'rgba(255,255,255,0.42)');
  radial.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, 256, 128);
  ctx.globalCompositeOperation = 'source-over';

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  cachedPlumeTextures[key] = tex;
  return tex;
}

/**
 * Builds a closed-tip parabolic plume LatheGeometry extending along +Z in [0, 1].
 * U = 0 at nozzle exit -> 1 at plume tip (matching exhaust plume texture gradient).
 */
function buildVolumetricPlumeConeGeometry(
  baseRadius: number,
  bulgeAmount: number,
  radialSegments: number = 24,
  axialSegments: number = 14
): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= axialSegments; i++) {
    const t = i / axialSegments;
    const envelope = Math.pow(Math.max(0, 1 - t), 0.72);
    const bulge = 1.0 + bulgeAmount * Math.sin(Math.min(1, t) * Math.PI * 1.12);
    const r = t === 1 ? 0.004 : Math.max(0.01, baseRadius * envelope * bulge);
    pts.push(new THREE.Vector2(r, t));
  }
  const geo = new THREE.LatheGeometry(pts, radialSegments);
  // Rotate lathe Y-axis -> +Z exhaust direction
  geo.rotateX(Math.PI / 2);
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    const v = uv.getY(i);
    uv.setXY(i, v, uv.getX(i));
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds 3 intersecting axial flame fins (0°, 60°, 120°) extending along +Z in [0, 1].
 * Eliminates flat/hollow silhouettes from side, oblique, and underside camera angles.
 */
function buildCruciformFinGeometry(): THREE.BufferGeometry {
  const angles = [0, Math.PI / 3, (2 * Math.PI) / 3];
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let vOffset = 0;

  for (const ang of angles) {
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    // Tapered quad strip: full width near nozzle root, narrowing softly to tip
    const zSteps = [0.0, 0.28, 0.65, 1.0];
    const halfW = [0.76, 0.88, 0.56, 0.08];
    for (let i = 0; i < zSteps.length; i++) {
      const z = zSteps[i];
      const w = halfW[i];
      positions.push(-w * ca, -w * sa, z);
      uvs.push(z, 0);
      positions.push(w * ca, w * sa, z);
      uvs.push(z, 1);
    }
    for (let i = 0; i < zSteps.length - 1; i++) {
      const a = vOffset + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
    vOffset += zSteps.length * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

let cachedVaporConeTexture: THREE.Texture | null = null;
function getVaporConeTexture(): THREE.Texture {
  if (cachedVaporConeTexture) return cachedVaporConeTexture;
  if (typeof document === 'undefined') {
    const fallback = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    fallback.needsUpdate = true;
    cachedVaporConeTexture = fallback;
    return fallback;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  const axialGrad = ctx.createLinearGradient(0, 0, 0, 256);
  axialGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  axialGrad.addColorStop(0.12, 'rgba(241, 245, 249, 0.65)');
  axialGrad.addColorStop(0.32, 'rgba(255, 255, 255, 0.96)');
  axialGrad.addColorStop(0.68, 'rgba(226, 232, 240, 0.42)');
  axialGrad.addColorStop(1.0, 'rgba(226, 232, 240, 0.0)');
  ctx.fillStyle = axialGrad;
  ctx.fillRect(0, 0, 256, 256);

  ctx.globalCompositeOperation = 'destination-in';
  const maskGrad = ctx.createLinearGradient(0, 0, 0, 256);
  maskGrad.addColorStop(0.0, 'rgba(255,255,255,0)');
  maskGrad.addColorStop(0.18, 'rgba(255,255,255,0.88)');
  maskGrad.addColorStop(0.5, 'rgba(255,255,255,0.68)');
  maskGrad.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = maskGrad;
  ctx.fillRect(0, 0, 256, 256);

  ctx.globalCompositeOperation = 'source-over';
  for (let i = 0; i < 64; i++) {
    const x = (i * 73) % 256;
    const y = 30 + ((i * 41) % 150);
    const w = 14 + (i % 5) * 6;
    const h = 38 + (i % 4) * 14;
    const g = ctx.createRadialGradient(x, y, 2, x, y, w);
    g.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
    g.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  cachedVaporConeTexture = tex;
  return tex;
}

let cachedGunSootTex: THREE.Texture | null = null;

export function getAircraftNormalTexture(archetype: SurfaceArchetype = 'tactical-fighter'): THREE.Texture {
  return getAircraftSurfacePbrMaps(archetype).normalMap;
}

export function getAircraftBumpTexture(archetype: SurfaceArchetype = 'tactical-fighter'): THREE.Texture {
  return getAircraftSurfacePbrMaps(archetype).bumpMap;
}

export function getAircraftRoughnessTexture(archetype: SurfaceArchetype = 'tactical-fighter'): THREE.Texture {
  return getAircraftSurfacePbrMaps(archetype).roughnessMap;
}

export function getAircraftMetalnessTexture(archetype: SurfaceArchetype = 'tactical-fighter'): THREE.Texture {
  return getAircraftSurfacePbrMaps(archetype).metalnessMap;
}

export function getTireTreadTexture(): THREE.Texture {
  return getTireTreadTextureHiRes();
}

export function createAircraftSkinTexture(hullHex: string): THREE.Texture {
  return createAircraftSkinTextureHiRes(hullHex);
}

export function getTitaniumHeatTintTexture(): THREE.Texture {
  return getTitaniumHeatTintTextureHiRes();
}

export function getGunSootDecalTexture(): THREE.Texture {
  if (cachedGunSootTex) return cachedGunSootTex;
  if (typeof document === 'undefined') {
    cachedGunSootTex = createHeadlessTextureFallback('#141418', true);
    return cachedGunSootTex;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 512);
  const plume = ctx.createRadialGradient(128, 68, 12, 128, 280, 236);
  plume.addColorStop(0.0, 'rgba(10, 11, 14, 0.92)');
  plume.addColorStop(0.32, 'rgba(22, 24, 29, 0.66)');
  plume.addColorStop(0.7, 'rgba(32, 35, 42, 0.25)');
  plume.addColorStop(1.0, 'rgba(32, 35, 42, 0.0)');
  ctx.fillStyle = plume;
  ctx.fillRect(0, 0, 256, 512);

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  cachedGunSootTex = tex;
  return tex;
}

export const HeatDistortionShader = {
  uniforms: {
    uTime: { value: 0 },
    uIntensity: { value: 0.35 },
    uThrottle: { value: 0.5 },
    uMach: { value: 0.0 },
    uAbRingBrightness: { value: 0.0 },
    uAbRingDiameterScale: { value: 1.0 },
    uCoreColor: { value: new THREE.Color('#fdba74') },
    uHazeColor: { value: new THREE.Color('#bae6fd') },
  },
  vertexShader: `
    #include <common>
    #include <logdepthbuf_pars_vertex>
    varying vec2 vUv;
    varying vec3 vViewNormal;
    varying vec3 vViewDir;
    varying float vWaveOffset;

    uniform float uTime;
    uniform float uIntensity;
    uniform float uThrottle;
    uniform float uMach;
    uniform float uAbRingBrightness;
    uniform float uAbRingDiameterScale;

    void main() {
      vUv = uv;
      float axial = clamp(uv.x, 0.0, 1.0);
      float angle = uv.y * 6.2831853;

      float flowRate = 10.0 + uThrottle * 18.0 + uMach * 4.0;
      float phaseA = axial * 14.0 - uTime * flowRate;
      float phaseB = axial * 23.0 - uTime * (flowRate * 1.45) + angle * 2.0;

      float waveRamp = smoothstep(0.02, 0.45, axial);
      float waveA = sin(phaseA + cos(angle) * 2.1);
      float waveB = cos(phaseB + sin(angle) * 3.0) * 0.55;
      float combinedWave = (waveA + waveB) * waveRamp * (0.045 + uIntensity * 0.14);

      float ringActive = step(0.8501, uThrottle);
      float ringExpansion = max(0.0, uAbRingDiameterScale - 1.0) * ringActive;
      float primaryCollar = exp(-pow((axial - 0.09) / 0.055, 2.0));
      float secondaryCollar = exp(-pow((axial - 0.25) / 0.065, 2.0)) * 0.72;
      float ringPulse = 1.0 + 0.08 * sin(uTime * 54.0 + axial * 18.0);
      float collarRadialBoost = (primaryCollar + secondaryCollar) * ringExpansion * 1.65 * ringPulse;

      vec3 displaced = position;
      displaced.xy *= 1.0 + collarRadialBoost * 0.52;
      displaced.xy += normal.xy * combinedWave;
      displaced.x += sin(phaseA * 0.65 + 1.3) * waveRamp * uIntensity * 0.06;
      displaced.y += cos(phaseA * 0.58) * waveRamp * uIntensity * 0.06;

      vWaveOffset = combinedWave;

      vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
      vViewNormal = normalize(normalMatrix * normal);
      vViewDir = normalize(-mvPosition.xyz);

      gl_Position = projectionMatrix * mvPosition;
      #include <logdepthbuf_vertex>
    }
  `,
  fragmentShader: `
    #include <common>
    #include <logdepthbuf_pars_fragment>
    varying vec2 vUv;
    varying vec3 vViewNormal;
    varying vec3 vViewDir;
    varying float vWaveOffset;

    uniform float uTime;
    uniform float uIntensity;
    uniform float uThrottle;
    uniform float uMach;
    uniform float uAbRingBrightness;
    uniform float uAbRingDiameterScale;
    uniform vec3 uCoreColor;
    uniform vec3 uHazeColor;

    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    float valueNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
    }

    float fbmHeat(vec2 p) {
      float v = 0.0;
      float amp = 0.55;
      for (int i = 0; i < 3; i++) {
        v += amp * valueNoise(p);
        p = p * 2.15 + vec2(11.3, 7.1);
        amp *= 0.5;
      }
      return v;
    }

    void main() {
      #include <logdepthbuf_fragment>
      float axial = clamp(vUv.x, 0.0, 1.0);
      float angle = vUv.y * 6.2831853;

      vec2 circ = vec2(cos(angle), sin(angle));
      float speed = 4.2 + uThrottle * 9.5 + uMach * 2.2;
      vec2 flowUv1 = vec2(axial * 7.5 - uTime * speed, circ.x * 1.6 + circ.y * 1.1);
      vec2 flowUv2 = vec2(axial * 13.0 - uTime * (speed * 1.38), circ.y * 2.1 - circ.x * 1.4);

      float n1 = fbmHeat(flowUv1);
      float n2 = fbmHeat(flowUv2 + vec2(n1 * 1.4, 0.0));

      float eps = 0.06;
      float nDx = fbmHeat(flowUv1 + vec2(eps, 0.0));
      float nDy = fbmHeat(flowUv1 + vec2(0.0, eps));
      float shimmerGrad = length(vec2(nDx - n1, nDy - n1)) / eps;
      float caustic = smoothstep(0.28, 1.15, shimmerGrad) * (0.45 + 0.55 * n2);

      float machMask = smoothstep(0.75, 1.15, uMach);
      float shockRipple = (0.5 + 0.5 * sin(axial * 36.0 - uTime * 18.0)) * machMask * (1.0 - axial) * 0.25;

      float ndotv = abs(dot(normalize(vViewNormal), normalize(vViewDir)));
      float edgeFade = pow(clamp(ndotv, 0.0, 1.0), 1.55);
      float axialFade = smoothstep(0.0, 0.12, axial) * pow(1.0 - smoothstep(0.18, 1.0, axial), 1.75);

      float throttleGate = step(0.8501, uThrottle);
      float throttleRingRatio = clamp((uThrottle - 0.85) / 0.15, 0.0, 1.0) * throttleGate;
      float ringBrightness = max(uAbRingBrightness * throttleGate, throttleRingRatio);
      float ringSpread = 0.015 + max(0.0, uAbRingDiameterScale - 1.0) * 0.032;
      float ringCenter1 = 0.082 + throttleRingRatio * 0.018;
      float ringCenter2 = 0.24 + throttleRingRatio * 0.03;
      float ringCenter3 = 0.40 + throttleRingRatio * 0.04;
      float ringWave1 = exp(-pow((axial - ringCenter1) / ringSpread, 2.0));
      float ringWave2 = exp(-pow((axial - ringCenter2) / (ringSpread * 1.18), 2.0)) * 0.78;
      float ringWave3 = exp(-pow((axial - ringCenter3) / (ringSpread * 1.35), 2.0)) * 0.45;
      float ringFlameFlicker = 0.85 + 0.15 * sin(uTime * 58.0 + circ.x * 5.0 + n1 * 4.0);
      float rimHalo = pow(clamp(1.0 - ndotv, 0.0, 1.0), 0.85);
      float abRingGlow = (ringWave1 + ringWave2 + ringWave3) * ringBrightness * ringFlameFlicker * (0.42 + 0.95 * rimHalo);

      vec3 thermalTint = mix(uCoreColor, uHazeColor, smoothstep(0.04, 0.45, axial));
      vec3 shimmerHighlight = vec3(1.0, 0.99, 0.96);
      vec3 abRingColor = mix(uCoreColor * 1.35, vec3(1.0, 0.96, 0.88), 0.72);
      vec3 finalColor = mix(thermalTint, shimmerHighlight, clamp(caustic * 0.8 + shockRipple, 0.0, 1.0));
      finalColor = mix(finalColor, abRingColor, clamp(abRingGlow * 1.3, 0.0, 1.0));
      finalColor += abRingColor * (abRingGlow * 0.85);

      float turbulenceField = 0.32 * n1 + 0.68 * caustic + shockRipple;
      float intensityGain = clamp(uIntensity, 0.0, 1.1);
      float hazeAlpha = axialFade * edgeFade * (0.10 + turbulenceField * 0.64) * intensityGain * 0.56;
      hazeAlpha += abs(vWaveOffset) * edgeFade * axialFade * 0.35;
      hazeAlpha = clamp(hazeAlpha, 0.0, 0.42);
      float ringAlpha = abRingGlow * (0.52 + 0.36 * ringBrightness);
      float alpha = clamp(hazeAlpha + ringAlpha, 0.0, 0.88);

      if (alpha < 0.004) discard;
      gl_FragColor = vec4(finalColor, alpha);
    }
  `,
};

export function createHeatDistortionMaterial(
  coreColorHex: string = '#fdba74',
  hazeColorHex: string = '#bae6fd'
): THREE.ShaderMaterial {
  const uniforms = THREE.UniformsUtils.clone(HeatDistortionShader.uniforms);
  uniforms.uCoreColor.value = new THREE.Color(coreColorHex);
  uniforms.uHazeColor.value = new THREE.Color(hazeColorHex);
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: HeatDistortionShader.vertexShader,
    fragmentShader: HeatDistortionShader.fragmentShader,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
  });
}

export function createRealisticExhaustSystem(
  parent: THREE.Group,
  specs: ExhaustNozzleSpec[],
  primaryColorHex: string = '#fb923c',
  diamondColorHex: string = '#bae6fd',
  nozzleAttachParents?: THREE.Object3D[]
): {
  flames: THREE.Mesh[];
  heatHazeMeshes: THREE.Mesh[];
  update: (
    throttle: number,
    mach: number,
    timeSec: number,
    airDensityRatio?: number,
    altitudeMeters?: number,
    groundClearance?: ExhaustGroundClearanceContext
  ) => void;
} {
  const isHypersonic = primaryColorHex.toLowerCase() === '#38bdf8';
  const plumeTex = getExhaustPlumeTexture(isHypersonic ? 'hypersonic' : 'afterburner');
  const crossFinTex = getExhaustCrossFinTexture(isHypersonic ? 'hypersonic' : 'afterburner');
  const flames: THREE.Mesh[] = [];
  const heatHazeMeshes: THREE.Mesh[] = [];

  interface NozzleRuntime {
    nozzleGroup: THREE.Group;
    attachTarget: THREE.Object3D;
    basePosition: THREE.Vector3;
    outerMesh: THREE.Mesh;
    outerMat: THREE.ShaderMaterial;
    midSheathMesh: THREE.Mesh;
    midSheathMat: THREE.MeshBasicMaterial;
    innerMesh: THREE.Mesh;
    innerMat: THREE.ShaderMaterial;
    crossFinMesh: THREE.Mesh;
    crossFinMat: THREE.MeshBasicMaterial;
    heatHazeMesh: THREE.Mesh;
    heatHazeMat: THREE.ShaderMaterial;
    glowDomeMat: THREE.MeshBasicMaterial;
    innerWallMat: THREE.MeshStandardMaterial;
    irisRing: THREE.Mesh;
    irisMat: THREE.MeshStandardMaterial;
    baseRadius: number;
    baseLength: number;
  }

  const runtimes: NozzleRuntime[] = [];

  // Volumetric closed-tip parabolic plume cones (outer, mid-sheath, incandescent core)
  const unitOuterPlumeGeo = buildVolumetricPlumeConeGeometry(1.0, 0.16, 24, 14);
  const unitMidPlumeGeo = buildVolumetricPlumeConeGeometry(0.76, 0.14, 20, 10);
  const unitInnerPlumeGeo = buildVolumetricPlumeConeGeometry(0.56, 0.10, 18, 10);
  const unitCrossFinGeo = buildCruciformFinGeometry();

  const unitHeatHazeGeo = new THREE.CylinderGeometry(1.06, 1.65, 1, 24, 20, true);
  unitHeatHazeGeo.translate(0, -0.5, 0);
  unitHeatHazeGeo.rotateX(-Math.PI / 2);
  unitHeatHazeGeo.computeVertexNormals();
  const hazeUvAttr = unitHeatHazeGeo.getAttribute('uv');
  for (let i = 0; i < hazeUvAttr.count; i++) {
    const v = hazeUvAttr.getY(i);
    hazeUvAttr.setXY(i, 1 - v, hazeUvAttr.getX(i));
  }
  hazeUvAttr.needsUpdate = true;

  specs.forEach((spec, idx) => {
    const nozzleGroup = new THREE.Group();
    nozzleGroup.name = `exhaust_nozzle_assembly_${idx}`;
    nozzleGroup.position.copy(spec.position);
    const attachTarget = nozzleAttachParents?.[idx] || parent;
    attachTarget.add(nozzleGroup);

    const nozzlePbr = getAircraftSurfacePbrMaps('titanium-nozzle');
    const shroudDepth = Math.max(0.28, spec.radius * 1.15);

    // Double-walled convergent-divergent nozzle: metallic outer shroud + glowing inner liner
    const outerWallPts = [
      new THREE.Vector2(spec.radius * 1.06, -shroudDepth),
      new THREE.Vector2(spec.radius * 1.02, -shroudDepth * 0.45),
      new THREE.Vector2(spec.radius * 0.93, 0.02),
    ];
    const outerWallGeo = new THREE.LatheGeometry(outerWallPts, 22);
    outerWallGeo.rotateX(Math.PI / 2);
    outerWallGeo.computeVertexNormals();

    const irisMat = new THREE.MeshStandardMaterial({
      color: '#283244',
      normalMap: nozzlePbr.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: nozzlePbr.roughnessMap,
      metalnessMap: nozzlePbr.metalnessMap,
      emissive: primaryColorHex,
      emissiveIntensity: 0.2,
      metalness: 0.96,
      roughness: 0.72,
      envMapIntensity: 1.75,
    });
    const outerWall = new THREE.Mesh(outerWallGeo, irisMat);
    outerWall.name = `exhaust_nozzle_outer_wall_${idx}`;
    outerWall.userData.disableSelfShadow = true;
    outerWall.castShadow = true;
    outerWall.receiveShadow = false;
    nozzleGroup.add(outerWall);

    const innerWallPts = [
      new THREE.Vector2(spec.radius * 0.84, -shroudDepth * 0.96),
      new THREE.Vector2(spec.radius * 0.76, -shroudDepth * 0.42),
      new THREE.Vector2(spec.radius * 0.89, 0.01),
    ];
    const innerWallGeo = new THREE.LatheGeometry(innerWallPts, 20);
    innerWallGeo.rotateX(Math.PI / 2);
    innerWallGeo.computeVertexNormals();

    const innerWallMat = new THREE.MeshStandardMaterial({
      color: '#1e2430',
      emissive: primaryColorHex,
      emissiveIntensity: 0.35,
      metalness: 0.78,
      roughness: 0.56,
      side: THREE.BackSide,
    });
    const innerWall = new THREE.Mesh(innerWallGeo, innerWallMat);
    innerWall.name = `exhaust_nozzle_inner_wall_${idx}`;
    innerWall.userData.noShadow = true;
    innerWall.castShadow = false;
    innerWall.receiveShadow = false;
    nozzleGroup.add(innerWall);

    // Turbine flameholder ring + radial strut crossbars inside liner for deep 3D rear/side read
    const irisRing = new THREE.Mesh(
      new THREE.TorusGeometry(spec.radius * 0.91, Math.max(0.032, spec.radius * 0.088), 10, 22),
      irisMat
    );
    irisRing.name = `exhaust_nozzle_lip_${idx}`;
    irisRing.position.set(0, 0, -0.015);
    irisRing.userData.disableSelfShadow = true;
    irisRing.castShadow = true;
    irisRing.receiveShadow = false;
    nozzleGroup.add(irisRing);

    const holderRing = new THREE.Mesh(
      new THREE.TorusGeometry(spec.radius * 0.54, Math.max(0.018, spec.radius * 0.042), 6, 16),
      innerWallMat
    );
    holderRing.position.set(0, 0, -shroudDepth * 0.62);
    holderRing.userData.noShadow = true;
    nozzleGroup.add(holderRing);

    const spokeGeo = new THREE.BoxGeometry(spec.radius * 1.48, Math.max(0.018, spec.radius * 0.045), 0.032);
    for (let s = 0; s < 3; s++) {
      const spoke = new THREE.Mesh(spokeGeo, innerWallMat);
      spoke.position.set(0, 0, -shroudDepth * 0.62);
      spoke.rotation.z = (s * Math.PI) / 3;
      spoke.userData.noShadow = true;
      nozzleGroup.add(spoke);
    }

    // 3D hemispherical core glow dome recessed inside the burner liner (replaces flat CircleGeometry)
    const glowDomeMat = applyLuminousExhaustBlending(
      new THREE.MeshBasicMaterial({
        color: isHypersonic ? '#e0f2fe' : '#ffedd5',
        transparent: true,
        opacity: 0.68,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    const glowDomeGeo = new THREE.SphereGeometry(
      spec.radius * 0.78,
      18,
      10,
      0,
      Math.PI * 2,
      0,
      Math.PI * 0.58
    );
    glowDomeGeo.rotateX(Math.PI / 2);
    glowDomeGeo.scale(1, 1, 0.55);
    const glowDome = new THREE.Mesh(glowDomeGeo, glowDomeMat);
    glowDome.name = `exhaust_core_dome_${idx}`;
    glowDome.position.set(0, 0, -shroudDepth * 0.34);
    glowDome.renderOrder = 6;
    glowDome.frustumCulled = false;
    glowDome.userData.noShadow = true;
    nozzleGroup.add(glowDome);

    const outerMat = createVolumetricPlumeMaterial({
      layer: 'outer',
      isHypersonic,
      primaryColorHex,
      diamondColorHex,
    });
    const outerMesh = new THREE.Mesh(unitOuterPlumeGeo, outerMat);
    outerMesh.name = `exhaust_plume_outer_${idx}`;
    outerMesh.scale.set(spec.radius, spec.radius, spec.length);
    outerMesh.renderOrder = 7;
    outerMesh.frustumCulled = false;
    outerMesh.userData.noShadow = true;
    nozzleGroup.add(outerMesh);
    flames.push(outerMesh);

    const midSheathMat = applyLuminousExhaustBlending(
      new THREE.MeshBasicMaterial({
        map: plumeTex,
        color: isHypersonic ? '#7dd3fc' : '#fb923c',
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    const midSheathMesh = new THREE.Mesh(unitMidPlumeGeo, midSheathMat);
    midSheathMesh.name = `exhaust_plume_mid_${idx}`;
    midSheathMesh.scale.set(spec.radius, spec.radius, spec.length * 0.86);
    midSheathMesh.renderOrder = 7;
    midSheathMesh.frustumCulled = false;
    midSheathMesh.userData.noShadow = true;
    nozzleGroup.add(midSheathMesh);

    const innerMat = createVolumetricPlumeMaterial({
      layer: 'inner',
      isHypersonic,
      primaryColorHex,
      diamondColorHex,
    });
    const innerMesh = new THREE.Mesh(unitInnerPlumeGeo, innerMat);
    innerMesh.name = `exhaust_plume_inner_${idx}`;
    innerMesh.scale.set(spec.radius * 0.92, spec.radius * 0.92, spec.length * 0.78);
    innerMesh.renderOrder = 8;
    innerMesh.frustumCulled = false;
    innerMesh.userData.noShadow = true;
    nozzleGroup.add(innerMesh);
    flames.push(innerMesh);

    // Intersecting 3-fin cruciform volumetric glow core (reads solid from side & belly angles)
    const crossFinMat = applyLuminousExhaustBlending(
      new THREE.MeshBasicMaterial({
        map: crossFinTex,
        color: isHypersonic ? '#e0f2fe' : '#fde68a',
        transparent: true,
        opacity: 0.58,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    const crossFinMesh = new THREE.Mesh(unitCrossFinGeo, crossFinMat);
    crossFinMesh.name = `exhaust_plume_cross_fins_${idx}`;
    crossFinMesh.scale.set(spec.radius, spec.radius, spec.length * 0.95);
    crossFinMesh.renderOrder = 8;
    crossFinMesh.frustumCulled = false;
    crossFinMesh.userData.noShadow = true;
    nozzleGroup.add(crossFinMesh);

    const heatHazeMat = createHeatDistortionMaterial(
      isHypersonic ? '#7dd3fc' : '#fdba74',
      isHypersonic ? '#e0f2fe' : '#bae6fd'
    );
    const heatHazeMesh = new THREE.Mesh(unitHeatHazeGeo, heatHazeMat);
    heatHazeMesh.name = 'exhaust_heat_haze';
    heatHazeMesh.renderOrder = 5;
    heatHazeMesh.frustumCulled = false;
    heatHazeMesh.userData.noShadow = true;
    heatHazeMesh.scale.set(spec.radius * 1.15, spec.radius * 1.15, spec.length * 1.5);
    nozzleGroup.add(heatHazeMesh);
    heatHazeMeshes.push(heatHazeMesh);

    // Lightweight metadata anchor for volumetric GLSL Mach shock-diamond shader (zero extra draw calls / zero facets)
    const diamondAnchor = new THREE.Group();
    diamondAnchor.name = `exhaust_mach_diamond_node_${idx}_0`;
    diamondAnchor.userData.shaderDriven = true;
    diamondAnchor.position.set(0, 0, spec.length * 0.16);
    nozzleGroup.add(diamondAnchor);

    runtimes.push({
      nozzleGroup,
      attachTarget,
      basePosition: spec.position.clone(),
      outerMesh,
      outerMat,
      midSheathMesh,
      midSheathMat,
      innerMesh,
      innerMat,
      crossFinMesh,
      crossFinMat,
      heatHazeMesh,
      heatHazeMat,
      glowDomeMat,
      innerWallMat,
      irisRing,
      irisMat,
      baseRadius: spec.radius,
      baseLength: spec.length,
    });
  });

  const avgZ = specs.length > 0 ? specs.reduce((s, x) => s + x.position.z, 0) / specs.length : 6.0;
  const abLight = new THREE.PointLight(primaryColorHex, 0, 14, 1.5);
  abLight.position.set(0, 0, avgZ + 0.6);
  parent.add(abLight);

  const vaporTex = getVaporConeTexture();
  const buildParabolicVaporBell = (frontRadius: number, rearRadius: number, length: number) => {
    const geo = new THREE.CylinderGeometry(frontRadius, rearRadius, length, 32, 8, true);
    const pAttr = geo.getAttribute('position');
    for (let i = 0; i < pAttr.count; i++) {
      const y = pAttr.getY(i);
      const t = 0.5 - y / length;
      const flare = 0.78 + 0.42 * Math.sin(t * Math.PI * 0.65);
      pAttr.setX(i, pAttr.getX(i) * flare);
      pAttr.setZ(i, pAttr.getZ(i) * flare);
    }
    geo.computeVertexNormals();
    geo.rotateX(-Math.PI / 2);
    return geo;
  };

  const mainVaporMat = new THREE.MeshBasicMaterial({
    map: vaporTex,
    color: '#f8fafc',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mainVaporMesh = new THREE.Mesh(buildParabolicVaporBell(0.45, 3.9, 3.6), mainVaporMat);
  mainVaporMesh.position.set(0, 0.12, avgZ * 0.05);
  mainVaporMesh.renderOrder = 6;
  mainVaporMesh.frustumCulled = false;
  mainVaporMesh.visible = false;
  parent.add(mainVaporMesh);

  const aftVaporMat = new THREE.MeshBasicMaterial({
    map: vaporTex,
    color: '#e2e8f0',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const aftVaporMesh = new THREE.Mesh(buildParabolicVaporBell(0.38, 2.35, 2.1), aftVaporMat);
  aftVaporMesh.position.set(0, 0.08, avgZ * 0.52);
  aftVaporMesh.renderOrder = 6;
  aftVaporMesh.frustumCulled = false;
  aftVaporMesh.visible = false;
  parent.add(aftVaporMesh);

  const shockDiscMat = applyLuminousExhaustBlending(
    new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const shockDiscMesh = new THREE.Mesh(new THREE.RingGeometry(0.9, 3.7, 32), shockDiscMat);
  shockDiscMesh.position.set(0, 0.12, avgZ * 0.08);
  shockDiscMesh.renderOrder = 6;
  shockDiscMesh.frustumCulled = false;
  shockDiscMesh.visible = false;
  parent.add(shockDiscMesh);

  let bounceLightEnabled = true;
  parent.userData.setExhaustBounceLightEnabled = (enabled: boolean) => {
    bounceLightEnabled = Boolean(enabled);
    if (!bounceLightEnabled) {
      abLight.intensity = 0;
    }
  };
  parent.userData.setExhaustDiamondCap = (_cap: number) => {
    // Volumetric GLSL shock diamonds run smoothly in fragment shader with zero extra draw calls
  };

  const _nozzlePosInGroup = new THREE.Vector3();
  const _plumeDirInGroup = new THREE.Vector3();
  const _deflectAxis = new THREE.Vector3(-1, 0, 0);
  const _deflectQuat = new THREE.Quaternion();
  const _invAttachQuat = new THREE.Quaternion();

  const update = (
    throttle: number,
    mach: number,
    timeSec: number,
    airDensityRatio: number = 1.0,
    altitudeMeters: number = 0,
    groundClearance?: ExhaustGroundClearanceContext
  ) => {
    const thr = Math.max(0, Math.min(1, throttle));
    const abFactor = Math.max(0, Math.min(1, (thr - 0.72) / 0.28));
    const abRing = computeAfterburnerRingParams(thr);
    const safeRho = Number.isFinite(airDensityRatio) ? Math.max(0, airDensityRatio) : 1.0;
    const altVacuum = Math.max(0, Math.min(1, (altitudeMeters - 16000) / 38000));
    const rhoVacuum = Math.max(0, Math.min(1, 1 - Math.sqrt(Math.min(1, safeRho / 0.14))));
    const vacuumExpansion = Math.max(altVacuum, rhoVacuum);
    // Prandtl-Glauert condensation clouds require atmospheric moisture & density (suppress > ~30 km near-vacuum)
    const vaporDensityFactor = Math.max(0, Math.min(1, (safeRho - 0.015) / 0.095));
    const heatDensityFactor = Math.max(0, Math.min(1, (safeRho - 0.003) / 0.035));
    const heatIntensity = computeHeatDistortionIntensity(thr, mach) * heatDensityFactor;
    const flickerA = 0.94 + 0.06 * Math.sin(timeSec * 52.0);
    const flickerB = 0.92 + 0.08 * Math.cos(timeSec * 37.0 + 1.1);
    const machStretch = isHypersonic
      ? 1.0 + Math.min(1.55, mach * 0.28)
      : 1.0 + Math.min(0.42, mach * 0.14);
    const vacuumPlumeFlare = 1.0 + vacuumExpansion * 0.36;

    abLight.intensity = bounceLightEnabled
      ? (abFactor * 4.4 + abRing.brightness * 2.2) * flickerA
      : 0;

    const transonicDist = Math.abs(mach - 1.005);
    if (transonicDist < 0.075 && vaporDensityFactor > 0.02) {
      const env = Math.pow(1 - transonicDist / 0.075, 1.35) * vaporDensityFactor;
      const pulse = 0.94 + 0.06 * Math.sin(timeSec * 44.0);
      const coneNarrow = mach > 1.0 ? Math.max(0.72, 1.0 - (mach - 1.0) * 3.4) : 1.0 + Math.max(0, 1.0 - mach) * 1.1;

      mainVaporMesh.visible = true;
      mainVaporMesh.rotation.z = timeSec * 1.4;
      mainVaporMesh.scale.set(
        (0.86 + env * 0.28) * coneNarrow * pulse,
        (0.86 + env * 0.28) * coneNarrow * pulse,
        0.92 + env * 0.36
      );
      mainVaporMat.opacity = env * 0.65 * pulse;

      const aftEnv = Math.max(0, 1 - Math.abs(mach - 1.01) / 0.048) * vaporDensityFactor;
      aftVaporMesh.visible = aftEnv > 0.03;
      aftVaporMesh.rotation.z = -timeSec * 1.9;
      aftVaporMesh.scale.set(
        (0.84 + aftEnv * 0.24) * coneNarrow,
        (0.84 + aftEnv * 0.24) * coneNarrow,
        0.88 + aftEnv * 0.28
      );
      aftVaporMat.opacity = aftEnv * 0.44 * pulse;

      const discEnv = Math.max(0, 1 - Math.abs(mach - 1.0) / 0.028) * vaporDensityFactor;
      shockDiscMesh.visible = discEnv > 0.05;
      shockDiscMesh.scale.setScalar((0.88 + discEnv * 0.36) * coneNarrow);
      shockDiscMat.opacity = discEnv * 0.24 * pulse;
    } else {
      mainVaporMesh.visible = false;
      aftVaporMesh.visible = false;
      shockDiscMesh.visible = false;
      mainVaporMat.opacity = 0;
      aftVaporMat.opacity = 0;
      shockDiscMat.opacity = 0;
    }

    for (const rt of runtimes) {
      const rawPlumeLen =
        rt.baseLength *
        (0.14 + thr * 0.54 + abFactor * 0.68) *
        machStretch *
        (1.0 + vacuumExpansion * 0.18) *
        flickerA;
      const plumeRad =
        rt.baseRadius * (0.62 + thr * 0.26 + abFactor * 0.22) * vacuumPlumeFlare * flickerB;

      let plumeLengthScale = 1.0;
      if (groundClearance) {
        if (rt.attachTarget !== parent) {
          _nozzlePosInGroup
            .copy(rt.basePosition)
            .applyQuaternion(rt.attachTarget.quaternion)
            .add(rt.attachTarget.position);
          _plumeDirInGroup.set(0, 0, 1).applyQuaternion(rt.attachTarget.quaternion).normalize();
        } else {
          _nozzlePosInGroup.copy(rt.basePosition);
          _plumeDirInGroup.set(0, 0, 1);
        }
        const deflection = computeTerrainPlumeDeflection(
          _nozzlePosInGroup,
          _plumeDirInGroup,
          rawPlumeLen,
          plumeRad,
          groundClearance,
          _deflectAxis
        );
        plumeLengthScale = deflection.lengthScale;
        if (deflection.deflectAngleRad > 1e-4) {
          _deflectQuat.setFromAxisAngle(_deflectAxis, deflection.deflectAngleRad);
          if (rt.attachTarget !== parent) {
            _invAttachQuat.copy(rt.attachTarget.quaternion).invert();
            rt.nozzleGroup.quaternion
              .copy(_invAttachQuat)
              .multiply(_deflectQuat)
              .multiply(rt.attachTarget.quaternion);
          } else {
            rt.nozzleGroup.quaternion.copy(_deflectQuat);
          }
        } else {
          rt.nozzleGroup.quaternion.identity();
        }
      } else {
        rt.nozzleGroup.quaternion.identity();
      }

      const plumeLen = rawPlumeLen * plumeLengthScale;

      rt.outerMesh.visible = thr > 0.03;
      rt.midSheathMesh.visible = thr > 0.06;
      rt.innerMesh.visible = thr > 0.08;
      rt.crossFinMesh.visible = thr > 0.05;

      const plumeParams = computeVolumetricPlumeParams(thr, mach, altitudeMeters, safeRho);
      const shaderRad = plumeRad * Math.min(1.32, plumeParams.expansionScale * 0.92);

      rt.outerMesh.scale.set(shaderRad * 1.06, shaderRad * 1.06, plumeLen * 1.04);
      rt.outerMat.uniforms.uTime.value = timeSec;
      rt.outerMat.uniforms.uThrottle.value = thr;
      rt.outerMat.uniforms.uAbFactor.value = plumeParams.abFactor;
      rt.outerMat.uniforms.uDiamondFreq.value = plumeParams.diamondFreq;
      rt.outerMat.uniforms.uDiamondIntensity.value = plumeParams.diamondIntensity;
      rt.outerMat.uniforms.uOpacity.value = plumeParams.opacity * 0.88;

      rt.midSheathMesh.scale.set(plumeRad * 0.9, plumeRad * 0.9, plumeLen * 0.78);
      rt.midSheathMesh.rotation.z = timeSec * 1.6;
      rt.midSheathMat.opacity = Math.min(0.28, 0.04 + thr * 0.10 + abFactor * 0.14) * (1.0 - vacuumExpansion * 0.18);

      rt.innerMesh.scale.set(shaderRad * 0.88, shaderRad * 0.88, plumeLen * 0.86);
      rt.innerMat.uniforms.uTime.value = timeSec;
      rt.innerMat.uniforms.uThrottle.value = thr;
      rt.innerMat.uniforms.uAbFactor.value = plumeParams.abFactor;
      rt.innerMat.uniforms.uDiamondFreq.value = plumeParams.diamondFreq;
      rt.innerMat.uniforms.uDiamondIntensity.value = plumeParams.diamondIntensity;
      rt.innerMat.uniforms.uOpacity.value = Math.min(1.0, plumeParams.opacity * 1.12);

      rt.crossFinMesh.scale.set(plumeRad * 0.88, plumeRad * 0.88, plumeLen * 0.82);
      rt.crossFinMesh.rotation.z = Math.sin(timeSec * 29.0) * 0.08 + timeSec * 0.65;
      rt.crossFinMat.opacity = Math.min(0.26, 0.03 + thr * 0.09 + abFactor * 0.14) * (1.0 - vacuumExpansion * 0.14);

      const hazeLen = rt.baseLength * (0.65 + thr * 0.95 + abFactor * 0.85) * machStretch * plumeLengthScale;
      const hazeRad = rt.baseRadius * (0.98 + thr * 0.42 + abFactor * 0.32) * abRing.diameterScale;
      rt.heatHazeMesh.visible = heatIntensity > 0.02;
      rt.heatHazeMesh.scale.set(hazeRad, hazeRad, hazeLen);
      rt.heatHazeMat.uniforms.uTime.value = timeSec;
      rt.heatHazeMat.uniforms.uIntensity.value = heatIntensity;
      rt.heatHazeMat.uniforms.uThrottle.value = thr;
      rt.heatHazeMat.uniforms.uMach.value = mach;
      rt.heatHazeMat.uniforms.uAbRingBrightness.value = abRing.brightness;
      rt.heatHazeMat.uniforms.uAbRingDiameterScale.value = abRing.diameterScale;

      rt.glowDomeMat.opacity = 0.22 + thr * 0.42 + abFactor * 0.36;
      const irisScale = 0.78 + thr * 0.22 + abFactor * 0.18;
      rt.irisRing.scale.set(irisScale, irisScale, 1);
      const thermalEmissive = computeNozzleThermalEmissive(thr, isHypersonic);
      rt.irisMat.emissive.set(thermalEmissive.colorHex);
      rt.irisMat.emissiveIntensity = thermalEmissive.intensity;
      rt.innerWallMat.emissive.set(thermalEmissive.colorHex);
      rt.innerWallMat.emissiveIntensity = thermalEmissive.intensity * 1.45 + 0.12;
    }
  };

  return { flames, heatHazeMeshes, update };
}

export interface LandingGearBuildOptions {
  mainHipXRatio?: number;
  mainFoldInwardRad?: number;
}

export function createAnimatedLandingGear(
  groundContactY = -2.0,
  noseZ = -3.9,
  mainZ = 1.25,
  trackX = 1.35,
  hipY = -0.32,
  options?: LandingGearBuildOptions
): {
  gearGroup: THREE.Group;
  update: (
    progress: number,
    wheelSpinDeltaRad: number,
    groundCompression?: number,
    steerAngleRad?: number,
    noseCompression?: number
  ) => void;
} {
  const gearGroup = new THREE.Group();
  gearGroup.name = 'landing_gear';

  const strutPbr = getAircraftSurfacePbrMaps('landing-strut');
  const tirePbr = getAircraftSurfacePbrMaps('tire-tread');

  const strutMat = getCachedPbrMaterial('gear_strut_pbr', () => new THREE.MeshStandardMaterial({
    color: '#e2e8f0',
    normalMap: strutPbr.normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    bumpMap: strutPbr.bumpMap,
    bumpScale: 0.012,
    roughnessMap: strutPbr.roughnessMap,
    metalnessMap: strutPbr.metalnessMap,
    metalness: 0.85,
    roughness: 0.68,
    envMapIntensity: 1.32,
  }));
  const pistonMat = getCachedPbrMaterial('gear_piston_pbr', () => new THREE.MeshStandardMaterial({
    color: '#f8fafc',
    metalness: 0.96,
    roughness: 0.09,
    envMapIntensity: 1.75,
  }));
  const collarMat = getCachedPbrMaterial('gear_collar_pbr', () => new THREE.MeshStandardMaterial({
    color: '#334155',
    normalMap: strutPbr.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    metalness: 0.78,
    roughness: 0.34,
    envMapIntensity: 1.35,
  }));
  const doorMat = getCachedPbrMaterial('gear_door_pbr', () => new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    normalMap: strutPbr.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: strutPbr.roughnessMap,
    metalness: 0.48,
    roughness: 0.58,
    side: THREE.DoubleSide,
  }));
  const doorInnerMat = getCachedPbrMaterial('gear_door_inner_pbr', () => new THREE.MeshStandardMaterial({
    color: '#f1f5f9',
    metalness: 0.22,
    roughness: 0.52,
  }));
  const tireMat = getCachedPbrMaterial('gear_tire_pbr', () => new THREE.MeshStandardMaterial({
    map: getTireTreadTexture(),
    normalMap: tirePbr.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    bumpMap: tirePbr.bumpMap,
    bumpScale: 0.02,
    roughnessMap: tirePbr.roughnessMap,
    metalnessMap: tirePbr.metalnessMap,
    color: '#ffffff',
    metalness: 1.0,
    roughness: 1.0,
    envMapIntensity: 0.75,
  }));
  const hubMat = getCachedPbrMaterial('gear_hub_pbr', () => new THREE.MeshStandardMaterial({
    color: '#e2e8f0',
    normalMap: strutPbr.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    metalness: 0.84,
    roughness: 0.24,
    envMapIntensity: 1.45,
  }));
  const baseBrakeDiscMat = getCachedPbrMaterial('gear_brake_disc_pbr', () => new THREE.MeshStandardMaterial({
    color: '#475569',
    normalMap: strutPbr.normalMap,
    normalScale: new THREE.Vector2(0.6, 0.6),
    metalness: 0.86,
    roughness: 0.34,
  }));
  // Clone per landing-gear assembly so brake disc thermal glow is independent per aircraft
  const brakeDiscMat = baseBrakeDiscMat.clone();
  const caliperMat = getCachedPbrMaterial('gear_caliper_pbr', () => new THREE.MeshStandardMaterial({
    color: '#b91c1c',
    metalness: 0.45,
    roughness: 0.34,
  }));
  const lightMat = new THREE.MeshBasicMaterial({ color: '#fef9c3' });
  const beamMat = new THREE.MeshBasicMaterial({
    color: '#fef08a',
    transparent: true,
    opacity: 0.14,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const drop = Math.max(0.5, Math.abs(groundContactY - hipY));
  const noseWheelRadius = drop * 0.148;
  const mainWheelRadius = drop * 0.198;
  const noseAxleDrop = drop - noseWheelRadius;
  const mainAxleDrop = drop - mainWheelRadius;
  const maxOleoTravel = drop * 0.15;
  const spinningWheels: THREE.Group[] = [];

  const buildWheel = (radius: number, width: number, withBrake: boolean): THREE.Group => {
    const wGroup = new THREE.Group();
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 20), tireMat);
    tire.rotation.z = Math.PI / 2;
    tire.castShadow = true;
    tire.receiveShadow = false;
    tire.userData.disableSelfShadow = true;

    for (const sideSign of [-1, 1]) {
      const shoulder = new THREE.Mesh(
        new THREE.TorusGeometry(radius * 0.82, radius * 0.18, 8, 18),
        tireMat
      );
      shoulder.rotation.y = Math.PI / 2;
      shoulder.position.x = sideSign * (width * 0.42);
      wGroup.add(shoulder);
    }

    const hub = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, width + 0.02, 14), hubMat);
    hub.rotation.z = Math.PI / 2;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.22, radius * 0.25, width + 0.04, 10), collarMat);
    cap.rotation.z = Math.PI / 2;
    wGroup.add(tire, hub, cap);

    for (let s = 0; s < 5; s++) {
      const ang = (s / 5) * Math.PI * 2;
      const lug = new THREE.Mesh(new THREE.BoxGeometry(width + 0.03, radius * 0.34, radius * 0.09), collarMat);
      lug.position.set(0, Math.cos(ang) * radius * 0.36, Math.sin(ang) * radius * 0.36);
      lug.rotation.x = ang;
      wGroup.add(lug);
    }
    for (let b = 0; b < 8; b++) {
      const ang = (b / 8) * Math.PI * 2;
      const bolt = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.035, radius * 0.035, width + 0.045, 6), pistonMat);
      bolt.rotation.z = Math.PI / 2;
      bolt.position.set(0, Math.cos(ang) * radius * 0.48, Math.sin(ang) * radius * 0.48);
      wGroup.add(bolt);
    }

    if (withBrake) {
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.5, radius * 0.5, 0.03, 14), brakeDiscMat);
      disc.name = 'gear_brake_disc';
      disc.rotation.z = Math.PI / 2;
      disc.position.x = -width * 0.52;
      wGroup.add(disc);
    }

    spinningWheels.push(wGroup);
    return wGroup;
  };

  const noseGearUnit = new THREE.Group();
  noseGearUnit.name = 'landing_gear_nose';
  gearGroup.add(noseGearUnit);

  const bayMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.9, metalness: 0.2 });
  const noseBayHousing = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, drop * 0.78), bayMat);
  noseBayHousing.position.set(0, hipY + 0.04, noseZ + drop * 0.39);
  noseGearUnit.add(noseBayHousing);
  // Internal wheel-well structural ribs
  for (const ribOffset of [-0.28, 0, 0.28]) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.045, 0.035), collarMat);
    rib.position.set(0, hipY + 0.02, noseZ + drop * 0.39 + ribOffset);
    noseGearUnit.add(rib);
  }

  const nosePivot = new THREE.Group();
  nosePivot.name = 'nose_gear_pivot';
  nosePivot.position.set(0, hipY, noseZ);
  noseGearUnit.add(nosePivot);

  const noseUpperLen = noseAxleDrop * 0.6;
  const noseUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.062, noseUpperLen, 12), strutMat);
  noseUpper.position.set(0, -noseUpperLen * 0.5, 0);
  noseUpper.castShadow = true;
  noseUpper.receiveShadow = false;
  noseUpper.userData.disableSelfShadow = true;
  const noseCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.085, 12), collarMat);
  noseCollar.position.set(0, -noseUpperLen * 0.96, 0);

  // Hydraulic steering collar & drag actuator
  const noseSteerActuator = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.24, 8), pistonMat);
  noseSteerActuator.rotation.z = Math.PI / 2;
  noseSteerActuator.position.set(0.06, -noseUpperLen * 0.88, -0.08);

  const noseActuator = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, noseUpperLen * 0.65, 8), pistonMat);
  noseActuator.position.set(0, -noseUpperLen * 0.35, 0.16);
  noseActuator.rotation.x = 0.58;

  const nosePistonSlide = new THREE.Group();
  nosePistonSlide.name = 'nose_oleo_piston';
  nosePistonSlide.position.set(0, 0, 0);
  nosePivot.add(noseUpper, noseCollar, noseSteerActuator, noseActuator, nosePistonSlide);

  const noseSteerFork = new THREE.Group();
  noseSteerFork.name = 'nose_gear_steer_fork';
  noseSteerFork.position.set(0, -noseAxleDrop, 0);
  nosePistonSlide.add(noseSteerFork);

  const noseLowerLen = noseAxleDrop * 0.52;
  const noseLower = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, noseLowerLen, 12), pistonMat);
  noseLower.position.set(0, noseLowerLen * 0.48, 0);
  noseLower.castShadow = true;
  noseLower.receiveShadow = false;
  noseLower.userData.disableSelfShadow = true;

  const forkArmL = new THREE.Mesh(new THREE.BoxGeometry(0.035, noseWheelRadius * 1.15, 0.08), strutMat);
  forkArmL.position.set(-drop * 0.08, noseWheelRadius * 0.42, 0);
  const forkArmR = forkArmL.clone();
  forkArmR.position.x = drop * 0.08;
  const noseAxle = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, drop * 0.2, 8), collarMat);
  noseAxle.rotation.z = Math.PI / 2;

  const noseLampHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.056, 0.09, 10), collarMat);
  noseLampHousing.rotation.x = Math.PI / 2;
  noseLampHousing.position.set(0, noseAxleDrop * 0.36, -0.09);
  const noseLamp = new THREE.Mesh(new THREE.CircleGeometry(0.056, 12), lightMat);
  noseLamp.position.set(0, noseAxleDrop * 0.36, -0.138);
  noseLamp.rotation.y = Math.PI;
  noseLamp.userData.noShadow = true;

  const lightConeGeo = new THREE.ConeGeometry(1.5, 9.5, 16, 1, true);
  lightConeGeo.translate(0, -4.75, 0);
  lightConeGeo.rotateX(Math.PI / 2);
  const noseLightBeam = new THREE.Mesh(lightConeGeo, beamMat);
  noseLightBeam.name = 'aircraft_landing_light_cone_nose';
  noseLightBeam.position.set(0, noseAxleDrop * 0.36, -0.15);
  noseLightBeam.rotation.x = -0.14;
  noseLightBeam.castShadow = false;
  noseLightBeam.receiveShadow = false;
  noseLightBeam.renderOrder = 4;
  noseLightBeam.userData.noShadow = true;

  const noseWheel = buildWheel(noseWheelRadius, drop * 0.11, false);
  noseWheel.name = 'nose_wheel_tire';
  noseSteerFork.add(noseLower, forkArmL, forkArmR, noseAxle, noseLampHousing, noseLamp, noseLightBeam, noseWheel);

  const scissorArmLen = noseAxleDrop * 0.22;
  const noseScissorTop = new THREE.Group();
  noseScissorTop.position.set(0, -noseUpperLen * 0.88, 0.075);
  const noseScissorTopBar = new THREE.Mesh(new THREE.BoxGeometry(0.036, scissorArmLen, 0.036), strutMat);
  noseScissorTopBar.position.set(0, -scissorArmLen * 0.5, 0);
  noseScissorTop.add(noseScissorTopBar);

  const noseScissorBot = new THREE.Group();
  noseScissorBot.position.set(0, -noseAxleDrop + noseLowerLen * 0.32, 0.075);
  const noseScissorBotBar = new THREE.Mesh(new THREE.BoxGeometry(0.032, scissorArmLen, 0.032), strutMat);
  noseScissorBotBar.position.set(0, scissorArmLen * 0.5, 0);
  noseScissorBot.add(noseScissorBotBar);
  nosePivot.add(noseScissorTop);
  nosePistonSlide.add(noseScissorBot);

  // Nose Sequential Bay Doors (open first -> strut swings aft into bay -> close cleanly once locked down)
  const noseDoorL = new THREE.Group();
  noseDoorL.name = 'nose_bay_door_seq_left';
  noseDoorL.position.set(-0.21, hipY + 0.015, noseZ + drop * 0.42);
  const noseDoorLMesh = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.028, drop * 0.62), doorMat);
  noseDoorLMesh.position.set(0.10, 0, 0);
  const noseDoorLInner = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.014, drop * 0.56), doorInnerMat);
  noseDoorLInner.position.set(0.10, 0.016, 0);
  noseDoorL.add(noseDoorLMesh, noseDoorLInner);

  const noseDoorR = new THREE.Group();
  noseDoorR.name = 'nose_bay_door_seq_right';
  noseDoorR.position.set(0.21, hipY + 0.015, noseZ + drop * 0.42);
  const noseDoorRMesh = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.028, drop * 0.62), doorMat);
  noseDoorRMesh.position.set(-0.10, 0, 0);
  const noseDoorRInner = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.014, drop * 0.56), doorInnerMat);
  noseDoorRInner.position.set(-0.10, 0.016, 0);
  noseDoorR.add(noseDoorRMesh, noseDoorRInner);

  // Forward strut collar door (remains open alongside nose gear leg)
  const noseCollarDoor = new THREE.Group();
  noseCollarDoor.name = 'nose_strut_collar_door';
  noseCollarDoor.position.set(-0.20, hipY + 0.015, noseZ + 0.02);
  const noseCollarDoorMesh = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.028, drop * 0.22), doorMat);
  noseCollarDoorMesh.position.set(0.18, 0, 0);
  noseCollarDoor.add(noseCollarDoorMesh);

  noseGearUnit.add(noseDoorL, noseDoorR, noseCollarDoor);

  interface MainGearAssembly {
    side: number;
    pivot: THREE.Group;
    pistonSlide: THREE.Group;
    wheelStowPivot: THREE.Group;
    scissorTop: THREE.Group;
    scissorBot: THREE.Group;
    seqBayDoor: THREE.Group;
    strutDoor: THREE.Group;
    strutAngleZ: number;
  }
  const mainAssemblies: MainGearAssembly[] = [];

  const mainHipXRatio = THREE.MathUtils.clamp(options?.mainHipXRatio ?? 0.34, 0.2, 0.96);
  const mainFoldInwardRad = options?.mainFoldInwardRad ?? 0.14;

  for (const side of [-1, 1]) {
    const hipX = side * trackX * mainHipXRatio;
    const footX = side * trackX * (1 - mainHipXRatio);
    const strutLen = Math.hypot(footX, mainAxleDrop);
    const strutAngleZ = Math.atan2(footX, mainAxleDrop);

    const mainGearUnit = new THREE.Group();
    mainGearUnit.name = side < 0 ? 'landing_gear_l' : 'landing_gear_r';
    gearGroup.add(mainGearUnit);

    const pivot = new THREE.Group();
    pivot.name = side < 0 ? 'main_gear_pivot_left' : 'main_gear_pivot_right';
    pivot.rotation.order = 'XZY';
    pivot.position.set(hipX, hipY, mainZ);
    mainGearUnit.add(pivot);

    const mainUpperLen = strutLen * 0.64;
    const mainUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.074, mainUpperLen, 12), strutMat);
    mainUpper.position.set((footX * mainUpperLen * 0.5) / strutLen, (-mainAxleDrop * mainUpperLen * 0.5) / strutLen, 0);
    mainUpper.rotation.z = strutAngleZ;
    mainUpper.castShadow = true;
    mainUpper.receiveShadow = false;
    mainUpper.userData.disableSelfShadow = true;

    const mainCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.098, 0.098, 0.085, 12), collarMat);
    mainCollar.position.set((footX * mainUpperLen * 0.96) / strutLen, (-mainAxleDrop * mainUpperLen * 0.96) / strutLen, 0);
    mainCollar.rotation.z = strutAngleZ;

    const dragBrace = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, mainAxleDrop * 0.66, 8), pistonMat);
    dragBrace.position.set(footX * 0.32, -mainAxleDrop * 0.34, -0.22);
    dragBrace.rotation.x = 0.5;
    dragBrace.rotation.z = strutAngleZ * 0.62;

    const pistonSlide = new THREE.Group();
    pistonSlide.name = side < 0 ? 'main_gear_piston_left' : 'main_gear_piston_right';
    const mainLowerLen = strutLen * 0.52;
    const mainLower = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.052, mainLowerLen, 12), pistonMat);
    mainLower.position.set(
      footX * (1 - (mainLowerLen * 0.5) / strutLen),
      -mainAxleDrop * (1 - (mainLowerLen * 0.5) / strutLen),
      0
    );
    mainLower.rotation.z = strutAngleZ;
    mainLower.castShadow = true;
    mainLower.receiveShadow = false;
    mainLower.userData.disableSelfShadow = true;

    // Axle twist pivot rotates tire flat horizontally (90 deg) when stowing inside thin fuselage bays
    const wheelStowPivot = new THREE.Group();
    wheelStowPivot.position.set(footX, -mainAxleDrop, 0);

    const mainWheel = buildWheel(mainWheelRadius, drop * 0.145, true);
    mainWheel.name = side < 0 ? 'main_wheel_tire_left' : 'main_wheel_tire_right';

    const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.06, mainWheelRadius * 0.5, mainWheelRadius * 0.38), caliperMat);
    caliper.position.set(-side * drop * 0.08, mainWheelRadius * 0.25, -mainWheelRadius * 0.25);
    wheelStowPivot.add(mainWheel, caliper);

    const brakeHydLine = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, mainLowerLen * 0.88, 6), collarMat);
    brakeHydLine.position.set(
      footX * (1 - (mainLowerLen * 0.45) / strutLen) - side * 0.055,
      -mainAxleDrop * (1 - (mainLowerLen * 0.45) / strutLen),
      -0.06
    );
    brakeHydLine.rotation.z = strutAngleZ;

    pistonSlide.add(mainLower, wheelStowPivot, brakeHydLine);

    const mScissorLen = drop * 0.2;
    const scissorTop = new THREE.Group();
    scissorTop.position.set((footX * mainUpperLen * 0.9) / strutLen, (-mainAxleDrop * mainUpperLen * 0.9) / strutLen, 0.09);
    const scissorTopBar = new THREE.Mesh(new THREE.BoxGeometry(0.04, mScissorLen, 0.04), strutMat);
    scissorTopBar.position.set(0, -mScissorLen * 0.5, 0);
    scissorTop.add(scissorTopBar);

    const scissorBot = new THREE.Group();
    scissorBot.position.set(footX * 0.86, -mainAxleDrop * 0.86, 0.09);
    const scissorBotBar = new THREE.Mesh(new THREE.BoxGeometry(0.036, mScissorLen, 0.036), strutMat);
    scissorBotBar.position.set(0, mScissorLen * 0.5, 0);
    scissorBot.add(scissorBotBar);
    pistonSlide.add(scissorBot);

    pivot.add(mainUpper, mainCollar, dragBrace, scissorTop, pistonSlide);

    const bayCenterX = side * trackX * Math.max(0.24, mainHipXRatio - mainFoldInwardRad * 0.35);
    const bayWidth = Math.max(0.38, trackX * 0.32);
    const mainBay = new THREE.Mesh(new THREE.BoxGeometry(bayWidth, 0.075, drop * 0.74), bayMat);
    mainBay.position.set(bayCenterX, hipY + 0.038, mainZ - drop * 0.36);
    mainGearUnit.add(mainBay);

    // Inner wheel-well bay door (sequential: opens before gear swings, closes once gear locks down!)
    const seqDoorW = bayWidth * 0.72;
    const seqBayDoorPivot = new THREE.Group();
    seqBayDoorPivot.name = side < 0 ? 'main_bay_door_seq_left' : 'main_bay_door_seq_right';
    seqBayDoorPivot.position.set(bayCenterX - side * bayWidth * 0.44, hipY + 0.015, mainZ - drop * 0.40);
    const seqDoorMesh = new THREE.Mesh(new THREE.BoxGeometry(seqDoorW, 0.028, drop * 0.56), doorMat);
    seqDoorMesh.position.set(side * seqDoorW * 0.5, 0, 0);
    const seqDoorInner = new THREE.Mesh(new THREE.BoxGeometry(seqDoorW * 0.82, 0.014, drop * 0.50), doorInnerMat);
    seqDoorInner.position.set(side * seqDoorW * 0.5, 0.016, 0);
    seqBayDoorPivot.add(seqDoorMesh, seqDoorInner);
    mainGearUnit.add(seqBayDoorPivot);

    // Outer strut fairing door (stays open alongside extended main strut)
    const strutDoorW = Math.max(0.24, bayWidth * 0.52);
    const strutDoorPivot = new THREE.Group();
    strutDoorPivot.name = side < 0 ? 'main_strut_door_left' : 'main_strut_door_right';
    strutDoorPivot.position.set(bayCenterX + side * bayWidth * 0.38, hipY + 0.015, mainZ - drop * 0.12);
    const doorMesh = new THREE.Mesh(new THREE.BoxGeometry(strutDoorW, 0.030, drop * 0.36), doorMat);
    doorMesh.position.set(-side * strutDoorW * 0.5, 0, 0);
    const doorInner = new THREE.Mesh(new THREE.BoxGeometry(strutDoorW * 0.8, 0.014, drop * 0.30), doorInnerMat);
    doorInner.position.set(-side * strutDoorW * 0.5, 0.016, 0);
    const doorPushrod = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, drop * 0.16, 6), pistonMat);
    doorPushrod.position.set(-side * strutDoorW * 0.35, 0.06, -drop * 0.10);
    doorPushrod.rotation.z = side * 0.65;
    strutDoorPivot.add(doorMesh, doorInner, doorPushrod);
    mainGearUnit.add(strutDoorPivot);

    mainAssemblies.push({
      side,
      pivot,
      pistonSlide,
      wheelStowPivot,
      scissorTop,
      scissorBot,
      seqBayDoor: seqBayDoorPivot,
      strutDoor: strutDoorPivot,
      strutAngleZ,
    });
  }

  const smoothstep01 = (v: number) => {
    const c = Math.max(0, Math.min(1, v));
    return c * c * (3 - 2 * c);
  };

  const brakeHotCherry = new THREE.Color('#7f1d1d');
  const brakeHotOrange = new THREE.Color('#ff4500');

  const update = (
    progress: number,
    wheelSpinDeltaRad: number,
    groundCompression: number = 0,
    steerAngleRad: number = 0,
    noseCompression?: number,
    brakeTempRatio: number = 0
  ) => {
    const p = Math.max(0, Math.min(1, progress));
    gearGroup.visible = p > 0.015;
    if (!gearGroup.visible) return;

    const brakeGlow = THREE.MathUtils.clamp(brakeTempRatio, 0, 1);
    if (brakeGlow > 0.03) {
      brakeDiscMat.emissive.copy(brakeHotCherry).lerp(brakeHotOrange, Math.min(1, brakeGlow * 1.15));
      brakeDiscMat.emissiveIntensity = Math.pow(brakeGlow, 1.25) * 2.45;
    } else {
      brakeDiscMat.emissive.setHex(0x000000);
      brakeDiscMat.emissiveIntensity = 0;
    }

    const seqDoorOpen = computeSequentialGearDoorFraction(p);
    const collarDoorOpen = computeGearDoorOpenFraction(p);
    // Strict sequencing: bay doors finish opening at 0.24 BEFORE struts exit; struts lock by 0.78 BEFORE inner doors close
    const noseExt = smoothstep01((p - 0.24) / 0.52);
    const mainExt = smoothstep01((p - 0.24) / 0.54);

    const mainComp = p > 0.85 ? Math.max(0, Math.min(1, groundCompression)) : 0;
    const noseComp = p > 0.85 ? Math.max(0, Math.min(1, noseCompression ?? groundCompression)) : 0;

    const mainStroke = mainComp * maxOleoTravel;
    const noseStroke = noseComp * maxOleoTravel;
    const mainRetractTuck = (1 - mainExt) * maxOleoTravel * 1.45;
    const noseRetractTuck = (1 - noseExt) * maxOleoTravel * 1.42;
    const effMainStroke = Math.max(mainStroke, mainRetractTuck);
    const effNoseStroke = Math.max(noseStroke, noseRetractTuck);
    const mainScissorAngle = 0.38 + mainComp * 0.58;
    const noseScissorAngle = 0.38 + noseComp * 0.58;

    // Nose gear swings AFT (+Z) cleanly into fuselage wheel well behind doors (never forward out thin radomes)
    nosePivot.rotation.x = -(1 - noseExt) * (Math.PI * 0.502);
    nosePistonSlide.position.y = effNoseStroke;
    noseSteerFork.rotation.y = p > 0.8 ? THREE.MathUtils.clamp(steerAngleRad, -0.65, 0.65) : 0;
    noseScissorTop.rotation.x = noseScissorAngle;
    noseScissorBot.rotation.x = -noseScissorAngle;
    noseLightBeam.visible = p > 0.72;
    noseDoorL.rotation.z = -seqDoorOpen * Math.PI * 0.54;
    noseDoorR.rotation.z = seqDoorOpen * Math.PI * 0.54;
    noseCollarDoor.rotation.z = -collarDoorOpen * Math.PI * 0.52;

    for (const m of mainAssemblies) {
      // Fold splayed strut inward past vertical toward bay centerline, then swing FORWARD (-Z) while twisting tire flat horizontally
      m.pivot.rotation.z = -m.side * (1 - mainExt) * (Math.abs(m.strutAngleZ) + mainFoldInwardRad);
      m.pivot.rotation.x = (1 - mainExt) * (Math.PI * 0.505);
      m.wheelStowPivot.rotation.y = m.side * (1 - mainExt) * (Math.PI * 0.48);
      m.pistonSlide.position.set(
        -Math.sin(m.strutAngleZ) * effMainStroke * 0.55,
        Math.cos(m.strutAngleZ) * effMainStroke,
        0
      );
      m.scissorTop.rotation.x = mainScissorAngle;
      m.scissorBot.rotation.x = -mainScissorAngle;
      m.seqBayDoor.rotation.z = -m.side * seqDoorOpen * Math.PI * 0.54;
      m.strutDoor.rotation.z = m.side * collarDoorOpen * Math.PI * 0.54;
    }

    if (wheelSpinDeltaRad !== 0) {
      for (const w of spinningWheels) {
        w.rotation.x -= wheelSpinDeltaRad;
      }
    }
  };

  // Prevent thin bay doors, internal wheel-well boxes, bolts, and additive cones from casting stray dark shadow blocks
  gearGroup.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.userData.noShadow) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      return;
    }
    if (obj.userData.disableSelfShadow) {
      obj.receiveShadow = false;
      return;
    }
    obj.castShadow = false;
    obj.receiveShadow = false;
    obj.userData.noShadow = true;
  });

  update(0, 0, 0, 0, 0, 0);
  return { gearGroup, update };
}

export function createAircraftGroundShadow(): {
  mesh: THREE.Mesh;
  update: (aglMeters: number) => void;
} {
  let tex: THREE.Texture;
  if (typeof document === 'undefined') {
    const fallback = new THREE.DataTexture(new Uint8Array([2, 6, 23, 200]), 1, 1);
    fallback.colorSpace = THREE.SRGBColorSpace;
    fallback.needsUpdate = true;
    tex = fallback;
  } else {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 256);

    const drawSoftBlob = (cx: number, cy: number, rx: number, ry: number, alpha: number) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1, ry / rx);
      const g = ctx.createRadialGradient(0, 0, rx * 0.12, 0, 0, rx);
      g.addColorStop(0, `rgba(2, 6, 23, ${alpha})`);
      g.addColorStop(0.55, `rgba(2, 6, 23, ${(alpha * 0.52).toFixed(3)})`);
      g.addColorStop(1, 'rgba(2, 6, 23, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    drawSoftBlob(128, 128, 22, 92, 0.8);
    drawSoftBlob(128, 146, 86, 30, 0.68);
    drawSoftBlob(128, 206, 42, 16, 0.54);
    drawSoftBlob(128, 66, 11, 13, 0.94);
    drawSoftBlob(106, 150, 13, 15, 0.94);
    drawSoftBlob(150, 150, 13, 15, 0.94);

    const canvasTex = new THREE.CanvasTexture(canvas);
    canvasTex.colorSpace = THREE.SRGBColorSpace;
    tex = canvasTex;
  }

  const geo = new THREE.PlaneGeometry(14.5, 17.5);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'aircraft_ground_shadow';
  mesh.renderOrder = 5;
  mesh.frustumCulled = false;

  const update = (aglMeters: number) => {
    const h = Math.max(0, aglMeters);
    if (h > 85) {
      mesh.visible = false;
      return;
    }
    mesh.visible = true;
    const t = h / 85;
    mat.opacity = 0.88 * Math.pow(1 - t, 1.45);
    const s = 1.0 + h * 0.014;
    mesh.scale.set(s, 1, s);
  };

  return { mesh, update };
}

let cachedNavHaloTexture: THREE.Texture | null = null;
function getNavHaloTexture(): THREE.Texture {
  if (cachedNavHaloTexture) return cachedNavHaloTexture;
  if (typeof document === 'undefined') {
    cachedNavHaloTexture = createHeadlessTextureFallback('#ffffff', true);
    return cachedNavHaloTexture;
  }
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.18, 'rgba(255, 255, 255, 0.85)');
  grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.28)');
  grad.addColorStop(0.78, 'rgba(255, 255, 255, 0.05)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  cachedNavHaloTexture = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  return cachedNavHaloTexture;
}

export interface AircraftExternalLightPoint {
  pos: THREE.Vector3;
  parent?: THREE.Object3D;
  color?: string;
  scale?: number;
}

export interface AircraftExternalLightsSpec {
  portNav?: AircraftExternalLightPoint;
  stbdNav?: AircraftExternalLightPoint;
  tailWhite?: AircraftExternalLightPoint;
  beacons?: AircraftExternalLightPoint[];
  strobes?: AircraftExternalLightPoint[];
  landingLights?: Array<{
    pos: THREE.Vector3;
    parent?: THREE.Object3D;
    scale?: number;
    length?: number;
    radius?: number;
    pitchDownRad?: number;
  }>;
  tailLogoFlood?: {
    pos: THREE.Vector3;
    scale?: number;
  };
}

export interface AircraftExternalLightsController {
  lightsGroup: THREE.Group;
  update: (daylightFactor: number, timeSec: number, gearDown?: boolean) => void;
}

export function createAircraftExternalLightsSystem(
  rootGroup: THREE.Group,
  spec: AircraftExternalLightsSpec
): AircraftExternalLightsController {
  const lightsGroup = new THREE.Group();
  lightsGroup.name = 'aircraft_ext_lights';
  rootGroup.add(lightsGroup);

  const haloTex = getNavHaloTexture();
  const makeSprite = (
    point: AircraftExternalLightPoint,
    defaultColor: string,
    defaultScale: number,
    name: string
  ) => {
    const mat = new THREE.SpriteMaterial({
      map: haloTex,
      color: point.color ?? defaultColor,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.name = name;
    sprite.position.copy(point.pos);
    const baseScale = point.scale ?? defaultScale;
    sprite.scale.set(baseScale, baseScale, 1);
    (point.parent ?? lightsGroup).add(sprite);
    return { sprite, mat, baseScale };
  };

  const navItems: Array<{ sprite: THREE.Sprite; mat: THREE.SpriteMaterial; baseScale: number }> = [];
  if (spec.portNav) navItems.push(makeSprite(spec.portNav, '#ff2a3c', 0.85, 'ext_nav_port_halo'));
  if (spec.stbdNav) navItems.push(makeSprite(spec.stbdNav, '#22ff66', 0.85, 'ext_nav_stbd_halo'));
  if (spec.tailWhite) navItems.push(makeSprite(spec.tailWhite, '#f8fafc', 0.72, 'ext_nav_tail_halo'));

  const beaconItems = (spec.beacons ?? []).map((b, i) =>
    makeSprite(b, '#ff1e2d', 1.15, `ext_beacon_halo_${i}`)
  );
  const strobeItems = (spec.strobes ?? []).map((s, i) =>
    makeSprite(s, '#f8fafc', 1.25, `ext_strobe_halo_${i}`)
  );

  const landingItems: Array<{
    cone: THREE.Mesh;
    coneMat: THREE.MeshBasicMaterial;
    coneLen: number;
    flare: THREE.Sprite;
    flareMat: THREE.SpriteMaterial;
    baseScale: number;
  }> = [];
  for (let i = 0; i < (spec.landingLights?.length ?? 0); i++) {
    const lSpec = spec.landingLights![i];
    const targetParent = lSpec.parent ?? lightsGroup;
    const coneLen = lSpec.length ?? 14.0;
    const coneRad = lSpec.radius ?? 2.2;
    // Unit-length cone scaled dynamically by coneLen when visible so hidden daytime beams stay compact
    const coneGeo = new THREE.ConeGeometry(coneRad / coneLen, 1.0, 16, 1, true);
    coneGeo.translate(0, -0.5, 0);
    coneGeo.rotateX(Math.PI / 2);

    const coneMat = new THREE.MeshBasicMaterial({
      color: '#fef9c3',
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const cone = new THREE.Mesh(coneGeo, coneMat);
    cone.name = `aircraft_landing_light_cone_${i}`;
    cone.position.copy(lSpec.pos);
    cone.rotation.x = -(lSpec.pitchDownRad ?? 0.12);
    cone.scale.setScalar(0.01);
    cone.castShadow = false;
    cone.receiveShadow = false;
    cone.renderOrder = 4;
    cone.userData.noShadow = true;
    targetParent.add(cone);

    const flareMat = new THREE.SpriteMaterial({
      map: haloTex,
      color: '#fffbeb',
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flare = new THREE.Sprite(flareMat);
    flare.name = `ext_landing_flare_${i}`;
    flare.position.copy(lSpec.pos);
    const baseScale = lSpec.scale ?? 1.4;
    flare.scale.set(baseScale, baseScale, 1);
    targetParent.add(flare);

    landingItems.push({ cone, coneMat, coneLen, flare, flareMat, baseScale });
  }

  let tailLogoItem: { sprite: THREE.Sprite; mat: THREE.SpriteMaterial; baseScale: number } | null = null;
  if (spec.tailLogoFlood) {
    tailLogoItem = makeSprite(
      { pos: spec.tailLogoFlood.pos, color: '#e0f2fe', scale: spec.tailLogoFlood.scale ?? 4.8 },
      '#e0f2fe',
      4.8,
      'ext_tail_logo_flood'
    );
  }

  const update = (daylightFactor: number, timeSec: number, gearDown: boolean = true) => {
    const day = THREE.MathUtils.clamp(Number.isFinite(daylightFactor) ? daylightFactor : 1.0, 0.05, 1.0);
    const nightBoost = 1.0 - day;
    const t = Number.isFinite(timeSec) ? timeSec : 0;

    // Continuous nav lights (visible gently in overcast/day, dramatic halo at dusk/night)
    const navOpacity = 0.24 + nightBoost * 0.72;
    const navScaleMult = 0.65 + nightBoost * 1.15;
    for (const item of navItems) {
      item.mat.opacity = navOpacity;
      item.sprite.scale.setScalar(item.baseScale * navScaleMult);
    }

    // Rotating/pulsing red anti-collision beacons
    const beaconWave = Math.max(0, Math.sin(t * Math.PI * 1.85));
    const beaconPulse = Math.pow(beaconWave, 2.8);
    for (const item of beaconItems) {
      const beaconOn = beaconPulse > 0.04;
      item.sprite.visible = beaconOn;
      item.mat.opacity = beaconPulse * (0.36 + nightBoost * 0.64);
      item.sprite.scale.setScalar(
        beaconOn ? item.baseScale * (0.65 + beaconPulse * (0.55 + nightBoost * 0.75)) : 0.05
      );
    }

    // Crisp aviation double-flash strobes
    const cycle = ((t % 1.35) + 1.35) % 1.35;
    const strobeOn = (cycle > 0.04 && cycle < 0.11) || (cycle > 0.20 && cycle < 0.27);
    for (const item of strobeItems) {
      item.sprite.visible = strobeOn;
      if (strobeOn) {
        item.mat.opacity = 0.42 + nightBoost * 0.58;
        item.sprite.scale.setScalar(item.baseScale * (0.78 + nightBoost * 1.15));
      } else {
        item.sprite.scale.setScalar(0.05);
      }
    }

    // Retractable gear / wing-root landing & taxi lights
    for (const item of landingItems) {
      const showCone = gearDown && nightBoost > 0.08;
      item.cone.visible = showCone;
      item.cone.scale.setScalar(showCone ? item.coneLen : 0.01);
      item.flare.visible = gearDown;
      if (gearDown) {
        item.coneMat.opacity = 0.045 + nightBoost * 0.24;
        item.flareMat.opacity = 0.32 + nightBoost * 0.64;
        item.flare.scale.setScalar(item.baseScale * (0.72 + nightBoost * 1.05));
      }
    }

    // Airline tail logo floodlight activates cleanly from dusk through night
    if (tailLogoItem) {
      tailLogoItem.sprite.visible = nightBoost > 0.10;
      tailLogoItem.mat.opacity = Math.max(0, (nightBoost - 0.10) * 0.48);
    }
  };

  update(1.0, 0, true);
  return { lightsGroup, update };
}

const cachedMfdTextures: Record<string, THREE.Texture> = {};
function drawCockpitLeftMfd(
  ctx: CanvasRenderingContext2D,
  mfdHex: string,
  pitchDeg: number,
  rollDeg: number,
  throttle: number,
  mach: number,
  gForce: number,
  tatCelsius?: number,
  thermalLoadRatio?: number,
  thermalWarn?: boolean
) {
  ctx.save();
  ctx.scale(2, 2);
  ctx.fillStyle = '#030810';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = mfdHex;
  ctx.lineWidth = 2.4;
  ctx.strokeRect(10, 10, 236, 236);

  // Artificial Horizon Attitude Ball driven by live pitch & roll
  ctx.save();
  ctx.beginPath();
  ctx.arc(96, 126, 62, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(96, 126);
  ctx.rotate((-rollDeg * Math.PI) / 180);
  const pitchShift = THREE.MathUtils.clamp(pitchDeg * 1.45, -48, 48);
  const skyGrad = ctx.createLinearGradient(0, -100 + pitchShift, 0, pitchShift);
  skyGrad.addColorStop(0, '#082f49');
  skyGrad.addColorStop(1, '#0284c7');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(-90, -120 + pitchShift, 180, 120);

  const gndGrad = ctx.createLinearGradient(0, pitchShift, 0, 100 + pitchShift);
  gndGrad.addColorStop(0, '#78350f');
  gndGrad.addColorStop(1, '#291002');
  ctx.fillStyle = gndGrad;
  ctx.fillRect(-90, pitchShift, 180, 120);

  ctx.strokeStyle = '#e0f2fe';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-76, pitchShift);
  ctx.lineTo(76, pitchShift);
  ctx.stroke();
  ctx.lineWidth = 1.2;
  ctx.font = 'bold 7.5px monospace';
  ctx.fillStyle = '#e0f2fe';
  ctx.textAlign = 'left';
  for (const [degVal, dy] of [
    ['20', -32],
    ['10', -16],
    ['-10', 16],
    ['-20', 32],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(-22, pitchShift + dy);
    ctx.lineTo(22, pitchShift + dy);
    ctx.stroke();
    ctx.fillText(degVal, 25, pitchShift + dy + 2.5);
  }
  ctx.restore();

  // Bank angle ring tick marks on top of ADI
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.2;
  for (const angDeg of [-60, -45, -30, -15, 0, 15, 30, 45, 60]) {
    const rad = ((angDeg - 90) * Math.PI) / 180;
    ctx.beginPath();
    ctx.moveTo(96 + Math.cos(rad) * 56, 126 + Math.sin(rad) * 56);
    ctx.lineTo(96 + Math.cos(rad) * 62, 126 + Math.sin(rad) * 62);
    ctx.stroke();
  }

  // Fixed miniature aircraft boresight symbol & roll scale ring
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(80, 126);
  ctx.lineTo(92, 126);
  ctx.lineTo(96, 130);
  ctx.lineTo(100, 126);
  ctx.lineTo(112, 126);
  ctx.stroke();

  ctx.strokeStyle = mfdHex;
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.arc(96, 126, 62, 0, Math.PI * 2);
  ctx.stroke();

  // Live Vertical RPM / EGT / FUEL bars on right half
  const rpmPct = THREE.MathUtils.clamp(0.42 + throttle * 0.58, 0.35, 1.0);
  const egtPct = THREE.MathUtils.clamp(0.32 + throttle * 0.66, 0.25, 1.0);
  const abActive = throttle > 0.85;
  const bars = [
    { x: 172, h: Math.round(rpmPct * 124), pct: Math.round(rpmPct * 104), label: 'RPM', col: abActive ? '#38bdf8' : mfdHex },
    { x: 196, h: Math.round(egtPct * 124), pct: Math.round(460 + egtPct * 520), label: 'EGT', col: abActive ? '#ef4444' : '#f59e0b' },
    { x: 220, h: 112, pct: 88, label: 'FUEL', col: '#38bdf8' },
  ];
  ctx.textAlign = 'center';
  for (const b of bars) {
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 1;
    ctx.strokeRect(b.x, 56, 14, 130);
    ctx.fillStyle = b.col;
    ctx.fillRect(b.x + 2, 184 - b.h, 10, b.h);
    ctx.font = 'bold 8.5px monospace';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(b.label, b.x + 7, 199);
    ctx.font = 'bold 7.5px monospace';
    ctx.fillStyle = b.col;
    ctx.fillText(String(b.pct), b.x + 7, 50);
  }

  // Live digital Mach, TAT / Skin Temperature & G-load footer
  ctx.fillStyle = mfdHex;
  ctx.font = 'bold 12px monospace';
  ctx.textAlign = 'left';
  ctx.fillText(`M${mach.toFixed(2)}`, 22, 34);
  const liveTat = tatCelsius !== undefined ? Math.round(tatCelsius) : Math.round(15 + mach * mach * 28);
  const loadR = thermalLoadRatio ?? Math.max(0, (liveTat - 25) / 185);
  ctx.fillStyle = thermalWarn || loadR >= 0.85 ? '#f87171' : loadR >= 0.45 ? '#fbbf24' : '#38bdf8';
  ctx.font = 'bold 10.5px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(`TAT ${liveTat >= 0 ? `+${liveTat}` : liveTat}°C`, 128, 33);
  ctx.fillStyle = gForce > 7.2 ? '#ef4444' : mfdHex;
  ctx.font = 'bold 12px monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`${gForce.toFixed(1)}G`, 234, 34);

  // Bezel OSB labels & tick marks
  ctx.fillStyle = mfdHex;
  const osbLabels = ['PFD', 'ENG', 'FCS', 'BIT'];
  ctx.font = 'bold 8px monospace';
  ctx.textAlign = 'center';
  for (let i = 0; i < 4; i++) {
    ctx.fillRect(42 + i * 48, 14, 14, 3);
    ctx.fillRect(42 + i * 48, 238, 14, 3);
    ctx.fillText(osbLabels[i], 49 + i * 48, 231);
  }
  ctx.restore();
}

function drawCockpitRightMfd(
  ctx: CanvasRenderingContext2D,
  mfdHex: string,
  timeSec: number,
  headingDeg: number,
  hasLockedTarget: boolean,
  speedKmh: number
) {
  ctx.save();
  ctx.scale(2, 2);
  ctx.fillStyle = '#030810';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = mfdHex;
  ctx.lineWidth = 2.4;
  ctx.strokeRect(10, 10, 236, 236);

  // Tactical Radar Range Rings & Scan Cone
  const cx = 128;
  const cy = 210;
  ctx.strokeStyle = mfdHex;
  ctx.lineWidth = 1.2;
  const rangeTags = [
    { r: 44, label: '10' },
    { r: 88, label: '25' },
    { r: 132, label: '50' },
  ];
  ctx.font = 'bold 7.5px monospace';
  ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
  ctx.textAlign = 'left';
  for (const ring of rangeTags) {
    ctx.beginPath();
    ctx.arc(cx, cy, ring.r, Math.PI * 1.18, Math.PI * 1.82);
    ctx.stroke();
    ctx.fillText(ring.label, cx + 4, cy - ring.r + 9);
  }
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(42, 66);
  ctx.moveTo(cx, cy);
  ctx.lineTo(214, 66);
  ctx.stroke();

  // Animated radar sweep line + phosphor afterglow wedge
  const sweepAngle = -Math.PI / 2 + Math.sin(timeSec * 2.1) * 0.56;
  const sx = cx + Math.cos(sweepAngle) * 144;
  const sy = cy + Math.sin(sweepAngle) * 144;
  ctx.fillStyle = mfdHex;
  ctx.globalAlpha = 0.14;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, 144, sweepAngle - 0.16, sweepAngle);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = mfdHex;
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(sx, sy);
  ctx.stroke();
  ctx.globalAlpha = 1.0;

  // Contacts & Active Target Lock Diamond
  ctx.fillStyle = '#facc15';
  ctx.fillRect(102, 114, 7, 7);
  ctx.fillRect(156, 94, 7, 7);
  if (hasLockedTarget) {
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(128, 118);
    ctx.lineTo(138, 128);
    ctx.lineTo(128, 138);
    ctx.lineTo(118, 128);
    ctx.closePath();
    ctx.stroke();
    ctx.fillStyle = '#fca5a5';
    ctx.font = 'bold 8px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('STT LOCK', 128, 150);
  } else {
    ctx.fillStyle = mfdHex;
    ctx.fillRect(124, 152, 8, 8);
  }

  // Heading & GS Header
  ctx.fillStyle = mfdHex;
  ctx.font = 'bold 12px monospace';
  ctx.textAlign = 'left';
  ctx.fillText(`HDG ${String(Math.round(headingDeg) % 360).padStart(3, '0')}`, 22, 34);
  ctx.textAlign = 'right';
  ctx.fillText(`${Math.round(speedKmh * 0.539957)}KT`, 234, 34);

  ctx.fillStyle = mfdHex;
  const osbLabels = ['RDR', 'TWS', 'DAT', 'NAV'];
  ctx.font = 'bold 8px monospace';
  ctx.textAlign = 'center';
  for (let i = 0; i < 4; i++) {
    ctx.fillRect(42 + i * 48, 14, 14, 3);
    ctx.fillRect(42 + i * 48, 238, 14, 3);
    ctx.fillText(osbLabels[i], 49 + i * 48, 231);
  }
  ctx.restore();
}

function getCockpitMfdTexture(mfdHex: string, variant: 'left' | 'right'): THREE.Texture {
  const key = `${mfdHex}_${variant}_512`;
  if (cachedMfdTextures[key]) return cachedMfdTextures[key];
  if (typeof document === 'undefined') {
    const fb = createHeadlessTextureFallback(mfdHex, true);
    cachedMfdTextures[key] = fb;
    return fb;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  if (variant === 'left') {
    drawCockpitLeftMfd(ctx, mfdHex, 0, 0, 0.7, 0.72, 1.0);
  } else {
    drawCockpitRightMfd(ctx, mfdHex, 0, 0, false, 450);
  }
  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  cachedMfdTextures[key] = tex;
  return tex;
}

function createLiveCockpitMfd(
  mfdHex: string,
  variant: 'left' | 'right'
): {
  texture: THREE.Texture;
  canvas: HTMLCanvasElement | null;
  ctx: CanvasRenderingContext2D | null;
} {
  if (typeof document === 'undefined') {
    return {
      texture: getCockpitMfdTexture(mfdHex, variant),
      canvas: null,
      ctx: null,
    };
  }
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  if (variant === 'left') {
    drawCockpitLeftMfd(ctx, mfdHex, 0, 0, 0.7, 0.72, 1.0);
  } else {
    drawCockpitRightMfd(ctx, mfdHex, 0, 0, false, 450);
  }
  const texture = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  return { texture, canvas, ctx };
}

let cachedCanopyScratchTex: THREE.Texture | null = null;
export function getCanopyMicroScratchTexture(): THREE.Texture {
  if (cachedCanopyScratchTex) return cachedCanopyScratchTex;
  if (typeof document === 'undefined') {
    cachedCanopyScratchTex = createHeadlessTextureFallback('#808080', false);
    return cachedCanopyScratchTex;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle curved acrylic buffing swirl scratches & hairline streaks
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 320; i++) {
    const cx = rand() * 512;
    const cy = rand() * 512;
    const len = 14 + rand() * 44;
    const ang = (rand() - 0.5) * 1.15 + 0.45;
    const alpha = 0.08 + rand() * 0.22;
    ctx.strokeStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
    ctx.lineWidth = rand() > 0.85 ? 1.2 : 0.65;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(ang) * len, cy + Math.sin(ang) * len);
    ctx.stroke();
  }

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: false,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
  });
  cachedCanopyScratchTex = tex;
  return tex;
}

export interface CanopyOpticsMaterialOptions {
  preset?: CanopyOpticsPresetId;
  hasWipers?: boolean;
  dualPaneSplit?: boolean;
  panelMullions?: number;
}

export function createCockpitCanopyOpticsMaterial(
  scratchMap: THREE.Texture,
  options?: CanopyOpticsMaterialOptions
): THREE.ShaderMaterial {
  const spec = getCanopyOpticsPresetSpec(options?.preset ?? 'armored-clear');
  const hasWipers = options?.hasWipers ?? spec.hasWipers;
  const dualPaneSplit = options?.dualPaneSplit ?? spec.dualPaneSplit;
  const panelMullions = options?.panelMullions ?? spec.panelMullions;

  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uWetness: { value: 0 },
      uSnowMix: { value: 0 },
      uCloudMist: { value: 0 },
      uSunGlare: { value: 0.3 },
      uSpeedStreak: { value: 0.2 },
      uDaylight: { value: 1.0 },
      uScratchMap: { value: scratchMap },
      uCoatingColor: { value: new THREE.Color(spec.coatingHex) },
      uCoatingStrength: { value: spec.coatingStrength },
      uFresnelF0: { value: spec.fresnelF0 },
      uFresnelPower: { value: spec.fresnelPower },
      uInteriorReflect: { value: spec.interiorReflectGain },
      uSunDirLocal: { value: new THREE.Vector3(0.45, 0.72, -0.52).normalize() },
      uWiperEnabled: { value: hasWipers ? 1.0 : 0.0 },
      uWiperPhase: { value: 0.0 },
      uDualPaneSplit: { value: dualPaneSplit ? 1.0 : 0.0 },
      uPanelMullions: { value: panelMullions },
      uDefogClear: { value: 0.85 },
      uReflectScale: { value: 1.0 },
    },
    vertexShader: `
      uniform vec3 uSunDirLocal;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vSunDirView;
      varying vec3 vUpView;
      void main() {
        vUv = uv;
        vNormalView = normalize(normalMatrix * normal);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vSunDirView = normalize((modelViewMatrix * vec4(uSunDirLocal, 0.0)).xyz);
        vUpView = normalize((modelViewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uWetness;
      uniform float uSnowMix;
      uniform float uCloudMist;
      uniform float uSunGlare;
      uniform float uSpeedStreak;
      uniform float uDaylight;
      uniform sampler2D uScratchMap;
      uniform vec3 uCoatingColor;
      uniform float uCoatingStrength;
      uniform float uFresnelF0;
      uniform float uFresnelPower;
      uniform float uInteriorReflect;
      uniform float uWiperEnabled;
      uniform float uWiperPhase;
      uniform float uDualPaneSplit;
      uniform float uPanelMullions;
      uniform float uDefogClear;
      uniform float uReflectScale;

      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vSunDirView;
      varying vec3 vUpView;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      void main() {
        vec3 N = normalize(vNormalView);
        vec3 V = normalize(vViewPos);
        if (dot(N, V) < 0.0) {
          N = -N;
        }
        float ndotv = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = uFresnelF0 + (1.0 - uFresnelF0) * pow(1.0 - ndotv, uFresnelPower);

        vec3 R = reflect(-V, N);
        vec3 U = normalize(vUpView);
        vec3 L = normalize(vSunDirView);
        float rUp = clamp(dot(R, U), -1.0, 1.0);

        // Sky / horizon / interior glare reflection across grazing canopy curvature
        float horizonArc = exp(-abs(rUp) * 14.0);
        float skyFactor = smoothstep(-0.04, 0.65, rUp);
        float cloudWisp = 0.5 + 0.5 * sin(R.x * 5.2 + R.z * 3.4 + 0.8);
        vec3 skyBandColor = mix(vec3(0.45, 0.70, 0.96), vec3(0.92, 0.96, 1.0), horizonArc * 0.65 + cloudWisp * 0.25);
        vec3 nightSkyBand = vec3(0.10, 0.18, 0.30);
        vec3 envReflect = mix(nightSkyBand, skyBandColor, uDaylight) * (0.28 + 0.72 * skyFactor + horizonArc * 0.45);

        // Interior dark coaming & backlit cockpit glow bounce at lower grazing angles
        float interiorMask = smoothstep(0.05, -0.45, rUp) * fresnel;
        vec3 interiorGlow = mix(vec3(0.06, 0.16, 0.14), vec3(0.18, 0.24, 0.28), uDaylight) * uInteriorReflect;

        // Dichroic / ITO coating shifts grazing reflections subtly (F-16/F-22 gold, Su-57 emerald, A350 cyan, X-15 quartz)
        vec3 coatedEnv = mix(envReflect, envReflect * uCoatingColor * 1.35 + uCoatingColor * 0.09, uCoatingStrength * (0.35 + 0.65 * fresnel));

        // Directional solar specular lobe + forward corona scattering on micro-scratches
        float sunSpec = pow(max(dot(R, L), 0.0), 44.0) * uSunGlare;
        float sunCorona = pow(max(dot(-V, L), 0.0), 8.5) * uSunGlare;
        float scratch = texture2D(uScratchMap, vUv * vec2(4.2, 3.0)).r;
        float scratchLit = scratch * (sunCorona * 0.38 + sunSpec * 0.55 + fresnel * 0.08);
        vec3 sunColor = mix(vec3(1.0, 0.76, 0.48), vec3(1.0, 0.96, 0.88), clamp(uDaylight * 1.15, 0.0, 1.0));

        // Aircraft-specific glass seam & frame edge highlights (X-15 twin quartz arch vs A350 6-pane mullions)
        float x15Seam = uDualPaneSplit * exp(-abs(vUv.x - 0.5) * 44.0) * (0.06 + 0.14 * uCloudMist + 0.08 * uSunGlare);
        float a350Mullion = step(1.5, uPanelMullions) * pow(abs(sin(vUv.x * 3.14159 * uPanelMullions)), 24.0) * (0.03 + 0.06 * fresnel);

        // Animated dual-wiper sweep clear mask (A350 airliner, inboard sill pivots sweeping outward)
        float wiperClear = 1.0;
        float wiperTrailGlow = 0.0;
        if (uWiperEnabled > 0.5 && (uWetness > 0.03 || uSnowMix > 0.05 || uCloudMist > 0.15)) {
          float sweepAngle = mix(1.36, 0.24, uWiperPhase);
          vec2 pL = vec2((0.46 - vUv.x) * 2.2, max(vUv.y - 0.18, 0.001));
          vec2 pR = vec2((vUv.x - 0.54) * 2.2, max(vUv.y - 0.18, 0.001));
          float rL = length(pL);
          float rR = length(pR);
          float aL = atan(pL.x, pL.y);
          float aR = atan(pR.x, pR.y);
          float inSectorL = smoothstep(0.05, 0.09, rL) * smoothstep(0.54, 0.48, rL) * smoothstep(0.18, 0.28, aL) * smoothstep(1.42, 1.30, aL);
          float inSectorR = smoothstep(0.05, 0.09, rR) * smoothstep(0.54, 0.48, rR) * smoothstep(0.18, 0.28, aR) * smoothstep(1.42, 1.30, aR);
          float sweepArc = max(inSectorL, inSectorR);
          wiperClear = mix(1.0, 0.10, sweepArc);
          float distBladeL = abs(aL - sweepAngle) * inSectorL;
          float distBladeR = abs(aR - sweepAngle) * inSectorR;
          wiperTrailGlow = (smoothstep(0.05, 0.0, distBladeL) + smoothstep(0.05, 0.0, distBladeR)) * 0.26 * uWetness;
        }

        // Layer 1: Beaded rain droplets with subtle bright refraction rim & directional airflow shear
        float lateralShear = (vUv.x - 0.5) * uSpeedStreak * 0.35;
        vec2 rainUv1 = vUv * vec2(70.0, mix(42.0, 26.0, uSpeedStreak)) + vec2(lateralShear * 1.4, uTime * mix(0.25, 1.35, uSpeedStreak));
        vec2 cellId1 = floor(rainUv1);
        vec2 cellF1 = fract(rainUv1) - 0.5;
        float h1 = hash21(cellId1);
        float dropActive1 = step(mix(0.95, 0.68, uWetness), h1) * step(0.025, uWetness);
        cellF1.x += (fract(h1 * 17.31) - 0.5) * 0.54;
        cellF1.y += (fract(h1 * 31.73) - 0.5) * 0.50;
        float stretchY1 = mix(1.0, 0.46, uSpeedStreak);
        float dropDist1 = length(vec2(cellF1.x * 1.35, cellF1.y * stretchY1));
        float dropMask1 = smoothstep(0.16, 0.035, dropDist1) * dropActive1;
        float rimHighlight1 = smoothstep(0.17, 0.07, abs(dropDist1 - 0.09)) * dropActive1 * (0.55 + 0.45 * uSunGlare);

        // Layer 2: Fast wind-driven slipstream streaks flowing aft/outward along canopy curvature
        vec2 streakUv = vUv * vec2(44.0, mix(24.0, 7.5, uSpeedStreak)) + vec2(lateralShear * 2.2, uTime * mix(0.8, 3.8, uSpeedStreak));
        vec2 cellId2 = floor(streakUv);
        vec2 cellF2 = fract(streakUv) - 0.5;
        float h2 = hash21(cellId2 + 19.7);
        float streakActive = step(mix(0.97, 0.76, uWetness * (0.35 + 0.65 * uSpeedStreak)), h2) * step(0.04, uWetness);
        cellF2.x += (fract(h2 * 23.17) - 0.5) * 0.64;
        float streakMask = smoothstep(0.09, 0.015, abs(cellF2.x)) * smoothstep(0.46, 0.14, abs(cellF2.y)) * streakActive;

        // Snow crystal flecks on cool outer canopy surfaces
        vec2 snowUv = vUv * vec2(52.0, 44.0) + vec2(0.0, uTime * 0.35);
        vec2 sId = floor(snowUv);
        vec2 sF = fract(snowUv) - 0.5;
        float hs = hash21(sId + 91.3);
        float snowActive = step(mix(0.96, 0.72, uSnowMix), hs) * step(0.04, uSnowMix);
        sF.x += (fract(hs * 13.7) - 0.5) * 0.58;
        sF.y += (fract(hs * 29.3) - 0.5) * 0.58;
        float snowFlake = smoothstep(0.17, 0.04, length(sF)) * snowActive;

        float precipMask = ((dropMask1 * 0.78 + rimHighlight1 * 0.55 + streakMask * 0.72) + snowFlake * 0.85) * wiperClear + wiperTrailGlow;

        // Perimeter cloud/humidity condensation fogging with warm heated center clear defog zone
        float centerDist = length(vec2((vUv.x - 0.5) * 1.15, (vUv.y - 0.48) * 1.35));
        float defogZone = mix(1.0, smoothstep(0.18, 0.58, centerDist), uDefogClear);
        float edgeMask = smoothstep(0.24, 0.88, fresnel * 1.45 + abs(vUv.x - 0.5) * 0.52);
        float mistAlpha = (uCloudMist * edgeMask * defogZone * wiperClear) * 0.16 + x15Seam * 0.35;

        // Keep perpendicular forward center glass >= 98% transparent in clear daylight while letting grazing arcs shimmer
        float refl = clamp(uReflectScale, 0.0, 1.0);
        float glassAlpha = (fresnel * (0.056 + uSunGlare * 0.095 + uCoatingStrength * 0.062) + sunSpec * 0.14 + scratchLit * 0.08) * refl + a350Mullion;
        float dropAlpha = precipMask * (0.12 + uWetness * 0.14 + uSnowMix * 0.09);
        float finalAlpha = glassAlpha + dropAlpha + mistAlpha + interiorMask * 0.065 * refl;

        vec3 dropColor = mix(vec3(0.84, 0.92, 1.0), vec3(0.98, 0.99, 1.0), max(uDaylight * 0.88, uSnowMix));
        vec3 mistColor = mix(vec3(0.56, 0.66, 0.80), vec3(0.94, 0.97, 1.0), uDaylight);
        vec3 glassRgb = coatedEnv + sunColor * (sunSpec * 0.85 + scratchLit * 0.45) + interiorGlow;

        vec3 finalRgb =
          (glassRgb * max(glassAlpha, 0.001) + dropColor * dropAlpha + mistColor * mistAlpha + interiorGlow * interiorMask * 0.06) /
          max(finalAlpha, 0.001);

        gl_FragColor = vec4(finalRgb, clamp(finalAlpha, 0.0, 0.42));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.NormalBlending,
  });
}

/**
 * Glossy optical glass pane material for cockpit MFD screens, EFIS panels, and vintage analog dial lenses.
 * Renders subtle diagonal canopy specular sheen + perimeter bevel darkening without obscuring emissive symbology.
 */
export function createInstrumentGlassCoverMaterial(options?: {
  tintHex?: string;
  isCircularDial?: boolean;
}): THREE.ShaderMaterial {
  const tintHex = options?.tintHex ?? '#93c5fd';
  const isCircular = options?.isCircularDial ?? false;
  return new THREE.ShaderMaterial({
    uniforms: {
      uDaylight: { value: 1.0 },
      uSunGlare: { value: 0.3 },
      uTint: { value: new THREE.Color(tintHex) },
      uCircular: { value: isCircular ? 1.0 : 0.0 },
      uReflectScale: { value: 1.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vNormalView = normalize(normalMatrix * normal);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uDaylight;
      uniform float uSunGlare;
      uniform vec3 uTint;
      uniform float uCircular;
      uniform float uReflectScale;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;

      void main() {
        vec3 N = normalize(vNormalView);
        vec3 V = normalize(vViewPos);
        float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, 2.8);

        // Crisp diagonal anti-reflective studio glare band across display cover glass
        float diagCoord = (vUv.x * 0.72 + vUv.y * 0.68);
        float sheenBand = smoothstep(0.46, 0.56, diagCoord) * smoothstep(0.84, 0.56, diagCoord);
        float secondarySheen = smoothstep(0.18, 0.24, diagCoord) * smoothstep(0.32, 0.24, diagCoord) * 0.45;

        // Subtle recessed inner bezel ambient occlusion shadow around glass edges
        vec2 centered = vUv - 0.5;
        float edgeDist = uCircular > 0.5
          ? length(centered) * 2.0
          : max(abs(centered.x), abs(centered.y)) * 2.0;
        float bezelShadow = smoothstep(0.78, 0.99, edgeDist);

        float refl = clamp(uReflectScale, 0.0, 1.0);
        float sheenStrength = (sheenBand + secondarySheen) * (0.045 + uDaylight * 0.065 + uSunGlare * 0.065) * refl;
        float rimSheen = fresnel * (0.08 + uSunGlare * 0.08) * refl;
        float alpha = clamp(sheenStrength + rimSheen + bezelShadow * 0.24, 0.0, 0.34);

        vec3 sheenRgb = mix(vec3(0.86, 0.94, 1.0), uTint * 1.25, 0.32);
        vec3 finalRgb = mix(sheenRgb, vec3(0.02, 0.04, 0.06), bezelShadow * 0.72);
        gl_FragColor = vec4(finalRgb, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    side: THREE.FrontSide,
    blending: THREE.NormalBlending,
  });
}

/**
 * Optical HUD combiner dichroic AR sheen & chamfer glare overlay (layered cleanly alongside MeshPhysicalMaterial combiner).
 */
export function createHudCombinerSheenMaterial(tintHex: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uDaylight: { value: 1.0 },
      uSunGlare: { value: 0.3 },
      uTint: { value: new THREE.Color(tintHex) },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vNormalView = normalize(normalMatrix * normal);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uDaylight;
      uniform float uSunGlare;
      uniform vec3 uTint;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec3 N = normalize(vNormalView);
        vec3 V = normalize(vViewPos);
        float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, 2.4);

        // Dichroic optical shimmer + sharp prism bevel along edges of combiner plate
        float edgeX = smoothstep(0.42, 0.50, abs(vUv.x - 0.5));
        float edgeY = smoothstep(0.41, 0.50, abs(vUv.y - 0.5));
        float bevelEdge = max(edgeX, edgeY);
        float diagArc = smoothstep(0.30, 0.52, vUv.x * 0.65 + vUv.y * 0.75) * smoothstep(0.92, 0.52, vUv.x * 0.65 + vUv.y * 0.75);

        float alpha = clamp(
          bevelEdge * (0.14 + uDaylight * 0.14) +
          fresnel * (0.05 + uSunGlare * 0.09) +
          diagArc * (0.02 + uSunGlare * 0.045),
          0.0,
          0.32
        );
        vec3 rgb = mix(uTint * 1.15, vec3(0.75, 0.98, 0.92), bevelEdge * 0.55 + diagArc * 0.35);
        gl_FragColor = vec4(rgb, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
  });
}

export function buildCockpitDetailGroup(options: {
  position: THREE.Vector3;
  scale?: number;
  hudColorHex?: string;
  mfdColorHex?: string;
  visorColorHex?: string;
  helmetColorHex?: string;
  sidestick?: boolean;
  armoredWindshield?: boolean;
  wideCombiner?: boolean;
  framelessCanopy?: boolean;
  lowProfileCanopy?: boolean;
  cockpitVariant?: 'fighter' | 'x15';
  canopyOpticsPreset?: CanopyOpticsPresetId;
}): {
  detailGroup: THREE.Group;
  occludingMeshes: THREE.Object3D[];
  interiorFrameGroup: THREE.Group;
  setInteriorVisible: (visible: boolean) => void;
  update: (params: CockpitUpdateParams) => void;
} {
  const detailGroup = new THREE.Group();
  detailGroup.name = 'cockpit_interior_details';
  detailGroup.position.copy(options.position);
  detailGroup.scale.setScalar(options.scale ?? 1.0);

  const hudHex = options.hudColorHex ?? '#00FF41';
  const mfdHex = options.mfdColorHex ?? '#10b981';
  const visorHex = options.visorColorHex ?? '#eab308';
  const helmetHex = options.helmetColorHex ?? '#f1f5f9';
  const isSidestick = options.sidestick ?? false;
  const isLowProfile = Boolean(options.lowProfileCanopy);
  const isX15 = options.cockpitVariant === 'x15';
  const combinerWidth = options.wideCombiner ? (isLowProfile ? 0.28 : 0.34) : isLowProfile ? 0.24 : 0.28;

  // Procedural PBR cockpit materials (woven carbon-fiber coaming, anodized matte metal frame, vintage krinkle panel for X-15)
  const carbonMaps = getCockpitPbrMaps('carbon-fiber');
  const metalMaps = getCockpitPbrMaps('matte-metal');
  const panelMaps = getCockpitPbrMaps(isX15 ? 'vintage-panel' : 'matte-metal');

  const coamingMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: carbonMaps.map,
    normalMap: carbonMaps.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: carbonMaps.roughnessMap,
    metalnessMap: carbonMaps.metalnessMap,
    roughness: 0.84,
    metalness: 0.18,
    envMapIntensity: 1.15,
  });
  const frameMat = new THREE.MeshStandardMaterial({
    color: isX15 ? '#e2e8f0' : '#f1f5f9',
    map: metalMaps.map,
    normalMap: metalMaps.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: metalMaps.roughnessMap,
    metalnessMap: metalMaps.metalnessMap,
    metalness: 0.72,
    roughness: 0.38,
    envMapIntensity: 1.25,
  });
  const panelMat = new THREE.MeshStandardMaterial({
    color: isX15 ? '#f1f5f9' : '#e2e8f0',
    map: panelMaps.map,
    normalMap: panelMaps.normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: panelMaps.roughnessMap,
    metalnessMap: panelMaps.metalnessMap,
    metalness: isX15 ? 0.30 : 0.44,
    roughness: isX15 ? 0.68 : 0.52,
    envMapIntensity: 1.18,
  });
  const screwChromeMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    metalness: 0.92,
    roughness: 0.24,
  });
  const mirrorGlassMat = new THREE.MeshPhysicalMaterial({
    color: '#cbd5e1',
    metalness: 0.94,
    roughness: 0.06,
    clearcoat: 0.85,
  });

  // Contoured anti-glare suede/carbon coaming cowling (center hood + angled cheek wings + recessed lip)
  const glareshield = new THREE.Mesh(
    new THREE.BoxGeometry(isLowProfile ? 0.36 : 0.42, 0.028, isLowProfile ? 0.24 : 0.28),
    coamingMat
  );
  glareshield.name = 'cockpit_glareshield';
  glareshield.position.set(0, -0.044, -0.75);
  glareshield.rotation.x = 0.08;

  const coamingWingL = new THREE.Mesh(
    new THREE.BoxGeometry(isLowProfile ? 0.13 : 0.18, 0.022, isLowProfile ? 0.20 : 0.24),
    coamingMat
  );
  coamingWingL.position.set(isLowProfile ? -0.195 : -0.245, -0.056, -0.72);
  coamingWingL.rotation.set(0.08, 0.22, 0.16);
  const coamingWingR = coamingWingL.clone();
  coamingWingR.position.x = isLowProfile ? 0.195 : 0.245;
  coamingWingR.rotation.y = -0.22;
  coamingWingR.rotation.z = -0.16;

  const coamingLip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.012, isLowProfile ? 0.38 : 0.44, 10),
    coamingMat
  );
  coamingLip.rotation.z = Math.PI / 2;
  coamingLip.position.set(0, -0.052, -0.612);

  // Angled main instrument panel console raised cleanly below brow
  const panelConsole = new THREE.Mesh(
    new THREE.BoxGeometry(isLowProfile ? 0.46 : 0.56, isLowProfile ? 0.14 : 0.185, 0.10),
    panelMat
  );
  panelConsole.position.set(0, isLowProfile ? -0.132 : -0.146, -0.68);
  panelConsole.rotation.x = -0.22;

  // Machined HUD collimator projector shroud & base cradle anchored onto glareshield
  const collimatorShroud = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.084, 0.032, 16), frameMat);
  collimatorShroud.position.set(0, -0.025, -0.74);
  const collimatorLensMat = new THREE.MeshBasicMaterial({ color: hudHex, transparent: true, opacity: 0.38 });
  const collimatorLens = new THREE.Mesh(new THREE.CircleGeometry(0.052, 16), collimatorLensMat);
  collimatorLens.rotation.x = -Math.PI / 2;
  collimatorLens.position.set(0, -0.008, -0.74);

  const hudCradleBase = new THREE.Mesh(new THREE.BoxGeometry(combinerWidth + 0.038, 0.024, 0.052), frameMat);
  hudCradleBase.position.set(0, 0.022, -0.692);
  hudCradleBase.rotation.x = -0.30;

  // Live updating 512x512 CanvasTexture MFD screens (omitted cleanly in X-15 vintage cockpit variant)
  const liveMfdLeft = createLiveCockpitMfd(mfdHex, 'left');
  const liveMfdRight = createLiveCockpitMfd(mfdHex, 'right');

  const mfdLeftMat = new THREE.MeshStandardMaterial({
    map: liveMfdLeft.texture,
    emissiveMap: liveMfdLeft.texture,
    emissive: '#ffffff',
    emissiveIntensity: 0.95,
    roughness: 0.22,
    metalness: 0.1,
  });
  const mfdRightMat = new THREE.MeshStandardMaterial({
    map: liveMfdRight.texture,
    emissiveMap: liveMfdRight.texture,
    emissive: '#ffffff',
    emissiveIntensity: 0.95,
    roughness: 0.22,
    metalness: 0.1,
  });

  const mfdLeft = new THREE.Mesh(new THREE.PlaneGeometry(0.165, 0.135), mfdLeftMat);
  mfdLeft.name = 'cockpit_mfd_left';
  mfdLeft.position.set(-0.145, -0.140, -0.625);
  mfdLeft.rotation.x = -0.22;
  mfdLeft.visible = !isX15;

  const mfdRight = new THREE.Mesh(new THREE.PlaneGeometry(0.165, 0.135), mfdRightMat);
  mfdRight.name = 'cockpit_mfd_right';
  mfdRight.position.set(0.145, -0.140, -0.625);
  mfdRight.rotation.x = -0.22;
  mfdRight.visible = !isX15;

  // Glossy anti-reflective glass panes directly over Left & Right MFD displays
  const instrumentGlassMat = createInstrumentGlassCoverMaterial({ tintHex: mfdHex, isCircularDial: false });
  const standbyGlassMat = createInstrumentGlassCoverMaterial({ tintHex: '#93c5fd', isCircularDial: true });
  const mfdGlassCoverL = new THREE.Mesh(new THREE.PlaneGeometry(0.167, 0.137), instrumentGlassMat);
  mfdGlassCoverL.name = 'cockpit_mfd_left_glass';
  mfdGlassCoverL.position.set(-0.145, -0.1394, -0.6222);
  mfdGlassCoverL.rotation.x = -0.22;
  mfdGlassCoverL.renderOrder = 6;
  mfdGlassCoverL.visible = !isX15;

  const mfdGlassCoverR = new THREE.Mesh(new THREE.PlaneGeometry(0.167, 0.137), instrumentGlassMat);
  mfdGlassCoverR.name = 'cockpit_mfd_right_glass';
  mfdGlassCoverR.position.set(0.145, -0.1394, -0.6222);
  mfdGlassCoverR.rotation.x = -0.22;
  mfdGlassCoverR.renderOrder = 6;
  mfdGlassCoverR.visible = !isX15;

  // Raised MFD bezels with crisp rim trim
  const mfdBezelL = new THREE.Mesh(new THREE.BoxGeometry(0.185, 0.155, 0.014), frameMat);
  mfdBezelL.position.set(-0.145, -0.140, -0.633);
  mfdBezelL.rotation.x = -0.22;
  mfdBezelL.visible = !isX15;
  const mfdBezelR = mfdBezelL.clone();
  mfdBezelR.position.x = 0.145;
  mfdBezelR.visible = !isX15;

  // Instanced 3D Hex Screws & Bezel Fasteners across main instrument panel
  const screwGeo = new THREE.CylinderGeometry(0.0032, 0.0032, 0.004, 6);
  screwGeo.rotateX(Math.PI / 2);
  const screwCoords: Array<[number, number, number]> = [
    [-0.255, -0.072, -0.642],
    [0.255, -0.072, -0.642],
    [-0.255, -0.206, -0.612],
    [0.255, -0.206, -0.612],
    [-0.048, -0.088, -0.638],
    [0.048, -0.088, -0.638],
    [-0.232, -0.140, -0.625],
    [0.232, -0.140, -0.625],
    [-0.056, -0.194, -0.615],
    [0.056, -0.194, -0.615],
  ];
  const bezelScrews = new THREE.InstancedMesh(screwGeo, screwChromeMat, screwCoords.length);
  bezelScrews.name = 'cockpit_bezel_screws';
  const screwDummy = new THREE.Object3D();
  screwCoords.forEach(([sx, sy, sz], idx) => {
    screwDummy.position.set(sx, sy, sz);
    screwDummy.rotation.set(-0.22, 0, 0);
    screwDummy.updateMatrix();
    bezelScrews.setMatrixAt(idx, screwDummy.matrix);
  });
  bezelScrews.instanceMatrix.needsUpdate = true;

  // Interior subtle cockpit fill PointLight (enabled strictly inside cockpit view for bezel & switch rim specular)
  const cockpitFillLight = new THREE.PointLight('#cfe8ff', 0.55, 1.9, 1.6);
  cockpitFillLight.name = 'cockpit_interior_fill_light';
  cockpitFillLight.position.set(0.05, 0.22, -0.18);
  cockpitFillLight.visible = false;

  // Center Standby ADI Gauge & Illuminated Rotary Switch Bank between Left/Right MFDs
  const standbyGaugeGroup = new THREE.Group();
  standbyGaugeGroup.name = 'cockpit_standby_gauge';
  standbyGaugeGroup.position.set(0, -0.140, -0.626);
  standbyGaugeGroup.rotation.x = -0.22;
  standbyGaugeGroup.visible = !isX15;
  const standbyBezel = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.034, 0.012, 16), frameMat);
  standbyBezel.rotation.x = Math.PI / 2;
  const standbyFace = new THREE.Mesh(
    new THREE.CircleGeometry(0.026, 16),
    new THREE.MeshBasicMaterial({ color: '#0c4a6e' })
  );
  standbyFace.position.z = 0.007;
  const standbyHorizonBar = new THREE.Mesh(
    new THREE.BoxGeometry(0.044, 0.003, 0.002),
    new THREE.MeshBasicMaterial({ color: '#e0f2fe' })
  );
  standbyHorizonBar.position.z = 0.008;
  const standbyGlassCover = new THREE.Mesh(new THREE.CircleGeometry(0.0285, 20), standbyGlassMat);
  standbyGlassCover.name = 'cockpit_standby_glass';
  standbyGlassCover.position.z = 0.011;
  standbyGlassCover.renderOrder = 6;
  standbyGaugeGroup.add(standbyBezel, standbyFace, standbyHorizonBar, standbyGlassCover);

  const switchBezelMat = new THREE.MeshBasicMaterial({
    color: mfdHex,
    transparent: true,
    opacity: 0.45,
  });
  const switchBankGroup = new THREE.Group();
  switchBankGroup.position.set(0, -0.205, -0.614);
  switchBankGroup.rotation.x = -0.22;
  for (const sx of [-0.030, -0.010, 0.010, 0.030]) {
    const knobBase = new THREE.Mesh(new THREE.CylinderGeometry(0.0075, 0.0075, 0.004, 10), switchBezelMat);
    knobBase.rotation.x = Math.PI / 2;
    knobBase.position.set(sx, 0, 0);
    const knobCap = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.006, 0.012, 8), frameMat);
    knobCap.rotation.x = Math.PI / 2;
    knobCap.position.set(sx, 0, 0.005);
    switchBankGroup.add(knobBase, knobCap);
  }

  // Night / dusk instrument floodlight strip tucked right under glareshield lip (US emerald green vs Su-57 teal vs Darkstar sky)
  const floodStripMat = new THREE.MeshBasicMaterial({
    color: mfdHex,
    transparent: true,
    opacity: 0.20,
  });
  const floodStrip = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.007, 0.010), floodStripMat);
  floodStrip.name = 'cockpit_nvg_floodlight';
  floodStrip.position.set(0, -0.060, -0.622);

  // 5-Lamp Eyebrow Annunciator Bar (MASTER CAUTION / PULL UP / STALL / G-LIMIT / GEAR)
  const cautionLampMat = new THREE.MeshBasicMaterial({ color: '#3b2408' });
  const gpwsLampMat = new THREE.MeshBasicMaterial({ color: '#2a0808' });
  const stallLampMat = new THREE.MeshBasicMaterial({ color: '#2a0808' });
  const gLimitLampMat = new THREE.MeshBasicMaterial({ color: '#3b2408' });
  const gearLampMat = new THREE.MeshBasicMaterial({ color: '#16a34a' });

  const masterCautionLamp = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.014, 0.012), cautionLampMat);
  masterCautionLamp.name = 'cockpit_caution_lamp';
  masterCautionLamp.position.set(-0.205, -0.043, -0.608);

  const gpwsLamp = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.014, 0.012), gpwsLampMat);
  gpwsLamp.name = 'cockpit_gpws_lamp';
  gpwsLamp.position.set(-0.158, -0.043, -0.608);

  const gLimitLamp = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.014, 0.012), gLimitLampMat);
  gLimitLamp.name = 'cockpit_glimit_lamp';
  gLimitLamp.position.set(0.112, -0.043, -0.608);

  const gearTransitLamp = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.014, 0.012), gearLampMat);
  gearTransitLamp.name = 'cockpit_gear_lamp';
  gearTransitLamp.position.set(0.154, -0.043, -0.608);

  const stallWarningLamp = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.014, 0.012), stallLampMat);
  stallWarningLamp.name = 'cockpit_stall_lamp';
  stallWarningLamp.position.set(0.202, -0.043, -0.608);

  // Multi-layer Optical HUD Combiner Glass (dichroic cyan-emerald AR coating + glass bevel rim highlights)
  const hudGlassMat = new THREE.MeshPhysicalMaterial({
    color: hudHex,
    emissive: hudHex,
    emissiveIntensity: 0.14,
    metalness: 0.02,
    roughness: 0.04,
    clearcoat: 0.85,
    clearcoatRoughness: 0.04,
    iridescence: 0.88,
    iridescenceIOR: 1.42,
    iridescenceThicknessMinimum: 180,
    iridescenceThicknessMaximum: 480,
    envMapIntensity: 0.65,
    transparent: true,
    opacity: 0.09,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const hudReticleMat = createCollimatedHudMaterial(hudHex);

  // Combiner placed cleanly on the forward line of sight above the glareshield & anchored to hudCradleBase
  const hudGlassY = isLowProfile ? 0.112 : 0.155;
  const hudGlassZ = -0.74;
  const hudGlassH = isLowProfile ? 0.165 : 0.23;
  const hudTilt = -0.44;

  const hudGlass = new THREE.Mesh(new THREE.PlaneGeometry(combinerWidth, hudGlassH), hudGlassMat);
  hudGlass.name = 'cockpit_hud_combiner_glass';
  hudGlass.position.set(0, hudGlassY, hudGlassZ);
  hudGlass.rotation.x = hudTilt;
  hudGlass.renderOrder = 10;

  const hudSheenMat = createHudCombinerSheenMaterial(hudHex);
  const hudGlassSheen = new THREE.Mesh(new THREE.PlaneGeometry(combinerWidth, hudGlassH), hudSheenMat);
  hudGlassSheen.name = 'cockpit_hud_combiner_sheen';
  hudGlassSheen.position.set(0, hudGlassY, hudGlassZ + 0.001);
  hudGlassSheen.rotation.x = hudTilt;
  hudGlassSheen.renderOrder = 10;

  const hudReticleOverlay = new THREE.Mesh(
    new THREE.PlaneGeometry(combinerWidth * 0.98, hudGlassH * 0.98),
    hudReticleMat
  );
  hudReticleOverlay.position.set(0, hudGlassY, hudGlassZ + 0.002);
  hudReticleOverlay.rotation.x = hudTilt;
  hudReticleOverlay.renderOrder = 10;

  // Machined combiner struts extending cleanly into hudCradleBase + glass thickness bevel highlights
  const hudFrameL = new THREE.Mesh(new THREE.BoxGeometry(0.011, hudGlassH + 0.06, 0.016), frameMat);
  hudFrameL.position.set(-(combinerWidth * 0.5 + 0.007), hudGlassY - 0.024, hudGlassZ + 0.011);
  hudFrameL.rotation.x = hudTilt;
  const hudFrameR = hudFrameL.clone();
  hudFrameR.position.x = combinerWidth * 0.5 + 0.007;

  // Physical Cockpit AoA Indexer Pod mounted onto left HUD combiner frame (Slow ▲ / On-Speed ● / Fast ▼)
  const aoaPodGroup = new THREE.Group();
  aoaPodGroup.name = 'cockpit_aoa_indexer';
  aoaPodGroup.position.set(-(combinerWidth * 0.5 + 0.026), hudGlassY - 0.01, hudGlassZ + 0.008);
  aoaPodGroup.rotation.x = hudTilt;
  const aoaPodHousing = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.068, 0.022), coamingMat);
  const aoaSlowMat = new THREE.MeshBasicMaterial({ color: '#450a0a' });
  const aoaOnMat = new THREE.MeshBasicMaterial({ color: '#22c55e' });
  const aoaFastMat = new THREE.MeshBasicMaterial({ color: '#451a03' });
  const aoaSlowLed = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.004), aoaSlowMat);
  aoaSlowLed.position.set(0, 0.020, 0.011);
  const aoaOnLed = new THREE.Mesh(new THREE.CircleGeometry(0.0065, 10), aoaOnMat);
  aoaOnLed.position.set(0, 0, 0.012);
  const aoaFastLed = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.004), aoaFastMat);
  aoaFastLed.position.set(0, -0.020, 0.011);
  aoaPodGroup.add(aoaPodHousing, aoaSlowLed, aoaOnLed, aoaFastLed);

  const hudEdgeMat = new THREE.MeshBasicMaterial({
    color: hudHex,
    transparent: true,
    opacity: 0.45,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const hudTopBevel = new THREE.Mesh(
    new THREE.BoxGeometry(combinerWidth + 0.012, 0.0038, 0.006),
    hudEdgeMat
  );
  hudTopBevel.position.set(
    0,
    hudGlassY + Math.cos(hudTilt) * (hudGlassH * 0.5),
    hudGlassZ + Math.sin(hudTilt) * (hudGlassH * 0.5)
  );
  hudTopBevel.renderOrder = 10;
  const hudEdgeL = new THREE.Mesh(new THREE.BoxGeometry(0.0032, hudGlassH, 0.006), hudEdgeMat);
  hudEdgeL.position.set(-(combinerWidth * 0.5), hudGlassY, hudGlassZ + 0.001);
  hudEdgeL.rotation.x = hudTilt;
  hudEdgeL.renderOrder = 10;
  const hudEdgeR = hudEdgeL.clone();
  hudEdgeR.position.x = combinerWidth * 0.5;
  hudEdgeR.renderOrder = 10;

  // Peripheral Cockpit Canopy Frame, Swept Windscreen Arch & Structurally Anchored Rear-View Mirrors (visible in cockpit mode only!)
  const interiorFrameGroup = new THREE.Group();
  interiorFrameGroup.name = 'cockpit_interior_canopy_frame';
  interiorFrameGroup.visible = false; // Never clips exterior fuselage/canopy in chase or orbit view

  const frameHalfW = isLowProfile ? 0.28 : 0.34;
  const sillL = new THREE.Mesh(new THREE.BoxGeometry(0.040, 0.038, 1.30), frameMat);
  sillL.position.set(-frameHalfW, -0.07, -0.44);
  const sillR = sillL.clone();
  sillR.position.x = frameHalfW;
  interiorFrameGroup.add(sillL, sillR);

  const bowZ = options.framelessCanopy ? -0.36 : -0.64;
  const bowRadius = isLowProfile ? 0.28 : 0.355;
  const upperCanopyBow = new THREE.Mesh(
    new THREE.TorusGeometry(bowRadius, options.framelessCanopy ? 0.012 : 0.018, 8, 26, Math.PI),
    frameMat
  );
  upperCanopyBow.name = 'cockpit_canopy_bow';
  upperCanopyBow.position.set(0, isLowProfile ? 0.02 : 0.05, bowZ);
  upperCanopyBow.rotation.x = options.framelessCanopy ? -0.14 : -0.46;
  interiorFrameGroup.add(upperCanopyBow);

  // Connect canopy bow legs solidly down into side sills (no gap at sill junctions)
  for (const side of [-1, 1] as const) {
    const bowFoot = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.14, 0.030), frameMat);
    bowFoot.position.set(side * (frameHalfW + 0.008), -0.01, bowZ);
    interiorFrameGroup.add(bowFoot);
  }

  // For framed canopies, add swept windscreen diagonal pillars from forward sill up to canopy bow
  if (!options.framelessCanopy) {
    for (const side of [-1, 1] as const) {
      const wsPillar = new THREE.Mesh(
        new THREE.BoxGeometry(0.022, isLowProfile ? 0.30 : 0.38, 0.024),
        frameMat
      );
      wsPillar.position.set(side * (frameHalfW - 0.035), isLowProfile ? 0.08 : 0.11, -0.74);
      wsPillar.rotation.x = -0.54;
      wsPillar.rotation.z = side * 0.22;
      interiorFrameGroup.add(wsPillar);
    }
  }

  // Dual side canopy mirrors + upper center mirror anchored via machined stalks directly onto bow/pillars
  const mirrorsGroup = new THREE.Group();
  mirrorsGroup.name = 'cockpit_mirrors';
  for (const side of [-1, 1] as const) {
    const mX = side * 0.258;
    const mY = 0.278;
    const mZ = options.framelessCanopy ? -0.39 : -0.58;
    const mHousing = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.026, 0.016), coamingMat);
    mHousing.position.set(mX, mY, mZ);
    mHousing.rotation.set(0.18, -side * 0.28, -side * 0.12);
    const mGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.050, 0.020), mirrorGlassMat);
    mGlass.position.set(0, 0, 0.009);
    mHousing.add(mGlass);

    // Rigid mirror mount stalk anchoring housing into the canopy bow / side arch
    const mStalk = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.008, 0.075, 8), frameMat);
    mStalk.position.set(side * 0.290, 0.288, options.framelessCanopy ? -0.365 : -0.605);
    mStalk.rotation.z = side * 1.18;
    mStalk.rotation.x = 0.28;
    mirrorsGroup.add(mHousing, mStalk);
  }
  const centerMirrorZ = options.framelessCanopy ? -0.375 : -0.57;
  const centerMirrorHousing = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.024, 0.016), coamingMat);
  centerMirrorHousing.position.set(0, 0.365, centerMirrorZ);
  centerMirrorHousing.rotation.x = 0.28;
  const centerMirrorGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.060, 0.018), mirrorGlassMat);
  centerMirrorGlass.position.set(0, 0, 0.009);
  centerMirrorHousing.add(centerMirrorGlass);
  const centerMirrorStalk = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.008, 0.048, 8), frameMat);
  centerMirrorStalk.position.set(0, 0.388, bowZ - 0.012);
  centerMirrorStalk.rotation.x = 0.35;
  mirrorsGroup.add(centerMirrorHousing, centerMirrorStalk);
  interiorFrameGroup.add(mirrorsGroup);

  if (options.armoredWindshield) {
    const armBarL = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.28, 0.020), frameMat);
    armBarL.position.set(-0.155, 0.105, -0.77);
    armBarL.rotation.x = -0.50;
    armBarL.rotation.z = -0.15;
    const armBarR = armBarL.clone();
    armBarR.position.x = 0.155;
    armBarR.rotation.z = 0.15;
    interiorFrameGroup.add(armBarL, armBarR);
  }

  // First-person canopy acrylic/quartz windshield dome with Fresnel grazing reflection, dichroic tint, rain/streaks & cloud mist
  const resolvedPreset: CanopyOpticsPresetId =
    options.canopyOpticsPreset ??
    (isX15
      ? 'x15-quartz'
      : options.framelessCanopy
      ? 'gold-ito'
      : options.armoredWindshield
      ? 'armored-clear'
      : 'cyan-ar');
  const canopyOpticsMat = createCockpitCanopyOpticsMaterial(getCanopyMicroScratchTexture(), {
    preset: resolvedPreset,
    dualPaneSplit: isX15,
  });
  const canopyOpticsMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.76, 28, 20, Math.PI * 0.14, Math.PI * 0.72, Math.PI * 0.10, Math.PI * 0.56),
    canopyOpticsMat
  );
  canopyOpticsMesh.name = 'cockpit_canopy_optics';
  canopyOpticsMesh.position.set(0, 0.05, -0.22);
  canopyOpticsMesh.scale.set(0.62, 0.70, 1.18);
  canopyOpticsMesh.rotation.y = Math.PI;
  canopyOpticsMesh.renderOrder = 11;
  canopyOpticsMesh.visible = false; // Enabled exclusively when inCockpit === true

  // Animated Flight Stick (sidestick or centerstick) & Throttle Quadrant + AB Gate Indicator + Rudder Pedals
  const controlStickPivot = new THREE.Group();
  controlStickPivot.name = 'cockpit_control_stick';
  controlStickPivot.position.set(isSidestick ? 0.25 : 0, -0.32, -0.28);
  const stickShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.019, 0.22, 8), frameMat);
  stickShaft.position.y = 0.11;
  const stickGrip = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.075, 0.045), coamingMat);
  stickGrip.position.set(0, 0.22, 0.005);
  const stickHat = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.010, 8), frameMat);
  stickHat.rotation.x = Math.PI / 2;
  stickHat.position.set(0, 0.245, 0.025);
  controlStickPivot.add(stickShaft, stickGrip, stickHat);

  const throttleBase = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.08, 0.24), frameMat);
  throttleBase.position.set(-0.26, -0.26, -0.28);
  const throttleScaleMat = new THREE.MeshBasicMaterial({
    color: mfdHex,
    transparent: true,
    opacity: 0.48,
  });
  const throttleScaleBar = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.004, 0.18), throttleScaleMat);
  throttleScaleBar.position.set(-0.222, -0.218, -0.28);
  const throttleLeverPivot = new THREE.Group();
  throttleLeverPivot.name = 'cockpit_throttle_lever';
  throttleLeverPivot.position.set(-0.26, -0.22, -0.28);
  const throttleArm = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.075, 0.022), frameMat);
  throttleArm.position.set(0, 0.036, 0);
  const throttleHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.092, 8), coamingMat);
  throttleHandle.rotation.z = Math.PI / 2;
  throttleHandle.position.set(0.01, 0.075, 0);
  throttleLeverPivot.add(throttleArm, throttleHandle);

  const rudderPedalL = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.095, 0.018), frameMat);
  rudderPedalL.position.set(-0.11, -0.33, -0.58);
  rudderPedalL.rotation.x = -0.35;
  const rudderPedalR = rudderPedalL.clone();
  rudderPedalR.position.x = 0.11;

  const pilotHelmet = new THREE.Mesh(
    new THREE.SphereGeometry(0.17, 14, 12),
    new THREE.MeshStandardMaterial({ color: helmetHex, roughness: 0.26, metalness: 0.25 })
  );
  pilotHelmet.position.set(0, 0.04, 0.04);

  const pilotVisor = new THREE.Mesh(
    new THREE.SphereGeometry(0.175, 12, 10, -0.7, 1.4, 0.7, 0.8),
    new THREE.MeshPhysicalMaterial({ color: visorHex, metalness: 0.86, roughness: 0.12 })
  );
  pilotVisor.position.set(0, 0.04, 0.03);
  pilotVisor.rotation.y = Math.PI;

  const seatHeadrest = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.44, 0.14), frameMat);
  seatHeadrest.position.set(0, -0.02, 0.34);

  const ejectHandle = new THREE.Mesh(
    new THREE.TorusGeometry(0.042, 0.011, 6, 10),
    new THREE.MeshBasicMaterial({ color: '#facc15' })
  );
  ejectHandle.position.set(0, -0.2, -0.22);

  detailGroup.add(
    glareshield,
    coamingWingL,
    coamingWingR,
    coamingLip,
    panelConsole,
    collimatorShroud,
    collimatorLens,
    hudCradleBase,
    mfdBezelL,
    mfdBezelR,
    mfdLeft,
    mfdRight,
    mfdGlassCoverL,
    mfdGlassCoverR,
    bezelScrews,
    cockpitFillLight,
    standbyGaugeGroup,
    switchBankGroup,
    floodStrip,
    masterCautionLamp,
    gpwsLamp,
    gLimitLamp,
    gearTransitLamp,
    stallWarningLamp,
    hudGlass,
    hudGlassSheen,
    hudReticleOverlay,
    hudFrameL,
    hudFrameR,
    aoaPodGroup,
    hudTopBevel,
    hudEdgeL,
    hudEdgeR,
    interiorFrameGroup,
    canopyOpticsMesh,
    controlStickPivot,
    throttleBase,
    throttleScaleBar,
    throttleLeverPivot,
    rudderPedalL,
    rudderPedalR,
    pilotHelmet,
    pilotVisor,
    seatHeadrest,
    ejectHandle
  );

  let lastMfdRedrawSec = -1;

  const update = (params: CockpitUpdateParams) => {
    const day = THREE.MathUtils.clamp(Number.isFinite(params.daylightFactor) ? params.daylightFactor : 1.0, 0.05, 1.0);
    const nightBoost = 1.0 - day;

    // Backlit MFDs & HUD optics adapt dynamically between blazing noon glare and NVG night glow
    const mfdEmissive = 0.78 + nightBoost * 0.78;
    mfdLeftMat.emissiveIntensity = mfdEmissive;
    mfdRightMat.emissiveIntensity = mfdEmissive;

    const sunGlareVal = THREE.MathUtils.clamp(params.sunGlare ?? day * 0.45, 0.05, 1.0);
    hudGlassMat.opacity = 0.065 + day * 0.055;
    hudGlassMat.emissiveIntensity = 0.14 + nightBoost * 0.24;
    hudSheenMat.uniforms.uDaylight.value = day;
    hudSheenMat.uniforms.uSunGlare.value = sunGlareVal;
    hudReticleMat.uniforms.uOpacity.value = 0.34 + nightBoost * 0.44;
    hudEdgeMat.opacity = 0.30 + day * 0.28;
    collimatorLensMat.opacity = 0.28 + nightBoost * 0.32;
    floodStripMat.opacity = 0.07 + nightBoost * 0.76;
    switchBezelMat.opacity = 0.18 + nightBoost * 0.68;

    const reflScale = params.enableReflections === false ? 0.0 : 1.0;
    instrumentGlassMat.uniforms.uDaylight.value = day;
    instrumentGlassMat.uniforms.uSunGlare.value = sunGlareVal;
    instrumentGlassMat.uniforms.uReflectScale.value = reflScale;
    standbyGlassMat.uniforms.uDaylight.value = day;
    standbyGlassMat.uniforms.uSunGlare.value = sunGlareVal;
    standbyGlassMat.uniforms.uReflectScale.value = reflScale;

    // Standby attitude horizon bar tracks aircraft roll & pitch
    standbyHorizonBar.rotation.z = THREE.MathUtils.clamp(-((params.rollDeg ?? 0) * Math.PI) / 180, -1.2, 1.2);
    standbyHorizonBar.position.y = THREE.MathUtils.clamp((params.pitchDeg ?? 0) * -0.0005, -0.015, 0.015);

    // Physical AoA Indexer Pod live guidance
    const aoa = params.aoaDeg ?? 8.5;
    const isSlow = aoa > 13.5;
    const isOnSpeed = aoa >= 9.5 && aoa <= 13.5;
    const isFast = aoa < 9.5;
    aoaSlowMat.color.setHex(isSlow ? 0xff2a2a : 0x380808);
    aoaOnMat.color.setHex(isOnSpeed ? 0x22c55e : 0x0b2914);
    aoaFastMat.color.setHex(isFast ? 0xf59e0b : 0x381a04);

    // First-person canopy shader, interior fill light & frame visible strictly inside cockpit view
    const showCanopyOptics = Boolean(params.inCockpit);
    canopyOpticsMesh.visible = showCanopyOptics;
    cockpitFillLight.visible = showCanopyOptics && reflScale > 0.5;
    cockpitFillLight.intensity = 0.32 + day * 0.38;
    if (params.inCockpit !== undefined) {
      interiorFrameGroup.visible = showCanopyOptics;
    }
    if (showCanopyOptics) {
      canopyOpticsMat.uniforms.uTime.value = params.timeSec;
      canopyOpticsMat.uniforms.uWetness.value = THREE.MathUtils.clamp(params.weatherWetness ?? 0, 0, 1);
      canopyOpticsMat.uniforms.uSnowMix.value = params.isPrecipSnow ? 1.0 : 0.0;
      canopyOpticsMat.uniforms.uCloudMist.value = THREE.MathUtils.clamp(params.cloudMist ?? 0, 0, 1);
      canopyOpticsMat.uniforms.uSunGlare.value = sunGlareVal * reflScale;
      canopyOpticsMat.uniforms.uSpeedStreak.value = THREE.MathUtils.clamp((params.speedKmh ?? 220) / 680, 0.05, 1.0);
      canopyOpticsMat.uniforms.uDaylight.value = day;
      canopyOpticsMat.uniforms.uDefogClear.value = THREE.MathUtils.clamp(params.defogLevel ?? 0.85, 0.1, 1.0);
      canopyOpticsMat.uniforms.uReflectScale.value = reflScale;
      if (
        params.sunDirLocalX !== undefined &&
        params.sunDirLocalY !== undefined &&
        params.sunDirLocalZ !== undefined
      ) {
        canopyOpticsMat.uniforms.uSunDirLocal.value.set(
          params.sunDirLocalX,
          params.sunDirLocalY,
          params.sunDirLocalZ
        );
      }
    }

    // 5-Lamp Annunciator logic
    const blinkFast = Math.sin(params.timeSec * 14.0) > 0;
    const stallActive = params.isStalled;
    const highG = params.gForce > 7.2 || params.gForce < -2.0;
    const gpwsActive = Boolean(params.gpwsActive);

    stallLampMat.color.setHex(stallActive ? (blinkFast ? 0xff2222 : 0x550808) : 0x260808);
    gpwsLampMat.color.setHex(gpwsActive ? (blinkFast ? 0xff1e1e : 0x600606) : 0x240707);
    gLimitLampMat.color.setHex(highG ? (blinkFast ? 0xf59e0b : 0x78350f) : 0x291a06);
    cautionLampMat.color.setHex(
      highG || stallActive || gpwsActive ? (blinkFast ? 0xfbbf24 : 0x78350f) : 0x301e07
    );
    gearLampMat.color.setHex(
      params.gearTransit
        ? blinkFast
          ? 0xf59e0b
          : 0x451a03
        : params.gearDown === false
        ? 0x0b2916
        : 0x22c55e
    );

    // Animate physical stick, AB-detent throttle & rudder pedals
    controlStickPivot.rotation.x = THREE.MathUtils.clamp((params.pitch ?? 0) * 0.28, -0.34, 0.34);
    controlStickPivot.rotation.z = THREE.MathUtils.clamp(-(params.roll ?? 0) * 0.30, -0.34, 0.34);
    const thr = THREE.MathUtils.clamp(params.throttle, 0, 1);
    const abDetentLift = thr > 0.85 ? 0.010 : 0.0;
    throttleLeverPivot.position.y = -0.22 + abDetentLift;
    throttleLeverPivot.rotation.x = THREE.MathUtils.lerp(0.32, -0.38, thr);
    throttleScaleMat.color.set(thr > 0.85 ? '#f59e0b' : mfdHex);
    throttleScaleMat.opacity = (thr > 0.85 ? 0.85 : 0.26) + nightBoost * 0.45;

    const yawOffsetM = THREE.MathUtils.clamp(params.yaw ?? 0, -1, 1) * 0.032;
    rudderPedalL.position.z = -0.58 - yawOffsetM;
    rudderPedalR.position.z = -0.58 + yawOffsetM;

    // Live ~15 Hz CanvasTexture redraw for Left PFD & Right Tactical Radar while in cockpit (skip for X-15 vintage cockpit)
    if (!isX15 && showCanopyOptics && (lastMfdRedrawSec < 0 || params.timeSec - lastMfdRedrawSec >= 0.065)) {
      lastMfdRedrawSec = params.timeSec;
      if (liveMfdLeft.ctx) {
        drawCockpitLeftMfd(
          liveMfdLeft.ctx,
          mfdHex,
          params.pitchDeg ?? 0,
          params.rollDeg ?? 0,
          thr,
          params.mach ?? 0.5,
          params.gForce,
          params.stagnationTempCelsius ?? params.skinTempCelsius,
          params.thermalLoadRatio,
          params.thermalWarn
        );
        liveMfdLeft.texture.needsUpdate = true;
      }
      if (liveMfdRight.ctx) {
        drawCockpitRightMfd(
          liveMfdRight.ctx,
          mfdHex,
          params.timeSec,
          params.headingDeg ?? 0,
          Boolean(params.hasLockedTarget),
          params.speedKmh ?? 450
        );
        liveMfdRight.texture.needsUpdate = true;
      }
    }
  };

  const setInteriorVisible = (visible: boolean) => {
    interiorFrameGroup.visible = visible;
    canopyOpticsMesh.visible = visible;
    cockpitFillLight.visible = visible;
  };

  return {
    detailGroup,
    occludingMeshes: [pilotHelmet, pilotVisor, seatHeadrest],
    interiorFrameGroup,
    setInteriorVisible,
    update,
  };
}
