import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  applyUnifiedAircraftPbrPass,
  getAircraftGlbModelSpec,
  loadExternalGlbAircraft,
  type AircraftForwardAxis,
} from './aircraftModelLoader';
import {
  buildLoftedBubbleCanopyGeometry,
  buildCanopySillSealGeometry,
  buildCanopyRearDetails,
} from './loftedCanopy';
import {
  buildF16FuselageLatheSection,
  buildAcesIIEjectionSeat,
  buildF16NozzlePetalsAssembly,
  buildF16IntakeSDuctAssembly,
  buildF16WingtipRailAssembly,
} from './f16FractureRig';
import { AircraftConfig } from '../types/flight';
import {
  AircraftMeshBundle,
  CockpitUpdateParams,
  ExhaustGroundClearanceContext,
  ExhaustNozzleSpec,
  AfterburnerRingParams,
  applyLuminousExhaustBlending,
  computeTerrainPlumeDeflection,
  computeLeadingEdgeFlapAngle,
  computeStabilatorPitchAngle,
  computeNozzlePetalPitch,
  computeControlSurfaceBlowbackScale,
  computeGearDoorOpenFraction,
  computeSequentialGearDoorFraction,
  computeHeatDistortionIntensity,
  computeAfterburnerRingParams,
  createHeadlessTextureFallback,
  setMaxAircraftTextureAnisotropy,
  getAircraftSurfacePbrMaps,
  getAircraftNormalTexture,
  getAircraftBumpTexture,
  getAircraftRoughnessTexture,
  getAircraftMetalnessTexture,
  getTireTreadTexture,
  createAircraftSkinTexture,
  getTitaniumHeatTintTexture,
  getGunSootDecalTexture,
  HeatDistortionShader,
  createHeatDistortionMaterial,
  createRealisticExhaustSystem,
  createAircraftExternalLightsSystem,
  createAnimatedLandingGear,
  createAircraftGroundShadow,
  buildCockpitDetailGroup,
} from './jetShared';
import {
  configureSurfaceTexture,
  createF22RamSkinTextureHiRes,
  ensurePlanarBoxUvs,
  normalizeExtrudeWingUvs,
} from './aircraftMaterials';
import {
  Su57TvcNozzleAngles,
  computeSu57TvcNozzleAngles,
  computeSu57LevconAngle,
  createSu57DigitalSplinterTexture,
  buildSu57FelonMesh,
} from './su57Felon';
import {
  createA10GhostGreyTexture,
  buildA10WarthogMesh,
} from './a10Warthog';
import {
  computePlasmaHeatIntensity,
  PlasmaSheathShader,
  createDarkstarThermalTileTexture,
  buildSr72DarkstarMesh,
} from './sr72Darkstar';
import {
  computeF14WingSweepRad,
  createF14TomcatSkinTexture,
  buildF14TomcatMesh,
} from './f14Tomcat';
import {
  createA350LiveryTexture,
  buildA350AirlinerMesh,
} from './a350Airliner';
import { buildX15RocketPlaneMesh } from './x15RocketPlane';

export {
  type AircraftMeshBundle,
  type CockpitUpdateParams,
  type ExhaustGroundClearanceContext,
  type ExhaustNozzleSpec,
  type AfterburnerRingParams,
  type Su57TvcNozzleAngles,
  applyLuminousExhaustBlending,
  computeTerrainPlumeDeflection,
  computeLeadingEdgeFlapAngle,
  computeStabilatorPitchAngle,
  computeNozzlePetalPitch,
  computeGearDoorOpenFraction,
  computeSequentialGearDoorFraction,
  computeHeatDistortionIntensity,
  computeAfterburnerRingParams,
  createHeadlessTextureFallback,
  setMaxAircraftTextureAnisotropy,
  getAircraftSurfacePbrMaps,
  getAircraftNormalTexture,
  getAircraftBumpTexture,
  getAircraftRoughnessTexture,
  getAircraftMetalnessTexture,
  getTireTreadTexture,
  createAircraftSkinTexture,
  getTitaniumHeatTintTexture,
  getGunSootDecalTexture,
  HeatDistortionShader,
  createHeatDistortionMaterial,
  createRealisticExhaustSystem,
  createAnimatedLandingGear,
  createAircraftGroundShadow,
  buildCockpitDetailGroup,
  computeSu57TvcNozzleAngles,
  computeSu57LevconAngle,
  createSu57DigitalSplinterTexture,
  createA10GhostGreyTexture,
  computePlasmaHeatIntensity,
  PlasmaSheathShader,
  createDarkstarThermalTileTexture,
  computeF14WingSweepRad,
  createF14TomcatSkinTexture,
};

import { AIRCRAFT_REGISTRY, AircraftGearFootprint, getAircraftProfile } from '../data/aircraftConfigs';
export { AIRCRAFT_REGISTRY };



export interface F22TvcPaddleAngles {
  leftTopRad: number;
  leftBottomRad: number;
  rightTopRad: number;
  rightBottomRad: number;
}

const F22_TVC_MAX_RAD = (20 * Math.PI) / 180; // ±20 degrees around local +X

/**
 * Compute F-22A F119-PW-100 2D Thrust-Vectoring nozzle paddle angles (±20 deg max).
 * Around Three.js local +X, negative rotation lifts the +Z trailing edge UP (+Y),
 * deflecting exhaust upward to push the tail down and pitch the nose UP (+pitch).
 * Differential roll adds asymmetric vectoring (-side * roll) for crisp post-stall roll authority.
 */
export function computeF22TvcPaddleAngles(
  pitch: number,
  roll: number,
  throttle: number,
  tvcActive: boolean = true
): F22TvcPaddleAngles {
  const safePitch = Number.isFinite(pitch) ? THREE.MathUtils.clamp(pitch, -1, 1) : 0;
  const safeRoll = Number.isFinite(roll) ? THREE.MathUtils.clamp(roll, -1, 1) : 0;
  const safeThr = Number.isFinite(throttle) ? THREE.MathUtils.clamp(throttle, 0, 1) : 0;

  // Throat convergence: paddles pinch slightly inward at low/cruise throttle and flare open for AB
  const convRad = (1 - safeThr) * 0.065;
  const leftVector = tvcActive ? (-safePitch + safeRoll * 0.42) * F22_TVC_MAX_RAD : 0;
  const rightVector = tvcActive ? (-safePitch - safeRoll * 0.42) * F22_TVC_MAX_RAD : 0;

  return {
    leftTopRad: Number(THREE.MathUtils.clamp(leftVector - convRad, -F22_TVC_MAX_RAD, F22_TVC_MAX_RAD).toFixed(4)),
    leftBottomRad: Number(THREE.MathUtils.clamp(leftVector + convRad, -F22_TVC_MAX_RAD, F22_TVC_MAX_RAD).toFixed(4)),
    rightTopRad: Number(THREE.MathUtils.clamp(rightVector - convRad, -F22_TVC_MAX_RAD, F22_TVC_MAX_RAD).toFixed(4)),
    rightBottomRad: Number(THREE.MathUtils.clamp(rightVector + convRad, -F22_TVC_MAX_RAD, F22_TVC_MAX_RAD).toFixed(4)),
  };
}

// Procedural 1024x1024 Thunderbirds / Have Glass V Vertical Tail Livery CanvasTexture
const cachedF16TailTextures: Record<string, THREE.Texture> = {};
function createThunderbirdsTailTexture(isThunderbird: boolean, baseHex: string, redHex: string): THREE.Texture {
  const key = `${isThunderbird ? 'tb' : 'tac'}_${baseHex}_${redHex}`;
  if (cachedF16TailTextures[key]) return cachedF16TailTextures[key];
  if (typeof document === 'undefined') {
    const fb = createHeadlessTextureFallback(baseHex, true);
    cachedF16TailTextures[key] = fb;
    return fb;
  }
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  if (isThunderbird) {
    // Crimson leading edge & top cap scalloped into off-white panel
    ctx.fillStyle = redHex;
    ctx.beginPath();
    ctx.moveTo(0, size);
    ctx.lineTo(0, 0);
    ctx.lineTo(size, 0);
    ctx.lineTo(size, 84);
    ctx.lineTo(580, 84);
    ctx.bezierCurveTo(440, 240, 520, 440, 390, 590);
    ctx.bezierCurveTo(300, 710, 390, 860, 240, size);
    ctx.closePath();
    ctx.fill();

    // Navy Thunderbird circular emblem on white field
    const cx = 620;
    const cy = 490;
    ctx.strokeStyle = '#0f2447';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, 112, 0, Math.PI * 2);
    ctx.stroke();

    // Stylized Thunderbird silhouette inside emblem
    ctx.fillStyle = '#0f2447';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 84);
    ctx.lineTo(cx + 84, cy + 10);
    ctx.lineTo(cx + 32, cy + 8);
    ctx.lineTo(cx + 48, cy + 72);
    ctx.lineTo(cx, cy + 40);
    ctx.lineTo(cx - 48, cy + 72);
    ctx.lineTo(cx - 32, cy + 8);
    ctx.lineTo(cx - 84, cy + 10);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = redHex;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 44);
    ctx.lineTo(cx + 32, cy + 24);
    ctx.lineTo(cx - 32, cy + 24);
    ctx.closePath();
    ctx.fill();

    // Navy stars framing the crest
    const stars = [
      [870, 172], [790, 276], [796, 440], [750, 630], [610, 780], [440, 890],
    ];
    ctx.fillStyle = '#0f2447';
    for (const [sx, sy] of stars) {
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const ang = (i * Math.PI) / 5 - Math.PI / 2;
        const r = i % 2 === 0 ? 28 : 12;
        const px = sx + Math.cos(ang) * r;
        const py = sy + Math.sin(ang) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    }
  } else {
    // Have Glass V / tactical vertical stabilizer panel seams, RAM tip & USAF tail code
    ctx.fillStyle = 'rgba(15, 23, 42, 0.20)';
    ctx.fillRect(0, 0, size, 96);
    ctx.fillRect(760, 144, 224, 780);
    ctx.fillStyle = 'rgba(203, 213, 225, 0.22)';
    ctx.fillRect(84, 136, 856, 36);
    ctx.fillStyle = 'rgba(226, 232, 240, 0.34)';
    ctx.font = 'bold 52px monospace';
    ctx.fillText('AF 91-354', 350, 420);
    ctx.font = 'bold 34px monospace';
    ctx.fillText('57 WG', 420, 480);
  }

  // Shared tail structural panel seams, rudder hinge & rivets
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.28)';
  ctx.lineWidth = 3;
  for (let y = 160; y < size - 64; y += 176) {
    ctx.beginPath();
    ctx.moveTo(28, y);
    ctx.lineTo(size - 28, y);
    ctx.stroke();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.26)';
    for (let x = 44; x < size - 44; x += 26) {
      ctx.fillRect(x, y - 6, 3, 3);
    }
  }
  ctx.beginPath();
  ctx.moveTo(760, 88);
  ctx.lineTo(760, 976);
  ctx.stroke();

  ctx.fillStyle = 'rgba(220, 38, 38, 0.35)';
  ctx.font = 'bold 18px monospace';
  ctx.fillText('NO STEP', 480, 920);

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  cachedF16TailTextures[key] = tex;
  return tex;
}

function createF22RamSkinTexture(hullHex: string, sawtoothHex: string): THREE.Texture {
  return createF22RamSkinTextureHiRes(hullHex, sawtoothHex);
}

function mergeStaticPartGeometries(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (geometries.length === 0) return null;
  const normalized: THREE.BufferGeometry[] = [];
  for (const g of geometries) {
    const nonIdx = g.index ? g.toNonIndexed() : g.clone();
    if (!nonIdx.getAttribute('normal')) nonIdx.computeVertexNormals();
    ensurePlanarBoxUvs(nonIdx, 2.4);
    normalized.push(nonIdx);
  }
  const merged = mergeGeometries(normalized, false);
  for (const ng of normalized) ng.dispose();
  for (const g of geometries) g.dispose();
  return merged;
}

