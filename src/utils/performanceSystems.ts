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

export interface ActiveMissileItem {
  group: THREE.Group;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  target: DroneTarget | null;
  speedMs: number;
  turnFactor: number;
  life: number;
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

  public readonly bullets: PooledBullet[] = [];
  public readonly explosions: PooledExplosion[] = [];
  public readonly smokePuffs: PooledSmokePuff[] = [];
  public readonly shockwaves: PooledShockwave[] = [];
  public readonly flares: PooledFlare[] = [];
  public readonly missiles: ActiveMissileItem[] = [];

  private readonly _tmpVec1 = new THREE.Vector3();
  private readonly _tmpVec2 = new THREE.Vector3();
  private readonly _tmpFwd = new THREE.Vector3(0, 0, -1);

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    this.bulletGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, 9.0),
    ]);
    this.bulletMat = new THREE.LineBasicMaterial({ color: 0xffe066 });

    this.explosionGeo = new THREE.SphereGeometry(1, 14, 10);
    this.smokeGeo = new THREE.SphereGeometry(1, 6, 6);
    this.shockwaveGeo = new THREE.RingGeometry(0.85, 1.15, 36);
    this.flareGeo = new THREE.SphereGeometry(0.55, 8, 8);

    this.missileBodyGeo = new THREE.CylinderGeometry(0.14, 0.14, 3.2, 8);
    this.missileBodyGeo.rotateX(Math.PI / 2);
    this.missileFinGeo = new THREE.BoxGeometry(0.95, 0.05, 0.45);
    this.missileBodyMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', metalness: 0.6 });
    this.missileFinAim9Mat = new THREE.MeshStandardMaterial({ color: '#ef4444' });
    this.missileFinBvrMat = new THREE.MeshStandardMaterial({ color: '#38bdf8' });

    for (let i = 0; i < 48; i++) {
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

    for (let i = 0; i < 12; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#ff9500',
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.explosionGeo, mat);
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
      const mat = new THREE.MeshBasicMaterial({
        color: '#e2e8f0',
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.smokeGeo, mat);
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
  }

  public spawnBullet(origin: THREE.Vector3, forward: THREE.Vector3, aircraftVel: THREE.Vector3, rot: THREE.Quaternion) {
    for (let i = 0; i < this.bullets.length; i++) {
      const b = this.bullets[i];
      if (!b.active) {
        b.active = true;
        b.life = 1.8;
        b.position.copy(origin).addScaledVector(forward, 8.2);
        b.velocity.copy(aircraftVel).addScaledVector(forward, 950);
        b.mesh.position.copy(b.position).sub(origin);
        b.mesh.quaternion.copy(rot);
        b.mesh.visible = true;
        return;
      }
    }
  }

  public spawnExplosion(worldPos: THREE.Vector3, origin: THREE.Vector3) {
    for (let i = 0; i < this.explosions.length; i++) {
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
    colorHex: string = '#e2e8f0'
  ) {
    for (let i = 0; i < this.smokePuffs.length; i++) {
      const s = this.smokePuffs[i];
      if (!s.active) {
        s.active = true;
        s.age = 0;
        s.maxAge = maxAge;
        s.baseScale = baseScale;
        s.position.copy(worldPos);
        s.velocity.copy(vel);
        s.mesh.position.copy(worldPos).sub(origin);
        s.mesh.scale.setScalar(baseScale);
        const mat = s.mesh.material as THREE.MeshBasicMaterial;
        mat.color.set(colorHex);
        mat.opacity = 0.42;
        s.mesh.visible = true;
        return;
      }
    }
  }

  public spawnShockwave(worldPos: THREE.Vector3, origin: THREE.Vector3, rot: THREE.Quaternion) {
    for (let i = 0; i < this.shockwaves.length; i++) {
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
    for (let i = 0; i < this.flares.length; i++) {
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
    onDroneHit: (drone: DroneTarget, damage: number, rewardCredits: number, rewardScore: number) => void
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
      (s.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.38;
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
  }

  public dispose() {
    this.bulletGeo.dispose();
    this.bulletMat.dispose();
    this.explosionGeo.dispose();
    this.smokeGeo.dispose();
    this.shockwaveGeo.dispose();
    this.flareGeo.dispose();
    this.missileBodyGeo.dispose();
    this.missileFinGeo.dispose();
    this.missileBodyMat.dispose();
    this.missileFinAim9Mat.dispose();
    this.missileFinBvrMat.dispose();
    for (const ex of this.explosions) (ex.mesh.material as THREE.Material).dispose();
    for (const s of this.smokePuffs) (s.mesh.material as THREE.Material).dispose();
    for (const sw of this.shockwaves) (sw.mesh.material as THREE.Material).dispose();
    for (const f of this.flares) (f.mesh.material as THREE.Material).dispose();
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
    this.maxRatio = isSoftwareGl ? 1.0 : Math.min(window.devicePixelRatio || 1, 2.0);
    this.currentRatio = this.maxRatio;
    this.renderer.setPixelRatio(this.currentRatio);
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

    if (avgFps < 44 && this.currentRatio > 0.78) {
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
