import * as THREE from 'three';
import { DroneTarget } from '../types/flight';

export interface PooledBullet {
  active: boolean;
  mesh: THREE.Line;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  life: number;
}

export interface PooledExplosion {
  active: boolean;
  mesh: THREE.Mesh;
  position: THREE.Vector3;
  age: number;
  maxAge: number;
}

export interface PooledSmokePuff {
  active: boolean;
  mesh: THREE.Mesh;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  maxAge: number;
  baseScale: number;
  maxOpacity: number;
}

export interface PooledTireSmoke {
  active: boolean;
  sprite: THREE.Sprite;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  maxAge: number;
  baseScale: number;
  maxScale: number;
  peakOpacity: number;
  rotSpeed: number;
}

export interface PooledShockwave {
  active: boolean;
  mesh: THREE.Mesh;
  position: THREE.Vector3;
  age: number;
  maxAge: number;
}

export interface PooledFlare {
  active: boolean;
  mesh: THREE.Mesh;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  life: number;
  maxLife: number;
}

export interface PooledSkidMark {
  active: boolean;
  mesh: THREE.Mesh;
  position: THREE.Vector3;
  age: number;
  maxAge: number;
  baseOpacity: number;
}

export interface TireSkidParams {
  isOnGround: boolean;
  gearDown: boolean;
  speedMs: number;
  gearCompression: number;
  wheelBrakes: boolean;
  noseWheelSteerRad: number;
  touchdownBurstRemaining: number;
  isOffRunway?: boolean;
}

export interface TireSkidDecision {
  active: boolean;
  intensity: number;
  includeNoseWheel: boolean;
}

/**
 * Evaluates whether landing-gear tire skid marks & smoke/dust particles should emit
 * while rolling on the ground, braking, cornering, rolling off-runway, or touching down.
 */
export function computeTireSkidTrigger(params: TireSkidParams): TireSkidDecision {
  if (!params.isOnGround || !params.gearDown) {
    return { active: false, intensity: 0, includeNoseWheel: false };
  }

  const speed = Math.max(0, params.speedMs);
  const absSteer = Math.abs(params.noseWheelSteerRad);

  let intensity = 0;
  let includeNoseWheel = false;

  // High-speed ground rollout / fast taxiing (>= 14 m/s ~ 27 kt)
  if (speed >= 14) {
    intensity = Math.max(intensity, Math.min(0.95, 0.34 + (speed - 14) / 72));
  }

  // Off-runway dirt/grass taxiing raises dust plumes from 7 m/s (~14 kt)
  if (params.isOffRunway && speed >= 7) {
    intensity = Math.max(intensity, Math.min(0.95, 0.35 + (speed - 7) / 48));
    if (speed >= 12) includeNoseWheel = true;
  }

  // Touchdown impact burst & heavy oleo compression scrub
  if (params.touchdownBurstRemaining > 0 && speed >= 12) {
    intensity = Math.max(intensity, Math.min(1.0, 0.78 + params.touchdownBurstRemaining * 0.28));
  }
  if (params.gearCompression > 0.52 && speed >= 14) {
    intensity = Math.max(intensity, Math.min(1.0, 0.62 + (params.gearCompression - 0.52) * 0.8));
  }

  // Anti-skid wheel braking while rolling at speed (>= 7 m/s)
  if (params.wheelBrakes && speed >= 7) {
    intensity = Math.max(intensity, Math.min(1.0, 0.54 + speed / 60));
    if (speed >= 12) includeNoseWheel = true;
  }

  // Sharp nosewheel / main-tire cornering scrub (>= 8 m/s)
  if (absSteer >= 0.12 && speed >= 8) {
    intensity = Math.max(intensity, Math.min(0.95, 0.44 + absSteer * 0.85));
    includeNoseWheel = true;
  }

  if (intensity <= 0.01) {
    return { active: false, intensity: 0, includeNoseWheel: false };
  }

  return {
    active: true,
    intensity: Math.min(1.0, intensity),
    includeNoseWheel,
  };
}

export interface AeroVaporParams {
  isOnGround: boolean;
  altitudeMeters: number;
  gForce: number;
  aoaDeg: number;
  mach: number;
  iasKnots: number;
  weatherHumidity?: number;
}

export interface AeroVaporState {
  emitWingtipVortex: boolean;
  vortexIntensity: number;
  emitContrail: boolean;
  contrailIntensity: number;
}

/**
 * Evaluates physically grounded aerodynamic condensation states:
 * - Wingtip vortices occur in moist lower-to-mid troposphere (< 9.5 km) under high G or high AoA (> 9.5°).
 * - Jet contrails form in freezing upper troposphere / lower stratosphere (7.6 km .. 21 km) at cruise Mach >= 0.52.
 */
export function computeAeroVaporState(params: AeroVaporParams): AeroVaporState {
  if (params.isOnGround) {
    return {
      emitWingtipVortex: false,
      vortexIntensity: 0,
      emitContrail: false,
      contrailIntensity: 0,
    };
  }

  const alt = Math.max(0, params.altitudeMeters);
  const gLoadRatio = Math.max(0, (params.gForce - 2.6) / 3.2);
  const aoaRatio = Math.max(0, (Math.abs(params.aoaDeg) - 9.5) / 10.0);
  const humidity = Math.max(0, Math.min(1, params.weatherHumidity ?? 0.35));
  const humidityBoost = 0.72 + humidity * 0.75;
  const humidityEnvelope =
    alt < 9500 ? Math.max(0, 1 - Math.max(0, alt - 4500) / 5000) * humidityBoost : 0;
  const speedOk = params.iasKnots > 110;
  const rawVortex = speedOk ? Math.max(gLoadRatio, aoaRatio) * humidityEnvelope : 0;
  const emitWingtipVortex = rawVortex > 0.08;

  const inContrailBand = alt >= 7600 && alt <= 21000 && params.mach >= 0.52;
  const bandCore = inContrailBand
    ? Math.min(1, (alt - 7600) / 1600) * Math.min(1, (21000 - alt) / 2500)
    : 0;
  const contrailIntensity = Math.min(1, bandCore * (0.55 + Math.min(0.45, params.mach * 0.35)));
  const emitContrail = contrailIntensity > 0.08;

  return {
    emitWingtipVortex,
    vortexIntensity: Math.min(1, rawVortex),
    emitContrail,
    contrailIntensity,
  };
}

export interface MachVaporConeParams {
  isOnGround: boolean;
  mach: number;
  altitudeMeters: number;
  airDensityRatio?: number;
  weatherHumidity?: number;
}

export interface MachVaporConeState {
  active: boolean;
  intensity: number;
  coneLengthScale: number;
  coneRadiusScale: number;
}

/**
 * Evaluates Prandtl-Glauert transonic condensation cone visibility in the Mach 0.96 - 1.06 envelope
 * within moist lower-to-mid atmosphere (< 12 km). Fades cleanly outside the transonic band or thin air.
 */
export function computeMachVaporConeState(params: MachVaporConeParams): MachVaporConeState {
  if (params.isOnGround) {
    return { active: false, intensity: 0, coneLengthScale: 0.7, coneRadiusScale: 0.7 };
  }
  const mach = Number.isFinite(params.mach) ? params.mach : 0;
  if (mach < 0.96 || mach > 1.06) {
    return { active: false, intensity: 0, coneLengthScale: 0.7, coneRadiusScale: 0.7 };
  }

  const alt = Math.max(0, params.altitudeMeters);
  const density = Math.max(0, params.airDensityRatio ?? Math.exp(-alt / 8500));
  if (alt >= 12000 || density <= 0.24) {
    return { active: false, intensity: 0, coneLengthScale: 0.7, coneRadiusScale: 0.7 };
  }

  // Smooth bell curve peaking cleanly at Mach 1.00 - 1.01
  const halfWidth = mach <= 1.005 ? 0.045 : 0.055;
  const distNorm = Math.min(1, Math.abs(mach - 1.005) / halfWidth);
  const machBell = Math.pow(1 - distNorm * distNorm, 1.45);

  const altFade = Math.min(1, Math.max(0, (12000 - alt) / 4200));
  const densityFactor = Math.min(1, Math.max(0, (density - 0.24) / 0.56));
  const humidity = Math.max(0.15, Math.min(1, params.weatherHumidity ?? 0.45));
  const moistureFactor = 0.62 + humidity * 0.55;

  const intensity = Math.min(1, machBell * altFade * densityFactor * moistureFactor);
  if (intensity <= 0.03) {
    return { active: false, intensity: 0, coneLengthScale: 0.7, coneRadiusScale: 0.7 };
  }

  const machDelta = (mach - 0.96) / 0.1;
  return {
    active: true,
    intensity,
    coneLengthScale: 0.85 + machDelta * 0.35,
    coneRadiusScale: 0.88 + (1 - machDelta * 0.25) * 0.26,
  };
}

export interface ActiveMissileItem {
  group: THREE.Group;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  target: DroneTarget | null;
  speedMs: number;
  turnFactor: number;
  life: number;
}

function createTireSmokeTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, 128, 128);
  // Multi-lobed organic billowing cloud alpha so smoke never looks like geometric spheres
  const lobes = [
    { x: 64, y: 64, r: 52, a: 0.42 },
    { x: 46, y: 54, r: 34, a: 0.34 },
    { x: 82, y: 56, r: 32, a: 0.34 },
    { x: 54, y: 78, r: 30, a: 0.28 },
    { x: 76, y: 74, r: 32, a: 0.28 },
    { x: 64, y: 44, r: 28, a: 0.26 },
  ];
  for (const l of lobes) {
    const grad = ctx.createRadialGradient(l.x, l.y, 2, l.x, l.y, l.r);
    grad.addColorStop(0, `rgba(255, 255, 255, ${l.a})`);
    grad.addColorStop(0.45, `rgba(241, 245, 249, ${l.a * 0.65})`);
    grad.addColorStop(1, 'rgba(226, 232, 240, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(l.x, l.y, l.r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTireSkidMarkTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, 64, 128);
  // Feathered dual-rib rubber tire contact patch
  for (const cx of [20, 44]) {
    const grad = ctx.createLinearGradient(cx - 12, 0, cx + 12, 0);
    grad.addColorStop(0, 'rgba(15, 23, 42, 0)');
    grad.addColorStop(0.28, 'rgba(15, 23, 42, 0.88)');
    grad.addColorStop(0.5, 'rgba(9, 13, 22, 0.96)');
    grad.addColorStop(0.72, 'rgba(15, 23, 42, 0.88)');
    grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - 12, 0, 24, 128);
  }
  // Soft longitudinal taper at leading/trailing ends
  ctx.globalCompositeOperation = 'destination-in';
  const vGrad = ctx.createLinearGradient(0, 0, 0, 128);
  vGrad.addColorStop(0, 'rgba(255,255,255,0)');
  vGrad.addColorStop(0.18, 'rgba(255,255,255,1)');
  vGrad.addColorStop(0.82, 'rgba(255,255,255,1)');
  vGrad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, 64, 128);
  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Pre-allocated zero-GC VFX Object Pool eliminating runtime geometry/material allocations inside rAF
export class VfxObjectPool {
  private readonly scene: THREE.Scene;
  private readonly bulletGeo: THREE.BufferGeometry;
  private readonly bulletMat: THREE.LineBasicMaterial;
  private readonly explosionGeo: THREE.SphereGeometry;
  private readonly smokeGeo: THREE.SphereGeometry;
  private readonly shockwaveGeo: THREE.RingGeometry;
  private readonly flareGeo: THREE.SphereGeometry;
  private readonly missileBodyGeo: THREE.CylinderGeometry;
  private readonly missileFinGeo: THREE.BoxGeometry;
  private readonly missileBodyMat: THREE.MeshStandardMaterial;
  private readonly missileFinAim9Mat: THREE.MeshStandardMaterial;
  private readonly missileFinBvrMat: THREE.MeshStandardMaterial;
  private readonly skidMarkGeo: THREE.PlaneGeometry;
  private readonly tireSmokeTex: THREE.CanvasTexture | null;
  private readonly skidMarkTex: THREE.CanvasTexture | null;

