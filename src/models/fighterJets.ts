import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AircraftConfig } from '../types/flight';

export const AIRCRAFT_REGISTRY: AircraftConfig[] = [
  {
    id: 'f16',
    name: 'F-16C 雷鳥戰隼 (Thunderbirds)',
    codename: 'Thunderbird Viper',
    description: '美國空軍雷鳥特技飛行隊塗裝 F-16C 戰隼（15.06m 全比例機體），具備極致滾轉率與高機動線傳操縱特性。',
    role: '特技與輕型多功能戰機 (Multirole)',
    price: 0,
    unlocked: true,
    baseStats: {
      maxSpeed: 2150,
      acceleration: 24,
      turnRate: 34,
      rollRate: 180,
      liftCoeff: 1.15,
      stallSpeed: 210,
      durability: 100,
      cannonRate: 15,
      missileCount: 4,
    },
    paintSchemes: [
      { name: '雷鳥表演隊塗裝 (Thunderbirds)', hullColor: '#f8fafc', accentColor: '#d91e2a', canopyColor: '#1b2a3b' },
      { name: '空軍戰術灰 (USAF Grey)', hullColor: '#78848f', accentColor: '#3d444b', canopyColor: '#2b3f4f' },
      { name: '隱形墨黑 (Stealth Black)', hullColor: '#1a1d20', accentColor: '#0d0e10', canopyColor: '#152535' },
    ],
  },
  {
    id: 'f22',
    name: 'F-22A 猛禽 (Raptor)',
    codename: 'Air Dominance',
    description: '第5代隱形超音速巡航戰鬥機（18.92m），配備雙發向量推力與極限超機動性，統治整個天空。',
    role: '第5代隱形空優 (Air Dominance)',
    price: 3500,
    unlocked: false,
    baseStats: {
      maxSpeed: 2450,
      acceleration: 28,
      turnRate: 42,
      rollRate: 195,
      liftCoeff: 1.35,
      stallSpeed: 180,
      durability: 140,
      cannonRate: 18,
      missileCount: 6,
    },
    paintSchemes: [
      { name: '雷達吸波鈦灰 (RAM Titanium)', hullColor: '#5a626a', accentColor: '#2f343a', canopyColor: '#526b7a' },
      { name: '數位雪地迷彩 (Arctic Digital)', hullColor: '#c8d1d8', accentColor: '#7a858d', canopyColor: '#446677' },
      { name: '午夜魅影 (Midnight Ghost)', hullColor: '#121417', accentColor: '#00ffee', canopyColor: '#0a1d29' },
    ],
  },
  {
    id: 'su57',
    name: 'Su-57 重型前緣隱形機 (Felon)',
    codename: 'Apex Hunter',
    description: '雙發動機前緣延伸升力體設計（19.8m），具有極端迎角眼鏡蛇機動能力與大裝載量。',
    role: '重型空優戰鬥機 (Heavy Fighter)',
    price: 6000,
    unlocked: false,
    baseStats: {
      maxSpeed: 2500,
      acceleration: 30,
      turnRate: 44,
      rollRate: 170,
      liftCoeff: 1.45,
      stallSpeed: 175,
      durability: 160,
      cannonRate: 16,
      missileCount: 8,
    },
    paintSchemes: [
      { name: '數位破裂迷彩 (Splinter Camo)', hullColor: '#637582', accentColor: '#303c44', canopyColor: '#344e5f' },
      { name: '深海藍巡弋 (Oceanic Blue)', hullColor: '#3d5a73', accentColor: '#1d2c38', canopyColor: '#243e52' },
      { name: '原型機碳纖 (Prototype Carbon)', hullColor: '#22252a', accentColor: '#c83232', canopyColor: '#192835' },
    ],
  },
  {
    id: 'a10',
    name: 'A-10 疣豬 (Thunderbolt II)',
    codename: 'Tank Buster',
    description: '傳奇對地支援重甲攻擊機（16.26m），搭載 30mm 旋轉復仇者機砲與重型裝甲，極低失速速度。',
    role: '密接支援重裝攻擊機 (Attacker)',
    price: 4500,
    unlocked: false,
    baseStats: {
      maxSpeed: 820,
      acceleration: 19,
      turnRate: 30,
      rollRate: 120,
      liftCoeff: 1.85,
      stallSpeed: 140,
      durability: 250,
      cannonRate: 28,
      missileCount: 10,
    },
    paintSchemes: [
      { name: '鯊魚嘴叢林 (Sharkmouth Green)', hullColor: '#4f5844', accentColor: '#2d3326', canopyColor: '#304245' },
      { name: '歐洲荒野灰 (Euro Tactical)', hullColor: '#5c646b', accentColor: '#373c40', canopyColor: '#32454a' },
      { name: '沙漠風暴 (Desert Sand)', hullColor: '#a89476', accentColor: '#695a43', canopyColor: '#32454a' },
    ],
  },
  {
    id: 'darkstar',
    name: 'SR-72 暗星 (Darkstar)',
    codename: 'Hypersonic Titan',
    description: '高超音速波乘巡航戰機（24.0m），能在平流層以超過 3.5 馬赫速度掠過地球邊緣。',
    role: '極音速次軌道戰機 (Hypersonic)',
    price: 12000,
    unlocked: false,
    baseStats: {
      maxSpeed: 4200,
      acceleration: 38,
      turnRate: 26,
      rollRate: 160,
      liftCoeff: 0.95,
      stallSpeed: 380,
      durability: 180,
      cannonRate: 22,
      missileCount: 6,
    },
    paintSchemes: [
      { name: '高超音速黑 (Hypersonic Black)', hullColor: '#111215', accentColor: '#ff4400', canopyColor: '#1a1f28' },
      { name: '耐熱鈦白 (Thermal Titanium)', hullColor: '#d6dbe0', accentColor: '#2b3038', canopyColor: '#3a5060' },
      { name: '幽靈銀 (Spectre Silver)', hullColor: '#707780', accentColor: '#00d0ff', canopyColor: '#203240' },
    ],
  },
];

export interface AircraftMeshBundle {
  group: THREE.Group;
  afterburnerFlames: THREE.Mesh[];
  muzzleFlash: THREE.PointLight;
  gearGroup: THREE.Group;
  updateGear: (progress: number, wheelSpinDeltaRad: number) => void;
  updateExhaust: (throttle: number, mach: number, timeSec: number) => void;
  updateSurfaces: (
    pitch: number,
    roll: number,
    yaw: number,
    flapsLevel: number,
    airbrake: boolean,
    timeSec: number
  ) => void;
  setCockpitMode: (inCockpit: boolean) => void;
}

/**
 * Compute horizontal stabilator pitch angle around the aircraft's local +X axis.
 * Nose-up command (pitch > 0) deflects the trailing edge (+Z) upward (+Y),
 * which under Three.js right-hand +X rotation requires a negative X angle.
 */
export function computeStabilatorPitchAngle(pitch: number): number {
  return -THREE.MathUtils.clamp(pitch, -1, 1) * 0.34;
}

