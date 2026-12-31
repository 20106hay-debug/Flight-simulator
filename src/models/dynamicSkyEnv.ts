import * as THREE from 'three';

export type SkyEnvQualityTier = 'LOW' | 'MED' | 'HIGH';

export interface SkyEnvParams {
  sunDir: { x: number; y: number; z: number };
  daylightFactor: number;
  altitudeMeters: number;
  cloudCoverage: number;
  isOverOcean?: boolean;
  qualityLevel: SkyEnvQualityTier;
  isSoftwareGl?: boolean;
}

export interface SkyEnvSnapshot {
  sunX: number;
  sunY: number;
  sunZ: number;
  daylightFactor: number;
  altitudeMeters: number;
  cloudCoverage: number;
  isOverOcean: boolean;
  qualityLevel: SkyEnvQualityTier;
}

export interface SkyEnvPalette {
  zenithHex: string;
  horizonHex: string;
  groundHex: string;
  sunHex: string;
  sunIntensity: number;
  cloudTintHex: string;
  cloudOpacity: number;
}

/**
 * Pure helper: determines whether the PMREM atmospheric environment map must be rebuilt.
 * Throttles GPU cost by triggering only on meaningful sun angle (> ~4.5°), altitude (> 4.5 km),
 * daylight/cloud/surface transitions, or quality tier changes.
 */
export function shouldRebuildSkyEnv(
  prev: SkyEnvSnapshot | null,
  next: SkyEnvParams
): boolean {
  if (!prev) return true;
  if (prev.qualityLevel !== next.qualityLevel) return true;
  if (prev.isOverOcean !== Boolean(next.isOverOcean)) return true;

  const pLen = Math.hypot(prev.sunX, prev.sunY, prev.sunZ) || 1;
  const nLen = Math.hypot(next.sunDir.x, next.sunDir.y, next.sunDir.z) || 1;
  const dot =
    (prev.sunX / pLen) * (next.sunDir.x / nLen) +
    (prev.sunY / pLen) * (next.sunDir.y / nLen) +
    (prev.sunZ / pLen) * (next.sunDir.z / nLen);
  // cos(4.5°) ≈ 0.9969
  if (dot < 0.9969) return true;

  if (Math.abs(prev.daylightFactor - next.daylightFactor) > 0.08) return true;
  if (Math.abs(prev.cloudCoverage - next.cloudCoverage) > 0.14) return true;
  if (Math.abs(prev.altitudeMeters - next.altitudeMeters) > 4500) return true;

  return false;
}

/**
 * Pure helper: derives HDR sky zenith/horizon/ground bounce colors from sun elevation,
 * daylight factor, altitude (blue → deep stratospheric navy), weather overcast, and surface type.
 */
