/**
 * Pure two-stage soft-body denting & component breakup physics model.
 * Stage 1 (Light/Medium Impact): local inward vertex denting + subtle wrinkle within maxDentM.
 * Stage 2 (Heavy Impact / Accumulated Impulse): structural part detachment into independent
 * rigid-body debris with gravity, drag, bounce restitution, friction sliding, and aero bias.
 *
 * Strictly pure TypeScript (zero DOM / Three.js imports) for deterministic node:test verification.
 */

import type { EffectiveQualityLevel } from '../utils/performanceSystems';

export const SOFTBODY_BREAKUP_STORAGE_KEY = 'sim_softbody_breakup_mode_v1';

export type BreakupPartId =
  | 'nose'
  | 'left_wing'
  | 'right_wing'
  | 'left_tail'
  | 'right_tail'
  | 'vtail_left'
  | 'vtail_right'
  | 'engine_left'
  | 'engine_right'
  | 'engine_center'
  | 'gear'
  | 'fuselage_aft';

export type BreakupSeverity = 'none' | 'dent' | 'breakup';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface SoftbodyQualityBudget {
  maxDebris: number;
  particleDensity: number;
  deformFrameStride: number;
  maxDeformVerticesPerHit: number;
  maxSmokeAnchors: number;
  shardCountPerBreakup: number;
}

export interface BreakupPartSpec {
  id: BreakupPartId;
  labelZh: string;
  /** Single-hit impact speed (m/s) that immediately shears the part off. */
  singleHitBreakSpeedMs: number;
  /** Accumulated impulse proxy (m/s equivalent) that shears the part off via fatigue. */
  breakImpulseThreshold: number;
  /** Typical socket center in aircraft local coords (meters, nose = -Z, right = +X, up = +Y). */
  fallbackLocalSocket: Vec3Like;
  /** Emits fire + heavy dark smoke from both broken root socket and detached piece. */
  isFuelOrEngine: boolean;
}

export const BREAKUP_PART_SPECS: Readonly<Record<BreakupPartId, BreakupPartSpec>> = {
  nose: {
    id: 'nose',
    labelZh: '機鼻雷達罩',
    singleHitBreakSpeedMs: 14.0,
    breakImpulseThreshold: 19.0,
    fallbackLocalSocket: { x: 0, y: 0, z: -6.2 },
    isFuelOrEngine: false,
  },
  left_wing: {
    id: 'left_wing',
    labelZh: '左主翼',
    singleHitBreakSpeedMs: 12.5,
    breakImpulseThreshold: 17.5,
    fallbackLocalSocket: { x: -3.2, y: 0, z: 0.4 },
    isFuelOrEngine: true,
  },
  right_wing: {
    id: 'right_wing',
    labelZh: '右主翼',
    singleHitBreakSpeedMs: 12.5,
    breakImpulseThreshold: 17.5,
    fallbackLocalSocket: { x: 3.2, y: 0, z: 0.4 },
    isFuelOrEngine: true,
  },
  left_tail: {
    id: 'left_tail',
    labelZh: '左水平尾翼',
    singleHitBreakSpeedMs: 11.5,
    breakImpulseThreshold: 15.5,
    fallbackLocalSocket: { x: -1.8, y: 0, z: 6.4 },
    isFuelOrEngine: false,
  },
  right_tail: {
    id: 'right_tail',
    labelZh: '右水平尾翼',
    singleHitBreakSpeedMs: 11.5,
    breakImpulseThreshold: 15.5,
    fallbackLocalSocket: { x: 1.8, y: 0, z: 6.4 },
    isFuelOrEngine: false,
  },
  vtail_left: {
    id: 'vtail_left',
    labelZh: '左垂直尾翼',
    singleHitBreakSpeedMs: 11.5,
    breakImpulseThreshold: 15.5,
    fallbackLocalSocket: { x: -1.4, y: 0.8, z: 5.5 },
    isFuelOrEngine: false,
  },
  vtail_right: {
    id: 'vtail_right',
    labelZh: '右垂直尾翼',
    singleHitBreakSpeedMs: 11.5,
    breakImpulseThreshold: 15.5,
    fallbackLocalSocket: { x: 1.4, y: 0.8, z: 5.5 },
    isFuelOrEngine: false,
  },
  engine_left: {
    id: 'engine_left',
    labelZh: '左發動機',
    singleHitBreakSpeedMs: 13.0,
    breakImpulseThreshold: 18.0,
    fallbackLocalSocket: { x: -1.4, y: 0, z: 7.4 },
    isFuelOrEngine: true,
  },
  engine_right: {
    id: 'engine_right',
    labelZh: '右發動機',
    singleHitBreakSpeedMs: 13.0,
    breakImpulseThreshold: 18.0,
    fallbackLocalSocket: { x: 1.4, y: 0, z: 7.4 },
    isFuelOrEngine: true,
  },
  engine_center: {
    id: 'engine_center',
    labelZh: '主發動機噴口',
    singleHitBreakSpeedMs: 13.0,
    breakImpulseThreshold: 18.0,
    fallbackLocalSocket: { x: 0, y: 0, z: 7.2 },
    isFuelOrEngine: true,
  },
  gear: {
    id: 'gear',
    labelZh: '起落架',
    singleHitBreakSpeedMs: 10.5,
    breakImpulseThreshold: 14.0,
    fallbackLocalSocket: { x: 0, y: -1.4, z: 0.2 },
    isFuelOrEngine: false,
  },
  fuselage_aft: {
    id: 'fuselage_aft',
    labelZh: '機身中後段',
    singleHitBreakSpeedMs: 18.5,
    breakImpulseThreshold: 28.0,
    fallbackLocalSocket: { x: 0, y: 0, z: 1.6 },
    isFuelOrEngine: true,
  },
};

