import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type { EffectiveQualityLevel } from '../utils/performanceSystems';
import type { DebrisKinematicsState } from './softbodyBreakup';

export interface RapierQualityBudget {
  maxSubsteps: number;
  fixedDt: number;
  maxDebrisBodies: number;
  maxJointPanels: number;
  enableCcd: boolean;
}

export interface RapierWorldDiagnostics {
  engine: 'rapier3d' | 'fallback';
  initialized: boolean;
  worldActive: boolean;
  bodyCount: number;
  jointCount: number;
  debrisCount: number;
  panelJointCount: number;
  maxSubsteps: number;
  fixedDt: number;
  lastStepMs: number;
  groundAltitudeM: number;
}

export interface RapierDebrisSpawnParams {
  id: number;
  pos: { x: number; y: number; z: number };
  vel: { x: number; y: number; z: number };
  rotEuler: { x: number; y: number; z: number };
  angVel: { x: number; y: number; z: number };
  radiusM: number;
  isWater: boolean;
  isEngineOrFuel: boolean;
}

export interface RapierPanelJointSpawnParams {
  id: number;
  axis: 'x' | 'z';
  baseOpenAngle: number;
  flutterAmp: number;
  flutterPhase: number;
  halfWidthM: number;
  halfLengthM: number;
}

interface DebrisBodyEntry {
  id: number;
  body: RAPIER_NS.RigidBody;
  collider: RAPIER_NS.Collider;
  radiusM: number;
  lastVelY: number;
  onGround: boolean;
  bounceCount: number;
  ageSec: number;
}

interface PanelJointEntry {
  id: number;
  anchorBody: RAPIER_NS.RigidBody;
  panelBody: RAPIER_NS.RigidBody;
  collider: RAPIER_NS.Collider;
  joint: RAPIER_NS.ImpulseJoint;
  axis: 'x' | 'z';
  baseOpenAngle: number;
  flutterAmp: number;
  flutterPhase: number;
}

const MAX_ABS_POS_M = 45000;
const MAX_ABS_VEL_MS = 850;
const MAX_ABS_ANG_VEL = 28;
const GROUND_SLAB_HALF_EXTENT = 12000;
const GROUND_SLAB_HALF_THICKNESS = 10;

let cachedRapierModule: typeof RAPIER_NS | null = null;
let initPromise: Promise<typeof RAPIER_NS | null> | null = null;

/**
 * Pure quality budget scaling for Rapier3D physics sub-stepping and rigid-body caps.
 */
export function getRapierQualityBudget(level: EffectiveQualityLevel): RapierQualityBudget {
  switch (level) {
    case 'LOW':
      return {
        maxSubsteps: 1,
        fixedDt: 1 / 30,
        maxDebrisBodies: 5,
        maxJointPanels: 3,
        enableCcd: false,
      };
    case 'MED':
      return {
        maxSubsteps: 2,
        fixedDt: 1 / 45,
        maxDebrisBodies: 9,
        maxJointPanels: 6,
        enableCcd: true,
      };
    case 'HIGH':
    default:
      return {
        maxSubsteps: 3,
        fixedDt: 1 / 60,
        maxDebrisBodies: 14,
        maxJointPanels: 8,
        enableCcd: true,
      };
  }
}

function finiteOr(v: number, fallback: number): number {
  return Number.isFinite(v) ? v : fallback;
}

function clampFinite(v: number, limit: number, fallback = 0): number {
  if (!Number.isFinite(v)) return fallback;
  return Math.max(-limit, Math.min(limit, v));
}

function eulerYXZToQuat(rx: number, ry: number, rz: number): {
  x: number;
  y: number;
  z: number;
  w: number;
} {
  const c1 = Math.cos(rx * 0.5);
  const c2 = Math.cos(ry * 0.5);
  const c3 = Math.cos(rz * 0.5);
  const s1 = Math.sin(rx * 0.5);
  const s2 = Math.sin(ry * 0.5);
  const s3 = Math.sin(rz * 0.5);
  return {
    x: s1 * c2 * c3 + c1 * s2 * s3,
    y: c1 * s2 * c3 - s1 * c2 * s3,
    z: c1 * c2 * s3 - s1 * s2 * c3,
    w: c1 * c2 * c3 + s1 * s2 * s3,
  };
}