export function computeSkyEnvPalette(params: SkyEnvParams): SkyEnvPalette {
  const day = THREE.MathUtils.clamp(params.daylightFactor, 0, 1);
  const alt = THREE.MathUtils.clamp(params.altitudeMeters / 36000, 0, 1);
  const clouds = THREE.MathUtils.clamp(params.cloudCoverage, 0, 1);
  const sLen = Math.hypot(params.sunDir.x, params.sunDir.y, params.sunDir.z) || 1;
  const sunElev = THREE.MathUtils.clamp(params.sunDir.y / sLen, -0.4, 1);
  const sunsetBand = THREE.MathUtils.clamp(1 - Math.abs(sunElev - 0.12) / 0.24, 0, 1) * (0.35 + day * 0.65);

  const cZenithDay = new THREE.Color('#1d4ed8');
  const cZenithHigh = new THREE.Color('#07122b');
  const cZenithSunset = new THREE.Color('#1e2952');
  const cZenithNight = new THREE.Color('#040914');

  const zenith = cZenithNight
    .clone()
    .lerp(cZenithDay, Math.pow(day, 0.72))
    .lerp(cZenithSunset, sunsetBand * 0.55)
    .lerp(cZenithHigh, alt * 0.85);
  if (clouds > 0.1 && day > 0.1) {
    zenith.lerp(new THREE.Color('#64748b'), clouds * 0.42 * day);
  }

  const cHorizDay = new THREE.Color('#c7e6ff');
  const cHorizSunset = new THREE.Color('#fb923c');
  const cHorizNight = new THREE.Color('#0f1d33');
  const horizon = cHorizNight
    .clone()
    .lerp(cHorizDay, Math.pow(day, 0.65))
    .lerp(cHorizSunset, sunsetBand * 0.82);
  if (clouds > 0.1 && day > 0.1) {
    horizon.lerp(new THREE.Color('#cbd5e1'), clouds * 0.45 * day);
  }

  const cGroundLand = new THREE.Color(day > 0.25 ? '#475569' : '#0f172a');
  const cGroundOcean = new THREE.Color(day > 0.25 ? '#1e3a5f' : '#081526');
  const ground = (params.isOverOcean ? cGroundOcean : cGroundLand)
    .clone()
    .lerp(new THREE.Color('#7c3f26'), sunsetBand * 0.28);

  const sunColor = new THREE.Color('#fff9eb').lerp(new THREE.Color('#ff8c3a'), sunsetBand * 0.85);
  const sunIntensity =
    (0.35 + day * 3.8 + sunsetBand * 1.1) * (1.0 - clouds * 0.55) * (1.0 + alt * 0.45);

  const cloudTint = new THREE.Color(day > 0.2 ? '#f8fafc' : '#1e293b').lerp(
    new THREE.Color('#fed7aa'),
    sunsetBand * 0.65
  );

  return {
    zenithHex: `#${zenith.getHexString()}`,
    horizonHex: `#${horizon.getHexString()}`,
    groundHex: `#${ground.getHexString()}`,
    sunHex: `#${sunColor.getHexString()}`,
    sunIntensity,
    cloudTintHex: `#${cloudTint.getHexString()}`,
    cloudOpacity: Math.min(0.85, 0.12 + clouds * 0.72),
  };
}

const SKY_ENV_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_ENV_FRAG = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunIntensity;
  uniform vec3 uCloudTint;
  uniform float uCloudOpacity;
  uniform float uDaylight;
  varying vec3 vDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  void main() {
    vec3 dir = normalize(vDir);
    float h = dir.y;

    // Sky hemisphere gradient vs ground/ocean bounce hemisphere
    float skyCurve = pow(max(0.0, h), 0.58);
    vec3 col = h >= 0.0
      ? mix(uHorizon, uZenith, skyCurve)
      : mix(uHorizon * 0.82, uGround, pow(max(0.0, -h), 0.45));

    // Soft bright atmospheric horizon rim (gives metallic jets crisp horizon reflection line)
    float horizGlow = exp(-abs(h) * 14.0) * (0.28 + 0.55 * uDaylight);
    col += mix(uHorizon, uSunColor, 0.25) * horizGlow * 0.55;

    // Procedural mid-altitude cloud band for realistic canopy & Have Glass V specular breakup
    if (h > 0.04) {
      vec2 cuv = dir.xz / max(0.18, h + 0.14);
      float c = vnoise(cuv * 2.2) * 0.6 + vnoise(cuv * 5.4 + 3.1) * 0.4;
      float band = smoothstep(0.42, 0.82, c) * smoothstep(0.04, 0.24, h) * smoothstep(0.95, 0.35, h);
      col = mix(col, uCloudTint * (0.85 + uDaylight * 0.65), band * uCloudOpacity);
    }

    // HDR sun highlight disc + Mie aureole
    float sDot = max(0.0, dot(dir, normalize(uSunDir)));
    float sunHalo = pow(sDot, 14.0) * 0.65 + pow(sDot, 96.0) * 1.4;
    float sunDisc = smoothstep(0.9965, 0.9992, sDot) * 4.5;
    col += uSunColor * (sunHalo + sunDisc) * uSunIntensity * 0.55;

    gl_FragColor = vec4(col, 1.0);
  }
