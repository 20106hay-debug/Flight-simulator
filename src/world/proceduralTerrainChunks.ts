import * as THREE from 'three';
import type { EffectiveQualityLevel } from '../utils/performanceSystems';
import {
  createProceduralTerrainSampler,
  getProceduralQualityBudget,
  sanitizeProceduralSeed,
  type ProceduralQualityBudget,
  type ProceduralTerrainSampler,
  type Vec3Like,
} from './proceduralTerrain';

export interface ProceduralWorldDiagnostics {
  enabled: boolean;
  seed: string;
  qualityLevel: EffectiveQualityLevel;
  activeChunks: number;
  disposedChunks: number;
  viewRadiusChunks: number;
  gridSegments: number;
  runwayElevationM: number;
  runwayHeadingDeg: number;
}

const EARTH_RADIUS_M = 6371000;

function biomeColor(heightM: number, slopeY: number, out: THREE.Color): void {
  if (heightM <= -12) {
    out.setRGB(0.06, 0.19, 0.34); // Deep seabed
  } else if (heightM <= 2) {
    out.setRGB(0.14, 0.32, 0.42); // Shallow shoal
  } else if (heightM <= 14) {
    out.setRGB(0.68, 0.63, 0.49); // Coastal sand
  } else if (heightM <= 165) {
    // Lowland grass / olive plains
    const t = (heightM - 14) / 151;
    out.setRGB(0.24 + t * 0.14, 0.39 + t * 0.05, 0.19 + t * 0.04);
  } else if (heightM <= 420) {
    const t = (heightM - 165) / 255;
    out.setRGB(0.35 + t * 0.08, 0.40 - t * 0.04, 0.25 + t * 0.06);
  } else if (heightM <= 760) {
    const t = (heightM - 420) / 340;
    out.setRGB(0.42 + t * 0.10, 0.41 + t * 0.09, 0.38 + t * 0.12);
  } else {
    // Alpine snow / exposed slate on steep cliffs
    const snowBlend = Math.min(1, Math.max(0, (slopeY - 0.58) / 0.25));
    out.setRGB(
      0.52 + snowBlend * 0.38,
      0.53 + snowBlend * 0.39,
      0.55 + snowBlend * 0.38
    );
  }
  // Darken very steep rocky faces for natural ridge readability.
  if (heightM > 18 && slopeY < 0.72) {
    const rock = (0.72 - slopeY) / 0.72;
    out.multiplyScalar(1 - rock * 0.32);
  }
}