export interface BreakupPartState {
  id: BreakupPartId;
  accumulatedImpulse: number;
  dentLevel: number; // 0..1
  detached: boolean;
}

export interface SoftbodyDamageState {
  parts: Record<BreakupPartId, BreakupPartState>;
  totalHits: number;
  dentCount: number;
  detachedCount: number;
  lastSeverity: BreakupSeverity;
  lastHitPartId: BreakupPartId | null;
  lastHitSpeedMs: number;
  airframeHealthPct: number; // 100 -> 15
}

export interface BreakupAeroBias {
  rollBias: number; // rad/s^2 equivalent roll asymmetry torque [-1.4, 1.4]
  yawBias: number; // rad/s^2 equivalent yaw asymmetry torque [-1.0, 1.0]
  pitchBias: number; // rad/s^2 equivalent pitch tumble bias [-1.1, 1.1]
  liftScale: number; // [0.0, 1.0] -> 0 when both wings lost or fuselage split
  thrustScale: number; // [0.0, 1.0] -> 0 when center engine lost or fuselage severed
  controlScale: number; // [0.05, 1.0] -> severe control loss without wings/tails/fuselage
  pitchStabilityScale: number; // [0.06, 1.0] -> lost when horizontal tail or fuselage breaks
  yawStabilityScale: number; // [0.06, 1.0] -> lost when vertical tail or fuselage breaks
  extraDragDelta: number; // [0, 0.55] -> massive drag from torn wings/fuselage
  gearDisabled: boolean;
  fuselageSplit: boolean;
  bothWingsLost: boolean;
  tailLost: boolean;
  forcedStallTumble: boolean;
  detachedLabels: string[];
  dentedPartsCount: number;
}

export interface DebrisKinematicsState {
  pos: Vec3Like;
  vel: Vec3Like;
  rotEuler: Vec3Like;
  angVel: Vec3Like;
  radiusM: number;
  ageSec: number;
  onGround: boolean;
  bounceCount: number;
  isEngineOrFuel: boolean;
}

export interface ImpactEvalInput {
  localPoint: Vec3Like;
  localNormal: Vec3Like;
  impactSpeedMs: number;
  /** Optional explicit part hint from flightModel groundScrape.kind or node mapping. */
  partHint?: BreakupPartId | 'fuselage' | 'belly' | 'tail' | 'engine' | 'wing';
  /** Parts actually present on the current aircraft model. */
  availableParts?: ReadonlyArray<BreakupPartId>;
  /** Whether impact occurred on water (cushions slightly compared to asphalt/rock). */
  isWater?: boolean;
}

export interface ImpactEvalResult {
  severity: BreakupSeverity;
  primaryPartId: BreakupPartId;
  dentStrength: number; // 0..1
  dentRadiusM: number;
  newlyDetached: BreakupPartId[];
  cameraShakeAmp: number; // 0..0.85
  sfxIntensity: number; // 0..1
}

export type PaperDollPartStatus = 'intact' | 'dented' | 'detached';

export interface SoftbodyPaperDollSnapshot {
  nose: PaperDollPartStatus;
  leftWing: PaperDollPartStatus;
  rightWing: PaperDollPartStatus;
  tail: PaperDollPartStatus;
  fuselage: PaperDollPartStatus;
  engines: PaperDollPartStatus;
  gear: PaperDollPartStatus;
  liftPct: number;
  thrustPct: number;
  healthPct: number;
  rollDir: 'L' | 'R' | null;
  isDestroyed: boolean;
}

export interface VertexDentInput {
  restPos: Vec3Like;
  currentPos: Vec3Like;
  hitPos: Vec3Like;
  hitNormal: Vec3Like;
  radiusM: number;
  strengthM: number;
  maxDentM: number;
}

export const ALL_BREAKUP_PART_IDS: ReadonlyArray<BreakupPartId> = [
  'nose',
  'left_wing',
  'right_wing',
  'left_tail',
  'right_tail',
  'vtail_left',
  'vtail_right',
  'engine_left',
  'engine_right',
  'engine_center',
  'gear',
  'fuselage_aft',
];

function safeFinite(v: number, fallback: number = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

export function loadSoftbodyBreakupEnabled(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem(SOFTBODY_BREAKUP_STORAGE_KEY);
    if (raw === null) return false;
    return raw === '1' || raw === 'true';
  } catch {
    return false;
  }
}

export function saveSoftbodyBreakupEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SOFTBODY_BREAKUP_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore restricted storage contexts
  }
}