// Procedural Thunderbirds Vertical Tail Livery CanvasTexture
function createThunderbirdsTailTexture(isThunderbird: boolean, baseHex: string, redHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 512);

  if (isThunderbird) {
    // Crimson leading edge & top cap scalloped into white panel
    ctx.fillStyle = redHex;
    ctx.beginPath();
    ctx.moveTo(0, 512);
    ctx.lineTo(0, 0);
    ctx.lineTo(512, 0);
    ctx.lineTo(512, 42);
    ctx.lineTo(290, 42);
    // Scalloped curves down leading edge
    ctx.bezierCurveTo(220, 120, 260, 220, 195, 295);
    ctx.bezierCurveTo(150, 355, 195, 430, 120, 512);
    ctx.closePath();
    ctx.fill();

    // Navy Thunderbird circular emblem on white field
    const cx = 310;
    const cy = 245;
    ctx.strokeStyle = '#0f2447';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(cx, cy, 56, 0, Math.PI * 2);
    ctx.stroke();

    // Stylized Thunderbird silhouette inside emblem
    ctx.fillStyle = '#0f2447';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 42);
    ctx.lineTo(cx + 42, cy + 5);
    ctx.lineTo(cx + 16, cy + 4);
    ctx.lineTo(cx + 24, cy + 36);
    ctx.lineTo(cx, cy + 20);
    ctx.lineTo(cx - 24, cy + 36);
    ctx.lineTo(cx - 16, cy + 4);
    ctx.lineTo(cx - 42, cy + 5);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = redHex;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 22);
    ctx.lineTo(cx + 16, cy + 12);
    ctx.lineTo(cx - 16, cy + 12);
    ctx.closePath();
    ctx.fill();

    // Navy stars framing the crest
    const stars = [
      [435, 86], [395, 138], [398, 220], [375, 315], [305, 390], [220, 445],
    ];
    ctx.fillStyle = '#0f2447';
    for (const [sx, sy] of stars) {
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const ang = (i * Math.PI) / 5 - Math.PI / 2;
        const r = i % 2 === 0 ? 14 : 6;
        const px = sx + Math.cos(ang) * r;
        const py = sy + Math.sin(ang) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    }
  } else {
    // Tactical panel lines
    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.lineWidth = 4;
    ctx.strokeRect(24, 24, 464, 464);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Procedural feathered plasma gradient texture for realistic jet afterburner plume
const cachedPlumeTextures: Record<string, THREE.CanvasTexture> = {};
function getExhaustPlumeTexture(variant: 'afterburner' | 'hypersonic' = 'afterburner'): THREE.CanvasTexture {
  if (cachedPlumeTextures[variant]) return cachedPlumeTextures[variant];
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  // Horizontal U (0 = nozzle throat -> 1 = plume tip)
  const grad = ctx.createLinearGradient(0, 0, 256, 0);
  if (variant === 'hypersonic') {
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.18, 'rgba(186, 230, 253, 0.95)');
    grad.addColorStop(0.45, 'rgba(56, 189, 248, 0.72)');
    grad.addColorStop(0.76, 'rgba(99, 102, 241, 0.28)');
    grad.addColorStop(1.0, 'rgba(14, 165, 233, 0.0)');
  } else {
    grad.addColorStop(0.0, 'rgba(255, 252, 242, 1.0)');
    grad.addColorStop(0.14, 'rgba(255, 214, 128, 0.95)');
    grad.addColorStop(0.38, 'rgba(249, 115, 22, 0.74)');
    grad.addColorStop(0.68, 'rgba(234, 88, 12, 0.34)');
    grad.addColorStop(0.86, 'rgba(96, 165, 250, 0.16)');
    grad.addColorStop(1.0, 'rgba(56, 189, 248, 0.0)');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 128);

  // Subtle longitudinal turbulent gas streaks
  for (let y = 0; y < 128; y += 3) {
    const alpha = 0.06 + ((y * 37) % 13) * 0.01;
    ctx.fillStyle = `rgba(255, 245, 225, ${alpha.toFixed(3)})`;
    ctx.fillRect(0, y, 175, 1);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  cachedPlumeTextures[variant] = tex;
  return tex;
}

// Procedural feathered volumetric condensation texture for Prandtl-Glauert vapor cones (zero hard edges!)
let cachedVaporConeTexture: THREE.CanvasTexture | null = null;
function getVaporConeTexture(): THREE.CanvasTexture {
  if (cachedVaporConeTexture) return cachedVaporConeTexture;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, 256, 256);

  // Vertical V (0 = front shock nose -> 256 = trailing mist skirt) soft bell-curve opacity
  const axialGrad = ctx.createLinearGradient(0, 0, 0, 256);
  axialGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  axialGrad.addColorStop(0.12, 'rgba(241, 245, 249, 0.65)');
  axialGrad.addColorStop(0.32, 'rgba(255, 255, 255, 0.96)');
  axialGrad.addColorStop(0.68, 'rgba(226, 232, 240, 0.42)');
  axialGrad.addColorStop(1.0, 'rgba(226, 232, 240, 0.0)');
  ctx.fillStyle = axialGrad;
  ctx.fillRect(0, 0, 256, 256);

  // Turbulent radial moisture wisps & cloud mottling
  ctx.globalCompositeOperation = 'destination-in';
  const maskGrad = ctx.createLinearGradient(0, 0, 0, 256);
  maskGrad.addColorStop(0.0, 'rgba(255,255,255,0)');
  maskGrad.addColorStop(0.18, 'rgba(255,255,255,0.88)');
  maskGrad.addColorStop(0.5, 'rgba(255,255,255,0.68)');
  maskGrad.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = maskGrad;
  ctx.fillRect(0, 0, 256, 256);

  ctx.globalCompositeOperation = 'source-over';
  for (let i = 0; i < 64; i++) {
    const x = ((i * 73) % 256);
    const y = 30 + ((i * 41) % 150);
    const w = 14 + (i % 5) * 6;
    const h = 38 + (i % 4) * 14;
    const g = ctx.createRadialGradient(x, y, 2, x, y, w);
    g.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
    g.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  cachedVaporConeTexture = tex;
  return tex;
}

// Procedural aerospace panel-line, rivet & subtle weathering skin texture
const cachedSkinTextures: Record<string, THREE.CanvasTexture> = {};
function createAircraftSkinTexture(hullHex: string): THREE.CanvasTexture {
  if (cachedSkinTextures[hullHex]) return cachedSkinTextures[hullHex];
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = hullHex;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle panel tonal variation blocks
  for (let i = 0; i < 24; i++) {
    const x = ((i * 97) % 440);
    const y = ((i * 61) % 440);
    const w = 48 + (i % 4) * 28;
    const h = 32 + (i % 3) * 24;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.045)';
    ctx.fillRect(x, y, w, h);
  }

  // Crisp riveted panel seam lines
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.16)';
  ctx.lineWidth = 1.5;
  for (let y = 32; y < 512; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }
  for (let x = 48; x < 512; x += 96) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }

  // Subtle rivet dots along major seams
  ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
  for (let y = 32; y < 512; y += 64) {
    for (let x = 8; x < 512; x += 16) {
      ctx.fillRect(x, y - 3, 1.5, 1.5);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  cachedSkinTextures[hullHex] = tex;
  return tex;
}

interface ExhaustNozzleSpec {
  position: THREE.Vector3;
  radius: number;
  length: number;
}

// Multi-stage jet exhaust builder: turbine flameholder glow, underexpanded plasma plume, 5 Mach shock diamonds, and tail illumination
function createRealisticExhaustSystem(
  parent: THREE.Group,
  specs: ExhaustNozzleSpec[],
  primaryColorHex: string = '#fb923c',
  diamondColorHex: string = '#bae6fd'
): {
  flames: THREE.Mesh[];
  update: (throttle: number, mach: number, timeSec: number) => void;
} {
  const isHypersonic = primaryColorHex.toLowerCase() === '#38bdf8';
  const plumeTex = getExhaustPlumeTexture(isHypersonic ? 'hypersonic' : 'afterburner');
  const flames: THREE.Mesh[] = [];

  interface NozzleRuntime {
    outerMesh: THREE.Mesh;
    outerMat: THREE.MeshBasicMaterial;
    innerMesh: THREE.Mesh;
    innerMat: THREE.MeshBasicMaterial;
    glowDiscMat: THREE.MeshBasicMaterial;
    diamonds: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; baseOffset: number }[];
    baseRadius: number;
    baseLength: number;
  }

  const runtimes: NozzleRuntime[] = [];

  // Tapered open-ended cylinder shaped into a realistic supersonic jet plume (swells slightly past nozzle, tapers softly without needle point)
  const unitPlumeGeo = new THREE.CylinderGeometry(0.95, 0.36, 1, 24, 8, true);
  unitPlumeGeo.translate(0, -0.5, 0); // nozzle at y=0, tip at y=-1
  unitPlumeGeo.rotateX(-Math.PI / 2); // nozzle at z=0, tip at z=+1

  const posAttr = unitPlumeGeo.getAttribute('position');
  for (let i = 0; i < posAttr.count; i++) {
    const z = posAttr.getZ(i); // 0..1
    const bulge = 1.0 + 0.14 * Math.sin(Math.min(1, z) * Math.PI * 1.15);
    posAttr.setX(i, posAttr.getX(i) * bulge);
    posAttr.setY(i, posAttr.getY(i) * bulge);
  }
  posAttr.needsUpdate = true;

  const uvAttr = unitPlumeGeo.getAttribute('uv');
  for (let i = 0; i < uvAttr.count; i++) {
    const v = uvAttr.getY(i);
    uvAttr.setXY(i, 1 - v, uvAttr.getX(i));
  }
  uvAttr.needsUpdate = true;

  const diamondGeo = new THREE.OctahedronGeometry(0.46, 1);
  diamondGeo.scale(1, 1, 1.85);

  for (const spec of specs) {
    const nozzleGroup = new THREE.Group();
    nozzleGroup.position.copy(spec.position);
    parent.add(nozzleGroup);

    // 1. Inside-nozzle turbine flameholder core glow
    const glowDiscMat = new THREE.MeshBasicMaterial({
      color: isHypersonic ? '#e0f2fe' : '#ffedd5',
      transparent: true,
      opacity: 0.6,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const glowDisc = new THREE.Mesh(new THREE.CircleGeometry(spec.radius * 0.82, 16), glowDiscMat);
    glowDisc.position.set(0, 0, -0.05);
    nozzleGroup.add(glowDisc);

    // 2. Outer feathered plasma envelope (use #ffffff so CanvasTexture gradient colors stay pure!)
    const outerMat = new THREE.MeshBasicMaterial({
      map: plumeTex,
      color: '#ffffff',
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const outerMesh = new THREE.Mesh(unitPlumeGeo, outerMat);
    outerMesh.scale.set(spec.radius, spec.radius, spec.length);
    nozzleGroup.add(outerMesh);
    flames.push(outerMesh);

    // 3. Incandescent inner supersonic core
    const innerMat = new THREE.MeshBasicMaterial({
      map: plumeTex,
      color: isHypersonic ? '#e0f2fe' : '#fffbeb',
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const innerMesh = new THREE.Mesh(unitPlumeGeo, innerMat);
    innerMesh.scale.set(spec.radius * 0.54, spec.radius * 0.54, spec.length * 0.72);
    nozzleGroup.add(innerMesh);
    flames.push(innerMesh);

    // 4. 5 Mach Shock Diamonds along exhaust centerline
    const diamonds: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; baseOffset: number }[] = [];
    for (let d = 0; d < 5; d++) {
      const dMat = new THREE.MeshBasicMaterial({
        color: d <= 1 ? '#fff7ed' : diamondColorHex,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const dMesh = new THREE.Mesh(diamondGeo, dMat);
      const frac = 0.11 + d * 0.16;
      dMesh.position.set(0, 0, spec.length * frac);
      const shrink = 1 - d * 0.14;
      dMesh.scale.setScalar(spec.radius * 0.45 * shrink);
      nozzleGroup.add(dMesh);
      diamonds.push({ mesh: dMesh, mat: dMat, baseOffset: frac });
    }

    runtimes.push({
      outerMesh,
      outerMat,
      innerMesh,
      innerMat,
      glowDiscMat,
      diamonds,
      baseRadius: spec.radius,
      baseLength: spec.length,
    });
  }

  const avgZ = specs.length > 0 ? specs.reduce((s, x) => s + x.position.z, 0) / specs.length : 6.0;
  const abLight = new THREE.PointLight(primaryColorHex, 0, 14, 1.5);
  abLight.position.set(0, 0, avgZ + 0.6);
  parent.add(abLight);

  // Volumetric multi-stage Prandtl-Glauert transonic condensation system (curved main bell + aft shock collar + shock halo)
  const vaporTex = getVaporConeTexture();
  const buildParabolicVaporBell = (frontRadius: number, rearRadius: number, length: number) => {
    const geo = new THREE.CylinderGeometry(frontRadius, rearRadius, length, 32, 8, true);
    const pAttr = geo.getAttribute('position');
    for (let i = 0; i < pAttr.count; i++) {
      const y = pAttr.getY(i); // +length/2 (front) .. -length/2 (rear)
      const t = 0.5 - y / length; // 0 front -> 1 rear
      // Natural curved Prandtl-Glauert bell profile (sharp nose flare smoothing out aft)
      const flare = 0.78 + 0.42 * Math.sin(t * Math.PI * 0.65);
      pAttr.setX(i, pAttr.getX(i) * flare);
      pAttr.setZ(i, pAttr.getZ(i) * flare);
    }
    geo.computeVertexNormals();
    geo.rotateX(-Math.PI / 2); // Front toward -Z nose, flared cloud trailing +Z
    return geo;
  };

  const mainVaporMat = new THREE.MeshBasicMaterial({
    map: vaporTex,
    color: '#f8fafc',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mainVaporMesh = new THREE.Mesh(buildParabolicVaporBell(0.45, 3.9, 3.6), mainVaporMat);
  mainVaporMesh.position.set(0, 0.12, avgZ * 0.05);
  mainVaporMesh.visible = false;
  parent.add(mainVaporMesh);

  const aftVaporMat = new THREE.MeshBasicMaterial({
    map: vaporTex,
    color: '#e2e8f0',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const aftVaporMesh = new THREE.Mesh(buildParabolicVaporBell(0.38, 2.35, 2.1), aftVaporMat);
  aftVaporMesh.position.set(0, 0.08, avgZ * 0.52);
  aftVaporMesh.visible = false;
  parent.add(aftVaporMesh);

  const shockDiscMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const shockDiscMesh = new THREE.Mesh(new THREE.RingGeometry(0.9, 3.7, 32), shockDiscMat);
  shockDiscMesh.position.set(0, 0.12, avgZ * 0.08);
  shockDiscMesh.visible = false;
  parent.add(shockDiscMesh);

  const update = (throttle: number, mach: number, timeSec: number) => {
    const thr = Math.max(0, Math.min(1, throttle));
    const abFactor = Math.max(0, Math.min(1, (thr - 0.72) / 0.28)); // Afterburner ignites above 72% throttle
    const flickerA = 0.94 + 0.06 * Math.sin(timeSec * 52.0);
    const flickerB = 0.92 + 0.08 * Math.cos(timeSec * 37.0 + 1.1);
    const machStretch = 1.0 + Math.min(0.42, mach * 0.14);

    abLight.intensity = abFactor * 4.2 * flickerA;

    // Prandtl-Glauert transonic condensation window (Mach 0.94 .. 1.07, peaking smoothly at Mach 1.00)
    const transonicDist = Math.abs(mach - 1.005);
    if (transonicDist < 0.07) {
      const env = Math.pow(1 - transonicDist / 0.07, 1.35);
      const pulse = 0.94 + 0.06 * Math.sin(timeSec * 44.0);
      // Mach cone narrows subtly as Mach climbs past 1.0
      const coneNarrow = mach > 1.0 ? Math.max(0.76, 1.0 - (mach - 1.0) * 3.2) : 1.0;

      mainVaporMesh.visible = true;
      mainVaporMesh.rotation.z = timeSec * 1.4;
      mainVaporMesh.scale.set(
        (0.88 + env * 0.26) * coneNarrow * pulse,
        (0.88 + env * 0.26) * coneNarrow * pulse,
        0.92 + env * 0.32
      );
      mainVaporMat.opacity = env * 0.62 * pulse;

      // Secondary aft tail shock collar activates closer to Mach 1.0
      const aftEnv = Math.max(0, 1 - Math.abs(mach - 1.01) / 0.045);
      aftVaporMesh.visible = aftEnv > 0.03;
      aftVaporMesh.rotation.z = -timeSec * 1.9;
      aftVaporMesh.scale.setScalar(0.85 + aftEnv * 0.25);
      aftVaporMat.opacity = aftEnv * 0.42 * pulse;

      // Faint normal-shock refraction ring right at peak Mach 1.00
      const discEnv = Math.max(0, 1 - Math.abs(mach - 1.0) / 0.025);
      shockDiscMesh.visible = discEnv > 0.05;
      shockDiscMesh.scale.setScalar(0.9 + discEnv * 0.35);
      shockDiscMat.opacity = discEnv * 0.22 * pulse;
    } else {
      mainVaporMesh.visible = false;
      aftVaporMesh.visible = false;
      shockDiscMesh.visible = false;
      mainVaporMat.opacity = 0;
      aftVaporMat.opacity = 0;
      shockDiscMat.opacity = 0;
    }

    for (const rt of runtimes) {
      const plumeLen = rt.baseLength * (0.14 + thr * 0.54 + abFactor * 0.68) * machStretch * flickerA;
      const plumeRad = rt.baseRadius * (0.62 + thr * 0.26 + abFactor * 0.22) * flickerB;

      rt.outerMesh.visible = thr > 0.03;
      rt.innerMesh.visible = thr > 0.08;

      rt.outerMesh.scale.set(plumeRad, plumeRad, plumeLen);
      rt.outerMat.opacity = Math.min(0.88, 0.15 + thr * 0.36 + abFactor * 0.42);

      rt.innerMesh.scale.set(plumeRad * 0.56, plumeRad * 0.56, plumeLen * 0.72);
      rt.innerMat.opacity = Math.min(0.95, 0.18 + thr * 0.42 + abFactor * 0.38);

      rt.glowDiscMat.opacity = 0.18 + thr * 0.42 + abFactor * 0.4;

      for (let i = 0; i < rt.diamonds.length; i++) {
        const d = rt.diamonds[i];
        const visible = abFactor > 0.05;
        d.mesh.visible = visible;
        if (visible) {
          const pulse = 0.86 + 0.14 * Math.sin(timeSec * 64.0 + i * 1.4);
          const falloff = 1.0 - i * 0.16;
          d.mesh.position.z = plumeLen * d.baseOffset;
          const rScale = rt.baseRadius * (0.42 - i * 0.045) * (0.72 + abFactor * 0.48) * pulse;
          d.mesh.scale.set(rScale, rScale, rScale * (1.15 + abFactor * 0.55));
          d.mat.opacity = Math.min(0.98, abFactor * 0.96 * falloff * pulse);
        }
      }
    }
  };

  return { flames, update };
}

// Articulated Retractable Tricycle Landing Gear (animated bay doors, hydraulic struts, landing light & flush ground-contact tires)
function createAnimatedLandingGear(
  groundContactY = -2.0,
  noseZ = -3.9,
  mainZ = 1.25,
  trackX = 1.35,
  hipY = -0.32
): {
  gearGroup: THREE.Group;
  update: (progress: number, wheelSpinDeltaRad: number) => void;
} {
  const gearGroup = new THREE.Group();
  gearGroup.name = 'landing_gear';

  const strutMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', metalness: 0.78, roughness: 0.25 });
  const pistonMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.92, roughness: 0.12 });
  const doorMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.4, roughness: 0.4, side: THREE.DoubleSide });
  const tireMat = new THREE.MeshStandardMaterial({ color: '#18181b', metalness: 0.12, roughness: 0.88 });
  const hubMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', metalness: 0.75, roughness: 0.25 });
  const lightMat = new THREE.MeshBasicMaterial({ color: '#fef9c3' });

  // Total vertical drop from hip hinge to ground plane (both nose and main tire bottoms touch groundContactY)
  const drop = Math.max(0.5, Math.abs(groundContactY - hipY));
  const noseWheelRadius = drop * 0.15;
  const mainWheelRadius = drop * 0.2;
  const noseAxleDrop = drop - noseWheelRadius;
  const mainAxleDrop = drop - mainWheelRadius;
  const spinningWheels: THREE.Group[] = [];

  const buildWheel = (radius: number, width: number): THREE.Group => {
    const wGroup = new THREE.Group();
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 16), tireMat);
    tire.rotation.z = Math.PI / 2;
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, width + 0.02, 12), hubMat);
    hub.rotation.z = Math.PI / 2;
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(width + 0.03, radius * 0.9, radius * 0.16), tireMat);
    wGroup.add(tire, hub, spoke);
    spinningWheels.push(wGroup);
    return wGroup;
  };

  // --- Nose Gear Assembly ---
  const nosePivot = new THREE.Group();
  nosePivot.position.set(0, hipY, noseZ);
  gearGroup.add(nosePivot);

  const noseUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.06, noseAxleDrop * 0.62, 10), strutMat);
  noseUpper.position.set(0, -noseAxleDrop * 0.31, 0);
  const noseLower = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, noseAxleDrop * 0.5, 10), pistonMat);
  noseLower.position.set(0, -noseAxleDrop * 0.75, 0);
  const noseLamp = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.05, 8), lightMat);
  noseLamp.rotation.x = Math.PI / 2;
  noseLamp.position.set(0, -noseAxleDrop * 0.5, -0.09);

  const noseWheel = buildWheel(noseWheelRadius, drop * 0.11);
  noseWheel.position.set(0, -noseAxleDrop, 0);
  nosePivot.add(noseUpper, noseLower, noseLamp, noseWheel);

  // Nose Bay Doors (hinged left & right)
  const noseDoorL = new THREE.Group();
  noseDoorL.position.set(-0.22, hipY + 0.02, noseZ + 0.35);
  const noseDoorLMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.03, drop * 0.72), doorMat);
  noseDoorLMesh.position.set(0.1, 0, 0);
  noseDoorL.add(noseDoorLMesh);

  const noseDoorR = new THREE.Group();
  noseDoorR.position.set(0.22, hipY + 0.02, noseZ + 0.35);
  const noseDoorRMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.03, drop * 0.72), doorMat);
  noseDoorRMesh.position.set(-0.1, 0, 0);
  noseDoorR.add(noseDoorRMesh);
  gearGroup.add(noseDoorL, noseDoorR);

  // --- Main Left & Right Gear Assemblies ---
  const mainAssemblies: { side: number; pivot: THREE.Group; door: THREE.Group }[] = [];
  for (const side of [-1, 1]) {
    const hipX = side * trackX * 0.36;
    const footX = side * trackX * 0.64; // lateral offset from hip to wheel
    const strutLen = Math.hypot(footX, mainAxleDrop);

    const pivot = new THREE.Group();
    pivot.position.set(hipX, hipY, mainZ);
    gearGroup.add(pivot);

    const mainStrut = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.065, strutLen, 10), strutMat);
    mainStrut.position.set(footX * 0.5, -mainAxleDrop * 0.5, 0);
    mainStrut.rotation.z = Math.atan2(footX, mainAxleDrop);

    const dragBrace = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, mainAxleDrop * 0.65, 8), pistonMat);
    dragBrace.position.set(footX * 0.3, -mainAxleDrop * 0.35, -0.25);
    dragBrace.rotation.x = 0.5;
    dragBrace.rotation.z = Math.atan2(footX, mainAxleDrop) * 0.6;

    const mainWheel = buildWheel(mainWheelRadius, drop * 0.14);
    mainWheel.position.set(footX, -mainAxleDrop, 0);
    pivot.add(mainStrut, dragBrace, mainWheel);

    // Main bay door hinged near fuselage centerline
    const doorPivot = new THREE.Group();
    doorPivot.position.set(side * trackX * 0.24, hipY + 0.02, mainZ);
    const doorMesh = new THREE.Mesh(new THREE.BoxGeometry(trackX * 0.45, 0.035, drop * 0.62), doorMat);
    doorMesh.position.set(side * trackX * 0.22, 0, 0);
    doorPivot.add(doorMesh);
    gearGroup.add(doorPivot);

    mainAssemblies.push({ side, pivot, door: doorPivot });
  }

  const update = (progress: number, wheelSpinDeltaRad: number) => {
    const p = Math.max(0, Math.min(1, progress));
    gearGroup.visible = p > 0.015;
    if (!gearGroup.visible) return;

    // Doors open first (0..0.32), struts swing smoothly (0.14..1.0)
    const doorOpen = Math.min(1, p / 0.32);
    const tRaw = Math.max(0, Math.min(1, (p - 0.14) / 0.86));
    const legExt = tRaw * tRaw * (3 - 2 * tRaw); // smoothstep

    // Retracted (legExt=0) -> +Math.PI * 0.53 (aft into belly bay); Extended (legExt=1) -> 0
    nosePivot.rotation.x = (1 - legExt) * (Math.PI * 0.53);
    noseDoorL.rotation.z = -doorOpen * Math.PI * 0.52;
    noseDoorR.rotation.z = doorOpen * Math.PI * 0.52;

    for (const m of mainAssemblies) {
      // Fold main struts inward toward centerline & tuck slightly forward
      m.pivot.rotation.z = m.side * (1 - legExt) * (Math.PI * 0.49);
      m.pivot.rotation.x = -(1 - legExt) * 0.38;
      m.door.rotation.z = m.side * doorOpen * Math.PI * 0.54;
    }

    if (wheelSpinDeltaRad !== 0) {
      for (const w of spinningWheels) {
        w.rotation.x -= wheelSpinDeltaRad;
      }
    }
  };

  update(0, 0);
  return { gearGroup, update };
}