function createRunwayCanvasTexture(): THREE.CanvasTexture {
  const width = 512;
  const height = 2048;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Asphalt deck
    ctx.fillStyle = '#2c3138';
    ctx.fillRect(0, 0, width, height);

    // Subtle aggregate wear along centerline
    const grad = ctx.createLinearGradient(0, 0, width, 0);
    grad.addColorStop(0, 'rgba(20,24,28,0.45)');
    grad.addColorStop(0.5, 'rgba(18,20,24,0.12)');
    grad.addColorStop(1, 'rgba(20,24,28,0.45)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Edge lines
    ctx.fillStyle = '#e5e7eb';
    ctx.fillRect(28, 30, 12, height - 60);
    ctx.fillRect(width - 40, 30, 12, height - 60);

    // Threshold piano keys (both ends)
    for (let i = 0; i < 6; i++) {
      const bx = 66 + i * 32;
      ctx.fillRect(bx, 60, 18, 96);
      ctx.fillRect(width - bx - 18, 60, 18, 96);
      ctx.fillRect(bx, height - 156, 18, 96);
      ctx.fillRect(width - bx - 18, height - 156, 18, 96);
    }

    // Centerline dashes
    ctx.fillStyle = '#f3f4f6';
    for (let y = 260; y < height - 260; y += 110) {
      ctx.fillRect(width / 2 - 7, y, 14, 62);
    }

    // Aiming point blocks
    ctx.fillRect(110, 340, 42, 120);
    ctx.fillRect(width - 152, 340, 42, 120);
    ctx.fillRect(110, height - 460, 42, 120);
    ctx.fillRect(width - 152, height - 460, 42, 120);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Manages a floating-origin tangent-plane procedural world built strictly on
 * `createProceduralTerrainSampler(seed)` so rendered geometry vertices and
 * physics height/normal queries match bit-for-bit.
 */
export class ProceduralTerrainChunkManager {
  public readonly group = new THREE.Group();
  private sampler: ProceduralTerrainSampler;
  private qualityLevel: EffectiveQualityLevel = 'HIGH';
  private budget: ProceduralQualityBudget;
  private enabled = false;

  // Tangent basis anchored to a fixed point on the globe when procedural mode is active.
  private readonly anchorOrigin = new THREE.Vector3(0, EARTH_RADIUS_M, 0);
  private readonly anchorUp = new THREE.Vector3(0, 1, 0);
  private readonly anchorEast = new THREE.Vector3(1, 0, 0);
  private readonly anchorSouth = new THREE.Vector3(0, 0, 1);
  private anchorInitialized = false;

  private readonly chunks = new Map<string, THREE.Mesh>();
  private disposedChunkCount = 0;

  private readonly terrainMaterial: THREE.MeshStandardMaterial;
  private readonly waterMaterial: THREE.MeshStandardMaterial;
  private readonly waterMesh: THREE.Mesh;
  private readonly runwayGroup = new THREE.Group();
  private readonly runwayTexture: THREE.CanvasTexture;
  private readonly runwayMaterial: THREE.MeshStandardMaterial;
  private readonly runwayDeckGeo: THREE.PlaneGeometry;
  private readonly runwayDeckMesh: THREE.Mesh;
  private readonly apronMaterial: THREE.MeshStandardMaterial;
  private readonly apronGeo: THREE.PlaneGeometry;
  private readonly apronMesh: THREE.Mesh;

  // Scratch vectors to avoid per-frame allocations in the render loop.
  private readonly _tmpDelta = new THREE.Vector3();
  private readonly _tmpColor = new THREE.Color();
  private readonly _tmpNormalVec: Vec3Like = { x: 0, y: 1, z: 0 };

  constructor(seed: string, qualityLevel: EffectiveQualityLevel = 'HIGH') {
    this.group.name = 'procedural_world_root';
    this.group.visible = false;
    this.qualityLevel = qualityLevel;
    this.budget = getProceduralQualityBudget(qualityLevel);
    this.sampler = createProceduralTerrainSampler(seed);

    this.terrainMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.04,
      flatShading: false,
      side: THREE.FrontSide,
    });

    this.waterMaterial = new THREE.MeshStandardMaterial({
      color: 0x0b4b70,
      roughness: 0.24,
      metalness: 0.16,
      transparent: true,
      opacity: 0.92,
      depthWrite: true,
    });
    const waterGeo = new THREE.PlaneGeometry(this.budget.waterSizeM, this.budget.waterSizeM, 1, 1);
    waterGeo.rotateX(-Math.PI / 2);
    this.waterMesh = new THREE.Mesh(waterGeo, this.waterMaterial);
    this.waterMesh.name = 'procedural_ocean';
    this.waterMesh.receiveShadow = true;
    this.waterMesh.renderOrder = 1;
    this.group.add(this.waterMesh);

    this.runwayTexture = createRunwayCanvasTexture();
    this.runwayMaterial = new THREE.MeshStandardMaterial({
      map: this.runwayTexture,
      roughness: 0.84,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.runwayDeckGeo = new THREE.PlaneGeometry(this.sampler.runway.widthM, this.sampler.runway.lengthM, 1, 1);
    this.runwayDeckGeo.rotateX(-Math.PI / 2);
    this.runwayDeckMesh = new THREE.Mesh(this.runwayDeckGeo, this.runwayMaterial);
    this.runwayDeckMesh.receiveShadow = true;
    this.runwayDeckMesh.position.y = 0.22;

    this.apronMaterial = new THREE.MeshStandardMaterial({
      color: 0x525860,
      roughness: 0.92,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.apronGeo = new THREE.PlaneGeometry(
      this.sampler.runway.widthM + 110,
      this.sampler.runway.lengthM + 180,
      1,
      1
    );
    this.apronGeo.rotateX(-Math.PI / 2);
    this.apronMesh = new THREE.Mesh(this.apronGeo, this.apronMaterial);
    this.apronMesh.receiveShadow = true;
    this.apronMesh.position.y = 0.09;

    this.runwayGroup.name = 'procedural_runway';
    this.runwayGroup.add(this.apronMesh);
    this.runwayGroup.add(this.runwayDeckMesh);
    this.syncRunwayTransform();
    this.group.add(this.runwayGroup);
  }

  public getSampler(): ProceduralTerrainSampler {
    return this.sampler;
  }

  public getSeed(): string {
    return this.sampler.seed;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(next: boolean): void {
    if (this.enabled === next) return;
    this.enabled = next;
    this.group.visible = next;
    if (!next) {
      this.clearAllChunks();
    }
  }

  public setAnchorFromSurfacePoint(surfacePos: THREE.Vector3): void {
    const up = surfacePos.clone().normalize();
    if (up.lengthSq() < 0.5) {
      up.set(0, 1, 0);
    }
    this.anchorUp.copy(up);
    this.anchorOrigin.copy(up).multiplyScalar(EARTH_RADIUS_M);

    // Local tangent basis: East and South (+Z) matching standard right-handed Y-up local frame.
    const worldNorth = new THREE.Vector3(0, 1, 0);
    if (Math.abs(up.dot(worldNorth)) > 0.96) {
      worldNorth.set(0, 0, 1);
    }
    this.anchorEast.crossVectors(worldNorth, this.anchorUp).normalize();
    this.anchorSouth.crossVectors(this.anchorEast, this.anchorUp).normalize();
    this.anchorInitialized = true;

    // Align group transform strictly with the tangent basis at sea level.
    const basis = new THREE.Matrix4().makeBasis(this.anchorEast, this.anchorUp, this.anchorSouth);
    this.group.quaternion.setFromRotationMatrix(basis);
    this.group.position.copy(this.anchorOrigin);
  }

  public hasAnchor(): boolean {
    return this.anchorInitialized;
  }

  public getAnchorOrigin(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.anchorOrigin);
  }

  public getAnchorUp(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.anchorUp);
  }

  public getAnchorEast(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.anchorEast);
  }

  public getAnchorSouth(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.anchorSouth);
  }

  /**
   * Convert a geocentric world position to tangent-plane (wx, wy, wz) coordinates.
   */
  public worldPosToLocal(pos: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    this._tmpDelta.subVectors(pos, this.anchorOrigin);
    out.set(
      this._tmpDelta.dot(this.anchorEast),
      this._tmpDelta.dot(this.anchorUp),
      this._tmpDelta.dot(this.anchorSouth)
    );
    return out;
  }

  /**
   * Convert tangent-plane (wx, wy, wz) coordinates back to geocentric world coordinates.
   */
  public localToWorldPos(wx: number, wy: number, wz: number, out: THREE.Vector3): THREE.Vector3 {
    out.copy(this.anchorOrigin)
      .addScaledVector(this.anchorEast, wx)
      .addScaledVector(this.anchorUp, wy)
      .addScaledVector(this.anchorSouth, wz);
    return out;
  }

  /**
   * Convert a geodetic (lat, lon) in degrees to procedural tangent-plane (wx, wz).
   * Matches FlightPhysics.extractExactLatLon: lon = atan2(-z, x), lat = asin(y).
   */
  public latLonToLocalXZ(latDeg: number, lonDeg: number): { wx: number; wz: number } {
    const lat = (latDeg * Math.PI) / 180;
    const lon = (lonDeg * Math.PI) / 180;
    const cosLat = Math.cos(lat);
    this._tmpDelta
      .set(
        Math.cos(lon) * cosLat * EARTH_RADIUS_M,
        Math.sin(lat) * EARTH_RADIUS_M,
        -Math.sin(lon) * cosLat * EARTH_RADIUS_M
      )
      .sub(this.anchorOrigin);
    return {
      wx: this._tmpDelta.dot(this.anchorEast),
      wz: this._tmpDelta.dot(this.anchorSouth),
    };
  }

  public sampleAtLatLon(
    latDeg: number,
    lonDeg: number
  ): { elevationMeters: number; dhEast: number; dhNorth: number } {
    const { wx, wz } = this.latLonToLocalXZ(latDeg, lonDeg);
    const elevationMeters = this.sampler.getTerrainHeight(wx, wz);
    const { dhDx, dhDz } = this.sampler.getSlopeGradients(wx, wz);
    // anchorSouth = +Z, so North = -Z => dhNorth = -dhDz.
    return {
      elevationMeters,
      dhEast: dhDx,
      dhNorth: -dhDz,
    };
  }

  public getHeightAtWorldPos(pos: THREE.Vector3): number {
    this._tmpDelta.subVectors(pos, this.anchorOrigin);
    const wx = this._tmpDelta.dot(this.anchorEast);
    const wz = this._tmpDelta.dot(this.anchorSouth);
    return this.sampler.getTerrainHeight(wx, wz);
  }

  public getNormalAtWorldPos(pos: THREE.Vector3, outWorldNormal: THREE.Vector3): THREE.Vector3 {
    this._tmpDelta.subVectors(pos, this.anchorOrigin);
    const wx = this._tmpDelta.dot(this.anchorEast);
    const wz = this._tmpDelta.dot(this.anchorSouth);
    const n = this.sampler.getTerrainNormal(wx, wz, this._tmpNormalVec);
    outWorldNormal
      .set(0, 0, 0)
      .addScaledVector(this.anchorEast, n.x)
      .addScaledVector(this.anchorUp, n.y)
      .addScaledVector(this.anchorSouth, n.z)
      .normalize();
    return outWorldNormal;
  }

  public getRunwaySpawnWorld(
    altitudeAglM = 120,
    outPos: THREE.Vector3,
    outForward: THREE.Vector3
  ): { elevationM: number } {
    const rw = this.sampler.runway;
    const hRad = rw.headingRad;
    // Place aircraft approaching the runway centerline at a clean safe altitude.
    const startOffsetAlong = -rw.lengthM * 0.34;
    const wx = rw.centerX - Math.sin(hRad) * startOffsetAlong;
    const wz = rw.centerZ + Math.cos(hRad) * startOffsetAlong;
    const wy = rw.elevationM + Math.max(0, altitudeAglM);

    this.localToWorldPos(wx, wy, wz, outPos);
    outForward
      .set(0, 0, 0)
      .addScaledVector(this.anchorEast, -Math.sin(hRad))
      .addScaledVector(this.anchorSouth, Math.cos(hRad))
      .normalize();
    return { elevationM: rw.elevationM };
  }

  public setSeed(nextSeed: string): string {
    const clean = sanitizeProceduralSeed(nextSeed);
    this.sampler = createProceduralTerrainSampler(clean);
    this.clearAllChunks();
    this.syncRunwayTransform();
    return clean;
  }

  public setQualityLevel(level: EffectiveQualityLevel): void {
    if (this.qualityLevel === level) return;
    this.qualityLevel = level;
    this.budget = getProceduralQualityBudget(level);
    this.clearAllChunks();
    // Resize ocean sheet without reallocating material.
    this.waterMesh.geometry.dispose();
    const waterGeo = new THREE.PlaneGeometry(this.budget.waterSizeM, this.budget.waterSizeM, 1, 1);
    waterGeo.rotateX(-Math.PI / 2);
    this.waterMesh.geometry = waterGeo;
  }

  /**
   * Synchronously fills the core ring of chunks around `worldPos` so switching
   * seeds, entering procedural mode, or respawning at the runway shows complete
   * terrain + runway + coastline on frame 1 (outer chunks continue streaming via update()).
   */
  public ensureImmediateChunksAround(
    worldPos: THREE.Vector3,
    immediateRadiusChunks?: number,
    floatingOriginOffset?: THREE.Vector3
  ): number {
    if (!this.enabled) return 0;

    if (floatingOriginOffset) {
      this.group.position.copy(this.anchorOrigin).sub(floatingOriginOffset);
    }

    this._tmpDelta.subVectors(worldPos, this.anchorOrigin);
    const wx = this._tmpDelta.dot(this.anchorEast);
    const wz = this._tmpDelta.dot(this.anchorSouth);
    this.waterMesh.position.set(wx, 0, wz);

    const { chunkSizeM, viewRadiusChunks, maxActiveChunks } = this.budget;
    const targetRadius = Math.max(
      0,
      Math.min(viewRadiusChunks, immediateRadiusChunks ?? Math.min(2, viewRadiusChunks))
    );
    const centerCx = Math.floor(wx / chunkSizeM);
    const centerCz = Math.floor(wz / chunkSizeM);

    // Unload chunks strictly beyond full view radius first.
    for (const [key, mesh] of this.chunks.entries()) {
      const cx = mesh.userData.cx as number;
      const cz = mesh.userData.cz as number;
      if (Math.abs(cx - centerCx) > viewRadiusChunks || Math.abs(cz - centerCz) > viewRadiusChunks) {
        this.group.remove(mesh);
        mesh.geometry.dispose();
        this.chunks.delete(key);
        this.disposedChunkCount++;
      }
    }

    const needed: Array<{ cx: number; cz: number; distSq: number; key: string }> = [];
    for (let dz = -targetRadius; dz <= targetRadius; dz++) {
      for (let dx = -targetRadius; dx <= targetRadius; dx++) {
        const cx = centerCx + dx;
        const cz = centerCz + dz;
        const key = `${cx}:${cz}`;
        if (!this.chunks.has(key)) {
          needed.push({ cx, cz, distSq: dx * dx + dz * dz, key });
        }
      }
    }
    needed.sort((a, b) => a.distSq - b.distSq);

    let built = 0;
    for (const item of needed) {
      if (this.chunks.size >= maxActiveChunks) break;
      const mesh = this.buildChunkMesh(item.cx, item.cz);
      this.group.add(mesh);
      this.chunks.set(item.key, mesh);
      built++;
    }
    return built;
  }

  public update(cameraOrAircraftWorldPos: THREE.Vector3, floatingOriginOffset?: THREE.Vector3): void {
    if (!this.enabled) return;

    // Keep group visually locked to the floating-origin shifted space.
    if (floatingOriginOffset) {
      this.group.position.copy(this.anchorOrigin).sub(floatingOriginOffset);
    }

    this._tmpDelta.subVectors(cameraOrAircraftWorldPos, this.anchorOrigin);
    const wx = this._tmpDelta.dot(this.anchorEast);
    const wz = this._tmpDelta.dot(this.anchorSouth);

    // Keep water plane centered under the viewer in tangent-plane space.
    this.waterMesh.position.set(wx, 0, wz);

    const { chunkSizeM, viewRadiusChunks, maxLoadsPerFrame, maxActiveChunks } = this.budget;
    const centerCx = Math.floor(wx / chunkSizeM);
    const centerCz = Math.floor(wz / chunkSizeM);

    // 1. Unload out-of-range chunks and dispose GPU buffers immediately.
    for (const [key, mesh] of this.chunks.entries()) {
      const cx = mesh.userData.cx as number;
      const cz = mesh.userData.cz as number;
      if (Math.abs(cx - centerCx) > viewRadiusChunks || Math.abs(cz - centerCz) > viewRadiusChunks) {
        this.group.remove(mesh);
        mesh.geometry.dispose();
        this.chunks.delete(key);
        this.disposedChunkCount++;
      }
    }

    // 2. Build nearest missing chunks up to per-frame cap.
    let loaded = 0;
    const needed: Array<{ cx: number; cz: number; distSq: number; key: string }> = [];
    for (let dz = -viewRadiusChunks; dz <= viewRadiusChunks; dz++) {
      for (let dx = -viewRadiusChunks; dx <= viewRadiusChunks; dx++) {
        const cx = centerCx + dx;
        const cz = centerCz + dz;
        const key = `${cx}:${cz}`;
        if (!this.chunks.has(key)) {
          needed.push({ cx, cz, distSq: dx * dx + dz * dz, key });
        }
      }
    }
    needed.sort((a, b) => a.distSq - b.distSq);

    for (const item of needed) {
      if (loaded >= maxLoadsPerFrame || this.chunks.size >= maxActiveChunks) break;
      const mesh = this.buildChunkMesh(item.cx, item.cz);
      this.group.add(mesh);
      this.chunks.set(item.key, mesh);
      loaded++;
    }
  }

  private syncRunwayTransform(): void {
    const rw = this.sampler.runway;
    this.runwayGroup.position.set(rw.centerX, rw.elevationM, rw.centerZ);
    this.runwayGroup.rotation.set(0, -rw.headingRad, 0);
  }

  private buildChunkMesh(cx: number, cz: number): THREE.Mesh {
    const { chunkSizeM, gridSegments, castGroundShadows } = this.budget;
    const geo = new THREE.PlaneGeometry(chunkSizeM, chunkSizeM, gridSegments, gridSegments);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const baseWx = (cx + 0.5) * chunkSizeM;
    const baseWz = (cz + 0.5) * chunkSizeM;

    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const h = this.sampler.getTerrainHeight(baseWx + lx, baseWz + lz);
      pos.setY(i, h);
    }
    geo.computeVertexNormals();

    const norm = geo.attributes.normal as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const h = pos.getY(i);
      const slopeY = Math.max(0, norm.getY(i));
      biomeColor(h, slopeY, this._tmpColor);
      colors[i * 3] = this._tmpColor.r;
      colors[i * 3 + 1] = this._tmpColor.g;
      colors[i * 3 + 2] = this._tmpColor.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeBoundingSphere();

    const mesh = new THREE.Mesh(geo, this.terrainMaterial);
    mesh.name = `proc_chunk_${cx}_${cz}`;
    mesh.position.set(baseWx, 0, baseWz);
    mesh.receiveShadow = true;
    mesh.castShadow = castGroundShadows;
    mesh.userData.cx = cx;
    mesh.userData.cz = cz;
    return mesh;
  }

  public clearAllChunks(): void {
    for (const mesh of this.chunks.values()) {
      this.group.remove(mesh);
      mesh.geometry.dispose();
      this.disposedChunkCount++;
    }
    this.chunks.clear();
  }

  public getDiagnostics(): ProceduralWorldDiagnostics {
    return {
      enabled: this.enabled,
      seed: this.sampler.seed,
      qualityLevel: this.qualityLevel,
      activeChunks: this.chunks.size,
      disposedChunks: this.disposedChunkCount,
      viewRadiusChunks: this.budget.viewRadiusChunks,
      gridSegments: this.budget.gridSegments,
      runwayElevationM: this.sampler.runway.elevationM,
      runwayHeadingDeg: Math.round((this.sampler.runway.headingRad * 180) / Math.PI),
    };
  }

  public dispose(): void {
    this.clearAllChunks();
    this.terrainMaterial.dispose();
    this.waterMesh.geometry.dispose();
    this.waterMaterial.dispose();
    this.runwayDeckGeo.dispose();
    this.runwayMaterial.dispose();
    this.runwayTexture.dispose();
    this.apronGeo.dispose();
    this.apronMaterial.dispose();
    this.group.clear();
  }
}