  public readonly bullets: PooledBullet[] = [];
  public readonly explosions: PooledExplosion[] = [];
  public readonly smokePuffs: PooledSmokePuff[] = [];
  public readonly shockwaves: PooledShockwave[] = [];
  public readonly flares: PooledFlare[] = [];
  public readonly skidMarks: PooledSkidMark[] = [];
  public readonly tireSmokePuffs: PooledTireSmoke[] = [];
  public readonly missiles: ActiveMissileItem[] = [];

  private skidMarkCursor = 0;
  private tireSmokeCursor = 0;
  private budgetScale = 1.0;
  private activeBulletCap = 96;
  private activeExplosionCap = 28;
  private activeSmokeCap = 140;
  private activeShockwaveCap = 4;
  private activeFlareCap = 32;
  private activeSkidCap = 160;
  private activeTireSmokeCap = 96;
  private readonly _tmpVec1 = new THREE.Vector3();
  private readonly _tmpVec2 = new THREE.Vector3();
  private readonly _tmpFwd = new THREE.Vector3(0, 0, -1);
  private readonly _tmpSkidRight = new THREE.Vector3();
  private readonly _tmpSkidNegFwd = new THREE.Vector3();
  private readonly _tmpSkidMat = new THREE.Matrix4();

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    this.bulletGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, 9.0),
    ]);
    this.bulletMat = new THREE.LineBasicMaterial({ color: 0xffe066 });

    this.explosionGeo = new THREE.SphereGeometry(1, 14, 10);
    this.smokeGeo = new THREE.SphereGeometry(1, 14, 10);
    this.shockwaveGeo = new THREE.RingGeometry(0.85, 1.15, 36);
    this.flareGeo = new THREE.SphereGeometry(0.55, 8, 8);
    this.skidMarkGeo = new THREE.PlaneGeometry(0.54, 1.0);
    this.skidMarkGeo.rotateX(-Math.PI / 2);
    this.tireSmokeTex = createTireSmokeTexture();
    this.skidMarkTex = createTireSkidMarkTexture();

    this.missileBodyGeo = new THREE.CylinderGeometry(0.14, 0.14, 3.2, 8);
    this.missileBodyGeo.rotateX(Math.PI / 2);
    this.missileFinGeo = new THREE.BoxGeometry(0.95, 0.05, 0.45);
    this.missileBodyMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', metalness: 0.6 });
    this.missileFinAim9Mat = new THREE.MeshStandardMaterial({ color: '#ef4444' });
    this.missileFinBvrMat = new THREE.MeshStandardMaterial({ color: '#38bdf8' });

    for (let i = 0; i < 96; i++) {
      const mesh = new THREE.Line(this.bulletGeo, this.bulletMat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.bullets.push({
        active: false,
        mesh,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        life: 0,
      });
    }

    for (let i = 0; i < 28; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#ff9500',
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.explosionGeo, mat);
      mesh.renderOrder = 5;
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.explosions.push({
        active: false,
        mesh,
        position: new THREE.Vector3(),
        age: 0,
        maxAge: 0.95,
      });
    }

    for (let i = 0; i < 140; i++) {
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: {
          uColor: { value: new THREE.Color('#e2e8f0') },
          uOpacity: { value: 0.36 },
        },
        vertexShader: /* glsl */ `
          #include <common>
          #include <logdepthbuf_pars_vertex>
          varying vec3 vViewNormal;
          varying vec3 vViewDir;
          void main() {
            vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
            vViewNormal = normalize(normalMatrix * normal);
            vViewDir = normalize(-mvPos.xyz);
            gl_Position = projectionMatrix * mvPos;
            #include <logdepthbuf_vertex>
          }
        `,
        fragmentShader: /* glsl */ `
          #include <common>
          #include <logdepthbuf_pars_fragment>
          uniform vec3 uColor;
          uniform float uOpacity;
          varying vec3 vViewNormal;
          varying vec3 vViewDir;
          void main() {
            #include <logdepthbuf_fragment>
            float ndv = clamp(abs(dot(normalize(vViewNormal), normalize(vViewDir))), 0.0, 1.0);
            float softEdge = pow(ndv, 2.25);
            gl_FragColor = vec4(uColor, uOpacity * softEdge);
          }
        `,
      });
      const mesh = new THREE.Mesh(this.smokeGeo, mat);
      mesh.renderOrder = 4;
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.smokePuffs.push({
        active: false,
        mesh,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        age: 0,
        maxAge: 1.1,
        baseScale: 0.5,
        maxOpacity: 0.36,
      });
    }

    for (let i = 0; i < 4; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#e0f2fe',
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.shockwaveGeo, mat);
      mesh.renderOrder = 5;
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.shockwaves.push({
        active: false,
        mesh,
        position: new THREE.Vector3(),
        age: 0,
        maxAge: 0.85,
      });
    }

    for (let i = 0; i < 32; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#ffb703',
        transparent: true,
        opacity: 1.0,
      });
      const mesh = new THREE.Mesh(this.flareGeo, mat);
      mesh.renderOrder = 6;
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.flares.push({
        active: false,
        mesh,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        life: 0,
        maxLife: 3.0,
      });
    }

    // Tire skid rubber marks laid flush on runways & sloped terrain (ring-buffered)
    for (let i = 0; i < 160; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.skidMarkTex,
        color: this.skidMarkTex ? 0xffffff : '#0f172a',
        transparent: true,
        opacity: 0.6,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const mesh = new THREE.Mesh(this.skidMarkGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.skidMarks.push({
        active: false,
        mesh,
        position: new THREE.Vector3(),
        age: 0,
        maxAge: 7.0,
        baseOpacity: 0.6,
      });
    }

    // Dedicated billowing textured tire-smoke & rubber-vapor clouds emitted on touchdown, braking & fast taxiing
    for (let i = 0; i < 96; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.tireSmokeTex,
        color: '#f8fafc',
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.renderOrder = 4;
      sprite.visible = false;
      sprite.frustumCulled = false;
      this.scene.add(sprite);
      this.tireSmokePuffs.push({
        active: false,
        sprite,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        age: 0,
        maxAge: 1.25,
        baseScale: 0.9,
        maxScale: 4.5,
        peakOpacity: 0.55,
        rotSpeed: 0.5,
      });
    }
  }

  public setParticleBudgetScale(scale: number): void {
    const clamped = Math.max(0.2, Math.min(1.0, Number.isFinite(scale) ? scale : 1.0));
    this.budgetScale = clamped;
    this.activeBulletCap = Math.max(12, Math.round(this.bullets.length * clamped));
    this.activeExplosionCap = Math.max(6, Math.round(this.explosions.length * clamped));
    this.activeSmokeCap = Math.max(16, Math.round(this.smokePuffs.length * clamped));
    this.activeShockwaveCap = Math.max(1, Math.round(this.shockwaves.length * clamped));
    this.activeFlareCap = Math.max(8, Math.round(this.flares.length * clamped));
    this.activeSkidCap = Math.max(20, Math.round(this.skidMarks.length * clamped));
    this.activeTireSmokeCap = Math.max(12, Math.round(this.tireSmokePuffs.length * clamped));

    for (let i = this.activeBulletCap; i < this.bullets.length; i++) {
      this.bullets[i].active = false;
      this.bullets[i].mesh.visible = false;
    }
    for (let i = this.activeExplosionCap; i < this.explosions.length; i++) {
      this.explosions[i].active = false;
      this.explosions[i].mesh.visible = false;
    }
    for (let i = this.activeSmokeCap; i < this.smokePuffs.length; i++) {
      this.smokePuffs[i].active = false;
      this.smokePuffs[i].mesh.visible = false;
    }
    for (let i = this.activeShockwaveCap; i < this.shockwaves.length; i++) {
      this.shockwaves[i].active = false;
      this.shockwaves[i].mesh.visible = false;
    }
    for (let i = this.activeFlareCap; i < this.flares.length; i++) {
      this.flares[i].active = false;
      this.flares[i].mesh.visible = false;
    }
    for (let i = this.activeSkidCap; i < this.skidMarks.length; i++) {
      this.skidMarks[i].active = false;
      this.skidMarks[i].mesh.visible = false;
    }
    for (let i = this.activeTireSmokeCap; i < this.tireSmokePuffs.length; i++) {
      this.tireSmokePuffs[i].active = false;
      this.tireSmokePuffs[i].sprite.visible = false;
    }

    this.skidMarkCursor %= this.activeSkidCap;
    this.tireSmokeCursor %= this.activeTireSmokeCap;
  }

  public getActiveParticleCaps() {
    return {
      budgetScale: this.budgetScale,
      bullets: this.activeBulletCap,
      explosions: this.activeExplosionCap,
      smokePuffs: this.activeSmokeCap,
      shockwaves: this.activeShockwaveCap,
      flares: this.activeFlareCap,
      skidMarks: this.activeSkidCap,
      tireSmokePuffs: this.activeTireSmokeCap,
    };
  }

  public spawnBullet(
    origin: THREE.Vector3,
    forward: THREE.Vector3,
    aircraftVel: THREE.Vector3,
    rot: THREE.Quaternion,
    muzzleWorldPos?: THREE.Vector3,
    dispersionRad: number = 0
  ) {
    for (let i = 0; i < this.activeBulletCap; i++) {
      const b = this.bullets[i];
      if (!b.active) {
        b.active = true;
        b.life = 1.8;
        if (muzzleWorldPos) {
          b.position.copy(muzzleWorldPos);
        } else {
          b.position.copy(origin).addScaledVector(forward, 8.2);
        }
        this._tmpVec1.copy(forward);
        if (dispersionRad > 0) {
          const angle = (i * 2.399963 + Math.abs(b.position.x + b.position.z)) % (Math.PI * 2);
          const spread = dispersionRad * (0.35 + ((i * 7) % 11) / 16);
          this._tmpVec2.set(Math.cos(angle) * spread, Math.sin(angle) * spread, 0).applyQuaternion(rot);
          this._tmpVec1.add(this._tmpVec2).normalize();
          b.mesh.quaternion.setFromUnitVectors(this._tmpFwd, this._tmpVec1);
        } else {
          b.mesh.quaternion.copy(rot);
        }
        b.velocity.copy(aircraftVel).addScaledVector(this._tmpVec1, 950);
        b.mesh.position.copy(b.position).sub(origin);
        b.mesh.visible = true;
        return;
      }
    }
  }

  public spawnExplosion(worldPos: THREE.Vector3, origin: THREE.Vector3) {
    for (let i = 0; i < this.activeExplosionCap; i++) {
      const ex = this.explosions[i];
      if (!ex.active) {
        ex.active = true;
        ex.age = 0;
        ex.maxAge = 0.95;
        ex.position.copy(worldPos);
        ex.mesh.position.copy(worldPos).sub(origin);
        ex.mesh.scale.setScalar(2);
        ex.mesh.visible = true;
        return;
      }
    }
  }

  public spawnSmokePuff(
    worldPos: THREE.Vector3,
    origin: THREE.Vector3,
    vel: THREE.Vector3,
    baseScale: number,
    maxAge: number,
    colorHex: string = '#e2e8f0',
    maxOpacity: number = 0.36
  ) {
    for (let i = 0; i < this.activeSmokeCap; i++) {
      const s = this.smokePuffs[i];
      if (!s.active) {
        const safeOpacity = Math.max(0.01, Math.min(1.0, maxOpacity));
        s.active = true;
        s.age = 0;
        s.maxAge = maxAge;
        s.baseScale = baseScale;
        s.maxOpacity = safeOpacity;
        s.position.copy(worldPos);
        s.velocity.copy(vel);
        s.mesh.position.copy(worldPos).sub(origin);
        s.mesh.scale.setScalar(baseScale);
        const mat = s.mesh.material as THREE.ShaderMaterial;
        (mat.uniforms.uColor.value as THREE.Color).set(colorHex);
        mat.uniforms.uOpacity.value = safeOpacity;
        s.mesh.visible = true;
        return;
      }
    }
  }

  /**
   * Emits grooved rubber tire skid marks flush against groundNormal and realistic
   * billowing tire-smoke clouds with ground-wash outward vortex dispersion (Zero-GC ring-buffered).
   */
  public spawnTireSkid(
    wheelWorldPos: THREE.Vector3,
    origin: THREE.Vector3,
    travelDir: THREE.Vector3,
    groundNormal: THREE.Vector3,
    intensity: number,
    streakLengthM: number,
    emitSmoke: boolean,
    outwardSide: number = 0,
    isTouchdownBurst: boolean = false,
    surfaceType: 'paved' | 'terrain' = 'paved'
  ) {
    const clampedIntensity = Math.max(0.1, Math.min(1.0, intensity));
    const isTerrain = surfaceType === 'terrain';

    // 1. Lay grooved rubber skid mark or earthy soil furrow strip flush to local slope plane
    const mark = this.skidMarks[this.skidMarkCursor % this.activeSkidCap];
    this.skidMarkCursor = (this.skidMarkCursor + 1) % this.activeSkidCap;

    mark.active = true;
    mark.age = 0;
    mark.maxAge = (isTerrain ? 4.2 : 5.2) + clampedIntensity * 3.5;
    mark.baseOpacity = (isTerrain ? 0.22 : 0.28) + clampedIntensity * (isTerrain ? 0.34 : 0.52);
    mark.position.copy(wheelWorldPos);

    // Project travel direction tangent to groundNormal for flush surface alignment
    this._tmpSkidNegFwd
      .copy(travelDir)
      .addScaledVector(groundNormal, -travelDir.dot(groundNormal));
    if (this._tmpSkidNegFwd.lengthSq() < 1e-6) {
      this._tmpSkidNegFwd.set(0, 0, -1).addScaledVector(groundNormal, -groundNormal.z);
    }
    this._tmpSkidNegFwd.normalize();
    this._tmpSkidRight.crossVectors(this._tmpSkidNegFwd, groundNormal).normalize();
    this._tmpSkidNegFwd.negate();
    this._tmpSkidMat.makeBasis(this._tmpSkidRight, groundNormal, this._tmpSkidNegFwd);

    mark.mesh.quaternion.setFromRotationMatrix(this._tmpSkidMat);
    mark.mesh.position.copy(wheelWorldPos).sub(origin);
    mark.mesh.scale.set(
      (isTerrain ? 1.05 : 0.85) + clampedIntensity * 0.5,
      1,
      Math.max(1.5, Math.min(6.5, streakLengthM))
    );
    const markMat = mark.mesh.material as THREE.MeshBasicMaterial;
    markMat.color.set(isTerrain ? '#5c4d3c' : this.skidMarkTex ? 0xffffff : '#0f172a');
    markMat.opacity = mark.baseOpacity;
    mark.mesh.visible = true;

    // 2. Emit layered billowing tire smoke (paved) or earthy dust plumes (rough terrain)
    if (emitSmoke) {
      const puffCount = isTouchdownBurst && this.budgetScale >= 0.45 ? 2 : 1;
      for (let pIdx = 0; pIdx < puffCount; pIdx++) {
        const puff = this.tireSmokePuffs[this.tireSmokeCursor % this.activeTireSmokeCap];
        this.tireSmokeCursor = (this.tireSmokeCursor + 1) % this.activeTireSmokeCap;

        const seed = (this.tireSmokeCursor % 7) - 3;
        const sideDir = outwardSide !== 0 ? outwardSide : seed >= 0 ? 1 : -1;
        const isSecondaryWake = pIdx === 1;

        puff.active = true;
        puff.age = 0;
        puff.maxAge =
          (isTouchdownBurst ? 1.15 : 0.85) +
          clampedIntensity * 0.55 +
          (isSecondaryWake ? 0.35 : 0) +
          (isTerrain ? 0.35 : 0);
        const terrainScaleMult = isTerrain ? 1.22 : 1.0;
        puff.baseScale =
          (isTouchdownBurst ? 1.05 + clampedIntensity * 0.55 : 0.72 + clampedIntensity * 0.45) *
          terrainScaleMult;
        puff.maxScale = puff.baseScale * (isTerrain ? 4.8 : isSecondaryWake ? 4.4 : 3.5);
        puff.peakOpacity = isSecondaryWake
          ? 0.24 + clampedIntensity * 0.24
          : (isTerrain ? 0.38 : 0.32) + clampedIntensity * 0.36;
        puff.rotSpeed = (this.tireSmokeCursor % 2 === 0 ? 1 : -1) * (0.45 + Math.abs(seed) * 0.18);

        puff.position
          .copy(wheelWorldPos)
          .addScaledVector(groundNormal, isSecondaryWake ? 0.28 : 0.16)
          .addScaledVector(this._tmpSkidRight, sideDir * (isSecondaryWake ? 0.35 : 0.12));

        // Realistic ground-effect vortex dispersion: lifts modestly off surface & curls outward away from fuselage
        const upwardSpeed = (isSecondaryWake ? 1.45 : 0.95) + clampedIntensity * 1.15;
        const outwardSpeed = sideDir * (1.25 + clampedIntensity * 1.85 + Math.abs(seed) * 0.22);
        const wakeSpeed = (isSecondaryWake ? 3.2 : 1.8) + clampedIntensity * 2.4;

        puff.velocity
          .copy(groundNormal)
          .multiplyScalar(upwardSpeed)
          .addScaledVector(this._tmpSkidRight, outwardSpeed)
          .addScaledVector(this._tmpSkidNegFwd, wakeSpeed);

        puff.sprite.position.copy(puff.position).sub(origin);
        puff.sprite.scale.set(puff.baseScale, puff.baseScale, 1);
        const sMat = puff.sprite.material;
        sMat.rotation = (this.tireSmokeCursor * 1.37) % (Math.PI * 2);
        if (isTerrain) {
          sMat.color.set(isSecondaryWake ? '#b5a284' : '#968265');
        } else {
          sMat.color.set(isSecondaryWake ? '#e2e8f0' : '#f8fafc');
        }
        sMat.opacity = puff.peakOpacity * 0.35;
        puff.sprite.visible = true;
      }
    }
  }

  public spawnShockwave(worldPos: THREE.Vector3, origin: THREE.Vector3, rot: THREE.Quaternion) {
    for (let i = 0; i < this.activeShockwaveCap; i++) {
      const sw = this.shockwaves[i];
      if (!sw.active) {
        sw.active = true;
        sw.age = 0;
        sw.maxAge = 0.85;
        sw.position.copy(worldPos);
        sw.mesh.position.copy(worldPos).sub(origin);
        sw.mesh.quaternion.copy(rot);
        sw.mesh.scale.setScalar(3);
        sw.mesh.visible = true;
        return;
      }
    }
  }

  public spawnFlare(
    worldPos: THREE.Vector3,
    origin: THREE.Vector3,
    vel: THREE.Vector3
  ) {
    for (let i = 0; i < this.activeFlareCap; i++) {
      const f = this.flares[i];
      if (!f.active) {
        f.active = true;
        f.life = 3.0;
        f.maxLife = 3.0;
        f.position.copy(worldPos);
        f.velocity.copy(vel);
        f.mesh.position.copy(worldPos).sub(origin);
        (f.mesh.material as THREE.MeshBasicMaterial).opacity = 1.0;
        f.mesh.visible = true;
        return;
      }
    }
  }

  public spawnMissile(
    origin: THREE.Vector3,
    rot: THREE.Quaternion,
    aircraftVel: THREE.Vector3,
    target: DroneTarget | null,
    isBvr: boolean
  ) {
    const mGroup = new THREE.Group();
    const body = new THREE.Mesh(this.missileBodyGeo, this.missileBodyMat);
    const fin = new THREE.Mesh(this.missileFinGeo, isBvr ? this.missileFinBvrMat : this.missileFinAim9Mat);
    fin.position.set(0, 0, 1.1);
    mGroup.add(body, fin);
    mGroup.frustumCulled = false;

    this._tmpVec1.set(0, -1, 0).applyQuaternion(rot);
    this._tmpVec2.set(0, 0, -1).applyQuaternion(rot);
    const launchWorldPos = origin.clone().addScaledVector(this._tmpVec1, 1.4);

    mGroup.position.set(0, -1.4, 0);
    mGroup.quaternion.copy(rot);
    this.scene.add(mGroup);

    this.missiles.push({
      group: mGroup,
      position: launchWorldPos,
      velocity: aircraftVel.clone().addScaledVector(this._tmpVec2, 220),
      target,
      speedMs: isBvr ? 920 : 680,
      turnFactor: isBvr ? 0.08 : 0.13,
      life: isBvr ? 14.0 : 8.0,
    });
  }

  public update(
    dt: number,
    origin: THREE.Vector3,
    earthUp: THREE.Vector3,
    drones: DroneTarget[],
    emitSmokeTick: boolean,
    onDroneHit: (drone: DroneTarget, damage: number, rewardCredits: number, rewardScore: number) => void,
    groundElevationMeters: number = 0
  ) {
    // 1. Bullets
    for (let i = 0; i < this.bullets.length; i++) {
      const b = this.bullets[i];
      if (!b.active) continue;
      b.life -= dt;
      b.position.addScaledVector(b.velocity, dt);
      b.mesh.position.copy(b.position).sub(origin);

      for (let j = 0; j < drones.length; j++) {
        const drone = drones[j];
        if (!drone.active) continue;
        this._tmpVec1.set(drone.position.x, drone.position.y, drone.position.z);
        if (b.position.distanceTo(this._tmpVec1) < drone.radius + 10.0) {
          b.life = 0;
          onDroneHit(drone, 25, 350, 500);
          break;
        }
      }

      if (b.life > 0 && b.position.length() <= 6371000 + groundElevationMeters + 3.0) {
        b.life = 0;
        this.spawnExplosion(b.position, origin);
        this._tmpVec1.copy(earthUp).multiplyScalar(14);
        this.spawnSmokePuff(b.position, origin, this._tmpVec1, 1.8, 1.4, '#a89f91');
      }

      if (b.life <= 0) {
        b.active = false;
        b.mesh.visible = false;
      }
    }

    // 2. Active Missiles
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      m.life -= dt;

      if (m.target && m.target.active) {
        this._tmpVec1.set(m.target.position.x, m.target.position.y, m.target.position.z);
        this._tmpVec2.copy(this._tmpVec1).sub(m.position).normalize();
        this._tmpVec2.multiplyScalar(m.speedMs);
        m.velocity.lerp(this._tmpVec2, m.turnFactor);
        this._tmpVec2.copy(m.velocity).normalize();
        m.group.quaternion.setFromUnitVectors(this._tmpFwd, this._tmpVec2);

        if (m.position.distanceTo(this._tmpVec1) < m.target.radius + 14.0) {
          m.life = 0;
          onDroneHit(m.target, m.target.maxHealth, 600, 1000);
        }
      }

      m.position.addScaledVector(m.velocity, dt);
      m.group.position.copy(m.position).sub(origin);
      if (m.life > 0 && emitSmokeTick) {
        this._tmpVec1.copy(m.velocity).multiplyScalar(0.05);
        this.spawnSmokePuff(m.position, origin, this._tmpVec1, 0.75, 1.1, '#f8fafc');
      }

      if (m.life <= 0) {
        this.scene.remove(m.group);
        this.missiles.splice(i, 1);
      }
    }

    // 3. Flares
    for (let i = 0; i < this.flares.length; i++) {
      const f = this.flares[i];
      if (!f.active) continue;
      f.life -= dt;
      f.velocity.addScaledVector(earthUp, -9.81 * dt);
      f.velocity.multiplyScalar(0.985);
      f.position.addScaledVector(f.velocity, dt);
      f.mesh.position.copy(f.position).sub(origin);
      (f.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, f.life / f.maxLife);
      if (f.life <= 0) {
        f.active = false;
        f.mesh.visible = false;
      }
    }

    // 4. Explosions
    for (let i = 0; i < this.explosions.length; i++) {
      const ex = this.explosions[i];
      if (!ex.active) continue;
      ex.age += dt;
      const p = Math.min(1, ex.age / ex.maxAge);
      ex.mesh.scale.setScalar(2 + p * 34);
      ex.mesh.position.copy(ex.position).sub(origin);
      (ex.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.92;
      if (p >= 1) {
        ex.active = false;
        ex.mesh.visible = false;
      }
    }

    // 5. Smoke Puffs
    for (let i = 0; i < this.smokePuffs.length; i++) {
      const s = this.smokePuffs[i];
      if (!s.active) continue;
      s.age += dt;
      const p = Math.min(1, s.age / s.maxAge);
      s.position.addScaledVector(s.velocity, dt);
      s.mesh.position.copy(s.position).sub(origin);
      s.mesh.scale.setScalar(s.baseScale * (1 + p * 3.2));
      const mat = s.mesh.material as THREE.ShaderMaterial;
      mat.uniforms.uOpacity.value = (1 - p) * s.maxOpacity;
      if (p >= 1) {
        s.active = false;
        s.mesh.visible = false;
      }
    }

    // 6. Sonic Shockwaves
    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i];
      if (!sw.active) continue;
      sw.age += dt;
      const p = Math.min(1, sw.age / sw.maxAge);
      sw.mesh.position.copy(sw.position).sub(origin);
      sw.mesh.scale.setScalar(3 + p * 78);
      (sw.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.72;
      if (p >= 1) {
        sw.active = false;
        sw.mesh.visible = false;
      }
    }

    // 7. Tire Skid Marks (floating-origin anchored & gradual fade)
    for (let i = 0; i < this.skidMarks.length; i++) {
      const m = this.skidMarks[i];
      if (!m.active) continue;
      m.age += dt;
      const p = Math.min(1, m.age / m.maxAge);
      m.mesh.position.copy(m.position).sub(origin);
      (m.mesh.material as THREE.MeshBasicMaterial).opacity = m.baseOpacity * (1 - p);
      if (p >= 1) {
        m.active = false;
        m.mesh.visible = false;
      }
    }

    // 8. Billowing Tire-Smoke Plumes (smooth ease-in, drag deceleration & swirl expansion)
    const dragFactor = Math.exp(-dt * 2.2);
    for (let i = 0; i < this.tireSmokePuffs.length; i++) {
      const t = this.tireSmokePuffs[i];
      if (!t.active) continue;
      t.age += dt;
      const p = Math.min(1, t.age / t.maxAge);
      t.position.addScaledVector(t.velocity, dt);
      t.velocity.multiplyScalar(dragFactor);
      t.sprite.position.copy(t.position).sub(origin);

      const sizeFactor = t.baseScale + (t.maxScale - t.baseScale) * Math.sqrt(p);
      t.sprite.scale.set(sizeFactor, sizeFactor * 0.88, 1);

      const fadeIn = Math.min(1, p * 6.5);
      const fadeOut = Math.pow(1 - p, 1.35);
      t.sprite.material.opacity = t.peakOpacity * fadeIn * fadeOut;
      t.sprite.material.rotation += t.rotSpeed * dt;
      if (p >= 1) {
        t.active = false;
        t.sprite.visible = false;
      }
    }
  }

  public dispose() {
    this.bulletGeo.dispose();
    this.bulletMat.dispose();
    this.explosionGeo.dispose();
    this.smokeGeo.dispose();
    this.shockwaveGeo.dispose();
    this.flareGeo.dispose();
    this.skidMarkGeo.dispose();
    this.tireSmokeTex?.dispose();
    this.skidMarkTex?.dispose();
    this.missileBodyGeo.dispose();
    this.missileFinGeo.dispose();
    this.missileBodyMat.dispose();
    this.missileFinAim9Mat.dispose();
    this.missileFinBvrMat.dispose();
    for (const ex of this.explosions) (ex.mesh.material as THREE.Material).dispose();
    for (const s of this.smokePuffs) (s.mesh.material as THREE.Material).dispose();
    for (const sw of this.shockwaves) (sw.mesh.material as THREE.Material).dispose();
    for (const f of this.flares) (f.mesh.material as THREE.Material).dispose();
    for (const m of this.skidMarks) (m.mesh.material as THREE.Material).dispose();
    for (const t of this.tireSmokePuffs) t.sprite.material.dispose();
  }
}