// Detailed 15.06m F-16C Block 50 builder (Have Glass V / Thunderbirds / Stealth)
function buildF16ThunderbirdsMesh(paintSchemeIndex: number): AircraftMeshBundle {
  const group = new THREE.Group();
  group.name = 'fighter_f16';

  const isHaveGlass = paintSchemeIndex === 0;
  const isThunderbirds = paintSchemeIndex === 1;
  const config = AIRCRAFT_REGISTRY[0];
  const paint = config.paintSchemes[paintSchemeIndex] || config.paintSchemes[0];

  const hullColor = isThunderbirds ? '#eef2f6' : paint.hullColor;
  const accentColor = isThunderbirds ? '#d91e2a' : paint.accentColor;
  const navyColor = isThunderbirds ? '#0f2447' : paint.accentColor;
  const radomeColor = isThunderbirds ? '#d91e2a' : isHaveGlass ? '#353c45' : '#16191e';

  const skinTex = createAircraftSkinTexture(hullColor);
  const f16Pbr = getAircraftSurfacePbrMaps('tactical-fighter');
  const nozzlePbr = getAircraftSurfacePbrMaps('titanium-nozzle');
  const heatTintTex = getTitaniumHeatTintTexture();

  const hullMat = new THREE.MeshPhysicalMaterial({
    map: skinTex,
    normalMap: f16Pbr.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    bumpMap: f16Pbr.bumpMap,
    bumpScale: isHaveGlass ? 0.016 : 0.014,
    roughnessMap: f16Pbr.roughnessMap,
    metalnessMap: f16Pbr.metalnessMap,
    color: '#ffffff',
    metalness: isThunderbirds ? 0.44 : isHaveGlass ? 1.0 : 0.92,
    roughness: isThunderbirds ? 0.68 : isHaveGlass ? 0.94 : 0.98,
    clearcoat: isThunderbirds ? 0.68 : isHaveGlass ? 0.3 : 0.2,
    clearcoatRoughness: isThunderbirds ? 0.16 : 0.3,
    envMapIntensity: isHaveGlass ? 1.62 : 1.32,
    iridescence: isHaveGlass ? 0.24 : 0.06,
    iridescenceIOR: 1.34,
    iridescenceThicknessMinimum: 140,
    iridescenceThicknessMaximum: 380,
  });
  const radomeMat = new THREE.MeshPhysicalMaterial({
    color: radomeColor,
    normalMap: f16Pbr.normalMap,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughnessMap: f16Pbr.roughnessMap,
    metalness: isThunderbirds ? 0.3 : 0.26,
    roughness: isThunderbirds ? 0.52 : 0.88,
    clearcoat: isThunderbirds ? 0.65 : 0.18,
    clearcoatRoughness: 0.24,
    envMapIntensity: 1.2,
  });
  const accentMat = new THREE.MeshPhysicalMaterial({
    color: accentColor,
    normalMap: f16Pbr.normalMap,
    normalScale: new THREE.Vector2(0.6, 0.6),
    roughnessMap: f16Pbr.roughnessMap,
    metalness: isThunderbirds ? 0.36 : 0.62,
    roughness: isThunderbirds ? 0.6 : 0.82,
    clearcoat: isThunderbirds ? 0.64 : 0.25,
    envMapIntensity: 1.28,
  });
  const navyMat = new THREE.MeshPhysicalMaterial({
    color: navyColor,
    normalMap: f16Pbr.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: f16Pbr.roughnessMap,
    metalnessMap: f16Pbr.metalnessMap,
    metalness: isThunderbirds ? 0.48 : 0.9,
    roughness: isThunderbirds ? 0.64 : 0.88,
    clearcoat: isThunderbirds ? 0.6 : 0.24,
    envMapIntensity: 1.3,
  });
  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: isHaveGlass ? '#e0a938' : paint.canopyColor,
    metalness: isHaveGlass ? 0.22 : 0.16,
    roughness: 0.035,
    clearcoat: 1.0,
    clearcoatRoughness: 0.025,
    reflectivity: 1.0,
    iridescence: isHaveGlass ? 0.88 : 0.56,
    iridescenceIOR: 1.44,
    iridescenceThicknessMinimum: 240,
    iridescenceThicknessMaximum: 520,
    envMapIntensity: 2.55,
    transparent: true,
    opacity: isHaveGlass ? 0.44 : 0.48,
    side: THREE.DoubleSide,
  });
  const nozzleMat = new THREE.MeshStandardMaterial({
    map: heatTintTex,
    normalMap: nozzlePbr.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    bumpMap: nozzlePbr.bumpMap,
    bumpScale: 0.016,
    roughnessMap: nozzlePbr.roughnessMap,
    metalnessMap: nozzlePbr.metalnessMap,
    color: '#d8dee9',
    metalness: 1.0,
    roughness: 1.0,
    envMapIntensity: 1.78,
  });
  const hardwareMat = new THREE.MeshStandardMaterial({
    color: '#202630',
    normalMap: f16Pbr.normalMap,
    normalScale: new THREE.Vector2(0.5, 0.5),
    metalness: 0.88,
    roughness: 0.3,
    envMapIntensity: 1.45,
  });
  const intakeDarkMat = new THREE.MeshStandardMaterial({
    color: '#07090d',
    roughness: 0.92,
    side: THREE.DoubleSide,
  });

  const muzzleFlash = new THREE.PointLight('#ffaa22', 0, 28);
  muzzleFlash.position.set(-0.62, 0.26, -3.2);
  group.add(muzzleFlash);

  // 1. Named Fracture Rig Fuselage Sections (closed end-caps prevent hollow interiors when detached)
  const fuselageFront = new THREE.Group();
  fuselageFront.name = 'fuselage_front';
  const fuselageMid = new THREE.Group();
  fuselageMid.name = 'fuselage_mid';
  const fuselageRear = new THREE.Group();
  fuselageRear.name = 'fuselage_rear';

  const frontTube = new THREE.Mesh(
    buildF16FuselageLatheSection(
      [
        [0.0, 7.53],
        [0.18, 6.7],
        [0.42, 5.4],
        [0.64, 3.8],
        [0.75, 1.95],
      ],
      24,
      1.14,
      0.80,
      false,
      true
    ),
    hullMat
  );
  fuselageFront.add(frontTube);

  const midTube = new THREE.Mesh(
    buildF16FuselageLatheSection(
      [
        [0.75, 1.95],
        [0.76, 1.8],
        [0.80, -0.4],
        [0.78, -2.65],
      ],
      24,
      1.14,
      0.80,
      true,
      true
    ),
    hullMat
  );
  fuselageMid.add(midTube);

  const rearTube = new THREE.Mesh(
    buildF16FuselageLatheSection(
      [
        [0.78, -2.65],
        [0.78, -3.2],
        [0.70, -5.6],
        [0.58, -6.9],
      ],
      24,
      1.14,
      0.80,
      true,
      true
    ),
    hullMat
  );
  fuselageRear.add(rearTube);

  // Blended Wing-Body (BWB) + Leading-Edge Extension (LEX) forward strake fillets (part of mid fuselage)
  const lexShape = new THREE.Shape();
  lexShape.moveTo(0.32, -4.65);
  lexShape.quadraticCurveTo(0.82, -3.2, 1.24, -0.65);
  lexShape.lineTo(1.28, 3.35);
  lexShape.lineTo(0.54, 4.95);
  lexShape.lineTo(0.32, 4.95);
  lexShape.closePath();
  const lexGeoR = new THREE.ExtrudeGeometry(lexShape, {
    depth: 0.22,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.08,
    bevelSegments: 2,
  });
  lexGeoR.rotateX(Math.PI / 2);
  const lexRight = new THREE.Mesh(lexGeoR, hullMat);
  lexRight.position.set(0, 0.14, 0.2);
  const lexLeft = lexRight.clone();
  lexLeft.scale.set(-1, 1, 1);
  fuselageMid.add(lexRight, lexLeft);

  // 2. Radome Nose Cone + Nose Pitot Tube + AoA Vanes + Static Probes + AIFF Blades
  const noseGeo = new THREE.ConeGeometry(0.42, 2.15, 20);
  noseGeo.rotateX(-Math.PI / 2);
  noseGeo.scale(1.12, 0.80, 1.0);
  const noseCone = new THREE.Mesh(noseGeo, radomeMat);
  noseCone.position.set(0, 0, -6.48);
  fuselageFront.add(noseCone);

  const staticMetalFront: THREE.BufferGeometry[] = [];
  const staticMetalMid: THREE.BufferGeometry[] = [];
  const staticHullRear: THREE.BufferGeometry[] = [];
  const pushWithTransform = (
    list: THREE.BufferGeometry[],
    g: THREE.BufferGeometry,
    px: number,
    py: number,
    pz: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    if (rz) g.rotateZ(rz);
    g.translate(px, py, pz);
    list.push(g);
  };

  // Nose Pitot Tube + Dual AoA vanes + AIFF radar blades on front fuselage
  pushWithTransform(
    staticMetalFront,
    new THREE.CylinderGeometry(0.012, 0.024, 0.88, 8),
    0,
    0,
    -7.88,
    Math.PI / 2
  );
  for (const side of [-1, 1]) {
    pushWithTransform(
      staticMetalFront,
      new THREE.BoxGeometry(0.09, 0.015, 0.07),
      side * 0.43,
      0.03,
      -5.85,
      0,
      side * 0.25
    );
    pushWithTransform(
      staticMetalFront,
      new THREE.CylinderGeometry(0.009, 0.012, 0.24, 6),
      side * 0.37,
      -0.08,
      -6.22,
      Math.PI / 2
    );
  }
  for (let b = 0; b < 4; b++) {
    pushWithTransform(
      staticMetalFront,
      new THREE.BoxGeometry(0.014, 0.065, 0.17),
      -0.195 + b * 0.13,
      0.39,
      -4.55,
      -0.14
    );
  }
  // Ventral UHF blade on front fuselage
  pushWithTransform(staticMetalFront, new THREE.BoxGeometry(0.022, 0.18, 0.22), 0, -0.78, -2.9, -0.25);

  // Refueling receptacle & dorsal antenna on mid fuselage
  pushWithTransform(staticMetalMid, new THREE.BoxGeometry(0.24, 0.02, 0.62), 0, 0.87, 0.45);
  const f16SpineShape = new THREE.Shape();
  f16SpineShape.moveTo(0, -1.35);
  f16SpineShape.lineTo(0.32, -0.45);
  f16SpineShape.lineTo(0.28, 3.6);
  f16SpineShape.lineTo(0.18, 4.95);
  f16SpineShape.lineTo(-0.18, 4.95);
  f16SpineShape.lineTo(-0.28, 3.6);
  f16SpineShape.lineTo(-0.32, -0.45);
  f16SpineShape.closePath();
  const f16SpineGeo = new THREE.ExtrudeGeometry(f16SpineShape, {
    depth: 0.28,
    bevelEnabled: true,
    bevelThickness: 0.11,
    bevelSize: 0.10,
    bevelSegments: 2,
  });
  f16SpineGeo.rotateX(Math.PI / 2);
  normalizeExtrudeWingUvs(f16SpineGeo, 2.8);
  const f16SpineMesh = new THREE.Mesh(f16SpineGeo, hullMat);
  f16SpineMesh.position.set(0, 0.72, 0);
  fuselageMid.add(f16SpineMesh);

  const dorsalUhf = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.24, 0.28), hullMat);
  dorsalUhf.position.set(0, 0.96, -0.45);
  dorsalUhf.rotation.x = 0.28;
  fuselageMid.add(dorsalUhf);

  const centerlinePylon = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.24, 2.1), hullMat);
  centerlinePylon.position.set(0, -0.62, 0.8);
  fuselageMid.add(centerlinePylon);

  // Tailhook & twin ventral strake fins on rear fuselage
  const tailhook = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.028, 1.75, 8), hardwareMat);
  tailhook.position.set(0, -0.42, 6.2);
  tailhook.rotation.x = Math.PI / 2 - 0.08;
  fuselageRear.add(tailhook);
  for (const side of [-1, 1]) {
    pushWithTransform(
      staticHullRear,
      new THREE.BoxGeometry(0.06, 0.66, 1.55),
      side * 0.42,
      -0.58,
      5.8,
      0,
      0,
      side * 0.35
    );
  }

  const mergedMetalFront = mergeStaticPartGeometries(staticMetalFront);
  if (mergedMetalFront) {
    const m = new THREE.Mesh(mergedMetalFront, hardwareMat);
    m.name = 'f16_front_probes_merged';
    fuselageFront.add(m);
  }
  const mergedMetalMid = mergeStaticPartGeometries(staticMetalMid);
  if (mergedMetalMid) {
    const m = new THREE.Mesh(mergedMetalMid, hardwareMat);
    m.name = 'f16_mid_hardware_merged';
    fuselageMid.add(m);
  }
  const mergedRearFins = mergeStaticPartGeometries(staticHullRear);
  if (mergedRearFins) {
    const m = new THREE.Mesh(mergedRearFins, hullMat);
    m.name = 'f16_ventral_fins_merged';
    fuselageRear.add(m);
  }

  // Collar band behind radome (part of front fuselage)
  const noseBandGeo = new THREE.CylinderGeometry(0.56, 0.44, 0.95, 20, 1, true);
  noseBandGeo.rotateX(-Math.PI / 2);
  noseBandGeo.scale(1.14, 0.80, 1.0);
  const noseBand = new THREE.Mesh(noseBandGeo, navyMat);
  noseBand.position.set(0, -0.02, -4.95);
  fuselageFront.add(noseBand);

  // 3. Recessed Belly NSI S-Duct Intake (`f16_nsi_sduct_intake`) + Rotating 14-Blade `intake_fan`
  const intakeRig = buildF16IntakeSDuctAssembly(hullMat, navyMat, hardwareMat, nozzleMat, intakeDarkMat);
  fuselageMid.add(intakeRig.shellGroup);
  const intakeFan = intakeRig.intakeFan;
  const fanBlurMat = intakeRig.fanBlurMat;
  group.add(fuselageFront, fuselageMid, fuselageRear, intakeFan);

  // 4. Multi-Station Lofted Frameless Teardrop Bubble Canopy (`canopy_glass`) + Sill Seal + Rear Hydraulic Actuators
  const f16CanopyOpts = {
    length: 4.32,
    halfWidth: 0.49,
    maxHeight: 0.65,
    stations: 32,
    arcSegments: 22,
    peakRatio: 0.29,
  };
  const canopyGeo = buildLoftedBubbleCanopyGeometry(f16CanopyOpts);
  const canopy = new THREE.Mesh(canopyGeo, canopyMat);
  canopy.name = 'canopy_glass';
  canopy.position.set(0, 0.36, -2.32);
  group.add(canopy);

  const canopyBow = new THREE.Mesh(buildCanopySillSealGeometry(f16CanopyOpts, 0.024), navyMat);
  canopyBow.name = 'f16_canopy_sill_seal';
  canopyBow.position.set(0, 0.36, -2.32);
  group.add(canopyBow);

  const canopyRearFrame = buildCanopyRearDetails(f16CanopyOpts, navyMat, hardwareMat);
  canopyRearFrame.position.set(0, 0.36, -2.32);
  group.add(canopyRearFrame);

  // Crisp ACES II Ejection Seat (`ejection_seat`) with headrest, armor bolsters, pitot horns & yellow-black pull loop
  const seatCushionMat = new THREE.MeshStandardMaterial({
    color: '#2f3b34',
    roughness: 0.88,
    metalness: 0.06,
  });
  const ejectPullMat = new THREE.MeshStandardMaterial({
    color: '#facc15',
    emissive: '#854d0e',
    emissiveIntensity: 0.12,
    roughness: 0.42,
    metalness: 0.18,
  });
  const seatGroup = buildAcesIIEjectionSeat(hardwareMat, seatCushionMat, ejectPullMat);
  seatGroup.position.set(0, 0.50, -2.22);
  group.add(seatGroup);

  const f16Cockpit = buildCockpitDetailGroup({
    position: new THREE.Vector3(0, 0.72, -2.55),
    scale: 1.0,
    hudColorHex: '#00FF41',
    mfdColorHex: '#00FF41',
    visorColorHex: '#eab308',
    helmetColorHex: isHaveGlass ? '#475569' : '#f1f5f9',
    sidestick: true,
    framelessCanopy: true,
    canopyOpticsPreset: 'gold-ito',
  });
  group.add(f16Cockpit.detailGroup);

  // 5. Named Fracture Rig Wings (`wing_l` / `wing_r`) owning hinged LEFs, `flap_l`/`flap_r`, `aileron_l`/`aileron_r`, pylons & LAU-129 rails
  const rightWingShape = new THREE.Shape();
  rightWingShape.moveTo(0.45, -2.5);
  rightWingShape.lineTo(1.25, -0.55);
  rightWingShape.lineTo(4.78, 1.65);
  rightWingShape.lineTo(4.78, 2.75);
  rightWingShape.lineTo(0.65, 2.95);
  rightWingShape.closePath();

  const wingGeoR = new THREE.ExtrudeGeometry(rightWingShape, {
    depth: 0.11,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.02,
  });
  wingGeoR.rotateX(Math.PI / 2);
  normalizeExtrudeWingUvs(wingGeoR, 3.2);

  // Shared ordnance materials (zero duplicate allocations per wing)
  const sharedMissileBodyMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', metalness: 0.44, roughness: 0.32 });
  const sharedSeekerMat = new THREE.MeshPhysicalMaterial({ color: '#0f172a', metalness: 0.8, roughness: 0.08, clearcoat: 1.0 });
  const sharedStripeMat = new THREE.MeshBasicMaterial({ color: '#facc15' });

  const wingFlexRight = new THREE.Group();
  wingFlexRight.name = 'wing_r';
  wingFlexRight.position.set(0.65, 0.04, 0.5);
  const rightWing = new THREE.Mesh(wingGeoR, hullMat);
  rightWing.position.set(-0.65, 0, 0);
  wingFlexRight.add(rightWing);

  const wingFlexLeft = new THREE.Group();
  wingFlexLeft.name = 'wing_l';
  wingFlexLeft.position.set(-0.65, 0.04, 0.5);
  const leftWing = rightWing.clone();
  leftWing.scale.set(-1, 1, 1);
  leftWing.position.set(0.65, 0, 0);
  wingFlexLeft.add(leftWing);

  const lefPivots: THREE.Group[] = [];
  const aileronPivots: { side: number; pivot: THREE.Group }[] = [];
  const flapPivots: { side: number; pivot: THREE.Group }[] = [];

  for (const side of [-1, 1] as const) {
    const wingNode = side < 0 ? wingFlexLeft : wingFlexRight;
    const pivotX = side * 0.65;

    // Underwing flap track fairings & static discharge wicks
    for (const px of [1.55, 2.85]) {
      const pod = new THREE.Mesh(new THREE.CapsuleGeometry(0.042, 0.62, 4, 8), hardwareMat);
      pod.rotation.x = Math.PI / 2;
      pod.position.set(side * px - pivotX, -0.075, 2.42);
      wingNode.add(pod);
    }
    for (let w = 0; w < 3; w++) {
      const wick = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.008, 0.24), hardwareMat);
      wick.position.set(side * (3.55 - w * 0.58) - pivotX, 0.01, 2.85);
      wingNode.add(wick);
    }

    // Articulated Leading Edge Flap (LEF) mounted directly on owning wing
    const lefPivot = new THREE.Group();
    lefPivot.name = side < 0 ? 'leading_edge_flap_left' : 'leading_edge_flap_right';
    lefPivot.position.set(side * 2.95 - pivotX, -0.03, 0.52);
    const lefMesh = new THREE.Mesh(new THREE.BoxGeometry(3.55, 0.065, 0.34), hullMat);
    lefMesh.position.set(0, 0, -0.15);
    lefMesh.rotation.y = -side * 0.56;
    lefPivot.add(lefMesh);
    wingNode.add(lefPivot);
    lefPivots.push(lefPivot);

    // Wingtip navy accent band
    const tipBandNavy = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.14, 1.25), navyMat);
    tipBandNavy.position.set(side * 4.35 - pivotX, -0.03, 2.15);
    wingNode.add(tipBandNavy);

    // Inboard trailing-edge Flap (`flap_l` / `flap_r`) hinged cleanly along z = 2.75
    const flapPivot = new THREE.Group();
    flapPivot.name = side < 0 ? 'flap_l' : 'flap_r';
    flapPivot.position.set(side * 1.82 - pivotX, -0.05, 2.75);
    const flapMesh = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.072, 0.42), accentMat);
    flapMesh.position.set(0, 0, 0.21);
    flapPivot.add(flapMesh);
    wingNode.add(flapPivot);
    flapPivots.push({ side, pivot: flapPivot });

    // Outboard trailing-edge Aileron (`aileron_l` / `aileron_r`) hinged cleanly along z = 2.75
    const aileronPivot = new THREE.Group();
    aileronPivot.name = side < 0 ? 'aileron_l' : 'aileron_r';
    aileronPivot.position.set(side * 3.12 - pivotX, -0.05, 2.75);
    const aileronMesh = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.07, 0.40), accentMat);
    aileronMesh.position.set(0, 0, 0.20);
    aileronPivot.add(aileronMesh);
    wingNode.add(aileronPivot);
    aileronPivots.push({ side, pivot: aileronPivot });

    // Underwing Station Pylon + AIM-120C
    const ordnanceGroup = new THREE.Group();
    ordnanceGroup.name = 'f16_underwing_ordnance';
    const uPylon = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.24, 1.38), hullMat);
    uPylon.position.set(side * 2.82 - pivotX, -0.18, 1.28);
    const uRail = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 1.55), hardwareMat);
    uRail.position.set(side * 2.82 - pivotX, -0.32, 1.28);
    const uBody = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.066, 2.85, 10), sharedMissileBodyMat);
    uBody.rotation.x = Math.PI / 2;
    uBody.position.set(side * 2.82 - pivotX, -0.41, 1.24);
    const uNose = new THREE.Mesh(new THREE.ConeGeometry(0.066, 0.32, 10), radomeMat);
    uNose.rotation.x = -Math.PI / 2;
    uNose.position.set(side * 2.82 - pivotX, -0.41, -0.34);
    ordnanceGroup.add(uPylon, uRail, uBody, uNose);
    wingNode.add(ordnanceGroup);

    // Wingtip LAU-129 Missile Launch Rail + AIM-9X
    wingNode.add(
      buildF16WingtipRailAssembly(accentMat, hardwareMat, sharedMissileBodyMat, sharedSeekerMat, sharedStripeMat, side, pivotX)
    );
  }
  group.add(wingFlexLeft, wingFlexRight);

  // M61A1 Vulcan rotary cannon fairing + recessed gun port slot on port wing-root strake
  const gunFairing = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 1.15, 10), hardwareMat);
  gunFairing.rotation.x = Math.PI / 2;
  gunFairing.position.set(-0.62, 0.25, -2.15);
  const gunSlot = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.065, 0.42), intakeDarkMat);
  gunSlot.name = 'f16_m61a1_gun_slot';
  gunSlot.position.set(-0.64, 0.28, -2.62);

  const gunSootDecal = new THREE.Mesh(
    new THREE.PlaneGeometry(0.32, 1.45),
    new THREE.MeshBasicMaterial({
      map: getGunSootDecalTexture(),
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })
  );
  gunSootDecal.rotation.x = -Math.PI / 2;
  gunSootDecal.position.set(-0.64, 0.31, -1.25);

  const centerlineTank = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 3.6, 6, 12), hullMat);
  centerlineTank.rotation.x = Math.PI / 2;
  centerlineTank.position.set(0, -0.82, 0.8);
  const tankBrace = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.12, 0.92), hardwareMat);
  tankBrace.position.set(0, -0.58, 0.8);
  fuselageMid.add(gunFairing, gunSlot, gunSootDecal, centerlineTank, tankBrace);

  // 6. All-Moving Pivoted Horizontal Stabilators (`stabilator_l` / `stabilator_r`)
  const stabShape = new THREE.Shape();
  stabShape.moveTo(0.0, -0.55);
  stabShape.lineTo(2.2, 0.8);
  stabShape.lineTo(2.2, 1.5);
  stabShape.lineTo(0.1, 1.4);
  stabShape.closePath();
  const stabGeo = new THREE.ExtrudeGeometry(stabShape, { depth: 0.08, bevelEnabled: false });
  stabGeo.rotateX(Math.PI / 2);
  normalizeExtrudeWingUvs(stabGeo, 2.8);

  const stabPivots: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const sPivot = new THREE.Group();
    sPivot.name = side < 0 ? 'stabilator_l' : 'stabilator_r';
    sPivot.position.set(side * 0.58, -0.04, 5.45);
    const sMesh = new THREE.Mesh(stabGeo, hullMat);
    if (side < 0) sMesh.scale.set(-1, 1, 1);
    const stabTip = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.1, 0.72), accentMat);
    stabTip.position.set(side * 1.94, -0.02, 0.95);
    sPivot.add(sMesh, stabTip);
    group.add(sPivot);
    stabPivots.push(sPivot);
  }

  // 7. Tall Swept Vertical Stabilizer + Animated Rudder + Strobe Beacon
  const tailTex = createThunderbirdsTailTexture(isThunderbirds, hullColor, accentColor);
  const tailMat = new THREE.MeshPhysicalMaterial({
    map: tailTex,
    normalMap: f16Pbr.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: f16Pbr.roughnessMap,
    metalnessMap: f16Pbr.metalnessMap,
    roughness: isThunderbirds ? 0.65 : 0.94,
    metalness: isThunderbirds ? 0.42 : isHaveGlass ? 0.95 : 0.85,
    clearcoat: isThunderbirds ? 0.68 : 0.25,
    clearcoatRoughness: 0.2,
    envMapIntensity: 1.35,
    side: THREE.DoubleSide,
  });

  const finHeight = 3.1;
  const finRoot = 3.2;
  const finTip = 1.35;
  const finGeom = new THREE.BufferGeometry();
  const ht = 0.055;
  const zRootLead = 2.6;
  const zRootTrail = zRootLead + finRoot;
  const zTipLead = 5.05;
  const zTipTrail = zTipLead + finTip;
  const yBot = 0.55;
  const yTop = yBot + finHeight;

  const verts = new Float32Array([
    ht, yBot, zRootLead,  ht, yBot, zRootTrail,  ht, yTop, zTipTrail,
    ht, yBot, zRootLead,  ht, yTop, zTipTrail,   ht, yTop, zTipLead,
    -ht, yBot, zRootTrail, -ht, yBot, zRootLead, -ht, yTop, zTipLead,
    -ht, yBot, zRootTrail, -ht, yTop, zTipLead,  -ht, yTop, zTipTrail,
    -ht, yTop, zTipLead, ht, yTop, zTipLead, ht, yTop, zTipTrail,
    -ht, yTop, zTipLead, ht, yTop, zTipTrail, -ht, yTop, zTipTrail,
  ]);
  const uvs = new Float32Array([
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
    1, 0,  0, 0,  0, 1,
    1, 0,  0, 1,  1, 1,
    0, 1,  0, 1,  1, 1,
    0, 1,  1, 1,  1, 1,
  ]);
  finGeom.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  finGeom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  finGeom.computeVertexNormals();

  const vFin = new THREE.Mesh(finGeom, tailMat);
  const leadDx = zTipLead - zRootLead;
  const leadDy = yTop - yBot;
  const leadLen = Math.hypot(leadDx, leadDy);
  const finLeadBar = new THREE.Mesh(new THREE.BoxGeometry(0.12, leadLen, 0.2), accentMat);
  finLeadBar.position.set(0, (yBot + yTop) / 2, (zRootLead + zTipLead) / 2);
  finLeadBar.rotation.x = Math.atan2(leadDx, leadDy);

  const rudderPivot = new THREE.Group();
  rudderPivot.name = 'rudder';
  rudderPivot.position.set(0, yBot + finHeight * 0.45, zRootTrail * 0.55 + zTipTrail * 0.45);
  const rudderMesh = new THREE.Mesh(new THREE.BoxGeometry(0.08, finHeight * 0.72, 0.48), accentMat);
  rudderMesh.position.set(0, 0, 0.24);
  rudderMesh.rotation.x = 0.22;
  rudderPivot.add(rudderMesh);

  const f16TailLightsRef = createAircraftExternalLightsSystem(group, {
    portNav: { pos: new THREE.Vector3(-5.04, 0.03, 1.72), scale: 0.85 },
    stbdNav: { pos: new THREE.Vector3(5.04, 0.03, 1.72), scale: 0.85 },
    tailWhite: { pos: new THREE.Vector3(0, yTop + 0.04, zTipTrail - 0.16), scale: 0.68 },
    beacons: [
      { pos: new THREE.Vector3(0, 0.92, -0.3), scale: 0.95 },
      { pos: new THREE.Vector3(0, -0.82, -2.9), scale: 0.9 },
    ],
    strobes: [
      { pos: new THREE.Vector3(0, yTop + 0.08, zTipTrail - 0.18), scale: 1.1 },
      { pos: new THREE.Vector3(-5.04, 0.04, 2.72), scale: 0.95 },
      { pos: new THREE.Vector3(5.04, 0.04, 2.72), scale: 0.95 },
    ],
    landingLights: [
      { pos: new THREE.Vector3(0, -0.76, -3.72), length: 11, radius: 1.75, pitchDownRad: 0.14, scale: 1.15 },
    ],
  });
  fuselageRear.add(vFin, finLeadBar);
  group.add(rudderPivot);

  // 8. F110-GE-129 Heat-Tinted Convergent-Divergent Iris Nozzle (`nozzle_petals` at hinge pivot z = 6.92)
  const nozzleOuter = new THREE.Mesh(new THREE.CylinderGeometry(0.57, 0.50, 0.85, 22, 1, true), nozzleMat);
  nozzleOuter.rotation.x = Math.PI / 2;
  nozzleOuter.position.set(0, 0, 7.12);
  const burnerLiner = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.43, 0.74, 16, 1, true), intakeDarkMat);
  burnerLiner.rotation.x = Math.PI / 2;
  burnerLiner.position.set(0, 0, 7.08);
  const flameholderCone = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.45, 12), hardwareMat);
  flameholderCone.rotation.x = Math.PI / 2;
  flameholderCone.position.set(0, 0, 6.9);
  fuselageRear.add(nozzleOuter, burnerLiner, flameholderCone);

  const nozzleRig = buildF16NozzlePetalsAssembly(nozzleMat, hardwareMat);
  nozzleRig.group.position.set(0, 0, 6.92);
  group.add(nozzleRig.group);
  let currentPetalPitch = -0.18;
  const syncNozzlePetalMatrices = nozzleRig.syncPitch;

  // Split Dorsal Airbrakes tucked flush against aft engine shroud
  const speedbrakePivots: { side: number; pivot: THREE.Group }[] = [];
  for (const side of [-1, 1]) {
    const sbPivot = new THREE.Group();
    sbPivot.position.set(side * 0.49, 0.06, 6.22);
    const sbMesh = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.24, 0.88), accentMat);
    sbMesh.position.set(0, 0, 0.44);
    sbMesh.rotation.z = -side * 0.12;
    const sbRod = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.36, 6), hardwareMat);
    sbRod.rotation.z = Math.PI / 2;
    sbRod.position.set(-side * 0.14, 0, 0.42);
    sbPivot.add(sbMesh, sbRod);
    fuselageRear.add(sbPivot);
    speedbrakePivots.push({ side, pivot: sbPivot });
  }

  // Low-Visibility Formation Slime Lights (matte yellow-green at noon, auto-glowing at dusk/night)
  const slimeMat = new THREE.MeshStandardMaterial({
    color: '#a3b14f',
    emissive: '#bef264',
    emissiveIntensity: 0.14,
    roughness: 0.52,
    metalness: 0.08,
  });
  for (const side of [-1, 1]) {
    const noseSlim = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.055, 0.72), slimeMat);
    noseSlim.position.set(side * 0.66, 0.06, -4.05);
    group.add(noseSlim);
  }
  const tailSlim = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.06, 0.75), slimeMat);
  tailSlim.position.set(0, yTop - 0.42, zTipTrail - 0.55);
  group.add(tailSlim);

  const exhaust = createRealisticExhaustSystem(
    group,
    [{ position: new THREE.Vector3(0, 0, 7.45), radius: 0.46, length: 4.9 }],
    '#fb923c',
    '#c4b5fd'
  );

  // 9. Articulated Retractable Tricycle Landing Gear (exact -2.00m tire-to-ground contact)
  const f16GearGeo = getAircraftProfile('f16').gearGeometry;
  const gearSystem = createAnimatedLandingGear(-2.0, f16GearGeo.noseZ, f16GearGeo.mainZ, f16GearGeo.trackX, f16GearGeo.hipY);
  group.add(gearSystem.gearGroup);

  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.name !== 'cockpit_hud_combiner_glass' && obj.material !== tailMat) {
      if (obj.userData.noShadow || obj.name.startsWith('aircraft_landing_light_cone')) {
        obj.castShadow = false;
        obj.receiveShadow = false;
        return;
      }
      const mat = obj.material as THREE.Material;
      if (!(mat instanceof THREE.ShaderMaterial) && (!mat.transparent || mat === canopyMat)) {
        obj.castShadow = true;
        obj.receiveShadow = !obj.userData.disableSelfShadow && mat !== canopyMat;
      }
    }
  });

  const cockpitOccludingMeshes: THREE.Object3D[] = [canopy, canopyBow, canopyRearFrame, seatGroup, ...f16Cockpit.occludingMeshes];
  let lastDaylight = 1.0;
  let lastGearDown = true;
  let currentWingFlex = 0;
  let lastThrottle = 0.5;

  const updateSurfaces = (
    pitch: number,
    roll: number,
    yaw: number,
    flapsLevel: number,
    airbrake: boolean,
    timeSec: number,
    aoaDeg: number = 2.0,
    _bayOpen: boolean = false,
    _firingCannon: boolean = false,
    _mach: number = 0.65,
    _cobraActive: boolean = false,
    dt: number = 1 / 60,
    _reverseThrustActive: boolean = false,
    _isOnGround: boolean = false,
    airDensityRatio: number = 1.0
  ) => {
    const safeDt = Math.max(0.001, Math.min(dt, 0.05));
    const surfAlpha = 1 - Math.exp(-safeDt * 17.5);
    const slowAlpha = 1 - Math.exp(-safeDt * 15.0);
    const blowback = computeControlSurfaceBlowbackScale(_mach, airDensityRatio);

    const stabTarget = computeStabilatorPitchAngle(pitch) * blowback;
    for (const sp of stabPivots) {
      sp.rotation.x = THREE.MathUtils.lerp(sp.rotation.x, stabTarget, surfAlpha);
    }

    const flapBase = flapsLevel * 0.16;
    for (const fp of flapPivots) {
      const target = flapBase - fp.side * roll * 0.16 * blowback;
      fp.pivot.rotation.x = THREE.MathUtils.lerp(fp.pivot.rotation.x, target, surfAlpha);
    }
    for (const ap of aileronPivots) {
      const target = -ap.side * roll * 0.42 * blowback;
      ap.pivot.rotation.x = THREE.MathUtils.lerp(ap.pivot.rotation.x, target, surfAlpha);
    }

    const lefTarget = computeLeadingEdgeFlapAngle(aoaDeg, flapsLevel);
    for (const lp of lefPivots) {
      lp.rotation.x = THREE.MathUtils.lerp(lp.rotation.x, lefTarget, slowAlpha);
    }

    rudderPivot.rotation.y = THREE.MathUtils.lerp(
      rudderPivot.rotation.y,
      -yaw * 0.42 * blowback,
      surfAlpha
    );

    const sbTarget = airbrake ? 0.68 * Math.max(0.75, blowback) : 0;
    for (const sb of speedbrakePivots) {
      sb.pivot.rotation.y = THREE.MathUtils.lerp(sb.pivot.rotation.y, sb.side * sbTarget, slowAlpha);
    }

    f16TailLightsRef.update(lastDaylight, timeSec, lastGearDown);

    // Rotate compressor fan blades & fade in radial motion-blur disc at high RPM
    intakeFan.rotation.z += safeDt * (6.0 + lastThrottle * 46.0);
    fanBlurMat.opacity = Math.max(0, Math.min(0.48, (lastThrottle - 0.25) * 0.65));

    // Subtle aeroelastic wing flex driven by G-load + turbulence micro-vibration
    const wingFlexAlpha = 1 - Math.exp(-safeDt * 11.0);
    const flexTarget = currentWingFlex + Math.sin(timeSec * 22.0) * 0.0018 * Math.min(1, _mach);
    wingFlexRight.rotation.z = THREE.MathUtils.lerp(wingFlexRight.rotation.z, flexTarget, wingFlexAlpha);
    wingFlexLeft.rotation.z = THREE.MathUtils.lerp(wingFlexLeft.rotation.z, -flexTarget, wingFlexAlpha);
  };

  const updateExhaustWithPetals = (
    throttle: number,
    mach: number,
    timeSec: number,
    airDensityRatio?: number,
    altitudeMeters?: number,
    groundClearance?: ExhaustGroundClearanceContext
  ) => {
    lastThrottle = Math.max(0, Math.min(1, throttle));
    exhaust.update(throttle, mach, timeSec, airDensityRatio, altitudeMeters, groundClearance);
    const targetPetalPitch = computeNozzlePetalPitch(throttle);
    if (Math.abs(targetPetalPitch - currentPetalPitch) > 0.0005) {
      currentPetalPitch = THREE.MathUtils.lerp(currentPetalPitch, targetPetalPitch, 0.25);
      syncNozzlePetalMatrices(currentPetalPitch);
    }
  };

  return {
    group,
    afterburnerFlames: exhaust.flames,
    heatHazeMeshes: exhaust.heatHazeMeshes,
    muzzleFlash,
    gearGroup: gearSystem.gearGroup,
    updateGear: gearSystem.update,
    updateExhaust: updateExhaustWithPetals,
    updateSurfaces,
    updateCockpit: (params) => {
      f16Cockpit.update(params);
      lastDaylight = params.daylightFactor ?? 1.0;
      lastGearDown = params.gearDown ?? true;
      currentWingFlex = THREE.MathUtils.clamp((params.gForce - 1.0) * 0.0085, -0.025, 0.068);
      // Auto-brighten low-vis yellow-green formation slime lights at sunset & night
      const slimeGlow = THREE.MathUtils.clamp(1.25 - lastDaylight * 1.15, 0.08, 1.35);
      slimeMat.emissiveIntensity = slimeGlow;
      f16TailLightsRef.update(lastDaylight, params.timeSec ?? 0, lastGearDown);
    },
    setCockpitMode: (inCockpit: boolean) => {
      for (const m of cockpitOccludingMeshes) {
        m.visible = !inCockpit;
      }
      f16Cockpit.setInteriorVisible(inCockpit);
    },
  };
}