export function getSoftbodyQualityBudget(
  level: EffectiveQualityLevel
): SoftbodyQualityBudget {
  switch (level) {
    case 'LOW':
      return {
        maxDebris: 5,
        particleDensity: 0.55,
        deformFrameStride: 3,
        maxDeformVerticesPerHit: 320,
        maxSmokeAnchors: 4,
        shardCountPerBreakup: 8,
      };
    case 'MED':
      return {
        maxDebris: 9,
        particleDensity: 0.85,
        deformFrameStride: 2,
        maxDeformVerticesPerHit: 700,
        maxSmokeAnchors: 6,
        shardCountPerBreakup: 16,
      };
    case 'HIGH':
    default:
      return {
        maxDebris: 14,
        particleDensity: 1.0,
        deformFrameStride: 1,
        maxDeformVerticesPerHit: 1350,
        maxSmokeAnchors: 9,
        shardCountPerBreakup: 26,
      };
  }
}

export function createInitialSoftbodyDamageState(): SoftbodyDamageState {
  const parts = {} as Record<BreakupPartId, BreakupPartState>;
  for (const id of ALL_BREAKUP_PART_IDS) {
    parts[id] = {
      id,
      accumulatedImpulse: 0,
      dentLevel: 0,
      detached: false,
    };
  }
  return {
    parts,
    totalHits: 0,
    dentCount: 0,
    detachedCount: 0,
    lastSeverity: 'none',
    lastHitPartId: null,
    lastHitSpeedMs: 0,
    airframeHealthPct: 100,
  };
}

/**
 * Classifies an aircraft local-space node name (built-in or GLB) into a detachable part slot.
 * Returns null for core fuselage, cockpit, lights, or unknown structural roots.
 */
export function classifyNodeNameToBreakupPart(
  name: string,
  localCenterX: number,
  localCenterZ: number
): BreakupPartId | null {
  const lower = name.toLowerCase();
  if (!lower) return null;

  // Recognize explicitly split aft/rear fuselage nodes before excluding core front fuselage
  if (
    lower.includes('fuselage_aft') ||
    lower.includes('aft_fuselage') ||
    lower.includes('rear_fuselage') ||
    lower.includes('fuselage_rear') ||
    lower.includes('fuselage_back') ||
    lower.includes('tail_boom') ||
    lower.includes('tail_section') ||
    lower.includes('mid_fuselage_aft')
  ) {
    return 'fuselage_aft';
  }

  // Never detach cockpit interior, exterior lights, canopy, or main front fuselage core
  if (
    lower.includes('cockpit') ||
    lower.includes('flight_deck') ||
    lower.includes('canopy') ||
    lower.includes('windscreen') ||
    lower.includes('ext_lights') ||
    lower.includes('cabin_windows') ||
    lower.includes('racoon_mask') ||
    lower.includes('fuselage') ||
    lower.includes('plasma_sheath') ||
    lower.includes('thermal_glow')
  ) {
    return null;
  }

  if (lower.includes('landing_gear') || lower === 'gear' || lower.includes('gear_group')) {
    return 'gear';
  }

  const isLeft = lower.includes('left') || lower.includes('_l_') || lower.endsWith('_l') || localCenterX < -0.25;
  const isRight = lower.includes('right') || lower.includes('_r_') || lower.endsWith('_r') || localCenterX > 0.25;

  if (
    lower.includes('engine') ||
    lower.includes('nozzle') ||
    lower.includes('tf34') ||
    lower.includes('trent') ||
    lower.includes('exhaust_nozzle_assembly') ||
    lower.includes('tvc_paddle') ||
    lower.includes('tvc_nozzle') ||
    lower.includes('tvc_gimbal') ||
    lower.includes('xlr99')
  ) {
    if (lower.includes('_0') && !lower.includes('left') && !lower.includes('right')) {
      return Math.abs(localCenterX) < 0.35 ? 'engine_center' : localCenterX < 0 ? 'engine_left' : 'engine_right';
    }
    if (lower.includes('_1') && !lower.includes('left') && !lower.includes('right')) {
      return localCenterX > 0 ? 'engine_right' : 'engine_left';
    }
    if (isLeft && Math.abs(localCenterX) >= 0.35) return 'engine_left';
    if (isRight && Math.abs(localCenterX) >= 0.35) return 'engine_right';
    return 'engine_center';
  }

  if (lower.includes('vtail') || lower.includes('vertical') || lower.includes('rudder') || lower.includes('upper_fin') || lower.includes('ventral_fin')) {
    if (localCenterX < -0.25 || lower.includes('left')) return 'vtail_left';
    if (localCenterX > 0.25 || lower.includes('right')) return 'vtail_right';
    return 'vtail_left';
  }

  if (
    lower.includes('htail') ||
    lower.includes('horizontal') ||
    lower.includes('stabilator') ||
    lower.includes('elevator') ||
    lower.includes('tailplane')
  ) {
    if (lower.includes('right') || localCenterX > 0.25) return 'right_tail';
    return 'left_tail';
  }

  if (
    lower.includes('wing') ||
    lower.includes('aileron') ||
    lower.includes('flaperon') ||
    lower.includes('leading_edge_flap') ||
    lower.includes('flap_')
  ) {
    if (lower.includes('ordnance')) return isLeft ? 'left_wing' : 'right_wing';
    if (lower.includes('right') || localCenterX > 0.25) return 'right_wing';
    if (lower.includes('left') || localCenterX < -0.25) return 'left_wing';
    return null;
  }

  if (lower.includes('nose') || lower.includes('radome') || lower.includes('qball') || lower.includes('irst') || lower.includes('gau8')) {
    return 'nose';
  }

  // Fallback for strongly forward nose fairing
  if (localCenterZ < -5.2 && Math.abs(localCenterX) < 0.8 && lower.includes('cap')) {
    return 'nose';
  }

  return null;
}

