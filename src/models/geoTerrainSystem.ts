import * as THREE from 'three';
import { EARTH_RADIUS } from '../physics/flightModel';
import { AirportInfo } from '../types/geofs';
import { buildSurfaceHeadingQuaternion, latLonToVector3 } from './runwayModel';
import {
  SlippyTileBounds,
  hash2D,
  latLonToTileXY,
  sampleProceduralTerrainElevation,
  tileXYToBounds,
} from './terrainElevation';

export type { SlippyTileBounds };
export { latLonToTileXY, tileXYToBounds, sampleProceduralTerrainElevation };

interface CachedTileEntry {
  key: string;
  texture: THREE.Texture;
  lastUsed: number;
}

interface TerrainTileSlot {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  tileOrigin: THREE.Vector3;
  currentKey: string;
  zoom: number;
  segs: number;
}

interface QueuedSlotTask {
  slot: TerrainTileSlot;
  z: number;
  x: number;
  y: number;
  isInner: boolean;
  priority: number;
}

// ES6 Class: GeoTerrainSystem — Slippy Map Tiles (ArcGIS World Imagery + Offline Procedural Fallback),
// Multi-LOD Curved Spherical Mesh, Incremental Non-Blocking Tile Queue & InstancedMesh Procedural Scenery
export class GeoTerrainSystem {
  public readonly group = new THREE.Group();
  private readonly airports: AirportInfo[];
  private readonly fallbackTexture: THREE.CanvasTexture;
  private readonly textureLoader = new THREE.TextureLoader();
  private readonly tileCache = new Map<string, CachedTileEntry>();
  private readonly pendingKeys = new Set<string>();
  private readonly maxCacheSize = 64;
  private readonly maxAnisotropy: number;

  private readonly innerSlots: TerrainTileSlot[] = [];
  private readonly outerSlots: TerrainTileSlot[] = [];
  private readonly rebuildQueue: QueuedSlotTask[] = [];
  private readonly sceneryMesh: THREE.InstancedMesh;

  private lastOriginX = 0;
  private lastOriginY = 0;
  private lastOriginZ = 0;
  private frameStamp = 0;
  private lastInnerKey = '';
  private lastOuterKey = '';
  private hasInitialPopulate = false;
  private disposed = false;

  constructor(airports: AirportInfo[], maxAnisotropy: number = 4) {
    this.group.name = 'geo_terrain_system';
    this.airports = airports;
    this.maxAnisotropy = Math.max(1, Math.min(8, maxAnisotropy));
    this.textureLoader.setCrossOrigin('anonymous');
    this.fallbackTexture = this.createOfflineSatelliteFallbackTexture();

    // LOD 0: 3x3 high-detail tiles at zoom 13 (~13.5km x 13.5km, ~155m grid matching physics slopes < 0.15m)
    for (let i = 0; i < 9; i++) {
      this.innerSlots.push(this.createTileSlot(13, 28, 0));
    }
    // LOD 1: 3x3 outer horizon skirt at zoom 10 (~108km x 108km continuous elevation)
    for (let i = 0; i < 9; i++) {
      this.outerSlots.push(this.createTileSlot(10, 18, 2));
    }

    // InstancedMesh urban & coastal structures around airport perimeters (1 draw call total)
    this.sceneryMesh = this.buildAirportSceneryInstancedMesh();
    this.group.add(this.sceneryMesh);
  }

  private createTileSlot(zoom: number, segs: number, polyOffset: number): TerrainTileSlot {
    const geo = new THREE.PlaneGeometry(1, 1, segs, segs);
    const mat = new THREE.MeshStandardMaterial({
      map: this.fallbackTexture,
      roughness: 0.88,
      metalness: 0.04,
      polygonOffset: polyOffset !== 0,
      polygonOffsetFactor: polyOffset,
      polygonOffsetUnits: polyOffset,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return { mesh, tileOrigin: new THREE.Vector3(), currentKey: '', zoom, segs };
  }

  private createOfflineSatelliteFallbackTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;

    // Base temperate coastal-lowland foliage gradient
    const baseGrad = ctx.createLinearGradient(0, 0, 512, 512);
    baseGrad.addColorStop(0, '#2e4a31');
    baseGrad.addColorStop(0.5, '#3b5739');
    baseGrad.addColorStop(1, '#314b34');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, 512, 512);

    // Organic soft biome patches (forest, pasture, alluvial plain, hillside)
    const patches = ['#264129', '#435e3c', '#4f6845', '#345036', '#5a6646', '#2c4632'];
    for (let i = 0; i < 240; i++) {
      const cx = hash2D(i, 1.1) * 512;
      const cy = hash2D(i, 2.7) * 512;
      const rx = 18 + hash2D(i, 4.3) * 64;
      const ry = 14 + hash2D(i, 6.1) * 52;
      const rot = hash2D(i, 8.9) * Math.PI;
      ctx.fillStyle = patches[i % patches.length];
      ctx.globalAlpha = 0.28 + hash2D(i, 10.3) * 0.28;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, rot, 0, Math.PI * 2);
      ctx.fill();
    }