// Detailed 18.92m Lockheed Martin F-22A Raptor builder (chined stealth planform, caret intakes, sawtooth RAM, gold ITO canopy, internal bays, 2D-TVC)
function buildF22RaptorMesh(paintSchemeIndex: number): AircraftMeshBundle {
  const group = new THREE.Group();
  group.name = 'fighter_f22';

  const config = AIRCRAFT_REGISTRY[1];
  const paint = config.paintSchemes[paintSchemeIndex] || config.paintSchemes[0];
  const isMetallicRam = paintSchemeIndex === 0;

  const ramSkinTex = createF22RamSkinTexture(paint.hullColor, paint.accentColor);
  const ramPbr = getAircraftSurfacePbrMaps('stealth-ram');
  const nozzlePbr = getAircraftSurfacePbrMaps('titanium-nozzle');
  const heatTintTex = getTitaniumHeatTintTexture();

  // Metallic silver-grey RAM stealth coating (high metalness + satin roughness + contrasting dielectric sawtooth)
  const hullMat = new THREE.MeshPhysicalMaterial({
    map: ramSkinTex,
    normalMap: ramPbr.normalMap,
    normalScale: new THREE.Vector2(0.72, 0.72),
    bumpMap: ramPbr.bumpMap,
    bumpScale: 0.01,
    roughnessMap: ramPbr.roughnessMap,
    metalnessMap: ramPbr.metalnessMap,
    color: '#ffffff',
    metalness: isMetallicRam ? 1.0 : paintSchemeIndex === 2 ? 0.88 : 0.65,
    roughness: isMetallicRam ? 0.92 : 0.96,
    clearcoat: isMetallicRam ? 0.28 : 0.22,
    clearcoatRoughness: 0.3,
    iridescence: isMetallicRam ? 0.26 : 0.12,
    iridescenceIOR: 1.36,
    iridescenceThicknessMinimum: 140,
    iridescenceThicknessMaximum: 420,
    envMapIntensity: isMetallicRam ? 1.58 : 1.36,
  });

  // Lighter-grey Sawtooth RAM tape & leading-edge dielectric trim (matte finish contrasting metallic RAM)
  const sawtoothMat = new THREE.MeshPhysicalMaterial({
    color: paint.accentColor,
    normalMap: ramPbr.normalMap,
    normalScale: new THREE.Vector2(0.5, 0.5),
    roughnessMap: ramPbr.roughnessMap,
    metalness: isMetallicRam ? 0.24 : 0.2,
    roughness: 0.95,
    clearcoat: 0.14,
    envMapIntensity: 1.05,
  });

  const radomeMat = new THREE.MeshPhysicalMaterial({
    color: isMetallicRam ? '#5e6873' : paint.hullColor,
    normalMap: ramPbr.normalMap,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughnessMap: ramPbr.roughnessMap,
    metalness: 0.34,
    roughness: 0.82,
    clearcoat: 0.26,
    envMapIntensity: 1.3,
  });

  // Rich Gold/Amber ITO radar-absorbent bubble canopy
  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: paint.canopyColor || '#e5a928',
    metalness: 0.16,
    roughness: 0.03,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    reflectivity: 1.0,
    iridescence: 0.85,
    iridescenceIOR: 1.42,
    envMapIntensity: 2.5,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
  });

  const nozzleMat = new THREE.MeshStandardMaterial({
    map: heatTintTex,
    normalMap: nozzlePbr.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    bumpMap: nozzlePbr.bumpMap,
    bumpScale: 0.015,
    roughnessMap: nozzlePbr.roughnessMap,
    metalnessMap: nozzlePbr.metalnessMap,
    color: '#cfd6e0',
    metalness: 1.0,
    roughness: 1.0,
    envMapIntensity: 1.78,
  });

  const hardwareMat = new THREE.MeshStandardMaterial({
    color: '#1e242c',
    normalMap: ramPbr.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    metalness: 0.86,
    roughness: 0.32,
    envMapIntensity: 1.42,
  });

  const intakeDarkMat = new THREE.MeshStandardMaterial({
    color: '#06080c',
    roughness: 0.94,
    metalness: 0.12,
    side: THREE.DoubleSide,
  });

  const muzzleFlash = new THREE.PointLight('#ffaa22', 0, 28);
  muzzleFlash.position.set(1.02, 0.28, -3.5);
  group.add(muzzleFlash);

  // 1. Blended Chined Stealth Fuselage with Smooth Nose/Tail Thickness Taper (z: -9.46m tip to +8.95m tailcone)
  const chineHullShape = new THREE.Shape();
  chineHullShape.moveTo(0, -9.46); // Sharp diamond radome tip
  chineHullShape.lineTo(0.46, -7.85);
  chineHullShape.lineTo(0.92, -5.60); // Forebody chine edge
  chineHullShape.lineTo(1.22, -3.35); // Caret intake outer shoulder
  chineHullShape.lineTo(1.75, -1.65); // Wing-root LERX blend
  chineHullShape.lineTo(1.78, 5.15);
  chineHullShape.lineTo(1.52, 7.65); // Engine bay shoulder
  chineHullShape.lineTo(1.28, 8.62); // Outer nozzle shroud
  chineHullShape.lineTo(0.45, 8.62); // Twin-engine center tailcone notch
  chineHullShape.lineTo(0.0, 8.95);
  chineHullShape.lineTo(-0.45, 8.62);
  chineHullShape.lineTo(-1.28, 8.62);
  chineHullShape.lineTo(-1.52, 7.65);
  chineHullShape.lineTo(-1.78, 5.15);
  chineHullShape.lineTo(-1.75, -1.65);
  chineHullShape.lineTo(-1.22, -3.35);
  chineHullShape.lineTo(-0.92, -5.60);
  chineHullShape.lineTo(-0.46, -7.85);
  chineHullShape.closePath();

  const chineDeckGeo = new THREE.ExtrudeGeometry(chineHullShape, {
    depth: 0.26,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.10,
    bevelSegments: 2,
  });
  chineDeckGeo.rotateX(Math.PI / 2);
  chineDeckGeo.translate(0, 0.13, 0); // Center vertically around y = 0

  // Taper chined deck thickness smoothly toward needle nose tip and aft nozzle shroud (eliminates blunt nose step)
  const chinePosAttr = chineDeckGeo.getAttribute('position');
  for (let i = 0; i < chinePosAttr.count; i++) {
    const vx = chinePosAttr.getX(i);
    const vy = chinePosAttr.getY(i);
    const vz = chinePosAttr.getZ(i);
    const noseT = Math.max(0, Math.min(1, (vz + 9.46) / 3.65));
    const noseSmooth = noseT * noseT * (3 - 2 * noseT);
    const tailT = Math.max(0, Math.min(1, (8.95 - vz) / 2.65));
    const tailSmooth = tailT * tailT * (3 - 2 * tailT);
    const yScale = (0.04 + 0.96 * noseSmooth) * (0.72 + 0.28 * tailSmooth);
    // Subtle diamond chine ridge camber toward center spine
    const centerCamber = Math.max(0, 1 - Math.abs(vx) / 1.45) * 0.08 * noseSmooth;
    chinePosAttr.setY(i, vy * yScale + centerCamber);
  }
  chinePosAttr.needsUpdate = true;
  chineDeckGeo.computeVertexNormals();
  normalizeExtrudeWingUvs(chineDeckGeo, 3.2);

  const chineDeck = new THREE.Mesh(chineDeckGeo, hullMat);
  group.add(chineDeck);

  // Seamless continuous forebody-to-spine Lathe loft + flush radome nosecone
  const spinePts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 9.46),
    new THREE.Vector2(0.22, 8.2),
    new THREE.Vector2(0.46, 6.7),
    new THREE.Vector2(0.60, 4.9),
    new THREE.Vector2(0.66, 2.8),
    new THREE.Vector2(0.66, 0.2),
    new THREE.Vector2(0.62, -3.2),
    new THREE.Vector2(0.50, -6.8),
    new THREE.Vector2(0.26, -8.5),
  ];
  const spineGeo = new THREE.LatheGeometry(spinePts, 20);
  spineGeo.rotateX(-Math.PI / 2);
  spineGeo.scale(1.26, 0.56, 1.0);
  const spineMesh = new THREE.Mesh(spineGeo, hullMat);
  spineMesh.position.set(0, 0.04, 0);

  const radomePts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 9.48),
    new THREE.Vector2(0.23, 8.2),
    new THREE.Vector2(0.47, 6.7),
  ];
  const radomeGeo = new THREE.LatheGeometry(radomePts, 16);
  radomeGeo.rotateX(-Math.PI / 2);
  radomeGeo.scale(1.27, 0.57, 1.0);
  const radomeMesh = new THREE.Mesh(radomeGeo, radomeMat);
  radomeMesh.position.set(0, 0.04, 0);

  const staticHullParts: THREE.BufferGeometry[] = [];
  const staticSawtoothParts: THREE.BufferGeometry[] = [];
  const pushGeo = (
    list: THREE.BufferGeometry[],
    g: THREE.BufferGeometry,
    px: number,
    py: number,
    pz: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    if (rz) g.rotateZ(rz);
    g.translate(px, py, pz);
    list.push(g);
  };

  for (const side of [-1, 1]) {
    // Low-profile blended twin dorsal F119 engine nacelles
    const hump = new THREE.CylinderGeometry(0.46, 0.54, 9.2, 16);
    hump.rotateX(Math.PI / 2);
    hump.scale(1.18, 0.44, 1.0);
    pushGeo(staticHullParts, hump, side * 0.78, 0.14, 3.65);

    // Chined nose sawtooth RAM tape edge trim
    pushGeo(staticSawtoothParts, new THREE.BoxGeometry(0.055, 0.032, 3.35), side * 0.64, 0.01, -6.95, 0, side * 0.21);
    // Wing-body chine RAM edge trim
    pushGeo(staticSawtoothParts, new THREE.BoxGeometry(0.065, 0.036, 2.2), side * 1.44, 0.03, -2.55, 0, side * 0.27);
  }
  // Flush aerial refueling dorsal receptacle & contoured center tailcone spine
  pushGeo(staticSawtoothParts, new THREE.BoxGeometry(0.30, 0.025, 0.74), 0, 0.44, 0.55);
  const f22SpineShape = new THREE.Shape();
  f22SpineShape.moveTo(0, 2.05);
  f22SpineShape.lineTo(0.24, 3.25);
  f22SpineShape.lineTo(0.22, 6.85);
  f22SpineShape.lineTo(0.12, 8.35);
  f22SpineShape.lineTo(-0.12, 8.35);
  f22SpineShape.lineTo(-0.22, 6.85);
  f22SpineShape.lineTo(-0.24, 3.25);
  f22SpineShape.closePath();
  const f22TailSpineGeo = new THREE.ExtrudeGeometry(f22SpineShape, {
    depth: 0.16,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.06,
    bevelSegments: 2,
  });
  f22TailSpineGeo.rotateX(Math.PI / 2);
  normalizeExtrudeWingUvs(f22TailSpineGeo, 2.8);
  const f22TailSpineMesh = new THREE.Mesh(f22TailSpineGeo, hullMat);
  f22TailSpineMesh.position.set(0, 0.34, 0);

  const mergedF22Hull = mergeStaticPartGeometries(staticHullParts);
  if (mergedF22Hull) group.add(new THREE.Mesh(mergedF22Hull, hullMat));
  const mergedF22Sawtooth = mergeStaticPartGeometries(staticSawtoothParts);
  if (mergedF22Sawtooth) group.add(new THREE.Mesh(mergedF22Sawtooth, sawtoothMat));
  group.add(spineMesh, radomeMesh, f22TailSpineMesh);

  // 2. Diamond-Shaped Caret Air Intakes (tucked cleanly under chine shoulder behind cockpit)
  for (const side of [-1, 1]) {
    const intakeX = side * 1.24;
    const cowlGroup = new THREE.Group();
    cowlGroup.name = side < 0 ? 'f22_caret_intake_left' : 'f22_caret_intake_right';
    cowlGroup.position.set(intakeX, -0.05, -3.15);

    // Outer swept trapezoidal caret housing
    const cowlOuter = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.46, 2.45), hullMat);
    cowlOuter.position.set(0, 0, 1.15);
    cowlOuter.rotation.z = side * -0.24;

    // Forward-swept upper & outer caret cowl lip edge with lighter grey RAM trim
    const upperCaretLip = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.065, 0.62), sawtoothMat);
    upperCaretLip.position.set(-side * 0.05, 0.21, 0.14);
    upperCaretLip.rotation.y = side * 0.34;
    upperCaretLip.rotation.z = side * -0.24;

    const sideCaretLip = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.48, 0.62), sawtoothMat);
    sideCaretLip.position.set(side * 0.35, 0.0, 0.10);
    sideCaretLip.rotation.x = 0.24;
    sideCaretLip.rotation.z = side * -0.24;

    // Boundary-layer splitter gap & dark S-duct tunnel
    const splitterPlate = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.42, 0.78), sawtoothMat);
    splitterPlate.position.set(-side * 0.39, 0, 0.24);

    const ductDark = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.36, 1.85), intakeDarkMat);
    ductDark.position.set(0, 0, 0.96);
    ductDark.rotation.z = side * -0.24;

    const guideVane = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.32, 0.28), hardwareMat);
    guideVane.position.set(0, 0, 1.32);

    // Caret intake boundary-layer bleed louver vents
    const bleedVent = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.045, 0.28), hardwareMat);
    bleedVent.name = side < 0 ? 'f22_caret_bleed_left' : 'f22_caret_bleed_right';
    bleedVent.position.set(-side * 0.14, 0.25, 0.34);

    cowlGroup.add(cowlOuter, upperCaretLip, sideCaretLip, splitterPlate, ductDark, guideVane, bleedVent);
    group.add(cowlGroup);
  }

  // 3. Multi-Station Lofted Frameless Teardrop Gold-ITO Bubble Canopy + Sill Seal + Rear Hydraulic Struts
  const f22CanopyOpts = {
    length: 4.15,
    halfWidth: 0.53,
    maxHeight: 0.60,
    stations: 30,
    arcSegments: 22,
    peakRatio: 0.36,
  };
  const canopyGeo = buildLoftedBubbleCanopyGeometry(f22CanopyOpts);
  const canopy = new THREE.Mesh(canopyGeo, canopyMat);
  canopy.name = 'f22_gold_ito_canopy';
  canopy.position.set(0, 0.44, -4.55);
  group.add(canopy);

  const canopySeal = new THREE.Mesh(buildCanopySillSealGeometry(f22CanopyOpts, 0.024), sawtoothMat);
  canopySeal.position.set(0, 0.44, -4.55);
  group.add(canopySeal);

  const canopyRear = buildCanopyRearDetails(f22CanopyOpts, sawtoothMat, hardwareMat);
  canopyRear.position.set(0, 0.44, -4.55);
  group.add(canopyRear);

  const seatGroup = new THREE.Group();
  seatGroup.position.set(0, 0.62, -4.22);
  const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.58, 0.14), hardwareMat);
  const seatHeadbox = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.16), hardwareMat);
  seatHeadbox.position.set(0, 0.31, 0.02);
  seatGroup.add(seatBack, seatHeadbox);
  group.add(seatGroup);

  const f22Cockpit = buildCockpitDetailGroup({
    position: new THREE.Vector3(0, 0.74, -4.58),
    scale: 1.04,
    hudColorHex: '#00FF41',
    mfdColorHex: '#00FF41',
    visorColorHex: '#eab308',
    helmetColorHex: '#475569',
    sidestick: true,
    wideCombiner: true,
    framelessCanopy: true,
    canopyOpticsPreset: 'gold-ito',
  });
  group.add(f22Cockpit.detailGroup);

  const cockpitOccludingMeshes: THREE.Object3D[] = [canopy, canopySeal, canopyRear, seatGroup, ...f22Cockpit.occludingMeshes];

  // 4. Diamond Cropped-Delta Main Wings (span = 13.56m, zero external pylons) + Sawtooth RAM Edge Trim + LEF + Flaperons/Ailerons
  const rightWingShape = new THREE.Shape();
  rightWingShape.moveTo(1.55, -2.05); // Root LERX junction
  rightWingShape.lineTo(6.78, 2.35);  // Cropped-delta wingtip leading edge
  rightWingShape.lineTo(6.78, 3.85);  // Cropped wingtip chord
  rightWingShape.lineTo(1.62, 5.15);  // Swept-forward trailing edge root
  rightWingShape.closePath();

  const wingGeoR = new THREE.ExtrudeGeometry(rightWingShape, {
    depth: 0.12,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.025,
    bevelSegments: 2,
  });
  wingGeoR.rotateX(Math.PI / 2);
  normalizeExtrudeWingUvs(wingGeoR, 3.2);

  const rightWing = new THREE.Mesh(wingGeoR, hullMat);
  rightWing.position.set(0, 0.04, 0);
  const leftWing = rightWing.clone();
  leftWing.scale.set(-1, 1, 1);
  group.add(rightWing, leftWing);

  const lefPivots: THREE.Group[] = [];
  const aileronPivots: { side: number; pivot: THREE.Group }[] = [];
  const flaperonPivots: { side: number; pivot: THREE.Group }[] = [];

  for (const side of [-1, 1]) {
    // Wingtip stealth nav lights + lighter grey RAM leading-edge trim
    const wingLeadRam = new THREE.Mesh(new THREE.BoxGeometry(6.65, 0.07, 0.16), sawtoothMat);
    wingLeadRam.position.set(side * 4.18, 0.02, 0.14);
    wingLeadRam.rotation.y = -side * 0.70;
    group.add(wingLeadRam);

    const wingTipTrim = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.09, 1.48), sawtoothMat);
    wingTipTrim.position.set(side * 6.68, 0.01, 3.1);
    group.add(wingTipTrim);

    // Articulated Leading Edge Flaps (LEF)
    const lefPivot = new THREE.Group();
    lefPivot.name = side < 0 ? 'leading_edge_flap_left' : 'leading_edge_flap_right';
    lefPivot.position.set(side * 4.12, 0.01, 0.16);
    const lefMesh = new THREE.Mesh(new THREE.BoxGeometry(4.9, 0.065, 0.36), sawtoothMat);
    lefMesh.position.set(0, 0, -0.16);
    lefMesh.rotation.y = -side * 0.70;
    lefPivot.add(lefMesh);
    group.add(lefPivot);
    lefPivots.push(lefPivot);

    // Outboard Ailerons + Inboard Flaperons (along forward-swept diamond trailing edge)
    const aileronPivot = new THREE.Group();
    aileronPivot.name = side < 0 ? 'f22_aileron_left' : 'f22_aileron_right';
    aileronPivot.position.set(side * 5.25, -0.02, 4.12);
    const ailMesh = new THREE.Mesh(new THREE.BoxGeometry(2.25, 0.065, 0.42), sawtoothMat);
    ailMesh.position.set(0, 0, 0.20);
    ailMesh.rotation.y = side * 0.24;
    aileronPivot.add(ailMesh);
    group.add(aileronPivot);
    aileronPivots.push({ side, pivot: aileronPivot });

    const flaperonPivot = new THREE.Group();
    flaperonPivot.name = side < 0 ? 'f22_flaperon_left' : 'f22_flaperon_right';
    flaperonPivot.position.set(side * 2.85, -0.02, 4.78);
    const flapMesh = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.07, 0.46), sawtoothMat);
    flapMesh.position.set(0, 0, 0.22);
    flapMesh.rotation.y = side * 0.24;
    flaperonPivot.add(flapMesh);
    group.add(flaperonPivot);
    flaperonPivots.push({ side, pivot: flaperonPivot });
  }

  // 5. Outward-Canted Twin Vertical Stabilizers (~28 deg cant) + Articulated Rudders + Strobe
  const vFinShape = new THREE.Shape();
  vFinShape.moveTo(0, 0);
  vFinShape.lineTo(1.75, 2.55); // ~34 deg swept leading edge
  vFinShape.lineTo(2.92, 2.55); // Flat stealth tip
  vFinShape.lineTo(3.55, 0);    // Root trailing edge
  vFinShape.closePath();

  const vFinGeo = new THREE.ExtrudeGeometry(vFinShape, {
    depth: 0.08,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.02,
    bevelSegments: 1,
  });
  vFinGeo.rotateY(-Math.PI / 2);
  normalizeExtrudeWingUvs(vFinGeo, 3.0);

  const rudderPivots: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const finGroup = new THREE.Group();
    finGroup.name = side < 0 ? 'f22_vtail_left' : 'f22_vtail_right';
    finGroup.position.set(side * 1.44, 0.36, 4.45);
    finGroup.rotation.z = -side * 0.488; // ~28 deg outward cant!

    const finMesh = new THREE.Mesh(vFinGeo, hullMat);
    const finSawtoothCap = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.14, 1.22), sawtoothMat);
    finSawtoothCap.position.set(0, 2.52, 2.34);

    const rudderPivot = new THREE.Group();
    rudderPivot.name = side < 0 ? 'f22_rudder_left' : 'f22_rudder_right';
    rudderPivot.position.set(0, 1.25, 3.22);
    const rudderMesh = new THREE.Mesh(new THREE.BoxGeometry(0.085, 2.15, 0.56), sawtoothMat);
    rudderMesh.position.set(0, 0, 0.26);
    rudderMesh.rotation.x = 0.24;
    rudderPivot.add(rudderMesh);

    finGroup.add(finMesh, finSawtoothCap, rudderPivot);
    group.add(finGroup);
    rudderPivots.push(rudderPivot);
  }

  const f22ExtLights = createAircraftExternalLightsSystem(group, {
    portNav: { pos: new THREE.Vector3(-6.70, 0.04, 2.72), scale: 0.9 },
    stbdNav: { pos: new THREE.Vector3(6.70, 0.04, 2.72), scale: 0.9 },
    tailWhite: { pos: new THREE.Vector3(0, 0.25, 8.9), scale: 0.68 },
    beacons: [
      { pos: new THREE.Vector3(0, 0.46, 0.8), scale: 0.95 },
      { pos: new THREE.Vector3(0, -0.36, -0.5), scale: 0.9 },
    ],
    strobes: [
      { pos: new THREE.Vector3(2.58, 2.65, 7.15), scale: 1.1 },
      { pos: new THREE.Vector3(-6.70, 0.04, 3.65), scale: 1.0 },
      { pos: new THREE.Vector3(6.70, 0.04, 3.65), scale: 1.0 },
    ],
    landingLights: [
      { pos: new THREE.Vector3(0, -0.45, -5.85), length: 12, radius: 1.85, pitchDownRad: 0.14, scale: 1.25 },
    ],
  });

  // 6. All-Moving Diamond Horizontal Stabilators
  const hStabShape = new THREE.Shape();
  hStabShape.moveTo(0.0, -0.78);
  hStabShape.lineTo(2.75, 0.95);
  hStabShape.lineTo(2.75, 1.98);
  hStabShape.lineTo(0.15, 2.22);
  hStabShape.closePath();
  const hStabGeo = new THREE.ExtrudeGeometry(hStabShape, {
    depth: 0.085,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.02,
    bevelSegments: 1,
  });
  hStabGeo.rotateX(Math.PI / 2);
  normalizeExtrudeWingUvs(hStabGeo, 2.8);

  const stabPivots: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const sPivot = new THREE.Group();
    sPivot.name = side < 0 ? 'horizontal_stabilator_left' : 'horizontal_stabilator_right';
    sPivot.position.set(side * 1.48, -0.02, 6.95);
    const sMesh = new THREE.Mesh(hStabGeo, hullMat);
    if (side < 0) sMesh.scale.set(-1, 1, 1);
    const sEdgeTrim = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.09, 1.05), sawtoothMat);
    sEdgeTrim.position.set(side * 2.68, -0.04, 1.45);
    sPivot.add(sMesh, sEdgeTrim);
    group.add(sPivot);
    stabPivots.push(sPivot);
  }

  // 7. Internal Weapons Bays (Flush Ventral Main Bay: 4x AIM-120C + Cheek Bays: 2x AIM-9X)
  const bayInteriorMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.35, roughness: 0.55 });
  const missileBodyMat = new THREE.MeshStandardMaterial({ color: '#f1f5f9', metalness: 0.35, roughness: 0.32 });
  const seekerMat = new THREE.MeshPhysicalMaterial({ color: '#0f172a', metalness: 0.85, roughness: 0.08, clearcoat: 1.0 });

  const mainBayRecess = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.24, 4.15), bayInteriorMat);
  mainBayRecess.position.set(0, -0.26, 0.45);
  group.add(mainBayRecess);

  // 4 internal AIM-120C AMRAAM missiles on LAU-142/A ejector rails inside main ventral bay
  for (const mx of [-0.52, -0.18, 0.18, 0.52]) {
    const amraam = new THREE.Group();
    amraam.position.set(mx, -0.24, 0.45);
    const ejectorRail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, 2.85), hardwareMat);
    ejectorRail.position.y = 0.09;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 3.25, 10), missileBodyMat);
    body.rotation.x = Math.PI / 2;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.068, 0.34, 10), seekerMat);
    cone.rotation.x = -Math.PI / 2;
    cone.position.z = -1.78;
    const midFinH = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.014, 0.20), hardwareMat);
    midFinH.position.z = 0.05;
    const midFinV = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.26, 0.20), hardwareMat);
    midFinV.position.z = 0.05;
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.014, 0.22), hardwareMat);
    fin.position.z = 1.28;
    amraam.add(ejectorRail, body, cone, midFinH, midFinV, fin);
    group.add(amraam);
  }

  const mainBayDoorPivots: { side: number; pivot: THREE.Group }[] = [];
  for (const side of [-1, 1]) {
    const doorPivot = new THREE.Group();
    doorPivot.name = side < 0 ? 'f22_main_bay_door_left' : 'f22_main_bay_door_right';
    doorPivot.position.set(side * 0.82, -0.34, 0.45);
    const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.045, 4.15), hullMat);
    doorPanel.position.set(-side * 0.41, 0, 0);
    const doorSawtoothSeal = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, 4.15), sawtoothMat);
    doorSawtoothSeal.position.set(-side * 0.78, -0.005, 0);
    doorPivot.add(doorPanel, doorSawtoothSeal);
    group.add(doorPivot);
    mainBayDoorPivots.push({ side, pivot: doorPivot });
  }

  const cheekDoorPivots: { side: number; pivot: THREE.Group }[] = [];
  for (const side of [-1, 1]) {
    const sideRecess = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, 2.95), bayInteriorMat);
    sideRecess.position.set(side * 1.48, -0.14, -0.65);
    const trapezeRail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, 2.2), hardwareMat);
    trapezeRail.position.set(side * 1.46, -0.06, -0.65);
    const aim9Body = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.55, 10), missileBodyMat);
    aim9Body.rotation.x = Math.PI / 2;
    aim9Body.position.set(side * 1.50, -0.14, -0.65);
    const aim9Seeker = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), seekerMat);
    aim9Seeker.position.set(side * 1.50, -0.14, -1.94);
    group.add(sideRecess, trapezeRail, aim9Body, aim9Seeker);

    const cheekDoorPivot = new THREE.Group();
    cheekDoorPivot.name = side < 0 ? 'f22_cheek_bay_door_left' : 'f22_cheek_bay_door_right';
    cheekDoorPivot.position.set(side * 1.62, 0.04, -0.65);
    const cDoorMesh = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.36, 2.98), hullMat);
    cDoorMesh.position.set(0, -0.18, 0);
    const cDoorTrim = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 2.98), sawtoothMat);
    cDoorTrim.position.set(0, -0.34, 0);
    cheekDoorPivot.add(cDoorMesh, cDoorTrim);
    group.add(cheekDoorPivot);
    cheekDoorPivots.push({ side, pivot: cheekDoorPivot });
  }

  // 8. Twin Rectangular F119-PW-100 2D Thrust-Vectoring Nozzles (±20 deg Pitch + Differential Roll)
  const tvcPaddlePivots: {
    leftTop: THREE.Group;
    leftBottom: THREE.Group;
    rightTop: THREE.Group;
    rightBottom: THREE.Group;
  } = {
    leftTop: new THREE.Group(),
    leftBottom: new THREE.Group(),
    rightTop: new THREE.Group(),
    rightBottom: new THREE.Group(),
  };

  for (const side of [-1, 1]) {
    const nx = side * 0.78;
    // Rectangular nozzle shroud + heat-tinted side wedge cheeks
    const shroudBox = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.56, 0.85), nozzleMat);
    shroudBox.position.set(nx, 0, 8.38);

    const cavityBox = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.40, 0.88), intakeDarkMat);
    cavityBox.position.set(nx, 0, 8.44);

    for (const cheekSide of [-1, 1]) {
      const wedgeCheek = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.54, 0.76), nozzleMat);
      wedgeCheek.position.set(nx + cheekSide * 0.54, 0, 8.88);
      wedgeCheek.rotation.y = cheekSide * -0.14;
      const hingeFairing = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.30, 0.52), hardwareMat);
      hingeFairing.name = 'f22_tvc_actuator_fairing';
      hingeFairing.position.set(nx + cheekSide * 0.56, 0, 8.58);
      group.add(wedgeCheek, hingeFairing);
    }
    group.add(shroudBox, cavityBox);

    // Articulated Top & Bottom 2D Thrust-Vectoring Paddles (hinged at z = 8.68, extending +0.78m aft to z = 9.46m)
    const paddleGeo = new THREE.BoxGeometry(0.96, 0.068, 0.78);
    paddleGeo.translate(0, 0, 0.39); // Pivot exactly at z = 0

    const topPivot = side < 0 ? tvcPaddlePivots.leftTop : tvcPaddlePivots.rightTop;
    topPivot.name = side < 0 ? 'f22_tvc_paddle_left_top' : 'f22_tvc_paddle_right_top';
    topPivot.position.set(nx, 0.22, 8.68);
    const topPaddle = new THREE.Mesh(paddleGeo, nozzleMat);
    topPivot.add(topPaddle);

    const botPivot = side < 0 ? tvcPaddlePivots.leftBottom : tvcPaddlePivots.rightBottom;
    botPivot.name = side < 0 ? 'f22_tvc_paddle_left_bottom' : 'f22_tvc_paddle_right_bottom';
    botPivot.position.set(nx, -0.22, 8.68);
    const botPaddle = new THREE.Mesh(paddleGeo, nozzleMat);
    botPivot.add(botPaddle);

    group.add(topPivot, botPivot);
  }

  // Twin rectangular afterburner exhaust plumes + Mach shock diamonds
  const exhaust = createRealisticExhaustSystem(
    group,
    [
      { position: new THREE.Vector3(-0.78, 0, 9.28), radius: 0.39, length: 5.2 },
      { position: new THREE.Vector3(0.78, 0, 9.28), radius: 0.39, length: 5.2 },
    ],
    '#fb923c',
    '#c4b5fd'
  );

  // 9. Articulated Retractable Tricycle Landing Gear (exact -2.00m tire-to-ground contact)
  const f22GearGeo = getAircraftProfile('f22').gearGeometry;
  const gearSystem = createAnimatedLandingGear(-2.0, f22GearGeo.noseZ, f22GearGeo.mainZ, f22GearGeo.trackX, f22GearGeo.hipY, {
    mainHipXRatio: 0.76,
    mainFoldInwardRad: 0.04,
  });
  group.add(gearSystem.gearGroup);

  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.name !== 'cockpit_hud_combiner_glass') {
      if (obj.userData.noShadow || obj.name.startsWith('aircraft_landing_light_cone')) {
        obj.castShadow = false;
        obj.receiveShadow = false;
        return;
      }
      const mat = obj.material as THREE.Material;
      if (!(mat instanceof THREE.ShaderMaterial) && (!mat.transparent || mat === canopyMat)) {
        obj.castShadow = true;
        obj.receiveShadow = !obj.userData.disableSelfShadow && mat !== canopyMat;
      }
    }
  });

  let currentThrottle = 0.72;
  let lastDaylight = 1.0;
  let lastGearDown = true;

  const updateSurfaces = (
    pitch: number,
    roll: number,
    yaw: number,
    flapsLevel: number,
    airbrake: boolean,
    timeSec: number,
    aoaDeg: number = 2.0,
    bayOpen: boolean = false,
    _firingCannon: boolean = false,
    _mach: number = 0.65,
    _cobraActive: boolean = false,
    dt: number = 1 / 60,
    _reverseThrustActive: boolean = false,
    _isOnGround: boolean = false,
    airDensityRatio: number = 1.0
  ) => {
    const safeDt = Math.max(0.001, Math.min(dt, 0.05));
    const surfAlpha = 1 - Math.exp(-safeDt * 17.5);
    const slowAlpha = 1 - Math.exp(-safeDt * 15.0);
    const tvcAlpha = 1 - Math.exp(-safeDt * 20.0);
    const blowback = computeControlSurfaceBlowbackScale(_mach, airDensityRatio);

    const stabTarget = computeStabilatorPitchAngle(pitch) * blowback;
    for (const sp of stabPivots) {
      sp.rotation.x = THREE.MathUtils.lerp(sp.rotation.x, stabTarget, surfAlpha);
    }

    // Airbrake mode splits inboard flaperons symmetrically upward/downward slightly + deflects rudders inward
    const flapBase = flapsLevel * 0.14;
    for (const fp of flaperonPivots) {
      const target = airbrake ? -0.32 * Math.max(0.75, blowback) : flapBase - fp.side * roll * 0.26 * blowback;
      fp.pivot.rotation.x = THREE.MathUtils.lerp(fp.pivot.rotation.x, target, surfAlpha);
    }
    for (const ap of aileronPivots) {
      const target = -ap.side * roll * 0.38 * blowback;
      ap.pivot.rotation.x = THREE.MathUtils.lerp(ap.pivot.rotation.x, target, surfAlpha);
    }

    const lefTarget = computeLeadingEdgeFlapAngle(aoaDeg, flapsLevel);
    for (const lp of lefPivots) {
      lp.rotation.x = THREE.MathUtils.lerp(lp.rotation.x, lefTarget, slowAlpha);
    }

    rudderPivots.forEach((rp, idx) => {
      const side = idx === 0 ? -1 : 1;
      const rudderTarget = airbrake ? side * 0.34 * Math.max(0.75, blowback) : -yaw * 0.42 * blowback;
      rp.rotation.y = THREE.MathUtils.lerp(rp.rotation.y, rudderTarget, surfAlpha);
    });

    // 2D Thrust-Vectoring nozzle paddles (±20 deg pitch + differential roll)
    const tvc = computeF22TvcPaddleAngles(pitch, roll, currentThrottle, true);
    tvcPaddlePivots.leftTop.rotation.x = THREE.MathUtils.lerp(tvcPaddlePivots.leftTop.rotation.x, tvc.leftTopRad, tvcAlpha);
    tvcPaddlePivots.leftBottom.rotation.x = THREE.MathUtils.lerp(tvcPaddlePivots.leftBottom.rotation.x, tvc.leftBottomRad, tvcAlpha);
    tvcPaddlePivots.rightTop.rotation.x = THREE.MathUtils.lerp(tvcPaddlePivots.rightTop.rotation.x, tvc.rightTopRad, tvcAlpha);
    tvcPaddlePivots.rightBottom.rotation.x = THREE.MathUtils.lerp(tvcPaddlePivots.rightBottom.rotation.x, tvc.rightBottomRad, tvcAlpha);

    // Internal weapons bay doors stay flush closed in stealth cruise and swing downward cleanly for BVR/missile launch
    const mainDoorTarget = bayOpen ? 1.42 : 0;
    for (const md of mainBayDoorPivots) {
      md.pivot.rotation.z = THREE.MathUtils.lerp(md.pivot.rotation.z, md.side * mainDoorTarget, slowAlpha);
    }
    const cheekDoorTarget = bayOpen ? 1.38 : 0;
    for (const cd of cheekDoorPivots) {
      cd.pivot.rotation.z = THREE.MathUtils.lerp(cd.pivot.rotation.z, cd.side * cheekDoorTarget, slowAlpha);
    }

    f22ExtLights.update(lastDaylight, timeSec, lastGearDown);
  };

  return {
    group,
    afterburnerFlames: exhaust.flames,
    heatHazeMeshes: exhaust.heatHazeMeshes,
    muzzleFlash,
    gearGroup: gearSystem.gearGroup,
    updateGear: gearSystem.update,
    updateExhaust: (
      throttle: number,
      mach: number,
      timeSec: number,
      airDensityRatio?: number,
      altitudeMeters?: number,
      groundClearance?: ExhaustGroundClearanceContext
    ) => {
      currentThrottle = throttle;
      exhaust.update(throttle, mach, timeSec, airDensityRatio, altitudeMeters, groundClearance);
    },
    updateSurfaces,
    updateCockpit: (params) => {
      f22Cockpit.update(params);
      lastDaylight = params.daylightFactor ?? 1.0;
      lastGearDown = params.gearDown ?? true;
      f22ExtLights.update(lastDaylight, params.timeSec ?? 0, lastGearDown);
    },
    setCockpitMode: (inCockpit: boolean) => {
      for (const m of cockpitOccludingMeshes) {
        m.visible = !inCockpit;
      }
      f22Cockpit.setInteriorVisible(inCockpit);
    },
  };
}