// Adaptive pixelRatio scaler keeping 60fps smooth on mobile & high-DPI desktops without GC
export class DynamicResolutionScaler {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly isSoftwareGl: boolean;
  private readonly maxRatio: number;
  private currentRatio: number;
  private accumTime = 0;
  private frameCount = 0;
  private cooldown = 0;

  constructor(renderer: THREE.WebGLRenderer, isSoftwareGl: boolean) {
    this.renderer = renderer;
    this.isSoftwareGl = isSoftwareGl;
    const isMobileViewport =
      typeof navigator !== 'undefined' &&
      (/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ||
        (typeof window !== 'undefined' &&
          navigator.maxTouchPoints > 0 &&
          window.innerWidth < 1024));
    const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    this.maxRatio = isSoftwareGl
      ? 1.0
      : isMobileViewport
      ? Math.min(rawDpr, 1.35)
      : Math.min(rawDpr, 2.0);
    this.currentRatio = this.maxRatio;
    this.renderer.setPixelRatio(this.currentRatio);
  }

  public getCurrentRatio(): number {
    return this.currentRatio;
  }

  public getMaxRatio(): number {
    return this.maxRatio;
  }

  public sampleFrame(dt: number) {
    if (this.isSoftwareGl) return;
    this.accumTime += dt;
    this.frameCount++;
    if (this.cooldown > 0) this.cooldown -= dt;

    if (this.accumTime < 1.2 || this.frameCount < 20) return;

    const avgFps = this.frameCount / Math.max(0.001, this.accumTime);
    this.accumTime = 0;
    this.frameCount = 0;

    if (this.cooldown > 0) return;

    if (avgFps < 46 && this.currentRatio > 0.78) {
      this.currentRatio = Math.max(0.75, Number((this.currentRatio - 0.15).toFixed(2)));
      this.renderer.setPixelRatio(this.currentRatio);
      this.cooldown = 2.0;
    } else if (avgFps > 57 && this.currentRatio < this.maxRatio - 0.05) {
      this.currentRatio = Math.min(this.maxRatio, Number((this.currentRatio + 0.12).toFixed(2)));
      this.renderer.setPixelRatio(this.currentRatio);
      this.cooldown = 2.5;
    }
  }
}