/**
 * Selects the closest logical aircraft part from a local impact coordinate & hint.
 */
export function selectImpactPart(
  localPoint: Vec3Like,
  partHint?: ImpactEvalInput['partHint'],
  availableParts?: ReadonlyArray<BreakupPartId>
): BreakupPartId {
  const x = safeFinite(localPoint.x, 0);
  const y = safeFinite(localPoint.y, 0);
  const z = safeFinite(localPoint.z, 0);
  const availSet = availableParts && availableParts.length > 0 ? new Set(availableParts) : null;
  const pick = (candidate: BreakupPartId): BreakupPartId | null => {
    if (!availSet || availSet.has(candidate)) return candidate;
    return null;
  };

  if (partHint && partHint in BREAKUP_PART_SPECS) {
    const direct = pick(partHint as BreakupPartId);
    if (direct) return direct;
  }

  if (partHint === 'wing') {
    const side: BreakupPartId = x < 0 ? 'left_wing' : 'right_wing';
    const picked = pick(side) || pick(x < 0 ? 'right_wing' : 'left_wing');
    if (picked) return picked;
  } else if (partHint === 'engine') {
    const preferred: BreakupPartId =
      Math.abs(x) < 0.55 ? 'engine_center' : x < 0 ? 'engine_left' : 'engine_right';
    const picked =
      pick(preferred) ||
      pick('engine_center') ||
      pick('engine_left') ||
      pick('engine_right');
    if (picked) return picked;
  } else if (partHint === 'tail') {
    const preferred: BreakupPartId = x < 0 ? 'left_tail' : 'right_tail';
    const picked =
      pick(preferred) ||
      pick(x < 0 ? 'vtail_left' : 'vtail_right') ||
      pick('left_tail') ||
      pick('right_tail');
    if (picked) return picked;
  } else if (partHint === 'fuselage') {
    const aftPick = pick('fuselage_aft');
    if (aftPick) return aftPick;
  } else if (partHint === 'belly') {
    if (y < -0.5 && Math.abs(z) < 3.5) {
      const gearPick = pick('gear');
      if (gearPick) return gearPick;
    }
  }

  // Spatial heuristic in local coords (nose = -Z, tail = +Z, left = -X, right = +X)
  if (z < -3.5) {
    const p = pick('nose');
    if (p) return p;
  }
  if (Math.abs(x) > 1.8 && z < 4.5) {
    const p = pick(x < 0 ? 'left_wing' : 'right_wing');
    if (p) return p;
  }
  if (z > 4.2) {
    const p =
      (y > 0.35 ? pick(x < 0 ? 'vtail_left' : 'vtail_right') : null) ||
      pick(x < 0 ? 'left_tail' : 'right_tail') ||
      pick(Math.abs(x) < 0.55 ? 'engine_center' : x < 0 ? 'engine_left' : 'engine_right');
    if (p) return p;
  }
  if (y < -0.45 && Math.abs(z) <= 3.5) {
    const p = pick('gear');
    if (p) return p;
  }

  // Nearest available fallback socket
  const candidates = availSet ? Array.from(availSet) : [...ALL_BREAKUP_PART_IDS];
  let bestId: BreakupPartId = candidates[0] ?? 'nose';
  let bestDistSq = Infinity;
  for (const id of candidates) {
    const s = BREAKUP_PART_SPECS[id].fallbackLocalSocket;
    const dx = x - s.x;
    const dy = y - s.y;
    const dz = z - s.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestId = id;
    }
  }
  return bestId;
}

/**
 * Evaluates a two-stage impact (Stage 1: dent, Stage 2: detach) and updates damage state in place.
 */