`;

/**
 * Dynamic atmospheric HDR PMREM environment controller.
 * Replaces static indoor RoomEnvironment so aircraft metal, Have Glass V, and gold-ITO canopy
 * reflect the actual sky zenith, horizon band, glowing sun disc, clouds, and ground/sea bounce.
 */
export class DynamicSkyEnvController {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly targetScene: THREE.Scene;
  private pmrem: THREE.PMREMGenerator;
  private envScene: THREE.Scene;
  private domeGeo: THREE.SphereGeometry;
  private domeMat: THREE.ShaderMaterial;
  private domeMesh: THREE.Mesh;
  private currentRT: THREE.WebGLRenderTarget | null = null;
  private lastSnapshot: SkyEnvSnapshot | null = null;
  private lastUpdateMs = 0;
  private disposed = false;

  constructor(renderer: THREE.WebGLRenderer, targetScene: THREE.Scene) {
    this.renderer = renderer;
    this.targetScene = targetScene;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();

    this.envScene = new THREE.Scene();
    this.domeGeo = new THREE.SphereGeometry(24, 32, 16);
    this.domeMat = new THREE.ShaderMaterial({
      vertexShader: SKY_ENV_VERT,
      fragmentShader: SKY_ENV_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uZenith: { value: new THREE.Color('#1d4ed8') },
        uHorizon: { value: new THREE.Color('#c7e6ff') },
        uGround: { value: new THREE.Color('#334155') },
        uSunDir: { value: new THREE.Vector3(0.45, 0.65, 0.35).normalize() },
        uSunColor: { value: new THREE.Color('#fff9eb') },
        uSunIntensity: { value: 3.6 },
        uCloudTint: { value: new THREE.Color('#f8fafc') },
        uCloudOpacity: { value: 0.35 },
        uDaylight: { value: 1.0 },
      },
    });
    this.domeMesh = new THREE.Mesh(this.domeGeo, this.domeMat);
    this.envScene.add(this.domeMesh);
  }

  public update(params: SkyEnvParams, force = false): boolean {
    if (this.disposed) return false;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    // Rate-limit rebuilds to keep frame times flat during fast time-of-day transitions
    if (!force && this.lastSnapshot && now - this.lastUpdateMs < 450) {
      return false;
    }
    if (!force && !shouldRebuildSkyEnv(this.lastSnapshot, params)) {
      return false;
    }

    const palette = computeSkyEnvPalette(params);
    const u = this.domeMat.uniforms;
    u.uZenith.value.set(palette.zenithHex);
    u.uHorizon.value.set(palette.horizonHex);
    u.uGround.value.set(palette.groundHex);
    u.uSunDir.value.set(params.sunDir.x, params.sunDir.y, params.sunDir.z).normalize();
    u.uSunColor.value.set(palette.sunHex);
    u.uSunIntensity.value = palette.sunIntensity;
    u.uCloudTint.value.set(palette.cloudTintHex);
    u.uCloudOpacity.value = palette.cloudOpacity;
    u.uDaylight.value = THREE.MathUtils.clamp(params.daylightFactor, 0, 1);

    // Lower blur sigma on HIGH keeps crisp sun/horizon specular glints on gold-ITO canopies
    const isLow = params.qualityLevel === 'LOW' || Boolean(params.isSoftwareGl);
    const blurSigma = isLow ? 0.055 : params.qualityLevel === 'MED' ? 0.025 : 0.012;

    try {
      const nextRT = this.pmrem.fromScene(this.envScene, blurSigma, 0.5, 60);
      const prevRT = this.currentRT;
      this.currentRT = nextRT;
      this.targetScene.environment = nextRT.texture;
      if (prevRT) {
        prevRT.dispose();
      }
      this.lastSnapshot = {
        sunX: params.sunDir.x,
        sunY: params.sunDir.y,
        sunZ: params.sunDir.z,
        daylightFactor: params.daylightFactor,
        altitudeMeters: params.altitudeMeters,
        cloudCoverage: params.cloudCoverage,
        isOverOcean: Boolean(params.isOverOcean),
        qualityLevel: params.qualityLevel,
      };
      this.lastUpdateMs = now;
      return true;
    } catch {
      return false;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.currentRT) {
      if (this.targetScene.environment === this.currentRT.texture) {
        this.targetScene.environment = null;
      }
      this.currentRT.dispose();
      this.currentRT = null;
    }
    this.domeGeo.dispose();
    this.domeMat.dispose();
    this.pmrem.dispose();
  }
}