export type QualityTier = 'low' | 'medium' | 'high' | 'ultra';

export type QualitySettingMode = 'auto' | 'low' | 'med' | 'high';

export type EffectiveQualityLevel = 'LOW' | 'MED' | 'HIGH';

export const QUALITY_MODE_STORAGE_KEY = 'sim_quality_mode';

export function parseQualitySettingMode(raw: string | null | undefined): QualitySettingMode {
  if (raw === 'low' || raw === 'med' || raw === 'high' || raw === 'auto') {
    return raw;
  }
  return 'auto';
}

export function qualityTierToEffectiveLevel(tier: QualityTier): EffectiveQualityLevel {
  if (tier === 'low') return 'LOW';
  if (tier === 'medium') return 'MED';
  return 'HIGH';
}

export type GpuTierHint = 'software' | 'low' | 'mid' | 'high';

export interface DeviceHardwareCapabilities {
  cores: number;
  memoryGb: number | null;
  isMobile: boolean;
  rawDpr: number;
  isSoftwareGl: boolean;
  gpuRenderer: string;
  gpuTierHint: GpuTierHint;
}

export interface QualityPresetConfig {
  tier: QualityTier;
  effectiveLevel: EffectiveQualityLevel;
  label: string;
  maxDpr: number;
  terrainInnerSegs: number;
  terrainOuterSegs: number;
  demPrefetchIntervalFrames: number;
  demMaxPending: number;
  terrainInnerRebuildBudget: number;
  terrainOuterRebuildBudget: number;
  maxPendingTiles: number;
  buildingFullRadiusM: number;
  buildingLandmarkRadiusM: number;
  maxDynamicBuildings: number;
  sceneryLodM: number;
  propLodM: number;
  enableTerrainBump: boolean;
  enableShadows: boolean;
  enableHeavyPost: boolean;
  enableAtmosphereHalo: boolean;
  enableHeatHaze: boolean;
  enableVolumetricClouds360: boolean;
  enableMachVaporCone: boolean;
  enableWingtipVortex: boolean;
  oceanDetailLevel: number;
  cloudDensityScale: number;
  vfxDensityScale: number;
  particleCapScale: number;
  contrailStepModulo: number;
  mapBgUpdateIntervalFrames: number;
  tilePumpIntervalFrames: number;
  maxTileCacheSize: number;
}

export type QualityChangeReason = 'hardware' | 'fps_drop' | 'fps_headroom' | 'manual';

export interface AdaptiveQualitySnapshot {
  mode: QualitySettingMode;
  effectiveLevel: EffectiveQualityLevel;
  tier: QualityTier;
  slidingAvgFps: number;
  cooldownRemainingSec: number;
  upgradeHoldRemainingSec: number;
  capabilities: DeviceHardwareCapabilities;
  preset: QualityPresetConfig;
}

const QUALITY_TIER_ORDER: readonly QualityTier[] = ['low', 'medium', 'high', 'ultra'];

export function classifyGpuRendererTier(
  gpuRenderer: string,
  isSoftwareGl: boolean
): GpuTierHint {
  if (isSoftwareGl) return 'software';
  const r = (gpuRenderer || '').toLowerCase();
  if (
    r.includes('swiftshader') ||
    r.includes('llvmpipe') ||
    r.includes('software') ||
    r.includes('microsoft basic render')
  ) {
    return 'software';
  }
  if (
    /\b(rtx|gtx|radeon rx|radeon pro|arc a|arc b|apple m[1-9]|apple gpu|adreno \(tm\) 7[3-9]\d|adreno 7[3-9]\d|mali-g7[7-9]|mali-g71[0-9]|immortalis|xclipse)\b/.test(
      r
    )
  ) {
    return 'high';
  }
  if (
    /\b(mali-4|mali-t|mali-g5[12]|mali-g3|adreno \(tm\) [345]\d\d|adreno \(tm\) 61\d|adreno 61\d|powervr|vivante|tegra|hd graphics [2345]\d\d\d)\b/.test(
      r
    )
  ) {
    return 'low';
  }
  return 'mid';
}