function quatToEulerYXZ(q: { x: number; y: number; z: number; w: number }): {
  x: number;
  y: number;
  z: number;
} {
  const x = q.x;
  const y = q.y;
  const z = q.z;
  const w = q.w;
  const sinX = Math.max(-1, Math.min(1, 2 * (w * x - y * z)));
  const rx = Math.asin(sinX);
  const cosX = Math.cos(rx);
  if (Math.abs(cosX) > 1e-4) {
    const ry = Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y));
    const rz = Math.atan2(2 * (w * z + x * y), 1 - 2 * (x * x + z * z));
    return { x: finiteOr(rx, 0), y: finiteOr(ry, 0), z: finiteOr(rz, 0) };
  }
  const ry = Math.atan2(-2 * (x * z - w * y), 1 - 2 * (y * y + z * z));
  return { x: finiteOr(rx, 0), y: finiteOr(ry, 0), z: 0 };
}

/**
 * Lazy-loaded @dimforge/rapier3d-compat singleton initializer.
 * Safe in Vite (base: './'), GitHub Pages singlefile exports, and Node tests.
 */
export async function loadRapierModule(): Promise<typeof RAPIER_NS | null> {
  if (cachedRapierModule) return cachedRapierModule;
  if (initPromise) return initPromise;
  initPromise = import('@dimforge/rapier3d-compat')
    .then(async (mod) => {
      const api = (mod.default ?? mod) as typeof RAPIER_NS;
      if (typeof api.init === 'function') {
        await api.init();
      }
      cachedRapierModule = api;
      return api;
    })
    .catch((err) => {
      console.warn('[RapierDebrisWorld] Failed to initialize Rapier3D WASM:', err);
      initPromise = null;
      return null;
    });
  return initPromise;
}

/**
 * Lazy, memory-safe Rapier3D rigid-body & impulse-joint world powering aircraft
 * breakup debris bouncing/sliding and fluttering hinged torn panels.
 *
 * Invariants:
 * - Only allocates a RAPIER.World when explicitly activated (Soft-body Mode ON).
 * - Syncs a dynamic ground slab height to the app's unified getTerrainHeight(x, z).
 * - Removes every temporary body/joint on clearAll() and calls world.free() on dispose().
 */
export class RapierDebrisWorld {
  private RAPIER: typeof RAPIER_NS | null = null;
  private world: RAPIER_NS.World | null = null;
  private groundBody: RAPIER_NS.RigidBody | null = null;
  private groundCollider: RAPIER_NS.Collider | null = null;
  private debrisBodies = new Map<number, DebrisBodyEntry>();
  private panelJoints = new Map<number, PanelJointEntry>();

  private budget: RapierQualityBudget = getRapierQualityBudget('HIGH');
  private accumulatorSec = 0;
  private groundAltitudeM = 0;
  private isWaterSurface = false;
  private lastStepMs = 0;
  private initializing = false;
  private disposed = false;

  public setQualityLevel(level: EffectiveQualityLevel): void {
    this.budget = getRapierQualityBudget(level);
  }

  public isReady(): boolean {
    return this.world !== null && this.RAPIER !== null;
  }

  /**
   * Lazily loads Rapier WASM and instantiates a RAPIER.World.
   * Safe to call repeatedly; resolves immediately if already active.
   */
  public async activate(): Promise<boolean> {
    if (this.disposed) return false;
    if (this.world && this.RAPIER) return true;
    if (this.initializing) {
      const api = await loadRapierModule();
      return Boolean(api && this.world);
    }
    this.initializing = true;
    try {
      const api = await loadRapierModule();
      if (!api || this.disposed) return false;
      this.RAPIER = api;
      this.world = new api.World({ x: 0, y: -9.81, z: 0 });
      this.world.timestep = this.budget.fixedDt;
      this.ensureGroundBody();
      return true;
    } finally {
      this.initializing = false;
    }
  }

