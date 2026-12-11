import * as THREE from 'three';
import { AirportInfo } from '../types/geofs';
import { EARTH_RADIUS } from '../physics/flightModel';
import { sampleProceduralTerrainElevation } from './terrainElevation';

// Convert Lat/Lon (degrees) to 3D Cartesian position on Earth surface (1 unit = 1 meter)
export function latLonToVector3(lat: number, lon: number, altitudeOffset: number = 0.0): THREE.Vector3 {
  const phi = (90 - lat) * THREE.MathUtils.DEG2RAD;
  const theta = (lon + 180) * THREE.MathUtils.DEG2RAD;
  const radius = EARTH_RADIUS + altitudeOffset;

  const x = -(radius * Math.sin(phi) * Math.cos(theta));
  const z = radius * Math.sin(phi) * Math.sin(theta);
  const y = radius * Math.cos(phi);

  return new THREE.Vector3(x, y, z);
}

// Compute orthonormal tangent orientation matching magnetic heading at surface normal
export function buildSurfaceHeadingQuaternion(normal: THREE.Vector3, headingDeg: number): THREE.Quaternion {
  const northPole = new THREE.Vector3(0, 1, 0);
  const localNorth = northPole.clone().sub(normal.clone().multiplyScalar(northPole.dot(normal)));
  if (localNorth.lengthSq() < 1e-6) {
    localNorth.set(0, 0, -1);
  } else {
    localNorth.normalize();
  }
  const localEast = localNorth.clone().cross(normal).normalize();
  const hdgRad = headingDeg * THREE.MathUtils.DEG2RAD;
  const fwdHoriz = localNorth
    .clone()
    .multiplyScalar(Math.cos(hdgRad))
    .add(localEast.clone().multiplyScalar(Math.sin(hdgRad)))
    .normalize();
  const right = fwdHoriz.clone().cross(normal).normalize();
  const m = new THREE.Matrix4().makeBasis(right, normal, fwdHoriz.clone().negate());
  return new THREE.Quaternion().setFromRotationMatrix(m).normalize();
}

export interface RunwayLightUpdateOptions {
  fogBoost?: number;
  daylightFactor?: number;
  wetness?: number;
  snowCover?: number;
  hazeColorHex?: string;
  lightningFlash?: number;
  aircraftWorldPos?: THREE.Vector3;
  overcastDim?: number;
}

export interface AirportRunwayBundle {
  airport: AirportInfo;
  groundElevationMeters: number;
  runwayLengthMeters: number;
  aimGroundYPos: number;
  aimGroundYNeg: number;
  worldCenter: THREE.Vector3;
  group: THREE.Group;
  approachLightMesh: THREE.InstancedMesh;
  edgeMarkerMesh: THREE.InstancedMesh;
  updateLights: (
    elapsedSeconds: number,
    nightVisibility?: number,
    options?: RunwayLightUpdateOptions
  ) => void;
  dispose: () => void;
}

export interface RunwayBuildOptions {
  /**
   * Optional terrain height sampler (meters above Earth datum) so runway strips,
   * taxiways, aprons, approach light stanchions & edge markers sit flush on real ground.
   */
  getGroundElevationMeters?: (lat: number, lon: number, airport: AirportInfo) => number;
}

const PAPI_THRESHOLDS_OUTER_TO_INNER = [2.5, 2.8, 3.2, 3.5] as const;

/**
 * Computes the 4-box ICAO PAPI color sequence ordered from outer-left (p=3, 2.5°)
 * to inner-right (p=0, 3.5°) relative to the approaching pilot:
 * - > 3.5°: 4W
 * - 3.2°..3.5°: 3W 1R
 * - 2.8°..3.2°: 2W 2R (nominal 3.0° glideslope)
 * - 2.5°..2.8°: 1W 3R
 * - < 2.5°: 4R
 */
export function computePapiLightColors(glideAngleDeg: number): ('white' | 'red')[] {
  const angle = Number.isFinite(glideAngleDeg) ? glideAngleDeg : 3.0;
  return PAPI_THRESHOLDS_OUTER_TO_INNER.map((thresh) => (angle >= thresh ? 'white' : 'red'));
}

const _tmpInvQuat = new THREE.Quaternion();
const _tmpDeltaWorld = new THREE.Vector3();

/**
 * Evaluates the aircraft's instantaneous visual glideslope angle (degrees) toward
 * the nearest active runway aiming point without heap allocations.
 */
export function computeRunwayGlideAngleDeg(
  aircraftWorldPos: THREE.Vector3,
  bundle: AirportRunwayBundle
): { endSign: -1 | 1; glideAngleDeg: number; distMeters: number } {
  _tmpInvQuat.copy(bundle.group.quaternion).invert();
  _tmpDeltaWorld.copy(aircraftWorldPos).sub(bundle.worldCenter).applyQuaternion(_tmpInvQuat);

  const rwyLength = bundle.runwayLengthMeters || Math.max(2200, bundle.airport.runwayLengthMeters);
  const endSign: -1 | 1 = _tmpDeltaWorld.z >= 0 ? 1 : -1;
  const aimZ = endSign * (rwyLength / 2 - 310);
  const aimGroundY = endSign === 1 ? bundle.aimGroundYPos : bundle.aimGroundYNeg;

  const dz = _tmpDeltaWorld.z - aimZ;
  const horizDist = Math.max(25, Math.hypot(_tmpDeltaWorld.x, dz));
  const heightAboveAim = Math.max(0.5, _tmpDeltaWorld.y - aimGroundY);
  const glideAngleDeg = Math.max(
    0.5,
    Math.min(12.0, Math.atan2(heightAboveAim, horizDist) * THREE.MathUtils.RAD2DEG)
  );

  return {
    endSign,
    glideAngleDeg,
    distMeters: horizDist,
  };
}

const _tmpLocalRight = new THREE.Vector3();
const _tmpLocalZ = new THREE.Vector3();
const _tmpSeaCenter = new THREE.Vector3();
const _tmpSamplePos = new THREE.Vector3();

function sphereDropY(x: number, z: number): number {
  return -(x * x + z * z) / (2 * EARTH_RADIUS);
}

function localXZToLatLon(
  seaCenter: THREE.Vector3,
  rwyQuat: THREE.Quaternion,
  lx: number,
  lz: number
): { lat: number; lon: number } {
  _tmpLocalRight.set(1, 0, 0).applyQuaternion(rwyQuat);
  _tmpLocalZ.set(0, 0, 1).applyQuaternion(rwyQuat);
  _tmpSamplePos
    .copy(seaCenter)
    .addScaledVector(_tmpLocalRight, lx)
    .addScaledVector(_tmpLocalZ, lz)
    .normalize();
  const lat = Math.asin(Math.max(-1, Math.min(1, _tmpSamplePos.y))) * THREE.MathUtils.RAD2DEG;
  const lon = Math.atan2(-_tmpSamplePos.z, _tmpSamplePos.x) * THREE.MathUtils.RAD2DEG;
  return { lat, lon };
}

function curveGeometryToGround(
  geo: THREE.BufferGeometry,
  offsetX: number,
  offsetZ: number,
  groundDeltaAtXZ: (lx: number, lz: number) => number
) {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + offsetX;
    const z = pos.getZ(i) + offsetZ;
    pos.setY(i, pos.getY(i) + groundDeltaAtXZ(x, z));
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
}

function createRunwayAsphaltTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const data = new Uint8Array([45, 50, 59, 255]);
    const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#2b3039';
  ctx.fillRect(0, 0, size, size);

  // Subtle shoulder-to-crown wear gradient
  const crownGrad = ctx.createLinearGradient(0, 0, size, 0);
  crownGrad.addColorStop(0.0, 'rgba(17, 21, 27, 0.30)');
  crownGrad.addColorStop(0.15, 'rgba(58, 64, 74, 0.08)');
  crownGrad.addColorStop(0.5, 'rgba(72, 78, 88, 0.15)');
  crownGrad.addColorStop(0.85, 'rgba(58, 64, 74, 0.08)');
  crownGrad.addColorStop(1.0, 'rgba(17, 21, 27, 0.30)');
  ctx.fillStyle = crownGrad;
  ctx.fillRect(0, 0, size, size);

  // Fine asphalt mineral aggregate speckles for crisp low-altitude oblique view
  for (let i = 0; i < 22000; i++) {
    const x = (i * 349 + (i % 31) * 17) % size;
    const y = (i * 577 + (i % 37) * 23) % size;
    const v = 32 + (i % 38);
    ctx.fillStyle = `rgb(${v},${v + 3},${v + 7})`;
    ctx.fillRect(x, y, i % 6 === 0 ? 3 : 2, i % 4 === 0 ? 3 : 2);
  }

  // Transverse rainwater drainage grooving lines (spaced to remain crisp without moire)
  ctx.fillStyle = 'rgba(13, 16, 21, 0.22)';
  for (let y = 0; y < size; y += 6) {
    ctx.fillRect(28, y, size - 56, 2);
  }

  // Longitudinal tire-rubber accumulation tracks along landing centerline flanks
  for (let s = 0; s < 48; s++) {
    const x = 384 + ((s * 29) % 256);
    const alpha = 0.12 + (s % 5) * 0.045;
    ctx.fillStyle = `rgba(9, 11, 15, ${alpha.toFixed(2)})`;
    ctx.fillRect(x, 0, 3 + (s % 4), size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 52);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 16;
  return tex;
}

function createAirfieldTurfTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const data = new Uint8Array([47, 73, 45, 255]);
    const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#334d2f';
  ctx.fillRect(0, 0, size, size);

  // Subtle mowed airfield turf strips
  for (let x = 0; x < size; x += 32) {
    ctx.fillStyle = (x / 32) % 2 === 0 ? 'rgba(64, 92, 54, 0.14)' : 'rgba(32, 50, 30, 0.14)';
    ctx.fillRect(x, 0, 32, size);
  }

  // High-frequency grass blades & soil mineral grain
  for (let i = 0; i < 14000; i++) {
    const x = (i * 211 + (i % 29) * 13) % size;
    const y = (i * 389 + (i % 41) * 19) % size;
    const g = 58 + (i % 34);
    const r = 38 + (i % 22);
    const b = 34 + (i % 18);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(x, y, i % 3 === 0 ? 3 : 2, i % 2 === 0 ? 3 : 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 72);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 16;
  return tex;
}

function createApronConcreteTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const data = new Uint8Array([92, 99, 110, 255]);
    const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#5c6470';
  ctx.fillRect(0, 0, size, size);

  // Concrete slab expansion grid (8x8 slabs per tile)
  const slab = size / 8;
  for (let sy = 0; sy < 8; sy++) {
    for (let sx = 0; sx < 8; sx++) {
      const tone = 86 + (((sx * 17 + sy * 31) * 13) % 16);
      ctx.fillStyle = `rgb(${tone},${tone + 5},${tone + 11})`;
      ctx.fillRect(sx * slab + 2, sy * slab + 2, slab - 4, slab - 4);
    }
  }

  // Tar-sealed expansion joint seams
  ctx.strokeStyle = 'rgba(22, 26, 32, 0.62)';
  ctx.lineWidth = 3;
  for (let i = 0; i <= 8; i++) {
    const p = i * slab;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  // Fine mineral concrete grain & weathered oil/tire scuffs
  for (let i = 0; i < 16000; i++) {
    const x = (i * 313 + (i % 29) * 19) % size;
    const y = (i * 541 + (i % 43) * 17) % size;
    const v = 72 + (i % 44);
    ctx.fillStyle = `rgb(${v},${v + 3},${v + 7})`;
    ctx.fillRect(x, y, 2, 2);
  }
  for (let s = 0; s < 14; s++) {
    const ox = ((s * 173 + 90) % (size - 160)) + 80;
    const oy = ((s * 251 + 110) % (size - 160)) + 80;
    const grad = ctx.createRadialGradient(ox, oy, 4, ox, oy, 38 + (s % 3) * 16);
    grad.addColorStop(0, 'rgba(20, 24, 30, 0.24)');
    grad.addColorStop(1, 'rgba(20, 24, 30, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(ox, oy, 64, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 18);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 16;
  return tex;
}

export const RunwayLightShader = {
  vertexShader: /* glsl */ `
    #include <common>
    #include <logdepthbuf_pars_vertex>
    attribute float aPulsePhase;
    attribute vec3 aLightColor;
    attribute vec4 aLightDir;
    attribute vec2 aPapiInfo;
    uniform float uTime;
    uniform float uPulseSpeed;
    uniform float uMode;
    uniform float uNightMix;
    uniform float uFogBoost;
    uniform float uPapiGlideDegPos;
    uniform float uPapiGlideDegNeg;
    varying vec3 vColor;
    varying float vIntensity;
    varying vec3 vNormalView;
    varying vec3 vViewPos;
    varying vec3 vBeamDirView;
    varying float vBeamFocus;

    void main() {
      float wave = 1.0;
      if (uMode < 0.5) {
        // Sequenced ALSF-2 approach "rabbit" strobe traveling inward toward threshold + pulsing steady bars
        float cycle = fract(uTime * uPulseSpeed - aPulsePhase);
        float strobeFlash = exp(-cycle * 9.0);
        float steadyPulse = 0.64 + 0.36 * sin(uTime * 3.4 + aPulsePhase * 6.2831853);
        wave = steadyPulse * mix(0.45, 0.96, uNightMix) + strobeFlash * mix(1.05, 2.45, uNightMix);
      } else if (uMode < 1.5) {
        // Runway edge markers, threshold & PAPI beacons: steady luminous intensity with subtle atmospheric shimmer
        float pulse = aPapiInfo.x > 0.0
          ? (0.94 + 0.06 * sin(uTime * 1.8 + aPulsePhase * 6.2831853))
          : (0.80 + 0.20 * sin(uTime * uPulseSpeed + aPulsePhase * 6.2831853));
        wave = pulse * mix(0.68, 1.72, uNightMix);
      } else {
        // Control tower / obstruction beacon pulse
        float beat = pow(0.5 + 0.5 * sin(uTime * uPulseSpeed + aPulsePhase * 6.2831853), 3.0);
        wave = mix(0.38, 2.15, beat) * mix(0.75, 1.60, uNightMix);
      }

      // Live PAPI white/red transition evaluated per-unit against current glideslope angle
      if (aPapiInfo.x > 0.0) {
        float activeGlide = aPapiInfo.y > 0.0 ? uPapiGlideDegPos : uPapiGlideDegNeg;
        float isWhite = smoothstep(aPapiInfo.x - 0.10, aPapiInfo.x + 0.10, activeGlide);
        vColor = mix(vec3(0.96, 0.24, 0.22), vec3(1.0, 0.98, 0.91), isWhite);
        wave *= mix(1.08, 1.38, uNightMix);
      } else {
        vColor = aLightColor;
      }
      vIntensity = wave;

      vec4 centerLocal = vec4(0.0, 0.0, 0.0, 1.0);
      #ifdef USE_INSTANCING
        centerLocal = instanceMatrix * centerLocal;
      #endif
      vec4 centerMv = modelViewMatrix * centerLocal;
      float viewDist = max(1.0, -centerMv.z);
      float fogHaloExpand = 1.0 + uFogBoost * 0.42;
      // Keep close runway/PAPI lights crisp and physically proportioned; grow smoothly only for distant approach visibility
      float distRamp = smoothstep(38.0, 2800.0, viewDist);
      float distBloomScale = (1.0 + distRamp * mix(1.4, 3.8, uNightMix)) * fogHaloExpand;

      float scaleBoost = (1.0 + clamp((wave - 0.85) * 0.14, 0.0, 0.36)) * distBloomScale;
      vec4 localPos = vec4(position * scaleBoost, 1.0);
      #ifdef USE_INSTANCING
        localPos = instanceMatrix * localPos;
      #endif
      vec4 mvPosition = modelViewMatrix * localPos;
      vViewPos = -mvPosition.xyz;

      vec3 transformedNormal = normal;
      #ifdef USE_INSTANCING
        transformedNormal = mat3(instanceMatrix) * transformedNormal;
      #endif
      vNormalView = normalize(normalMatrix * transformedNormal);

      if (aLightDir.w > 0.01 && dot(aLightDir.xyz, aLightDir.xyz) > 0.0001) {
        vBeamDirView = normalize(normalMatrix * normalize(aLightDir.xyz));
        vBeamFocus = aLightDir.w;
      } else {
        vBeamDirView = vec3(0.0, 0.0, 1.0);
        vBeamFocus = 0.0;
      }

      gl_Position = projectionMatrix * mvPosition;
      #include <logdepthbuf_vertex>
    }
  `,
  fragmentShader: /* glsl */ `
    #include <common>
    #include <logdepthbuf_pars_fragment>
    uniform float uNightMix;
    uniform float uFogBoost;
    varying vec3 vColor;
    varying float vIntensity;
    varying vec3 vNormalView;
    varying vec3 vViewPos;
    varying vec3 vBeamDirView;
    varying float vBeamFocus;

    void main() {
      #include <logdepthbuf_fragment>
      vec3 V = normalize(vViewPos);
      vec3 N = normalize(vNormalView);

      float dirGain = 1.0;
      if (vBeamFocus > 0.65) {
        // Uni-directional collimated approach, threshold & PAPI optical lens
        float cosBeam = clamp(dot(normalize(vBeamDirView), V), 0.0, 1.0);
        float cone = pow(cosBeam, mix(1.45, 2.45, 1.0 - uFogBoost * 0.45));
        dirGain = mix(0.14, 1.48, cone);
      } else if (vBeamFocus > 0.15) {
        // Bi-directional runway edge & centerline inset fixture
        float cosAxis = abs(dot(normalize(vBeamDirView), V));
        dirGain = mix(0.32, 1.32, pow(cosAxis, 1.45));
      }

      float facing = clamp(abs(dot(N, V)), 0.0, 1.0);
      float rimFade = smoothstep(0.08, 0.48, facing);
      float core = pow(facing, 6.2) * 1.65;
      float midGlow = pow(facing, 2.9) * (0.42 + uFogBoost * 0.30) * rimFade;
      float fogHalo = pow(facing, 1.55) * (0.12 + uFogBoost * 0.40) * mix(0.24, 1.0, uNightMix) * rimFade;

      float lumScale = vIntensity * dirGain;
      vec3 coreTint = mix(vColor, vec3(1.0), clamp(core * 0.28 * dirGain, 0.0, 0.44));
      vec3 glow = (coreTint * core * 1.24 + vColor * (midGlow + fogHalo)) * lumScale;
      float alpha = clamp((core * 0.92 + midGlow * 0.72 + fogHalo * 0.56) * lumScale, 0.0, 1.0);
      gl_FragColor = vec4(glow, alpha);
    }
  `,
};

export function createPulsatingRunwayLightMaterial(mode: 'approach' | 'edge' | 'beacon'): THREE.ShaderMaterial {
  const modeVal = mode === 'approach' ? 0.0 : mode === 'edge' ? 1.0 : 2.0;
  const speedVal = mode === 'approach' ? 1.35 : mode === 'edge' ? 2.6 : 2.2;
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPulseSpeed: { value: speedVal },
      uMode: { value: modeVal },
      uNightMix: { value: 0.75 },
      uFogBoost: { value: 0.0 },
      uPapiGlideDegPos: { value: 3.0 },
      uPapiGlideDegNeg: { value: 3.0 },
    },
    vertexShader: RunwayLightShader.vertexShader,
    fragmentShader: RunwayLightShader.fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
}

function attachInstanceLightAttributes(
  geo: THREE.BufferGeometry,
  phases: Float32Array,
  colors: Float32Array,
  dirs?: Float32Array,
  papiInfo?: Float32Array
) {
  geo.setAttribute('aPulsePhase', new THREE.InstancedBufferAttribute(phases, 1));
  geo.setAttribute('aLightColor', new THREE.InstancedBufferAttribute(colors, 3));
  if (dirs) {
    geo.setAttribute('aLightDir', new THREE.InstancedBufferAttribute(dirs, 4));
  }
  if (papiInfo) {
    geo.setAttribute('aPapiInfo', new THREE.InstancedBufferAttribute(papiInfo, 2));
  }
}

interface UnifiedRunwaySurfaceUniforms {
  uHazeColor: { value: THREE.Color };
  uPrecipFog: { value: number };
  uWetness: { value: number };
  uSnowCover: { value: number };
  uNightIntensity: { value: number };
  uDaylightFactor: { value: number };
  uLightningFlash: { value: number };
}

function applyUnifiedRunwaySurfaceShader(
  mat: THREE.MeshStandardMaterial,
  uniforms: UnifiedRunwaySurfaceUniforms,
  kind: 'airfield' | 'apron' | 'asphalt' | 'marking' | 'building' | 'towerGlass'
) {
  mat.fog = false;
  mat.customProgramCacheKey = () => `runway-${kind}-unified-v3`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uHazeColor = uniforms.uHazeColor;
    shader.uniforms.uPrecipFog = uniforms.uPrecipFog;
    shader.uniforms.uWetness = uniforms.uWetness;
    shader.uniforms.uSnowCover = uniforms.uSnowCover;
    shader.uniforms.uNightIntensity = uniforms.uNightIntensity;
    shader.uniforms.uDaylightFactor = uniforms.uDaylightFactor;
    shader.uniforms.uLightningFlash = uniforms.uLightningFlash;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vRwyLocalPos;
varying vec2 vAirfieldUv;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vRwyLocalPos = position;
vAirfieldUv = uv;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uHazeColor;
uniform float uPrecipFog;
uniform float uWetness;
uniform float uSnowCover;
uniform float uNightIntensity;
uniform float uDaylightFactor;
uniform float uLightningFlash;
varying vec3 vRwyLocalPos;
varying vec2 vAirfieldUv;

float rwyHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float rwyNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(rwyHash(i), rwyHash(i + vec2(1.0, 0.0)), f.x),
    mix(rwyHash(i + vec2(0.0, 1.0)), rwyHash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  float rwyCamDist = length(vViewPosition);
  float rwyNearMask = 1.0 - smoothstep(110.0, 620.0, rwyCamDist);
  float microGrit = rwyNoise(vRwyLocalPos.xz * 1.45) - 0.5;
  float fineGrain = rwyNoise(vRwyLocalPos.xz * 4.8) - 0.5;
  ${
    kind === 'airfield'
      ? `
  float turfBand = sin(vRwyLocalPos.x * 0.22) * 0.032 + sin(vRwyLocalPos.z * 0.06) * 0.022;
  float microTurf = (microGrit * 0.14 + fineGrain * 0.09) * rwyNearMask;
  float edgeFade = smoothstep(230.0, 410.0, abs(vRwyLocalPos.x));
  float featherX = smoothstep(0.0, 0.20, vAirfieldUv.x) * smoothstep(1.0, 0.80, vAirfieldUv.x);
  float featherZ = smoothstep(0.0, 0.12, vAirfieldUv.y) * smoothstep(1.0, 0.88, vAirfieldUv.y);
  diffuseColor.rgb *= (0.95 + turfBand + microTurf);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.86, 0.91, 0.84), edgeFade * 0.50);
  if (uSnowCover > 0.02) {
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.88, 0.94), uSnowCover * 0.82);
  }
  diffuseColor.rgb *= (1.0 - uWetness * 0.20);
  diffuseColor.a *= clamp(featherX * featherZ, 0.0, 1.0);
  `
      : kind === 'asphalt'
      ? `
  float shoulderEdge = smoothstep(17.5, 22.4, abs(vRwyLocalPos.x));
  diffuseColor.rgb *= (1.0 + (microGrit * 0.085 + fineGrain * 0.065) * rwyNearMask);
  if (uSnowCover > 0.02) {
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.81, 0.88), shoulderEdge * uSnowCover * 0.68);
  }
  diffuseColor.rgb *= (1.0 - uWetness * 0.26);
  `
      : kind === 'apron'
      ? `
  float apronTile = sin(vRwyLocalPos.x * 0.42) * sin(vRwyLocalPos.z * 0.42) * 0.025;
  float concreteJoint = step(0.965, fract(vRwyLocalPos.x * 0.125)) + step(0.965, fract(vRwyLocalPos.z * 0.125));
  diffuseColor.rgb *= (0.97 + apronTile + (microGrit * 0.08 + fineGrain * 0.05) * rwyNearMask - min(1.0, concreteJoint) * 0.055 * rwyNearMask);
  if (uSnowCover > 0.02) {
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.80, 0.86), uSnowCover * 0.46);
  }
  diffuseColor.rgb *= (1.0 - uWetness * 0.22);
  `
      : kind === 'marking'
      ? `
  diffuseColor.rgb *= mix(0.88, 1.0, clamp(uDaylightFactor, 0.0, 1.0)) * (1.0 + microGrit * 0.05 * rwyNearMask);
  `
      : ''
  }
}`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
${
  kind === 'airfield' || kind === 'asphalt' || kind === 'apron'
    ? `{
  float rwyNMask = 1.0 - smoothstep(85.0, 480.0, length(vViewPosition));
  if (rwyNMask > 0.01) {
    float nX = rwyNoise(vRwyLocalPos.xz * 2.6 + vec2(0.08, 0.0)) - rwyNoise(vRwyLocalPos.xz * 2.6 - vec2(0.08, 0.0));
    float nZ = rwyNoise(vRwyLocalPos.xz * 2.6 + vec2(0.0, 0.08)) - rwyNoise(vRwyLocalPos.xz * 2.6 - vec2(0.0, 0.08));
    float bumpGain = ${kind === 'airfield' ? '0.16' : '0.09'} * rwyNMask;
    normal = normalize(normal + vec3(nX, 0.0, nZ) * bumpGain);
  }
}`
    : ''
}`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
{
  ${
    kind === 'asphalt'
      ? `roughnessFactor = mix(roughnessFactor, 0.16, uWetness * 0.84);`
      : kind === 'apron' || kind === 'marking'
      ? `roughnessFactor = mix(roughnessFactor, 0.22, uWetness * 0.78);`
      : ''
  }
}`
      )
      .replace(
        '#include <opaque_fragment>',
        `{
  ${
    kind === 'marking'
      ? `
  // Subtle retroreflective paint response under landing & taxi lights at dusk/night
  outgoingLight += diffuseColor.rgb * (0.045 + 0.095 * uNightIntensity);
  `
      : kind === 'towerGlass'
      ? `
  outgoingLight += vec3(0.28, 0.72, 0.96) * (0.18 + uNightIntensity * 0.95);
  `
      : ''
  }
  outgoingLight += vec3(0.76, 0.86, 1.0) * (uLightningFlash * 0.18);
  float rDist = length(vViewPosition);
  float hazeNear = mix(14000.0, 4200.0, clamp(uPrecipFog, 0.0, 1.0));
  float hazeFar = mix(46000.0, 17500.0, clamp(uPrecipFog, 0.0, 1.0));
  float rLinear = smoothstep(hazeNear, hazeFar, rDist);
  float rOptical = 1.0 - exp(-max(0.0, rDist - hazeNear * 0.65) / mix(21000.0, 7500.0, clamp(uPrecipFog, 0.0, 1.0)));
  outgoingLight = mix(outgoingLight, uHazeColor, clamp(mix(rLinear, rOptical, 0.55) * 0.95, 0.0, 0.96));
}
#include <opaque_fragment>`
      );
  };
}