export interface AircraftAeroGeometry {
  halfWingSpanM: number;
  tipZOffsetM: number;
  lexOffsets?: ReadonlyArray<{ x: number; y: number; z: number }>;
  engineNozzleOffsets: ReadonlyArray<{ x: number; y: number; z: number }>;
  gearGeometry: AircraftGearFootprint;
}

// Per-aircraft physical wingtip vortex, LEX vortex & contrail engine-nozzle coordinates (meters in local frame)
export function getAircraftAeroGeometry(aircraftId: string): AircraftAeroGeometry {
  const gearGeometry = getAircraftProfile(aircraftId).gearGeometry;
  switch (aircraftId) {
    case 'f22':
      return {
        halfWingSpanM: 6.78,
        tipZOffsetM: 3.1,
        lexOffsets: [
          { x: -1.18, y: 0.14, z: -2.65 },
          { x: 1.18, y: 0.14, z: -2.65 },
        ],
        engineNozzleOffsets: [
          { x: -0.78, y: 0, z: 9.28 },
          { x: 0.78, y: 0, z: 9.28 },
        ],
        gearGeometry,
      };
    case 'su57':
      return {
        halfWingSpanM: 7.05,
        tipZOffsetM: 2.8,
        lexOffsets: [
          { x: -1.45, y: 0.18, z: -2.95 },
          { x: 1.45, y: 0.18, z: -2.95 },
        ],
        engineNozzleOffsets: [
          { x: -1.36, y: 0, z: 9.0 },
          { x: 1.36, y: 0, z: 9.0 },
        ],
        gearGeometry,
      };
    case 'a10':
      return {
        halfWingSpanM: 8.65,
        tipZOffsetM: -0.25,
        engineNozzleOffsets: [
          { x: -1.92, y: 1.32, z: 4.95 },
          { x: 1.92, y: 1.32, z: 4.95 },
        ],
        gearGeometry,
      };
    case 'darkstar':
      return {
        halfWingSpanM: 6.88,
        tipZOffsetM: 8.05,
        engineNozzleOffsets: [
          { x: -1.56, y: -0.04, z: 11.25 },
          { x: 1.56, y: -0.04, z: 11.25 },
        ],
        gearGeometry,
      };
    case 'f14':
      return {
        halfWingSpanM: 9.73,
        tipZOffsetM: 2.35,
        lexOffsets: [
          { x: -1.65, y: 0.24, z: -2.6 },
          { x: 1.65, y: 0.24, z: -2.6 },
        ],
        engineNozzleOffsets: [
          { x: -1.42, y: -0.14, z: 8.65 },
          { x: 1.42, y: -0.14, z: 8.65 },
        ],
        gearGeometry,
      };
    case 'a350':
      return {
        halfWingSpanM: 32.35,
        tipZOffsetM: 12.2,
        engineNozzleOffsets: [
          { x: -9.6, y: -1.82, z: -0.95 },
          { x: 9.6, y: -1.82, z: -0.95 },
        ],
        gearGeometry,
      };
    case 'x15':
      return {
        halfWingSpanM: 3.4,
        tipZOffsetM: 3.25,
        engineNozzleOffsets: [{ x: 0, y: 0, z: 7.72 }],
        gearGeometry,
      };
    case 'f16':
    default:
      return {
        halfWingSpanM: 4.8,
        tipZOffsetM: 1.9,
        lexOffsets: [
          { x: -0.78, y: 0.16, z: -2.05 },
          { x: 0.78, y: 0.16, z: -2.05 },
        ],
        engineNozzleOffsets: [{ x: 0, y: 0, z: 7.5 }],
        gearGeometry,
      };
  }
}