// Soft feathered aircraft silhouette contact shadow projected flush onto runway / terrain
export function createAircraftGroundShadow(): {
  mesh: THREE.Mesh;
  update: (aglMeters: number) => void;
} {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  const drawSoftBlob = (cx: number, cy: number, rx: number, ry: number, alpha: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, rx * 0.12, 0, 0, rx);
    g.addColorStop(0, `rgba(2, 6, 23, ${alpha})`);
    g.addColorStop(0.55, `rgba(2, 6, 23, ${(alpha * 0.52).toFixed(3)})`);
    g.addColorStop(1, 'rgba(2, 6, 23, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  // Fuselage + swept delta wings + tail shadow lobes
  drawSoftBlob(128, 128, 22, 92, 0.8);
  drawSoftBlob(128, 146, 86, 30, 0.68);
  drawSoftBlob(128, 206, 42, 16, 0.54);
  // Crisp tire contact pools under nose & main gear
  drawSoftBlob(128, 66, 11, 13, 0.94);
  drawSoftBlob(106, 150, 13, 15, 0.94);
  drawSoftBlob(150, 150, 13, 15, 0.94);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;

  const geo = new THREE.PlaneGeometry(14.5, 17.5);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'aircraft_ground_shadow';
  mesh.frustumCulled = false;

  const update = (aglMeters: number) => {
    const h = Math.max(0, aglMeters);
    if (h > 85) {
      mesh.visible = false;
      return;
    }
    mesh.visible = true;
    const t = h / 85;
    mat.opacity = 0.88 * Math.pow(1 - t, 1.45);
    const s = 1.0 + h * 0.014;
    mesh.scale.set(s, 1, s);
  };

  return { mesh, update };
}

// Detailed 15.06m F-16C Thunderbirds builder matching Meshy reference render
function buildF16ThunderbirdsMesh(paintSchemeIndex: number): AircraftMeshBundle {
  const group = new THREE.Group();
  group.name = 'fighter_f16';

  const isThunderbirds = paintSchemeIndex === 0;
  const config = AIRCRAFT_REGISTRY[0];
  const paint = config.paintSchemes[paintSchemeIndex] || config.paintSchemes[0];

  const hullColor = isThunderbirds ? '#f8fafc' : paint.hullColor;
  const crimsonColor = isThunderbirds ? '#d91e2a' : paint.accentColor;
  const navyColor = isThunderbirds ? '#0f2447' : paint.accentColor;

  const skinTex = createAircraftSkinTexture(hullColor);
  const hullMat = new THREE.MeshStandardMaterial({
    map: skinTex,
    color: '#ffffff',
    metalness: isThunderbirds ? 0.34 : 0.68,
    roughness: isThunderbirds ? 0.28 : 0.36,
  });
  const crimsonMat = new THREE.MeshStandardMaterial({
    color: crimsonColor,
    metalness: 0.32,
    roughness: 0.24,
  });
  const navyMat = new THREE.MeshStandardMaterial({
    color: navyColor,
    metalness: 0.38,
    roughness: 0.28,
  });
  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: paint.canopyColor,
    metalness: 0.15,
    roughness: 0.06,
    transmission: 0.82,
    transparent: true,
    opacity: 0.78,
    ior: 1.5,
  });
  const nozzleMat = new THREE.MeshStandardMaterial({
    color: '#1e2228',
    metalness: 0.9,
    roughness: 0.26,
  });
  const intakeDarkMat = new THREE.MeshStandardMaterial({
    color: '#090b0f',
    roughness: 0.9,
  });

  const muzzleFlash = new THREE.PointLight('#ffaa22', 0, 28);
  muzzleFlash.position.set(0, 0.2, -7.8);
  group.add(muzzleFlash);

  // 1. Sculpted Lathe Fuselage (-7.53m nose tip to +6.9m tail base, total with nozzle = 15.06m)
  const lathePts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 7.53),    // sharp radome tip (mapped to -Z after rotateX)
    new THREE.Vector2(0.18, 6.7),
    new THREE.Vector2(0.42, 5.4),
    new THREE.Vector2(0.64, 3.8),
    new THREE.Vector2(0.76, 1.8),
    new THREE.Vector2(0.80, -0.4),
    new THREE.Vector2(0.78, -3.2),
    new THREE.Vector2(0.70, -5.6),
    new THREE.Vector2(0.58, -6.9),   // engine mount bulkhead
  ];
  const fuseGeo = new THREE.LatheGeometry(lathePts, 24);
  fuseGeo.rotateX(-Math.PI / 2); // +Y of Lathe -> -Z forward!
  fuseGeo.scale(1.12, 0.82, 1.0);
  const fuselage = new THREE.Mesh(fuseGeo, hullMat);
  group.add(fuselage);

  // 2. Crimson Pointed Radome Nose Cone & Pitot Tube (-7.53m to -5.5m)
  const noseGeo = new THREE.ConeGeometry(0.42, 2.15, 20);
  noseGeo.rotateX(-Math.PI / 2);
  noseGeo.scale(1.1, 0.82, 1.0);
  const noseCone = new THREE.Mesh(noseGeo, crimsonMat);
  noseCone.position.set(0, 0, -6.48);
  group.add(noseCone);

  const pitot = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.025, 0.7, 6), nozzleMat);
  pitot.rotation.x = Math.PI / 2;
  pitot.position.set(0, 0, -7.85);
  group.add(pitot);

  // Scalloped Navy Blue & Red Collar Band behind radome
  const noseBandGeo = new THREE.CylinderGeometry(0.56, 0.44, 0.95, 20, 1, true);
  noseBandGeo.rotateX(-Math.PI / 2);
  noseBandGeo.scale(1.12, 0.82, 1.0);
  const noseBand = new THREE.Mesh(noseBandGeo, navyMat);
  noseBand.position.set(0, -0.02, -4.95);
  group.add(noseBand);

  // Dorsal spine fairing behind cockpit
  const spineGeo = new THREE.BoxGeometry(0.56, 0.48, 6.2);
  const spine = new THREE.Mesh(spineGeo, hullMat);
  spine.position.set(0, 0.62, 1.8);
  group.add(spine);

  // 3. Sleek Ventral Chin Air Intake Scoop (iconic F-16 smiling mouth under fuselage)
  const intakeGeo = new THREE.CylinderGeometry(0.48, 0.56, 4.4, 16);
  intakeGeo.rotateX(Math.PI / 2);
  intakeGeo.scale(1.18, 0.58, 1.0);
  const intakeOuter = new THREE.Mesh(intakeGeo, hullMat);
  intakeOuter.position.set(0, -0.48, -1.65);

  const intakeMouthGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.25, 14);
  intakeMouthGeo.rotateX(Math.PI / 2);
  intakeMouthGeo.scale(1.12, 0.5, 1.0);
  const intakeMouth = new THREE.Mesh(intakeMouthGeo, intakeDarkMat);
  intakeMouth.position.set(0, -0.49, -3.76);

  const intakeLip = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.1, 0.28), navyMat);
  intakeLip.position.set(0, -0.72, -3.74);
  group.add(intakeOuter, intakeMouth, intakeLip);

  // 4. Teardrop Bubble Canopy + Pilot + Canopy Bow Frame
  const canopyGeo = new THREE.SphereGeometry(0.56, 20, 14);
  canopyGeo.scale(0.84, 0.92, 3.35);
  const canopy = new THREE.Mesh(canopyGeo, canopyMat);
  canopy.position.set(0, 0.68, -2.55);
  group.add(canopy);

  const canopyBow = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.045, 8, 18, Math.PI), navyMat);
  canopyBow.position.set(0, 0.64, -1.55);
  group.add(canopyBow);

  // Pilot helmet, headrest & Cockpit HUD Combiner Glass + Glareshield
  const pilotHelmet = new THREE.Mesh(
    new THREE.SphereGeometry(0.2, 12, 10),
    new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.3 })
  );
  pilotHelmet.position.set(0, 0.72, -2.55);
  const seatHeadrest = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.44, 0.16), nozzleMat);
  seatHeadrest.position.set(0, 0.66, -2.2);

  // Coaming & green HUD combiner glass visible both externally through canopy and in cockpit view
  const glareshield = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.14, 0.42), intakeDarkMat);
  glareshield.position.set(0, 0.56, -3.55);
  const hudGlassMat = new THREE.MeshBasicMaterial({
    color: '#34d399',
    transparent: true,
    opacity: 0.28,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const hudGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.24), hudGlassMat);
  hudGlass.position.set(0, 0.74, -3.45);
  hudGlass.rotation.x = -0.58;
  const hudFrameMat = new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.75, roughness: 0.35 });
  const hudFrameL = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.24, 0.016), hudFrameMat);
  hudFrameL.position.set(-0.166, 0.74, -3.45);
  hudFrameL.rotation.x = -0.58;
  const hudFrameR = hudFrameL.clone();
  hudFrameR.position.x = 0.166;
  const hudTopEdge = new THREE.Mesh(
    new THREE.BoxGeometry(0.34, 0.006, 0.008),
    new THREE.MeshBasicMaterial({ color: '#6ee7b7', transparent: true, opacity: 0.55 })
  );
  hudTopEdge.position.set(0, 0.84, -3.52);
  group.add(pilotHelmet, seatHeadrest, glareshield, hudGlass, hudFrameL, hudFrameR, hudTopEdge);

  // 5. Blended LERX Strakes, M61A1 Vulcan Fairing & Cropped-Delta Main Wings (span ~9.96m)
  const rightWingShape = new THREE.Shape();
  rightWingShape.moveTo(0.45, -2.6);
  rightWingShape.lineTo(1.25, -0.7);
  rightWingShape.lineTo(4.78, 1.55); // tip leading
  rightWingShape.lineTo(4.78, 2.75); // tip trailing
  rightWingShape.lineTo(0.65, 2.95); // root trailing
  rightWingShape.closePath();

  const wingGeoR = new THREE.ExtrudeGeometry(rightWingShape, { depth: 0.11, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02 });
  wingGeoR.rotateX(Math.PI / 2);

  const rightWing = new THREE.Mesh(wingGeoR, hullMat);
  rightWing.position.set(0, 0.04, 0.5);
  group.add(rightWing);

  const leftWing = rightWing.clone();
  leftWing.scale.set(-1, 1, 1);
  group.add(leftWing);

  // M61A1 Vulcan 20mm rotary cannon fairing on port strake + centerline 300-gal drop tank
  const gunFairing = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 1.15, 10), nozzleMat);
  gunFairing.rotation.x = Math.PI / 2;
  gunFairing.position.set(-0.62, 0.24, -2.15);
  const centerlineTank = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 3.6, 6, 12), hullMat);
  centerlineTank.rotation.x = Math.PI / 2;
  centerlineTank.position.set(0, -0.82, 0.8);
  const tankPylon = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.24, 2.1), hullMat);
  tankPylon.position.set(0, -0.62, 0.8);
  group.add(gunFairing, centerlineTank, tankPylon);

  // Articulated Trailing-Edge Flaperons + Underwing Pylons + AIM-9 Rails + Wingtip Nav Lights
  const flaperonPivots: { side: number; pivot: THREE.Group }[] = [];
  for (const side of [-1, 1]) {
    const tipBandNavy = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.14, 1.25), navyMat);
    tipBandNavy.position.set(side * 4.35, 0.01, 2.65);
    group.add(tipBandNavy);

    // Flaperon hinged along wing trailing edge
    const flaperonPivot = new THREE.Group();
    flaperonPivot.position.set(side * 2.5, -0.01, 3.25);
    const flaperonMesh = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.075, 0.42), crimsonMat);
    flaperonMesh.position.set(0, 0, 0.2);
    flaperonPivot.add(flaperonMesh);
    group.add(flaperonPivot);
    flaperonPivots.push({ side, pivot: flaperonPivot });

    // Underwing ordnance pylons
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.34, 1.65), hullMat);
    pylon.position.set(side * 2.45, -0.22, 1.55);
    group.add(pylon);

    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 1.85), crimsonMat);
    rail.position.set(side * 4.86, 0.0, 2.68);
    group.add(rail);

    const aim9 = new THREE.Mesh(
      new THREE.CylinderGeometry(0.065, 0.065, 2.8, 8),
      new THREE.MeshStandardMaterial({ color: '#f1f5f9', metalness: 0.4 })
    );
    aim9.rotation.x = Math.PI / 2;
    aim9.position.set(side * 4.98, 0.0, 2.45);
    group.add(aim9);

    // Port Red / Starboard Green Wingtip Navigation Lights
    const navBulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 8, 8),
      new THREE.MeshBasicMaterial({ color: side < 0 ? '#ff2a2a' : '#22ff66' })
    );
    navBulb.position.set(side * 5.04, 0.03, 1.72);
    group.add(navBulb);
  }

  // 6. All-Moving Pivoted Horizontal Stabilators with Crimson Tip Bands
  const stabShape = new THREE.Shape();
  stabShape.moveTo(0.0, -0.55);
  stabShape.lineTo(2.2, 0.8);
  stabShape.lineTo(2.2, 1.5);
  stabShape.lineTo(0.1, 1.4);
  stabShape.closePath();
  const stabGeo = new THREE.ExtrudeGeometry(stabShape, { depth: 0.08, bevelEnabled: false });
  stabGeo.rotateX(Math.PI / 2);

  const stabPivots: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const sPivot = new THREE.Group();
    sPivot.name = side < 0 ? 'horizontal_stabilator_left' : 'horizontal_stabilator_right';
    sPivot.position.set(side * 0.58, -0.04, 5.45);
    const sMesh = new THREE.Mesh(stabGeo, hullMat);
    if (side < 0) sMesh.scale.set(-1, 1, 1);
    const stabTip = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.1, 0.72), crimsonMat);
    stabTip.position.set(side * 1.94, -0.02, 0.95);
    sPivot.add(sMesh, stabTip);
    group.add(sPivot);
    stabPivots.push(sPivot);
  }

  // 7. Tall Swept Vertical Stabilizer + Animated Rudder + Strobe Beacon
  const tailTex = createThunderbirdsTailTexture(isThunderbirds, hullColor, crimsonColor);
  const tailMat = new THREE.MeshStandardMaterial({
    map: tailTex,
    roughness: 0.28,
    metalness: 0.2,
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
    // Right face (+X)
    ht, yBot, zRootLead,  ht, yBot, zRootTrail,  ht, yTop, zTipTrail,
    ht, yBot, zRootLead,  ht, yTop, zTipTrail,   ht, yTop, zTipLead,
    // Left face (-X)
    -ht, yBot, zRootTrail, -ht, yBot, zRootLead, -ht, yTop, zTipLead,
    -ht, yBot, zRootTrail, -ht, yTop, zTipLead,  -ht, yTop, zTipTrail,
    // Top cap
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
  // Leading edge crimson fairing cap aligned flush from (yBot, zRootLead) to (yTop, zTipLead)
  const leadDx = zTipLead - zRootLead;
  const leadDy = yTop - yBot;
  const leadLen = Math.hypot(leadDx, leadDy);
  const finLeadBar = new THREE.Mesh(new THREE.BoxGeometry(0.12, leadLen, 0.2), crimsonMat);
  finLeadBar.position.set(0, (yBot + yTop) / 2, (zRootLead + zTipLead) / 2);
  finLeadBar.rotation.x = Math.atan2(leadDx, leadDy);

  // Articulated Rudder Flap on fin trailing edge
  const rudderPivot = new THREE.Group();
  rudderPivot.position.set(0, yBot + finHeight * 0.45, zRootTrail * 0.55 + zTipTrail * 0.45);
  const rudderMesh = new THREE.Mesh(new THREE.BoxGeometry(0.08, finHeight * 0.72, 0.48), crimsonMat);
  rudderMesh.position.set(0, 0, 0.24);
  rudderMesh.rotation.x = 0.22;
  rudderPivot.add(rudderMesh);

  // Anti-collision tail strobe beacon
  const strobeMat = new THREE.MeshBasicMaterial({ color: '#ff3344' });
  const tailStrobe = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), strobeMat);
  tailStrobe.position.set(0, yTop + 0.08, zTipTrail - 0.18);
  group.add(vFin, finLeadBar, rudderPivot, tailStrobe);

  // 8. F100-PW-229 Segmented Turkey-Feather Exhaust Nozzle + Split Speedbrakes
  const nozzleOuter = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.48, 0.85, 16, 1, true), nozzleMat);
  nozzleOuter.rotation.x = Math.PI / 2;
  nozzleOuter.position.set(0, 0, 7.15);
  group.add(nozzleOuter);

  const petalGeo = new THREE.BoxGeometry(0.18, 0.04, 0.65);
  for (let p = 0; p < 12; p++) {
    const ang = (p / 12) * Math.PI * 2;
    const petalPivot = new THREE.Group();
    petalPivot.position.set(Math.cos(ang) * 0.49, Math.sin(ang) * 0.49, 7.22);
    petalPivot.rotation.z = ang + Math.PI / 2;
    const petal = new THREE.Mesh(petalGeo, nozzleMat);
    petal.rotation.x = -0.14;
    petalPivot.add(petal);
    group.add(petalPivot);
  }

  // Split Dorsal Airbrakes on rear fuselage flanks
  const speedbrakePivots: { side: number; pivot: THREE.Group }[] = [];
  for (const side of [-1, 1]) {
    const sbPivot = new THREE.Group();
    sbPivot.position.set(side * 0.56, 0.16, 6.2);
    const sbMesh = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.34, 0.95), crimsonMat);
    sbMesh.position.set(0, 0, 0.45);
    sbPivot.add(sbMesh);
    group.add(sbPivot);
    speedbrakePivots.push({ side, pivot: sbPivot });
  }

  // Twin Ventral Fin Strakes beneath tail (signature F-16 feature)
  for (const side of [-1, 1]) {
    const ventral = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.65, 1.5), hullMat);
    ventral.position.set(side * 0.42, -0.58, 5.8);
    ventral.rotation.z = side * 0.35;
    group.add(ventral);
  }

  const exhaust = createRealisticExhaustSystem(
    group,
    [{ position: new THREE.Vector3(0, 0, 7.45), radius: 0.46, length: 4.8 }],
    '#fb923c',
    '#e0f2fe'
  );

  // 9. Articulated Retractable Tricycle Landing Gear (exact -2.00m tire-to-ground contact)
  const gearSystem = createAnimatedLandingGear(-2.0, -3.9, 1.25, 1.35, -0.34);
  group.add(gearSystem.gearGroup);

  const cockpitOccludingMeshes: THREE.Object3D[] = [canopy, canopyBow, pilotHelmet, seatHeadrest];

  const updateSurfaces = (
    pitch: number,
    roll: number,
    yaw: number,
    flapsLevel: number,
    airbrake: boolean,
    timeSec: number
  ) => {
    const stabTarget = computeStabilatorPitchAngle(pitch);
    for (const sp of stabPivots) {
      sp.rotation.x = THREE.MathUtils.lerp(sp.rotation.x, stabTarget, 0.25);
    }

    const flapBase = flapsLevel * 0.14;
    for (const fp of flaperonPivots) {
      const target = flapBase - fp.side * roll * 0.38;
      fp.pivot.rotation.x = THREE.MathUtils.lerp(fp.pivot.rotation.x, target, 0.25);
    }

    rudderPivot.rotation.y = THREE.MathUtils.lerp(rudderPivot.rotation.y, -yaw * 0.42, 0.25);

    const sbTarget = airbrake ? 0.68 : 0;
    for (const sb of speedbrakePivots) {
      sb.pivot.rotation.y = THREE.MathUtils.lerp(sb.pivot.rotation.y, sb.side * sbTarget, 0.22);
    }

    // Aviation strobe pulse every ~1.2 seconds
    const blinkPhase = timeSec % 1.2;
    tailStrobe.visible = blinkPhase < 0.12 || (blinkPhase > 0.2 && blinkPhase < 0.3);
  };

  return {
    group,
    afterburnerFlames: exhaust.flames,
    muzzleFlash,
    gearGroup: gearSystem.gearGroup,
    updateGear: gearSystem.update,
    updateExhaust: exhaust.update,
    updateSurfaces,
    setCockpitMode: (inCockpit: boolean) => {
      for (const m of cockpitOccludingMeshes) {
        m.visible = !inCockpit;
      }
    },
  };
}

