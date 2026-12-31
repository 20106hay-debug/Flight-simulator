import * as THREE from 'three';

export interface LoftedCanopyOptions {
  /** Total canopy length along Z (front edge to aft deck tip), meters */
  length: number;
  /** Maximum canopy half-width, meters */
  halfWidth: number;
  /** Maximum crown height above sill plane (y = 0), meters */
  maxHeight: number;
  /** Longitudinal stations along the loft */
  stations?: number;
  /** Cross-section radial arc segments */
  arcSegments?: number;
  /** 0..1 station ratio where crown reaches maximum height (classic teardrop ~0.34) */
  peakRatio?: number;
}

/**
 * Generates a seamless multi-station lofted teardrop bubble canopy BufferGeometry
 * (replacing stretched SphereGeometry). Front arc rises steeply over the HUD/coaming,
 * swells smoothly around the pilot helmet, and tapers cleanly into the dorsal spine.
 * Local space: y = 0 sits on the cockpit sill; nose at -length/2, tail at +length/2.
 */
export function buildLoftedBubbleCanopyGeometry(options: LoftedCanopyOptions): THREE.BufferGeometry {
  const length = options.length;
  const halfW = options.halfWidth;
  const maxH = options.maxHeight;
  const stations = Math.max(18, options.stations ?? 32);
  const arcSegs = Math.max(14, options.arcSegments ?? 24);
  const peakT = THREE.MathUtils.clamp(options.peakRatio ?? 0.34, 0.2, 0.55);

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= stations; i++) {
    const t = i / stations; // 0 = front tip, 1 = aft fairing tip
    const z = (t - 0.5) * length;

    // Asymmetric teardrop width profile: rounded front bow, wide cockpit waist, tapered spine
    let wFactor: number;
    if (t < peakT) {
      const u = t / peakT;
      wFactor = Math.pow(Math.sin(u * Math.PI * 0.5), 0.72);
    } else {
      const u = (t - peakT) / (1 - peakT);
      wFactor = Math.pow(Math.cos(u * Math.PI * 0.5), 0.88);
    }

    // Asymmetric crown height profile: steep windshield slope, long aft teardrop taper
    let hFactor: number;
    if (t < peakT) {
      const u = t / peakT;
      hFactor = Math.pow(Math.sin(u * Math.PI * 0.5), 0.78);
    } else {
      const u = (t - peakT) / (1 - peakT);
      hFactor = Math.pow(Math.cos(u * Math.PI * 0.5), 1.12);
    }

    // Slight inward belly pinch along sill creates authentic F-16 / F-22 bubble undercut
    const pinch = 0.045 * Math.sin(t * Math.PI);
    const localW = Math.max(0.012, halfW * wFactor);
    const localH = Math.max(0.01, maxH * hFactor);

    for (let j = 0; j <= arcSegs; j++) {
      const v = j / arcSegs; // 0 = left sill, 0.5 = crown, 1 = right sill
      const theta = v * Math.PI; // 0..PI across arch
      // Slight superellipse crown fullness so the side-view windshield catches clean sky reflections
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const xSign = cosT < 0 ? -1 : 1;
      const x = -xSign * Math.pow(Math.abs(cosT), 0.86) * (localW + pinch * sinT);
      const y = Math.pow(Math.max(0, sinT), 0.84) * localH;

      positions.push(x, y, z);
      uvs.push(v, t);
    }
  }

  const ringStride = arcSegs + 1;
  for (let i = 0; i < stations; i++) {
    for (let j = 0; j < arcSegs; j++) {
      const a = i * ringStride + j;
      const b = a + 1;
      const c = a + ringStride;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates the lower cockpit sill seal rim matching the exact footprint of buildLoftedBubbleCanopyGeometry.
 */
export function buildCanopySillSealGeometry(
  options: LoftedCanopyOptions,
  tubeRadius = 0.028
): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const halfW = options.halfWidth;
  const length = options.length;
  const peakT = THREE.MathUtils.clamp(options.peakRatio ?? 0.34, 0.2, 0.55);
  const steps = 28;

  // Trace left side front->back, then right side back->front
  for (let side of [-1, 1] as const) {
    for (let k = 0; k <= steps; k++) {
      const t = side < 0 ? k / steps : 1 - k / steps;
      const z = (t - 0.5) * length;
      const wFactor =
        t < peakT
          ? Math.pow(Math.sin((t / peakT) * Math.PI * 0.5), 0.72)
          : Math.pow(Math.cos(((t - peakT) / (1 - peakT)) * Math.PI * 0.5), 0.88);
      pts.push(new THREE.Vector3(side * Math.max(0.015, halfW * wFactor), 0, z));
    }
  }

  const curve = new THREE.CatmullRomCurve3(pts, true);
  return new THREE.TubeGeometry(curve, 48, tubeRadius, 8, true);
}

/**
 * Builds twin angled rear hydraulic canopy actuator struts inside the aft sill deck.
 */
export function buildCanopyRearDetails(
  options: LoftedCanopyOptions,
  frameMat: THREE.Material,
  strutMat: THREE.Material
): THREE.Group {
  const g = new THREE.Group();
  g.name = 'canopy_rear_frame_and_struts';

  const zAftArch = (0.64 - 0.5) * options.length;
  const wAft =
    options.halfWidth * Math.pow(Math.cos(((0.64 - (options.peakRatio ?? 0.34)) / (1 - (options.peakRatio ?? 0.34))) * Math.PI * 0.5), 0.88);
  const hAft =
    options.maxHeight * Math.pow(Math.cos(((0.64 - (options.peakRatio ?? 0.34)) / (1 - (options.peakRatio ?? 0.34))) * Math.PI * 0.5), 1.12);

  // Subtle sculpted rear fixed frame bow where the frameless bubble meets the spine fairing
  const bowCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-wAft, 0.0, zAftArch),
    new THREE.Vector3(-wAft * 0.78, hAft * 0.72, zAftArch + 0.04),
    new THREE.Vector3(0, hAft * 0.99, zAftArch + 0.07),
    new THREE.Vector3(wAft * 0.78, hAft * 0.72, zAftArch + 0.04),
    new THREE.Vector3(wAft, 0.0, zAftArch),
  ]);
  const rearFrame = new THREE.Mesh(new THREE.TubeGeometry(bowCurve, 20, 0.026, 8, false), frameMat);
  g.add(rearFrame);

  // Twin angled hydraulic canopy actuator struts
  for (const side of [-1, 1] as const) {
    const start = new THREE.Vector3(side * wAft * 0.52, -0.02, zAftArch + 0.24);
    const end = new THREE.Vector3(side * wAft * 0.62, hAft * 0.44, zAftArch - 0.02);
    const dir = new THREE.Vector3().subVectors(end, start);
    const len = dir.length();
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.019, len, 8), strutMat);
    strut.position.copy(start).add(end).multiplyScalar(0.5);
    strut.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    g.add(strut);
  }

  return g;
}