// Procedural multi-part aircraft mesh builder at true 1:1 meters (F-16 = 15.06m, F-22 = 18.92m, Su-57 = 19.8m, A-10C = 16.26m, SR-72 = 24.0m, F-14D = 19.10m, A350 = 66.8m, X-15 = 15.45m)
export function buildAircraftMesh(
  aircraftId: string,
  paintSchemeIndex: number = 0
): AircraftMeshBundle {
  let bundle: AircraftMeshBundle;
  if (aircraftId === 'f16') {
    bundle = buildF16ThunderbirdsMesh(paintSchemeIndex);
  } else if (aircraftId === 'f22') {
    bundle = buildF22RaptorMesh(paintSchemeIndex);
  } else {
    const config = AIRCRAFT_REGISTRY.find((a) => a.id === aircraftId) || AIRCRAFT_REGISTRY[0];
    if (aircraftId === 'su57') {
      bundle = buildSu57FelonMesh(paintSchemeIndex, config);
    } else if (aircraftId === 'a10') {
      bundle = buildA10WarthogMesh(paintSchemeIndex, config);
    } else if (aircraftId === 'f14') {
      bundle = buildF14TomcatMesh(paintSchemeIndex, config);
    } else if (aircraftId === 'a350') {
      bundle = buildA350AirlinerMesh(paintSchemeIndex, config);
    } else if (aircraftId === 'x15') {
      bundle = buildX15RocketPlaneMesh(paintSchemeIndex, config);
    } else {
      bundle = buildSr72DarkstarMesh(paintSchemeIndex, config);
    }
  }

  // Unified anti-seam smooth-normal & PBR material layering pass across all built-in aircraft
  const spec = getAircraftGlbModelSpec(aircraftId);
  applyUnifiedAircraftPbrPass(bundle.group, {
    archetype: spec.surfaceArchetype,
    isExternalGlb: false,
  });
  bundle.modelSource = 'builtin';
  return bundle;
}

