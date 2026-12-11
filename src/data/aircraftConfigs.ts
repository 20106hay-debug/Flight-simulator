import type { AircraftConfig } from '../types/flight.ts';

export type HudStyleType = 'usaf-green' | 'russian-cyan' | 'hypersonic-blue' | 'airliner-efis' | 'x15-rocket';

export interface HudThemeTokens {
  style: HudStyleType;
  label: string;
  primaryHex: string;
  secondaryHex: string;
  borderRgba: string;
  glowRgba: string;
  strokeBgRgba: string;
}

export interface AircraftVfxThresholds {
  afterburnerThrottle: number;
  supercruiseMach: number;
  scramjetMinAltMeters: number;
  scramjetMinMach: number;
  plasmaGlowStartMach: number;
  wingtipVortexAoaDeg: number;
  cannonRecoilMs2: number;
  hasTvc2D: boolean;
  hasTvc3D: boolean;
  postStallTvcAuthority: number;
  isScramjetHypersonic: boolean;
  hasRocketEngine?: boolean;
  hasRcsThrusters?: boolean;
}

export interface AircraftGearFootprint {
  noseZ: number;
  mainZ: number;
  trackX: number;
  hipY: number;
  mainHipXRatio?: number;
  wheelRadiusM: number;
  /** Vertical distance (meters) from aircraft origin (y=0) down to extended, uncompressed tire bottom */
  wheelBottomOffsetM: number;
  /** Vertical distance (meters) from aircraft origin (y=0) down to lowest fuselage/belly point when gear is retracted */
  bellyBottomOffsetM: number;
}

export interface AirframeContactPoint {
  x: number;
  y: number;
  z: number;
  kind: 'engine' | 'tail' | 'belly' | 'intake' | 'nose' | 'wingtip';
}

export interface GearTireDropProfile {
  wheelBottomOffsetM: number;
  bellyBottomOffsetM: number;
  maxOleoTravelM: number;
  cosMainStrut: number;
  noseClearanceM: number;
  mainClearanceM: number;
  cgClearanceM: number;
  effectiveSupportDropM: number;
  oleoPitchTrimRad: number;
}

function smoothstep01(v: number): number {
  const c = v < 0 ? 0 : v > 1 ? 1 : v;
  return c * c * (3 - 2 * c);
}

/**
 * Computes exact 3D tire-bottom vertical clearances & 3-point oleo suspension pitch trim
 * matching createAnimatedLandingGear() kinematics pixel-for-pixel across all aircraft.
 */
export function computeGearTireDropProfile(
  gear: AircraftGearFootprint,
  gearDeployProgress: number,
  mainGearCompression: number = 0,
  noseGearCompression?: number,
  groundFlarePitchRad: number = 0
): GearTireDropProfile {
  const wheelBottomOffsetM = gear.wheelBottomOffsetM;
  const bellyBottomOffsetM = gear.bellyBottomOffsetM;
  const drop = Math.max(0.5, Math.abs(-wheelBottomOffsetM - gear.hipY));
  const mainWheelRadius = drop * 0.198;
  const mainAxleDrop = drop - mainWheelRadius;
  const footX = gear.trackX * (1 - (gear.mainHipXRatio ?? 0.34));
  const cosMainStrut = mainAxleDrop / Math.hypot(footX, mainAxleDrop);
  const maxOleoTravelM = drop * 0.15;

  const p = gearDeployProgress < 0 ? 0 : gearDeployProgress > 1 ? 1 : gearDeployProgress;
  const noseExt = smoothstep01((p - 0.24) / 0.52);
  const mainExt = smoothstep01((p - 0.24) / 0.54);

  const mainComp = p > 0.85 ? Math.max(0, Math.min(1, mainGearCompression)) : 0;
  const noseComp = p > 0.85 ? Math.max(0, Math.min(1, noseGearCompression ?? mainGearCompression)) : 0;

  const noseSwingCos = Math.max(0, Math.cos((1 - noseExt) * (Math.PI * 0.502)));
  const mainSwingCos = Math.max(0, Math.cos((1 - mainExt) * (Math.PI * 0.505)));

  const noseRawDrop = -gear.hipY + drop * noseSwingCos - noseComp * maxOleoTravelM;
  const mainRawDrop = -gear.hipY + drop * mainSwingCos - cosMainStrut * mainComp * maxOleoTravelM;

  const noseClearanceM = Math.max(bellyBottomOffsetM, noseRawDrop);
  const mainClearanceM = Math.max(bellyBottomOffsetM, mainRawDrop);

  const wheelbase = Math.max(0.5, gear.mainZ - gear.noseZ);
  const tCg = Math.max(0, Math.min(1.5, (0 - gear.noseZ) / wheelbase));
  const cgClearanceM = noseClearanceM + (mainClearanceM - noseClearanceM) * tCg;

  const oleoPitchTrimRad =
    p > 0.85 ? Math.atan2(noseClearanceM - mainClearanceM, wheelbase) : 0;
  const clampedFlare = Math.max(0, groundFlarePitchRad);
  const flareCos = Math.cos(clampedFlare);
  const flareSin = Math.sin(clampedFlare);
  const flareMainSupport = mainClearanceM * flareCos + gear.mainZ * flareSin;
  const flareBlend = smoothstep01(clampedFlare / 0.018);
  const effectiveSupportDropM =
    cgClearanceM + (Math.max(0.35, flareMainSupport) - cgClearanceM) * flareBlend;

  return {
    wheelBottomOffsetM,
    bellyBottomOffsetM,
    maxOleoTravelM,
    cosMainStrut,
    noseClearanceM,
    mainClearanceM,
    cgClearanceM,
    effectiveSupportDropM,
    oleoPitchTrimRad,
  };
}