export function evaluateSoftbodyImpact(
  state: SoftbodyDamageState,
  input: ImpactEvalInput
): ImpactEvalResult {
  const speedMs = Math.max(0, safeFinite(input.impactSpeedMs, 0));
  const waterDamp = input.isWater ? 0.62 : 1.0;
  const effSpeed = speedMs * waterDamp;

  const primaryPartId = selectImpactPart(
    input.localPoint,
    input.partHint,
    input.availableParts
  );

  // Ignore negligible bumps / smooth taxi contact
  if (effSpeed < 3.0) {
    return {
      severity: 'none',
      primaryPartId,
      dentStrength: 0,
      dentRadiusM: 0,
      newlyDetached: [],
      cameraShakeAmp: 0,
      sfxIntensity: 0,
    };
  }

  const partState = state.parts[primaryPartId];
  const spec = BREAKUP_PART_SPECS[primaryPartId];
  const newlyDetached: BreakupPartId[] = [];

  state.totalHits += 1;
  state.lastHitPartId = primaryPartId;
  state.lastHitSpeedMs = effSpeed;

  // Stage 1: dent accumulation (capped 0..1)
  const dentDelta = clamp((effSpeed - 2.6) / 11.5, 0.08, 0.82);
  partState.dentLevel = clamp(partState.dentLevel + dentDelta, 0, 1);
  partState.accumulatedImpulse = clamp(partState.accumulatedImpulse + effSpeed, 0, 180);
  state.dentCount += 1;

  const isCoreHit =
    primaryPartId === 'nose' ||
    primaryPartId === 'fuselage_aft' ||
    input.partHint === 'fuselage' ||
    input.partHint === 'nose';
  const dentStrength = clamp(
    0.22 + (effSpeed - 2.8) / (isCoreHit ? 11.5 : 13.5),
    0.18,
    1.0
  );
  const dentRadiusM = clamp(
    (isCoreHit ? 1.65 : 1.35) + effSpeed * (isCoreHit ? 0.11 : 0.085),
    1.4,
    4.2
  );

  // Stage 2: structural breakup threshold check
  const shouldBreakPrimary =
    !partState.detached &&
    (effSpeed >= spec.singleHitBreakSpeedMs ||
      partState.accumulatedImpulse >= spec.breakImpulseThreshold);

  if (shouldBreakPrimary) {
    partState.detached = true;
    newlyDetached.push(primaryPartId);
    state.detachedCount += 1;

    // Very violent crash (>= 18 m/s) can also shear an adjacent companion component
    if (effSpeed >= 18.0 && input.availableParts && input.availableParts.length > 1) {
      const hitS = BREAKUP_PART_SPECS[primaryPartId].fallbackLocalSocket;
      const oppositeWing: BreakupPartId | null =
        primaryPartId === 'left_wing'
          ? 'right_wing'
          : primaryPartId === 'right_wing'
          ? 'left_wing'
          : null;
      const companions = input.availableParts
        .filter((id) => {
          if (id === primaryPartId || state.parts[id].detached) return false;
          if (oppositeWing && id === oppositeWing && effSpeed < 32.0) return false;
          return true;
        })
        .sort((a, b) => {
          const sa = BREAKUP_PART_SPECS[a].fallbackLocalSocket;
          const sb = BREAKUP_PART_SPECS[b].fallbackLocalSocket;
          const da = Math.hypot(sa.x - hitS.x, sa.y - hitS.y, sa.z - hitS.z);
          const db = Math.hypot(sb.x - hitS.x, sb.y - hitS.y, sb.z - hitS.z);
          return da - db;
        });
      let extraCount = effSpeed >= 26.0 ? 2 : 1;
      for (const compId of companions) {
        if (extraCount <= 0) break;
        const cSpec = BREAKUP_PART_SPECS[compId];
        const compS = cSpec.fallbackLocalSocket;
        const dist = Math.hypot(compS.x - hitS.x, compS.y - hitS.y, compS.z - hitS.z);
        if (dist <= 7.8) {
          state.parts[compId].detached = true;
          state.parts[compId].accumulatedImpulse = Math.max(
            state.parts[compId].accumulatedImpulse,
            cSpec.breakImpulseThreshold
          );
          newlyDetached.push(compId);
          state.detachedCount += 1;
          extraCount -= 1;
        }
      }
    }
  }

  // Stage 2b: violent head-on/belly impact or catastrophic airframe fatigue splits mid-fuselage
  const canSplitFuselage =
    !state.parts.fuselage_aft.detached &&
    (!input.availableParts ||
      input.availableParts.length === 0 ||
      input.availableParts.includes('fuselage_aft'));
  if (canSplitFuselage) {
    const isStructuralCoreHit =
      input.partHint === 'fuselage' ||
      input.partHint === 'fuselage_aft' ||
      input.partHint === 'nose' ||
      input.partHint === 'belly';
    const violentSplit = effSpeed >= 19.5 && isStructuralCoreHit;
    const fatigueSplit =
      (state.airframeHealthPct <= 48 && effSpeed >= 13.5) ||
      (state.detachedCount >= 2 && effSpeed >= 15.0);
    if (violentSplit || fatigueSplit) {
      state.parts.fuselage_aft.detached = true;
      state.parts.fuselage_aft.accumulatedImpulse = Math.max(
        state.parts.fuselage_aft.accumulatedImpulse,
        BREAKUP_PART_SPECS.fuselage_aft.breakImpulseThreshold
      );
      newlyDetached.push('fuselage_aft');
      state.detachedCount += 1;
    }
  }

  const severity: BreakupSeverity = newlyDetached.length > 0 ? 'breakup' : 'dent';
  state.lastSeverity = severity;

  // Update airframe integrity indicator [5..100] (fuselage split is catastrophic)
  let detachedPenalty = 0;
  let totalDent = 0;
  for (const id of ALL_BREAKUP_PART_IDS) {
    totalDent += state.parts[id].dentLevel;
    if (state.parts[id].detached) {
      detachedPenalty += id === 'fuselage_aft' ? 32 : 14;
    }
  }
  state.airframeHealthPct = Math.round(clamp(100 - detachedPenalty - totalDent * 4.5, 5, 100));

  const cameraShakeAmp =
    severity === 'breakup'
      ? clamp(0.32 + effSpeed * 0.018, 0.34, 0.85)
      : clamp(0.08 + effSpeed * 0.012, 0.08, 0.32);

  const sfxIntensity =
    severity === 'breakup'
      ? clamp(0.68 + effSpeed * 0.015, 0.7, 1.0)
      : clamp(0.22 + effSpeed * 0.035, 0.22, 0.72);

  return {
    severity,
    primaryPartId,
    dentStrength,
    dentRadiusM,
    newlyDetached,
    cameraShakeAmp,
    sfxIntensity,
  };
}

