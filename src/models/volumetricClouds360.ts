import * as THREE from 'three';
import { EARTH_RADIUS } from '../physics/flightModel';
import { AtmosphereLightingState } from './earthAtmosphere';

export const CLOUD_SEA_HALF_EXTENT_M = 42000;

export type CloudLayerBand =
  | 'low-cumulus'
  | 'mid-altocumulus'
  | 'high-cirrus'
  | 'storm-cumulonimbus';

export interface VolumetricCloudInstance {
  index: number;
  clusterId: number;
  band: CloudLayerBand;
  baseEastM: number;
  baseNorthM: number;
  altitudeM: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  yawRad: number;
  shadeBias: number;
  coverageThreshold: number;
}

export interface VolumetricCloudOffset {
  eastM: number;
  northM: number;
}

export interface VolumetricCloudImmersion {
  inCloudFactor: number;
  cloudMist: number;
  fogDensityBoost: number;
  nearestCloudDistM: number;
}

export interface VolumetricClouds360UpdateInput {
  originPos: THREE.Vector3;
  cameraPos: THREE.Vector3;
  sunDir: THREE.Vector3;
  dt: number;
  elapsedSec: number;
  windEastMs: number;
  windNorthMs: number;
  cloudCoverage: number;
  stormDarkness: number;
  overcastDim: number;
  lightningFlash: number;
  altitudeMeters: number;
  timeOfDay: 'noon' | 'sunset' | 'night';
  lightingState: AtmosphereLightingState;
  visible: boolean;
  opacityScale?: number;
  densityScale?: number;
  qualityLevel?: 'LOW' | 'MED' | 'HIGH';
}