// Procedural multi-part aircraft mesh builder at true 1:1 meters (F-16 = 15.06m, F-22 = 18.9m, etc.)
export function buildAircraftMesh(
  aircraftId: string,
  paintSchemeIndex: number = 0
): AircraftMeshBundle {
  if (aircraftId === 'f16') {
    return buildF16ThunderbirdsMesh(paintSchemeIndex);
  }

  const group = new THREE.Group();
  group.name = `fighter_${aircraftId}`;

  const config = AIRCRAFT_REGISTRY.find((a) => a.id === aircraftId) || AIRCRAFT_REGISTRY[0];
  const paint = config.paintSchemes[paintSchemeIndex] || config.paintSchemes[0];

  const skinTex = createAircraftSkinTexture(paint.hullColor);
  const hullMaterial = new THREE.MeshStandardMaterial({
    map: skinTex,
    color: '#ffffff',
    metalness: 0.68,
    roughness: 0.34,
  });

  const accentMaterial = new THREE.MeshStandardMaterial({
    color: paint.accentColor,
    metalness: 0.7,
    roughness: 0.4,
  });

  const canopyMaterial = new THREE.MeshPhysicalMaterial({
    color: paint.canopyColor,
    metalness: 0.2,
    roughness: 0.08,
    transmission: 0.85,
    transparent: true,
    opacity: 0.8,
    ior: 1.52,
  });

  const nozzleMaterial = new THREE.MeshStandardMaterial({
    color: '#1a1a1a',
    metalness: 0.9,
    roughness: 0.25,
  });

  const exhaustSpecs: ExhaustNozzleSpec[] = [];
  const fleetStabPivots: THREE.Object3D[] = [];
  let exhaustPrimaryHex = '#fb923c';
  let exhaustDiamondHex = '#bae6fd';
  const muzzleFlash = new THREE.PointLight('#ffaa22', 0, 28);
  muzzleFlash.position.set(0, 0, -9);
  group.add(muzzleFlash);

  const cockpitOccludingMeshes: THREE.Object3D[] = [];
  const fleetStrobe = new THREE.Mesh(
    new THREE.SphereGeometry(0.06, 8, 8),
    new THREE.MeshBasicMaterial({ color: '#ff3344' })
  );
  fleetStrobe.position.set(0, 1.35, 3.0);
  group.add(fleetStrobe);

  const navPort = new THREE.Mesh(
    new THREE.SphereGeometry(0.06, 8, 8),
    new THREE.MeshBasicMaterial({ color: '#ff2a2a' })
  );
  navPort.position.set(-3.8, 0.02, 1.4);
  const navStbd = new THREE.Mesh(
    new THREE.SphereGeometry(0.06, 8, 8),
    new THREE.MeshBasicMaterial({ color: '#22ff66' })
  );
  navStbd.position.set(3.8, 0.02, 1.4);
  group.add(navPort, navStbd);

  if (aircraftId === 'f22' || aircraftId === 'su57') {
    const isSu57 = aircraftId === 'su57';

    const fuseGeo = new THREE.ConeGeometry(isSu57 ? 1.2 : 1.0, 8.4, 8);
    fuseGeo.rotateX(Math.PI / 2);
    fuseGeo.scale(1.4, 0.5, 1.0);
    const fuselage = new THREE.Mesh(fuseGeo, hullMaterial);
    group.add(fuselage);

    const canopyGeo = new THREE.CylinderGeometry(0.1, 0.5, 2.8, 6);
    canopyGeo.rotateX(Math.PI / 2);
    canopyGeo.scale(0.85, 0.7, 1.0);
    const canopy = new THREE.Mesh(canopyGeo, canopyMaterial);
    canopy.position.set(0, 0.38, -1.0);
    group.add(canopy);
    cockpitOccludingMeshes.push(canopy);

    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 0);
    wingShape.lineTo(isSu57 ? 4.2 : 3.8, 1.6);
    wingShape.lineTo(isSu57 ? 3.6 : 3.2, 3.4);
    wingShape.lineTo(0, 3.2);
    wingShape.closePath();
    const wingExtrude = new THREE.ExtrudeGeometry(wingShape, { depth: 0.09, bevelEnabled: false });
    wingExtrude.rotateX(Math.PI / 2);
    wingExtrude.center();

    const rightWing = new THREE.Mesh(wingExtrude, hullMaterial);
    rightWing.position.set(isSu57 ? 2.1 : 1.9, -0.05, 0.5);
    group.add(rightWing);

    const leftWing = rightWing.clone();
    leftWing.scale.set(-1, 1, 1);
    leftWing.position.set(isSu57 ? -2.1 : -1.9, -0.05, 0.5);
    group.add(leftWing);

    const finShape = new THREE.Shape();
    finShape.moveTo(0, 0);
    finShape.lineTo(0.2, 1.7);
    finShape.lineTo(0.9, 1.7);
    finShape.lineTo(1.8, 0);
    finShape.closePath();
    const finExtrude = new THREE.ExtrudeGeometry(finShape, { depth: 0.05, bevelEnabled: false });
    finExtrude.center();

    const finR = new THREE.Mesh(finExtrude, accentMaterial);
    finR.rotation.y = Math.PI / 2;
    finR.rotation.x = -0.42;
    finR.position.set(0.8, 0.85, 2.4);

    const finL = new THREE.Mesh(finExtrude, accentMaterial);
    finL.rotation.y = Math.PI / 2;
    finL.rotation.x = 0.42;
    finL.position.set(-0.8, 0.85, 2.4);
    group.add(finR, finL);

    const elevGeo = new THREE.BoxGeometry(1.6, 0.06, 1.1);
    const elevR = new THREE.Mesh(elevGeo, accentMaterial);
    elevR.name = 'horizontal_stabilator_right';
    elevR.position.set(1.4, -0.05, 3.4);
    const elevL = new THREE.Mesh(elevGeo, accentMaterial);
    elevL.name = 'horizontal_stabilator_left';
    elevL.position.set(-1.4, -0.05, 3.4);
    group.add(elevR, elevL);
    fleetStabPivots.push(elevR, elevL);

    const nozzleGeo = new THREE.CylinderGeometry(0.35, 0.42, 0.9, 10, 1, true);
    nozzleGeo.rotateX(Math.PI / 2);
    const nozzleSpacing = isSu57 ? 1.0 : 0.65;

    const nozR = new THREE.Mesh(nozzleGeo, nozzleMaterial);
    nozR.position.set(nozzleSpacing, 0, 4.0);
    const nozL = new THREE.Mesh(nozzleGeo, nozzleMaterial);
    nozL.position.set(-nozzleSpacing, 0, 4.0);
    group.add(nozR, nozL);

    exhaustSpecs.push(
      { position: new THREE.Vector3(nozzleSpacing, 0, 4.35), radius: 0.28, length: 2.4 },
      { position: new THREE.Vector3(-nozzleSpacing, 0, 4.35), radius: 0.28, length: 2.4 }
    );

    group.scale.set(2.25, 2.25, 2.25); // ~18.9m - 19.8m real fighter span
  } else if (aircraftId === 'a10') {
    const fuseGeo = new THREE.CylinderGeometry(0.65, 0.7, 7.8, 12);
    fuseGeo.rotateX(Math.PI / 2);
    const fuselage = new THREE.Mesh(fuseGeo, hullMaterial);
    group.add(fuselage);

    const canopyGeo = new THREE.SphereGeometry(0.58, 10, 8);
    canopyGeo.scale(0.8, 0.7, 1.8);
    const canopy = new THREE.Mesh(canopyGeo, canopyMaterial);
    canopy.position.set(0, 0.5, -1.8);
    group.add(canopy);
    cockpitOccludingMeshes.push(canopy);

    const gunGeo = new THREE.CylinderGeometry(0.16, 0.16, 1.2, 8);
    gunGeo.rotateX(Math.PI / 2);
    const gun = new THREE.Mesh(gunGeo, nozzleMaterial);
    gun.position.set(-0.12, -0.3, -4.2);
    group.add(gun);

    const wingGeo = new THREE.BoxGeometry(8.6, 0.12, 1.8);
    const wing = new THREE.Mesh(wingGeo, hullMaterial);
    wing.position.set(0, 0.1, -0.2);
    group.add(wing);

    const podGeo = new THREE.CylinderGeometry(0.55, 0.5, 2.2, 12);
    podGeo.rotateX(Math.PI / 2);
    const podR = new THREE.Mesh(podGeo, accentMaterial);
    podR.position.set(0.95, 0.85, 1.4);
    const podL = new THREE.Mesh(podGeo, accentMaterial);
    podL.position.set(-0.95, 0.85, 1.4);
    group.add(podR, podL);

    const hTailGeo = new THREE.BoxGeometry(3.6, 0.08, 1.0);
    const hTail = new THREE.Mesh(hTailGeo, hullMaterial);
    hTail.name = 'horizontal_stabilator_center';
    hTail.position.set(0, 0.25, 3.6);
    group.add(hTail);
    fleetStabPivots.push(hTail);

    const vTailGeo = new THREE.BoxGeometry(0.06, 1.4, 0.9);
    const vTailR = new THREE.Mesh(vTailGeo, accentMaterial);
    vTailR.position.set(1.7, 0.75, 3.6);
    const vTailL = new THREE.Mesh(vTailGeo, accentMaterial);
    vTailL.position.set(-1.7, 0.75, 3.6);
    group.add(vTailR, vTailL);

    exhaustSpecs.push(
      { position: new THREE.Vector3(0.95, 0.85, 2.45), radius: 0.34, length: 1.5 },
      { position: new THREE.Vector3(-0.95, 0.85, 2.45), radius: 0.34, length: 1.5 }
    );

    group.scale.set(2.05, 2.05, 2.05); // ~16.2m length, 17.5m wingspan
  } else {
    // SR-72 Darkstar (24m hypersonic waverider)
    const fuseGeo = new THREE.ConeGeometry(0.9, 11.0, 10);
    fuseGeo.rotateX(Math.PI / 2);
    fuseGeo.scale(1.6, 0.4, 1.0);
    const fuselage = new THREE.Mesh(fuseGeo, hullMaterial);
    group.add(fuselage);

    const canopyGeo = new THREE.BoxGeometry(0.6, 0.2, 2.4);
    const canopy = new THREE.Mesh(canopyGeo, canopyMaterial);
    canopy.position.set(0, 0.22, -1.8);
    group.add(canopy);
    cockpitOccludingMeshes.push(canopy);

    const wingGeo = new THREE.BoxGeometry(5.2, 0.06, 4.2);
    const wing = new THREE.Mesh(wingGeo, hullMaterial);
    wing.position.set(0, -0.05, 1.2);
    group.add(wing);

    const finGeo = new THREE.BoxGeometry(0.06, 1.1, 1.6);
    const finR = new THREE.Mesh(finGeo, accentMaterial);
    finR.rotation.z = -0.3;
    finR.position.set(1.1, 0.5, 3.2);
    const finL = new THREE.Mesh(finGeo, accentMaterial);
    finL.rotation.z = 0.3;
    finL.position.set(-1.1, 0.5, 3.2);
    group.add(finR, finL);

    const scramjetGeo = new THREE.BoxGeometry(0.8, 0.35, 1.2);
    const scramR = new THREE.Mesh(scramjetGeo, nozzleMaterial);
    scramR.position.set(0.7, 0, 5.0);
    const scramL = new THREE.Mesh(scramjetGeo, nozzleMaterial);
    scramL.position.set(-0.7, 0, 5.0);
    group.add(scramR, scramL);

    exhaustPrimaryHex = '#38bdf8';
    exhaustDiamondHex = '#e0f2fe';
    exhaustSpecs.push(
      { position: new THREE.Vector3(0.7, 0, 5.5), radius: 0.32, length: 3.4 },
      { position: new THREE.Vector3(-0.7, 0, 5.5), radius: 0.32, length: 3.4 }
    );

    group.scale.set(2.18, 2.18, 2.18);
  }

  const exhaust = createRealisticExhaustSystem(group, exhaustSpecs, exhaustPrimaryHex, exhaustDiamondHex);
  const localGroundY = -2.0 / (group.scale.y || 1);
  const gearSystem = createAnimatedLandingGear(localGroundY, -2.5, 0.6, 0.85, -0.16);
  group.add(gearSystem.gearGroup);

  return {
    group,
    afterburnerFlames: exhaust.flames,
    muzzleFlash,
    gearGroup: gearSystem.gearGroup,
    updateGear: gearSystem.update,
    updateExhaust: exhaust.update,
    updateSurfaces: (pitch, _r, _y, _flaps, _ab, timeSec) => {
      const stabTarget = computeStabilatorPitchAngle(pitch);
      for (const sp of fleetStabPivots) {
        sp.rotation.x = THREE.MathUtils.lerp(sp.rotation.x, stabTarget, 0.25);
      }
      const blinkPhase = timeSec % 1.2;
      fleetStrobe.visible = blinkPhase < 0.12 || (blinkPhase > 0.2 && blinkPhase < 0.3);
    },
    setCockpitMode: (inCockpit: boolean) => {
      for (const m of cockpitOccludingMeshes) {
        m.visible = !inCockpit;
      }
    },
  };
}