export function detectDeviceHardwareCapabilities(
  renderer?: THREE.WebGLRenderer,
  isSoftwareGlOverride?: boolean
): DeviceHardwareCapabilities {
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number })
      : undefined;
  const win = typeof window !== 'undefined' ? window : undefined;

  const cores =
    nav && typeof nav.hardwareConcurrency === 'number' && Number.isFinite(nav.hardwareConcurrency)
      ? Math.max(1, Math.round(nav.hardwareConcurrency))
      : 4;
  const memoryGb =
    nav && typeof nav.deviceMemory === 'number' && Number.isFinite(nav.deviceMemory)
      ? nav.deviceMemory
      : null;

  const ua = nav?.userAgent ?? '';
  const touchPoints = nav?.maxTouchPoints ?? 0;
  const hasCoarsePointer =
    win && typeof win.matchMedia === 'function'
      ? win.matchMedia('(pointer: coarse)').matches
      : false;
  const minDim = win
    ? Math.min(win.innerWidth || 9999, win.innerHeight || 9999)
    : 9999;
  const isMobile =
    /Mobi|Android|iPhone|iPad|iPod/i.test(ua) ||
    hasCoarsePointer ||
    (touchPoints > 0 && minDim <= 1024);
  const rawDpr =
    win && typeof win.devicePixelRatio === 'number' && Number.isFinite(win.devicePixelRatio)
      ? Math.max(0.5, win.devicePixelRatio)
      : 1;

  let gpuRenderer = '';
  try {
    const gl = renderer?.getContext?.();
    if (gl && typeof gl.getExtension === 'function') {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) {
        gpuRenderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
      }
      if (!gpuRenderer) {
        gpuRenderer = String(gl.getParameter(gl.RENDERER) || '');
      }
    }
  } catch {
    gpuRenderer = '';
  }

  const detectedSoftware =
    Boolean(isSoftwareGlOverride) ||
    /swiftshader|llvmpipe|software|microsoft basic render/i.test(gpuRenderer);
  const gpuTierHint = classifyGpuRendererTier(gpuRenderer, detectedSoftware);

  return {
    cores,
    memoryGb,
    isMobile,
    rawDpr,
    isSoftwareGl: detectedSoftware,
    gpuRenderer,
    gpuTierHint,
  };
}

export function classifyInitialQualityTier(caps: DeviceHardwareCapabilities): QualityTier {
  if (caps.isSoftwareGl || caps.gpuTierHint === 'software') {
    return 'low';
  }

  if (caps.isMobile) {
    if (
      caps.gpuTierHint === 'low' ||
      caps.cores <= 4 ||
      (caps.memoryGb !== null && caps.memoryGb <= 3)
    ) {
      return 'low';
    }
    if (
      caps.gpuTierHint === 'high' &&
      caps.cores >= 6 &&
      (caps.memoryGb === null || caps.memoryGb >= 6)
    ) {
      return 'high';
    }
    return 'medium';
  }

  // Desktop / Laptop
  if (
    caps.gpuTierHint === 'low' ||
    caps.cores <= 2 ||
    (caps.memoryGb !== null && caps.memoryGb <= 4)
  ) {
    return 'medium';
  }
  if (
    caps.gpuTierHint === 'high' &&
    caps.cores >= 8 &&
    (caps.memoryGb === null || caps.memoryGb >= 8)
  ) {
    return 'ultra';
  }
  if (caps.cores >= 4) {
    return 'high';
  }
  return 'medium';
}

export function getQualityPreset(
  tier: QualityTier,
  caps: Pick<DeviceHardwareCapabilities, 'isMobile' | 'rawDpr' | 'isSoftwareGl'>
): QualityPresetConfig {
  const rawDpr = Math.max(0.75, Number.isFinite(caps.rawDpr) ? caps.rawDpr : 1.0);

  if (tier === 'low') {
    const dpr = caps.isSoftwareGl ? 1.0 : 0.85;
    return {
      tier: 'low',
      effectiveLevel: 'LOW',
      label: '省電流暢',
      maxDpr: dpr,
      terrainInnerSegs: 16,
      terrainOuterSegs: 8,
      demPrefetchIntervalFrames: 96,
      demMaxPending: 2,
      terrainInnerRebuildBudget: 2,
      terrainOuterRebuildBudget: 1,
      maxPendingTiles: 2,
      buildingFullRadiusM: 14000,
      buildingLandmarkRadiusM: 32000,
      maxDynamicBuildings: 240,
      sceneryLodM: 16000,
      propLodM: 10000,
      enableTerrainBump: false,
      enableShadows: false,
      enableHeavyPost: false,
      enableAtmosphereHalo: false,
      enableHeatHaze: false,
      enableVolumetricClouds360: false,
      enableMachVaporCone: false,
      enableWingtipVortex: false,
      oceanDetailLevel: 0.35,
      cloudDensityScale: 0.45,
      vfxDensityScale: 0.4,
      particleCapScale: 0.25,
      contrailStepModulo: 6,
      mapBgUpdateIntervalFrames: 4,
      tilePumpIntervalFrames: 6,
      maxTileCacheSize: 48,
    };
  }

  if (tier === 'medium') {
    const targetCap = caps.isMobile ? 1.05 : 1.25;
    const dpr = caps.isSoftwareGl ? 1.0 : Number(Math.min(rawDpr, targetCap).toFixed(2));
    return {
      tier: 'medium',
      effectiveLevel: 'MED',
      label: '均衡畫質',
      maxDpr: dpr,
      terrainInnerSegs: 22,
      terrainOuterSegs: 12,
      demPrefetchIntervalFrames: 60,
      demMaxPending: 3,
      terrainInnerRebuildBudget: 2,
      terrainOuterRebuildBudget: 1,
      maxPendingTiles: 4,
      buildingFullRadiusM: 22000,
      buildingLandmarkRadiusM: 46000,
      maxDynamicBuildings: 480,
      sceneryLodM: 24000,
      propLodM: 16000,
      enableTerrainBump: true,
      enableShadows: !caps.isSoftwareGl,
      enableHeavyPost: false,
      enableAtmosphereHalo: true,
      enableHeatHaze: false,
      enableVolumetricClouds360: false,
      enableMachVaporCone: false,
      enableWingtipVortex: false,
      oceanDetailLevel: 0.6,
      cloudDensityScale: 0.7,
      vfxDensityScale: 0.65,
      particleCapScale: 0.6,
      contrailStepModulo: 4,
      mapBgUpdateIntervalFrames: 2,
      tilePumpIntervalFrames: 2,
      maxTileCacheSize: 72,
    };
  }

  if (tier === 'high') {
    const targetCap = caps.isMobile ? 1.25 : 1.45;
    const dpr = caps.isSoftwareGl ? 1.0 : Number(Math.min(rawDpr, targetCap).toFixed(2));
    return {
      tier: 'high',
      effectiveLevel: 'HIGH',
      label: '高畫質',
      maxDpr: dpr,
      terrainInnerSegs: 30,
      terrainOuterSegs: 16,
      demPrefetchIntervalFrames: 32,
      demMaxPending: 4,
      terrainInnerRebuildBudget: 3,
      terrainOuterRebuildBudget: 2,
      maxPendingTiles: 8,
      buildingFullRadiusM: 30000,
      buildingLandmarkRadiusM: 60000,
      maxDynamicBuildings: 760,
      sceneryLodM: 32000,
      propLodM: 22000,
      enableTerrainBump: true,
      enableShadows: !caps.isSoftwareGl,
      enableHeavyPost: true,
      enableAtmosphereHalo: true,
      enableHeatHaze: true,
      enableVolumetricClouds360: true,
      enableMachVaporCone: true,
      enableWingtipVortex: true,
      oceanDetailLevel: 0.85,
      cloudDensityScale: 0.9,
      vfxDensityScale: 0.85,
      particleCapScale: 0.9,
      contrailStepModulo: 3,
      mapBgUpdateIntervalFrames: 1,
      tilePumpIntervalFrames: 1,
      maxTileCacheSize: 96,
    };
  }

  // 'ultra'
  const targetCap = caps.isMobile ? 1.35 : 1.5;
  const dpr = caps.isSoftwareGl ? 1.0 : Number(Math.min(rawDpr, targetCap).toFixed(2));
  return {
    tier: 'ultra',
    effectiveLevel: 'HIGH',
    label: '極致寫實',
    maxDpr: dpr,
    terrainInnerSegs: 36,
    terrainOuterSegs: 18,
    demPrefetchIntervalFrames: 20,
    demMaxPending: 6,
    terrainInnerRebuildBudget: 3,
    terrainOuterRebuildBudget: 2,
    maxPendingTiles: 16,
    buildingFullRadiusM: 38000,
    buildingLandmarkRadiusM: 74000,
    maxDynamicBuildings: 1024,
    sceneryLodM: 38000,
    propLodM: 26000,
    enableTerrainBump: true,
    enableShadows: !caps.isSoftwareGl,
    enableHeavyPost: true,
    enableAtmosphereHalo: true,
    enableHeatHaze: true,
    enableVolumetricClouds360: true,
    enableMachVaporCone: true,
    enableWingtipVortex: true,
    oceanDetailLevel: 1.0,
    cloudDensityScale: 1.0,
    vfxDensityScale: 1.0,
    particleCapScale: 1.0,
    contrailStepModulo: 2,
    mapBgUpdateIntervalFrames: 1,
    tilePumpIntervalFrames: 1,
    maxTileCacheSize: 120,
  };
}

/**
 * Resolves exact manual rendering presets for LOW / MED / HIGH user selection.
 */
export function getManualQualityPreset(
  mode: Exclude<QualitySettingMode, 'auto'>,
  caps: Pick<DeviceHardwareCapabilities, 'isMobile' | 'rawDpr' | 'isSoftwareGl'>
): QualityPresetConfig {
  const rawDpr = Math.max(0.5, Number.isFinite(caps.rawDpr) ? caps.rawDpr : 1.0);

  if (mode === 'low') {
    const base = getQualityPreset('low', caps);
    return {
      ...base,
      effectiveLevel: 'LOW',
      label: 'LOW 省電',
      maxDpr: Number(Math.min(rawDpr, 1.0).toFixed(2)),
    };
  }

  if (mode === 'med') {
    const base = getQualityPreset('medium', caps);
    return {
      ...base,
      effectiveLevel: 'MED',
      label: 'MED 均衡',
      maxDpr: Number(Math.min(rawDpr, 1.35).toFixed(2)),
    };
  }

  const base = getQualityPreset('ultra', caps);
  return {
    ...base,
    effectiveLevel: 'HIGH',
    label: 'HIGH 高畫質',
    maxDpr: Number(Math.min(rawDpr, 2.0).toFixed(2)),
    enableShadows: true,
    enableTerrainBump: true,
    enableHeavyPost: true,
    enableAtmosphereHalo: true,
    enableHeatHaze: true,
    enableVolumetricClouds360: true,
    enableMachVaporCone: true,
    enableWingtipVortex: true,
    particleCapScale: 1.0,
  };
}

export interface AdaptiveQualityControllerOptions {
  isSoftwareGl?: boolean;
  capabilitiesOverride?: DeviceHardwareCapabilities;
  initialMode?: QualitySettingMode;
  initialTierOverride?: QualityTier;
  maxTierOverride?: QualityTier;
  downgradeFpsThreshold?: number;
  upgradeFpsThreshold?: number;
  downgradeSustainSec?: number;
  upgradeSustainSec?: number;
  downgradeCooldownSec?: number;
  upgradeCooldownSec?: number;
  postDowngradeUpgradeHoldSec?: number;
  minSampleFrames?: number;
  onTierChange?: (preset: QualityPresetConfig, reason: QualityChangeReason) => void;
}

/**
 * Hardware-seeded + sliding-window FPS adaptive quality controller.
 * Supports AUTO (adaptive with hysteresis & anti-oscillation cooldowns) and
 * locked manual modes (LOW / MED / HIGH). Zero per-frame allocations.
 */
