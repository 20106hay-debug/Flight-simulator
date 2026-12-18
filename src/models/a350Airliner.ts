import * as THREE from 'three';
import { AircraftConfig } from '../types/flight';
import { computeGearTireDropProfile, getAircraftProfile } from '../data/aircraftConfigs';
import {
  AircraftMeshBundle,
  CockpitUpdateParams,
  createAircraftGroundShadow,
  createAircraftExternalLightsSystem,
  createHeadlessTextureFallback,
  createHeatDistortionMaterial,
  computeGearDoorOpenFraction,
  computeHeatDistortionIntensity,
  computeSequentialGearDoorFraction,
  createCockpitCanopyOpticsMaterial,
  createHudCombinerSheenMaterial,
  createInstrumentGlassCoverMaterial,
  getAircraftSurfacePbrMaps,
  getCanopyMicroScratchTexture,
  getTitaniumHeatTintTexture,
  getTireTreadTexture,
} from './jetShared';
import {
  configureSurfaceTexture,
  createA350LiveryTextureHiRes,
  getCockpitPbrMaps,
  normalizeExtrudeWingUvs,
} from './aircraftMaterials';

function smoothstep01(v: number): number {
  const c = v < 0 ? 0 : v > 1 ? 1 : v;
  return c * c * (3 - 2 * c);
}

export interface A350FuselageStation {
  z: number;
  rx: number;
  ry: number;
  cy: number;
}

/**
 * Multi-station widebody loft profile for the Airbus A350-900 XWB (66.8m length, 5.96m cabin diameter).
 * Drooped streamlined nose transitions smoothly through the 6-pane flight-deck windshield into the cylindrical cabin.
 */
export const A350_FUSELAGE_STATIONS: ReadonlyArray<A350FuselageStation> = [
  { z: -33.4, rx: 0.05, ry: 0.05, cy: -0.92 },
  { z: -33.15, rx: 0.36, ry: 0.32, cy: -0.88 },
  { z: -32.75, rx: 0.78, ry: 0.64, cy: -0.80 },
  { z: -32.15, rx: 1.24, ry: 0.98, cy: -0.68 },
  { z: -31.35, rx: 1.72, ry: 1.34, cy: -0.54 },
  { z: -30.55, rx: 2.08, ry: 1.64, cy: -0.42 },
  { z: -29.65, rx: 2.40, ry: 1.98, cy: -0.30 },
  { z: -28.60, rx: 2.68, ry: 2.34, cy: -0.18 },
  { z: -27.20, rx: 2.88, ry: 2.68, cy: -0.08 },
  { z: -25.20, rx: 2.96, ry: 2.91, cy: -0.01 },
  { z: -22.20, rx: 2.98, ry: 2.98, cy: 0.0 },
  { z: -12.0, rx: 2.98, ry: 2.98, cy: 0.0 },
  { z: 6.0, rx: 2.98, ry: 2.98, cy: 0.0 },
  { z: 13.5, rx: 2.95, ry: 2.95, cy: 0.03 },
  { z: 19.5, rx: 2.68, ry: 2.66, cy: 0.28 },
  { z: 24.8, rx: 2.06, ry: 2.10, cy: 0.62 },
  { z: 29.2, rx: 1.26, ry: 1.34, cy: 0.98 },
  { z: 32.0, rx: 0.62, ry: 0.68, cy: 1.22 },
  { z: 33.4, rx: 0.28, ry: 0.30, cy: 1.32 },
];

export function sampleA350FuselageStation(zVal: number): A350FuselageStation {
  if (zVal <= A350_FUSELAGE_STATIONS[0].z) {
    return A350_FUSELAGE_STATIONS[0];
  }
  const last = A350_FUSELAGE_STATIONS[A350_FUSELAGE_STATIONS.length - 1];
  if (zVal >= last.z) {
    return last;
  }
  for (let i = 0; i < A350_FUSELAGE_STATIONS.length - 1; i++) {
    const a = A350_FUSELAGE_STATIONS[i];
    const b = A350_FUSELAGE_STATIONS[i + 1];
    if (zVal >= a.z && zVal <= b.z) {
      const t = (zVal - a.z) / Math.max(0.0001, b.z - a.z);
      return {
        z: zVal,
        rx: THREE.MathUtils.lerp(a.rx, b.rx, t),
        ry: THREE.MathUtils.lerp(a.ry, b.ry, t),
        cy: THREE.MathUtils.lerp(a.cy, b.cy, t),
      };
    }
  }
  return last;
}

/**
 * Checks whether a local airframe point (x, y, z) sits strictly inside the A350 fuselage skin
 * with at least `marginM` radial clearance. Used to guarantee zero cockpit clipping.
 */
export function isPointInsideA350Fuselage(
  x: number,
  y: number,
  z: number,
  marginM: number = 0.12
): boolean {
  const st = sampleA350FuselageStation(z);
  const rxSafe = Math.max(0.01, st.rx - marginM);
  const rySafe = Math.max(0.01, st.ry - marginM);
  const nx = x / rxSafe;
  const ny = (y - st.cy) / rySafe;
  return nx * nx + ny * ny <= 1.0;
}

/**
 * Procedural 1024x1024 Airbus A350-900 XWB livery + cabin door & stencil texture.
 */
export function createA350LiveryTexture(
  hullHex: string,
  accentHex: string
): THREE.Texture {
  return createA350LiveryTextureHiRes(hullHex, accentHex);
}

function createSpinnerSpiralTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    return createHeadlessTextureFallback('#111827');
  }
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle matte metallic sheen gradient across spinner
  const grad = ctx.createRadialGradient(128, 128, 8, 128, 128, 128);
  grad.addColorStop(0, '#1e293b');
  grad.addColorStop(1, '#0b1018');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  // Iconic Rolls-Royce Trent XWB crisp white Archimedes spiral safety swirl
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 17;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let t = 0; t <= 56; t++) {
    const u = t / 56;
    const ang = u * Math.PI * 3.8;
    const r = 8 + u * 108;
    const px = 128 + Math.cos(ang) * r;
    const py = 128 + Math.sin(ang) * r;
    if (t === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  return tex;
}

function createA350MfdTexture(mode: 'PFD' | 'ND' | 'ECAM'): THREE.Texture {
  if (typeof document === 'undefined') {
    return createHeadlessTextureFallback('#061826');
  }
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);
  ctx.fillStyle = '#050b14';
  ctx.fillRect(0, 0, 256, 256);

  if (mode === 'PFD') {
    const skyGrad = ctx.createLinearGradient(0, 36, 0, 128);
    skyGrad.addColorStop(0, '#0369a1');
    skyGrad.addColorStop(1, '#0284c7');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(48, 38, 160, 90);
    const gndGrad = ctx.createLinearGradient(0, 128, 0, 218);
    gndGrad.addColorStop(0, '#92400e');
    gndGrad.addColorStop(1, '#451a03');
    ctx.fillStyle = gndGrad;
    ctx.fillRect(48, 128, 160, 90);

    // Horizon + pitch ladder
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(48, 128);
    ctx.lineTo(208, 128);
    ctx.stroke();
    ctx.lineWidth = 1.4;
    for (const dy of [-32, -16, 16, 32]) {
      const half = Math.abs(dy) === 32 ? 22 : 12;
      ctx.beginPath();
      ctx.moveTo(128 - half, 128 + dy);
      ctx.lineTo(128 + half, 128 + dy);
      ctx.stroke();
    }
    // Magenta Flight Director crossbars
    ctx.strokeStyle = '#e879f9';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(96, 122);
    ctx.lineTo(160, 122);
    ctx.moveTo(128, 98);
    ctx.lineTo(128, 152);
    ctx.stroke();

    // Airbus fixed aircraft bore symbol
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 3.5;
    ctx.strokeRect(117, 123, 22, 10);

    // Speed & Altitude tapes + ticks
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(6, 38, 36, 180);
    ctx.fillRect(214, 38, 36, 180);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(6, 38, 36, 180);
    ctx.strokeRect(214, 38, 36, 180);
    for (let y = 50; y <= 206; y += 16) {
      ctx.beginPath();
      ctx.moveTo(35, y);
      ctx.lineTo(42, y);
      ctx.moveTo(214, y);
      ctx.lineTo(221, y);
      ctx.stroke();
    }
    ctx.fillStyle = '#020617';
    ctx.fillRect(8, 118, 33, 20);
    ctx.fillRect(215, 118, 33, 20);
    ctx.strokeStyle = '#facc15';
    ctx.strokeRect(8, 118, 33, 20);
    ctx.strokeRect(215, 118, 33, 20);
    ctx.fillStyle = '#4ade80';
    ctx.font = 'bold 11px monospace';
    ctx.fillText('284', 12, 132);
    ctx.fillText('350', 219, 132);

    // FMA top banner
    ctx.strokeStyle = '#334155';
    ctx.strokeRect(8, 6, 240, 26);
    ctx.font = 'bold 12px monospace';
    ctx.fillStyle = '#4ade80';
    ctx.fillText('THR CLB', 14, 23);
    ctx.fillStyle = '#38bdf8';
    ctx.fillText('ALT CRZ', 96, 23);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText('AP1', 212, 23);
  } else if (mode === 'ND') {
    // Range rings
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.2;
    for (const r of [42, 78, 114]) {
      ctx.beginPath();
      ctx.arc(128, 178, r, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();
    }
    // Compass arc & ticks
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(128, 178, 114, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
    for (let deg = -50; deg <= 50; deg += 10) {
      const a = ((deg - 90) * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(128 + Math.cos(a) * 108, 178 + Math.sin(a) * 108);
      ctx.lineTo(128 + Math.cos(a) * 116, 178 + Math.sin(a) * 116);
      ctx.stroke();
    }
    // Flight plan route line & waypoint diamonds
    ctx.strokeStyle = '#4ade80';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(128, 188);
    ctx.lineTo(128, 118);
    ctx.lineTo(162, 74);
    ctx.lineTo(192, 46);
    ctx.stroke();
    ctx.strokeStyle = '#e879f9';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(158, 70, 8, 8);
    // Aircraft delta
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(128, 174);
    ctx.lineTo(120, 192);
    ctx.lineTo(136, 192);
    ctx.closePath();
    ctx.stroke();

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 11px monospace';
    ctx.fillText('20', 84, 152);
    ctx.fillText('40', 58, 126);
    ctx.fillStyle = '#e0f2fe';
    ctx.font = 'bold 12px monospace';
    ctx.fillText('RCTP 05L', 14, 24);
    ctx.fillStyle = '#4ade80';
    ctx.fillText('GS 148', 184, 24);
  } else {
    drawA350EcamPanel(ctx, 0.72, false, true, 12, -24);
  }

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  tex.anisotropy = 8;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

function drawA350EcamPanel(
  ctx: CanvasRenderingContext2D,
  throttle: number,
  spoilers: boolean,
  gearDown: boolean,
  tatCelsius: number,
  oatCelsius: number
): void {
  ctx.save();
  ctx.scale(2, 2);
  ctx.fillStyle = '#050b14';
  ctx.fillRect(0, 0, 256, 256);

  const n1Pct = THREE.MathUtils.clamp(24 + throttle * 74, 20, 102);
  const egtC = Math.round(415 + throttle * 465);
  const sweepFrac = THREE.MathUtils.clamp((n1Pct - 20) / 85, 0, 1);
  const endAng = Math.PI * (0.8 + sweepFrac * 1.4);

  for (const cx of [74, 182]) {
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, 84, 34, Math.PI * 0.80, Math.PI * 2.20);
    ctx.stroke();
    ctx.strokeStyle = n1Pct > 94 ? '#f59e0b' : '#4ade80';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, 84, 34, Math.PI * 0.80, endAng);
    ctx.stroke();
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx, 84);
    ctx.lineTo(cx + Math.cos(endAng) * 32, 84 + Math.sin(endAng) * 32);
    ctx.stroke();
    ctx.fillStyle = '#020617';
    ctx.fillRect(cx - 24, 92, 48, 20);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(cx - 24, 92, 48, 20);
    ctx.fillStyle = '#4ade80';
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(n1Pct.toFixed(1), cx, 107);
  }
  ctx.textAlign = 'left';
  ctx.fillStyle = '#38bdf8';
  ctx.font = 'bold 13px monospace';
  ctx.fillText('TRENT XWB-84  N1%', 48, 26);
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText(`EGT  ${egtC}°C       ${Math.max(380, egtC - 2)}°C`, 28, 140);
  const tatInt = Math.round(tatCelsius);
  const oatInt = Math.round(oatCelsius);
  ctx.fillStyle = tatInt > 35 ? '#fbbf24' : '#38bdf8';
  ctx.fillText(
    `TAT ${tatInt >= 0 ? `+${tatInt}` : tatInt}°C  SAT ${oatInt >= 0 ? `+${oatInt}` : oatInt}°C`,
    28,
    166
  );
  ctx.fillStyle = '#4ade80';
  ctx.fillText('FOB   84.2 T   HYD NORM', 28, 194);
  ctx.fillStyle = spoilers ? '#fbbf24' : '#4ade80';
  ctx.fillText(
    `SPLRS ${spoilers ? 'DEPLOY' : 'ARMED '}  GEAR ${gearDown ? 'DN' : 'UP'}`,
    28,
    222
  );
  ctx.restore();
}

function createA350DynamicEcamTexture(): {
  texture: THREE.Texture;
  ctx: CanvasRenderingContext2D | null;
} {
  if (typeof document === 'undefined') {
    return { texture: createHeadlessTextureFallback('#061826'), ctx: null };
  }
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  drawA350EcamPanel(ctx, 0.72, false, true, 12, -24);
  const texture = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  texture.anisotropy = 8;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return { texture, ctx };
}

/**
 * Creates a smooth contoured surface patch lying directly on the A350 nose loft
 * at a subtle normal offset, eliminating corner poke-out and Z-fighting.
 */
function buildNoseConformalPatch(
  zFrontFn: (th: number) => number,
  zAftFn: (th: number) => number,
  thMin: number,
  thMax: number,
  zSteps: number,
  thSteps: number,
  radialOffset: number
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  for (let zi = 0; zi <= zSteps; zi++) {
    const zf = zi / zSteps;
    for (let ti = 0; ti <= thSteps; ti++) {
      const tf = ti / thSteps;
      const th = THREE.MathUtils.lerp(thMin, thMax, tf);
      const zCur = THREE.MathUtils.lerp(zFrontFn(th), zAftFn(th), zf);
      const st = sampleA350FuselageStation(zCur);
      const x = Math.sin(th) * (st.rx + radialOffset);
      const y = st.cy + Math.cos(th) * (st.ry + radialOffset);
      pos.push(x, y, zCur);
      uv.push(tf, zf);
    }
  }

  for (let zi = 0; zi < zSteps; zi++) {
    for (let ti = 0; ti < thSteps; ti++) {
      const a = zi * (thSteps + 1) + ti;
      const b = (zi + 1) * (thSteps + 1) + ti;
      const c = (zi + 1) * (thSteps + 1) + ti + 1;
      const d = zi * (thSteps + 1) + ti + 1;
      idx.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a smooth sawtooth chevron noise-reducing nozzle skirt ring aligned along +Z.
 */
function buildChevronNozzleGeo(
  rFore: number,
  rAftValley: number,
  rAftTip: number,
  zStart: number,
  zValley: number,
  zTip: number,
  chevronCount: number,
  subDivPerTooth: number = 4
): THREE.BufferGeometry {
  const totalSegs = chevronCount * subDivPerTooth;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  for (let j = 0; j <= totalSegs; j++) {
    const u = j / totalSegs;
    const ang = u * Math.PI * 2;
    const toothPhase = Math.abs(((u * chevronCount) % 1) * 2 - 1); // 1 at valley, 0 at peak or vice-versa
    const toothShape = 1 - toothPhase; // 0 at valley -> 1 at chevron tip
    const zEnd = THREE.MathUtils.lerp(zValley, zTip, toothShape);
    const rEnd = THREE.MathUtils.lerp(rAftValley, rAftTip, toothShape);

    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);

    // Fore ring vertex
    pos.push(cosA * rFore, sinA * rFore, zStart);
    uv.push(u, 0);

    // Scalloped chevron trailing vertex
    pos.push(cosA * rEnd, sinA * rEnd, zEnd);
    uv.push(u, 1);
  }

  for (let j = 0; j < totalSegs; j++) {
    const a = j * 2;
    const b = a + 1;
    const c = a + 3;
    const d = a + 2;
    idx.push(a, d, b, b, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a translucent forward-outward thrust-reverser bypass airflow plume shader material.
 */
function createReverserAirflowMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uTint: { value: new THREE.Color('#e2e8f0') },
    },
    vertexShader: `
      varying vec2 vUv;
      varying float vFresnel;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalize(normalMatrix * normal);
        vec3 v = normalize(-mvPos.xyz);
        vFresnel = pow(max(0.0, 1.0 - abs(dot(n, v))), 1.35);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      varying float vFresnel;
      uniform float uTime;
      uniform float uIntensity;
      uniform vec3 uTint;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        float flow = vUv.y;
        float n1 = noise2(vec2(vUv.x * 14.0, flow * 5.0 - uTime * 9.5));
        float n2 = noise2(vec2(vUv.x * 26.0 + 3.1, flow * 9.0 - uTime * 14.0));
        float streak = mix(n1, n2, 0.45);
        float axialFade = smoothstep(0.0, 0.18, flow) * (1.0 - smoothstep(0.45, 1.0, flow));
        float alpha = axialFade * (0.28 + streak * 0.55) * (0.45 + 0.55 * vFresnel) * uIntensity;
        if (alpha < 0.01) discard;
        vec3 col = mix(uTint, vec3(0.96, 0.98, 1.0), streak * 0.45);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.52));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
  });
}

/**
 * Builds a smooth multi-station curved blended scimitar winglet loft for the Airbus A350-900 XWB.
 */
function buildBlendedWingletGeo(side: number): THREE.BufferGeometry {
  // Winglet transitions smoothly from wingtip chord at local (0, 0, 0) up to curved scimitar tip
  const stations = [
    { x: 0.0, y: 0.0, zLe: -1.45, zTe: 1.55, thk: 0.24 },
    { x: side * 0.50, y: 0.14, zLe: -1.12, zTe: 1.48, thk: 0.21 },
    { x: side * 1.02, y: 0.44, zLe: -0.70, zTe: 1.42, thk: 0.18 },
    { x: side * 1.52, y: 0.92, zLe: -0.20, zTe: 1.40, thk: 0.15 },
    { x: side * 1.98, y: 1.56, zLe: 0.36, zTe: 1.52, thk: 0.13 },
    { x: side * 2.40, y: 2.34, zLe: 0.96, zTe: 1.78, thk: 0.105 },
    { x: side * 2.76, y: 3.18, zLe: 1.58, zTe: 2.12, thk: 0.082 },
    { x: side * 3.04, y: 3.96, zLe: 2.16, zTe: 2.48, thk: 0.055 },
  ];

  const ringPts = 12; // closed airfoil loop per station
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    const chord = st.zTe - st.zLe;
    const spanT = i / (stations.length - 1);
    const nxUp = Math.cos(spanT * 1.25); // outward normal rotation along curve
    const nyUp = Math.sin(spanT * 1.25);
    for (let j = 0; j <= ringPts; j++) {
      const f = j / ringPts;
      const ang = f * Math.PI * 2;
      const xc = 0.5 - 0.5 * Math.cos(ang); // 0 at LE -> 1 at TE -> 0 at LE
      const cam = Math.sin(ang) * st.thk * (1.18 - xc * 0.65) * 0.5;
      const z = st.zLe + xc * chord;
      const px = st.x - side * nyUp * cam;
      const py = st.y + nxUp * cam;
      pos.push(px, py, z);
      uv.push(xc, spanT * 2.0);
    }
  }

  for (let i = 0; i < stations.length - 1; i++) {
    for (let j = 0; j < ringPts; j++) {
      const a = i * (ringPts + 1) + j;
      const b = (i + 1) * (ringPts + 1) + j;
      const c = (i + 1) * (ringPts + 1) + j + 1;
      const d = i * (ringPts + 1) + j + 1;
      if (side > 0) {
        idx.push(a, d, b, b, d, c);
      } else {
        idx.push(a, b, d, b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

export function buildA350AirlinerMesh(
  paintSchemeIndex: number = 0,
  config?: AircraftConfig
): AircraftMeshBundle {
  const profile = getAircraftProfile('a350');
  const schemes = config?.paintSchemes || profile.paintSchemes;
  const scheme = schemes[paintSchemeIndex] || schemes[0];

  const group = new THREE.Group();
  group.name = 'airbus_a350_900_xwb';

  const hullColor = new THREE.Color(scheme.hullColor);
  const accentColor = new THREE.Color(scheme.accentColor);
  const isCarbonProto = paintSchemeIndex === 2;

  const skinTex = createA350LiveryTexture(scheme.hullColor, scheme.accentColor);
  const airlinerPbr = getAircraftSurfacePbrMaps('civilian-airliner');
  const nozzlePbr = getAircraftSurfacePbrMaps('titanium-nozzle');

  const hullMat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    map: skinTex,
    normalMap: airlinerPbr.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    bumpMap: airlinerPbr.bumpMap,
    bumpScale: 0.008,
    roughnessMap: airlinerPbr.roughnessMap,
    metalnessMap: airlinerPbr.metalnessMap,
    roughness: isCarbonProto ? 0.86 : 0.96,
    metalness: isCarbonProto ? 0.56 : 0.14,
    clearcoat: isCarbonProto ? 0.42 : 0.58,
    clearcoatRoughness: isCarbonProto ? 0.24 : 0.16,
    envMapIntensity: 0.85,
  });

  const cleanWhiteMat = new THREE.MeshPhysicalMaterial({
    color: hullColor,
    normalMap: airlinerPbr.normalMap,
    normalScale: new THREE.Vector2(0.5, 0.5),
    bumpMap: airlinerPbr.bumpMap,
    bumpScale: 0.007,
    roughnessMap: airlinerPbr.roughnessMap,
    roughness: 0.92,
    metalness: 0.10,
    clearcoat: 0.55,
    clearcoatRoughness: 0.16,
    envMapIntensity: 0.88,
  });

  const accentMat = new THREE.MeshPhysicalMaterial({
    color: accentColor,
    normalMap: airlinerPbr.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: airlinerPbr.roughnessMap,
    roughness: 0.82,
    metalness: 0.24,
    clearcoat: 0.64,
    clearcoatRoughness: 0.15,
    envMapIntensity: 1.12,
  });

  const wingUpperMat = new THREE.MeshPhysicalMaterial({
    color: isCarbonProto ? '#334155' : '#dce3ec',
    normalMap: airlinerPbr.normalMap,
    normalScale: new THREE.Vector2(0.6, 0.6),
    bumpMap: airlinerPbr.bumpMap,
    bumpScale: 0.009,
    roughnessMap: airlinerPbr.roughnessMap,
    roughness: 0.9,
    metalness: 0.24,
    clearcoat: 0.46,
    clearcoatRoughness: 0.20,
    envMapIntensity: 1.06,
  });

  const darkMaskMat = new THREE.MeshPhysicalMaterial({
    color: '#0a101b',
    roughness: 0.18,
    metalness: 0.24,
    clearcoat: 0.78,
    clearcoatRoughness: 0.12,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const titaniumLipMat = new THREE.MeshStandardMaterial({
    color: '#dde5ef',
    normalMap: nozzlePbr.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: nozzlePbr.roughnessMap,
    metalnessMap: nozzlePbr.metalnessMap,
    roughness: 0.46,
    metalness: 1.0,
    envMapIntensity: 1.78,
  });

  const titaniumHeatMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    map: getTitaniumHeatTintTexture(),
    normalMap: nozzlePbr.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: nozzlePbr.roughnessMap,
    metalnessMap: nozzlePbr.metalnessMap,
    roughness: 0.62,
    metalness: 1.0,
    envMapIntensity: 1.55,
  });
  const chevronHeatMat = titaniumHeatMat.clone();
  chevronHeatMat.side = THREE.DoubleSide;

  const cockpitCarbonMaps = getCockpitPbrMaps('carbon-fiber');
  const cockpitMetalMaps = getCockpitPbrMaps('matte-metal');

  const darkInteriorMat = new THREE.MeshStandardMaterial({
    color: '#111622',
    normalMap: cockpitMetalMaps.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: cockpitMetalMaps.roughnessMap,
    metalnessMap: cockpitMetalMaps.metalnessMap,
    roughness: 0.78,
    metalness: 0.34,
    envMapIntensity: 1.05,
  });

  const darkLinerMat = new THREE.MeshStandardMaterial({
    color: '#0b1018',
    roughness: 0.84,
    metalness: 0.30,
    side: THREE.DoubleSide,
  });

  const fanBladeMat = new THREE.MeshStandardMaterial({
    color: '#64748b',
    normalMap: nozzlePbr.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.24,
    metalness: 0.88,
    envMapIntensity: 1.55,
    side: THREE.DoubleSide,
  });

  // External dark reflective cockpit glazing (flush inside the black raccoon mask, zero interior bleed-through)
  const extWindscreenGlassMat = new THREE.MeshPhysicalMaterial({
    color: '#0d1b2c',
    emissive: '#081826',
    emissiveIntensity: 0.16,
    roughness: 0.06,
    metalness: 0.36,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.9,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  // =========================================================================
  // 1. WIDEBODY FUSELAGE (66.8m length: z = -33.4m .. +33.4m, D = 5.96m)
  // =========================================================================
  const radSegs = 40;
  const ringCount = A350_FUSELAGE_STATIONS.length;
  const fusePos: number[] = [];
  const fuseUv: number[] = [];
  const fuseIdx: number[] = [];

  for (let i = 0; i < ringCount; i++) {
    const st = A350_FUSELAGE_STATIONS[i];
    const u = (st.z + 33.4) / 66.8;
    for (let j = 0; j <= radSegs; j++) {
      const th = (j / radSegs) * Math.PI * 2;
      const x = Math.sin(th) * st.rx;
      const y = st.cy + Math.cos(th) * st.ry;
      fusePos.push(x, y, st.z);
      fuseUv.push(u, j / radSegs);
    }
  }

  for (let i = 0; i < ringCount - 1; i++) {
    for (let j = 0; j < radSegs; j++) {
      const a = i * (radSegs + 1) + j;
      const b = (i + 1) * (radSegs + 1) + j;
      const c = (i + 1) * (radSegs + 1) + j + 1;
      const d = i * (radSegs + 1) + j + 1;
      fuseIdx.push(a, b, d, b, c, d);
    }
  }

  const fuseGeo = new THREE.BufferGeometry();
  fuseGeo.setAttribute('position', new THREE.Float32BufferAttribute(fusePos, 3));
  fuseGeo.setAttribute('uv', new THREE.Float32BufferAttribute(fuseUv, 2));
  fuseGeo.setIndex(fuseIdx);
  fuseGeo.computeVertexNormals();
  const fuselageMesh = new THREE.Mesh(fuseGeo, hullMat);
  fuselageMesh.castShadow = true;
  fuselageMesh.receiveShadow = true;
  fuselageMesh.name = 'a350_fuselage';
  group.add(fuselageMesh);

  // Subtle radome weather-radar bulkhead seam ring at z = -31.85m
  const radomeSt = sampleA350FuselageStation(-31.85);
  const radomeSeam = new THREE.Mesh(
    new THREE.TorusGeometry((radomeSt.rx + radomeSt.ry) * 0.5 + 0.006, 0.012, 8, 32),
    darkInteriorMat
  );
  radomeSeam.scale.set(radomeSt.rx / Math.max(0.1, (radomeSt.rx + radomeSt.ry) * 0.5), radomeSt.ry / Math.max(0.1, (radomeSt.rx + radomeSt.ry) * 0.5), 1);
  radomeSeam.position.set(0, radomeSt.cy, -31.85);
  group.add(radomeSeam);

  // Aerodynamic wing-body belly fairing tucked cleanly beneath cabin floor & wings
  const bellyFairing = new THREE.Mesh(
    new THREE.SphereGeometry(3.12, 24, 16),
    accentMat
  );
  bellyFairing.scale.set(1.06, 0.44, 3.66);
  bellyFairing.position.set(0, -1.72, -1.5);
  bellyFairing.castShadow = true;
  group.add(bellyFairing);

  // APU tailcone exhaust nozzle & bore at z = +33.4m
  const apuNozzle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 0.30, 0.55, 16),
    titaniumLipMat
  );
  apuNozzle.rotation.x = Math.PI / 2;
  apuNozzle.position.set(0, 1.32, 33.42);
  const apuCore = new THREE.Mesh(new THREE.CircleGeometry(0.20, 14), darkInteriorMat);
  apuCore.position.set(0, 1.32, 33.70);
  group.add(apuNozzle, apuCore);

  // Signature A350 "Raccoon / Zorro" Black-Masked 6-Pane Curved Cockpit Windscreen
  // Swept V-arch along exact nose loft (center front z=-30.98m -> side aft z=-28.25m)
  const maskZFront = (th: number) => {
    const f = Math.min(1, Math.abs(th) / 1.12);
    return -31.02 + Math.pow(f, 1.45) * 1.48;
  };
  const maskZAft = (th: number) => {
    const f = Math.min(1, Math.abs(th) / 1.12);
    // Rounded outboard wingtip-mask corner curve at |th| near 1.12
    const cornerRound = Math.pow(f, 6) * 0.35;
    return -29.52 + Math.pow(f, 1.18) * 1.32 - cornerRound;
  };
  const maskGeo = buildNoseConformalPatch(maskZFront, maskZAft, -1.12, 1.12, 10, 28, 0.016);
  const racoonMask = new THREE.Mesh(maskGeo, darkMaskMat);
  racoonMask.name = 'a350_racoon_mask';
  group.add(racoonMask);

  // 6 surface-conforming curved cockpit windscreen panes inside the black raccoon mask
  const windscreenGroup = new THREE.Group();
  windscreenGroup.name = 'a350_cockpit_windscreen';
  const paneIntervals: Array<[number, number]> = [
    [-0.98, -0.71],
    [-0.66, -0.37],
    [-0.32, -0.04],
    [0.04, 0.32],
    [0.37, 0.66],
    [0.71, 0.98],
  ];
  const paneZFront = (th: number) => {
    const f = Math.min(1, Math.abs(th) / 1.12);
    return -30.86 + Math.pow(f, 1.42) * 1.42;
  };
  const paneZAft = (th: number) => {
    const f = Math.min(1, Math.abs(th) / 1.12);
    return -29.74 + Math.pow(f, 1.18) * 1.24;
  };
  for (const [pMin, pMax] of paneIntervals) {
    const pGeo = buildNoseConformalPatch(paneZFront, paneZAft, pMin, pMax, 4, 6, 0.025);
    const paneMesh = new THREE.Mesh(pGeo, extWindscreenGlassMat);
    windscreenGroup.add(paneMesh);
  }
  group.add(windscreenGroup);

  // Instanced Passenger Cabin Windows (56 windows per side = 112 instances, 1 draw call!)
  const winCountPerSide = 56;
  const winGeo = new THREE.PlaneGeometry(0.28, 0.38);
  const winMat = new THREE.MeshStandardMaterial({
    color: '#0f172a',
    emissive: '#fef3c7',
    emissiveIntensity: 0.38,
    roughness: 0.14,
    metalness: 0.48,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const winInst = new THREE.InstancedMesh(winGeo, winMat, winCountPerSide * 2);
  winInst.name = 'a350_cabin_windows';
  const dummy = new THREE.Object3D();
  let winIdx = 0;
  for (const side of [-1, 1]) {
    for (let w = 0; w < winCountPerSide; w++) {
      const zPos = -24.4 + w * 0.84;
      const st = sampleA350FuselageStation(zPos);
      const stNext = sampleA350FuselageStation(zPos + 0.4);
      const yPos = st.cy + 0.48;
      const ny = (yPos - st.cy) / Math.max(0.1, st.ry);
      const xSurf = Math.sqrt(Math.max(0.01, 1 - ny * ny)) * (st.rx + 0.018);
      const yawSlope = Math.atan2((stNext.rx - st.rx), 0.4);
      dummy.position.set(side * xSurf, yPos, zPos);
      dummy.rotation.set(0, side > 0 ? Math.PI / 2 + yawSlope : -Math.PI / 2 - yawSlope, 0);
      dummy.updateMatrix();
      winInst.setMatrixAt(winIdx++, dummy.matrix);
    }
  }
  winInst.instanceMatrix.needsUpdate = true;
  group.add(winInst);

  // =========================================================================
  // 2. DUAL-PILOT WIDEBODY FLIGHT DECK + COLLIMATED HUD COMBINER GLASS
  // Strictly fitted inside nose loft (margin >= 0.24m everywhere) & hidden externally
  // =========================================================================
  const cockpitGroup = new THREE.Group();
  cockpitGroup.name = 'a350_flight_deck';
  cockpitGroup.visible = false; // Default external view keeps flight deck hidden -> zero external clipping ever

  const coamingMat = new THREE.MeshStandardMaterial({
    color: '#141a24',
    normalMap: cockpitCarbonMaps.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: cockpitCarbonMaps.roughnessMap,
    metalnessMap: cockpitCarbonMaps.metalnessMap,
    roughness: 0.74,
    metalness: 0.24,
    envMapIntensity: 1.05,
  });
  // Tapered flight-deck floor plate (strictly bounded within z = -29.85..-28.05, |x| <= 1.02m)
  const deckFloor = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.10, 1.85), darkInteriorMat);
  deckFloor.position.set(0, 0.20, -28.95);
  const instrumentBacking = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.42, 0.36), darkInteriorMat);
  instrumentBacking.position.set(0, 0.66, -29.82);

  // Sculpted Matte Anti-Glare Glareshield + Backlit FCU (Flight Control Unit) Autopilot Strip
  const glareshield = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.044, 0.28), coamingMat);
  glareshield.position.set(0, 0.892, -29.78);
  const fcuFasciaMat = new THREE.MeshStandardMaterial({
    color: '#0f172a',
    emissive: '#f59e0b',
    emissiveIntensity: 0.34,
    roughness: 0.38,
    metalness: 0.25,
  });
  const fcuPanel = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.060, 0.036), fcuFasciaMat);
  fcuPanel.position.set(0, 0.858, -29.66);
  fcuPanel.rotation.x = -0.18;
  const fcuKnobGeo = new THREE.CylinderGeometry(0.015, 0.016, 0.022, 12);
  fcuKnobGeo.rotateX(Math.PI / 2);
  for (const kx of [-0.36, -0.14, 0.14, 0.36]) {
    const knob = new THREE.Mesh(fcuKnobGeo, titaniumLipMat);
    knob.position.set(kx, 0.856, -29.635);
    cockpitGroup.add(knob);
  }
  const masterWarnMat = new THREE.MeshBasicMaterial({ color: '#450a0a' });
  const masterCautionMat = new THREE.MeshBasicMaterial({ color: '#451a03' });
  const masterWarnBtn = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.022, 0.016), masterWarnMat);
  masterWarnBtn.position.set(-0.62, 0.858, -29.655);
  const masterCautionBtn = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.022, 0.016), masterCautionMat);
  masterCautionBtn.position.set(-0.67, 0.858, -29.655);

  const overheadPanel = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.07, 0.88), coamingMat);
  overheadPanel.position.set(0, 1.32, -29.22);
  overheadPanel.rotation.x = 0.06;

  // Cockpit interior window frame pillars (visible in 1st-person cockpit view framing windscreen cleanly)
  const cockpitFrameGroup = new THREE.Group();
  const centerPost = new THREE.Mesh(new THREE.BoxGeometry(0.050, 0.44, 0.065), coamingMat);
  centerPost.position.set(0, 1.07, -29.74);
  centerPost.rotation.x = -0.34;
  const sidePostL = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.46, 0.065), coamingMat);
  sidePostL.position.set(-0.88, 1.06, -29.60);
  sidePostL.rotation.x = -0.30;
  const sidePostR = sidePostL.clone();
  sidePostR.position.x = 0.88;
  const topBrow = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.065, 0.12), coamingMat);
  topBrow.position.set(0, 1.255, -29.60);
  cockpitFrameGroup.add(centerPost, sidePostL, sidePostR, topBrow);

  // Center throttle quadrant pedestal (twin Trent XWB levers + flap/speedbrake levers)
  const pedestal = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.38, 1.15), darkMaskMat);
  pedestal.position.set(0, 0.40, -29.25);
  const thrustLeverL = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.22, 0.075), titaniumLipMat);
  thrustLeverL.position.set(-0.07, 0.66, -29.36);
  const thrustLeverR = thrustLeverL.clone();
  thrustLeverR.position.x = 0.07;
  const flapLever = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.16, 0.048), cleanWhiteMat);
  flapLever.position.set(0.15, 0.62, -29.08);
  const speedbrakeLever = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.15, 0.042), darkMaskMat);
  speedbrakeLever.position.set(-0.15, 0.62, -29.10);

  // Airbus Captain & First Officer Sidesticks (fly-by-wire lateral consoles)
  const sideConsoleL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.32, 0.78), darkMaskMat);
  sideConsoleL.position.set(-0.92, 0.36, -29.18);
  const sideConsoleR = sideConsoleL.clone();
  sideConsoleR.position.x = 0.92;
  const stickPivotL = new THREE.Group();
  stickPivotL.name = 'a350_sidestick_left';
  stickPivotL.position.set(-0.88, 0.52, -29.14);
  const stickBootL = new THREE.Mesh(new THREE.CylinderGeometry(0.040, 0.054, 0.05, 12), darkInteriorMat);
  const stickShaftL = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.023, 0.15, 10), darkMaskMat);
  stickShaftL.position.set(0, 0.085, 0);
  const stickGripL = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.021, 0.095, 12), darkMaskMat);
  stickGripL.position.set(0, 0.155, -0.01);
  stickGripL.rotation.x = 0.15;
  const stickBtnL = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.012, 8), new THREE.MeshBasicMaterial({ color: '#dc2626' }));
  stickBtnL.rotation.z = Math.PI / 2;
  stickBtnL.position.set(0.022, 0.18, -0.01);
  stickPivotL.add(stickBootL, stickShaftL, stickGripL, stickBtnL);

  const stickPivotR = stickPivotL.clone();
  stickPivotR.name = 'a350_sidestick_right';
  stickPivotR.position.x = 0.88;

  // Dual Captain Rudder Pedals
  const pedalL = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.12, 0.03), titaniumLipMat);
  pedalL.position.set(-0.66, 0.28, -29.62);
  const pedalR = pedalL.clone();
  pedalR.position.x = -0.38;

  // Landing Gear Lever on Center Instrument Panel
  const gearLeverPivot = new THREE.Group();
  gearLeverPivot.position.set(0.20, 0.72, -29.66);
  const gearStem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.09, 8), titaniumLipMat);
  gearStem.rotation.x = Math.PI / 2;
  gearStem.position.set(0, 0, 0.045);
  const gearWheelKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.020, 12), cleanWhiteMat);
  gearWheelKnob.rotation.z = Math.PI / 2;
  gearWheelKnob.position.set(0, 0, 0.09);
  gearLeverPivot.add(gearStem, gearWheelKnob);

  // Captain (x = -0.52) & First Officer (x = +0.52) seats tucked inside aft flight deck
  const seatBackGeo = new THREE.BoxGeometry(0.44, 0.68, 0.11);
  const seatBaseGeo = new THREE.BoxGeometry(0.46, 0.11, 0.44);
  const seatMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.75 });
  for (const sx of [-0.52, 0.52]) {
    const sBack = new THREE.Mesh(seatBackGeo, seatMat);
    sBack.position.set(sx, 0.64, -28.78);
    const sBase = new THREE.Mesh(seatBaseGeo, seatMat);
    sBase.position.set(sx, 0.32, -28.98);
    cockpitGroup.add(sBack, sBase);
  }

  // Wide Airbus EFIS Display Suite (PFD, ND, ECAM) positioned cleanly beneath sculpted glareshield
  const pfdTex = createA350MfdTexture('PFD');
  const ndTex = createA350MfdTexture('ND');
  const ecamRes = createA350DynamicEcamTexture();
  const ecamTex = ecamRes.texture;
  const pfdMat = new THREE.MeshStandardMaterial({
    map: pfdTex,
    emissive: '#ffffff',
    emissiveMap: pfdTex,
    emissiveIntensity: 0.92,
  });
  const ndMat = new THREE.MeshStandardMaterial({
    map: ndTex,
    emissive: '#ffffff',
    emissiveMap: ndTex,
    emissiveIntensity: 0.92,
  });
  const ecamMat = new THREE.MeshStandardMaterial({
    map: ecamTex,
    emissive: '#ffffff',
    emissiveMap: ecamTex,
    emissiveIntensity: 0.92,
  });
  const mfdPlane = new THREE.PlaneGeometry(0.32, 0.20);
  const efisBezelGeo = new THREE.BoxGeometry(0.336, 0.214, 0.012);
  const efisBezelXs = [-0.72, -0.36, 0.0, 0.36, 0.72];
  for (const ex of efisBezelXs) {
    const bezel = new THREE.Mesh(efisBezelGeo, darkInteriorMat);
    bezel.position.set(ex, 0.752, -29.687);
    bezel.rotation.x = -0.16;
    cockpitGroup.add(bezel);
  }
  const pfdL = new THREE.Mesh(mfdPlane, pfdMat);
  pfdL.position.set(-0.72, 0.752, -29.679);
  pfdL.rotation.x = -0.16;
  const ndL = new THREE.Mesh(mfdPlane, ndMat);
  ndL.position.set(-0.36, 0.752, -29.679);
  ndL.rotation.x = -0.16;
  const ecamMid = new THREE.Mesh(mfdPlane, ecamMat);
  ecamMid.position.set(0.0, 0.752, -29.679);
  ecamMid.rotation.x = -0.16;
  const ndR = new THREE.Mesh(mfdPlane, ndMat);
  ndR.position.set(0.36, 0.752, -29.679);
  ndR.rotation.x = -0.16;
  const pfdR = new THREE.Mesh(mfdPlane, pfdMat);
  pfdR.position.set(0.72, 0.752, -29.679);
  pfdR.rotation.x = -0.16;

  // Glossy anti-reflective glass panes over all 5 widebody EFIS displays
  const efisGlassMat = createInstrumentGlassCoverMaterial({ tintHex: '#67e8f9', isCircularDial: false });
  const efisGlassCovers: THREE.Mesh[] = efisBezelXs.map((ex, idx) => {
    const cover = new THREE.Mesh(mfdPlane, efisGlassMat);
    cover.name = `a350_efis_glass_${idx}`;
    cover.position.set(ex, 0.7524, -29.6765);
    cover.rotation.x = -0.16;
    cover.renderOrder = 6;
    return cover;
  });

  const a350FillLight = new THREE.PointLight('#b8d4ff', 0.95, 3.2, 2);
  a350FillLight.name = 'a350_cockpit_fill_light';
  a350FillLight.position.set(-0.22, 1.18, -29.32);
  cockpitGroup.add(a350FillLight);

  // Standby ISIS (Integrated Standby Instrument System) digital backup horizon
  const isisGroup = new THREE.Group();
  isisGroup.name = 'cockpit_standby_gauge';
  isisGroup.position.set(-0.18, 0.778, -29.66);
  isisGroup.rotation.x = -0.16;
  const isisBezel = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.082, 0.018), coamingMat);
  const isisSkyMat = new THREE.MeshBasicMaterial({ color: '#0284c7' });
  const isisGndMat = new THREE.MeshBasicMaterial({ color: '#78350f' });
  const isisRotor = new THREE.Group();
  isisRotor.position.z = 0.010;
  const isisSky = new THREE.Mesh(new THREE.PlaneGeometry(0.066, 0.033), isisSkyMat);
  isisSky.position.y = 0.0165;
  const isisGnd = new THREE.Mesh(new THREE.PlaneGeometry(0.066, 0.033), isisGndMat);
  isisGnd.position.y = -0.0165;
  const isisLine = new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.003, 0.002), new THREE.MeshBasicMaterial({ color: '#f8fafc' }));
  isisLine.position.z = 0.002;
  isisRotor.add(isisSky, isisGnd, isisLine);
  const isisGlassCover = new THREE.Mesh(new THREE.PlaneGeometry(0.068, 0.068), efisGlassMat);
  isisGlassCover.name = 'a350_isis_glass';
  isisGlassCover.position.z = 0.015;
  isisGlassCover.renderOrder = 6;
  isisGroup.add(isisBezel, isisRotor, isisGlassCover);

  // Collimated HUD Combiner Glass ahead of Captain eye (x: -0.52, y: 1.005, z: -29.74)
  const hudOverheadMount = new THREE.Group();
  hudOverheadMount.name = 'a350_hud_overhead_mount';
  const hudProjectorBox = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.068, 0.24), coamingMat);
  hudProjectorBox.position.set(-0.52, 1.245, -29.52);
  const hudArmL = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.13, 0.020), darkMaskMat);
  hudArmL.position.set(-0.62, 1.185, -29.68);
  hudArmL.rotation.x = -0.45;
  const hudArmR = hudArmL.clone();
  hudArmR.position.x = -0.42;
  const hudCrossBrace = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.016, 0.020), coamingMat);
  hudCrossBrace.position.set(-0.52, 1.125, -29.73);
  hudOverheadMount.add(hudProjectorBox, hudArmL, hudArmR, hudCrossBrace);

  const hudFrame = new THREE.Group();
  hudFrame.position.set(-0.52, 1.005, -29.74);
  const bezelTop = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.014, 0.02), coamingMat);
  bezelTop.position.set(0, 0.115, 0);
  const bezelBot = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.014, 0.02), coamingMat);
  bezelBot.position.set(0, -0.115, 0);
  const bezelLeft = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.244, 0.02), coamingMat);
  bezelLeft.position.set(-0.183, 0, 0);
  const bezelRight = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.244, 0.02), coamingMat);
  bezelRight.position.set(0.183, 0, 0);
  hudFrame.add(bezelTop, bezelBot, bezelLeft, bezelRight);
  const hudGlassMat = new THREE.MeshPhysicalMaterial({
    color: '#38bdf8',
    emissive: '#0284c7',
    emissiveIntensity: 0.18,
    transparent: true,
    opacity: 0.16,
    roughness: 0.04,
    metalness: 0.06,
    clearcoat: 0.90,
    clearcoatRoughness: 0.04,
    iridescence: 0.85,
    iridescenceIOR: 1.42,
    iridescenceThicknessMinimum: 190,
    iridescenceThicknessMaximum: 460,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const hudCombinerGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.35, 0.216), hudGlassMat);
  hudCombinerGlass.name = 'cockpit_hud_combiner_glass';
  hudCombinerGlass.position.set(-0.52, 1.005, -29.73);
  hudCombinerGlass.renderOrder = 10;

  const hudSheenMat = createHudCombinerSheenMaterial('#38bdf8');
  const hudCombinerSheen = new THREE.Mesh(new THREE.PlaneGeometry(0.35, 0.216), hudSheenMat);
  hudCombinerSheen.name = 'cockpit_hud_combiner_sheen';
  hudCombinerSheen.position.set(-0.52, 1.005, -29.729);
  hudCombinerSheen.renderOrder = 10;

  // Dual animated Airbus windshield wipers mounted inboard near center post (parks sleek & low along sill, sweeps outward)
  const buildA350Wiper = (name: string, pivotX: number, parkRotZ: number) => {
    const wiperPivot = new THREE.Group();
    wiperPivot.name = name;
    wiperPivot.position.set(pivotX, 0.905, -29.728);
    wiperPivot.rotation.x = -0.34;
    wiperPivot.rotation.z = parkRotZ;
    const armMesh = new THREE.Mesh(new THREE.BoxGeometry(0.010, 0.22, 0.010), darkMaskMat);
    armMesh.position.set(0, 0.11, 0);
    const bladeMesh = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.18, 0.008), darkInteriorMat);
    bladeMesh.position.set(0.004, 0.14, -0.005);
    wiperPivot.add(armMesh, bladeMesh);
    return wiperPivot;
  };
  const wiperPivotL = buildA350Wiper('a350_wiper_left', -0.10, 1.38);
  const wiperPivotR = buildA350Wiper('a350_wiper_right', 0.10, -1.38);

  // Curved six-pane cockpit interior windscreen optics (Fresnel glazing, heated defog, rain droplets & dual wiper sweep)
  const canopyOpticsMat = createCockpitCanopyOpticsMaterial(getCanopyMicroScratchTexture(), {
    preset: 'airliner-heated',
    hasWipers: true,
    panelMullions: 6,
  });
  const canopyOpticsMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(1.12, 1.16, 0.72, 24, 1, true, Math.PI * 0.62, Math.PI * 0.76),
    canopyOpticsMat
  );
  canopyOpticsMesh.name = 'cockpit_canopy_optics';
  canopyOpticsMesh.position.set(0, 0.88, -28.88);
  canopyOpticsMesh.rotation.x = 0.22;
  canopyOpticsMesh.renderOrder = 11;
  canopyOpticsMesh.visible = false;

  cockpitGroup.add(
    deckFloor,
    instrumentBacking,
    glareshield,
    fcuPanel,
    masterWarnBtn,
    masterCautionBtn,
    overheadPanel,
    cockpitFrameGroup,
    pedestal,
    thrustLeverL,
    thrustLeverR,
    flapLever,
    speedbrakeLever,
    sideConsoleL,
    sideConsoleR,
    stickPivotL,
    stickPivotR,
    pedalL,
    pedalR,
    gearLeverPivot,
    pfdL,
    ndL,
    ecamMid,
    ndR,
    pfdR,
    ...efisGlassCovers,
    isisGroup,
    hudOverheadMount,
    hudFrame,
    hudCombinerGlass,
    hudCombinerSheen,
    wiperPivotL,
    wiperPivotR,
    canopyOpticsMesh
  );
  group.add(cockpitGroup);

  // =========================================================================
  // 3. HIGH-ASPECT-RATIO SWEPT WINGS, CURVED BLENDED WINGLETS, FLAPS, SPOILERS
  // =========================================================================
  const wingBuildHelper = (pts: [number, number][], thickness: number): THREE.BufferGeometry => {
    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      shape.lineTo(pts[i][0], pts[i][1]);
    }
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, {
      depth: thickness,
      bevelEnabled: true,
      bevelThickness: thickness * 0.30,
      bevelSize: 0.14,
      bevelSegments: 2,
    });
    g.rotateX(Math.PI / 2);
    normalizeExtrudeWingUvs(g, 5.2);
    return g;
  };

  interface WingControlRefs {
    side: number;
    aileron: THREE.Group;
    flapInboard: THREE.Group;
    flapOutboard: THREE.Group;
    slats: THREE.Group;
    spoilers: THREE.Group[];
  }
  const wingRefs: WingControlRefs[] = [];
  const wingPivots: Record<number, THREE.Group> = {};

  for (const side of [-1, 1]) {
    const wingAssembly = new THREE.Group();
    wingAssembly.name = side < 0 ? 'a350_wing_left' : 'a350_wing_right';

    // Dihedral wing pivot at fuselage root (x = side * 2.5, y = -1.42)
    const wingPivot = new THREE.Group();
    wingPivot.position.set(side * 2.5, -1.42, 0);
    wingPivot.rotation.z = side * 0.082;
    wingPivots[side] = wingPivot;
    wingAssembly.add(wingPivot);

    // Main swept supercritical wing planform (root span 0..26.95m from root x=2.5 -> tip joint)
    const mainWingGeo = wingBuildHelper(
      [
        [0, -9.2],
        [side * 9.5, -3.2],
        [side * 27.0, 7.15],
        [side * 27.0, 10.15],
        [side * 10.0, 4.8],
        [0, 5.4],
      ],
      0.56
    );
    const mainWingMesh = new THREE.Mesh(mainWingGeo, wingUpperMat);
    mainWingMesh.castShadow = true;
    mainWingMesh.receiveShadow = true;
    wingPivot.add(mainWingMesh);

    // Signature A350 smoothly curved upward blended scimitar winglet loft
    const wingletMesh = new THREE.Mesh(buildBlendedWingletGeo(side), accentMat);
    wingletMesh.name = side < 0 ? 'a350_winglet_left' : 'a350_winglet_right';
    wingletMesh.position.set(side * 26.95, -0.14, 8.65);
    wingletMesh.castShadow = true;
    wingletMesh.receiveShadow = true;
    wingPivot.add(wingletMesh);

    // Leading-Edge Slats (translate forward & droop cleanly)
    const slats = new THREE.Group();
    const slatMesh = new THREE.Mesh(new THREE.BoxGeometry(20.6, 0.15, 0.72), titaniumLipMat);
    slatMesh.position.set(side * 16.3, -0.14, 1.0);
    slatMesh.rotation.y = -side * 0.52;
    slats.add(slatMesh);
    wingPivot.add(slats);

    // Multi-stage Fowler Flaps + Underwing flap-track aerodynamic canoes (4 fairings per wing)
    const flapInboard = new THREE.Group();
    flapInboard.position.set(side * 5.2, -0.18, 5.1);
    const flapInMesh = new THREE.Mesh(new THREE.BoxGeometry(7.8, 0.18, 1.45), wingUpperMat);
    flapInMesh.rotation.y = side * 0.06;
    flapInboard.add(flapInMesh);
    wingPivot.add(flapInboard);

    const flapOutboard = new THREE.Group();
    flapOutboard.position.set(side * 15.2, -0.18, 6.4);
    const flapOutMesh = new THREE.Mesh(new THREE.BoxGeometry(9.4, 0.16, 1.25), wingUpperMat);
    flapOutMesh.rotation.y = -side * 0.34;
    flapOutboard.add(flapOutMesh);
    wingPivot.add(flapOutboard);

    for (const canoeIdx of [0, 1, 2, 3]) {
      const cx = side * (4.6 + canoeIdx * 5.2);
      const cz = 5.4 + canoeIdx * 1.12;
      const canoeGroup = new THREE.Group();
      canoeGroup.position.set(cx, -0.44, cz);
      const canoeBody = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 1.45, 6, 12), accentMat);
      canoeBody.rotation.x = Math.PI / 2;
      const canoeTail = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.95, 10), accentMat);
      canoeTail.rotation.x = Math.PI / 2;
      canoeTail.position.z = 1.02;
      canoeGroup.add(canoeBody, canoeTail);
      wingPivot.add(canoeGroup);
    }

    // Outboard Aileron
    const aileron = new THREE.Group();
    aileron.position.set(side * 23.4, -0.12, 9.1);
    const ailMesh = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.12, 0.90), wingUpperMat);
    ailMesh.rotation.y = -side * 0.36;
    aileron.add(ailMesh);
    wingPivot.add(aileron);

    // 5 Upper-Wing Spoilers / Speedbrake Panels per Wing (flush with wing skin at y=0.168, hinge UP around LE)
    const spoilers: THREE.Group[] = [];
    for (let s = 0; s < 5; s++) {
      const spanFrac = 4.5 + s * 3.4;
      const zChord = 3.2 + s * 0.75;
      const yawAng = -side * (s > 1 ? 0.30 : 0.05);

      const bayStrip = new THREE.Mesh(new THREE.BoxGeometry(2.58, 0.025, 0.88), darkInteriorMat);
      bayStrip.position.set(side * spanFrac, 0.144, zChord + 0.46);
      bayStrip.rotation.y = yawAng;
      wingPivot.add(bayStrip);

      const spGroup = new THREE.Group();
      spGroup.position.set(side * spanFrac, 0.168, zChord);
      spGroup.rotation.y = yawAng;
      const spPanel = new THREE.Mesh(new THREE.BoxGeometry(2.62, 0.022, 0.94), wingUpperMat);
      spPanel.position.set(0, -0.008, 0.47);
      spGroup.add(spPanel);
      wingPivot.add(spGroup);
      spoilers.push(spGroup);
    }

    group.add(wingAssembly);
    wingRefs.push({ side, aileron, flapInboard, flapOutboard, slats, spoilers });
  }

  // =========================================================================
  // 4. EMPENNAGE: VERTICAL STABILIZER + DORSAL FILLET + HINGE-ALIGNED RUDDER + HORIZONTAL STABS
  // =========================================================================
  const vStabGeo = wingBuildHelper(
    [
      [0, -11.4],
      [10.2, -3.4],
      [10.2, -0.3],
      [0, -1.6],
    ],
    0.40
  );
  vStabGeo.rotateZ(Math.PI / 2);
  vStabGeo.translate(-0.20, 0, 0);
  const vStabMesh = new THREE.Mesh(vStabGeo, accentMat);
  vStabMesh.position.set(0, 1.65, 31.8);
  vStabMesh.castShadow = true;
  group.add(vStabMesh);

  // Smooth aerodynamic dorsal root fillet fairing blending fin leading edge seamlessly into fuselage crown
  const dorsalFilletGeo = wingBuildHelper(
    [
      [0.6, -14.4],
      [1.28, -12.6],
      [1.68, -10.8],
      [2.28, -9.6],
      [0.0, -9.2],
    ],
    0.26
  );
  dorsalFilletGeo.rotateZ(Math.PI / 2);
  dorsalFilletGeo.translate(-0.13, 0, 0);
  const dorsalFillet = new THREE.Mesh(dorsalFilletGeo, accentMat);
  dorsalFillet.position.set(0, 1.65, 31.8);
  group.add(dorsalFillet);

  // Rudder mounted inside an inclined hinge group matching the exact swept fin trailing edge (zero separation gap)
  const rudderHingeTilt = Math.atan2(1.3, 10.2);
  const rudderHinge = new THREE.Group();
  rudderHinge.position.set(0, 1.65, 30.2);
  rudderHinge.rotation.x = rudderHingeTilt;

  const rudderGroup = new THREE.Group();
  const rudderGeo = wingBuildHelper(
    [
      [0.35, 0.08],
      [10.05, 0.08],
      [10.05, 1.25],
      [0.35, 2.15],
    ],
    0.26
  );
  rudderGeo.rotateZ(Math.PI / 2);
  rudderGeo.translate(-0.13, 0, 0);
  const rudderMesh = new THREE.Mesh(rudderGeo, accentMat);
  rudderMesh.castShadow = true;
  rudderGroup.add(rudderMesh);
  rudderHinge.add(rudderGroup);
  group.add(rudderHinge);

  const elevators: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const hStabGeo = wingBuildHelper(
      [
        [0, -3.4],
        [side * 9.8, 1.8],
        [side * 9.8, 3.5],
        [0, 1.4],
      ],
      0.26
    );
    const hStab = new THREE.Mesh(hStabGeo, cleanWhiteMat);
    hStab.position.set(side * 0.9, 1.25, 29.2);
    hStab.rotation.z = side * 0.09;
    hStab.castShadow = true;
    group.add(hStab);

    const elevGroup = new THREE.Group();
    elevGroup.position.set(side * 4.8, 1.56, 31.52);
    const elevMesh = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.14, 1.05), cleanWhiteMat);
    elevMesh.rotation.y = -side * 0.42;
    elevMesh.rotation.z = side * 0.09;
    elevGroup.add(elevMesh);
    group.add(elevGroup);
    elevators.push(elevGroup);
  }

  // =========================================================================
  // 5. SCULPTED ROLLS-ROYCE TRENT XWB CURVED NACELLES + CHEVRON + CASCADE REVERSER
  // =========================================================================
  interface TurbofanAssembly {
    fanRotor: THREE.Group;
    reverserSleeve: THREE.Group;
    cascadeRing: THREE.Group;
    blockerDoors: THREE.Group[];
    reverserBlast: THREE.Mesh;
    heatHaze: THREE.Mesh;
  }
  const turbofans: TurbofanAssembly[] = [];
  const heatHazeMeshes: THREE.Mesh[] = [];
  const spinnerTex = createSpinnerSpiralTexture();

  // Shared curved aerodynamic geometries built once for both twin Trent XWB pods
  // 1) Brushed Metallic Rounded Intake Lip (LatheGeometry around Y -> rotated +90 deg X so +Y lathe axis -> -Z or +Z)
  // Using LatheGeometry with points (radius, zLocal) rotated +PI/2 on X maps lathe.y -> world +z!
  const lipPts = [
    new THREE.Vector2(1.24, -2.28),
    new THREE.Vector2(1.26, -2.62),
    new THREE.Vector2(1.30, -2.84),
    new THREE.Vector2(1.36, -2.95),
    new THREE.Vector2(1.42, -2.93),
    new THREE.Vector2(1.45, -2.76),
    new THREE.Vector2(1.465, -2.45),
    new THREE.Vector2(1.465, -2.30),
  ];
  const intakeLipGeo = new THREE.LatheGeometry(lipPts, 36);
  intakeLipGeo.rotateX(Math.PI / 2);

  // 2) Curved Forward Fan Cowl Barrel (smooth aerodynamic mid-body bulge)
  const fwdCowlPts = [
    new THREE.Vector2(1.465, -2.32),
    new THREE.Vector2(1.485, -1.90),
    new THREE.Vector2(1.515, -1.40),
    new THREE.Vector2(1.522, -0.95),
    new THREE.Vector2(1.508, -0.50),
    new THREE.Vector2(1.490, -0.22),
  ];
  const fwdCowlGeo = new THREE.LatheGeometry(fwdCowlPts, 36);
  fwdCowlGeo.rotateX(Math.PI / 2);

  // 3) Inner Acoustic Intake Barrel Liner (backwards & inward dark duct)
  const linerPts = [
    new THREE.Vector2(1.24, -2.32),
    new THREE.Vector2(1.255, -1.85),
    new THREE.Vector2(1.275, -1.10),
    new THREE.Vector2(1.275, -0.25),
  ];
  const intakeLinerGeo = new THREE.LatheGeometry(linerPts, 32);
  intakeLinerGeo.rotateX(Math.PI / 2);

  // 4) Translating Aft Cowl Sleeve (curved boat-tail taper)
  const aftSleevePts = [
    new THREE.Vector2(1.490, -0.23),
    new THREE.Vector2(1.472, 0.25),
    new THREE.Vector2(1.425, 0.78),
    new THREE.Vector2(1.345, 1.32),
    new THREE.Vector2(1.245, 1.78),
    new THREE.Vector2(1.185, 1.98),
  ];
  const aftSleeveGeo = new THREE.LatheGeometry(aftSleevePts, 36);
  aftSleeveGeo.rotateX(Math.PI / 2);

  // 5) Sawtooth Chevron Bypass Nozzle Skirt (16 acoustic serrations) on trailing edge of sleeve
  const chevronSkirtGeo = buildChevronNozzleGeo(1.185, 1.16, 1.11, 1.97, 2.04, 2.26, 16, 4);

  // 6) Core Hot Exhaust Nozzle with 12 inner chevrons + Smooth Aerodynamic Core Plug Cone
  const coreNozzlePts = [
    new THREE.Vector2(0.84, 1.65),
    new THREE.Vector2(0.80, 2.15),
    new THREE.Vector2(0.73, 2.58),
  ];
  const coreNozzleGeo = new THREE.LatheGeometry(coreNozzlePts, 28);
  coreNozzleGeo.rotateX(Math.PI / 2);
  const coreChevronGeo = buildChevronNozzleGeo(0.73, 0.71, 0.67, 2.57, 2.62, 2.78, 12, 3);

  const corePlugPts = [
    new THREE.Vector2(0.01, 2.15),
    new THREE.Vector2(0.45, 2.45),
    new THREE.Vector2(0.46, 2.72),
    new THREE.Vector2(0.36, 3.12),
    new THREE.Vector2(0.20, 3.52),
    new THREE.Vector2(0.03, 3.88),
  ];
  const corePlugGeo = new THREE.LatheGeometry(corePlugPts, 24);
  corePlugGeo.rotateX(Math.PI / 2);

  // 7) Ogive Conical Spinner + Curved Wide-Chord Scimitar Fan Blade
  const spinnerPts = [
    new THREE.Vector2(0.015, -0.82),
    new THREE.Vector2(0.11, -0.68),
    new THREE.Vector2(0.24, -0.45),
    new THREE.Vector2(0.34, -0.18),
    new THREE.Vector2(0.37, 0.05),
  ];
  const spinnerGeo = new THREE.LatheGeometry(spinnerPts, 24);
  spinnerGeo.rotateX(Math.PI / 2);

  const scimitarShape = new THREE.Shape();
  scimitarShape.moveTo(-0.07, 0.28);
  scimitarShape.quadraticCurveTo(-0.15, 0.72, -0.04, 1.24);
  scimitarShape.lineTo(0.11, 1.24);
  scimitarShape.quadraticCurveTo(0.09, 0.74, 0.07, 0.28);
  scimitarShape.closePath();
  const bladeGeo = new THREE.ExtrudeGeometry(scimitarShape, {
    depth: 0.024,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.008,
    bevelSegments: 1,
  });
  bladeGeo.translate(0, 0, -0.012);

  // 8) Sculpted Swept Underwing Engine Pylon Airfoil
  const pylonShape = new THREE.Shape();
  pylonShape.moveTo(-2.35, -0.22);
  pylonShape.quadraticCurveTo(0.0, -0.34, 2.65, -0.06);
  pylonShape.lineTo(2.75, 0.0);
  pylonShape.lineTo(2.65, 0.06);
  pylonShape.quadraticCurveTo(0.0, 0.34, -2.35, 0.22);
  pylonShape.quadraticCurveTo(-2.75, 0.0, -2.35, -0.22);
  const pylonGeo = new THREE.ExtrudeGeometry(pylonShape, {
    depth: 1.55,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 2,
  });
  pylonGeo.rotateX(Math.PI / 2);
  pylonGeo.rotateY(Math.PI / 2);
  normalizeExtrudeWingUvs(pylonGeo, 3.0);

  const cascadeMat = new THREE.MeshStandardMaterial({
    color: '#334155',
    normalMap: nozzlePbr.normalMap,
    normalScale: new THREE.Vector2(0.5, 0.5),
    roughness: 0.45,
    metalness: 0.85,
    envMapIntensity: 1.45,
  });
  const cascadeVaneGeo = new THREE.BoxGeometry(0.18, 0.045, 0.78);
  const blockerDoorGeo = new THREE.BoxGeometry(0.32, 0.34, 0.04);

  for (const side of [-1, 1]) {
    const pod = new THREE.Group();
    pod.name = side < 0 ? 'a350_trent_xwb_left' : 'a350_trent_xwb_right';
    pod.position.set(side * 9.6, -1.82, -4.2);

    // Sculpted swept airfoil pylon connecting nacelle cleanly to underwing structure (top stays below wing upper skin)
    const pylon = new THREE.Mesh(pylonGeo, wingUpperMat);
    pylon.position.set(0, 1.04, 0.95);
    pylon.castShadow = true;
    pod.add(pylon);

    // Aft pylon titanium heat shield fairing above core exhaust
    const pylonHeatShield = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.32, 1.65), titaniumHeatMat);
    pylonHeatShield.position.set(0, 0.96, 2.25);
    pod.add(pylonHeatShield);

    // Curved Stationary Forward Cowl + Brushed Metallic Rounded Lip + Acoustic Liner
    const fwdCowl = new THREE.Mesh(fwdCowlGeo, cleanWhiteMat);
    fwdCowl.castShadow = true;
    fwdCowl.receiveShadow = true;
    const intakeLip = new THREE.Mesh(intakeLipGeo, titaniumLipMat);
    intakeLip.castShadow = true;
    const intakeLiner = new THREE.Mesh(intakeLinerGeo, darkLinerMat);

    // Subtle navy accent trim stripe around forward fan cowl
    const cowlBand = new THREE.Mesh(
      new THREE.TorusGeometry(1.514, 0.018, 8, 36),
      accentMat
    );
    cowlBand.position.z = -1.15;

    // Spinning High-Bypass Fan Rotor (spiral spinner + 22 curved wide-chord scimitar blades)
    const fanRotor = new THREE.Group();
    fanRotor.name = side < 0 ? 'trent_xwb_fan_left' : 'trent_xwb_fan_right';
    fanRotor.position.z = -1.78;

    const spinner = new THREE.Mesh(
      spinnerGeo,
      new THREE.MeshStandardMaterial({ map: spinnerTex, roughness: 0.28, metalness: 0.35 })
    );
    fanRotor.add(spinner);

    const bladeCount = 22;
    const fanBlades = new THREE.InstancedMesh(bladeGeo, fanBladeMat, bladeCount);
    const bDummy = new THREE.Object3D();
    for (let b = 0; b < bladeCount; b++) {
      const ang = (b / bladeCount) * Math.PI * 2;
      bDummy.position.set(0, 0, 0);
      bDummy.rotation.set(0, 0, ang);
      bDummy.rotateY(0.48);
      bDummy.updateMatrix();
      fanBlades.setMatrixAt(b, bDummy.matrix);
    }
    fanBlades.instanceMatrix.needsUpdate = true;
    fanRotor.add(fanBlades);

    // Outlet Guide Vanes (OGV) bypass stator ring behind the rotating fan
    const ogvStators = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.06, 0.88, 0.14),
      darkInteriorMat,
      28
    );
    ogvStators.position.z = -1.25;
    for (let s = 0; s < 28; s++) {
      const ang = (s / 28) * Math.PI * 2;
      bDummy.position.set(Math.cos(ang) * 0.84, Math.sin(ang) * 0.84, 0);
      bDummy.rotation.set(0, 0, ang + Math.PI / 2);
      bDummy.updateMatrix();
      ogvStators.setMatrixAt(s, bDummy.matrix);
    }
    ogvStators.instanceMatrix.needsUpdate = true;

    // 360° Cascade Vane Grille + Internal Blocker Doors (exposed when translating sleeve slides aft)
    const cascadeRing = new THREE.Group();
    cascadeRing.name = side < 0 ? 'cascade_ring_left' : 'cascade_ring_right';
    cascadeRing.position.z = 0.05;
    cascadeRing.visible = false;

    const innerCoreBarrel = new THREE.Mesh(
      new THREE.CylinderGeometry(1.04, 0.96, 1.15, 28),
      darkInteriorMat
    );
    innerCoreBarrel.rotation.x = Math.PI / 2;
    cascadeRing.add(innerCoreBarrel);

    // Circumferential louver rings + forward-deflecting metallic cascade vane ribs (24 radial banks)
    const vaneCount = 24;
    const cascadeVanes = new THREE.InstancedMesh(cascadeVaneGeo, cascadeMat, vaneCount);
    for (let v = 0; v < vaneCount; v++) {
      const ang = (v / vaneCount) * Math.PI * 2;
      bDummy.position.set(Math.cos(ang) * 1.33, Math.sin(ang) * 1.33, 0);
      bDummy.rotation.set(0, 0, ang);
      bDummy.updateMatrix();
      cascadeVanes.setMatrixAt(v, bDummy.matrix);
    }
    cascadeVanes.instanceMatrix.needsUpdate = true;
    cascadeRing.add(cascadeVanes);

    for (const rZ of [-0.32, -0.14, 0.04, 0.22, 0.38]) {
      const louver = new THREE.Mesh(
        new THREE.TorusGeometry(1.33, 0.022, 6, 32),
        titaniumLipMat
      );
      louver.position.z = rZ;
      cascadeRing.add(louver);
    }

    // Internal Blocker Doors (10 hinged paddles swinging shut across the bypass duct)
    const blockerDoors: THREE.Group[] = [];
    for (let bd = 0; bd < 10; bd++) {
      const ang = (bd / 10) * Math.PI * 2;
      const bdPivot = new THREE.Group();
      bdPivot.position.set(Math.cos(ang) * 1.24, Math.sin(ang) * 1.24, 0.32);
      bdPivot.rotation.z = ang;
      const doorMesh = new THREE.Mesh(blockerDoorGeo, cascadeMat);
      doorMesh.position.set(-0.16, 0, 0);
      bdPivot.add(doorMesh);
      cascadeRing.add(bdPivot);
      blockerDoors.push(bdPivot);
    }

    // Translating Thrust Reverser Cowling Sleeve + Sawtooth Chevron Acoustic Nozzle
    const reverserSleeve = new THREE.Group();
    reverserSleeve.name = side < 0 ? 'reverser_sleeve_left' : 'reverser_sleeve_right';
    const aftCowl = new THREE.Mesh(aftSleeveGeo, cleanWhiteMat);
    aftCowl.castShadow = true;
    aftCowl.receiveShadow = true;
    const chevronSkirt = new THREE.Mesh(chevronSkirtGeo, chevronHeatMat);
    chevronSkirt.castShadow = true;
    reverserSleeve.add(aftCowl, chevronSkirt);

    // Core Hot Nozzle (with chevrons) + Sculpted Tear-Drop Core Exhaust Plug
    const coreNozzle = new THREE.Mesh(coreNozzleGeo, titaniumHeatMat);
    const coreChevrons = new THREE.Mesh(coreChevronGeo, chevronHeatMat);
    const corePlug = new THREE.Mesh(corePlugGeo, titaniumHeatMat);

    // Translucent Forward-Outward Cascade Reverser Airflow Plume
    const reverserBlastMat = createReverserAirflowMaterial();
    const blastConeGeo = new THREE.ConeGeometry(2.35, 3.6, 24, 1, true);
    blastConeGeo.translate(0, -1.8, 0);
    blastConeGeo.rotateX(Math.PI / 2); // Flaring forward (-Z) from the cascade slot!
    const reverserBlast = new THREE.Mesh(blastConeGeo, reverserBlastMat);
    reverserBlast.name = side < 0 ? 'reverser_blast_left' : 'reverser_blast_right';
    reverserBlast.position.set(0, 0, 0.15);
    reverserBlast.visible = false;

    // Exhaust Heat-Distortion Haze (NO afterburner flame cones!)
    const heatHazeMat = createHeatDistortionMaterial();
    const hazeGeo = new THREE.ConeGeometry(0.92, 6.2, 16, 1, true);
    hazeGeo.translate(0, -3.1, 0);
    hazeGeo.rotateX(-Math.PI / 2);
    const heatHaze = new THREE.Mesh(hazeGeo, heatHazeMat);
    heatHaze.name = 'exhaust_heat_haze';
    heatHaze.renderOrder = 5;
    heatHaze.frustumCulled = false;
    heatHaze.position.set(0, 0, 3.0);
    heatHazeMeshes.push(heatHaze);

    pod.add(
      fwdCowl,
      intakeLip,
      intakeLiner,
      cowlBand,
      fanRotor,
      ogvStators,
      cascadeRing,
      reverserSleeve,
      coreNozzle,
      coreChevrons,
      corePlug,
      reverserBlast,
      heatHaze
    );
    group.add(pod);
    turbofans.push({
      fanRotor,
      reverserSleeve,
      cascadeRing,
      blockerDoors,
      reverserBlast,
      heatHaze,
    });
  }

  // =========================================================================
  // 6. MULTI-WHEEL BOGIE LANDING GEAR (EXACT computeGearTireDropProfile SYNC)
  // =========================================================================
  const gg = profile.gearGeometry;
  const drop = Math.abs(-gg.wheelBottomOffsetM - gg.hipY); // 2.70m
  const mainWheelRadius = drop * 0.198; // 0.5346m
  const mainAxleDrop = drop - mainWheelRadius; // 2.1654m
  const footX = gg.trackX * 0.66;
  const cosMainStrut = mainAxleDrop / Math.hypot(footX, mainAxleDrop);
  const noseWheelRadius = 0.44;
  const noseAxleDrop = drop - noseWheelRadius; // 2.26m
  const maxOleoTravel = drop * 0.15; // 0.405m

  const gearGroup = new THREE.Group();
  gearGroup.name = 'a350_landing_gear';

  const strutPbr = getAircraftSurfacePbrMaps('landing-strut');
  const tirePbr = getAircraftSurfacePbrMaps('tire-tread');

  const strutMat = new THREE.MeshStandardMaterial({
    color: '#d8dee9',
    normalMap: strutPbr.normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: strutPbr.roughnessMap,
    metalnessMap: strutPbr.metalnessMap,
    roughness: 0.68,
    metalness: 0.88,
    envMapIntensity: 1.32,
  });
  const pistonMat = new THREE.MeshStandardMaterial({
    color: '#f1f5f9',
    roughness: 0.1,
    metalness: 0.96,
    envMapIntensity: 1.72,
  });
  const rubberMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: getTireTreadTexture(),
    normalMap: tirePbr.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    bumpMap: tirePbr.bumpMap,
    bumpScale: 0.02,
    roughnessMap: tirePbr.roughnessMap,
    metalnessMap: tirePbr.metalnessMap,
    roughness: 1.0,
    metalness: 1.0,
    envMapIntensity: 0.75,
  });
  const hubMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    normalMap: strutPbr.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.26,
    metalness: 0.84,
    envMapIntensity: 1.4,
  });

  const a350BrakeDiscMat = new THREE.MeshStandardMaterial({
    color: '#3f3f46',
    metalness: 0.78,
    roughness: 0.42,
  });
  const a350BrakeCherry = new THREE.Color('#7f1d1d');
  const a350BrakeOrange = new THREE.Color('#ff4500');

  const spinningWheels: THREE.Object3D[] = [];
  const createAirlinerWheel = (radius: number, width: number, withBrake: boolean = false) => {
    const wg = new THREE.Group();
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 18), rubberMat);
    tire.rotation.z = Math.PI / 2;
    tire.castShadow = true;
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, width + 0.025, 14), hubMat);
    hub.rotation.z = Math.PI / 2;
    wg.add(tire, hub);
    if (withBrake) {
      const disc = new THREE.Mesh(
        new THREE.CylinderGeometry(radius * 0.52, radius * 0.52, width + 0.036, 14),
        a350BrakeDiscMat
      );
      disc.name = 'gear_brake_disc';
      disc.rotation.z = Math.PI / 2;
      wg.add(disc);
    }
    spinningWheels.push(wg);
    return wg;
  };

  // Dual-wheel Nose Gear
  const nosePivot = new THREE.Group();
  nosePivot.name = 'a350_nose_gear_pivot';
  nosePivot.position.set(0, gg.hipY, gg.noseZ);
  gearGroup.add(nosePivot);

  const noseUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.12, noseAxleDrop * 0.62, 12), strutMat);
  noseUpper.position.set(0, -noseAxleDrop * 0.31, 0);
  const nosePiston = new THREE.Group();
  nosePivot.add(noseUpper, nosePiston);

  const noseFork = new THREE.Group();
  noseFork.position.set(0, -noseAxleDrop, 0);
  nosePiston.add(noseFork);

  const noseLower = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, noseAxleDrop * 0.55, 12), pistonMat);
  noseLower.position.set(0, noseAxleDrop * 0.275, 0);
  const noseAxle = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.85, 8), strutMat);
  noseAxle.rotation.z = Math.PI / 2;

  const noseWheelTires = new THREE.Group();
  noseWheelTires.name = 'nose_wheel_tire';
  const nTireL = createAirlinerWheel(noseWheelRadius, 0.26);
  nTireL.position.x = -0.32;
  const nTireR = createAirlinerWheel(noseWheelRadius, 0.26);
  nTireR.position.x = 0.32;
  noseWheelTires.add(nTireL, nTireR);

  noseFork.add(noseLower, noseAxle, noseWheelTires);

  // Sequential Nose Bay Doors (flush at lower forward fuselage belly y = -2.82m)
  const noseDoorL = new THREE.Group();
  noseDoorL.position.set(-0.62, gg.hipY - 0.96, gg.noseZ + 1.15);
  const noseDoorLMesh = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.05, 2.4), cleanWhiteMat);
  noseDoorLMesh.position.x = 0.29;
  noseDoorL.add(noseDoorLMesh);
  const noseDoorR = new THREE.Group();
  noseDoorR.position.set(0.62, gg.hipY - 0.96, gg.noseZ + 1.15);
  const noseDoorRMesh = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.05, 2.4), cleanWhiteMat);
  noseDoorRMesh.position.x = -0.29;
  noseDoorR.add(noseDoorRMesh);
  gearGroup.add(noseDoorL, noseDoorR);

  // 4-Wheel Tandem Bogie Main Landing Gear (Left & Right at x = ±gg.trackX)
  interface BogieAssembly {
    side: number;
    pivot: THREE.Group;
    piston: THREE.Group;
    bogieBeam: THREE.Group;
    door: THREE.Group;
  }
  const bogieAssemblies: BogieAssembly[] = [];

  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.name = side < 0 ? 'a350_main_gear_left' : 'a350_main_gear_right';
    pivot.position.set(side * gg.trackX, gg.hipY, gg.mainZ);
    gearGroup.add(pivot);

    const upperStrut = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.19, mainAxleDrop * 0.64, 12), strutMat);
    upperStrut.position.set(0, -mainAxleDrop * 0.32, 0);
    upperStrut.castShadow = true;

    const sideStay = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.5, 8), strutMat);
    sideStay.position.set(-side * 1.15, -mainAxleDrop * 0.36, 0.25);
    sideStay.rotation.z = side * 0.72;

    const piston = new THREE.Group();
    const lowerStrut = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.14, mainAxleDrop * 0.52, 12), pistonMat);
    lowerStrut.position.set(0, -mainAxleDrop * 0.74, 0);

    const bogieBeam = new THREE.Group();
    bogieBeam.position.set(0, -mainAxleDrop, 0);
    const beamBar = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.20, 2.05), strutMat);
    const axleFwd = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.55, 8), strutMat);
    axleFwd.rotation.z = Math.PI / 2;
    axleFwd.position.z = -0.82;
    const axleAft = axleFwd.clone();
    axleAft.position.z = 0.82;
    bogieBeam.add(beamBar, axleFwd, axleAft);

    const tireSet = new THREE.Group();
    tireSet.name = side < 0 ? 'main_wheel_tire_left' : 'main_wheel_tire_right';
    for (const bx of [-0.62, 0.62]) {
      for (const bz of [-0.82, 0.82]) {
        const w = createAirlinerWheel(mainWheelRadius, 0.38, true);
        w.position.set(bx, 0, bz);
        tireSet.add(w);
      }
    }
    bogieBeam.add(tireSet);
    piston.add(lowerStrut, bogieBeam);
    pivot.add(upperStrut, sideStay, piston);

    const mainDoor = new THREE.Group();
    mainDoor.position.set(side * (gg.trackX + 0.55), gg.hipY - 0.6, gg.mainZ);
    const mDoorMesh = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.06, 2.4), cleanWhiteMat);
    mDoorMesh.position.x = -side * 0.57;
    mainDoor.add(mDoorMesh);
    gearGroup.add(mainDoor);

    bogieAssemblies.push({ side, pivot, piston, bogieBeam, door: mainDoor });
  }
  group.add(gearGroup);

  // =========================================================================
  // 7. EXTERIOR AIRLINE LIGHTING SYSTEM + GROUND CONTACT SHADOW
  // =========================================================================
  const extLights = createAircraftExternalLightsSystem(group, {
    portNav: { pos: new THREE.Vector3(-29.85, 3.62, 10.82), parent: wingPivots[-1], scale: 1.75 },
    stbdNav: { pos: new THREE.Vector3(29.85, 3.62, 10.82), parent: wingPivots[1], scale: 1.75 },
    tailWhite: { pos: new THREE.Vector3(0, 1.32, 33.42), scale: 1.35 },
    beacons: [
      { pos: new THREE.Vector3(0, 3.04, -3.5), scale: 1.85 },
      { pos: new THREE.Vector3(0, -3.14, 1.5), scale: 1.85 },
    ],
    strobes: [
      { pos: new THREE.Vector3(-29.99, 3.82, 11.12), parent: wingPivots[-1], scale: 2.2 },
      { pos: new THREE.Vector3(29.99, 3.82, 11.12), parent: wingPivots[1], scale: 2.2 },
    ],
    landingLights: [
      { pos: new THREE.Vector3(0, 0.95, -0.2), parent: noseFork, length: 14, radius: 2.2, pitchDownRad: 0.11, scale: 1.85 },
      { pos: new THREE.Vector3(-3.3, -1.75, -8.8), length: 15, radius: 2.4, pitchDownRad: 0.12, scale: 2.0 },
      { pos: new THREE.Vector3(3.3, -1.75, -8.8), length: 15, radius: 2.4, pitchDownRad: 0.12, scale: 2.0 },
    ],
    tailLogoFlood: { pos: new THREE.Vector3(0, 6.2, 29.2), scale: 6.2 },
  });

  const shadow = createAircraftGroundShadow();
  shadow.mesh.scale.set(4.8, 4.4, 1);
  group.add(shadow.mesh);

  const muzzleFlash = new THREE.PointLight('#ffaa22', 0, 1);

  // =========================================================================
  // 8. ANIMATION STATE & REAL-TIME UPDATE HOOKS
  // =========================================================================
  let reverserBlend = 0;
  let lastDaylight = 1.0;
  let lastGearDown = true;
  let lastEcamRedrawSec = -1;

  const updateGear = (
    progress: number,
    wheelSpinDeltaRad: number,
    groundCompression: number = 0,
    steerAngleRad: number = 0,
    noseCompression?: number,
    brakeTempRatio: number = 0
  ) => {
    const p = Math.max(0, Math.min(1, progress));
    gearGroup.visible = p > 0.015;
    if (!gearGroup.visible) return;

    const brakeGlow = THREE.MathUtils.clamp(brakeTempRatio, 0, 1);
    if (brakeGlow > 0.03) {
      a350BrakeDiscMat.emissive.copy(a350BrakeCherry).lerp(a350BrakeOrange, Math.min(1, brakeGlow * 1.15));
      a350BrakeDiscMat.emissiveIntensity = Math.pow(brakeGlow, 1.25) * 2.45;
    } else {
      a350BrakeDiscMat.emissive.setHex(0x000000);
      a350BrakeDiscMat.emissiveIntensity = 0;
    }

    const seqOpen = computeSequentialGearDoorFraction(p);
    const collarOpen = computeGearDoorOpenFraction(p);
    const noseExt = smoothstep01((p - 0.24) / 0.52);
    const mainExt = smoothstep01((p - 0.24) / 0.54);
    const mainComp = p > 0.85 ? Math.max(0, Math.min(1, groundCompression)) : 0;
    const noseComp = p > 0.85 ? Math.max(0, Math.min(1, noseCompression ?? groundCompression)) : 0;

    // A350 nose gear folds AFT into forward widebody wheel well
    nosePivot.rotation.x = -(1 - noseExt) * (Math.PI * 0.505);
    nosePiston.position.y = Math.max(noseComp * maxOleoTravel, (1 - noseExt) * maxOleoTravel * 0.45);
    noseFork.rotation.y = p > 0.8 ? THREE.MathUtils.clamp(steerAngleRad, -0.55, 0.55) : 0;
    lastGearDown = p > 0.72;
    noseDoorL.rotation.z = -seqOpen * Math.PI * 0.54;
    noseDoorR.rotation.z = seqOpen * Math.PI * 0.54;

    for (const b of bogieAssemblies) {
      // A350 4-wheel main bogie swings INWARD toward the belly fairing (never outward under wing)
      b.pivot.rotation.z = -b.side * (1 - mainExt) * (Math.PI * 0.515);
      b.piston.position.y = cosMainStrut * mainComp * maxOleoTravel;
      b.bogieBeam.rotation.z = b.side * (1 - mainExt) * (Math.PI * 0.48);
      b.bogieBeam.rotation.x = p > 0.85 && mainComp < 0.05 ? 0.09 : 0;
      b.door.rotation.z = b.side * collarOpen * Math.PI * 0.54;
    }

    if (wheelSpinDeltaRad !== 0) {
      for (const w of spinningWheels) {
        w.rotation.x -= wheelSpinDeltaRad;
      }
    }
  };

  let lastFanTime = 0;
  let curThrottle = 0.4;

  const updateExhaust = (throttle: number, mach: number, timeSec: number) => {
    curThrottle = Math.max(0, Math.min(1, throttle));
    const dtEst = Math.max(0.001, Math.min(0.05, timeSec - lastFanTime || 0.016));
    lastFanTime = timeSec;
    const fanOmega = 8.0 + curThrottle * 38.0 + reverserBlend * 12.0;
    const hazeInt = computeHeatDistortionIntensity(curThrottle, mach);

    for (const tf of turbofans) {
      tf.fanRotor.rotation.z -= fanOmega * dtEst;

      const mat = tf.heatHaze.material as THREE.ShaderMaterial;
      if (mat.uniforms?.uTime) mat.uniforms.uTime.value = timeSec;
      if (mat.uniforms?.uIntensity) {
        mat.uniforms.uIntensity.value = hazeInt * (0.75 - reverserBlend * 0.35);
      }
      tf.heatHaze.visible = curThrottle > 0.12;
      tf.heatHaze.scale.set(1, 1, 0.65 + curThrottle * 0.55);

      const blastMat = tf.reverserBlast.material as THREE.ShaderMaterial;
      if (blastMat.uniforms?.uTime) blastMat.uniforms.uTime.value = timeSec;
      const blastIntensity = reverserBlend * (0.35 + 0.65 * curThrottle);
      if (blastMat.uniforms?.uIntensity) blastMat.uniforms.uIntensity.value = blastIntensity;
      tf.reverserBlast.visible = reverserBlend > 0.08;
      tf.reverserBlast.scale.set(
        0.72 + reverserBlend * 0.42,
        0.72 + reverserBlend * 0.42,
        0.65 + curThrottle * 0.55
      );
    }
  };

  const updateSurfaces = (
    pitch: number,
    roll: number,
    yaw: number,
    flapsLevel: number,
    airbrake: boolean,
    timeSec: number,
    _aoaDeg: number = 0,
    _bayOpen: boolean = false,
    _firingCannon: boolean = false,
    _mach: number = 0,
    _cobraActive: boolean = false,
    dt: number = 0.016,
    reverseThrustActive: boolean = false,
    isOnGround: boolean = false
  ) => {
    const safeDt = Math.max(0.001, Math.min(0.05, dt));
    const revTarget = reverseThrustActive && isOnGround ? 1 : 0;
    reverserBlend += (revTarget - reverserBlend) * (1 - Math.exp(-safeDt * 6.5));

    // Translating Thrust Reverser Cowling Sleeves + Cascade Vane Grille + Internal Blocker Doors
    for (const tf of turbofans) {
      tf.reverserSleeve.position.z = reverserBlend * 0.84;
      tf.cascadeRing.visible = reverserBlend > 0.03;
      for (const bd of tf.blockerDoors) {
        bd.rotation.y = reverserBlend * 0.92;
      }
    }

    // Elevators & Rudder
    for (const el of elevators) {
      el.rotation.x = THREE.MathUtils.clamp(-pitch * 0.34, -0.34, 0.34);
    }
    rudderGroup.rotation.y = THREE.MathUtils.clamp(yaw * 0.42, -0.42, 0.42);

    // Fowler Flaps, Leading-Edge Slats, Ailerons & Spoilers
    const flapFrac = THREE.MathUtils.clamp(flapsLevel / 3, 0, 1);
    const spoilerCmd = airbrake || (isOnGround && reverseThrustActive) ? 1 : 0;
    for (const w of wingRefs) {
      w.aileron.rotation.x = THREE.MathUtils.clamp(w.side * roll * 0.36, -0.36, 0.36);

      w.flapInboard.position.z = 5.1 + flapFrac * 0.72;
      w.flapInboard.position.y = -0.18 - flapFrac * 0.24;
      w.flapInboard.rotation.x = flapFrac * 0.56;

      w.flapOutboard.position.z = 6.4 + flapFrac * 0.65;
      w.flapOutboard.position.y = -0.18 - flapFrac * 0.20;
      w.flapOutboard.rotation.x = flapFrac * 0.50;

      w.slats.position.z = -flapFrac * 0.38;
      w.slats.position.y = -flapFrac * 0.14;
      w.slats.rotation.x = -flapFrac * 0.22;

      const rollAssist = Math.max(0, w.side * roll) * 0.55;
      const spoilerAngle = Math.min(0.88, Math.max(spoilerCmd * 0.82, rollAssist));
      for (const sp of w.spoilers) {
        sp.rotation.x = -spoilerAngle;
      }
    }

    extLights.update(lastDaylight, timeSec, lastGearDown);
  };

  const updateCockpit = (params: CockpitUpdateParams) => {
    const tPos = THREE.MathUtils.clamp(params.throttle, 0, 1);
    thrustLeverL.rotation.x = -0.35 + tPos * 0.75;
    thrustLeverR.rotation.x = -0.35 + tPos * 0.75;

    const pCmd = THREE.MathUtils.clamp(params.pitch ?? 0, -1, 1);
    const rCmd = THREE.MathUtils.clamp(params.roll ?? 0, -1, 1);
    const yCmd = THREE.MathUtils.clamp(params.yaw ?? 0, -1, 1);
    stickPivotL.rotation.x = -pCmd * 0.22;
    stickPivotL.rotation.z = -rCmd * 0.24;
    stickPivotR.rotation.x = -pCmd * 0.22;
    stickPivotR.rotation.z = -rCmd * 0.24;

    pedalL.position.z = -29.62 - yCmd * 0.05;
    pedalR.position.z = -29.62 + yCmd * 0.05;
    speedbrakeLever.rotation.x = params.airbrake ? 0.52 : -0.18;
    gearLeverPivot.rotation.x = params.gearDown === false ? -0.42 : 0.28;

    const pitchRad = THREE.MathUtils.degToRad(params.pitchDeg ?? 0);
    const rollRad = THREE.MathUtils.degToRad(params.rollDeg ?? 0);
    isisRotor.rotation.z = -rollRad;
    const pitchShift = THREE.MathUtils.clamp(pitchRad * 0.025, -0.022, 0.022);
    isisSky.position.y = 0.017 - pitchShift;
    isisGnd.position.y = -0.017 - pitchShift;
    isisLine.position.y = -pitchShift;

    const dl = THREE.MathUtils.clamp(params.daylightFactor ?? 1, 0.08, 1);
    const sunGlareVal = THREE.MathUtils.clamp(params.sunGlare ?? 0.25, 0, 1);
    winMat.emissiveIntensity = THREE.MathUtils.lerp(0.82, 0.12, dl);
    const efisGlow = THREE.MathUtils.lerp(1.18, 0.72, dl);
    pfdMat.emissiveIntensity = efisGlow;
    ndMat.emissiveIntensity = efisGlow;
    ecamMat.emissiveIntensity = efisGlow;
    efisGlassMat.uniforms.uDaylight.value = dl;
    efisGlassMat.uniforms.uSunGlare.value = sunGlareVal;
    fcuFasciaMat.emissiveIntensity = THREE.MathUtils.lerp(0.76, 0.24, dl);
    hudGlassMat.opacity = THREE.MathUtils.lerp(0.24, 0.12, dl);
    hudGlassMat.emissiveIntensity = THREE.MathUtils.lerp(0.28, 0.12, dl);
    hudSheenMat.uniforms.uDaylight.value = dl;
    hudSheenMat.uniforms.uSunGlare.value = sunGlareVal;

    const flashOn = Math.sin((params.timeSec ?? 0) * 14.0) > 0;
    masterWarnMat.color.set(
      (params.gpwsActive || params.isStalled) && flashOn ? '#ef4444' : '#450a0a'
    );
    masterCautionMat.color.set(
      params.gearTransit ? '#f59e0b' : '#451a03'
    );

    const wetnessVal = THREE.MathUtils.clamp(params.weatherWetness ?? 0, 0, 1);
    const snowVal = params.isPrecipSnow ? 1.0 : 0.0;
    const mistVal = THREE.MathUtils.clamp(params.cloudMist ?? 0, 0, 1);
    const wiperPhaseVal =
      params.wiperPhase !== undefined
        ? THREE.MathUtils.clamp(params.wiperPhase, 0, 1)
        : wetnessVal > 0.06 || snowVal > 0.08 || mistVal > 0.32
        ? 0.5 - 0.5 * Math.cos((params.timeSec ?? 0) * Math.PI * 2.1)
        : 0;
    const wiperAngleVal =
      params.wiperAngleRad !== undefined
        ? params.wiperAngleRad
        : wetnessVal > 0.06 || snowVal > 0.08 || mistVal > 0.32
        ? -1.36 + wiperPhaseVal * 1.12
        : -1.38;
    // Left wiper sweeps +Z outward (+1.38 -> +0.24), Right wiper sweeps symmetrically (-1.38 -> -0.24)
    wiperPivotL.rotation.z = -wiperAngleVal;
    wiperPivotR.rotation.z = wiperAngleVal;

    const reflScale = params.enableReflections === false ? 0.0 : 1.0;
    canopyOpticsMat.uniforms.uTime.value = params.timeSec ?? 0;
    canopyOpticsMat.uniforms.uWetness.value = wetnessVal;
    canopyOpticsMat.uniforms.uSnowMix.value = snowVal;
    canopyOpticsMat.uniforms.uCloudMist.value = mistVal;
    canopyOpticsMat.uniforms.uSunGlare.value = sunGlareVal * reflScale;
    canopyOpticsMat.uniforms.uSpeedStreak.value = THREE.MathUtils.clamp((params.speedKmh ?? 0) / 900, 0.05, 1.0);
    canopyOpticsMat.uniforms.uDaylight.value = dl;
    canopyOpticsMat.uniforms.uWiperPhase.value = wiperPhaseVal;
    canopyOpticsMat.uniforms.uDefogClear.value = THREE.MathUtils.clamp(params.defogLevel ?? 0.85, 0.1, 1.0);
    canopyOpticsMat.uniforms.uReflectScale.value = reflScale;
    if (
      params.sunDirLocalX !== undefined &&
      params.sunDirLocalY !== undefined &&
      params.sunDirLocalZ !== undefined
    ) {
      canopyOpticsMat.uniforms.uSunDirLocal.value.set(
        params.sunDirLocalX,
        params.sunDirLocalY,
        params.sunDirLocalZ
      );
    }

    lastDaylight = dl;
    lastGearDown = params.gearDown ?? lastGearDown;
    extLights.update(lastDaylight, params.timeSec ?? 0, lastGearDown);

    if (params.inCockpit && ecamRes.ctx && (lastEcamRedrawSec < 0 || params.timeSec - lastEcamRedrawSec >= 0.12)) {
      lastEcamRedrawSec = params.timeSec;
      const tatVal = params.stagnationTempCelsius ?? (15 + (params.mach ?? 0.5) * (params.mach ?? 0.5) * 28);
      const oatVal = params.oatCelsius ?? Math.max(-56.5, 15 - ((params.altitudeMeters ?? 0) / 1000) * 6.5);
      drawA350EcamPanel(
        ecamRes.ctx,
        tPos,
        Boolean(params.airbrake),
        params.gearDown ?? true,
        tatVal,
        oatVal
      );
      ecamRes.texture.needsUpdate = true;
    }
  };

  const setCockpitMode = (inCockpit: boolean) => {
    fuselageMesh.visible = !inCockpit;
    radomeSeam.visible = !inCockpit;
    windscreenGroup.visible = !inCockpit;
    racoonMask.visible = !inCockpit;
    winInst.visible = !inCockpit;
    cockpitGroup.visible = inCockpit;
    a350FillLight.visible = inCockpit;
    cockpitFrameGroup.visible = inCockpit;
    hudOverheadMount.visible = inCockpit;
    hudFrame.visible = inCockpit;
    hudCombinerGlass.visible = inCockpit;
    hudCombinerSheen.visible = inCockpit;
    wiperPivotL.visible = inCockpit;
    wiperPivotR.visible = inCockpit;
    canopyOpticsMesh.visible = inCockpit;
  };

  updateGear(0, 0, 0, 0, 0);

  return {
    group,
    afterburnerFlames: [],
    heatHazeMeshes,
    muzzleFlash,
    gearGroup,
    updateGear,
    updateExhaust,
    updateSurfaces,
    updateCockpit,
    setCockpitMode,
  };
}