    // Fine agricultural/suburban texture grain
    for (let i = 0; i < 420; i++) {
      const x = hash2D(i * 3, 12.1) * 512;
      const y = hash2D(i * 3, 14.7) * 512;
      const w = 6 + hash2D(i, 16.3) * 18;
      const h = 6 + hash2D(i, 18.9) * 16;
      ctx.fillStyle = i % 5 === 0 ? 'rgba(135, 142, 132, 0.22)' : 'rgba(78, 102, 68, 0.22)';
      ctx.globalAlpha = 0.35;
      ctx.fillRect(x, y, w, h);
    }

    // Natural winding river / highway ribbons
    ctx.globalAlpha = 0.28;
    ctx.strokeStyle = '#9aa89b';
    ctx.lineWidth = 2;
    for (let r = 0; r < 4; r++) {
      ctx.beginPath();
      let px = 0;
      let py = 70 + r * 115;
      ctx.moveTo(px, py);
      for (let s = 1; s <= 12; s++) {
        px = (s / 12) * 512;
        py += (hash2D(r * 19 + s, 21.3) - 0.5) * 34;
        ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1.0;

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = this.maxAnisotropy;
    return tex;
  }

  private buildAirportSceneryInstancedMesh(): THREE.InstancedMesh {
    const buildingsPerAirport = 42;
    const totalCount = this.airports.length * buildingsPerAirport;
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.78,
      metalness: 0.16,
    });
    const instanced = new THREE.InstancedMesh(boxGeo, mat, totalCount);
    instanced.name = 'instanced_airport_city_blocks';
    instanced.frustumCulled = false;

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const up = new THREE.Vector3();
    const fwd = new THREE.Vector3();
    const right = new THREE.Vector3();
    const worldPos = new THREE.Vector3();
    const qApt = new THREE.Quaternion();

    let instanceIdx = 0;
    for (let a = 0; a < this.airports.length; a++) {
      const apt = this.airports[a];
      const aptCenter = latLonToVector3(apt.lat, apt.lon, 0);
      up.copy(aptCenter).normalize();
      qApt.copy(buildSurfaceHeadingQuaternion(up, apt.runwayHeadingDeg));
      fwd.set(0, 0, -1).applyQuaternion(qApt);
      right.set(1, 0, 0).applyQuaternion(qApt);

      for (let b = 0; b < buildingsPerAirport; b++) {
        const s1 = hash2D(a * 97 + b, 1.3);
        const s2 = hash2D(a * 97 + b, 5.7);
        const s3 = hash2D(a * 97 + b, 9.1);

        // Place buildings strictly outside runway/taxiway/apron corridor (X > 460m or X < -260m)
        const side = b % 2 === 0 ? 1 : -1;
        const lateralDist = side > 0 ? 500 + s1 * 1800 : -(240 + s1 * 1800);
        const alongDist = (s2 - 0.5) * 4200;

        const width = 26 + s3 * 52;
        const depth = 26 + hash2D(b, a + 11) * 52;
        const height = 14 + Math.pow(s3, 1.8) * 95;

        worldPos
          .copy(aptCenter)
          .addScaledVector(right, lateralDist)
          .addScaledVector(fwd, alongDist)
          .normalize()
          .multiplyScalar(EARTH_RADIUS + height * 0.5 - 1.5);

        dummy.position.copy(worldPos);
        dummy.quaternion.copy(qApt);
        dummy.scale.set(width, height, depth);
        dummy.updateMatrix();
        instanced.setMatrixAt(instanceIdx, dummy.matrix);

        const shade = 0.42 + s1 * 0.28;
        color.setRGB(shade * 0.94, shade * 0.98, shade * 1.06);
        instanced.setColorAt(instanceIdx, color);
        instanceIdx++;
      }
    }