export class AdaptiveQualityController {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly capabilities: DeviceHardwareCapabilities;
  private readonly maxTierIdx: number;
  private readonly downgradeFpsThreshold: number;
  private readonly upgradeFpsThreshold: number;
  private readonly downgradeSustainSec: number;
  private readonly upgradeSustainSec: number;
  private readonly downgradeCooldownSec: number;
  private readonly upgradeCooldownSec: number;
  private readonly postDowngradeUpgradeHoldSec: number;
  private readonly minSampleFrames: number;
  private readonly onTierChange?: (preset: QualityPresetConfig, reason: QualityChangeReason) => void;

  private readonly windowSize = 45;
  private readonly dtRing = new Float32Array(45);
  private ringHead = 0;
  private ringCount = 0;
  private ringSumSec = 0;
  private slidingAvgFps = 60;

  private lowFpsAccumSec = 0;
  private highFpsAccumSec = 0;
  private actionCooldownSec = 0;
  private upgradeHoldSec = 0;

  private qualityMode: QualitySettingMode;
  private currentTierIdx: number;
  private currentPreset: QualityPresetConfig;

  constructor(renderer: THREE.WebGLRenderer, options?: AdaptiveQualityControllerOptions) {
    this.renderer = renderer;
    this.capabilities =
      options?.capabilitiesOverride ??
      detectDeviceHardwareCapabilities(renderer, options?.isSoftwareGl);

    const maxTier: QualityTier =
      options?.maxTierOverride ?? (this.capabilities.isMobile ? 'high' : 'ultra');
    this.maxTierIdx = Math.max(0, QUALITY_TIER_ORDER.indexOf(maxTier));
    this.qualityMode = options?.initialMode ?? 'auto';

    this.downgradeFpsThreshold = options?.downgradeFpsThreshold ?? 35;
    this.upgradeFpsThreshold = options?.upgradeFpsThreshold ?? 52;
    this.downgradeSustainSec = options?.downgradeSustainSec ?? 2.0;
    this.upgradeSustainSec = options?.upgradeSustainSec ?? 4.5;
    this.downgradeCooldownSec = options?.downgradeCooldownSec ?? 4.0;
    this.upgradeCooldownSec = options?.upgradeCooldownSec ?? 5.0;
    this.postDowngradeUpgradeHoldSec = options?.postDowngradeUpgradeHoldSec ?? 10.0;
    this.minSampleFrames = Math.max(4, Math.min(this.windowSize, options?.minSampleFrames ?? 20));
    this.onTierChange = options?.onTierChange;

    if (this.qualityMode === 'auto') {
      const detectedTier =
        options?.initialTierOverride ?? classifyInitialQualityTier(this.capabilities);
      this.currentTierIdx = Math.min(
        this.maxTierIdx,
        Math.max(0, QUALITY_TIER_ORDER.indexOf(detectedTier))
      );
      const initTier = QUALITY_TIER_ORDER[this.currentTierIdx];
      this.currentPreset = getQualityPreset(initTier, this.capabilities);
      this.renderer.setPixelRatio(this.currentPreset.maxDpr);
      this.onTierChange?.(this.currentPreset, 'hardware');
    } else {
      this.currentTierIdx =
        this.qualityMode === 'low' ? 0 : this.qualityMode === 'med' ? 1 : this.maxTierIdx;
      this.currentPreset = getManualQualityPreset(this.qualityMode, this.capabilities);
      this.renderer.setPixelRatio(this.currentPreset.maxDpr);
      this.onTierChange?.(this.currentPreset, 'manual');
    }
  }

  public getQualityMode(): QualitySettingMode {
    return this.qualityMode;
  }

  public getEffectiveLevel(): EffectiveQualityLevel {
    return this.currentPreset.effectiveLevel;
  }

  public getTier(): QualityTier {
    return this.currentPreset.tier;
  }

  public getPreset(): QualityPresetConfig {
    return this.currentPreset;
  }

  public getHardwareCapabilities(): DeviceHardwareCapabilities {
    return this.capabilities;
  }

  public getSlidingAvgFps(): number {
    return this.slidingAvgFps;
  }

  public getSnapshot(): AdaptiveQualitySnapshot {
    return {
      mode: this.qualityMode,
      effectiveLevel: this.currentPreset.effectiveLevel,
      tier: this.currentPreset.tier,
      slidingAvgFps: Number(this.slidingAvgFps.toFixed(1)),
      cooldownRemainingSec: Number(Math.max(0, this.actionCooldownSec).toFixed(2)),
      upgradeHoldRemainingSec: Number(Math.max(0, this.upgradeHoldSec).toFixed(2)),
      capabilities: this.capabilities,
      preset: this.currentPreset,
    };
  }

  public setQualityMode(mode: QualitySettingMode): QualityPresetConfig {
    this.qualityMode = mode;
    this.lowFpsAccumSec = 0;
    this.highFpsAccumSec = 0;
    this.actionCooldownSec = 0;
    this.upgradeHoldSec = 0;

    if (mode === 'auto') {
      const detectedTier = classifyInitialQualityTier(this.capabilities);
      this.currentTierIdx = Math.min(
        this.maxTierIdx,
        Math.max(0, QUALITY_TIER_ORDER.indexOf(detectedTier))
      );
      this.currentPreset = getQualityPreset(
        QUALITY_TIER_ORDER[this.currentTierIdx],
        this.capabilities
      );
    } else {
      this.currentTierIdx = mode === 'low' ? 0 : mode === 'med' ? 1 : this.maxTierIdx;
      this.currentPreset = getManualQualityPreset(mode, this.capabilities);
    }

    this.renderer.setPixelRatio(this.currentPreset.maxDpr);
    this.onTierChange?.(this.currentPreset, 'manual');
    return this.currentPreset;
  }

  public refreshRawDpr(rawDpr: number): void {
    const safeDpr = Math.max(0.5, Number.isFinite(rawDpr) ? rawDpr : 1.0);
    this.capabilities.rawDpr = safeDpr;
    this.currentPreset =
      this.qualityMode === 'auto'
        ? getQualityPreset(QUALITY_TIER_ORDER[this.currentTierIdx], this.capabilities)
        : getManualQualityPreset(this.qualityMode, this.capabilities);
    this.renderer.setPixelRatio(this.currentPreset.maxDpr);
  }

  public setTier(tier: QualityTier, reason: QualityChangeReason = 'manual'): boolean {
    const nextIdx = Math.min(
      this.maxTierIdx,
      Math.max(0, QUALITY_TIER_ORDER.indexOf(tier))
    );
    if (nextIdx === this.currentTierIdx) return false;
    this.currentTierIdx = nextIdx;
    this.currentPreset = getQualityPreset(QUALITY_TIER_ORDER[nextIdx], this.capabilities);
    this.renderer.setPixelRatio(this.currentPreset.maxDpr);
    this.lowFpsAccumSec = 0;
    this.highFpsAccumSec = 0;
    this.onTierChange?.(this.currentPreset, reason);
    return true;
  }

  public sampleFrame(rawDt: number): boolean {
    const dt = Math.max(0.004, Math.min(0.25, Number.isFinite(rawDt) ? rawDt : 0.016));

    if (this.ringCount === this.windowSize) {
      this.ringSumSec -= this.dtRing[this.ringHead];
    } else {
      this.ringCount++;
    }
    this.dtRing[this.ringHead] = dt;
    this.ringSumSec += dt;
    this.ringHead = (this.ringHead + 1) % this.windowSize;

    if (this.ringSumSec > 0.001) {
      this.slidingAvgFps = this.ringCount / this.ringSumSec;
    }

    if (this.actionCooldownSec > 0) {
      this.actionCooldownSec = Math.max(0, this.actionCooldownSec - dt);
    }
    if (this.upgradeHoldSec > 0) {
      this.upgradeHoldSec = Math.max(0, this.upgradeHoldSec - dt);
    }

    // Manual LOW / MED / HIGH selection locks quality and disables automatic FPS switching
    if (this.qualityMode !== 'auto') {
      return false;
    }

    if (this.capabilities.isSoftwareGl || this.ringCount < this.minSampleFrames) {
      return false;
    }

    if (this.actionCooldownSec > 0) {
      return false;
    }

    // Track sustained low-FPS or headroom durations
    if (this.slidingAvgFps < this.downgradeFpsThreshold) {
      this.lowFpsAccumSec += dt;
      this.highFpsAccumSec = Math.max(0, this.highFpsAccumSec - dt * 2);
    } else if (this.slidingAvgFps > this.upgradeFpsThreshold) {
      this.highFpsAccumSec += dt;
      this.lowFpsAccumSec = Math.max(0, this.lowFpsAccumSec - dt * 2);
    } else {
      // Hysteresis deadband [35 .. 52]: decay accumulators smoothly
      this.lowFpsAccumSec = Math.max(0, this.lowFpsAccumSec - dt);
      this.highFpsAccumSec = Math.max(0, this.highFpsAccumSec - dt);
    }

    if (this.lowFpsAccumSec >= this.downgradeSustainSec && this.currentTierIdx > 0) {
      this.currentTierIdx--;
      this.currentPreset = getQualityPreset(
        QUALITY_TIER_ORDER[this.currentTierIdx],
        this.capabilities
      );
      this.renderer.setPixelRatio(this.currentPreset.maxDpr);
      this.lowFpsAccumSec = 0;
      this.highFpsAccumSec = 0;
      this.actionCooldownSec = this.downgradeCooldownSec;
      this.upgradeHoldSec = this.postDowngradeUpgradeHoldSec;
      this.onTierChange?.(this.currentPreset, 'fps_drop');
      return true;
    }

    if (
      this.upgradeHoldSec <= 0 &&
      this.highFpsAccumSec >= this.upgradeSustainSec &&
      this.currentTierIdx < this.maxTierIdx
    ) {
      this.currentTierIdx++;
      this.currentPreset = getQualityPreset(
        QUALITY_TIER_ORDER[this.currentTierIdx],
        this.capabilities
      );
      this.renderer.setPixelRatio(this.currentPreset.maxDpr);
      this.lowFpsAccumSec = 0;
      this.highFpsAccumSec = 0;
      this.actionCooldownSec = this.upgradeCooldownSec;
      this.onTierChange?.(this.currentPreset, 'fps_headroom');
      return true;
    }

    return false;
  }
}

export interface LowAltWakeTrigger {
  active: boolean;
  intensity: number;
  surface: 'ocean' | 'land';
}

export interface LowAltWakeOptions {
  groundEffectPct?: number;
  wetness?: number;
  isOnWater?: boolean;
}

/**
 * Evaluates low-altitude high-speed / transonic aerodynamic wake spray, ocean planing wake, or ground-effect flare kickup.
 * - Water planing wake: active when skimming/resting on water (isOnWater) above 10 m/s (~20 kt).
 * - High-speed wake: active below 35m AGL when true speed >= 190 m/s (~370 kt) while airborne.
 * - Landing flare ground-effect wake: active below 16m AGL at approach speeds (>= 52 m/s) when groundEffectPct >= 20 or surface is wet.
 */