/**
 * Pure soft-body inward vertex displacement with smooth cosine-quadratic falloff,
 * deterministic metallic wrinkle ripple, and strict maxDentM clamp from restPos
 * so repeated hits never invert geometry or create spikes.
 */
export function computeSoftbodyVertexDisplacement(
  input: VertexDentInput
): Vec3Like {
  const rx = safeFinite(input.restPos.x, 0);
  const ry = safeFinite(input.restPos.y, 0);
  const rz = safeFinite(input.restPos.z, 0);

  const cx = safeFinite(input.currentPos.x, rx);
  const cy = safeFinite(input.currentPos.y, ry);
  const cz = safeFinite(input.currentPos.z, rz);

  const hx = safeFinite(input.hitPos.x, 0);
  const hy = safeFinite(input.hitPos.y, 0);
  const hz = safeFinite(input.hitPos.z, 0);

  const radius = Math.max(0.05, safeFinite(input.radiusM, 1.5));
  const dx = rx - hx;
  const dy = ry - hy;
  const dz = rz - hz;
  const distSq = dx * dx + dy * dy + dz * dz;
  if (distSq >= radius * radius) {
    return { x: cx, y: cy, z: cz };
  }

  const dist = Math.sqrt(distSq);
  const t = 1 - dist / radius;
  const falloff = t * t * (3 - 2 * t); // smoothstep

  // Normalized push direction (opposite hit normal = inward into the hull)
  let nx = safeFinite(input.hitNormal.x, 0);
  let ny = safeFinite(input.hitNormal.y, 1);
  let nz = safeFinite(input.hitNormal.z, 0);
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen < 1e-4) {
    nx = 0;
    ny = 1;
    nz = 0;
  } else {
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;
  }

  const maxDent = clamp(safeFinite(input.maxDentM, 0.36), 0.05, 0.65);
  const stepStrength = clamp(safeFinite(input.strengthM, 0.14), 0, maxDent);

  // Subtle deterministic aluminum/composite buckling wrinkle around the rim of the dent
  const wrinkle = Math.sin(rx * 6.4 + rz * 5.6 + ry * 7.1) * 0.26 * (1 - t * 0.45);
  const deltaMag = stepStrength * falloff * (1 + wrinkle);

  // Accumulate inward displacement relative to currentPos, then clamp total offset from restPos
  let nextX = cx - nx * deltaMag;
  let nextY = cy - ny * deltaMag;
  let nextZ = cz - nz * deltaMag;

  const ox = nextX - rx;
  const oy = nextY - ry;
  const oz = nextZ - rz;
  const totalDisp = Math.hypot(ox, oy, oz);
  if (totalDisp > maxDent && totalDisp > 1e-6) {
    const scale = maxDent / totalDisp;
    nextX = rx + ox * scale;
    nextY = ry + oy * scale;
    nextZ = rz + oz * scale;
  }

  return {
    x: safeFinite(nextX, rx),
    y: safeFinite(nextY, ry),
    z: safeFinite(nextZ, rz),
  };
}

/**
 * Steps a detached rigid-body debris fragment under gravity, air drag,
 * ground/water restitution bounce, tangential friction sliding, and spin damping.
 * Guarantees fragment never clips below groundY + radiusM and never emits NaN/Infinity.
 */
