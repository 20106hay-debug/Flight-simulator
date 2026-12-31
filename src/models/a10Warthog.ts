import * as THREE from 'three';
import { AircraftConfig } from '../types/flight';
import { getAircraftProfile } from '../data/aircraftConfigs';
import {
  AircraftMeshBundle,
  buildCockpitDetailGroup,
  computeStabilatorPitchAngle,
  createAircraftExternalLightsSystem,
  createAnimatedLandingGear,
  createRealisticExhaustSystem,
  getAircraftSurfacePbrMaps,
  getGunSootDecalTexture,
} from './jetShared';
import {
  createA10GhostGreyTextureHiRes,
  normalizeExtrudeWingUvs,
} from './aircraftMaterials';

/**
 * Heavy weathered 1024x1024 USAF Two-Tone Compass Ghost Grey matte skin texture.
 */
export function createA10GhostGreyTexture(
  lightHex: string = '#7b8288',
  darkHex: string = '#5c6369'
): THREE.Texture {
  return createA10GhostGreyTextureHiRes(lightHex, darkHex);
}

/**
 * Build 1:1 16.26m Fairchild Republic A-10C Thunderbolt II (Warthog):
 * - Off-center GAU-8/A Avenger 30mm 7-barrel rotary cannon (spins rapidly when firing!)
 * - Armored titanium bathtub cockpit with flat triple-pane bulletproof front windshield
 * - Straight thick high-lift wings with downward-drooped wingtips
 * - 11 underwing/fuselage pylons loaded with AGM-65 Mavericks, GBU-12s & LAU-68 rocket pods
 * - Twin high-mounted General Electric TF34 high-bypass turbofan pods behind wings
 * - H-tail twin vertical stabilizers + heavy black gun-gas soot weathering
 */