// Optional user-supplied GLB Loader normalized cleanly to target aircraft meters facing -Z
export async function loadCustomGlbAircraft(
  url: string,
  options?: {
    aircraftId?: string;
    targetLengthMeters?: number;
    dualExhaust?: boolean;
    forwardAxis?: AircraftForwardAxis;
    autoDetectForwardAxis?: boolean;
    qualityLevel?: 'LOW' | 'MED' | 'HIGH';
    isMobile?: boolean;
    gpuMaxAnisotropy?: number;
    dracoDecoderPath?: string;
    ktx2TranscoderPath?: string;
    renderer?: THREE.WebGLRenderer;
  }
): Promise<AircraftMeshBundle> {
  return loadExternalGlbAircraft(url, options?.aircraftId ?? (options?.dualExhaust ? 'darkstar' : 'f16'), {
    targetLengthMeters: options?.targetLengthMeters,
    dualExhaust: options?.dualExhaust,
    forwardAxis: options?.forwardAxis,
    autoDetectForwardAxis: options?.autoDetectForwardAxis,
    qualityLevel: options?.qualityLevel,
    isMobile: options?.isMobile,
    gpuMaxAnisotropy: options?.gpuMaxAnisotropy,
    dracoDecoderPath: options?.dracoDecoderPath,
    ktx2TranscoderPath: options?.ktx2TranscoderPath,
    renderer: options?.renderer,
  });
}