export function stepDebrisFragment(
  frag: DebrisKinematicsState,
  dt: number,
  groundY: number,
  isWater: boolean
): void {
  const safeDt = clamp(safeFinite(dt, 0.016), 0.001, 0.05);
  const safeGroundY = safeFinite(groundY, 0);
  const minCenterY = safeGroundY + Math.max(0.15, safeFinite(frag.radiusM, 0.4));

  frag.ageSec = safeFinite(frag.ageSec, 0) + safeDt;

  // Apply gravity & mild aerodynamic drag
  const gravity = isWater && frag.pos.y <= minCenterY + 0.05 ? 3.2 : 9.81;
  frag.vel.y = safeFinite(frag.vel.y, 0) - gravity * safeDt;
  const dragFactor = Math.exp(-(isWater && frag.pos.y <= minCenterY + 0.1 ? 2.4 : 0.24) * safeDt);
  frag.vel.x = clamp(safeFinite(frag.vel.x, 0) * dragFactor, -420, 420);
  frag.vel.y = clamp(safeFinite(frag.vel.y, 0), -260, 220);
  frag.vel.z = clamp(safeFinite(frag.vel.z, 0) * dragFactor, -420, 420);

  frag.pos.x = safeFinite(frag.pos.x, 0) + frag.vel.x * safeDt;
  frag.pos.y = safeFinite(frag.pos.y, minCenterY) + frag.vel.y * safeDt;
  frag.pos.z = safeFinite(frag.pos.z, 0) + frag.vel.z * safeDt;

  // Ground / water bounce & sliding friction
  if (frag.pos.y <= minCenterY) {
    frag.pos.y = minCenterY;
    const downSpeed = -frag.vel.y;
    const restitution = isWater ? 0.18 : 0.34;

    if (downSpeed > 1.35) {
      frag.vel.y = Math.min(26, downSpeed * restitution);
      frag.bounceCount += 1;
      frag.onGround = false;
      // Impact imparts slight tumble perturbation
      const tumble = clamp(downSpeed * 0.18, 0.2, 3.2);
      frag.angVel.x = clamp(frag.angVel.x + (frag.vel.z >= 0 ? tumble : -tumble) * 0.35, -14, 14);
      frag.angVel.z = clamp(frag.angVel.z + (frag.vel.x >= 0 ? -tumble : tumble) * 0.35, -14, 14);
    } else {
      frag.vel.y = 0;
      frag.onGround = true;
    }

    // Surface friction sliding
    const frictionDecay = Math.exp(-(isWater ? 3.8 : 2.1) * safeDt);
    frag.vel.x *= frictionDecay;
    frag.vel.z *= frictionDecay;
    if (Math.hypot(frag.vel.x, frag.vel.z) < 0.08) {
      frag.vel.x = 0;
      frag.vel.z = 0;
    }
    const spinDecay = Math.exp(-(isWater ? 4.2 : 3.2) * safeDt);
    frag.angVel.x *= spinDecay;
    frag.angVel.y *= spinDecay;
    frag.angVel.z *= spinDecay;
  } else {
    frag.onGround = false;
    const airSpinDecay = Math.exp(-0.22 * safeDt);
    frag.angVel.x = clamp(safeFinite(frag.angVel.x, 0) * airSpinDecay, -16, 16);
    frag.angVel.y = clamp(safeFinite(frag.angVel.y, 0) * airSpinDecay, -16, 16);
    frag.angVel.z = clamp(safeFinite(frag.angVel.z, 0) * airSpinDecay, -16, 16);
  }

  frag.rotEuler.x = safeFinite(frag.rotEuler.x, 0) + frag.angVel.x * safeDt;
  frag.rotEuler.y = safeFinite(frag.rotEuler.y, 0) + frag.angVel.y * safeDt;
  frag.rotEuler.z = safeFinite(frag.rotEuler.z, 0) + frag.angVel.z * safeDt;
}

/**
 * Translates structural dents & detached parts into realistic destructive aerodynamics:
 * - Single wing lost -> ~50% lift loss & strong asymmetric roll torque.
 * - Both wings lost -> lift = 0, forced stall tumble (throttle cannot hold level flight).
 * - Tail lost -> severe pitch/yaw instability & control loss.
 * - Mid-fuselage split -> lift = 0, forced engine flameout (thrust = 0), control nearly gone, massive drag.
 */
