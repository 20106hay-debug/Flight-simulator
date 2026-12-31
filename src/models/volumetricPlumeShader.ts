import * as THREE from 'three';

export interface VolumetricPlumeParams {
  /** Normalized throttle 0..1 */
  throttle: number;
  /** Flight Mach number */
  mach: number;
  /** Altitude in meters */
  altitudeMeters: number;
  /** Relative air density (1.0 at sea level) */
  airDensityRatio: number;
  /** Afterburner onset factor 0..1 */
  abFactor: number;
  /** Shock diamond visual spacing frequency (cycles along plume) */
  diamondFreq: number;
  /** Shock diamond node sharpness/intensity (softens in near-vacuum) */
  diamondIntensity: number;
  /** Radial expansion factor under lower ambient pressure */
  expansionScale: number;
  /** Overall plume opacity envelope */
  opacity: number;
}

/**
 * Pure helper computing physical volumetric plume parameters from throttle, Mach,
 * altitude, and ambient air density. Used by the GLSL afterburner shader and unit tests.
 */
export function computeVolumetricPlumeParams(
  throttle: number,
  mach: number,
  altitudeMeters: number,
  airDensityRatio: number
): VolumetricPlumeParams {
  const thr = Math.max(0, Math.min(1, Number.isFinite(throttle) ? throttle : 0));
  const m = Math.max(0, Number.isFinite(mach) ? mach : 0);
  const alt = Math.max(0, Number.isFinite(altitudeMeters) ? altitudeMeters : 0);
  const rho = Number.isFinite(airDensityRatio) ? Math.max(0, airDensityRatio) : 1.0;

  const abFactor = Math.max(0, Math.min(1, (thr - 0.72) / 0.28));
  const altVacuum = Math.max(0, Math.min(1, (alt - 14000) / 36000));
  const rhoVacuum = Math.max(0, Math.min(1, 1 - Math.sqrt(Math.min(1, rho / 0.16))));
  const vacuum = Math.max(altVacuum, rhoVacuum);

  // Under-expanded plumes widen & lengthen shock diamond cells as ambient pressure drops
  const expansionScale = 1.0 + vacuum * 0.42;
  const diamondFreq = Math.max(2.6, 5.4 - vacuum * 2.1 - Math.min(0.9, m * 0.22));
  const diamondIntensity = abFactor * (1.0 - vacuum * 0.48) * (0.72 + Math.min(0.35, m * 0.18));
  const opacity = Math.min(0.98, 0.16 + thr * 0.34 + abFactor * 0.48) * (1.0 - vacuum * 0.14);

  return {
    throttle: thr,
    mach: m,
    altitudeMeters: alt,
    airDensityRatio: rho,
    abFactor,
    diamondFreq,
    diamondIntensity,
    expansionScale,
    opacity,
  };
}

const PLUME_VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying float vAlong;

  void main() {
    vUv = uv;
    // BuildVolumetricPlumeConeGeometry maps UV.y = 0 at exit nozzle -> 1 at tip
    vAlong = clamp(uv.y, 0.0, 1.0);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
    #include <logdepthbuf_vertex>
  }