// Drive pulsating approach lights, edge markers, PAPI glideslope & unified weather/haze uniforms
export function updateAirportRunwayLights(
  bundles: AirportRunwayBundle[],
  elapsedSeconds: number,
  nightVisibility: number = 0.75,
  options?: RunwayLightUpdateOptions
): void {
  const clampedNight = Math.max(0.2, Math.min(1.0, nightVisibility));
  for (let i = 0; i < bundles.length; i++) {
    bundles[i].updateLights(elapsedSeconds, clampedNight, options);
  }
}

export function disposeRunwayBundles(bundles: AirportRunwayBundle[]): void {
  for (let i = 0; i < bundles.length; i++) {
    bundles[i].dispose();
  }
}

// Build 1:1 meter-scale 3D Runways, Airfield Aprons, Control Towers & Directional Approach/Edge Lighting
export function buildGlobalAirportRunwayBundles(
  airports: AirportInfo[],
  options: RunwayBuildOptions = {}
): AirportRunwayBundle[] {
  const bundles: AirportRunwayBundle[] = [];
  const sampleElev =
    options.getGroundElevationMeters ??
    ((lat: number, lon: number) => sampleProceduralTerrainElevation(lat, lon, airports));

  const surfaceUniforms: UnifiedRunwaySurfaceUniforms = {
    uHazeColor: { value: new THREE.Color('#9fd2f9') },
    uPrecipFog: { value: 0.0 },
    uWetness: { value: 0.0 },
    uSnowCover: { value: 0.0 },
    uNightIntensity: { value: 0.0 },
    uDaylightFactor: { value: 1.0 },
    uLightningFlash: { value: 0.0 },
  };

  // Shared non-light materials with unified atmospheric haze & rain/snow PBR shaders
  const airfieldTurfTex = createAirfieldTurfTexture();
  const airfieldMat = new THREE.MeshStandardMaterial({
    map: airfieldTurfTex,
    color: '#d8e6d3',
    roughness: 0.92,
    metalness: 0.04,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -0.5,
    polygonOffsetUnits: -0.5,
  });
  applyUnifiedRunwaySurfaceShader(airfieldMat, surfaceUniforms, 'airfield');

  const apronConcreteTex = createApronConcreteTexture();
  const apronMat = new THREE.MeshStandardMaterial({
    map: apronConcreteTex,
    color: '#cbd5e1',
    roughness: 0.86,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  applyUnifiedRunwaySurfaceShader(apronMat, surfaceUniforms, 'apron');

  const asphaltTex = createRunwayAsphaltTexture();
  const asphaltMat = new THREE.MeshStandardMaterial({
    map: asphaltTex,
    color: '#ffffff',
    roughness: 0.84,
    metalness: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  applyUnifiedRunwaySurfaceShader(asphaltMat, surfaceUniforms, 'asphalt');

  // Lit PBR markings (retroreflective at night instead of glowing flat white)
  const markingMat = new THREE.MeshStandardMaterial({
    color: '#f1f5f9',
    roughness: 0.62,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  applyUnifiedRunwaySurfaceShader(markingMat, surfaceUniforms, 'marking');

  const yellowLineMat = new THREE.MeshStandardMaterial({
    color: '#eab308',
    roughness: 0.60,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  applyUnifiedRunwaySurfaceShader(yellowLineMat, surfaceUniforms, 'marking');

  const buildingMat = new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.55, metalness: 0.3 });
  applyUnifiedRunwaySurfaceShader(buildingMat, surfaceUniforms, 'building');

  const fixtureHousingMat = new THREE.MeshStandardMaterial({
    color: '#334155',
    roughness: 0.65,
    metalness: 0.45,
  });

  const towerGlassMat = new THREE.MeshStandardMaterial({
    color: '#38bdf8',
    emissive: '#0c4a6e',
    roughness: 0.16,
    metalness: 0.85,
  });
  applyUnifiedRunwaySurfaceShader(towerGlassMat, surfaceUniforms, 'towerGlass');

  // Shared approach & beacon glow materials; edgeGlowMat is instanced per-airport so each airport's PAPI glideslope updates independently
  const approachGlowMat = createPulsatingRunwayLightMaterial('approach');
  const beaconGlowMat = createPulsatingRunwayLightMaterial('beacon');

  const baseGlowOrbGeo = new THREE.SphereGeometry(1, 14, 10);
  const housingGeo = new THREE.CylinderGeometry(0.18, 0.25, 0.52, 8);
  const dummy = new THREE.Object3D();

  const tmpColWhite = new THREE.Color('#fffbeb');
  const tmpColAmber = new THREE.Color('#fbbf24');
  const tmpColGreen = new THREE.Color('#22c55e');
  const tmpColRed = new THREE.Color('#ef4444');
  const tmpColBlue = new THREE.Color('#38bdf8');
  const tmpColApproachWhite = new THREE.Color('#f8fafc');
  const tmpColStrobe = new THREE.Color('#e0f2fe');

  const sharedDisposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] = [
    airfieldTurfTex,
    airfieldMat,
    apronConcreteTex,
    apronMat,
    asphaltTex,
    asphaltMat,
    markingMat,
    yellowLineMat,
    buildingMat,
    fixtureHousingMat,
    towerGlassMat,
    approachGlowMat,
    beaconGlowMat,
    baseGlowOrbGeo,
    housingGeo,
  ];
  let sharedDisposed = false;

  for (const apt of airports) {
    // Match runway center elevation directly to the real terrain elevation datum at (apt.lat, apt.lon)
    const centerGroundElev = sampleElev(apt.lat, apt.lon, apt);
    const worldCenter = latLonToVector3(apt.lat, apt.lon, centerGroundElev);
    const normal = worldCenter.clone().normalize();
    const rwyQuat = buildSurfaceHeadingQuaternion(normal, apt.runwayHeadingDeg);
    _tmpSeaCenter.copy(normal).multiplyScalar(EARTH_RADIUS);

    const groundDeltaAtXZ = (lx: number, lz: number): number => {
      const { lat, lon } = localXZToLatLon(_tmpSeaCenter, rwyQuat, lx, lz);
      const localElev = sampleElev(lat, lon, apt);
      return localElev - centerGroundElev + sphereDropY(lx, lz);
    };

    const rwyGroup = new THREE.Group();
    rwyGroup.name = `airport_${apt.icao}`;
    rwyGroup.quaternion.copy(rwyQuat);

    const perAirportDisposables: (THREE.BufferGeometry | THREE.Material)[] = [];
    const registerGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      perAirportDisposables.push(g);
      return g;
    };
    const edgeGlowMat = createPulsatingRunwayLightMaterial('edge');
    perAirportDisposables.push(edgeGlowMat);

    const rwyLength = Math.max(2200, apt.runwayLengthMeters);
    const rwyWidth = 45;
    const aimGroundYPos = groundDeltaAtXZ(0, rwyLength / 2 - 310);
    const aimGroundYNeg = groundDeltaAtXZ(0, -rwyLength / 2 + 310);

    // 1. Feathered Airfield Grass/Foundation Skirt curved flush onto surrounding terrain
    const baseWidth = 860;
    const baseLength = rwyLength + 1040;
    const baseGeo = registerGeo(new THREE.PlaneGeometry(baseWidth, baseLength, 10, 28));
    baseGeo.rotateX(-Math.PI / 2);
    curveGeometryToGround(baseGeo, 0, 0, groundDeltaAtXZ);
    const baseMesh = new THREE.Mesh(baseGeo, airfieldMat);
    baseMesh.name = 'airfield_base';
    baseMesh.position.set(0, 0.004, 0);
    baseMesh.receiveShadow = true;
    baseMesh.renderOrder = 1;
    rwyGroup.add(baseMesh);

    // 1b. Low-profile Runway Shoulder Apron curved flush onto terrain
    const shoulderGeo = registerGeo(new THREE.PlaneGeometry(66, rwyLength + 80, 4, 24));
    shoulderGeo.rotateX(-Math.PI / 2);
    curveGeometryToGround(shoulderGeo, 0, 0, groundDeltaAtXZ);
    const shoulderMesh = new THREE.Mesh(shoulderGeo, apronMat);
    shoulderMesh.position.set(0, 0.008, 0);
    shoulderMesh.receiveShadow = true;
    shoulderMesh.renderOrder = 2;
    rwyGroup.add(shoulderMesh);

    // 2. Main Asphalt Runway Strip (1:1 meters flush on ground with safe logarithmic-depth clearance)
    const rwyGeo = registerGeo(new THREE.PlaneGeometry(rwyWidth, rwyLength, 4, 24));
    rwyGeo.rotateX(-Math.PI / 2);
    curveGeometryToGround(rwyGeo, 0, 0, groundDeltaAtXZ);
    const rwyMesh = new THREE.Mesh(rwyGeo, asphaltMat);
    rwyMesh.position.set(0, 0.015, 0);
    rwyMesh.receiveShadow = true;
    rwyMesh.renderOrder = 3;
    rwyGroup.add(rwyMesh);

    // Touchdown Zone Aiming Point Blocks (300m) + ICAO Distance Bars (150m triple, 450m/600m double, 750m/900m single)
    const aimGeo = registerGeo(new THREE.PlaneGeometry(5.5, 42).rotateX(-Math.PI / 2));
    for (const endSign of [-1, 1]) {
      const aimZ = (endSign * rwyLength) / 2 - endSign * 310;
      for (const side of [-1, 1]) {
        const aimX = side * 10.5;
        const aimBlock = new THREE.Mesh(aimGeo, markingMat);
        aimBlock.position.set(aimX, 0.021 + groundDeltaAtXZ(aimX, aimZ), aimZ);
        aimBlock.renderOrder = 4;
        rwyGroup.add(aimBlock);
      }
    }

    const tdzSpecs: { distM: number; offsetsX: number[] }[] = [
      { distM: 150, offsetsX: [7.0, 10.6, 14.2] },
      { distM: 450, offsetsX: [8.4, 12.2] },
      { distM: 600, offsetsX: [8.4, 12.2] },
      { distM: 750, offsetsX: [10.3] },
      { distM: 900, offsetsX: [10.3] },
    ];
    const tdzMatrices: THREE.Matrix4[] = [];
    for (const endSign of [-1, 1]) {
      const thrZ = (endSign * rwyLength) / 2;
      for (const spec of tdzSpecs) {
        if (spec.distM > rwyLength * 0.42) continue;
        const tz = thrZ - endSign * spec.distM;
        for (const side of [-1, 1]) {
          for (const ox of spec.offsetsX) {
            const x = side * ox;
            dummy.position.set(x, 0.021 + groundDeltaAtXZ(x, tz), tz);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            tdzMatrices.push(dummy.matrix.clone());
          }
        }
      }
    }
    if (tdzMatrices.length > 0) {
      const tdzBarGeo = registerGeo(new THREE.PlaneGeometry(1.85, 22.5).rotateX(-Math.PI / 2));
      const tdzInst = new THREE.InstancedMesh(tdzBarGeo, markingMat, tdzMatrices.length);
      tdzInst.name = 'runway_tdz_bars';
      tdzInst.renderOrder = 4;
      for (let i = 0; i < tdzMatrices.length; i++) {
        tdzInst.setMatrixAt(i, tdzMatrices[i]);
      }
      tdzInst.instanceMatrix.needsUpdate = true;
      tdzInst.computeBoundingSphere();
      rwyGroup.add(tdzInst);
    }

    // Yellow Blast-Pad Overrun Chevrons beyond both thresholds (18m..90m)
    const chevronMatrices: THREE.Matrix4[] = [];
    for (const endSign of [-1, 1]) {
      const thrZ = (endSign * rwyLength) / 2;
      for (const d of [22, 46, 70]) {
        const cz = thrZ + endSign * d;
        for (const side of [-1, 1]) {
          const cx = side * 9.8;
          dummy.position.set(cx, 0.020 + groundDeltaAtXZ(cx, cz), cz);
          dummy.rotation.set(0, side * endSign * (Math.PI / 4), 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          chevronMatrices.push(dummy.matrix.clone());
        }
      }
    }
    if (chevronMatrices.length > 0) {
      const chevronGeo = registerGeo(new THREE.PlaneGeometry(1.1, 24).rotateX(-Math.PI / 2));
      const chevronInst = new THREE.InstancedMesh(chevronGeo, yellowLineMat, chevronMatrices.length);
      chevronInst.name = 'runway_blast_chevrons';
      chevronInst.renderOrder = 4;
      for (let i = 0; i < chevronMatrices.length; i++) {
        chevronInst.setMatrixAt(i, chevronMatrices[i]);
      }
      chevronInst.instanceMatrix.needsUpdate = true;
      chevronInst.computeBoundingSphere();
      rwyGroup.add(chevronInst);
    }
    dummy.rotation.set(0, 0, 0);

    // 3. Parallel Taxiway (with dark asphalt shoulder, scaled slab UVs & yellow centerline/edge striping) & Apron Ramp
    const taxiShoulderGeo = registerGeo(new THREE.PlaneGeometry(26, rwyLength * 0.92, 2, 24));
    taxiShoulderGeo.rotateX(-Math.PI / 2);
    curveGeometryToGround(taxiShoulderGeo, 110, 0, groundDeltaAtXZ);
    const taxiShoulderMesh = new THREE.Mesh(taxiShoulderGeo, asphaltMat);
    taxiShoulderMesh.position.set(110, 0.007, 0);
    taxiShoulderMesh.receiveShadow = true;
    taxiShoulderMesh.renderOrder = 1;
    rwyGroup.add(taxiShoulderMesh);

    const taxiGeo = registerGeo(new THREE.PlaneGeometry(20, rwyLength * 0.92, 2, 24));
    taxiGeo.rotateX(-Math.PI / 2);
    const taxiUv = taxiGeo.attributes.uv as THREE.BufferAttribute;
    for (let uIdx = 0; uIdx < taxiUv.count; uIdx++) {
      taxiUv.setXY(uIdx, taxiUv.getX(uIdx) * 0.25, taxiUv.getY(uIdx) * 4.5);
    }
    taxiUv.needsUpdate = true;
    curveGeometryToGround(taxiGeo, 110, 0, groundDeltaAtXZ);
    const taxiMesh = new THREE.Mesh(taxiGeo, apronMat);
    taxiMesh.position.set(110, 0.011, 0);
    taxiMesh.receiveShadow = true;
    taxiMesh.renderOrder = 2;
    rwyGroup.add(taxiMesh);

    const taxiCenterGeo = registerGeo(new THREE.PlaneGeometry(0.55, rwyLength * 0.90, 1, 24));
    taxiCenterGeo.rotateX(-Math.PI / 2);
    curveGeometryToGround(taxiCenterGeo, 110, 0, groundDeltaAtXZ);
    const taxiCenterLine = new THREE.Mesh(taxiCenterGeo, yellowLineMat);
    taxiCenterLine.position.set(110, 0.019, 0);
    taxiCenterLine.renderOrder = 4;
    rwyGroup.add(taxiCenterLine);

    for (const edgeX of [100.4, 119.6]) {
      const taxiEdgeGeo = registerGeo(new THREE.PlaneGeometry(0.32, rwyLength * 0.90, 1, 24));
      taxiEdgeGeo.rotateX(-Math.PI / 2);
      curveGeometryToGround(taxiEdgeGeo, edgeX, 0, groundDeltaAtXZ);
      const taxiEdge = new THREE.Mesh(taxiEdgeGeo, yellowLineMat);
      taxiEdge.position.set(edgeX, 0.019, 0);
      taxiEdge.renderOrder = 4;
      rwyGroup.add(taxiEdge);
    }

    const stubGeo = registerGeo(new THREE.PlaneGeometry(90, 22, 4, 1));
    stubGeo.rotateX(-Math.PI / 2);
    const stubLineGeo = registerGeo(new THREE.PlaneGeometry(85, 0.8).rotateX(-Math.PI / 2));
    const holdBarGeo = registerGeo(new THREE.PlaneGeometry(0.65, 20).rotateX(-Math.PI / 2));
    for (const zStub of [-rwyLength * 0.4, 0, rwyLength * 0.4]) {
      const stub = new THREE.Mesh(stubGeo, apronMat);
      stub.position.set(65, 0.010 + groundDeltaAtXZ(65, zStub), zStub);
      stub.receiveShadow = true;
      stub.renderOrder = 2;
      rwyGroup.add(stub);

      const centerYellow = new THREE.Mesh(stubLineGeo, yellowLineMat);
      centerYellow.position.set(65, 0.019 + groundDeltaAtXZ(65, zStub), zStub);
      centerYellow.renderOrder = 4;
      rwyGroup.add(centerYellow);

      // Runway Hold-Short Double Yellow Stop Bars across taxiway stub
      for (const hx of [34.0, 35.15]) {
        const holdBar = new THREE.Mesh(holdBarGeo, yellowLineMat);
        holdBar.position.set(hx, 0.020 + groundDeltaAtXZ(hx, zStub), zStub);
        holdBar.renderOrder = 4;
        rwyGroup.add(holdBar);
      }
    }

    // Terminal Apron Curved to Ground + Control Tower & Terminal Grounded to Terrain
    const apronGeo = registerGeo(new THREE.PlaneGeometry(240, 520, 6, 10));
    apronGeo.rotateX(-Math.PI / 2);
    curveGeometryToGround(apronGeo, 230, 0, groundDeltaAtXZ);
    const apronPad = new THREE.Mesh(apronGeo, apronMat);
    apronPad.name = 'airport_apron_pad';
    apronPad.position.set(230, 0.010, 0);
    apronPad.receiveShadow = true;
    apronPad.renderOrder = 2;
    rwyGroup.add(apronPad);

    // Multi-Part Airport Terminal Concourse, Glass Atrium, Passenger Jetbridges, Fuel Farm & Radar Dome
    const termGroundY = groundDeltaAtXZ(310, 0);
    const terminalMain = new THREE.Mesh(registerGeo(new THREE.BoxGeometry(52, 16, 260)), buildingMat);
    terminalMain.name = 'airport_terminal_main';
    terminalMain.position.set(314, 8 + termGroundY, 0);
    const terminalUpper = new THREE.Mesh(registerGeo(new THREE.BoxGeometry(34, 8, 220)), buildingMat);
    terminalUpper.position.set(320, 20 + termGroundY, 0);
    const terminalRoofCanopy = new THREE.Mesh(registerGeo(new THREE.BoxGeometry(62, 2.2, 272)), fixtureHousingMat);
    terminalRoofCanopy.position.set(310, 24.5 + termGroundY, 0);
    const terminalAtriumGlass = new THREE.Mesh(registerGeo(new THREE.BoxGeometry(3.2, 11.5, 244)), towerGlassMat);
    terminalAtriumGlass.position.set(288.2, 9.5 + termGroundY, 0);
    rwyGroup.add(terminalMain, terminalUpper, terminalRoofCanopy, terminalAtriumGlass);

    // 6 Articulated Passenger Jetbridges + Apron Parking Gate Lines
    const bridgeCorridorGeo = registerGeo(new THREE.BoxGeometry(24, 3.2, 3.6));
    const bridgeHeadGeo = registerGeo(new THREE.CylinderGeometry(2.6, 2.6, 5.2, 10));
    const standLineGeo = registerGeo(new THREE.PlaneGeometry(36, 0.55).rotateX(-Math.PI / 2));
    for (let j = 0; j < 6; j++) {
      const jz = -100 + j * 40;
      const bridgeY = groundDeltaAtXZ(276, jz);
      const bridge = new THREE.Mesh(bridgeCorridorGeo, buildingMat);
      bridge.position.set(276, 6.4 + bridgeY, jz);
      const rotunda = new THREE.Mesh(bridgeHeadGeo, towerGlassMat);
      rotunda.position.set(264, 5.2 + bridgeY, jz);
      const standLine = new THREE.Mesh(standLineGeo, yellowLineMat);
      standLine.position.set(238, 0.019 + groundDeltaAtXZ(238, jz), jz);
      standLine.renderOrder = 4;
      rwyGroup.add(bridge, rotunda, standLine);
    }

    // 4 Apron Floodlight Masts along passenger stands
    const mastPoleGeo = registerGeo(new THREE.CylinderGeometry(0.45, 0.65, 22, 8));
    const mastHeadGeo = registerGeo(new THREE.BoxGeometry(3.4, 1.4, 1.8));
    for (const mz of [-110, -36, 36, 110]) {
      const my = groundDeltaAtXZ(258, mz);
      const pole = new THREE.Mesh(mastPoleGeo, fixtureHousingMat);
      pole.position.set(258, 11 + my, mz);
      const head = new THREE.Mesh(mastHeadGeo, markingMat);
      head.position.set(258, 22.4 + my, mz);
      rwyGroup.add(pole, head);
    }

    // Airport Fuel Storage Farm (2 cylindrical white/slate tanks grounded flush)
    const fuelTankGeo = registerGeo(new THREE.CylinderGeometry(11, 11, 14, 16));
    for (const tz of [295, 328]) {
      const fy = groundDeltaAtXZ(295, tz);
      const tank = new THREE.Mesh(fuelTankGeo, buildingMat);
      tank.position.set(295, 7 + fy, tz);
      rwyGroup.add(tank);
    }

    // Control Tower (multi-tier shaft, observation cab, roof & ASR Radar Radome)
    const towerGroundY = groundDeltaAtXZ(290, -170);
    const towerBase = new THREE.Mesh(registerGeo(new THREE.BoxGeometry(22, 10, 22)), fixtureHousingMat);
    towerBase.position.set(290, 5 + towerGroundY, -170);
    const towerShaft = new THREE.Mesh(registerGeo(new THREE.CylinderGeometry(5, 7, 52, 8)), buildingMat);
    towerShaft.position.set(290, 26 + towerGroundY, -170);
    const towerCab = new THREE.Mesh(registerGeo(new THREE.CylinderGeometry(11, 7, 10, 8)), towerGlassMat);
    towerCab.position.set(290, 55 + towerGroundY, -170);
    const towerRoof = new THREE.Mesh(registerGeo(new THREE.CylinderGeometry(12, 12, 2, 8)), buildingMat);
    towerRoof.position.set(290, 61 + towerGroundY, -170);
    const radarGroundY = groundDeltaAtXZ(290, -225);
    const radarPedestal = new THREE.Mesh(registerGeo(new THREE.CylinderGeometry(3.2, 4.4, 22, 10)), buildingMat);
    radarPedestal.position.set(290, 11 + radarGroundY, -225);
    const radarRadome = new THREE.Mesh(registerGeo(new THREE.SphereGeometry(5.2, 14, 10)), markingMat);
    radarRadome.name = 'airport_radar_radome';
    radarRadome.position.set(290, 25 + radarGroundY, -225);
    rwyGroup.add(towerBase, towerShaft, towerCab, towerRoof, radarPedestal, radarRadome);

    // 4. Instanced Dashed Runway Centerline Markings + Threshold Piano Keys
    const dashCount = Math.max(0, Math.floor(rwyLength / 60) - 2);
    const keyPositionsX: number[] = [];
    for (let k = -16; k <= 16; k += 4) {
      if (Math.abs(k) >= 2) keyPositionsX.push(k);
    }
    const dashGeo = registerGeo(new THREE.PlaneGeometry(1.4, 30));
    dashGeo.rotateX(-Math.PI / 2);
    const dashInst = new THREE.InstancedMesh(dashGeo, markingMat, Math.max(1, dashCount));
    dashInst.renderOrder = 4;
    for (let idx = 0; idx < dashCount; idx++) {
      const s = idx + 1;
      const zOffset = -rwyLength / 2 + (s / (dashCount + 2)) * rwyLength;
      dummy.position.set(0, 0.021 + groundDeltaAtXZ(0, zOffset), zOffset);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      dashInst.setMatrixAt(idx, dummy.matrix);
    }
    dashInst.count = dashCount;
    dashInst.instanceMatrix.needsUpdate = true;
    dashInst.computeBoundingSphere();
    rwyGroup.add(dashInst);

    const keyGeo = registerGeo(new THREE.PlaneGeometry(2.2, 34));
    keyGeo.rotateX(-Math.PI / 2);
    const keyInst = new THREE.InstancedMesh(keyGeo, markingMat, keyPositionsX.length * 2);
    keyInst.renderOrder = 4;
    let keyIdx = 0;
    for (const endSign of [-1, 1]) {
      const thresholdZ = (endSign * rwyLength) / 2 - endSign * 30;
      for (const k of keyPositionsX) {
        dummy.position.set(k, 0.022 + groundDeltaAtXZ(k, thresholdZ), thresholdZ);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        keyInst.setMatrixAt(keyIdx++, dummy.matrix);
      }
    }
    keyInst.instanceMatrix.needsUpdate = true;
    keyInst.computeBoundingSphere();
    rwyGroup.add(keyInst);

    // 5. Edge White Stripes curved flush on terrain
    for (const side of [-1, 1]) {
      const stripeX = side * (rwyWidth / 2 - 1.5);
      const edgeStripeGeo = registerGeo(new THREE.PlaneGeometry(1.2, rwyLength - 20, 1, 24));
      edgeStripeGeo.rotateX(-Math.PI / 2);
      curveGeometryToGround(edgeStripeGeo, stripeX, 0, groundDeltaAtXZ);
      const edgeStripe = new THREE.Mesh(edgeStripeGeo, markingMat);
      edgeStripe.position.set(stripeX, 0.021, 0);
      edgeStripe.renderOrder = 4;
      rwyGroup.add(edgeStripe);
    }

    // 6. Directional Pulsating Approach Lighting System (ALSF-2 Centerline Bars + Crossbar + Sequenced Rabbit Strobes + REIL)
    const approachStations = 20; // 45m..900m at 45m intervals
    const maxApproachLights = approachStations * 2 * 6 + 32;
    const approachMatrices: THREE.Matrix4[] = [];
    const approachPhases: number[] = [];
    const approachColors: number[] = [];
    const approachDirs: number[] = [];
    const stanchionMatrices: THREE.Matrix4[] = [];

    for (const endSign of [-1, 1]) {
      const thresholdZ = (endSign * rwyLength) / 2;
      for (let s = 1; s <= approachStations; s++) {
        const distOut = s * 45; // 45m..900m past threshold
        const lz = thresholdZ + endSign * distOut;
        const groundY = groundDeltaAtXZ(0, lz);
        // Sequence phase moves inward toward threshold (1 -> 0)
        const seqPhase = 1.0 - s / approachStations;

        // Bright sequenced "rabbit" strobe beacon in center facing approaching aircraft
        dummy.position.set(0, groundY + 1.12, lz);
        dummy.scale.set(0.48, 0.42, 0.48);
        dummy.updateMatrix();
        approachMatrices.push(dummy.matrix.clone());
        approachPhases.push(seqPhase);
        approachColors.push(tmpColStrobe.r, tmpColStrobe.g, tmpColStrobe.b);
        approachDirs.push(0, 0.08, endSign, 0.86);

        // Grounded stanchion pole
        dummy.position.set(0, groundY + 0.52, lz);
        dummy.scale.set(0.9, 1.9, 0.9);
        dummy.updateMatrix();
        stanchionMatrices.push(dummy.matrix.clone());

        // 4 flanking approach crossbar lights at each station
        for (const lx of [-4.2, -2.1, 2.1, 4.2]) {
          const ly = groundDeltaAtXZ(lx, lz);
          dummy.position.set(lx, ly + 0.82, lz);
          dummy.scale.set(0.36, 0.32, 0.36);
          dummy.updateMatrix();
          approachMatrices.push(dummy.matrix.clone());
          approachPhases.push(seqPhase);
          approachColors.push(tmpColApproachWhite.r, tmpColApproachWhite.g, tmpColApproachWhite.b);
          approachDirs.push(0, 0.08, endSign, 0.82);
        }

        // Wide 300m-equivalent decision crossbar (station 7 ≈ 315m out)
        if (s === 7) {
          for (const side of [-1, 1]) {
            for (let w = 1; w <= 4; w++) {
              const lx = side * (6.5 + w * 2.8);
              const ly = groundDeltaAtXZ(lx, lz);
              dummy.position.set(lx, ly + 0.86, lz);
              dummy.scale.set(0.38, 0.34, 0.38);
              dummy.updateMatrix();
              approachMatrices.push(dummy.matrix.clone());
              approachPhases.push(seqPhase);
              approachColors.push(tmpColApproachWhite.r, tmpColApproachWhite.g, tmpColApproachWhite.b);
              approachDirs.push(0, 0.08, endSign, 0.82);
            }
          }
        }
      }

      // Wingbar / Pre-threshold red side rowettes near 90m & 135m
      for (const distOut of [90, 135]) {
        const lz = thresholdZ + endSign * distOut;
        for (const side of [-1, 1]) {
          for (let k = 0; k < 2; k++) {
            const lx = side * (16 + k * 2.4);
            const ly = groundDeltaAtXZ(lx, lz);
            dummy.position.set(lx, ly + 0.72, lz);
            dummy.scale.set(0.35, 0.31, 0.35);
            dummy.updateMatrix();
            approachMatrices.push(dummy.matrix.clone());
            approachPhases.push(0.12);
            approachColors.push(tmpColRed.r, tmpColRed.g, tmpColRed.b);
            approachDirs.push(0, 0.08, endSign, 0.84);
          }
        }
      }

      // Runway End Identifier Lights (REIL) synchronized threshold corner strobes
      for (const side of [-1, 1]) {
        const rx = side * (rwyWidth / 2 + 6.5);
        const ry = groundDeltaAtXZ(rx, thresholdZ);
        dummy.position.set(rx, ry + 0.44, thresholdZ);
        dummy.scale.set(1.1, 1.4, 1.1);
        dummy.updateMatrix();
        stanchionMatrices.push(dummy.matrix.clone());

        dummy.position.set(rx, ry + 0.96, thresholdZ);
        dummy.scale.set(0.52, 0.44, 0.52);
        dummy.updateMatrix();
        approachMatrices.push(dummy.matrix.clone());
        approachPhases.push(0.0);
        approachColors.push(tmpColStrobe.r, tmpColStrobe.g, tmpColStrobe.b);
        approachDirs.push(0, 0.08, endSign, 0.88);
      }
    }

    const approachLightGeo = registerGeo(baseGlowOrbGeo.clone());
    const approachCount = Math.min(maxApproachLights, approachMatrices.length);
    const approachLightMesh = new THREE.InstancedMesh(approachLightGeo, approachGlowMat, approachCount);
    approachLightMesh.name = 'pulsating_approach_lights';
    const appPhaseArr = new Float32Array(approachCount);
    const appColorArr = new Float32Array(approachCount * 3);
    const appDirArr = new Float32Array(approachCount * 4);
    for (let i = 0; i < approachCount; i++) {
      approachLightMesh.setMatrixAt(i, approachMatrices[i]);
      appPhaseArr[i] = approachPhases[i];
      appColorArr[i * 3] = approachColors[i * 3];
      appColorArr[i * 3 + 1] = approachColors[i * 3 + 1];
      appColorArr[i * 3 + 2] = approachColors[i * 3 + 2];
      appDirArr[i * 4] = approachDirs[i * 4];
      appDirArr[i * 4 + 1] = approachDirs[i * 4 + 1];
      appDirArr[i * 4 + 2] = approachDirs[i * 4 + 2];
      appDirArr[i * 4 + 3] = approachDirs[i * 4 + 3];
    }
    attachInstanceLightAttributes(approachLightGeo, appPhaseArr, appColorArr, appDirArr);
    approachLightMesh.instanceMatrix.needsUpdate = true;
    approachLightMesh.computeBoundingSphere();
    approachLightMesh.frustumCulled = false;
    rwyGroup.add(approachLightMesh);

    // 7. Runway Edge Markers, Dual-Direction Threshold Lights, Centerline Inset Glows & Live Glideslope PAPI Array
    const edgeMatrices: THREE.Matrix4[] = [];
    const edgePhases: number[] = [];
    const edgeColors: number[] = [];
    const edgeDirs: number[] = [];
    const edgePapiInfo: number[] = [];

    // Runway Edge Lights + Grounded Fixture Housings every 60m (amber in final 600m caution zone)
    const edgeStepM = 60;
    const edgeSteps = Math.floor(rwyLength / edgeStepM) + 1;
    for (let i = 0; i < edgeSteps; i++) {
      const lz = -rwyLength / 2 + (i / Math.max(1, edgeSteps - 1)) * rwyLength;
      const distFromNearEnd = Math.min(Math.abs(lz + rwyLength / 2), Math.abs(lz - rwyLength / 2));
      const isCautionZone = distFromNearEnd > 0.5 && distFromNearEnd <= 600;
      const edgeCol = isCautionZone ? tmpColAmber : tmpColWhite;

      for (const side of [-1, 1]) {
        const lx = side * (rwyWidth / 2 + 1.8);
        const ly = groundDeltaAtXZ(lx, lz);
        const phase = (i * 0.13 + (side > 0 ? 0.5 : 0)) % 1.0;

        // Grounded physical marker housing
        dummy.position.set(lx, ly + 0.28, lz);
        dummy.scale.set(0.95, 1.0, 0.95);
        dummy.updateMatrix();
        stanchionMatrices.push(dummy.matrix.clone());

        // Additive bi-directional glowing edge marker lens elevated cleanly above ground
        dummy.position.set(lx, ly + 0.62, lz);
        dummy.scale.set(0.34, 0.30, 0.34);
        dummy.updateMatrix();
        edgeMatrices.push(dummy.matrix.clone());
        edgePhases.push(phase);
        edgeColors.push(edgeCol.r, edgeCol.g, edgeCol.b);
        edgeDirs.push(0, 0.05, 1, 0.45);
        edgePapiInfo.push(-1, 0);
      }
    }

    // Threshold Lights: Green beam faces approaching aircraft (+endSign), Red overrun beam faces departing aircraft (-endSign)
    for (const endSign of [-1, 1]) {
      const tz = (endSign * rwyLength) / 2;
      for (let l = -20; l <= 20; l += 5) {
        const ly = groundDeltaAtXZ(l, tz);
        const phase = ((l + 20) / 40) * 0.5;

        // Green arrival threshold face
        dummy.position.set(l, ly + 0.54, tz);
        dummy.scale.set(0.36, 0.28, 0.36);
        dummy.updateMatrix();
        edgeMatrices.push(dummy.matrix.clone());
        edgePhases.push(phase);
        edgeColors.push(tmpColGreen.r, tmpColGreen.g, tmpColGreen.b);
        edgeDirs.push(0, 0.06, endSign, 0.88);
        edgePapiInfo.push(-1, 0);

        // Red departure overrun face
        dummy.position.set(l, ly + 0.54, tz);
        dummy.scale.set(0.34, 0.26, 0.34);
        dummy.updateMatrix();
        edgeMatrices.push(dummy.matrix.clone());
        edgePhases.push(phase);
        edgeColors.push(tmpColRed.r, tmpColRed.g, tmpColRed.b);
        edgeDirs.push(0, 0.06, -endSign, 0.88);
        edgePapiInfo.push(-1, 0);
      }

      // 4-light PAPI box array grounded on pilot's left side (-endSign * X) at aiming point (310m)
      // p=0 is closest to runway edge (3.5°), p=3 is outer-left (2.5°)
      const aimZ = tz - endSign * 310;
      const papiThresholdsInnerToOuter = [3.5, 3.2, 2.8, 2.5];
      for (let p = 0; p < 4; p++) {
        const px = -endSign * (rwyWidth / 2 + 12 + p * 4.5);
        const py = groundDeltaAtXZ(px, aimZ);
        const pCol = p < 2 ? tmpColRed : tmpColWhite;

        dummy.position.set(px, py + 0.32, aimZ);
        dummy.scale.set(2.1, 0.9, 2.1);
        dummy.updateMatrix();
        stanchionMatrices.push(dummy.matrix.clone());

        dummy.position.set(px, py + 0.78, aimZ);
        dummy.scale.set(0.42, 0.34, 0.42);
        dummy.updateMatrix();
        edgeMatrices.push(dummy.matrix.clone());
        edgePhases.push(p * 0.15);
        edgeColors.push(pCol.r, pCol.g, pCol.b);
        edgeDirs.push(0, 0.055, endSign, 0.90);
        edgePapiInfo.push(papiThresholdsInnerToOuter[p], endSign);
      }
    }

    // Touchdown Centerline Inset Lights every 90m (bi-directional)
    const clSteps = Math.floor(rwyLength / 90) - 1;
    for (let i = 1; i <= clSteps; i++) {
      const lz = -rwyLength / 2 + (i / (clSteps + 1)) * rwyLength;
      const ly = groundDeltaAtXZ(0, lz);
      dummy.position.set(0, ly + 0.035, lz);
      dummy.scale.set(0.28, 0.12, 0.28);
      dummy.updateMatrix();
      edgeMatrices.push(dummy.matrix.clone());
      edgePhases.push((i * 0.09) % 1.0);
      edgeColors.push(tmpColWhite.r, tmpColWhite.g, tmpColWhite.b);
      edgeDirs.push(0, 0.04, 1, 0.40);
      edgePapiInfo.push(-1, 0);
    }

    // Parallel East Taxiway Blue Edge Lights (#38bdf8) every 75m
    const taxiLightCount = Math.floor((rwyLength * 0.88) / 75);
    for (let i = 0; i <= taxiLightCount; i++) {
      const lz = -(rwyLength * 0.44) + (i / Math.max(1, taxiLightCount)) * (rwyLength * 0.88);
      for (const side of [-1, 1]) {
        const lx = 110 + side * 11.8;
        const ly = groundDeltaAtXZ(lx, lz);
        dummy.position.set(lx, ly + 0.24, lz);
        dummy.scale.set(0.75, 0.85, 0.75);
        dummy.updateMatrix();
        stanchionMatrices.push(dummy.matrix.clone());

        dummy.position.set(lx, ly + 0.50, lz);
        dummy.scale.set(0.26, 0.24, 0.26);
        dummy.updateMatrix();
        edgeMatrices.push(dummy.matrix.clone());
        edgePhases.push((i * 0.17 + (side > 0 ? 0.3 : 0)) % 1.0);
        edgeColors.push(tmpColBlue.r, tmpColBlue.g, tmpColBlue.b);
        edgeDirs.push(0, 0.2, 0, 0.0);
        edgePapiInfo.push(-1, 0);
      }
    }

    const edgeMarkerGeo = registerGeo(baseGlowOrbGeo.clone());
    const edgeCount = edgeMatrices.length;
    const edgeMarkerMesh = new THREE.InstancedMesh(edgeMarkerGeo, edgeGlowMat, edgeCount);
    edgeMarkerMesh.name = 'runway_edge_markers';
    const edgePhaseArr = new Float32Array(edgeCount);
    const edgeColorArr = new Float32Array(edgeCount * 3);
    const edgeDirArr = new Float32Array(edgeCount * 4);
    const edgePapiArr = new Float32Array(edgeCount * 2);
    for (let i = 0; i < edgeCount; i++) {
      edgeMarkerMesh.setMatrixAt(i, edgeMatrices[i]);
      edgePhaseArr[i] = edgePhases[i];
      edgeColorArr[i * 3] = edgeColors[i * 3];
      edgeColorArr[i * 3 + 1] = edgeColors[i * 3 + 1];
      edgeColorArr[i * 3 + 2] = edgeColors[i * 3 + 2];
      edgeDirArr[i * 4] = edgeDirs[i * 4];
      edgeDirArr[i * 4 + 1] = edgeDirs[i * 4 + 1];
      edgeDirArr[i * 4 + 2] = edgeDirs[i * 4 + 2];
      edgeDirArr[i * 4 + 3] = edgeDirs[i * 4 + 3];
      edgePapiArr[i * 2] = edgePapiInfo[i * 2];
      edgePapiArr[i * 2 + 1] = edgePapiInfo[i * 2 + 1];
    }
    attachInstanceLightAttributes(edgeMarkerGeo, edgePhaseArr, edgeColorArr, edgeDirArr, edgePapiArr);
    edgeMarkerMesh.instanceMatrix.needsUpdate = true;
    edgeMarkerMesh.computeBoundingSphere();
    edgeMarkerMesh.frustumCulled = false;
    rwyGroup.add(edgeMarkerMesh);

    // Physical grounded stanchions & marker housings (1 draw call)
    if (stanchionMatrices.length > 0) {
      const stanchionInst = new THREE.InstancedMesh(housingGeo, fixtureHousingMat, stanchionMatrices.length);
      stanchionInst.name = 'runway_light_housings';
      for (let i = 0; i < stanchionMatrices.length; i++) {
        stanchionInst.setMatrixAt(i, stanchionMatrices[i]);
      }
      stanchionInst.instanceMatrix.needsUpdate = true;
      stanchionInst.computeBoundingSphere();
      rwyGroup.add(stanchionInst);
    }

    // Pulsating Red Control Tower Obstruction Beacon (AdditiveBlending)
    const beaconGeo = registerGeo(baseGlowOrbGeo.clone());
    const beaconInst = new THREE.InstancedMesh(beaconGeo, beaconGlowMat, 1);
    beaconInst.name = 'tower_beacon_light';
    dummy.position.set(290, 64.5 + towerGroundY, -170);
    dummy.scale.set(0.95, 0.95, 0.95);
    dummy.updateMatrix();
    beaconInst.setMatrixAt(0, dummy.matrix);
    attachInstanceLightAttributes(
      beaconGeo,
      new Float32Array([0.0]),
      new Float32Array([tmpColRed.r, tmpColRed.g, tmpColRed.b]),
      new Float32Array([0, 0, 0, 0]),
      new Float32Array([-1, 0])
    );
    beaconInst.instanceMatrix.needsUpdate = true;
    beaconInst.computeBoundingSphere();
    rwyGroup.add(beaconInst);

    const bundle: AirportRunwayBundle = {
      airport: apt,
      groundElevationMeters: centerGroundElev,
      runwayLengthMeters: rwyLength,
      aimGroundYPos,
      aimGroundYNeg,
      worldCenter,
      group: rwyGroup,
      approachLightMesh,
      edgeMarkerMesh,
      updateLights: (
        elapsedSeconds: number,
        nightVisibility: number = 0.75,
        lightOpts?: RunwayLightUpdateOptions
      ) => {
        const nightVal = Math.max(0.2, Math.min(1.0, nightVisibility));
        const fogBoost = Math.max(0, Math.min(1, lightOpts?.fogBoost ?? 0));

        approachGlowMat.uniforms.uTime.value = elapsedSeconds;
        approachGlowMat.uniforms.uNightMix.value = nightVal;
        approachGlowMat.uniforms.uFogBoost.value = fogBoost;

        edgeGlowMat.uniforms.uTime.value = elapsedSeconds;
        edgeGlowMat.uniforms.uNightMix.value = nightVal;
        edgeGlowMat.uniforms.uFogBoost.value = fogBoost;

        beaconGlowMat.uniforms.uTime.value = elapsedSeconds;
        beaconGlowMat.uniforms.uNightMix.value = nightVal;
        beaconGlowMat.uniforms.uFogBoost.value = fogBoost;

        if (lightOpts) {
          if (lightOpts.hazeColorHex) {
            surfaceUniforms.uHazeColor.value.set(lightOpts.hazeColorHex);
          }
          if (lightOpts.wetness !== undefined) {
            surfaceUniforms.uWetness.value = Math.max(0, Math.min(1, lightOpts.wetness));
          }
          if (lightOpts.snowCover !== undefined) {
            surfaceUniforms.uSnowCover.value = Math.max(0, Math.min(1, lightOpts.snowCover));
          }
          if (lightOpts.daylightFactor !== undefined) {
            const df = Math.max(0.05, Math.min(1, lightOpts.daylightFactor));
            surfaceUniforms.uDaylightFactor.value = df;
            surfaceUniforms.uNightIntensity.value = Math.max(0, Math.min(1, 1 - df));
          }
          if (lightOpts.lightningFlash !== undefined) {
            surfaceUniforms.uLightningFlash.value = Math.max(0, Math.min(1, lightOpts.lightningFlash));
          }
          surfaceUniforms.uPrecipFog.value = fogBoost;

          if (lightOpts.aircraftWorldPos && rwyGroup.visible) {
            const glide = computeRunwayGlideAngleDeg(lightOpts.aircraftWorldPos, bundle);
            if (glide.endSign === 1) {
              edgeGlowMat.uniforms.uPapiGlideDegPos.value = glide.glideAngleDeg;
            } else {
              edgeGlowMat.uniforms.uPapiGlideDegNeg.value = glide.glideAngleDeg;
            }
          }
        }
      },
      dispose: () => {
        for (let i = 0; i < perAirportDisposables.length; i++) {
          perAirportDisposables[i].dispose();
        }
        if (!sharedDisposed) {
          sharedDisposed = true;
          for (let i = 0; i < sharedDisposables.length; i++) {
            sharedDisposables[i].dispose();
          }
        }
      },
    };

    bundles.push(bundle);
  }

  return bundles;
}