export function computeBreakupAeroBias(state: SoftbodyDamageState): BreakupAeroBias {
  let rollBias = 0;
  let yawBias = 0;
  let pitchBias = 0;
  let liftScale = 1.0;
  let thrustScale = 1.0;
  let controlScale = 1.0;
  let pitchStabilityScale = 1.0;
  let yawStabilityScale = 1.0;
  let extraDragDelta = 0;
  let dentedPartsCount = 0;
  const detachedLabels: string[] = [];

  for (const id of ALL_BREAKUP_PART_IDS) {
    const p = state.parts[id];
    if (p.dentLevel > 0.05) {
      dentedPartsCount += 1;
      extraDragDelta += p.dentLevel * 0.008;
      controlScale -= p.dentLevel * 0.02;
    }
    if (!p.detached) continue;
    detachedLabels.push(BREAKUP_PART_SPECS[id].labelZh);
    extraDragDelta += 0.025;

    switch (id) {
      case 'left_wing':
        rollBias -= 0.85;
        liftScale -= 0.48;
        controlScale -= 0.28;
        extraDragDelta += 0.06;
        break;
      case 'right_wing':
        rollBias += 0.85;
        liftScale -= 0.48;
        controlScale -= 0.28;
        extraDragDelta += 0.06;
        break;
      case 'left_tail':
        pitchBias -= 0.28;
        rollBias -= 0.14;
        controlScale -= 0.18;
        pitchStabilityScale -= 0.42;
        break;
      case 'right_tail':
        pitchBias -= 0.28;
        rollBias += 0.14;
        controlScale -= 0.18;
        pitchStabilityScale -= 0.42;
        break;
      case 'vtail_left':
        yawBias -= 0.42;
        controlScale -= 0.12;
        yawStabilityScale -= 0.44;
        break;
      case 'vtail_right':
        yawBias += 0.42;
        controlScale -= 0.12;
        yawStabilityScale -= 0.44;
        break;
      case 'engine_left':
        thrustScale -= 0.50;
        yawBias -= 0.48;
        break;
      case 'engine_right':
        thrustScale -= 0.50;
        yawBias += 0.48;
        break;
      case 'engine_center':
        thrustScale = 0.0;
        break;
      case 'nose':
        pitchBias -= 0.22;
        extraDragDelta += 0.08;
        controlScale -= 0.1;
        break;
      case 'fuselage_aft':
        thrustScale = 0.0;
        liftScale = 0.0;
        controlScale = Math.min(controlScale, 0.08);
        pitchStabilityScale = 0.06;
        yawStabilityScale = 0.06;
        extraDragDelta += 0.36;
        pitchBias -= 0.72;
        rollBias += rollBias >= 0 ? 0.92 : -0.92;
        yawBias += yawBias >= 0 ? 0.52 : -0.52;
        break;
      case 'gear':
        break;
    }
  }

  const bothWingsLost = state.parts.left_wing.detached && state.parts.right_wing.detached;
  const fuselageSplit = state.parts.fuselage_aft.detached;
  const tailLost =
    (state.parts.left_tail.detached && state.parts.right_tail.detached) ||
    state.parts.vtail_left.detached ||
    state.parts.vtail_right.detached ||
    fuselageSplit;

  if (bothWingsLost) {
    liftScale = 0.0;
    controlScale = Math.min(controlScale, 0.22);
    pitchStabilityScale = Math.min(pitchStabilityScale, 0.22);
    extraDragDelta += 0.16;
    pitchBias = Math.min(pitchBias, -0.65);
    if (Math.abs(rollBias) < 0.35) {
      rollBias = rollBias >= 0 ? 0.95 : -0.95;
    }
  }

  const forcedStallTumble = bothWingsLost || fuselageSplit;

  return {
    rollBias: clamp(rollBias, -1.4, 1.4),
    yawBias: clamp(yawBias, -1.0, 1.0),
    pitchBias: clamp(pitchBias, -1.1, 1.1),
    liftScale: clamp(liftScale, 0.0, 1.0),
    thrustScale: clamp(thrustScale, 0.0, 1.0),
    controlScale: clamp(controlScale, forcedStallTumble ? 0.06 : 0.12, 1.0),
    pitchStabilityScale: clamp(pitchStabilityScale, 0.06, 1.0),
    yawStabilityScale: clamp(yawStabilityScale, 0.06, 1.0),
    extraDragDelta: clamp(extraDragDelta, 0, 0.55),
    gearDisabled: state.parts.gear.detached || fuselageSplit,
    fuselageSplit,
    bothWingsLost,
    tailLost,
    forcedStallTumble,
    detachedLabels,
    dentedPartsCount,
  };
}

function mergePaperDollStatus(
  state: SoftbodyDamageState,
  ids: ReadonlyArray<BreakupPartId>
): PaperDollPartStatus {
  let anyDetached = false;
  let anyDented = false;
  for (const id of ids) {
    const p = state.parts[id];
    if (p?.detached) {
      anyDetached = true;
      break;
    }
    if (p && p.dentLevel > 0.08) {
      anyDented = true;
    }
  }
  return anyDetached ? 'detached' : anyDented ? 'dented' : 'intact';
}

/**
 * Pure paper-doll status snapshot synced 1:1 with aerodynamic lift/thrust/roll bias
 * so HUD damage silhouette always matches real flight handling.
 */
export function buildPaperDollSnapshot(
  state: SoftbodyDamageState,
  bias: BreakupAeroBias = computeBreakupAeroBias(state)
): SoftbodyPaperDollSnapshot {
  const nose = mergePaperDollStatus(state, ['nose']);
  const leftWing = mergePaperDollStatus(state, ['left_wing']);
  const rightWing = mergePaperDollStatus(state, ['right_wing']);
  const tail = mergePaperDollStatus(state, [
    'left_tail',
    'right_tail',
    'vtail_left',
    'vtail_right',
  ]);
  const fuselage = mergePaperDollStatus(state, ['fuselage_aft']);
  const engines = mergePaperDollStatus(state, [
    'engine_center',
    'engine_left',
    'engine_right',
  ]);
  const gear = mergePaperDollStatus(state, ['gear']);
  const rollDir: 'L' | 'R' | null =
    Math.abs(bias.rollBias) < 0.25 ? null : bias.rollBias < 0 ? 'L' : 'R';
  const isDestroyed =
    bias.fuselageSplit ||
    bias.bothWingsLost ||
    state.airframeHealthPct <= 35 ||
    state.detachedCount >= 3;

  return {
    nose,
    leftWing,
    rightWing,
    tail,
    fuselage,
    engines,
    gear,
    liftPct: Math.round(clamp(bias.liftScale, 0, 1) * 100),
    thrustPct: Math.round(clamp(bias.thrustScale, 0, 1) * 100),
    healthPct: Math.round(clamp(state.airframeHealthPct, 0, 100)),
    rollDir,
    isDestroyed,
  };
}