// Optional user-supplied GLB Loader (e.g. locally exported Meshy GLB) normalized to 15.06m facing -Z
export async function loadCustomGlbAircraft(url: string): Promise<AircraftMeshBundle> {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(url);

  const root = gltf.scene;
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const scaleFactor = 15.06 / maxDim;

  root.position.sub(center);
  const wrapper = new THREE.Group();
  wrapper.name = 'custom_glb_aircraft';

  const modelPivot = new THREE.Group();
  modelPivot.scale.setScalar(scaleFactor);
  modelPivot.add(root);
  wrapper.add(modelPivot);

  const exhaust = createRealisticExhaustSystem(
    wrapper,
    [{ position: new THREE.Vector3(0, 0, 7.45), radius: 0.46, length: 4.6 }],
    '#fb923c',
    '#e0f2fe'
  );

  const muzzleFlash = new THREE.PointLight('#ffaa22', 0, 28);
  muzzleFlash.position.set(0, 0.2, -7.8);
  wrapper.add(muzzleFlash);

  const gearSystem = createAnimatedLandingGear(-2.0, -3.9, 1.25, 1.35, -0.34);
  wrapper.add(gearSystem.gearGroup);

  return {
    group: wrapper,
    afterburnerFlames: exhaust.flames,
    muzzleFlash,
    gearGroup: gearSystem.gearGroup,
    updateGear: gearSystem.update,
    updateExhaust: exhaust.update,
    updateSurfaces: () => {
      // Custom GLB does not have rigged procedural control surfaces
    },
    setCockpitMode: () => {
      // External custom GLB preserves cockpit framing as authored
    },
  };
}