export type AutopilotCategory = 'airliner' | 'fighter' | 'attacker' | 'hypersonic';

export interface AircraftAutopilotProfileMeta {
  category: AutopilotCategory;
  profileLabel: string;
  strategyBadge: string;
  summaryTag: string;
}

export interface AircraftDataProfile extends AircraftConfig {
  maxThrustKn: number;
  maxMach: number;
  maxAoaDeg: number;
  cobraMaxAoaDeg: number;
  rollRateDegS: number;
  wingAreaM2: number;
  emptyMassKg: number;
  maxTakeoffKg: number;
  gearGeometry: AircraftGearFootprint;
  airframeContactPoints: ReadonlyArray<AirframeContactPoint>;
  cannonName: string;
  initialCannonAmmo: number;
  hudStyle: HudStyleType;
  vfxThresholds: AircraftVfxThresholds;
  autopilotProfile?: AircraftAutopilotProfileMeta;
  isCivilian?: boolean;
  hasAfterburner?: boolean;
  hasThrustReverser?: boolean;
  hasRocketEngine?: boolean;
  hasRcsThrusters?: boolean;
  inertiaMultiplier?: number;
  chaseDistanceM?: number;
  cockpitEyeOffset?: { x: number; y: number; z: number };
}

/**
 * Computes physical tailstrike / engine-nacelle ground clearance pitch ceiling (radians)
 * around the main landing gear pivot for the given aircraft and oleo compression.
 */
export function computeTailstrikePitchLimitRad(
  profile: AircraftDataProfile,
  gearDeployProgress: number,
  mainGearCompression: number = 0
): number {
  if (gearDeployProgress < 0.45) return 0.21;
  const gearProf = computeGearTireDropProfile(profile.gearGeometry, gearDeployProgress, mainGearCompression);
  const mainZ = profile.gearGeometry.mainZ;
  let minLimit = 0.215; // ~12.3 deg upper mechanical limit
  for (let i = 0; i < profile.airframeContactPoints.length; i++) {
    const pt = profile.airframeContactPoints[i];
    const aftDist = pt.z - mainZ;
    if (aftDist <= 0.25) continue;
    const verticalClearance = gearProf.mainClearanceM + pt.y;
    const tanTheta = Math.max(0.04, verticalClearance / aftDist);
    const angleRad = Math.atan(tanTheta);
    if (angleRad < minLimit) {
      minLimit = angleRad;
    }
  }
  return minLimit;
}

export const HUD_THEMES: Record<HudStyleType, HudThemeTokens> = {
  'usaf-green': {
    style: 'usaf-green',
    label: 'USAF MIL-STD HUD',
    primaryHex: '#00FF41',
    secondaryHex: '#86efac',
    borderRgba: 'rgba(0, 255, 65, 0.5)',
    glowRgba: 'rgba(0, 255, 65, 0.42)',
    strokeBgRgba: 'rgba(0, 18, 6, 0.85)',
  },
  'russian-cyan': {
    style: 'russian-cyan',
    label: 'RU ILS-31 CYAN HUD',
    primaryHex: '#18f0d8',
    secondaryHex: '#99f6e4',
    borderRgba: 'rgba(24, 240, 216, 0.52)',
    glowRgba: 'rgba(24, 240, 216, 0.42)',
    strokeBgRgba: 'rgba(2, 24, 26, 0.85)',
  },
  'hypersonic-blue': {
    style: 'hypersonic-blue',
    label: 'SKUNK WORKS HYPERSONIC HUD',
    primaryHex: '#38bdf8',
    secondaryHex: '#bae6fd',
    borderRgba: 'rgba(56, 189, 248, 0.52)',
    glowRgba: 'rgba(56, 189, 248, 0.42)',
    strokeBgRgba: 'rgba(6, 18, 36, 0.85)',
  },
  'airliner-efis': {
    style: 'airliner-efis',
    label: 'AIRBUS A350 EFIS / HUD',
    primaryHex: '#38bdf8',
    secondaryHex: '#e0f2fe',
    borderRgba: 'rgba(56, 189, 248, 0.55)',
    glowRgba: 'rgba(56, 189, 248, 0.38)',
    strokeBgRgba: 'rgba(6, 20, 38, 0.88)',
  },
  'x15-rocket': {
    style: 'x15-rocket',
    label: 'NASA X-15 RESEARCH HUD',
    primaryHex: '#fbbf24',
    secondaryHex: '#fef08a',
    borderRgba: 'rgba(251, 191, 36, 0.55)',
    glowRgba: 'rgba(251, 191, 36, 0.40)',
    strokeBgRgba: 'rgba(24, 14, 4, 0.86)',
  },
};