export function computeLowAltWakeTrigger(
  altitudeMeters: number,
  speedMs: number,
  isOnGround: boolean,
  isOcean: boolean,
  options?: LowAltWakeOptions
): LowAltWakeTrigger {
  if (!Number.isFinite(altitudeMeters) || !Number.isFinite(speedMs)) {
    return { active: false, intensity: 0, surface: isOcean ? 'ocean' : 'land' };
  }

  if (options?.isOnWater) {
    if (!isOcean || speedMs < 10) {
      return { active: false, intensity: 0, surface: isOcean ? 'ocean' : 'land' };
    }
    const planingIntensity = Math.max(0.18, Math.min(1.0, 0.18 + ((speedMs - 10) / 95) * 0.82));
    return {
      active: true,
      intensity: Number(planingIntensity.toFixed(4)),
      surface: 'ocean',
    };
  }

  if (isOnGround || altitudeMeters < 0.2) {
    return { active: false, intensity: 0, surface: isOcean ? 'ocean' : 'land' };
  }

  let intensity = 0;
  if (altitudeMeters <= 35 && speedMs >= 190) {
    const altFactor = 1.0 - altitudeMeters / 35.0;
    const speedFactor = Math.min(1.0, (speedMs - 190) / 155);
    intensity = Math.max(intensity, (0.32 + speedFactor * 0.68) * Math.pow(altFactor, 0.72));
  }

  const gePct = Math.max(0, Math.min(100, options?.groundEffectPct ?? 0));
  const wetness = Math.max(0, Math.min(1, options?.wetness ?? 0));
  if (altitudeMeters <= 16 && speedMs >= 52 && (gePct >= 20 || wetness >= 0.15)) {
    const flareAltFactor = 1.0 - altitudeMeters / 16.0;
    const flareSpeedFactor = Math.min(1.0, (speedMs - 52) / 65);
    const flareStrength = 0.28 + wetness * 0.45 + (gePct / 100) * 0.35;
    intensity = Math.max(intensity, Math.min(0.85, flareAltFactor * flareSpeedFactor * flareStrength));
  }

  intensity = Math.max(0, Math.min(1.0, intensity));
  return {
    active: intensity > 0.05,
    intensity: Number(intensity.toFixed(4)),
    surface: isOcean ? 'ocean' : 'land',
  };
}

interface LowAltWakeSlot {
  active: boolean;
  age: number;
  maxAge: number;
  baseScale: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
}

/**
 * Single-Draw-Call InstancedMesh particle ring buffer for low-altitude supersonic water spray & desert dust plumes.
 */
export class LowAltWakeInstancedSystem {
  public readonly mesh: THREE.InstancedMesh;
  private readonly slots: LowAltWakeSlot[] = [];
  private cursor = 0;
  private readonly capacity = 96;
  private activeCapacity = 96;
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly hiddenMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(scene: THREE.Scene) {
    const geo = new THREE.IcosahedronGeometry(1.0, 1);
    const mat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, this.capacity);
    this.mesh.name = 'low_alt_supersonic_wake';
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    for (let i = 0; i < this.capacity; i++) {
      this.slots.push({
        active: false,
        age: 0,
        maxAge: 0.9,
        baseScale: 1.0,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
      });
      this.mesh.setMatrixAt(i, this.hiddenMatrix);
      this.mesh.setColorAt(i, this.tmpColor.set('#e0f2fe'));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    scene.add(this.mesh);
  }

  public setParticleBudgetScale(scale: number): void {
    const clamped = Math.max(0.2, Math.min(1.0, Number.isFinite(scale) ? scale : 1.0));
    const nextCap = Math.max(12, Math.round(this.capacity * clamped));
    if (nextCap < this.activeCapacity) {
      let hiddenAny = false;
      for (let i = nextCap; i < this.capacity; i++) {
        if (this.slots[i].active) {
          this.slots[i].active = false;
          this.mesh.setMatrixAt(i, this.hiddenMatrix);
          hiddenAny = true;
        }
      }
      if (hiddenAny) this.mesh.instanceMatrix.needsUpdate = true;
    }
    this.activeCapacity = nextCap;
    this.cursor %= this.activeCapacity;
  }