    instanced.instanceMatrix.needsUpdate = true;
    if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;
    instanced.computeBoundingSphere();
    return instanced;
  }

  private requestTileTexture(slot: TerrainTileSlot, z: number, x: number, y: number) {
    const key = `${z}/${x}/${y}`;
    const cached = this.tileCache.get(key);
    if (cached) {
      cached.lastUsed = this.frameStamp;
      if (slot.mesh.material.map !== cached.texture) {
        slot.mesh.material.map = cached.texture;
        slot.mesh.material.needsUpdate = true;
      }
      return;
    }

    // Use immediate procedural fallback while ArcGIS tile streams in
    if (slot.mesh.material.map !== this.fallbackTexture) {
      slot.mesh.material.map = this.fallbackTexture;
      slot.mesh.material.needsUpdate = true;
    }

    if (this.pendingKeys.has(key)) return;
    this.pendingKeys.add(key);

    const url = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
    this.textureLoader.load(
      url,
      (tex) => {
        this.pendingKeys.delete(key);
        if (this.disposed) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.anisotropy = this.maxAnisotropy;

        this.evictOldestIfNeeded();
        this.tileCache.set(key, { key, texture: tex, lastUsed: this.frameStamp });

        if (slot.currentKey === key) {
          slot.mesh.material.map = tex;
          slot.mesh.material.needsUpdate = true;
        }
      },
      undefined,
      () => {
        this.pendingKeys.delete(key);
      }
    );
  }

  private evictOldestIfNeeded() {
    if (this.tileCache.size < this.maxCacheSize) return;
    let oldestKey: string | null = null;
    let oldestStamp = Infinity;
    for (const [k, entry] of this.tileCache.entries()) {
      if (entry.lastUsed < oldestStamp) {
        oldestStamp = entry.lastUsed;
        oldestKey = k;
      }
    }
    if (oldestKey) {
      const old = this.tileCache.get(oldestKey);
      old?.texture.dispose();
      this.tileCache.delete(oldestKey);
    }
  }

  private rebuildSlotGeometry(slot: TerrainTileSlot, z: number, x: number, y: number, isInner: boolean) {
    const n = 1 << z;
    const wrappedX = ((x % n) + n) % n;
    const clampedY = Math.max(0, Math.min(n - 1, y));
    const key = `${z}/${wrappedX}/${clampedY}`;
    if (slot.currentKey === key) return;

    const bounds = tileXYToBounds(z, wrappedX, clampedY);
    const centerLat = (bounds.north + bounds.south) * 0.5;
    const centerLon = (bounds.west + bounds.east) * 0.5;
    slot.tileOrigin.copy(latLonToVector3(centerLat, centerLon, 0));

    const ox = slot.tileOrigin.x;
    const oy = slot.tileOrigin.y;
    const oz = slot.tileOrigin.z;

    const geo = slot.mesh.geometry;
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const normAttr = geo.attributes.normal as THREE.BufferAttribute;
    const uvAttr = geo.attributes.uv as THREE.BufferAttribute;
    const segs = slot.segs;
    const cols = segs + 1;

    for (let iy = 0; iy < cols; iy++) {
      const v = 1 - iy / segs; // North (1) to South (0)
      const lat = bounds.south + v * (bounds.north - bounds.south);
      const phi = (90 - lat) * THREE.MathUtils.DEG2RAD;
      const sinPhi = Math.sin(phi);
      const cosPhi = Math.cos(phi);

      for (let ix = 0; ix < cols; ix++) {
        const u = ix / segs; // West (0) to East (1)
        const lon = bounds.west + u * (bounds.east - bounds.west);
        const theta = (lon + 180) * THREE.MathUtils.DEG2RAD;

        const nx = -(sinPhi * Math.cos(theta));
        const ny = cosPhi;
        const nz = sinPhi * Math.sin(theta);

        // LOD 0 follows exact elevation; LOD 1 sits 48m lower to maintain continuous ridges without z-fighting
        const rawElev = sampleProceduralTerrainElevation(lat, lon, this.airports);
        const elev = isInner ? rawElev : rawElev - 48;

        const r = EARTH_RADIUS + elev;
        const idx = iy * cols + ix;
        // Store coordinates relative to tileOrigin in Float32 for sub-millimeter precision near tires
        posAttr.setXYZ(idx, nx * r - ox, ny * r - oy, nz * r - oz);
        normAttr.setXYZ(idx, nx, ny, nz);
        uvAttr.setXY(idx, u, v);
      }
    }

    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;
    uvAttr.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    slot.currentKey = key;
    this.requestTileTexture(slot, z, wrappedX, clampedY);
  }

  private scheduleSlotGrid(slots: TerrainTileSlot[], z: number, centerX: number, centerY: number, isInner: boolean) {
    const n = 1 << z;
    const targets: { key: string; x: number; y: number; priority: number }[] = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const wrappedX = (((centerX + dx) % n) + n) % n;
        const clampedY = Math.max(0, Math.min(n - 1, centerY + dy));
        const key = `${z}/${wrappedX}/${clampedY}`;
        const priority = Math.abs(dx) + Math.abs(dy) + (isInner ? 0 : 10);
        targets.push({ key, x: wrappedX, y: clampedY, priority });
      }
    }

    // Keep tiles already loaded in slots so horizontal crossings only rebuild new edge tiles
    const targetKeys = new Set(targets.map((t) => t.key));
    const reusableSlots: TerrainTileSlot[] = [];
    const satisfiedKeys = new Set<string>();
    for (const slot of slots) {
      if (slot.currentKey && targetKeys.has(slot.currentKey) && !satisfiedKeys.has(slot.currentKey)) {
        satisfiedKeys.add(slot.currentKey);
      } else {
        reusableSlots.push(slot);
      }
    }

    // Remove stale queued work for slots about to be reassigned
    for (let i = this.rebuildQueue.length - 1; i >= 0; i--) {
      if (this.rebuildQueue[i].isInner === isInner) {
        this.rebuildQueue.splice(i, 1);
      }
    }

    const pendingTargets = targets
      .filter((t) => !satisfiedKeys.has(t.key))
      .sort((a, b) => a.priority - b.priority);

    for (let i = 0; i < pendingTargets.length && i < reusableSlots.length; i++) {
      const t = pendingTargets[i];
      this.rebuildQueue.push({
        slot: reusableSlots[i],
        z,
        x: t.x,
        y: t.y,
        isInner,
        priority: t.priority,
      });
    }
    this.rebuildQueue.sort((a, b) => a.priority - b.priority);
  }

  public update(latDeg: number, lonDeg: number, originPos: THREE.Vector3, visible: boolean) {
    this.group.visible = visible;
    if (!visible) return;

    this.frameStamp++;

    const innerCenter = latLonToTileXY(latDeg, lonDeg, 13);
    const innerCenterKey = `13/${innerCenter.x}/${innerCenter.y}`;
    if (innerCenterKey !== this.lastInnerKey) {
      this.lastInnerKey = innerCenterKey;
      this.scheduleSlotGrid(this.innerSlots, 13, innerCenter.x, innerCenter.y, true);
    }

    const outerCenter = latLonToTileXY(latDeg, lonDeg, 10);
    const outerCenterKey = `10/${outerCenter.x}/${outerCenter.y}`;
    if (outerCenterKey !== this.lastOuterKey) {
      this.lastOuterKey = outerCenterKey;
      this.scheduleSlotGrid(this.outerSlots, 10, outerCenter.x, outerCenter.y, false);
    }

    // Populate all slots on very first visibility, then throttle rebuilds to <= 3 tiles/frame for silky FPS
    if (this.rebuildQueue.length > 0) {
      const budget = !this.hasInitialPopulate ? this.rebuildQueue.length : 3;
      for (let i = 0; i < budget && this.rebuildQueue.length > 0; i++) {
        const task = this.rebuildQueue.shift()!;
        this.rebuildSlotGeometry(task.slot, task.z, task.x, task.y, task.isInner);
      }
      if (!this.hasInitialPopulate) {
        this.hasInitialPopulate = true;
      }
    }

    // Double-precision per-tile floating origin offset (eliminates Float32 quantization at 6,371,000m!)
    const originChanged =
      originPos.x !== this.lastOriginX ||
      originPos.y !== this.lastOriginY ||
      originPos.z !== this.lastOriginZ;

    for (let i = 0; i < this.innerSlots.length; i++) {
      const slot = this.innerSlots[i];
      if (slot.currentKey) {
        slot.mesh.position.copy(slot.tileOrigin).sub(originPos);
      }
    }
    for (let i = 0; i < this.outerSlots.length; i++) {
      const slot = this.outerSlots[i];
      if (slot.currentKey) {
        slot.mesh.position.copy(slot.tileOrigin).sub(originPos);
      }
    }

    if (originChanged) {
      this.sceneryMesh.position.set(-originPos.x, -originPos.y, -originPos.z);
      this.lastOriginX = originPos.x;
      this.lastOriginY = originPos.y;
      this.lastOriginZ = originPos.z;
    }
  }

  public dispose() {
    this.disposed = true;
    this.rebuildQueue.length = 0;
    for (const slot of [...this.innerSlots, ...this.outerSlots]) {
      slot.mesh.geometry.dispose();
      slot.mesh.material.dispose();
    }
    for (const entry of this.tileCache.values()) {
      entry.texture.dispose();
    }
    this.tileCache.clear();
    this.fallbackTexture.dispose();
    this.sceneryMesh.geometry.dispose();
    (this.sceneryMesh.material as THREE.Material).dispose();
  }
}