export function buildA10WarthogMesh(
  paintSchemeIndex: number,
  config: AircraftConfig
): AircraftMeshBundle {
  const group = new THREE.Group();
  group.name = 'fighter_a10';

  const paint = config.paintSchemes[paintSchemeIndex] || config.paintSchemes[0];
  const skinTex = createA10GhostGreyTexture(paint.hullColor, paint.accentColor);
  const casPbr = getAircraftSurfacePbrMaps('weathered-cas');
  const nozzlePbr = getAircraftSurfacePbrMaps('titanium-nozzle');
  const gunSootTex = getGunSootDecalTexture();

  // Authentic matte weathered military paint with chipped bare-aluminum rivets & edges
  const hullMat = new THREE.MeshStandardMaterial({
    map: skinTex,
    normalMap: casPbr.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    bumpMap: casPbr.bumpMap,
    bumpScale: 0.022,
    roughnessMap: casPbr.roughnessMap,
    metalnessMap: casPbr.metalnessMap,
    color: '#ffffff',
    metalness: 1.0,
    roughness: 1.0,
    envMapIntensity: 0.72,
  });

  const accentMat = new THREE.MeshStandardMaterial({
    color: paint.accentColor,
    normalMap: casPbr.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    bumpMap: casPbr.bumpMap,
    bumpScale: 0.016,
    roughnessMap: casPbr.roughnessMap,
    metalnessMap: casPbr.metalnessMap,
    metalness: 0.9,
    roughness: 1.0,
    envMapIntensity: 0.68,
  });

  const bathtubMat = new THREE.MeshStandardMaterial({
    color: '#474f56',
    normalMap: casPbr.normalMap,
    normalScale: new THREE.Vector2(0.6, 0.6),
    roughnessMap: casPbr.roughnessMap,
    metalness: 0.45,
    roughness: 0.88,
  });

  const gunMetalMat = new THREE.MeshStandardMaterial({
    color: '#1b1e24',
    normalMap: nozzlePbr.normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: nozzlePbr.roughnessMap,
    metalness: 0.9,
    roughness: 0.75,
    envMapIntensity: 1.45,
  });

  const intakeDarkMat = new THREE.MeshStandardMaterial({
    color: '#07090d',
    roughness: 0.94,
    metalness: 0.12,
  });

  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: paint.canopyColor || '#3a4f59',
    metalness: 0.08,
    roughness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.85,
    transparent: true,
    opacity: 0.48,
    side: THREE.DoubleSide,
  });

  const ordnanceWhiteMat = new THREE.MeshStandardMaterial({
    color: '#d8dee6',
    roughness: 0.56,
    metalness: 0.16,
  });
  const ordnanceOliveMat = new THREE.MeshStandardMaterial({
    color: '#46523b',
    roughness: 0.68,
    metalness: 0.14,
  });
  const ordnanceTipMat = new THREE.MeshStandardMaterial({
    color: '#eab308',
    roughness: 0.45,
    metalness: 0.25,
  });

  const cockpitOccludingMeshes: THREE.Object3D[] = [];

  // 1. Rugged Cylindrical-Box Fuselage (16.26m length: nose -8.13m, tail +8.13m)
  const fusePts = [
    new THREE.Vector2(0.16, -7.85),
    new THREE.Vector2(0.68, -7.05),
    new THREE.Vector2(0.88, -5.20),
    new THREE.Vector2(0.92, -1.80),
    new THREE.Vector2(0.84, 2.20),
    new THREE.Vector2(0.62, 5.80),
    new THREE.Vector2(0.32, 7.80),
    new THREE.Vector2(0.06, 8.15),
  ];
  const fuseGeo = new THREE.LatheGeometry(fusePts, 18);
  fuseGeo.rotateX(Math.PI / 2);
  fuseGeo.scale(0.96, 1.06, 1.0);
  const fuselage = new THREE.Mesh(fuseGeo, hullMat);
  group.add(fuselage);

  // Armored Titanium Bathtub Cockpit Tub + Heavy Gun-Gas Soot Weathering across Nose & Canopy Cheeks
  const bathtub = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.88, 3.65), bathtubMat);
  bathtub.name = 'a10_titanium_bathtub';
  bathtub.position.set(0, 0.34, -4.35);
  group.add(bathtub);

  const sootMat = new THREE.MeshBasicMaterial({
    map: gunSootTex,
    transparent: true,
    opacity: 0.86,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const noseSootTop = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 2.8), sootMat);
  noseSootTop.rotation.x = -Math.PI / 2;
  noseSootTop.position.set(-0.08, 0.86, -6.2);
  const noseSootLeft = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 3.1), sootMat);
  noseSootLeft.rotation.y = -Math.PI / 2;
  noseSootLeft.position.set(-0.84, 0.25, -5.85);
  const noseSootRight = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 3.1), sootMat);
  noseSootRight.rotation.y = Math.PI / 2;
  noseSootRight.position.set(0.84, 0.25, -5.85);
  group.add(noseSootTop, noseSootLeft, noseSootRight);

  // Nose Pave Penny / Target Sensor Pod on starboard nose cheek
  const pavePylon = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.26, 0.72), accentMat);
  pavePylon.position.set(0.56, -0.45, -6.25);
  const pavePod = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.78, 12), gunMetalMat);
  pavePod.rotation.x = Math.PI / 2;
  pavePod.position.set(0.56, -0.58, -6.32);
  group.add(pavePylon, pavePod);

  // 2. Iconic Off-Center GAU-8/A Avenger 30mm 7-Barrel Rotary Cannon (x = -0.14m)
  const gauGroup = new THREE.Group();
  gauGroup.name = 'a10_gau8_cannon';
  gauGroup.position.set(-0.14, -0.34, -7.85);

  const gauShroud = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 1.35, 14), hullMat);
  gauShroud.rotation.x = Math.PI / 2;
  gauShroud.position.z = 0.55;
  // Exposed GAU-8/A ammunition feed chute & drum collar fairing underneath nose
  const gauFeedChute = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 1.12), bathtubMat);
  gauFeedChute.name = 'a10_gau8_feed_chute';
  gauFeedChute.position.set(0.06, -0.14, 1.05);
  gauGroup.add(gauShroud, gauFeedChute);

  const barrelHeatMat = new THREE.MeshStandardMaterial({
    color: '#1b1e24',
    normalMap: nozzlePbr.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    emissive: '#ff4d00',
    emissiveIntensity: 0,
    metalness: 0.9,
    roughness: 0.28,
    envMapIntensity: 1.45,
  });

  const gauBarrels = new THREE.Group();
  gauBarrels.name = 'a10_gau8_barrels';
  for (let b = 0; b < 6; b++) {
    const ang = (b / 6) * Math.PI * 2;
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 1.85, 8), barrelHeatMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(Math.cos(ang) * 0.11, Math.sin(ang) * 0.11, -0.25);
    gauBarrels.add(barrel);
  }
  const centerBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 1.85, 8), barrelHeatMat);
  centerBarrel.rotation.x = Math.PI / 2;
  centerBarrel.position.set(0, 0, -0.25);
  const midClamp = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.09, 14), gunMetalMat);
  midClamp.rotation.x = Math.PI / 2;
  midClamp.position.z = -0.52;
  const muzzleClamp = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.175, 0.12, 14), barrelHeatMat);
  muzzleClamp.rotation.x = Math.PI / 2;
  muzzleClamp.position.z = -1.04;
  gauBarrels.add(centerBarrel, midClamp, muzzleClamp);

  // Daylight-visible 3D additive orange-red GAU-8 muzzle flash starburst & core flame cone
  const gauMuzzleFlashGroup = new THREE.Group();
  gauMuzzleFlashGroup.name = 'a10_gau8_muzzle_flash';
  gauMuzzleFlashGroup.position.set(0, 0, -1.25);
  gauMuzzleFlashGroup.visible = false;

  const flashOuterMat = new THREE.MeshBasicMaterial({
    color: '#ff6a00',
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const flashCoreMat = new THREE.MeshBasicMaterial({
    color: '#fff3b0',
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const outerCone = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.55, 8), flashOuterMat);
  outerCone.rotation.x = -Math.PI / 2;
  outerCone.position.z = -0.72;
  const innerCone = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.92, 8), flashCoreMat);
  innerCone.rotation.x = -Math.PI / 2;
  innerCone.position.z = -0.44;
  const flashDisc = new THREE.Mesh(new THREE.CircleGeometry(0.48, 8), flashOuterMat);
  flashDisc.position.z = -0.14;
  const coreDisc = new THREE.Mesh(new THREE.CircleGeometry(0.22, 8), flashCoreMat);
  coreDisc.position.z = -0.11;
  gauMuzzleFlashGroup.add(outerCone, innerCone, flashDisc, coreDisc);

  const finGeo = new THREE.PlaneGeometry(1.18, 0.42);
  for (let f = 0; f < 3; f++) {
    const fin = new THREE.Mesh(finGeo, flashOuterMat);
    fin.position.z = -0.18;
    fin.rotation.z = (f * Math.PI) / 3;
    gauMuzzleFlashGroup.add(fin);
  }

  gauGroup.add(gauBarrels, gauMuzzleFlashGroup);
  group.add(gauGroup);

  // 3. Armored Flat Bulletproof Front Windshield + Framed Canopy + Detailed Cockpit
  const canopyGroup = new THREE.Group();
  canopyGroup.name = 'a10_canopy';
  const canopyShellGeo = new THREE.SphereGeometry(0.76, 18, 12);
  canopyShellGeo.scale(0.84, 0.72, 2.2);
  const canopyGlass = new THREE.Mesh(canopyShellGeo, canopyMat);
  canopyGlass.position.set(0, 0.94, -4.15);

  // Flat armored bulletproof front glass plate + thick titanium frame rails
  const flatWindshield = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.44, 0.05), canopyMat);
  flatWindshield.position.set(0, 1.06, -5.28);
  flatWindshield.rotation.x = 0.62;

  const frontArmorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.06, 0.56), bathtubMat);
  frontArmorFrame.position.set(0, 1.08, -5.28);
  frontArmorFrame.rotation.x = 0.62;
  const canopyArch = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.048, 8, 18, Math.PI), bathtubMat);
  canopyArch.position.set(0, 0.88, -4.35);
  canopyArch.scale.set(0.95, 1.02, 1.0);

  canopyGroup.add(canopyGlass, flatWindshield, frontArmorFrame, canopyArch);
  group.add(canopyGroup);
  cockpitOccludingMeshes.push(canopyGroup);

  const cockpitDetail = buildCockpitDetailGroup({
    position: new THREE.Vector3(0, 1.02, -4.25),
    scale: 1.05,
    hudColorHex: '#00FF41',
    mfdColorHex: '#00FF41',
    visorColorHex: '#334155',
    helmetColorHex: '#64748b',
    sidestick: false,
    armoredWindshield: true,
    canopyOpticsPreset: 'armored-clear',
  });
  group.add(cockpitDetail.detailGroup);
  cockpitOccludingMeshes.push(...cockpitDetail.occludingMeshes);

  // 4. Straight Thick High-Lift Airfoil Wings (17.53m span: ±8.76m) with Downward-Curved Wingtips + 11 Pylons
  const wingCenterShape = new THREE.Shape();
  wingCenterShape.moveTo(-2.1, -1.68);
  wingCenterShape.lineTo(2.1, -1.68);
  wingCenterShape.lineTo(2.1, 1.65);
  wingCenterShape.lineTo(-2.1, 1.65);
  wingCenterShape.closePath();
  const wingCenterGeo = new THREE.ExtrudeGeometry(wingCenterShape, {
    depth: 0.24,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.08,
    bevelSegments: 2,
  });
  wingCenterGeo.rotateX(Math.PI / 2);
  normalizeExtrudeWingUvs(wingCenterGeo, 3.0);
  const wingCenter = new THREE.Mesh(wingCenterGeo, hullMat);
  wingCenter.position.set(0, -0.06, -0.35);
  group.add(wingCenter);

  const aileronPivots: { side: number; pivot: THREE.Group }[] = [];
  const flapPivots: THREE.Group[] = [];

  const addMaverickMissile = (px: number, py: number, pz: number) => {
    const msl = new THREE.Group();
    msl.position.set(px, py, pz);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 2.35, 10), ordnanceWhiteMat);
    body.rotation.x = Math.PI / 2;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), gunMetalMat);
    dome.position.z = -1.18;
    const fins = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.04, 0.45), ordnanceWhiteMat);
    fins.position.z = 0.82;
    const finsV = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.62, 0.45), ordnanceWhiteMat);
    finsV.position.z = 0.82;
    msl.add(body, dome, fins, finsV);
    group.add(msl);
  };

  const addGbu12Bomb = (px: number, py: number, pz: number) => {
    const bomb = new THREE.Group();
    bomb.position.set(px, py, pz);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.14, 2.15, 10), ordnanceOliveMat);
    body.rotation.x = Math.PI / 2;
    const seeker = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.38, 10), ordnanceTipMat);
    seeker.rotation.x = -Math.PI / 2;
    seeker.position.z = -1.24;
    const tailFins = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.56, 0.35), ordnanceOliveMat);
    tailFins.position.z = 0.92;
    bomb.add(body, seeker, tailFins);
    group.add(bomb);
  };

  const addRocketPod = (px: number, py: number, pz: number) => {
    const pod = new THREE.Group();
    pod.position.set(px, py, pz);
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 1.65, 12), ordnanceWhiteMat);
    tube.rotation.x = Math.PI / 2;
    const nose = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.19, 0.18, 12), gunMetalMat);
    nose.rotation.x = Math.PI / 2;
    nose.position.z = -0.88;
    pod.add(tube, nose);
    group.add(pod);
  };

  // Centerline fuselage pylon #6 with GBU-12 Paveway
  const centerPylon = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.36, 1.45), accentMat);
  centerPylon.position.set(0, -0.58, -0.35);
  group.add(centerPylon);
  addGbu12Bomb(0, -0.84, -0.35);

  const outerWingShape = new THREE.Shape();
  outerWingShape.moveTo(-2.92, -1.38);
  outerWingShape.lineTo(2.92, -1.18);
  outerWingShape.lineTo(2.92, 1.24);
  outerWingShape.lineTo(-2.92, 1.38);
  outerWingShape.closePath();
  const outerWingGeo = new THREE.ExtrudeGeometry(outerWingShape, {
    depth: 0.19,
    bevelEnabled: true,
    bevelThickness: 0.048,
    bevelSize: 0.06,
    bevelSegments: 2,
  });
  outerWingGeo.rotateX(Math.PI / 2);
  normalizeExtrudeWingUvs(outerWingGeo, 2.8);

  const droopTipShape = new THREE.Shape();
  droopTipShape.moveTo(-0.56, -1.12);
  droopTipShape.lineTo(0.54, -0.92);
  droopTipShape.lineTo(0.54, 0.96);
  droopTipShape.lineTo(-0.56, 1.12);
  droopTipShape.closePath();
  const droopTipGeo = new THREE.ExtrudeGeometry(droopTipShape, {
    depth: 0.14,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.04,
    bevelSegments: 2,
  });
  droopTipGeo.rotateX(Math.PI / 2);
  normalizeExtrudeWingUvs(droopTipGeo, 2.4);

  for (const side of [-1, 1]) {
    const wingPanel = new THREE.Mesh(outerWingGeo, hullMat);
    wingPanel.name = side < 0 ? 'a10_wing_left' : 'a10_wing_right';
    wingPanel.scale.x = side;
    wingPanel.position.set(side * 4.85, 0.05, -0.35);
    wingPanel.rotation.z = side * 0.085; // Characteristic A-10 outer wing dihedral!
    group.add(wingPanel);

    // Downward-curved drooped wingtip fairing
    const droopTip = new THREE.Mesh(droopTipGeo, accentMat);
    droopTip.scale.x = side;
    droopTip.position.set(side * 8.18, 0.14, -0.25);
    droopTip.rotation.z = side * -0.34; // Curves sharply downward!
    group.add(droopTip);

    // Main gear wheel-well pod protruding forward under inner wing
    const gearPod = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.28, 2.45, 12), accentMat);
    gearPod.rotation.x = Math.PI / 2;
    gearPod.position.set(side * 2.55, -0.32, -1.05);
    group.add(gearPod);

    // Inboard Flaps + Outboard Split Decelerons / Ailerons
    const flapPivot = new THREE.Group();
    flapPivot.position.set(side * 3.15, -0.10, 1.02);
    const flapMesh = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.10, 0.56), accentMat);
    flapMesh.position.set(0, 0, 0.28);
    flapPivot.add(flapMesh);
    group.add(flapPivot);
    flapPivots.push(flapPivot);

    const ailPivot = new THREE.Group();
    ailPivot.position.set(side * 6.05, 0.14, 0.98);
    ailPivot.rotation.z = side * 0.085;
    const ailMesh = new THREE.Mesh(new THREE.BoxGeometry(2.85, 0.10, 0.54), accentMat);
    ailMesh.position.set(0, 0, 0.27);
    ailPivot.add(ailMesh);
    group.add(ailPivot);
    aileronPivots.push({ side, pivot: ailPivot });

    // 5 Underwing Pylons per side (total 11 pylons with centerline!)
    const pylonConfigs: { x: number; y: number; type: 'gbu' | 'mav' | 'rkt' }[] = [
      { x: 1.55, y: -0.36, type: 'gbu' },
      { x: 3.15, y: -0.28, type: 'mav' },
      { x: 4.35, y: -0.18, type: 'mav' },
      { x: 5.55, y: -0.08, type: 'rkt' },
      { x: 6.75, y: 0.02, type: 'rkt' },
    ];
    for (const pc of pylonConfigs) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.42, 1.38), accentMat);
      pylon.position.set(side * pc.x, pc.y - 0.18, -0.35);
      group.add(pylon);
      if (pc.type === 'gbu') addGbu12Bomb(side * pc.x, pc.y - 0.46, -0.35);
      else if (pc.type === 'mav') addMaverickMissile(side * pc.x, pc.y - 0.46, -0.35);
      else addRocketPod(side * pc.x, pc.y - 0.44, -0.35);
    }
  }

  // 5. Twin High-Mounted General Electric TF34 High-Bypass Turbofan Pods (behind wings)
  for (const side of [-1, 1]) {
    const px = side * 1.92;
    const py = 1.32;
    const pz = 2.85;

    // Swept engine mounting pylon + aerodynamic root fairing fillet
    const engPylon = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.22, 1.95), accentMat);
    engPylon.position.set(side * 1.18, 0.88, 2.75);
    engPylon.rotation.z = side * 0.48;
    const pylonFillet = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 2.35), hullMat);
    pylonFillet.position.set(side * 0.72, 0.68, 2.75);
    group.add(engPylon, pylonFillet);

    const podGroup = new THREE.Group();
    podGroup.name = side < 0 ? 'a10_tf34_left' : 'a10_tf34_right';
    podGroup.position.set(px, py, pz);

    const nacelleBody = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.78, 4.15, 22), hullMat);
    nacelleBody.rotation.x = Math.PI / 2;
    const intakeCowl = new THREE.Mesh(new THREE.TorusGeometry(0.86, 0.095, 10, 22), accentMat);
    intakeCowl.position.z = -2.05;
    const intakeInnerLiner = new THREE.Mesh(new THREE.CylinderGeometry(0.80, 0.78, 0.78, 20, 1, true), intakeDarkMat);
    intakeInnerLiner.rotation.x = Math.PI / 2;
    intakeInnerLiner.position.z = -1.72;
    const fanBg = new THREE.Mesh(new THREE.CircleGeometry(0.79, 20), intakeDarkMat);
    fanBg.rotation.y = Math.PI;
    fanBg.position.z = -1.36;
    const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.42, 12), gunMetalMat);
    spinner.rotation.x = -Math.PI / 2;
    spinner.position.z = -1.68;
    const spinnerStripe = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.015, 6, 12), ordnanceWhiteMat);
    spinnerStripe.position.z = -1.68;
    const exhaustShroud = new THREE.Mesh(new THREE.CylinderGeometry(0.70, 0.64, 0.42, 18, 1, true), gunMetalMat);
    exhaustShroud.rotation.x = Math.PI / 2;
    exhaustShroud.position.z = 2.02;
    const exhaustCone = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.78, 14), gunMetalMat);
    exhaustCone.rotation.x = Math.PI / 2;
    exhaustCone.position.z = 2.18;

    podGroup.add(nacelleBody, intakeCowl, intakeInnerLiner, fanBg, spinner, spinnerStripe, exhaustShroud, exhaustCone);
    for (let b = 0; b < 16; b++) {
      const ang = (b / 16) * Math.PI * 2;
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.025, 0.14), gunMetalMat);
      blade.position.set(Math.cos(ang) * 0.42, Math.sin(ang) * 0.42, -1.58);
      blade.rotation.z = ang;
      blade.rotation.y = 0.46;
      podGroup.add(blade);
    }
    group.add(podGroup);
  }

  // 6. H-Tail Horizontal Stabilizer + Twin Vertical Stabilizers
  const hTailGroup = new THREE.Group();
  hTailGroup.name = 'a10_htail';
  hTailGroup.position.set(0, 0.42, 6.92);
  const hTailShape = new THREE.Shape();
  hTailShape.moveTo(-2.92, -0.72);
  hTailShape.lineTo(2.92, -0.72);
  hTailShape.lineTo(2.86, 0.72);
  hTailShape.lineTo(-2.86, 0.72);
  hTailShape.closePath();
  const hTailGeo = new THREE.ExtrudeGeometry(hTailShape, {
    depth: 0.12,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.04,
    bevelSegments: 2,
  });
  hTailGeo.rotateX(Math.PI / 2);
  normalizeExtrudeWingUvs(hTailGeo, 2.8);
  const hTailMain = new THREE.Mesh(hTailGeo, hullMat);
  hTailMain.position.y = 0.06;
  const elevPivot = new THREE.Group();
  elevPivot.position.set(0, 0, 0.72);
  const elevMesh = new THREE.Mesh(new THREE.BoxGeometry(5.65, 0.12, 0.56), accentMat);
  elevMesh.position.set(0, 0, 0.28);
  elevPivot.add(elevMesh);
  hTailGroup.add(hTailMain, elevPivot);
  group.add(hTailGroup);

  const vFinShape = new THREE.Shape();
  vFinShape.moveTo(-0.76, -1.15);
  vFinShape.lineTo(0.45, -1.15);
  vFinShape.lineTo(0.72, 1.22);
  vFinShape.lineTo(-0.42, 1.22);
  vFinShape.closePath();
  const vFinGeo = new THREE.ExtrudeGeometry(vFinShape, {
    depth: 0.10,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.03,
    bevelSegments: 2,
  });
  vFinGeo.rotateY(-Math.PI / 2);
  normalizeExtrudeWingUvs(vFinGeo, 2.4);

  const rudderPivots: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const vTailGroup = new THREE.Group();
    vTailGroup.name = side < 0 ? 'a10_vtail_left' : 'a10_vtail_right';
    vTailGroup.position.set(side * 2.92, 1.25, 7.05);

    const vFin = new THREE.Mesh(vFinGeo, accentMat);
    vFin.position.x = 0.05;
    const rPivot = new THREE.Group();
    rPivot.position.set(0, 0, 0.78);
    const rMesh = new THREE.Mesh(new THREE.BoxGeometry(0.11, 2.15, 0.52), hullMat);
    rMesh.position.set(0, 0, 0.26);
    rPivot.add(rMesh);

    vTailGroup.add(vFin, rPivot);
    group.add(vTailGroup);
    rudderPivots.push(rPivot);
  }

  // Nav, Anti-Collision & Strobe Lights + Intense Orange GAU-8 Muzzle Flash
  const muzzleFlash = new THREE.PointLight('#ff6a00', 0, 38);
  muzzleFlash.position.set(-0.14, -0.34, -9.2);
  group.add(muzzleFlash);

  const extLights = createAircraftExternalLightsSystem(group, {
    portNav: { pos: new THREE.Vector3(-8.62, -0.14, -0.25), scale: 0.95 },
    stbdNav: { pos: new THREE.Vector3(8.62, -0.14, -0.25), scale: 0.95 },
    tailWhite: { pos: new THREE.Vector3(0, 0.48, 8.15), scale: 0.72 },
    beacons: [
      { pos: new THREE.Vector3(0, 0.96, -1.8), scale: 1.05 },
      { pos: new THREE.Vector3(0, -0.82, -1.9), scale: 0.95 },
    ],
    strobes: [
      { pos: new THREE.Vector3(0, 0.54, 8.15), scale: 1.15 },
      { pos: new THREE.Vector3(-8.62, -0.10, 0.35), scale: 1.05 },
      { pos: new THREE.Vector3(8.62, -0.10, 0.35), scale: 1.05 },
    ],
    landingLights: [
      { pos: new THREE.Vector3(-2.55, -0.34, -2.02), length: 12, radius: 1.8, pitchDownRad: 0.14, scale: 1.25 },
      { pos: new THREE.Vector3(2.55, -0.34, -2.02), length: 12, radius: 1.8, pitchDownRad: 0.14, scale: 1.25 },
    ],
  });

  // Subtle high-bypass TF34 exhaust heat haze (no long fighter afterburner unless pushed near max)
  const exhaust = createRealisticExhaustSystem(
    group,
    [
      { position: new THREE.Vector3(-1.92, 1.32, 4.95), radius: 0.58, length: 2.2 },
      { position: new THREE.Vector3(1.92, 1.32, 4.95), radius: 0.58, length: 2.2 },
    ],
    '#fdba74',
    '#e0f2fe'
  );

  // Sturdy Tricycle Landing Gear (wheels touch groundContactY = -2.0m)
  const a10GearGeo = getAircraftProfile('a10').gearGeometry;
  const gearSystem = createAnimatedLandingGear(-2.0, a10GearGeo.noseZ, a10GearGeo.mainZ, a10GearGeo.trackX, a10GearGeo.hipY, {
    mainHipXRatio: 0.94,
    mainFoldInwardRad: -0.02,
  });
  group.add(gearSystem.gearGroup);

  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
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

  let lastDaylight = 1.0;
  let lastGearDown = true;

  const updateSurfaces = (
    pitch: number,
    roll: number,
    yaw: number,
    flapsLevel: number,
    airbrake: boolean,
    timeSec: number,
    _aoaDeg: number = 2.0,
    _bayOpen: boolean = false,
    firingCannon: boolean = false,
    _mach: number = 0.65,
    _cobraActive: boolean = false,
    dt: number = 1 / 60
  ) => {
    const safeDt = Math.max(0.001, Math.min(dt, 0.05));
    const surfAlpha = 1 - Math.exp(-safeDt * 15.5);
    const aileronAlpha = 1 - Math.exp(-safeDt * 16.8);

    const stabTarget = computeStabilatorPitchAngle(pitch);
    elevPivot.rotation.x = THREE.MathUtils.lerp(elevPivot.rotation.x, stabTarget, surfAlpha);

    const flapBase = flapsLevel * 0.18;
    for (const fp of flapPivots) {
      fp.rotation.x = THREE.MathUtils.lerp(fp.rotation.x, flapBase, surfAlpha);
    }

    for (const ap of aileronPivots) {
      const target = airbrake ? -0.45 : -ap.side * roll * 0.38;
      ap.pivot.rotation.x = THREE.MathUtils.lerp(ap.pivot.rotation.x, target, aileronAlpha);
    }

    for (const rp of rudderPivots) {
      rp.rotation.y = THREE.MathUtils.lerp(rp.rotation.y, -yaw * 0.42, aileronAlpha);
    }

    // Spin 7-barrel GAU-8/A Avenger gatling assembly, warm thermal barrel glow & flicker 3D muzzle fire rapidly while firing
    if (firingCannon) {
      gauBarrels.rotation.z += 56.0 * safeDt;
      barrelHeatMat.emissiveIntensity = Math.min(1.4, barrelHeatMat.emissiveIntensity + 21.0 * safeDt);
      gauMuzzleFlashGroup.visible = true;
      gauMuzzleFlashGroup.rotation.z = timeSec * 47.0;
      const flicker = 0.85 + 0.5 * Math.abs(Math.sin(timeSec * 83.0));
      gauMuzzleFlashGroup.scale.set(flicker, flicker, 0.9 + 0.45 * Math.cos(timeSec * 61.0));
    } else {
      barrelHeatMat.emissiveIntensity = Math.max(0, barrelHeatMat.emissiveIntensity * Math.exp(-safeDt * 5.0) - 0.8 * safeDt);
      gauMuzzleFlashGroup.visible = false;
    }

    extLights.update(lastDaylight, timeSec, lastGearDown);
  };

  return {
    group,
    afterburnerFlames: exhaust.flames,
    heatHazeMeshes: exhaust.heatHazeMeshes,
    muzzleFlash,
    gearGroup: gearSystem.gearGroup,
    updateGear: gearSystem.update,
    updateExhaust: exhaust.update,
    updateSurfaces,
    updateCockpit: (params) => {
      cockpitDetail.update(params);
      lastDaylight = params.daylightFactor ?? 1.0;
      lastGearDown = params.gearDown ?? true;
      extLights.update(lastDaylight, params.timeSec ?? 0, lastGearDown);
    },
    setCockpitMode: (inCockpit: boolean) => {
      for (const m of cockpitOccludingMeshes) {
        m.visible = !inCockpit;
      }
      cockpitDetail.setInteriorVisible(inCockpit);
    },
  };
}