  public emit(
    groundWorldPos: THREE.Vector3,
    earthUp: THREE.Vector3,
    rightVec: THREE.Vector3,
    fwdVec: THREE.Vector3,
    intensity: number,
    isOcean: boolean
  ) {
    const wakeAmp = Math.max(0.1, Math.min(1.0, intensity));
    for (const side of [-1, 1]) {
      const slotIdx = this.cursor % this.activeCapacity;
      const slot = this.slots[slotIdx];
      this.cursor = (this.cursor + 1) % this.activeCapacity;
      const spread = 1.9 + (this.cursor % 6) * 0.72;
      slot.active = true;
      slot.age = 0;
      slot.maxAge = 0.68 + wakeAmp * 0.62;
      slot.baseScale = 1.25 + wakeAmp * (isOcean ? 1.95 : 1.75);
      slot.position
        .copy(groundWorldPos)
        .addScaledVector(earthUp, 0.45)
        .addScaledVector(rightVec, side * spread)
        .addScaledVector(fwdVec, -3.5);
      slot.velocity
        .copy(earthUp)
        .multiplyScalar(4.8 + wakeAmp * (isOcean ? 8.2 : 6.4))
        .addScaledVector(rightVec, side * (7.2 + wakeAmp * 9.8))
        .addScaledVector(fwdVec, -(13.5 + wakeAmp * 8.0));
      this.tmpColor.set(isOcean ? '#e0f2fe' : '#c7b299');
      this.mesh.setColorAt(slotIdx, this.tmpColor);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  public update(dt: number, origin: THREE.Vector3) {
    let anyDirty = false;
    const drag = Math.exp(-dt * 2.4);
    for (let i = 0; i < this.capacity; i++) {
      const s = this.slots[i];
      if (!s.active) continue;
      anyDirty = true;
      s.age += dt;
      const p = Math.min(1, s.age / s.maxAge);
      if (p >= 1) {
        s.active = false;
        this.mesh.setMatrixAt(i, this.hiddenMatrix);
        continue;
      }
      s.position.addScaledVector(s.velocity, dt);
      s.velocity.multiplyScalar(drag);
      const scale = s.baseScale * (0.65 + p * 2.1) * (1 - p * 0.35);
      this.dummy.position.copy(s.position).sub(origin);
      this.dummy.scale.set(scale, scale * 0.65, scale);
      this.dummy.rotation.y = p * 2.4;
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (anyDirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

function createVortexRibbonTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, 16, 64);
  const grad = ctx.createLinearGradient(0, 0, 0, 64);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  grad.addColorStop(0.24, 'rgba(241, 245, 249, 0.52)');
  grad.addColorStop(0.5, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.76, 'rgba(241, 245, 249, 0.52)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 16, 64);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

interface VortexRibbonNode {
  active: boolean;
  breakBefore: boolean;
  age: number;
  maxAge: number;
  halfWidth: number;
  intensity: number;
  worldPos: THREE.Vector3;
  spreadAxis: THREE.Vector3;
}

interface VortexRibbonSide {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  nodes: VortexRibbonNode[];
  head: number;
  count: number;
  needsBreak: boolean;
  posAttr: THREE.BufferAttribute;
  colorAttr: THREE.BufferAttribute;
  lastWorldPos: THREE.Vector3;
  hasLastPos: boolean;
}

/**
 * Zero-GC continuous dual wingtip condensation vortex ribbon renderer.
 * Maintains fixed circular node buffers per wingtip with smooth width diffusion and additive fadeout.
 */
export class WingtipVortexRibbonSystem {
  private readonly scene: THREE.Scene;
  private readonly ribbonTex: THREE.CanvasTexture | null;
  private readonly sharedMat: THREE.MeshBasicMaterial;
  private readonly capacity = 44;
  private activeCapacity = 44;
  private readonly leftRibbon: VortexRibbonSide;
  private readonly rightRibbon: VortexRibbonSide;
  private readonly _tmpRel = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.ribbonTex = createVortexRibbonTexture();
    this.sharedMat = new THREE.MeshBasicMaterial({
      map: this.ribbonTex,
      color: '#f8fafc',
      vertexColors: true,
      transparent: true,
      opacity: 0.46,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.leftRibbon = this.createSideRibbon('wingtip_vortex_left');
    this.rightRibbon = this.createSideRibbon('wingtip_vortex_right');
    this.scene.add(this.leftRibbon.mesh, this.rightRibbon.mesh);
  }

  private createSideRibbon(name: string): VortexRibbonSide {
    const cap = this.capacity;
    const vertCount = cap * 2;
    const positions = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices = new Uint16Array((cap - 1) * 6);

    for (let i = 0; i < cap; i++) {
      const u = i / (cap - 1);
      uvs[i * 4 + 0] = u;
      uvs[i * 4 + 1] = 0;
      uvs[i * 4 + 2] = u;
      uvs[i * 4 + 3] = 1;
      if (i < cap - 1) {
        const v0 = i * 2;
        const v1 = v0 + 1;
        const v2 = v0 + 2;
        const v3 = v0 + 3;
        const idxOff = i * 6;
        indices[idxOff + 0] = v0;
        indices[idxOff + 1] = v1;
        indices[idxOff + 2] = v2;
        indices[idxOff + 3] = v2;
        indices[idxOff + 4] = v1;
        indices[idxOff + 5] = v3;
      }
    }

    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const colorAttr = new THREE.BufferAttribute(colors, 3);
    colorAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('color', colorAttr);
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.setDrawRange(0, 0);

    const mesh = new THREE.Mesh(geo, this.sharedMat);
    mesh.name = name;
    mesh.renderOrder = 4;
    mesh.frustumCulled = false;
    mesh.visible = false;

    const nodes: VortexRibbonNode[] = [];
    for (let i = 0; i < cap; i++) {
      nodes.push({
        active: false,
        breakBefore: false,
        age: 0,
        maxAge: 1.0,
        halfWidth: 0.25,
        intensity: 0,
        worldPos: new THREE.Vector3(),
        spreadAxis: new THREE.Vector3(1, 0, 0),
      });
    }

    return {
      mesh,
      nodes,
      head: 0,
      count: 0,
      needsBreak: true,
      posAttr,
      colorAttr,
      lastWorldPos: new THREE.Vector3(),
      hasLastPos: false,
    };
  }

  private pushSample(
    side: VortexRibbonSide,
    worldPos: THREE.Vector3,
    spreadAxis: THREE.Vector3,
    intensity: number,
    maxAge: number,
    halfWidth: number
  ) {
    const cap = this.capacity;
    if (!side.needsBreak && side.hasLastPos && side.count > 0) {
      const distSq = side.lastWorldPos.distanceToSquared(worldPos);
      if (distSq < 4.0) {
        // Keep newest ribbon tip attached seamlessly between frame samples
        const newestIdx = (side.head + side.count - 1) % cap;
        const newest = side.nodes[newestIdx];
        newest.worldPos.copy(worldPos);
        newest.spreadAxis.copy(spreadAxis).normalize();
        newest.intensity = intensity;
        newest.halfWidth = halfWidth;
        newest.age = 0;
        newest.maxAge = maxAge;
        side.lastWorldPos.copy(worldPos);
        return;
      }
    }

    let targetIdx: number;
    if (side.count < this.activeCapacity) {
      targetIdx = (side.head + side.count) % cap;
      side.count++;
    } else {
      targetIdx = side.head;
      side.head = (side.head + 1) % cap;
    }

    const node = side.nodes[targetIdx];
    node.active = true;
    node.breakBefore = side.needsBreak;
    node.age = 0;
    node.maxAge = maxAge;
    node.halfWidth = halfWidth;
    node.intensity = intensity;
    node.worldPos.copy(worldPos);
    node.spreadAxis.copy(spreadAxis).normalize();

    side.needsBreak = false;
    side.lastWorldPos.copy(worldPos);
    side.hasLastPos = true;
  }

  public emit(
    leftTipWorldPos: THREE.Vector3,
    rightTipWorldPos: THREE.Vector3,
    spreadAxis: THREE.Vector3,
    intensity: number,
    maxAge: number = 1.05,
    halfWidth: number = 0.28
  ) {
    const clampedInt = Math.max(0.05, Math.min(1.0, intensity));
    this.pushSample(this.leftRibbon, leftTipWorldPos, spreadAxis, clampedInt, maxAge, halfWidth);
    this.pushSample(this.rightRibbon, rightTipWorldPos, spreadAxis, clampedInt, maxAge, halfWidth);
  }

  public setQualityScale(scale: number) {
    const clamped = Math.max(0.25, Math.min(1.0, Number.isFinite(scale) ? scale : 1.0));
    this.activeCapacity = Math.max(18, Math.min(this.capacity, Math.round(this.capacity * clamped)));
    for (const side of [this.leftRibbon, this.rightRibbon]) {
      while (side.count > this.activeCapacity) {
        side.nodes[side.head].active = false;
        side.head = (side.head + 1) % this.capacity;
        side.count--;
        if (side.count > 0) side.nodes[side.head].breakBefore = true;
      }
    }
  }

  public endTrail() {
    this.leftRibbon.needsBreak = true;
    this.rightRibbon.needsBreak = true;
  }

  public clear() {
    for (const side of [this.leftRibbon, this.rightRibbon]) {
      side.head = 0;
      side.count = 0;
      side.needsBreak = true;
      side.hasLastPos = false;
      for (let i = 0; i < this.capacity; i++) {
        side.nodes[i].active = false;
      }
      side.mesh.geometry.setDrawRange(0, 0);
      side.mesh.visible = false;
    }
  }

  private updateSide(side: VortexRibbonSide, dt: number, origin: THREE.Vector3) {
    const cap = this.capacity;
    while (side.count > 0) {
      const oldest = side.nodes[side.head];
      if (oldest.active && oldest.age + dt < oldest.maxAge) break;
      oldest.active = false;
      side.head = (side.head + 1) % cap;
      side.count--;
      if (side.count > 0) {
        side.nodes[side.head].breakBefore = true;
      }
    }

    if (side.count < 2) {
      side.mesh.geometry.setDrawRange(0, 0);
      side.mesh.visible = false;
      return;
    }

    const posArr = side.posAttr.array as Float32Array;
    const colArr = side.colorAttr.array as Float32Array;

    for (let i = 0; i < side.count; i++) {
      const node = side.nodes[(side.head + i) % cap];
      node.age += dt;
      const p = Math.min(1, node.age / node.maxAge);
      const nextBroken = i < side.count - 1 && side.nodes[(side.head + i + 1) % cap].breakBefore;
      const isZeroPinch = i === 0 || i === side.count - 1 || node.breakBefore || nextBroken || !node.active || p >= 1;

      const fade = isZeroPinch ? 0 : Math.pow(1 - p, 1.35) * node.intensity;
      const hw = isZeroPinch ? 0 : node.halfWidth * (0.62 + p * 1.48) * (1 - p * 0.22);

      this._tmpRel.copy(node.worldPos).sub(origin);
      const ax = node.spreadAxis.x * hw;
      const ay = node.spreadAxis.y * hw;
      const az = node.spreadAxis.z * hw;

      const vOff = i * 6;
      posArr[vOff + 0] = this._tmpRel.x - ax;
      posArr[vOff + 1] = this._tmpRel.y - ay;
      posArr[vOff + 2] = this._tmpRel.z - az;
      posArr[vOff + 3] = this._tmpRel.x + ax;
      posArr[vOff + 4] = this._tmpRel.y + ay;
      posArr[vOff + 5] = this._tmpRel.z + az;

      const r = 0.90 * fade;
      const g = 0.96 * fade;
      const b = 1.0 * fade;
      colArr[vOff + 0] = r;
      colArr[vOff + 1] = g;
      colArr[vOff + 2] = b;
      colArr[vOff + 3] = r;
      colArr[vOff + 4] = g;
      colArr[vOff + 5] = b;
    }

    side.posAttr.needsUpdate = true;
    side.colorAttr.needsUpdate = true;
    side.mesh.geometry.setDrawRange(0, (side.count - 1) * 6);
    side.mesh.visible = true;
  }

  public update(dt: number, origin: THREE.Vector3) {
    this.updateSide(this.leftRibbon, dt, origin);
    this.updateSide(this.rightRibbon, dt, origin);
  }

  public getActiveNodeCounts(): { left: number; right: number } {
    return { left: this.leftRibbon.count, right: this.rightRibbon.count };
  }

  public dispose() {
    this.scene.remove(this.leftRibbon.mesh, this.rightRibbon.mesh);
    this.leftRibbon.mesh.geometry.dispose();
    this.rightRibbon.mesh.geometry.dispose();
    this.sharedMat.dispose();
    this.ribbonTex?.dispose();
  }
}

/**
 * Procedural Prandtl-Glauert transonic condensation vapor cone rendered around the aircraft
 * inside Mach 0.96 - 1.06 in moist lower-to-mid atmosphere. Zero per-frame allocations.
 */
export class MachVaporConeSystem {
  private readonly scene: THREE.Scene;
  private readonly group: THREE.Group;
  private readonly coneMesh: THREE.Mesh;
  private readonly secondarySkirtMesh: THREE.Mesh;
  private readonly coneMat: THREE.ShaderMaterial;
  private readonly skirtMat: THREE.ShaderMaterial;
  private smoothedIntensity = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'mach_vapor_cone_group';
    this.group.visible = false;

    const createVaporShader = (opacityBias: number) =>
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uIntensity: { value: 0 },
          uOpacityBias: { value: opacityBias },
        },
        vertexShader: `
          #include <common>
          #include <logdepthbuf_pars_vertex>
          varying vec2 vUv;
          varying vec3 vNormalView;
          varying vec3 vViewPos;
          void main() {
            vUv = uv;
            vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
            vViewPos = -mvPosition.xyz;
            vNormalView = normalize(normalMatrix * normal);
            gl_Position = projectionMatrix * mvPosition;
            #include <logdepthbuf_vertex>
          }
        `,
        fragmentShader: `
          #include <common>
          #include <logdepthbuf_pars_fragment>
          uniform float uTime;
          uniform float uIntensity;
          uniform float uOpacityBias;
          varying vec2 vUv;
          varying vec3 vNormalView;
          varying vec3 vViewPos;

          float hash21(vec2 p) {
            p = fract(p * vec2(123.34, 456.21));
            p += dot(p, p + 45.32);
            return fract(p.x * p.y);
          }

          float vnoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            float a = hash21(i);
            float b = hash21(i + vec2(1.0, 0.0));
            float c = hash21(i + vec2(0.0, 1.0));
            float d = hash21(i + vec2(1.0, 1.0));
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }

          void main() {
            #include <logdepthbuf_fragment>
            // vUv.y: 0 at wide aft skirt, 1 at tapered leading apex
            float axialFront = smoothstep(1.0, 0.72, vUv.y);
            float axialRear = smoothstep(0.0, 0.34, vUv.y);
            float axialMask = axialFront * axialRear;

            // Multi-octave slipstream condensation streaks flowing aft along cone
            vec2 flowUv = vec2(vUv.x * 16.0, vUv.y * 5.0 + uTime * 7.5);
            float turb = 0.62 * vnoise(flowUv) + 0.38 * vnoise(flowUv * 2.3 + vec2(2.1, uTime * 3.2));
            float radialStreak = 0.74 + 0.26 * sin(vUv.x * 37.699 + turb * 3.1);

            // Fresnel grazing glow softens edges while leaving silhouette sharp & cloud-like
            vec3 viewDir = normalize(vViewPos);
            float ndv = abs(dot(normalize(vNormalView), viewDir));
            float fresnelEdge = smoothstep(0.04, 0.52, ndv) * (0.68 + 0.52 * (1.0 - ndv));

            float alpha = axialMask * fresnelEdge * (0.48 + 0.72 * turb) * radialStreak * uIntensity * uOpacityBias;
            alpha = clamp(alpha, 0.0, 0.78);
            if (alpha < 0.012) discard;

            vec3 mistColor = mix(vec3(0.84, 0.92, 0.99), vec3(0.99, 1.0, 1.0), axialFront * 0.7 + turb * 0.3);
            gl_FragColor = vec4(mistColor, alpha);
          }
        `,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });

    // Forward (-Z) tapered open cone: apex points toward nose (-Z), skirt flares aft (+Z)
    const primaryConeGeo = new THREE.CylinderGeometry(0.18, 1.0, 1.0, 40, 12, true);
    primaryConeGeo.rotateX(Math.PI / 2);

    const secondaryConeGeo = new THREE.CylinderGeometry(0.14, 0.78, 0.76, 36, 8, true);
    secondaryConeGeo.rotateX(Math.PI / 2);

    this.coneMat = createVaporShader(0.56);
    this.skirtMat = createVaporShader(0.36);

    this.coneMesh = new THREE.Mesh(primaryConeGeo, this.coneMat);
    this.coneMesh.name = 'mach_vapor_cone_primary';
    this.coneMesh.renderOrder = 7;
    this.coneMesh.frustumCulled = false;

    this.secondarySkirtMesh = new THREE.Mesh(secondaryConeGeo, this.skirtMat);
    this.secondarySkirtMesh.name = 'mach_vapor_cone_secondary';
    this.secondarySkirtMesh.position.z = 0.28;
    this.secondarySkirtMesh.renderOrder = 6;
    this.secondarySkirtMesh.frustumCulled = false;

    this.group.add(this.coneMesh, this.secondarySkirtMesh);
    this.scene.add(this.group);
  }

  public update(
    params: MachVaporConeParams,
    aircraftQuat: THREE.Quaternion,
    aircraftLengthM: number,
    aircraftSpanM: number,
    inCockpit: boolean,
    timeSec: number,
    dt: number
  ) {
    const state = computeMachVaporConeState(params);
    const safeDt = Math.max(0.001, Math.min(0.05, dt));
    const targetIntensity = state.active ? state.intensity : 0;
    const dampLambda = targetIntensity > this.smoothedIntensity ? 11.0 : 8.5;
    this.smoothedIntensity +=
      (targetIntensity - this.smoothedIntensity) * (1 - Math.exp(-dampLambda * safeDt));

    if (this.smoothedIntensity < 0.015) {
      this.group.visible = false;
      return;
    }

    this.group.visible = true;
    // Origin is fixed around aircraft center (renderer keeps aircraft at world origin [0,0,0])
    this.group.position.set(0, 0, 0);
    this.group.quaternion.copy(aircraftQuat);

    // Avoid blinding 1st-person pilot canopy view while preserving subtle peripheral shock mist
    const viewScale = inCockpit ? 0.14 : 1.0;
    const effectiveIntensity = this.smoothedIntensity * viewScale;

    const baseRadius = Math.max(2.6, Math.min(aircraftSpanM * 0.44, aircraftLengthM * 0.36)) * state.coneRadiusScale;
    const baseLen = Math.max(3.6, aircraftLengthM * 0.34) * state.coneLengthScale;
    this.coneMesh.position.set(0, 0.1, aircraftLengthM * 0.06);
    this.coneMesh.scale.set(baseRadius, baseRadius, baseLen);
    this.secondarySkirtMesh.position.set(0, 0.08, aircraftLengthM * 0.20);
    this.secondarySkirtMesh.scale.set(baseRadius * 0.92, baseRadius * 0.92, baseLen * 0.85);

    this.coneMat.uniforms.uTime.value = timeSec;
    this.coneMat.uniforms.uIntensity.value = effectiveIntensity;
    this.skirtMat.uniforms.uTime.value = timeSec * 1.15;
    this.skirtMat.uniforms.uIntensity.value = effectiveIntensity;
  }

  public dispose() {
    this.scene.remove(this.group);
    this.coneMesh.geometry.dispose();
    this.secondarySkirtMesh.geometry.dispose();
    this.coneMat.dispose();
    this.skirtMat.dispose();
  }
}