  private ensureGroundBody(): void {
    if (!this.world || !this.RAPIER || this.groundBody) return;
    const bodyDesc = this.RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
      0,
      this.groundAltitudeM - GROUND_SLAB_HALF_THICKNESS,
      0
    );
    this.groundBody = this.world.createRigidBody(bodyDesc);
    const colDesc = this.RAPIER.ColliderDesc.cuboid(
      GROUND_SLAB_HALF_EXTENT,
      GROUND_SLAB_HALF_THICKNESS,
      GROUND_SLAB_HALF_EXTENT
    )
      .setFriction(0.78)
      .setRestitution(0.28);
    this.groundCollider = this.world.createCollider(colDesc, this.groundBody);
  }

  public syncGroundHeight(groundAltitudeM: number, isWater: boolean): void {
    this.groundAltitudeM = clampFinite(groundAltitudeM, 18000, 0);
    this.isWaterSurface = Boolean(isWater);
    if (this.groundBody) {
      this.groundBody.setNextKinematicTranslation({
        x: 0,
        y: this.groundAltitudeM - GROUND_SLAB_HALF_THICKNESS,
        z: 0,
      });
    }
    if (this.groundCollider) {
      this.groundCollider.setFriction(this.isWaterSurface ? 0.92 : 0.72);
      this.groundCollider.setRestitution(this.isWaterSurface ? 0.06 : 0.34);
    }
  }

  public spawnDebrisBody(params: RapierDebrisSpawnParams): boolean {
    if (!this.world || !this.RAPIER) return false;
    if (this.debrisBodies.size >= this.budget.maxDebrisBodies) {
      const oldestKey = this.debrisBodies.keys().next().value;
      if (typeof oldestKey === 'number') {
        this.removeDebrisBody(oldestKey);
      }
    }
    const radius = Math.max(0.25, Math.min(4.5, finiteOr(params.radiusM, 0.8)));
    const q = eulerYXZToQuat(
      finiteOr(params.rotEuler.x, 0),
      finiteOr(params.rotEuler.y, 0),
      finiteOr(params.rotEuler.z, 0)
    );
    const bodyDesc = this.RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(
        clampFinite(params.pos.x, MAX_ABS_POS_M),
        Math.max(this.groundAltitudeM + radius + 0.08, clampFinite(params.pos.y, MAX_ABS_POS_M)),
        clampFinite(params.pos.z, MAX_ABS_POS_M)
      )
      .setRotation(q)
      .setLinvel(
        clampFinite(params.vel.x, MAX_ABS_VEL_MS),
        clampFinite(params.vel.y, MAX_ABS_VEL_MS),
        clampFinite(params.vel.z, MAX_ABS_VEL_MS)
      )
      .setAngvel({
        x: clampFinite(params.angVel.x, MAX_ABS_ANG_VEL),
        y: clampFinite(params.angVel.y, MAX_ABS_ANG_VEL),
        z: clampFinite(params.angVel.z, MAX_ABS_ANG_VEL),
      })
      .setLinearDamping(params.isWater ? 1.85 : 0.16)
      .setAngularDamping(params.isWater ? 2.2 : 0.32)
      .setCcdEnabled(this.budget.enableCcd)
      .setCanSleep(false);

    const body = this.world.createRigidBody(bodyDesc);
    const colDesc = this.RAPIER.ColliderDesc.cuboid(
      radius * 0.9,
      Math.max(0.2, radius * 0.45),
      radius * 1.05
    )
      .setDensity(params.isEngineOrFuel ? 1.65 : 0.85)
      .setFriction(params.isWater ? 0.9 : 0.62)
      .setRestitution(params.isWater ? 0.08 : 0.36);
    const collider = this.world.createCollider(colDesc, body);

    this.debrisBodies.set(params.id, {
      id: params.id,
      body,
      collider,
      radiusM: radius,
      lastVelY: clampFinite(params.vel.y, MAX_ABS_VEL_MS),
      onGround: false,
      bounceCount: 0,
      ageSec: 0,
    });
    return true;
  }

  public removeDebrisBody(id: number): void {
    const entry = this.debrisBodies.get(id);
    if (!entry || !this.world) return;
    try {
      this.world.removeRigidBody(entry.body);
    } catch {
      // Handle may already have been freed during teardown
    }
    this.debrisBodies.delete(id);
  }

  /**
   * Creates a Rapier3D revolute impulse joint linking a torn skin panel rigid body
   * to a fixed local aircraft socket anchor so airflow flutter drives real joint dynamics.
   */
  public spawnPanelJoint(params: RapierPanelJointSpawnParams): boolean {
    if (!this.world || !this.RAPIER) return false;
    if (this.panelJoints.size >= this.budget.maxJointPanels) {
      const oldestKey = this.panelJoints.keys().next().value;
      if (typeof oldestKey === 'number') {
        this.removePanelJoint(oldestKey);
      }
    }
    // Offset panel slots far above the debris ground plane so they never collide with terrain
    const slotOffsetX = (params.id % 16) * 12;
    const slotY = 22000;
    const anchorBody = this.world.createRigidBody(
      this.RAPIER.RigidBodyDesc.fixed().setTranslation(slotOffsetX, slotY, 0)
    );
    const panelBody = this.world.createRigidBody(
      this.RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(slotOffsetX, slotY, params.halfLengthM)
        .setGravityScale(0)
        .setLinearDamping(1.2)
        .setAngularDamping(2.6)
        .setCanSleep(false)
    );
    const collider = this.world.createCollider(
      this.RAPIER.ColliderDesc.cuboid(
        Math.max(0.15, params.halfWidthM),
        0.03,
        Math.max(0.2, params.halfLengthM)
      )
        .setSensor(true)
        .setDensity(0.5),
      panelBody
    );
    const jointAxis =
      params.axis === 'x' ? { x: 1, y: 0, z: 0 } : { x: 0, y: 0, z: 1 };
    const jointData = this.RAPIER.JointData.revolute(
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: -params.halfLengthM },
      jointAxis
    );
    const joint = this.world.createImpulseJoint(jointData, anchorBody, panelBody, true);
    joint.setContactsEnabled(false);

    this.panelJoints.set(params.id, {
      id: params.id,
      anchorBody,
      panelBody,
      collider,
      joint,
      axis: params.axis,
      baseOpenAngle: finiteOr(params.baseOpenAngle, 0.55),
      flutterAmp: finiteOr(params.flutterAmp, 0.2),
      flutterPhase: finiteOr(params.flutterPhase, 0),
    });
    return true;
  }

  public removePanelJoint(id: number): void {
    const entry = this.panelJoints.get(id);
    if (!entry || !this.world) return;
    try {
      this.world.removeImpulseJoint(entry.joint, true);
      this.world.removeRigidBody(entry.panelBody);
      this.world.removeRigidBody(entry.anchorBody);
    } catch {
      // Safe guard on duplicate teardown
    }
    this.panelJoints.delete(id);
  }

  /**
   * Advances Rapier3D with bounded sub-steps, applies airflow flutter torque to hinged
   * panel joints, and guards against NaN/Infinity or terrain tunneling.
   */
  public step(dt: number, airSpeedMs: number): void {
    if (!this.world || !this.RAPIER) return;
    if (this.debrisBodies.size === 0 && this.panelJoints.size === 0) {
      this.lastStepMs = 0;
      return;
    }

    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const safeDt = clampFinite(dt, 0.05, 0.016);
    const clampedAirSpeed = clampFinite(airSpeedMs, 750, 0);

    // Apply aerodynamic spring-damper + gust flutter impulses to hinged torn panel joints
    for (const pj of this.panelJoints.values()) {
      const freq = 9 + Math.min(28, Math.abs(clampedAirSpeed) * 0.14);
      pj.flutterPhase += safeDt * freq;
      const q = pj.panelBody.rotation();
      const e = quatToEulerYXZ(q);
      const currentAngle = pj.axis === 'x' ? e.x : e.z;
      const targetAngle = pj.baseOpenAngle + Math.sin(pj.flutterPhase) * pj.flutterAmp;
      const err = targetAngle - currentAngle;
      const angVel = pj.panelBody.angvel();
      const curOmega = pj.axis === 'x' ? angVel.x : angVel.z;
      const torque = clampFinite(err * 24 - curOmega * 4.5, 40, 0);
      pj.panelBody.applyTorqueImpulse(
        pj.axis === 'x'
          ? { x: torque * safeDt, y: 0, z: 0 }
          : { x: 0, y: 0, z: torque * safeDt },
        true
      );
    }

    this.accumulatorSec = Math.min(this.accumulatorSec + safeDt, this.budget.fixedDt * this.budget.maxSubsteps);
    this.world.timestep = this.budget.fixedDt;
    let steps = 0;
    while (this.accumulatorSec >= this.budget.fixedDt * 0.5 && steps < this.budget.maxSubsteps) {
      this.world.step();
      this.accumulatorSec -= this.budget.fixedDt;
      steps++;
    }
    if (steps === 0 && safeDt > 0) {
      this.world.timestep = Math.max(1 / 120, Math.min(this.budget.fixedDt, safeDt));
      this.world.step();
      this.accumulatorSec = 0;
    }

    // Track bounces & strictly clamp any non-finite/tunneled debris bodies
    for (const entry of this.debrisBodies.values()) {
      entry.ageSec += safeDt;
      const t = entry.body.translation();
      const v = entry.body.linvel();
      if (!Number.isFinite(t.x) || !Number.isFinite(t.y) || !Number.isFinite(t.z)) {
        entry.body.setTranslation({ x: 0, y: this.groundAltitudeM + entry.radiusM + 1, z: 0 }, true);
        entry.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        continue;
      }
      const floorY = this.groundAltitudeM + Math.max(0.2, entry.radiusM * 0.45);
      if (t.y < floorY) {
        entry.body.setTranslation(
          {
            x: clampFinite(t.x, MAX_ABS_POS_M),
            y: floorY,
            z: clampFinite(t.z, MAX_ABS_POS_M),
          },
          true
        );
        if (v.y < -1.0) {
          entry.body.setLinvel(
            {
              x: clampFinite(v.x * (this.isWaterSurface ? 0.55 : 0.84), MAX_ABS_VEL_MS),
              y: clampFinite(-v.y * (this.isWaterSurface ? 0.08 : 0.34), MAX_ABS_VEL_MS),
              z: clampFinite(v.z * (this.isWaterSurface ? 0.55 : 0.84), MAX_ABS_VEL_MS),
            },
            true
          );
          entry.bounceCount++;
        }
        entry.onGround = Math.abs(v.y) < 0.8;
      } else {
        entry.onGround = t.y <= floorY + 0.12 && Math.abs(v.y) < 0.9;
        if (entry.lastVelY < -2.2 && v.y > 0.25 && t.y <= floorY + 0.8) {
          entry.bounceCount++;
        }
      }
      entry.lastVelY = finiteOr(v.y, 0);
    }

    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.lastStepMs = Math.max(0, t1 - t0);
  }

  public syncDebrisKinematics(id: number, outKin: DebrisKinematicsState): boolean {
    const entry = this.debrisBodies.get(id);
    if (!entry) return false;
    const t = entry.body.translation();
    const v = entry.body.linvel();
    const r = entry.body.rotation();
    const av = entry.body.angvel();
    const e = quatToEulerYXZ(r);

    outKin.pos.x = clampFinite(t.x, MAX_ABS_POS_M, outKin.pos.x);
    outKin.pos.y = Math.max(this.groundAltitudeM + 0.2, clampFinite(t.y, MAX_ABS_POS_M, outKin.pos.y));
    outKin.pos.z = clampFinite(t.z, MAX_ABS_POS_M, outKin.pos.z);
    outKin.vel.x = clampFinite(v.x, MAX_ABS_VEL_MS, 0);
    outKin.vel.y = clampFinite(v.y, MAX_ABS_VEL_MS, 0);
    outKin.vel.z = clampFinite(v.z, MAX_ABS_VEL_MS, 0);
    outKin.rotEuler.x = e.x;
    outKin.rotEuler.y = e.y;
    outKin.rotEuler.z = e.z;
    outKin.angVel.x = clampFinite(av.x, MAX_ABS_ANG_VEL, 0);
    outKin.angVel.y = clampFinite(av.y, MAX_ABS_ANG_VEL, 0);
    outKin.angVel.z = clampFinite(av.z, MAX_ABS_ANG_VEL, 0);
    outKin.ageSec = entry.ageSec;
    outKin.onGround = entry.onGround;
    outKin.bounceCount = entry.bounceCount;
    return true;
  }

  public getPanelJointAngle(id: number): number | null {
    const entry = this.panelJoints.get(id);
    if (!entry) return null;
    const e = quatToEulerYXZ(entry.panelBody.rotation());
    return entry.axis === 'x' ? e.x : e.z;
  }

  /**
   * Removes every temporary dynamic debris body and impulse joint (keeps ground slab ready).
   */
  public clearAll(): void {
    for (const id of Array.from(this.debrisBodies.keys())) {
      this.removeDebrisBody(id);
    }
    for (const id of Array.from(this.panelJoints.keys())) {
      this.removePanelJoint(id);
    }
    this.accumulatorSec = 0;
    this.lastStepMs = 0;
  }

  /**
   * Fully tears down and frees the Rapier3D WASM World heap allocations.
   */
  public deactivate(): void {
    this.clearAll();
    if (this.world) {
      if (this.groundBody) {
        try {
          this.world.removeRigidBody(this.groundBody);
        } catch {
          // ignore
        }
      }
      try {
        this.world.free();
      } catch {
        // ignore double free
      }
      this.world = null;
    }
    this.groundBody = null;
    this.groundCollider = null;
    this.lastStepMs = 0;
  }

  public dispose(): void {
    this.disposed = true;
    this.deactivate();
    this.RAPIER = null;
  }

  public getDiagnostics(): RapierWorldDiagnostics {
    return {
      engine: this.world ? 'rapier3d' : 'fallback',
      initialized: this.RAPIER !== null,
      worldActive: this.world !== null,
      bodyCount: this.world ? this.world.bodies.len() : 0,
      jointCount: this.world ? this.world.impulseJoints.len() : 0,
      debrisCount: this.debrisBodies.size,
      panelJointCount: this.panelJoints.size,
      maxSubsteps: this.budget.maxSubsteps,
      fixedDt: this.budget.fixedDt,
      lastStepMs: Number(this.lastStepMs.toFixed(3)),
      groundAltitudeM: Math.round(this.groundAltitudeM * 10) / 10,
    };
  }
}