export const AIRCRAFT_PROFILES: AircraftDataProfile[] = [
  {
    id: 'f16',
    name: 'F-16C Block 50 戰隼 (Have Glass V)',
    codename: 'Block 50 Viper',
    description:
      '美國空軍第 50 批次 F-16C 戰隼（15.06m 全比例翼身融合機體），搭載 Have Glass V 雷達吸波深灰塗裝、F110 動態收斂-擴散噴嘴與 9G 線傳飛控。',
    role: '第4.5代多用途制空戰機 (SEAD / Multirole)',
    price: 0,
    unlocked: true,
    maxThrustKn: 129,
    maxMach: 2.0,
    maxAoaDeg: 25.0,
    cobraMaxAoaDeg: 25.0,
    rollRateDegS: 180,
    wingAreaM2: 27.87,
    emptyMassKg: 8570,
    maxTakeoffKg: 19200,
    gearGeometry: { noseZ: -3.9, mainZ: 1.25, trackX: 1.35, hipY: -0.34, wheelRadiusM: 0.33, wheelBottomOffsetM: 2.0, bellyBottomOffsetM: 1.06 },
    airframeContactPoints: [
      { x: 0, y: -0.15, z: -6.75, kind: 'nose' },
      { x: 0, y: -1.06, z: -1.0, kind: 'intake' },
      { x: 0, y: -1.06, z: 2.6, kind: 'belly' },
      { x: -0.5, y: -0.9, z: 6.57, kind: 'tail' },
      { x: 0.5, y: -0.9, z: 6.57, kind: 'tail' },
      { x: 0, y: -0.57, z: 7.55, kind: 'engine' },
      { x: -4.99, y: -0.18, z: 3.66, kind: 'wingtip' },
      { x: 4.99, y: -0.18, z: 3.66, kind: 'wingtip' },
    ],
    cannonName: 'M61A1 20mm',
    initialCannonAmmo: 800,
    hudStyle: 'usaf-green',
    autopilotProfile: {
      category: 'fighter',
      profileLabel: '戰機敏捷戰術模式',
      strategyBadge: 'TACTICAL FIGHTER',
      summaryTag: '高滾轉坡度 · 動態領先轉彎 · 後燃爬升與減速板控速',
    },
    vfxThresholds: {
      afterburnerThrottle: 0.85,
      supercruiseMach: 0,
      scramjetMinAltMeters: 0,
      scramjetMinMach: 0,
      plasmaGlowStartMach: 99,
      wingtipVortexAoaDeg: 11.5,
      cannonRecoilMs2: 0,
      hasTvc2D: false,
      hasTvc3D: false,
      postStallTvcAuthority: 0,
      isScramjetHypersonic: false,
    },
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
      { name: 'USAF Have Glass V (Block 50)', hullColor: '#4c545e', accentColor: '#2d333b', canopyColor: '#d9a441' },
      { name: '雷鳥表演隊塗裝 (Thunderbirds)', hullColor: '#f8fafc', accentColor: '#d91e2a', canopyColor: '#1b2a3b' },
      { name: '隱形墨黑 (Stealth Black)', hullColor: '#1a1d20', accentColor: '#0d0e10', canopyColor: '#152535' },
    ],
  },
  {
    id: 'f22',
    name: 'F-22A 猛禽 (Raptor)',
    codename: 'Air Dominance',
    description:
      '第5代雙發隱形空優戰機（18.92m 全比例機體），搭載金屬銀灰鋸齒 RAM 吸波塗裝、二維矢量推力噴嘴（±20°）、1.8 馬赫超音速巡航與 60° 攻角過失速超機動飛控。',
    role: '第5代隱形空優 (Air Dominance)',
    price: 0,
    unlocked: true,
    maxThrustKn: 312,
    maxMach: 2.25,
    maxAoaDeg: 60.0,
    cobraMaxAoaDeg: 60.0,
    rollRateDegS: 195,
    wingAreaM2: 78.04,
    emptyMassKg: 19700,
    maxTakeoffKg: 38000,
    gearGeometry: { noseZ: -5.2, mainZ: 1.45, trackX: 1.65, hipY: -0.34, mainHipXRatio: 0.76, wheelRadiusM: 0.36, wheelBottomOffsetM: 2.0, bellyBottomOffsetM: 0.42 },
    airframeContactPoints: [
      { x: 0, y: -0.23, z: -6.7, kind: 'nose' },
      { x: -1.55, y: -0.37, z: -3.23, kind: 'intake' },
      { x: 1.55, y: -0.37, z: -3.23, kind: 'intake' },
      { x: 0, y: -0.38, z: 2.53, kind: 'belly' },
      { x: -0.78, y: -0.4, z: 9.26, kind: 'engine' },
      { x: 0.78, y: -0.4, z: 9.26, kind: 'engine' },
      { x: -6.78, y: -0.11, z: 3.85, kind: 'wingtip' },
      { x: 6.78, y: -0.11, z: 3.85, kind: 'wingtip' },
    ],
    cannonName: 'M61A2 20mm',
    initialCannonAmmo: 800,
    hudStyle: 'usaf-green',
    autopilotProfile: {
      category: 'fighter',
      profileLabel: '戰機敏捷戰術模式',
      strategyBadge: 'TACTICAL FIGHTER',
      summaryTag: '超音速巡航能量 · 大坡度戰術轉彎 · 向量精準進場',
    },
    vfxThresholds: {
      afterburnerThrottle: 0.85,
      supercruiseMach: 1.82,
      scramjetMinAltMeters: 0,
      scramjetMinMach: 0,
      plasmaGlowStartMach: 99,
      wingtipVortexAoaDeg: 11.0,
      cannonRecoilMs2: 0,
      hasTvc2D: true,
      hasTvc3D: false,
      postStallTvcAuthority: 1.0,
      isScramjetHypersonic: false,
    },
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
      { name: '金屬銀灰 RAM 隱身塗裝 (Metallic Silver-Grey RAM)', hullColor: '#6d7783', accentColor: '#98a1ab', canopyColor: '#e5a928' },
      { name: '數位雪地迷彩 (Arctic Digital)', hullColor: '#c8d1d8', accentColor: '#7a858d', canopyColor: '#d9a441' },
      { name: '午夜魅影 (Midnight Ghost)', hullColor: '#1a1e24', accentColor: '#475569', canopyColor: '#e5a928' },
    ],
  },
  {
    id: 'su57',
    name: 'Su-57 重罪犯 (Felon)',
    codename: 'Apex Hunter',
    description:
      '俄系第5代重型雙發扁平翼身融合隱形戰機（19.8m），配備可動 LEVCON 前緣渦流控制器、全動式外傾雙垂尾、S 型隱身進氣道、3D 全向矢量推力噴嘴（±20° 差動）與 110° 眼鏡蛇過失速機動。',
    role: '第5代重型全向矢量空優戰機 (Heavy Stealth)',
    price: 0,
    unlocked: true,
    maxThrustKn: 304,
    maxMach: 2.15,
    maxAoaDeg: 60.0,
    cobraMaxAoaDeg: 110.0,
    rollRateDegS: 215,
    wingAreaM2: 78.8,
    emptyMassKg: 18500,
    maxTakeoffKg: 35000,
    gearGeometry: { noseZ: -5.65, mainZ: 1.55, trackX: 2.05, hipY: -0.34, mainHipXRatio: 0.66, wheelRadiusM: 0.37, wheelBottomOffsetM: 2.0, bellyBottomOffsetM: 0.54 },
    airframeContactPoints: [
      { x: 0, y: -0.27, z: -6.3, kind: 'nose' },
      { x: -1.3, y: -0.54, z: -2.33, kind: 'intake' },
      { x: 1.3, y: -0.54, z: -2.33, kind: 'intake' },
      { x: 0, y: -0.42, z: 1.8, kind: 'belly' },
      { x: -1.44, y: -0.54, z: 8.28, kind: 'engine' },
      { x: 1.44, y: -0.54, z: 8.28, kind: 'engine' },
      { x: -1.27, y: -0.51, z: 8.67, kind: 'tail' },
      { x: 1.27, y: -0.51, z: 8.67, kind: 'tail' },
      { x: -6.59, y: -0.04, z: 3.93, kind: 'wingtip' },
      { x: 6.59, y: -0.04, z: 3.93, kind: 'wingtip' },
    ],
    cannonName: 'GSh-30-1 30mm',
    initialCannonAmmo: 800,
    hudStyle: 'russian-cyan',
    autopilotProfile: {
      category: 'fighter',
      profileLabel: '戰機敏捷戰術模式',
      strategyBadge: 'TACTICAL FIGHTER',
      summaryTag: '3D 矢量敏捷轉向 · 高爬升率 · 短場精準進場',
    },
    vfxThresholds: {
      afterburnerThrottle: 0.85,
      supercruiseMach: 1.55,
      scramjetMinAltMeters: 0,
      scramjetMinMach: 0,
      plasmaGlowStartMach: 99,
      wingtipVortexAoaDeg: 10.5,
      cannonRecoilMs2: 0,
      hasTvc2D: true,
      hasTvc3D: true,
      postStallTvcAuthority: 1.15,
      isScramjetHypersonic: false,
    },
    baseStats: {
      maxSpeed: 2500,
      acceleration: 32,
      turnRate: 48,
      rollRate: 215,
      liftCoeff: 1.52,
      stallSpeed: 155,
      durability: 165,
      cannonRate: 18,
      missileCount: 8,
    },
    paintSchemes: [
      { name: '俄空天軍數位破裂迷彩 (Digital Splinter Camo)', hullColor: '#8ba1b2', accentColor: '#3f4c58', canopyColor: '#d9a441' },
      { name: '深海藍巡弋 (Oceanic Blue)', hullColor: '#3d5a73', accentColor: '#1d2c38', canopyColor: '#d9a441' },
      { name: '原型機碳纖 (Prototype Carbon)', hullColor: '#22252a', accentColor: '#c83232', canopyColor: '#e5a928' },
    ],
  },
  {
    id: 'a10',
    name: 'A-10C 雷霆二式 疣豬 (Warthog)',
    codename: 'Tank Buster',
    description:
      '傳奇低空重裝對地支援攻擊機（16.26m），配備機頭偏左 30mm 七管旋轉 GAU-8/A 復仇者機砲（1,174 發）、11 具滿載掛架、高置 TF34 雙發渦扇、H 型尾翼、鈦合金裝甲浴缸座艙與雙色幽靈灰重度舊化塗裝。',
    role: '密接支援重裝攻擊機 (CAS Attacker)',
    price: 0,
    unlocked: true,
    maxThrustKn: 80.6,
    maxMach: 0.62,
    maxAoaDeg: 28.0,
    cobraMaxAoaDeg: 28.0,
    rollRateDegS: 125,
    wingAreaM2: 47.0,
    emptyMassKg: 11321,
    maxTakeoffKg: 23000,
    gearGeometry: { noseZ: -5.85, mainZ: -0.35, trackX: 2.55, hipY: -0.36, mainHipXRatio: 0.94, wheelRadiusM: 0.38, wheelBottomOffsetM: 2.0, bellyBottomOffsetM: 1.30 },
    airframeContactPoints: [
      { x: -0.14, y: -0.62, z: -7.98, kind: 'nose' },
      { x: 0, y: -1.3, z: -5.85, kind: 'belly' },
      { x: 0, y: -1.12, z: 0.74, kind: 'belly' },
      { x: -3.13, y: -1.05, z: 0.25, kind: 'belly' },
      { x: 3.13, y: -1.05, z: 0.25, kind: 'belly' },
      { x: 0, y: -0.66, z: 5.8, kind: 'tail' },
      { x: 0, y: -0.34, z: 7.8, kind: 'tail' },
      { x: -1.92, y: 0.4, z: 4.95, kind: 'engine' },
      { x: 1.92, y: 0.4, z: 4.95, kind: 'engine' },
      { x: -8.6, y: -0.23, z: -0.27, kind: 'wingtip' },
      { x: 8.6, y: -0.23, z: -0.27, kind: 'wingtip' },
    ],
    cannonName: 'GAU-8 30mm',
    initialCannonAmmo: 1174,
    hudStyle: 'usaf-green',
    autopilotProfile: {
      category: 'attacker',
      profileLabel: '重裝低空精準模式',
      strategyBadge: 'LOW-ALT CAS',
      summaryTag: '高地形安全裕度 · 抗亂流穩定轉彎 · 中低速精準進場',
    },
    vfxThresholds: {
      afterburnerThrottle: 0.85,
      supercruiseMach: 0,
      scramjetMinAltMeters: 0,
      scramjetMinMach: 0,
      plasmaGlowStartMach: 99,
      wingtipVortexAoaDeg: 13.0,
      cannonRecoilMs2: 5.2,
      hasTvc2D: false,
      hasTvc3D: false,
      postStallTvcAuthority: 0,
      isScramjetHypersonic: false,
    },
    baseStats: {
      maxSpeed: 760,
      acceleration: 21,
      turnRate: 36,
      rollRate: 125,
      liftCoeff: 2.05,
      stallSpeed: 215,
      durability: 320,
      cannonRate: 38,
      missileCount: 10,
    },
    paintSchemes: [
      { name: 'USAF 雙色幽靈灰重度舊化 (Compass Ghost Grey)', hullColor: '#7b8288', accentColor: '#5c6369', canopyColor: '#3a4f59' },
      { name: '歐洲荒野灰 (Euro Tactical)', hullColor: '#5c646b', accentColor: '#373c40', canopyColor: '#32454a' },
      { name: '沙漠風暴 (Desert Sand)', hullColor: '#a89476', accentColor: '#695a43', canopyColor: '#32454a' },
    ],
  },
  {
    id: 'darkstar',
    name: 'SR-72 暗星 (Darkstar)',
    codename: 'Hypersonic Titan',
    description:
      '高超音速乘波體偵察戰機（24.0m），採用修長尖銳稜線升力體、齊平石英座艙、TBCC 雙模式超燃衝壓引擎（50,000 ft 以上自動點火極速 6.0 馬赫）、耐熱黑鐵球漆隔熱瓦與馬赫 4.5+ 氣動等離子火鞘。',
    role: '極音速 6 馬赫次軌道戰機 (Hypersonic)',
    price: 0,
    unlocked: true,
    externalModelUrl: 'https://www.meshy.ai/s/RqfSko',
    maxThrustKn: 520,
    maxMach: 6.0,
    maxAoaDeg: 24.0,
    cobraMaxAoaDeg: 24.0,
    rollRateDegS: 150,
    wingAreaM2: 98.5,
    emptyMassKg: 24500,
    maxTakeoffKg: 52000,
    gearGeometry: { noseZ: -6.85, mainZ: 2.05, trackX: 2.22, hipY: -0.32, wheelRadiusM: 0.35, wheelBottomOffsetM: 2.0, bellyBottomOffsetM: 0.85 },
    airframeContactPoints: [
      { x: 0, y: -0.2, z: -7.2, kind: 'nose' },
      { x: -0.73, y: -0.61, z: 0.92, kind: 'intake' },
      { x: 0.73, y: -0.61, z: 0.92, kind: 'intake' },
      { x: 0, y: -0.43, z: 5.6, kind: 'belly' },
      { x: -1.64, y: -0.85, z: 9.53, kind: 'engine' },
      { x: 1.64, y: -0.85, z: 9.53, kind: 'engine' },
      { x: -1.56, y: -0.67, z: 11.23, kind: 'tail' },
      { x: 1.56, y: -0.67, z: 11.23, kind: 'tail' },
      { x: -6.84, y: -0.07, z: 8.05, kind: 'wingtip' },
      { x: 6.84, y: -0.07, z: 8.05, kind: 'wingtip' },
    ],
    cannonName: 'M61A2 20mm',
    initialCannonAmmo: 800,
    hudStyle: 'hypersonic-blue',
    autopilotProfile: {
      category: 'hypersonic',
      profileLabel: '高超音速大提前量模式',
      strategyBadge: 'HYPERSONIC',
      summaryTag: '超大轉彎提前量 · 高空超燃巡航 · 提早能量衰退與長進場',
    },
    vfxThresholds: {
      afterburnerThrottle: 0.85,
      supercruiseMach: 0,
      scramjetMinAltMeters: 15240,
      scramjetMinMach: 2.95,
      plasmaGlowStartMach: 4.5,
      wingtipVortexAoaDeg: 14.0,
      cannonRecoilMs2: 0,
      hasTvc2D: false,
      hasTvc3D: false,
      postStallTvcAuthority: 0,
      isScramjetHypersonic: true,
    },
    baseStats: {
      maxSpeed: 7450,
      acceleration: 44,
      turnRate: 24,
      rollRate: 150,
      liftCoeff: 1.02,
      stallSpeed: 370,
      durability: 190,
      cannonRate: 22,
      missileCount: 6,
    },
    paintSchemes: [
      { name: '高超音速吸波黑鐵球漆 (Iron-Ball Matte Black)', hullColor: '#14161a', accentColor: '#5c4b5e', canopyColor: '#263442' },
      { name: '耐熱鈦白 (Thermal Titanium)', hullColor: '#d6dbe0', accentColor: '#2b3038', canopyColor: '#3a5060' },
      { name: '幽靈銀 (Spectre Silver)', hullColor: '#707780', accentColor: '#00d0ff', canopyColor: '#203240' },
    ],
  },
  {
    id: 'f14',
    name: 'F-14D 超級雄貓 (Super Tomcat)',
    codename: 'Fleet Defender',
    description:
      '美國海軍傳奇雙發可變後掠翼重型艦載戰機（19.10m），機翼依馬赫數自動在 20°～68° 間無段後掠，搭載雙具 F110-GE-400 渦扇發動機、寬距雙進氣道、外傾雙垂尾、腹鰭與雙座縱列式泡泡座艙。',
    role: '艦載可變後掠翼重型空優攔截機 (Fleet Defense)',
    price: 0,
    unlocked: true,
    maxThrustKn: 242,
    maxMach: 2.34,
    maxAoaDeg: 32.0,
    cobraMaxAoaDeg: 32.0,
    rollRateDegS: 165,
    wingAreaM2: 54.5,
    emptyMassKg: 19838,
    maxTakeoffKg: 33724,
    gearGeometry: { noseZ: -6.1, mainZ: 1.45, trackX: 2.3, hipY: -0.36, wheelRadiusM: 0.36, wheelBottomOffsetM: 2.0, bellyBottomOffsetM: 0.88 },
    airframeContactPoints: [
      { x: 0, y: -0.46, z: -7.65, kind: 'nose' },
      { x: -1.42, y: -0.68, z: -3.5, kind: 'intake' },
      { x: 1.42, y: -0.68, z: -3.5, kind: 'intake' },
      { x: 0, y: -0.66, z: 1.8, kind: 'belly' },
      { x: -1.42, y: -0.82, z: 7.35, kind: 'tail' },
      { x: 1.42, y: -0.82, z: 7.35, kind: 'tail' },
      { x: -1.42, y: -0.68, z: 8.15, kind: 'engine' },
      { x: 1.42, y: -0.68, z: 8.15, kind: 'engine' },
      { x: -1.42, y: -0.64, z: 8.75, kind: 'engine' },
      { x: 1.42, y: -0.64, z: 8.75, kind: 'engine' },
      { x: -6.2, y: 0.14, z: 3.1, kind: 'wingtip' },
      { x: 6.2, y: 0.14, z: 3.1, kind: 'wingtip' },
    ],
    cannonName: 'M61A1 20mm',
    initialCannonAmmo: 675,
    hudStyle: 'usaf-green',
    autopilotProfile: {
      category: 'fighter',
      profileLabel: '戰機敏捷戰術模式',
      strategyBadge: 'TACTICAL FIGHTER',
      summaryTag: '可變後掠翼高速攔截 · 艦載精準進場下滑道',
    },
    vfxThresholds: {
      afterburnerThrottle: 0.85,
      supercruiseMach: 0,
      scramjetMinAltMeters: 0,
      scramjetMinMach: 0,
      plasmaGlowStartMach: 99,
      wingtipVortexAoaDeg: 11.0,
      cannonRecoilMs2: 0,
      hasTvc2D: false,
      hasTvc3D: false,
      postStallTvcAuthority: 0,
      isScramjetHypersonic: false,
    },
    baseStats: {
      maxSpeed: 2485,
      acceleration: 26,
      turnRate: 38,
      rollRate: 165,
      liftCoeff: 1.38,
      stallSpeed: 195,
      durability: 155,
      cannonRate: 16,
      missileCount: 8,
    },
    paintSchemes: [
      { name: 'VF-103 骷髏旗中隊 (Jolly Rogers Low-Vis)', hullColor: '#8d969e', accentColor: '#1a1d21', canopyColor: '#2a4252' },
      { name: 'VF-1 狼群中隊 (Wolfpack Red/White)', hullColor: '#e6eaee', accentColor: '#c81e2b', canopyColor: '#253949' },
      { name: 'Top Gun 假想敵塗裝 (Adversary Black)', hullColor: '#1c2026', accentColor: '#b91c1c', canopyColor: '#d9a441' },
    ],
  },
  {
    id: 'a350',
    name: 'Airbus A350-900 XWB 寬體客機',
    codename: 'XWB Long-Haul',
    description:
      '空中巴士新世代雙發寬體長程客機（66.8m 全長 / 64.75m 翼展），配備標誌性六片式黑框曲面駕駛艙風擋、融合式翼尖小翼（Blended Winglets）、雙具 Trent XWB 高涵道比渦輪扇發動機（含滑動反推力整流罩）、多輪轉向主起落架與三段式福勒襟翼。',
    role: '遠程雙發寬體民航客機 (Widebody Airliner)',
    price: 0,
    unlocked: true,
    isCivilian: true,
    hasAfterburner: false,
    hasThrustReverser: true,
    inertiaMultiplier: 2.2,
    chaseDistanceM: 88,
    cockpitEyeOffset: { x: -0.52, y: 1.03, z: -29.12 },
    maxThrustKn: 748,
    maxMach: 0.89,
    maxAoaDeg: 18.5,
    cobraMaxAoaDeg: 18.5,
    rollRateDegS: 48,
    wingAreaM2: 443.0,
    emptyMassKg: 142400,
    maxTakeoffKg: 280000,
    gearGeometry: {
      noseZ: -26.2,
      mainZ: 2.4,
      trackX: 5.3,
      hipY: -1.85,
      wheelRadiusM: 0.535,
      wheelBottomOffsetM: 4.55,
      bellyBottomOffsetM: 3.12,
    },
    airframeContactPoints: [
      { x: 0, y: -0.7, z: -33.1, kind: 'nose' },
      { x: 0, y: -3.12, z: -12.0, kind: 'belly' },
      { x: 0, y: -3.12, z: 3.0, kind: 'belly' },
      { x: -9.6, y: -3.28, z: -4.2, kind: 'engine' },
      { x: 9.6, y: -3.28, z: -4.2, kind: 'engine' },
      { x: 0, y: -1.7, z: 22.0, kind: 'tail' },
      { x: 0, y: -0.42, z: 32.6, kind: 'tail' },
      { x: -32.35, y: 1.15, z: 12.2, kind: 'wingtip' },
      { x: 32.35, y: 1.15, z: 12.2, kind: 'wingtip' },
    ],
    cannonName: 'N/A (民航機型)',
    initialCannonAmmo: 0,
    hudStyle: 'airliner-efis',
    autopilotProfile: {
      category: 'airliner',
      profileLabel: '客機舒適航線模式',
      strategyBadge: 'AIRLINER COMFORT',
      summaryTag: '低坡度柔和俯仰 · 節油巡航階梯 · 分段襟翼與反推減速',
    },
    vfxThresholds: {
      afterburnerThrottle: 2.0,
      supercruiseMach: 0,
      scramjetMinAltMeters: 0,
      scramjetMinMach: 0,
      plasmaGlowStartMach: 99,
      wingtipVortexAoaDeg: 11.5,
      cannonRecoilMs2: 0,
      hasTvc2D: false,
      hasTvc3D: false,
      postStallTvcAuthority: 0,
      isScramjetHypersonic: false,
    },
    baseStats: {
      maxSpeed: 950,
      acceleration: 8.8,
      turnRate: 13,
      rollRate: 48,
      liftCoeff: 1.95,
      stallSpeed: 235,
      durability: 240,
      cannonRate: 0,
      missileCount: 0,
    },
    paintSchemes: [
      { name: 'Airbus XWB Carbon House Livery (標準藍白)', hullColor: '#f3f6fa', accentColor: '#0f3d7a', canopyColor: '#131a24' },
      { name: '長榮 / 星空聯盟塗裝 (Emerald Gold)', hullColor: '#f6f7f5', accentColor: '#006847', canopyColor: '#141a21' },
      { name: '碳纖維原型測試機 (Carbon Prototype)', hullColor: '#252b36', accentColor: '#0284c7', canopyColor: '#0d1117' },
    ],
  },
  {
    id: 'x15',
    name: 'North American X-15A-2 高超音速火箭機',
    codename: 'Mach 6.7 Edge of Space',
    description:
      'NASA / USAF 傳奇高超音速亞軌道火箭實驗機（15.45m），採用耐高溫 Inconel-X 黑曜石鎳合金蒙皮、Q-Ball 球形鼻錐、雙側推進劑整流罩、短梯形翼與全動差動水平尾翼（Rolling Tail），搭載 Thiokol XLR99 可調推力液態火箭與高空冷氣彈道姿控推進器（RCS），直衝 Mach 6.7 與 100 km 卡門線邊緣。',
    role: '高超音速亞軌道火箭實驗機 (ROCKET HYPERSONIC)',
    price: 0,
    unlocked: true,
    hasAfterburner: true,
    hasRocketEngine: true,
    hasRcsThrusters: true,
    inertiaMultiplier: 1.45,
    chaseDistanceM: 32,
    cockpitEyeOffset: { x: 0, y: 0.44, z: -4.65 },
    maxThrustKn: 311,
    maxMach: 6.7,
    maxAoaDeg: 24.0,
    cobraMaxAoaDeg: 24.0,
    rollRateDegS: 140,
    wingAreaM2: 18.6,
    emptyMassKg: 6620,
    maxTakeoffKg: 15420,
    gearGeometry: {
      noseZ: -5.40,
      mainZ: 5.45,
      trackX: 1.15,
      hipY: -0.34,
      wheelRadiusM: 0.18,
      wheelBottomOffsetM: 1.65,
      bellyBottomOffsetM: 0.78,
    },
    airframeContactPoints: [
      { x: 0, y: -0.05, z: -7.72, kind: 'nose' },
      { x: 0, y: -0.78, z: -2.5, kind: 'belly' },
      { x: 0, y: -0.78, z: 3.5, kind: 'belly' },
      { x: -0.45, y: -0.72, z: 7.45, kind: 'tail' },
      { x: 0.45, y: -0.72, z: 7.45, kind: 'tail' },
      { x: 0, y: -0.58, z: 7.72, kind: 'engine' },
      { x: -3.40, y: -0.04, z: 3.25, kind: 'wingtip' },
      { x: 3.40, y: -0.04, z: 3.25, kind: 'wingtip' },
    ],
    cannonName: 'N/A (X-15 實驗研究機)',
    initialCannonAmmo: 0,
    hudStyle: 'x15-rocket',
    autopilotProfile: {
      category: 'hypersonic',
      profileLabel: '高超音速大提前量模式',
      strategyBadge: 'HYPERSONIC',
      summaryTag: '亞軌道大轉彎提前量 · 火箭動量階梯下降 · 高速拉平接地',
    },
    vfxThresholds: {
      afterburnerThrottle: 0.55,
      supercruiseMach: 0,
      scramjetMinAltMeters: 0,
      scramjetMinMach: 0,
      plasmaGlowStartMach: 3.4,
      wingtipVortexAoaDeg: 13.5,
      cannonRecoilMs2: 0,
      hasTvc2D: false,
      hasTvc3D: false,
      postStallTvcAuthority: 0,
      isScramjetHypersonic: false,
      hasRocketEngine: true,
      hasRcsThrusters: true,
    },
    baseStats: {
      maxSpeed: 7274,
      acceleration: 48,
      turnRate: 24,
      rollRate: 140,
      liftCoeff: 0.92,
      stallSpeed: 335,
      durability: 175,
      cannonRate: 0,
      missileCount: 0,
    },
    paintSchemes: [
      { name: 'NASA / USAF Inconel-X 消光黑 (Heat-Resistant Obsidian)', hullColor: '#12151a', accentColor: '#f59e0b', canopyColor: '#1e293b' },
      { name: 'X-15A-2 白色燒蝕防熱塗裝 (White Ablative Coat)', hullColor: '#e2e8f0', accentColor: '#0f172a', canopyColor: '#243447' },
      { name: 'Edwards 試飛橘標塗裝 (Edwards Flight Test)', hullColor: '#171a20', accentColor: '#ea580c', canopyColor: '#253545' },
    ],
  },
];

export const AIRCRAFT_CONFIGS: Record<string, AircraftDataProfile> = Object.fromEntries(
  AIRCRAFT_PROFILES.map((profile) => [profile.id, profile])
);

export const AIRCRAFT_REGISTRY: AircraftConfig[] = AIRCRAFT_PROFILES;

export function getAircraftProfile(aircraftId: string): AircraftDataProfile {
  return AIRCRAFT_CONFIGS[aircraftId] || AIRCRAFT_PROFILES[0];
}

export function getHudThemeForAircraft(aircraftId: string): HudThemeTokens {
  const profile = getAircraftProfile(aircraftId);
  return HUD_THEMES[profile.hudStyle] || HUD_THEMES['usaf-green'];
}