`;

const PLUME_FRAG = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>

  uniform float uTime;
  uniform float uThrottle;
  uniform float uAbFactor;
  uniform float uDiamondFreq;
  uniform float uDiamondIntensity;
  uniform float uOpacity;
  uniform float uLayer; // 0.0 = outer amber/orange sheath, 1.0 = inner blue-white core + Mach diamonds
  uniform vec3 uCoreColor;
  uniform vec3 uMidColor;
  uniform vec3 uOuterColor;
  uniform vec3 uDiamondColor;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying float vAlong;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  void main() {
    #include <logdepthbuf_fragment>

    vec3 N = normalize(vNormalView);
    vec3 V = normalize(vViewPos);
    float ndotv = abs(dot(N, V));

    // Soft Fresnel radial volume falloff (eliminates hard cone silhouette edges)
    float edgeSoft = pow(ndotv, uLayer > 0.5 ? 1.85 : 1.45);
    float rootFade = smoothstep(0.0, 0.06, vAlong);
    float tailFade = pow(max(0.0, 1.0 - vAlong), uLayer > 0.5 ? 1.65 : 1.25);

    // High-velocity turbulent advection streaming rearward
    float scroll = uTime * (uLayer > 0.5 ? 24.0 : 18.0);
    float n1 = noise2(vec2(vUv.x * 7.0, vAlong * 8.0 - scroll));
    float n2 = noise2(vec2(vUv.x * 13.0 + 2.3, vAlong * 15.0 - scroll * 1.45));
    float turb = 0.72 + 0.36 * (n1 * 0.65 + n2 * 0.35);

    // Standing Mach shock-diamond compression wave pattern along the plume axis
    float wavePhase = vAlong * uDiamondFreq * 6.2831853;
    float pulse = 0.88 + 0.12 * sin(uTime * 54.0 - vAlong * 14.0);
    float shockWave = pow(max(0.0, cos(wavePhase - 0.65)), 7.5);
    float shockEnvelope = smoothstep(0.02, 0.11, vAlong) * pow(max(0.0, 1.0 - vAlong), 1.05);
    // Brightest along the supersonic core centerline (high ndotv)
    float diamondCenter = pow(ndotv, 1.85);
    float machDiamonds = shockWave * shockEnvelope * diamondCenter * uDiamondIntensity * pulse;
    // Cool blue-white core throat near nozzle exit before burning amber-orange downstream
    float throatCool = smoothstep(0.42, 0.0, vAlong) * pow(ndotv, 1.5);

    vec3 color;
    float alpha;

    if (uLayer > 0.5) {
      // Inner core: electric blue-white throat -> pulsing Mach shock diamond nodes -> warm amber tip
      vec3 baseGrad = mix(uCoreColor, uMidColor, smoothstep(0.28, 0.90, vAlong));
      vec3 throatTint = vec3(0.75, 0.90, 1.0) * throatCool * 0.65;
      color = baseGrad * (0.72 + 0.36 * turb) + throatTint + mix(vec3(0.82, 0.94, 1.0), uDiamondColor, vAlong) * machDiamonds * 3.8;
      alpha = edgeSoft * rootFade * tailFade * turb * uOpacity * 0.62;
      alpha += machDiamonds * 0.95;
    } else {
      // Outer sheath: amber/orange feathered plume with subtle warm shock glow halos
      vec3 outerGrad = mix(uMidColor, uOuterColor, smoothstep(0.18, 0.92, vAlong));
      color = outerGrad * (0.68 + 0.28 * turb) + uDiamondColor * machDiamonds * 0.95;
      alpha = edgeSoft * rootFade * tailFade * (0.72 + 0.22 * n1) * uOpacity * 0.58;
      alpha += machDiamonds * 0.28;
    }

    alpha = clamp(alpha, 0.0, 1.0);
    if (alpha < 0.004) discard;

    gl_FragColor = vec4(color * (0.65 + 0.62 * uAbFactor + 0.22 * uThrottle), alpha);
  }
`;

export interface VolumetricPlumeShaderOptions {
  layer: 'outer' | 'inner';
  isHypersonic?: boolean;
  primaryColorHex?: string;
  diamondColorHex?: string;
}

/**
 * Creates a custom GLSL volumetric afterburner & Mach shock-diamond ShaderMaterial.
 * Uses CustomBlending matching the app's alpha-safe exhaust pipeline and preserves logdepthbuf.
 */
export function createVolumetricPlumeMaterial(
  options: VolumetricPlumeShaderOptions
): THREE.ShaderMaterial {
  const isHypersonic = Boolean(options.isHypersonic);
  const coreHex = isHypersonic ? '#f0f9ff' : '#e0f2fe';
  const midHex = options.primaryColorHex ?? (isHypersonic ? '#38bdf8' : '#fb923c');
  const outerHex = isHypersonic ? '#0284c7' : '#c2410c';
  const diamondHex = options.diamondColorHex ?? (isHypersonic ? '#e0f2fe' : '#fef08a');

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uThrottle: { value: 0.7 },
      uAbFactor: { value: 0.0 },
      uDiamondFreq: { value: 4.8 },
      uDiamondIntensity: { value: 0.0 },
      uOpacity: { value: 0.6 },
      uLayer: { value: options.layer === 'inner' ? 1.0 : 0.0 },
      uCoreColor: { value: new THREE.Color(coreHex) },
      uMidColor: { value: new THREE.Color(midHex) },
      uOuterColor: { value: new THREE.Color(outerHex) },
      uDiamondColor: { value: new THREE.Color(diamondHex) },
    },
    vertexShader: PLUME_VERT,
    fragmentShader: PLUME_FRAG,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneFactor,
    blendEquationAlpha: THREE.AddEquation,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });

  return mat;
}