export interface VolumetricClouds360Handle {
  mesh: THREE.InstancedMesh;
  instances: readonly VolumetricCloudInstance[];
  update: (input: VolumetricClouds360UpdateInput) => VolumetricCloudImmersion;
  dispose: () => void;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function detHash(a: number, b: number, seed: number): number {
  const x = Math.sin(a * 127.1 + b * 311.7 + seed * 74.7) * 43758.5453123;
  return x - Math.floor(x);
}

/**
 * Wraps a local east/north coordinate seamlessly inside [-halfExtent, +halfExtent).
 */
export function wrapCloudLocalOffset(
  val: number,
  halfExtent: number = CLOUD_SEA_HALF_EXTENT_M
): number {
  if (!Number.isFinite(val) || !Number.isFinite(halfExtent) || halfExtent <= 0) {
    return 0;
  }
  const span = halfExtent * 2;
  const wrapped = ((((val + halfExtent) % span) + span) % span) - halfExtent;
  return wrapped >= halfExtent ? -halfExtent : wrapped;
}

/**
 * Generates a deterministic 360-degree multi-layer cloud sea populated across all 4 quadrants
 * and 4 distinct vertical altitude regimes (low cumulus, mid altocumulus, high cirrus, storm towers).
 */
export function generate360CloudSeaInstances(
  seed: number = 2026,
  isSoftwareGl: boolean = false,
  isLowPower: boolean = false
): VolumetricCloudInstance[] {
  const instances: VolumetricCloudInstance[] = [];
  let idx = 0;
  let clusterId = 0;
  const useCompact = isSoftwareGl || isLowPower;

  const pushCluster = (
    band: CloudLayerBand,
    clusterCount: number,
    puffsPerCluster: number,
    minDistM: number,
    maxDistM: number,
    minAltM: number,
    maxAltM: number,
    spreadHorizM: number,
    spreadVertM: number,
    sxRange: [number, number],
    syRange: [number, number],
    szRange: [number, number],
    covRange: [number, number],
    towerProfile: boolean = false
  ) => {
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    for (let c = 0; c < clusterCount; c++) {
      // Stratified 360° angular placement ensures every compass azimuth is populated without blind gaps
      const quadrantBase = ((c % 4) * Math.PI) / 2;
      const jitterAng = detHash(c, 1.37, seed + clusterId) * (Math.PI * 0.48);
      const spiralAng = c * goldenAngle;
      const ang =
        c < 16
          ? quadrantBase + jitterAng
          : (spiralAng + detHash(c, 2.91, seed) * 0.45) % (Math.PI * 2);

      const radialT = (c + 0.5) / clusterCount;
      // Uniform-area square-root radial distribution + near-ring anchor
      const radialBlend = Math.sqrt(detHash(c, 5.13, seed + clusterId) * 0.65 + radialT * 0.35);
      const dist = minDistM + radialBlend * (maxDistM - minDistM);

      const centerEast = wrapCloudLocalOffset(Math.cos(ang) * dist, CLOUD_SEA_HALF_EXTENT_M);
      const centerNorth = wrapCloudLocalOffset(Math.sin(ang) * dist, CLOUD_SEA_HALF_EXTENT_M);
      const baseAlt = minAltM + detHash(c, 8.77, seed + clusterId) * (maxAltM - minAltM);
      const clusterCov =
        covRange[0] + detHash(c, 11.43, seed + clusterId) * (covRange[1] - covRange[0]);

      for (let p = 0; p < puffsPerCluster; p++) {
        const s1 = detHash(clusterId * 19 + p, 3.11, seed);
        const s2 = detHash(clusterId * 19 + p, 6.73, seed);
        const s3 = detHash(clusterId * 19 + p, 9.41, seed);
        const s4 = detHash(clusterId * 19 + p, 12.19, seed);

        const puffAngle = (p / puffsPerCluster) * Math.PI * 2 + s1 * 0.9;
        const puffRad = (0.2 + s2 * 0.8) * spreadHorizM;
        const ox = Math.cos(puffAngle) * puffRad;
        const oy = Math.sin(puffAngle) * puffRad;

        let puffAlt = baseAlt + (s3 - 0.35) * spreadVertM;
        let sx = sxRange[0] + s1 * (sxRange[1] - sxRange[0]);
        let sy = syRange[0] + s2 * (syRange[1] - syRange[0]);
        let sz = szRange[0] + s4 * (szRange[1] - szRange[0]);

        if (towerProfile) {
          // Convective cumulonimbus column: dark wide base -> towering core -> spreading anvil top
          const levelNorm = p / Math.max(1, puffsPerCluster - 1);
          puffAlt = 1450 + levelNorm * 7250 + (s3 - 0.5) * 320;
          if (levelNorm < 0.25) {
            sx *= 1.35;
            sz *= 1.35;
            sy *= 0.85;
          } else if (levelNorm > 0.78) {
            sx *= 1.65;
            sz *= 1.5;
            sy *= 0.68;
          } else {
            sx *= 0.95;
            sz *= 0.95;
            sy *= 1.38;
          }
        }

        instances.push({
          index: idx++,
          clusterId,
          band,
          baseEastM: wrapCloudLocalOffset(centerEast + ox, CLOUD_SEA_HALF_EXTENT_M),
          baseNorthM: wrapCloudLocalOffset(centerNorth + oy, CLOUD_SEA_HALF_EXTENT_M),
          altitudeM: puffAlt,
          scaleX: sx,
          scaleY: sy,
          scaleZ: sz,
          yawRad: detHash(clusterId * 7 + p, 15.83, seed) * Math.PI * 2,
          shadeBias: 0.84 + s4 * 0.22,
          coverageThreshold: clamp01(clusterCov + (s3 - 0.5) * 0.12),
        });
      }
      clusterId++;
    }
  };

  // Band 1: Low-Altitude Fair-Weather / Broken Cumulus (1,150 m – 2,650 m)
  pushCluster(
    'low-cumulus',
    useCompact ? 32 : 46,
    useCompact ? 4 : 5,
    1200,
    38500,
    1150,
    2650,
    1250,
    360,
    [720, 1650],
    [260, 540],
    [660, 1520],
    [0.04, 0.56]
  );

  // Band 2: Mid-Altitude Altocumulus Decks (3,100 m – 4,900 m)
  pushCluster(
    'mid-altocumulus',
    useCompact ? 22 : 30,
    useCompact ? 3 : 4,
    1800,
    39500,
    3100,
    4900,
    1650,
    320,
    [1050, 2350],
    [220, 420],
    [920, 2120],
    [0.10, 0.70]
  );

  // Band 3: High-Altitude Wind-Sheared Cirrus Wisps (7,600 m – 10,400 m)
  pushCluster(
    'high-cirrus',
    useCompact ? 16 : 24,
    3,
    2800,
    40200,
    7600,
    10400,
    2200,
    240,
    [1750, 3800],
    [130, 240],
    [780, 1560],
    [0.02, 0.55]
  );

  // Band 4: Towering Storm Cumulonimbus Cells (1,450 m – 8,700 m)
  pushCluster(
    'storm-cumulonimbus',
    useCompact ? 10 : 16,
    useCompact ? 5 : 6,
    2400,
    37500,
    1450,
    2200,
    1250,
    450,
    [1200, 2350],
    [480, 860],
    [1150, 2250],
    [0.52, 0.90],
    true
  );

  return instances;
}

export function isCloudInstanceActive(
  inst: VolumetricCloudInstance,
  cloudCoverage: number,
  stormDarkness: number
): boolean {
  const cov = clamp01(cloudCoverage);
  if (cov <= 0.025) return false;
  if (inst.band === 'storm-cumulonimbus') {
    return stormDarkness > 0.08 || cov > 0.68;
  }
  return cov >= inst.coverageThreshold * 0.82;
}

/**
 * Evaluates volumetric in-cloud immersion around the aircraft across all active cloud bands.
 * Drives cockpit canopy condensation mist and exponential fog boost seamlessly as the jet flies inside a cloud.
 */
export function computeLocalCloudImmersion(
  instances: readonly VolumetricCloudInstance[],
  localOffsets: readonly VolumetricCloudOffset[],
  aircraftAltM: number,
  cloudCoverage: number,
  stormDarkness: number
): VolumetricCloudImmersion {
  const cov = clamp01(cloudCoverage);
  const storm = clamp01(stormDarkness);
  let nearestCloudDistM = Infinity;
  let maxEllipsoidDensity = 0;

  const count = Math.min(instances.length, localOffsets.length);
  for (let i = 0; i < count; i++) {
    const inst = instances[i];
    if (!isCloudInstanceActive(inst, cov, storm)) continue;
    const off = localOffsets[i];

    const dx = off.eastM;
    const dz = off.northM;
    const dy = inst.altitudeM - aircraftAltM;

    const metricDist = Math.hypot(dx, dy, dz);
    if (metricDist < nearestCloudDistM) {
      nearestCloudDistM = metricDist;
    }

    // Ellipsoid penetration ratio (< 1.0 = inside puff volume; < 1.38 = wispy halo perimeter)
    const rx = Math.max(120, inst.scaleX * 1.12);
    const ry = Math.max(60, inst.scaleY * 1.32);
    const rz = Math.max(120, inst.scaleZ * 1.12);
    const normR = Math.hypot(dx / rx, dy / ry, dz / rz);

    if (normR < 1.42) {
      const puffCore = clamp01((1.42 - normR) / 0.88);
      const bandWeight =
        inst.band === 'high-cirrus' ? 0.45 : inst.band === 'storm-cumulonimbus' ? 1.18 : 1.0;
      const contrib = puffCore * puffCore * bandWeight;
      if (contrib > maxEllipsoidDensity) {
        maxEllipsoidDensity = contrib;
      }
    }
  }

  // Stratospheric clear air (> 13 km) smoothly sheds tropospheric moisture mist
  const ceilingFade = aircraftAltM > 11500 ? clamp01(1 - (aircraftAltM - 11500) / 3000) : 1.0;
  const inCloudFactor = clamp01(maxEllipsoidDensity) * ceilingFade;

  const cloudMist = clamp01(
    inCloudFactor * (0.72 + cov * 0.24 + storm * 0.22)
  );
  const fogDensityBoost =
    inCloudFactor * (0.00038 + cov * 0.00042 + storm * 0.00055);

  return {
    inCloudFactor,
    cloudMist,
    fogDensityBoost,
    nearestCloudDistM,
  };
}

function bandToId(band: CloudLayerBand): number {
  switch (band) {
    case 'low-cumulus':
      return 0;
    case 'mid-altocumulus':
      return 1;
    case 'high-cirrus':
      return 2;
    case 'storm-cumulonimbus':
      return 3;
  }
}

/**
 * Single-draw-call 360° volumetric cloud sea around the aircraft with sculpted cumulus lobes,
 * directional sun scattering, silver-lining edges, lightning flashes, and zero-pop fly-through dissolve.
 */
export function createVolumetricClouds360System(
  isSoftwareGl: boolean = false,
  isLowPower: boolean = false
): VolumetricClouds360Handle {
  const isThrottleMode = isSoftwareGl || isLowPower;
  const instances = generate360CloudSeaInstances(2026, isSoftwareGl, isLowPower);
  const totalCount = instances.length;

  const baseGeo = new THREE.IcosahedronGeometry(1, isThrottleMode ? 2 : 3);

  // Per-instance attributes: (bandId, shadeBias, puffSeed, activeAlpha)
  const metaArray = new Float32Array(totalCount * 4);
  for (let i = 0; i < totalCount; i++) {
    const inst = instances[i];
    metaArray[i * 4 + 0] = bandToId(inst.band);
    metaArray[i * 4 + 1] = inst.shadeBias;
    metaArray[i * 4 + 2] = (inst.index * 1.6180339 + inst.clusterId * 0.43) % 62.8318;
    metaArray[i * 4 + 3] = 1.0;
  }
  const metaAttr = new THREE.InstancedBufferAttribute(metaArray, 4);
  metaAttr.setUsage(THREE.DynamicDrawUsage);
  baseGeo.setAttribute('aCloudMeta', metaAttr);

  const uniforms = {
    uSunDir: { value: new THREE.Vector3(0.4, 0.75, 0.35).normalize() },
    uLitColor: { value: new THREE.Color('#ffffff') },
    uShadeColor: { value: new THREE.Color('#7ca0c9') },
    uSilverColor: { value: new THREE.Color('#fff1d0') },
    uHazeColor: { value: new THREE.Color('#9fd2f9') },
    uGlobalOpacity: { value: 0.78 },
    uCloudCoverage: { value: 0.35 },
    uStormDarkness: { value: 0.0 },
    uLightningFlash: { value: 0.0 },
    uTime: { value: 0.0 },
    uDomainHalfExtent: { value: CLOUD_SEA_HALF_EXTENT_M },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    toneMapped: true,
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec4 aCloudMeta;
      uniform float uTime;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vLocalSculpt;
      varying vec4 vCloudMeta;

      void main() {
        vCloudMeta = aCloudMeta;
        float bandId = aCloudMeta.x;
        float puffSeed = aCloudMeta.z;

        vec3 p = position;
        // Sculpt flat-bottomed cumulus / towering anvil / wispy cirrus profiles
        if (bandId < 0.5 || bandId > 2.5) {
          float bottomFlatten = mix(1.0, 0.48, smoothstep(0.0, 0.75, -p.y));
          float topDome = 1.0 + 0.22 * max(0.0, p.y);
          p.y *= bottomFlatten * topDome;
        } else if (bandId > 1.5) {
          // High cirrus wispy taper
          p.y *= 0.70;
        }

        // Organic cauliflower turbulence displacement
        float lobe1 = sin(p.x * 3.1 + puffSeed + uTime * 0.025) * cos(p.z * 2.9 - puffSeed * 0.65);
        float lobe2 = sin(p.y * 4.7 + p.x * 3.6 - puffSeed * 1.1) * cos(p.z * 4.3 + puffSeed * 0.8);
        ${
          isThrottleMode
            ? 'float ripple = lobe1 * 0.18 + lobe2 * 0.12;'
            : 'float lobe3 = sin((p.x + p.z) * 6.8 + puffSeed * 2.1) * 0.5; float ripple = lobe1 * 0.16 + lobe2 * 0.10 + lobe3 * 0.05;'
        }
        p += normal * ripple;
        vLocalSculpt = p;

        #ifdef USE_INSTANCING
          vec4 worldPos4 = modelMatrix * instanceMatrix * vec4(p, 1.0);
          vec3 c0 = instanceMatrix[0].xyz;
          vec3 c1 = instanceMatrix[1].xyz;
          vec3 c2 = instanceMatrix[2].xyz;
          mat3 instNormalMat = mat3(
            c0 / max(1e-4, dot(c0, c0)),
            c1 / max(1e-4, dot(c1, c1)),
            c2 / max(1e-4, dot(c2, c2))
          );
          vec3 wNorm = normalize(mat3(modelMatrix) * (instNormalMat * normal));
        #else
          vec4 worldPos4 = modelMatrix * vec4(p, 1.0);
          vec3 wNorm = normalize(mat3(modelMatrix) * normal);
        #endif

        vWorldPos = worldPos4.xyz;
        vWorldNormal = wNorm;
        gl_Position = projectionMatrix * viewMatrix * worldPos4;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uSunDir;
      uniform vec3 uLitColor;
      uniform vec3 uShadeColor;
      uniform vec3 uSilverColor;
      uniform vec3 uHazeColor;
      uniform float uGlobalOpacity;
      uniform float uCloudCoverage;
      uniform float uStormDarkness;
      uniform float uLightningFlash;
      uniform float uTime;
      uniform float uDomainHalfExtent;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vLocalSculpt;
      varying vec4 vCloudMeta;

      void main() {
        #include <logdepthbuf_fragment>
        float activeAlpha = vCloudMeta.w;
        if (activeAlpha < 0.02 || uGlobalOpacity < 0.01) discard;

        float bandId = vCloudMeta.x;
        float shadeBias = vCloudMeta.y;
        float puffSeed = vCloudMeta.z;

        vec3 N = normalize(vWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 toCam = cameraPosition - vWorldPos;
        float camDist = length(toCam);
        vec3 V = camDist > 0.001 ? toCam / camDist : vec3(0.0, 1.0, 0.0);
        vec3 L = normalize(uSunDir);

        // Procedural wisp erosion breaks up elliptical silhouettes
        float wispA = sin(vLocalSculpt.x * 5.6 + puffSeed) * cos(vLocalSculpt.z * 5.1 - puffSeed * 0.5) * 0.5 + 0.5;
        float wispB = sin(vLocalSculpt.y * 8.4 + vLocalSculpt.x * 4.9 + uTime * 0.05) * 0.5 + 0.5;
        ${
          isThrottleMode
            ? 'float wispMask = wispA * 0.68 + wispB * 0.32;'
            : 'float wispC = cos((vLocalSculpt.x - vLocalSculpt.z) * 9.8 + vLocalSculpt.y * 6.2 - puffSeed) * 0.5 + 0.5; float wispMask = wispA * 0.52 + wispB * 0.30 + wispC * 0.18;'
        }

        // Plush opaque cumulus interior with noise-eroded vapor silhouette rim
        float viewFacing = clamp(abs(dot(N, V)), 0.0, 1.0);
        float cirrusMask = step(1.5, bandId) * (1.0 - step(2.5, bandId));
        float rimStart = mix(0.04, 0.14, cirrusMask) + (1.0 - wispMask) * 0.34;
        float rimEnd = mix(0.76, 0.86, cirrusMask);
        float softRim = smoothstep(rimStart, rimEnd, viewFacing);
        float internalBreakup = mix(0.86, 1.10, wispMask);

        // Directional sunlit top vs cool ambient cloud belly with micro-lobe AO
        float sunDot = dot(N, L) * 0.5 + 0.5;
        float verticalSelfLit = smoothstep(-0.58, 0.68, vLocalSculpt.y);
        float lobeAO = mix(0.80, 1.06, wispMask);
        float litMix = clamp((verticalSelfLit * 0.68 + sunDot * 0.32) * shadeBias * lobeAO, 0.04, 1.0);

        vec3 baseShade = uShadeColor * 0.84;
        vec3 baseLit = min(vec3(1.14), uLitColor * 1.08);
        if (bandId > 2.5) {
          // Storm cumulonimbus has deeper slate convective bases
          baseShade = mix(baseShade, vec3(0.13, 0.17, 0.24), 0.52 + uStormDarkness * 0.36);
        } else if (bandId > 1.5) {
          // High cirrus stays crisper and brighter at altitude
          litMix = mix(litMix, 0.94, 0.48);
        }

        vec3 cloudCol = mix(baseShade, baseLit, litMix);

        // Forward Mie silver-lining glow around sunward cloud rims
        vec3 viewRay = -V;
        float forwardScatter = pow(max(0.0, dot(viewRay, L)), 5.5);
        float silverMask = (1.0 - viewFacing * 0.65) * (1.0 - uStormDarkness * 0.70);
        cloudCol += uSilverColor * (forwardScatter * silverMask * 0.78);

        // Internal convective lightning illumination inside storm cells
        float stormCellBoost = bandId > 2.5 ? 1.0 : 0.32;
        cloudCol += vec3(0.72, 0.84, 1.0) * (uLightningFlash * stormCellBoost * (0.35 + verticalSelfLit * 0.65));

        // Smooth camera fly-through dissolve (prevents hard mesh clipping into cockpit)
        float nearDissolve = smoothstep(55.0, 320.0, camDist);

        // Subtle horizon aerial perspective & invisible torus wrapping at domain boundary
        float horizDist = length(vWorldPos);
        float aerialBlend = smoothstep(23000.0, uDomainHalfExtent * 0.98, horizDist);
        float domainEdgeFade = 1.0 - smoothstep(uDomainHalfExtent * 0.80, uDomainHalfExtent * 0.99, horizDist);

        cloudCol = mix(cloudCol, uHazeColor, aerialBlend * 0.44);

        float bandAlphaScale = bandId > 1.5 && bandId < 2.5 ? 0.64 : (bandId > 2.5 ? 0.95 : 0.90);
        float covAlphaBoost = mix(0.80, 1.0, clamp(uCloudCoverage, 0.0, 1.0));
        float backWallFade = gl_FrontFacing ? 1.0 : smoothstep(1600.0, 180.0, camDist) * 0.62;
        float finalAlpha = softRim * internalBreakup * nearDissolve * domainEdgeFade * activeAlpha * bandAlphaScale * covAlphaBoost * backWallFade * uGlobalOpacity;

        if (finalAlpha < 0.008) discard;
        gl_FragColor = vec4(cloudCol, clamp(finalAlpha, 0.0, 0.95));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.InstancedMesh(baseGeo, material, totalCount);
  mesh.name = 'volumetric_clouds_360';
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;

  // Scratch allocations (zero-GC during per-frame flight loop)
  const localOffsets: VolumetricCloudOffset[] = instances.map((inst) => ({
    eastM: inst.baseEastM,
    northM: inst.baseNorthM,
  }));
  const _up = new THREE.Vector3();
  const _north = new THREE.Vector3();
  const _east = new THREE.Vector3();
  const _northPole = new THREE.Vector3(0, 1, 0);
  const _unitUp = new THREE.Vector3(0, 1, 0);
  const _prevOrigin = new THREE.Vector3(Number.NaN, Number.NaN, Number.NaN);
  const _deltaOrigin = new THREE.Vector3();
  const _qBase = new THREE.Quaternion();
  const _qInst = new THREE.Quaternion();
  const _pos = new THREE.Vector3();
  const _scale = new THREE.Vector3();
  const _mat4 = new THREE.Matrix4();
  const instYawQuats: THREE.Quaternion[] = instances.map((inst) =>
    new THREE.Quaternion().setFromAxisAngle(_unitUp, inst.yawRad)
  );

  let travelEastM = 0;
  let travelNorthM = 0;
  let advectEastM = 0;
  let advectNorthM = 0;
  let wasHiddenLastTick = false;
  let lastUploadedTravelEast = -999999;
  let lastUploadedTravelNorth = -999999;
  let lastUploadedAdvectEast = -999999;
  let lastUploadedAdvectNorth = -999999;
  let lastUploadedCov = -1;
  let lastUploadedStorm = -1;
  let lastUploadedDensityScale = 1.0;
  let hasUploadedOnce = false;

  const update = (input: VolumetricClouds360UpdateInput): VolumetricCloudImmersion => {
    mesh.visible = input.visible;

    if (!input.visible) {
      wasHiddenLastTick = true;
      return {
        inCloudFactor: 0,
        cloudMist: 0,
        fogDensityBoost: 0,
        nearestCloudDistM: Infinity,
      };
    }

    const dtClamped = Math.max(0, Math.min(0.1, Number.isFinite(input.dt) ? input.dt : 0.016));
    const cov = clamp01(input.cloudCoverage);
    const storm = clamp01(input.stormDarkness);

    // Local tangent basis around aircraft Earth-radial up
    _up.copy(input.originPos);
    if (_up.lengthSq() < 1e-6) _up.set(0, 1, 0);
    else _up.normalize();

    _north.copy(_northPole).addScaledVector(_up, -_northPole.dot(_up));
    if (_north.lengthSq() < 1e-6) _north.set(0, 0, -1);
    else _north.normalize();
    _east.crossVectors(_north, _up).normalize();

    // Track continuous surface travel relative to torus domain (reset smoothly on airport teleports)
    if (Number.isFinite(_prevOrigin.x)) {
      _deltaOrigin.copy(input.originPos).sub(_prevOrigin);
      const jumpSq = _deltaOrigin.lengthSq();
      if (jumpSq > 16000 * 16000) {
        travelEastM = 0;
        travelNorthM = 0;
      } else {
        travelEastM += _deltaOrigin.dot(_east);
        travelNorthM += _deltaOrigin.dot(_north);
      }
    }
    _prevOrigin.copy(input.originPos);

    // Wind advection in real world m/s across the 360° sea
    advectEastM += (Number.isFinite(input.windEastMs) ? input.windEastMs : 0) * dtClamped * 1.15;
    advectNorthM += (Number.isFinite(input.windNorthMs) ? input.windNorthMs : 0) * dtClamped * 1.15;

    _qBase.setFromUnitVectors(_unitUp, _up);

    // Update shader uniforms synchronized with Earth Atmosphere lighting
    uniforms.uSunDir.value.copy(input.sunDir).normalize();
    uniforms.uLitColor.value.set(input.lightingState.cloudLitColorHex);
    uniforms.uShadeColor.value.set(input.lightingState.cloudShadeColorHex);
    uniforms.uSilverColor.value.set(input.lightingState.cloudSilverColorHex);
    uniforms.uHazeColor.value.set(input.lightingState.hazeColorHex);
    uniforms.uCloudCoverage.value = cov;
    uniforms.uStormDarkness.value = storm;
    uniforms.uLightningFlash.value = clamp01(input.lightningFlash);
    uniforms.uTime.value = input.elapsedSec;

    const todAlpha =
      input.timeOfDay === 'night' ? 0.42 : input.timeOfDay === 'sunset' ? 0.84 : 0.90;
    const altSpaceFade =
      input.altitudeMeters > 26000
        ? clamp01(1 - (input.altitudeMeters - 26000) / 14000)
        : 1.0;
    const opacityScale = input.opacityScale ?? 1.0;
    uniforms.uGlobalOpacity.value = clamp01(todAlpha * altSpaceFade * opacityScale);

    const covScale = 0.82 + cov * 0.32;
    const covScaleY = 0.88 + cov * 0.26;

    // Check if matrix recomputation is needed (skip GPU upload when position drift is negligible)
    const dTravel = Math.hypot(
      travelEastM - lastUploadedTravelEast,
      travelNorthM - lastUploadedTravelNorth
    );
    const dAdvect = Math.hypot(
      advectEastM - lastUploadedAdvectEast,
      advectNorthM - lastUploadedAdvectNorth
    );
    const dCov = Math.abs(cov - lastUploadedCov);
    const dStorm = Math.abs(storm - lastUploadedStorm);
    const densityScale = clamp01(input.densityScale ?? 1.0);
    const effectiveDensityScale = Math.max(0.25, densityScale);
    const dDensity = Math.abs(effectiveDensityScale - lastUploadedDensityScale);
    const qualityLevel = input.qualityLevel ?? (isThrottleMode ? 'LOW' : 'HIGH');
    const isLowTier = isThrottleMode || qualityLevel === 'LOW';
    const travelThresholdM = isLowTier ? 48 : qualityLevel === 'MED' ? 28 : 22;
    const advectThresholdM = isLowTier ? 32 : qualityLevel === 'MED' ? 20 : 15;
    const needsMatrixRebuild =
      !hasUploadedOnce ||
      wasHiddenLastTick ||
      (!isLowTier && qualityLevel === 'HIGH') ||
      dTravel > travelThresholdM ||
      dAdvect > advectThresholdM ||
      dCov > 0.02 ||
      dStorm > 0.02 ||
      dDensity > 0.05;

    if (needsMatrixRebuild) {
      for (let i = 0; i < totalCount; i++) {
        const inst = instances[i];
        const eOff = wrapCloudLocalOffset(
          inst.baseEastM + advectEastM - travelEastM,
          CLOUD_SEA_HALF_EXTENT_M
        );
        const nOff = wrapCloudLocalOffset(
          inst.baseNorthM + advectNorthM - travelNorthM,
          CLOUD_SEA_HALF_EXTENT_M
        );
        localOffsets[i].eastM = eOff;
        localOffsets[i].northM = nOff;

        let activeAlpha = 0;
        const densityKeep =
          effectiveDensityScale >= 0.99 || ((i * 7 + 3) % 10) / 10 < effectiveDensityScale;
        const lowTierBandKeep =
          !(isLowTier && inst.band === 'high-cirrus' && effectiveDensityScale < 0.65);
        if (cov > 0.025 && densityKeep && lowTierBandKeep) {
          if (inst.band === 'storm-cumulonimbus') {
            activeAlpha =
              storm > 0.08
                ? clamp01((storm - 0.05) / 0.45)
                : cov > 0.68
                ? clamp01((cov - 0.68) / 0.25) * 0.75
                : 0;
          } else {
            const thresh = inst.coverageThreshold * 0.82;
            if (cov >= thresh) {
              activeAlpha = clamp01((cov - thresh) / 0.18);
            }
          }
        }
        metaArray[i * 4 + 3] = activeAlpha;

        if (activeAlpha <= 0.01) {
          _scale.set(0.001, 0.001, 0.001);
          _pos.set(0, -50000, 0);
          _mat4.compose(_pos, _qBase, _scale);
          mesh.setMatrixAt(i, _mat4);
          continue;
        }

        // Project wrapped tangent offset onto curved spherical Earth shell, then shift into floating origin
        _pos
          .copy(input.originPos)
          .addScaledVector(_east, eOff)
          .addScaledVector(_north, nOff)
          .normalize()
          .multiplyScalar(EARTH_RADIUS + inst.altitudeM)
          .sub(input.originPos);

        // R(_up, yawRad) * _qBase === _qBase * qLocalYaw
        _qInst.copy(_qBase).multiply(instYawQuats[i]);

        // Subtle cloud puff swell with higher coverage
        _scale.set(inst.scaleX * covScale, inst.scaleY * covScaleY, inst.scaleZ * covScale);
        _mat4.compose(_pos, _qInst, _scale);
        mesh.setMatrixAt(i, _mat4);
      }

      mesh.instanceMatrix.needsUpdate = true;
      metaAttr.needsUpdate = true;
      lastUploadedTravelEast = travelEastM;
      lastUploadedTravelNorth = travelNorthM;
      lastUploadedAdvectEast = advectEastM;
      lastUploadedAdvectNorth = advectNorthM;
      lastUploadedCov = cov;
      lastUploadedStorm = storm;
      lastUploadedDensityScale = effectiveDensityScale;
      hasUploadedOnce = true;
    }

    wasHiddenLastTick = false;

    return computeLocalCloudImmersion(
      instances,
      localOffsets,
      input.altitudeMeters,
      cov,
      storm
    );
  };

  const dispose = () => {
    baseGeo.dispose();
    material.dispose();
  };

  return {
    mesh,
    instances,
    update,
    dispose,
  };
}
