import * as THREE from 'three';
import { AircraftConfig } from '../types/flight';
import { getAircraftProfile } from '../data/aircraftConfigs';
import {
  AircraftMeshBundle,
  buildCockpitDetailGroup,
  computeNozzlePetalPitch,
  computeStabilatorPitchAngle,
  createAircraftExternalLightsSystem,
  createAnimatedLandingGear,
  createHeadlessTextureFallback,
  createRealisticExhaustSystem,
  getAircraftSurfacePbrMaps,
  getTitaniumHeatTintTexture,
} from './jetShared';
import {
  configureSurfaceTexture,
  createF14TomcatSkinTextureHiRes,
  normalizeExtrudeWingUvs,
} from './aircraftMaterials';

/**
 * Compute F-14D Tomcat variable-sweep wing sweep angle delta (radians) from the 20 deg unswept datum.
 * Total real sweep = 20 deg + deltaDeg (20 deg unswept -> 68 deg full supersonic sweep).
 * - Flaps deployed or ground ops lock wing forward to 20 deg (delta = 0).
 * - Transonic/supersonic Mach smoothly sweeps wings aft toward 68 deg (+48 deg = 0.8378 rad).
 */
export function computeF14WingSweepRad(
  mach: number,
  flapsLevel: number = 0,
  isAirbrake: boolean = false
): number {
  const safeMach = Number.isFinite(mach) ? Math.max(0, mach) : 0;
  const safeFlaps = Number.isFinite(flapsLevel) ? Math.max(0, flapsLevel) : 0;
  if (safeFlaps > 0) {
    return 0;
  }
  const t = THREE.MathUtils.clamp((safeMach - 0.52) / 0.72, 0, 1);
  const smoothT = t * t * (3 - 2 * t);
  const maxSweepDeltaRad = (48 * Math.PI) / 180; // 20 deg -> 68 deg
  const brakeRelief = isAirbrake ? 0.86 : 1.0;
  return Number((smoothT * maxSweepDeltaRad * brakeRelief).toFixed(4));
}

/**
 * Procedural 1024x1024 Grumman F-14D TPS / Squadron Livery Texture.
 */
export function createF14TomcatSkinTexture(
  hullHex: string = '#8d969e',
  accentHex: string = '#1a1d21'
): THREE.Texture {
  return createF14TomcatSkinTextureHiRes(hullHex, accentHex);
}

const cachedF14TailTextures: Record<string, THREE.Texture> = {};

/**
 * Procedural 1024x1024 Tail Crest Texture (Jolly Rogers skull/chevron or squadron insignia on vertical tails).
 */
function createF14TailCrestTexture(tailHex: string, stripeHex: string, isJollyRogers: boolean): THREE.Texture {
  const key = `${tailHex}_${stripeHex}_${isJollyRogers ? 'jr' : 'sq'}`;
  if (cachedF14TailTextures[key]) return cachedF14TailTextures[key];
  if (typeof document === 'undefined') {
    const fb = createHeadlessTextureFallback(tailHex, true);
    cachedF14TailTextures[key] = fb;
    return fb;
  }
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = tailHex;
  ctx.fillRect(0, 0, size, size);

  // Diagonal squadron stripe near top of tail
  ctx.fillStyle = stripeHex;
  ctx.fillRect(0, 88, size, 88);

  if (isJollyRogers) {
    // VF-103 Jolly Rogers Skull & Crossbones crest
    ctx.strokeStyle = '#eef2f6';
    ctx.fillStyle = '#eef2f6';
    ctx.lineWidth = 36;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(304, 432);
    ctx.lineTo(720, 712);
    ctx.moveTo(720, 432);
    ctx.lineTo(304, 712);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(512, 512, 112, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(456, 584, 112, 72);

    ctx.fillStyle = tailHex;
    ctx.beginPath();
    ctx.arc(468, 504, 24, 0, Math.PI * 2);
    ctx.arc(556, 504, 24, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Squadron wolf/star tail flash
    ctx.fillStyle = '#eef2f6';
    ctx.beginPath();
    ctx.moveTo(512, 344);
    ctx.lineTo(680, 608);
    ctx.lineTo(344, 608);
    ctx.closePath();
    ctx.fill();
  }

  // Tail panel seams, rivets & USN tail code
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.16)';
  ctx.lineWidth = 3;
  for (let y = 240; y < size - 64; y += 192) {
    ctx.beginPath();
    ctx.moveTo(32, y);
    ctx.lineTo(size - 32, y);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(226, 232, 240, 0.55)';
  ctx.font = 'bold 64px monospace';
  ctx.fillText(isJollyRogers ? 'AJ 103' : 'NH 100', 384, 880);
  ctx.fillStyle = 'rgba(220, 38, 38, 0.55)';
  ctx.font = 'bold 20px monospace';
  ctx.fillText('NO STEP', 444, 940);

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  cachedF14TailTextures[key] = tex;
  return tex;
}

/**
 * Build 1:1 19.10m Grumman F-14D Super Tomcat twin-engine variable-sweep fleet interceptor:
 * - Iconic pancake lifting fuselage tunnel + twin widely-spaced box air intakes + ramps
 * - Variable-geometry swing wings pivoting dynamically from 20 deg unswept (19.55m span) to 68 deg sweep (11.65m span)
 * - Wing glove vanes + trailing flaps + roll/airbrake spoilers
 * - Twin outward-canted vertical tails with articulated rudders + twin ventral strake fins
 * - All-moving differential horizontal stabilators + arrestor tailhook + beavertail
 * - Twin General Electric F110-GE-400 turkey-feather nozzles + shock-diamond AB plumes
 * - Tandem 2-seat bubble canopy with Pilot + RIO & armored HUD combiner glass
 */
export function buildF14TomcatMesh(
  paintSchemeIndex: number,
  config: AircraftConfig
): AircraftMeshBundle {
  const group = new THREE.Group();
  group.name = 'fighter_f14';

  const paint = config.paintSchemes[paintSchemeIndex] || config.paintSchemes[0];
  const isJollyRogers = paintSchemeIndex === 0;
  const skinTex = createF14TomcatSkinTexture(paint.hullColor, paint.accentColor);
  const f14Pbr = getAircraftSurfacePbrMaps('tactical-fighter');
  const nozzlePbr = getAircraftSurfacePbrMaps('titanium-nozzle');
  const heatTex = getTitaniumHeatTintTexture();
  const tailTex = createF14TailCrestTexture(
    paintSchemeIndex === 0 ? '#181b20' : paintSchemeIndex === 1 ? '#b91c1c' : '#17191d',
    paintSchemeIndex === 0 ? '#eab308' : paintSchemeIndex === 1 ? '#f8fafc' : '#dc2626',
    isJollyRogers
  );

  const hullMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: skinTex,
    normalMap: f14Pbr.normalMap,
    normalScale: new THREE.Vector2(0.88, 0.88),
    bumpMap: f14Pbr.bumpMap,
    bumpScale: 0.018,
    roughnessMap: f14Pbr.roughnessMap,
    metalnessMap: f14Pbr.metalnessMap,
    roughness: 0.96,
    metalness: 0.52,
    clearcoat: 0.18,
    clearcoatRoughness: 0.38,
    envMapIntensity: 1.05,
  });

  const accentMat = new THREE.MeshPhysicalMaterial({
    color: paint.accentColor,
    normalMap: f14Pbr.normalMap,
    normalScale: new THREE.Vector2(0.68, 0.68),
    bumpMap: f14Pbr.bumpMap,
    bumpScale: 0.014,
    roughnessMap: f14Pbr.roughnessMap,
    roughness: 0.9,
    metalness: 0.34,
    clearcoat: 0.22,
    envMapIntensity: 1.0,
  });

  const tailCrestMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: tailTex,
    normalMap: f14Pbr.normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    bumpMap: f14Pbr.bumpMap,
    bumpScale: 0.014,
    roughnessMap: f14Pbr.roughnessMap,
    roughness: 0.86,
    metalness: 0.32,
    clearcoat: 0.24,
    envMapIntensity: 1.1,
  });

  const darkCompositeMat = new THREE.MeshStandardMaterial({
    color: '#20242a',
    normalMap: f14Pbr.normalMap,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughnessMap: f14Pbr.roughnessMap,
    roughness: 0.94,
    metalness: 0.24,
  });

  const titaniumHeatMat = new THREE.MeshPhysicalMaterial({
    color: '#cbd5e1',
    map: heatTex,
    normalMap: nozzlePbr.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    bumpMap: nozzlePbr.bumpMap,
    bumpScale: 0.016,
    roughnessMap: nozzlePbr.roughnessMap,
    metalnessMap: nozzlePbr.metalnessMap,
    roughness: 1.0,
    metalness: 1.0,
    iridescence: 0.45,
    iridescenceIOR: 1.4,
    envMapIntensity: 1.72,
  });

  const nozzleMat = new THREE.MeshStandardMaterial({
    color: '#c8d2de',
    map: heatTex,
    normalMap: nozzlePbr.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: nozzlePbr.roughnessMap,
    metalnessMap: nozzlePbr.metalnessMap,
    roughness: 1.0,
    metalness: 1.0,
    envMapIntensity: 1.65,
  });

  const intakeDarkMat = new THREE.MeshStandardMaterial({
    color: '#0b0e12',
    roughness: 0.92,
    metalness: 0.14,
  });

  const missileMat = new THREE.MeshStandardMaterial({
    color: '#eef2f6',
    roughness: 0.32,
    metalness: 0.22,
  });

  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: paint.canopyColor,
    roughness: 0.05,
    metalness: 0.18,
    transparent: true,
    opacity: 0.46,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    iridescence: 0.35,
    iridescenceIOR: 1.38,
    envMapIntensity: 2.15,
  });

  const cockpitOccludingMeshes: THREE.Object3D[] = [];

  // 1. Nose Radome, Forward Fuselage & Chin TCS/IRST Sensor Pod (length 19.10m: z -9.55 .. +9.55)
  const radomeCone = new THREE.Mesh(new THREE.ConeGeometry(0.50, 2.35, 18), darkCompositeMat);
  radomeCone.rotation.x = -Math.PI / 2;
  radomeCone.position.set(0, -0.06, -8.38);

  const pitot = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.024, 0.72, 8), titaniumHeatMat);
  pitot.rotation.x = -Math.PI / 2;
  pitot.position.set(0, -0.06, -9.85);

  const fwdFuselage = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.50, 3.65, 18), hullMat);
  fwdFuselage.rotation.x = Math.PI / 2;
  fwdFuselage.scale.set(1.12, 0.92, 1.0);
  fwdFuselage.position.set(0, -0.02, -5.42);

  // Chin AN/AAS-42 IRST + TCS dual pod under nose
  const chinPodBody = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.20, 0.95), darkCompositeMat);
  chinPodBody.position.set(0, -0.36, -7.52);
  const chinOpticL = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), nozzleMat);
  chinOpticL.position.set(-0.055, -0.37, -7.98);
  const chinOpticR = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), canopyMat);
  chinOpticR.position.set(0.055, -0.37, -7.98);

  // Anti-glare matte black nose top strip
  const antiGlare = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.04, 2.25), darkCompositeMat);
  antiGlare.position.set(0, 0.44, -6.58);

  group.add(radomeCone, pitot, fwdFuselage, chinPodBody, chinOpticL, chinOpticR, antiGlare);

  // 2. Wide Flat "Pancake" Central Lifting Fuselage & Beavertail Deck
  const pancakeShape = new THREE.Shape();
  pancakeShape.moveTo(0, -3.7);
  pancakeShape.lineTo(1.25, -3.2);
  pancakeShape.lineTo(2.48, -0.8);
  pancakeShape.lineTo(2.35, 1.8);
  pancakeShape.lineTo(1.95, 5.2);
  pancakeShape.lineTo(1.88, 7.6);
  pancakeShape.lineTo(0.86, 7.6);
  pancakeShape.lineTo(0.45, 8.75); // Beavertail tip
  pancakeShape.lineTo(-0.45, 8.75);
  pancakeShape.lineTo(-0.86, 7.6);
  pancakeShape.lineTo(-1.88, 7.6);
  pancakeShape.lineTo(-1.95, 5.2);
  pancakeShape.lineTo(-2.35, 1.8);
  pancakeShape.lineTo(-2.48, -0.8);
  pancakeShape.lineTo(-1.25, -3.2);
  pancakeShape.closePath();

  const pancakeGeo = new THREE.ExtrudeGeometry(pancakeShape, {
    depth: 0.44,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.12,
    bevelSegments: 2,
  });
  pancakeGeo.rotateX(Math.PI / 2);
  normalizeExtrudeWingUvs(pancakeGeo, 3.4);
  const pancakeHull = new THREE.Mesh(pancakeGeo, hullMat);
  pancakeHull.position.set(0, 0.34, 0);

  // Contoured tapered dorsal spine fairing behind tandem canopy
  const dorsalSpineShape = new THREE.Shape();
  dorsalSpineShape.moveTo(0, -3.55);
  dorsalSpineShape.lineTo(0.62, -2.55);
  dorsalSpineShape.lineTo(0.66, 2.25);
  dorsalSpineShape.lineTo(0.54, 6.25);
  dorsalSpineShape.lineTo(0.28, 8.25);
  dorsalSpineShape.lineTo(-0.28, 8.25);
  dorsalSpineShape.lineTo(-0.54, 6.25);
  dorsalSpineShape.lineTo(-0.66, 2.25);
  dorsalSpineShape.lineTo(-0.62, -2.55);
  dorsalSpineShape.closePath();
  const dorsalSpineGeo = new THREE.ExtrudeGeometry(dorsalSpineShape, {
    depth: 0.28,
    bevelEnabled: true,
    bevelThickness: 0.11,
    bevelSize: 0.12,
    bevelSegments: 2,
  });
  dorsalSpineGeo.rotateX(Math.PI / 2);
  const dPos = dorsalSpineGeo.getAttribute('position');
  for (let i = 0; i < dPos.count; i++) {
    const py = dPos.getY(i);
    const pz = dPos.getZ(i);
    const aftTaper = pz > 2.2 ? Math.max(0.45, 1.0 - ((pz - 2.2) / 6.3) * 0.55) : 1.0;
    dPos.setY(i, py * aftTaper);
  }
  dPos.needsUpdate = true;
  dorsalSpineGeo.computeVertexNormals();
  normalizeExtrudeWingUvs(dorsalSpineGeo, 3.0);
  const dorsalSpine = new THREE.Mesh(dorsalSpineGeo, hullMat);
  dorsalSpine.position.set(0, 0.52, 0);

  // Arrestor tailhook tucked neatly under beavertail (above engine clearance)
  const hookArm = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.045, 1.95, 8), darkCompositeMat);
  hookArm.rotation.x = Math.PI / 2 - 0.05;
  hookArm.position.set(0, -0.28, 7.62);
  const hookShoe = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.09, 0.24), accentMat);
  hookShoe.position.set(0, -0.34, 8.58);

  group.add(pancakeHull, dorsalSpine, hookArm, hookShoe);

  // 3. Fixed Wing Gloves + Retractable Glove Vanes + Twin Box Air Intakes
  const intakeX = 1.42;
  const gloveShape = new THREE.Shape();
  gloveShape.moveTo(0.85, -3.6);
  gloveShape.lineTo(2.58, -0.45);
  gloveShape.lineTo(2.45, 1.55);
  gloveShape.lineTo(1.75, 2.25);
  gloveShape.lineTo(0.85, 2.25);
  gloveShape.closePath();
  const gloveGeo = new THREE.ExtrudeGeometry(gloveShape, {
    depth: 0.18,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.05,
    bevelSegments: 1,
  });
  gloveGeo.rotateX(Math.PI / 2);
  normalizeExtrudeWingUvs(gloveGeo, 2.8);

  for (const side of [-1, 1]) {
    const gloveMesh = new THREE.Mesh(gloveGeo, hullMat);
    gloveMesh.scale.x = side;
    gloveMesh.position.set(0, 0.31, 0);
    group.add(gloveMesh);

    // Wing-sweep inflatable seal airbag fairing
    const sealBag = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.22, 2.25), darkCompositeMat);
    sealBag.position.set(side * 2.15, 0.24, 0.85);
    group.add(sealBag);

    // Iconic Tomcat sculpted chamfered variable-ramp intake trunk (-3.75 .. +2.2) with deep duct & internal compressor fan
    const intakeShape = new THREE.Shape();
    intakeShape.moveTo(-0.48, -0.40);
    intakeShape.lineTo(0.48, -0.40);
    intakeShape.lineTo(0.44, 0.40);
    intakeShape.lineTo(-0.44, 0.40);
    intakeShape.closePath();
    const intakeTrunkGeo = new THREE.ExtrudeGeometry(intakeShape, {
      depth: 5.9,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.05,
      bevelSegments: 2,
    });
    normalizeExtrudeWingUvs(intakeTrunkGeo, 2.8);
    const intakeBody = new THREE.Mesh(intakeTrunkGeo, hullMat);
    intakeBody.position.set(side * intakeX, -0.22, -3.72);

    const intakeLipTop = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.11, 0.72), accentMat);
    intakeLipTop.position.set(side * intakeX, 0.20, -3.72);
    intakeLipTop.rotation.x = 0.18;

    const intakeVoid = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.68, 2.45), intakeDarkMat);
    intakeVoid.position.set(side * intakeX, -0.22, -2.56);

    const intakeFanHub = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.30, 12), nozzleMat);
    intakeFanHub.rotation.x = -Math.PI / 2;
    intakeFanHub.position.set(side * intakeX, -0.22, -1.62);
    group.add(intakeFanHub);
    for (let fb = 0; fb < 12; fb++) {
      const ang = (fb / 12) * Math.PI * 2;
      const fBlade = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.016, 0.06), nozzleMat);
      fBlade.position.set(
        side * intakeX + Math.cos(ang) * 0.20,
        -0.22 + Math.sin(ang) * 0.20,
        -1.56
      );
      fBlade.rotation.z = ang;
      fBlade.rotation.y = 0.42;
      group.add(fBlade);
    }

    // Cylindrical F110 engine nacelle trunk extending aft (+2.0 .. +7.85)
    const nacelleTrunk = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.52, 5.95, 18), hullMat);
    nacelleTrunk.rotation.x = Math.PI / 2;
    nacelleTrunk.position.set(side * intakeX, -0.14, 4.88);

    const rearShroud = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.50, 0.92, 18), titaniumHeatMat);
    rearShroud.rotation.x = Math.PI / 2;
    rearShroud.position.set(side * intakeX, -0.14, 7.62);

    // Underwing glove pylon + AIM-9 Sidewinder + AIM-54 Phoenix under belly tunnel
    const glovePylon = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.34, 1.35), hullMat);
    glovePylon.position.set(side * 2.02, -0.05, -0.25);
    const sidewinder = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 2.45, 10), missileMat);
    sidewinder.rotation.x = Math.PI / 2;
    sidewinder.position.set(side * 2.02, -0.26, -0.35);

    const phoenix = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 3.35, 12), missileMat);
    phoenix.rotation.x = Math.PI / 2;
    phoenix.position.set(side * 0.44, -0.46, 0.65);

    group.add(intakeBody, intakeLipTop, intakeVoid, nacelleTrunk, rearShroud, glovePylon, sidewinder, phoenix);
  }

  // 4. Tandem 2-Seat Canopy, Pilot + RIO, & Interior Cockpit HUD Combiner
  const canopyGroup = new THREE.Group();
  canopyGroup.name = 'f14_canopy_group';

  const canopyGlass = new THREE.Mesh(
    new THREE.SphereGeometry(0.68, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.56),
    canopyMat
  );
  canopyGlass.scale.set(0.86, 0.72, 3.65);
  canopyGlass.position.set(0, 0.50, -4.35);

  const canopyBowFwd = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.038, 8, 18, Math.PI), darkCompositeMat);
  canopyBowFwd.scale.set(0.92, 0.80, 1.0);
  canopyBowFwd.position.set(0, 0.46, -5.68);
  canopyBowFwd.rotation.x = -0.22;

  const canopyBowMid = new THREE.Mesh(new THREE.TorusGeometry(0.61, 0.042, 8, 18, Math.PI), darkCompositeMat);
  canopyBowMid.scale.set(0.95, 0.85, 1.0);
  canopyBowMid.position.set(0, 0.52, -4.18);

  const canopySideRailL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 4.45), darkCompositeMat);
  canopySideRailL.position.set(-0.56, 0.46, -4.35);
  const canopySideRailR = canopySideRailL.clone();
  canopySideRailR.position.x = 0.56;

  // Rear RIO (Radar Intercept Officer) seat & helmet behind Pilot
  const rioSeat = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.54, 0.14), darkCompositeMat);
  rioSeat.position.set(0, 0.58, -3.55);
  const rioHelmet = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 12, 10),
    new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.3, metalness: 0.25 })
  );
  rioHelmet.position.set(0, 0.72, -3.82);

  canopyGroup.add(canopyGlass, canopyBowFwd, canopyBowMid, canopySideRailL, canopySideRailR, rioSeat, rioHelmet);
  group.add(canopyGroup);
  cockpitOccludingMeshes.push(canopyGroup);

  const cockpitDetail = buildCockpitDetailGroup({
    position: new THREE.Vector3(0, 0.68, -5.15),
    scale: 1.02,
    hudColorHex: '#00FF41',
    mfdColorHex: '#00FF41',
    visorColorHex: '#eab308',
    helmetColorHex: '#f1f5f9',
    sidestick: false,
    armoredWindshield: true,
    wideCombiner: true,
    canopyOpticsPreset: 'cyan-ar',
  });
  group.add(cockpitDetail.detailGroup);
  cockpitOccludingMeshes.push(...cockpitDetail.occludingMeshes);

  // 5. Variable-Geometry Swing Wings (20 deg unswept base -> pivots aft +48 deg to 68 deg supersonic sweep!)
  const swingWingPivots: { side: number; pivot: THREE.Group }[] = [];
  const flapPivots: { side: number; pivot: THREE.Group }[] = [];
  const spoilerPivots: { side: number; pivot: THREE.Group }[] = [];

  const wingPanelShape = new THREE.Shape();
  wingPanelShape.moveTo(0, -0.95);
  wingPanelShape.lineTo(7.28, 2.20); // 20-deg leading-edge sweep out to 9.73m half-span
  wingPanelShape.lineTo(7.28, 3.05);
  wingPanelShape.lineTo(0, 1.38);
  wingPanelShape.closePath();

  const wingPanelGeo = new THREE.ExtrudeGeometry(wingPanelShape, {
    depth: 0.14,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.03,
    bevelSegments: 1,
  });
  wingPanelGeo.rotateX(Math.PI / 2);
  normalizeExtrudeWingUvs(wingPanelGeo, 3.2);

  const flapGeo = new THREE.BoxGeometry(3.85, 0.075, 0.44);
  const spoilerGeo = new THREE.BoxGeometry(2.65, 0.045, 0.34);

  for (const side of [-1, 1]) {
    const wingPivot = new THREE.Group();
    wingPivot.name = side < 0 ? 'f14_swing_wing_left' : 'f14_swing_wing_right';
    wingPivot.position.set(side * 2.45, 0.22, -0.35);

    const wingMesh = new THREE.Mesh(wingPanelGeo, hullMat);
    wingMesh.scale.x = side;
    wingMesh.position.set(0, 0.04, 0);

    // Wingtip high-visibility formation stripe
    const tipPod = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.10, 0.92), accentMat);
    tipPod.position.set(side * 7.22, 0.0, 2.62);

    // Trailing-edge maneuvering flap
    const fPivot = new THREE.Group();
    fPivot.position.set(side * 2.55, 0.0, 1.72);
    fPivot.rotation.y = side * -0.18;
    const fMesh = new THREE.Mesh(flapGeo, hullMat);
    fMesh.position.set(0, 0, 0.22);
    fPivot.add(fMesh);

    // Upper-wing DLC / roll spoiler panel
    const spPivot = new THREE.Group();
    spPivot.position.set(side * 3.25, 0.09, 1.48);
    spPivot.rotation.y = side * -0.22;
    const spMesh = new THREE.Mesh(spoilerGeo, darkCompositeMat);
    spMesh.position.set(0, 0, 0.16);
    spPivot.add(spMesh);

    wingPivot.add(wingMesh, tipPod, fPivot, spPivot);
    group.add(wingPivot);

    swingWingPivots.push({ side, pivot: wingPivot });
    flapPivots.push({ side, pivot: fPivot });
    spoilerPivots.push({ side, pivot: spPivot });
  }

  // 6. All-Moving Differential Horizontal Stabilators
  const stabPivots: { side: number; pivot: THREE.Group }[] = [];
  const stabShape = new THREE.Shape();
  stabShape.moveTo(0, -0.55);
  stabShape.lineTo(2.72, 1.15);
  stabShape.lineTo(2.72, 1.85);
  stabShape.lineTo(0, 1.55);
  stabShape.closePath();
  const stabGeo = new THREE.ExtrudeGeometry(stabShape, {
    depth: 0.09,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.02,
    bevelSegments: 1,
  });
  stabGeo.rotateX(Math.PI / 2);
  normalizeExtrudeWingUvs(stabGeo, 2.8);

  for (const side of [-1, 1]) {
    const stabPivot = new THREE.Group();
    stabPivot.name = side < 0 ? 'horizontal_stabilator_left' : 'horizontal_stabilator_right';
    stabPivot.position.set(side * 1.98, -0.02, 6.68);
    const stabMesh = new THREE.Mesh(stabGeo, hullMat);
    stabMesh.scale.x = side;
    stabMesh.position.set(0, 0.03, 0);
    stabPivot.add(stabMesh);
    group.add(stabPivot);
    stabPivots.push({ side, pivot: stabPivot });
  }

  // 7. Twin Outward-Canted Vertical Tails + Articulated Rudders + Ventral Strake Fins
  const rudderPivots: THREE.Group[] = [];
  const vtailShape = new THREE.Shape();
  vtailShape.moveTo(0, 0);
  vtailShape.lineTo(1.18, 2.55);
  vtailShape.lineTo(2.38, 2.55);
  vtailShape.lineTo(2.72, 0);
  vtailShape.closePath();
  const vtailGeo = new THREE.ExtrudeGeometry(vtailShape, {
    depth: 0.085,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.02,
    bevelSegments: 1,
  });
  vtailGeo.rotateY(-Math.PI / 2);
  normalizeExtrudeWingUvs(vtailGeo, 3.0);

  const ventralShape = new THREE.Shape();
  ventralShape.moveTo(0, 0);
  ventralShape.lineTo(0.32, -0.26);
  ventralShape.lineTo(1.22, -0.26);
  ventralShape.lineTo(1.42, 0);
  ventralShape.closePath();
  const ventralGeo = new THREE.ExtrudeGeometry(ventralShape, {
    depth: 0.06,
    bevelEnabled: false,
  });
  ventralGeo.rotateY(-Math.PI / 2);
  normalizeExtrudeWingUvs(ventralGeo, 2.4);

  for (const side of [-1, 1]) {
    const tailCant = new THREE.Group();
    tailCant.name = side < 0 ? 'f14_vtail_left' : 'f14_vtail_right';
    tailCant.position.set(side * 1.66, 0.24, 5.25);
    tailCant.rotation.z = side * -0.105; // ~6 deg subtle Grumman outward cant

    const vtailMesh = new THREE.Mesh(vtailGeo, tailCrestMat);
    vtailMesh.position.set(0.04, 0, 0);

    const rudderPivot = new THREE.Group();
    rudderPivot.position.set(0, 0.2, 2.48);
    const rudderMesh = new THREE.Mesh(new THREE.BoxGeometry(0.07, 2.15, 0.56), tailCrestMat);
    rudderMesh.position.set(0, 1.08, 0.28);
    rudderPivot.add(rudderMesh);

    tailCant.add(vtailMesh, rudderPivot);
    group.add(tailCant);
    rudderPivots.push(rudderPivot);

    // Signature twin ventral strake fins beneath F110 engine nacelles (bounded cleanly above y=-0.82)
    const ventralFin = new THREE.Mesh(ventralGeo, hullMat);
    ventralFin.name = side < 0 ? 'f14_ventral_fin_left' : 'f14_ventral_fin_right';
    ventralFin.position.set(side * intakeX + 0.03, -0.56, 5.95);
    group.add(ventralFin);
  }

  // 8. Twin Wide-Spaced GE F110-GE-400 Converging-Diverging Nozzles (14 overlapping turkey feathers)
  const nozzlePetalSets: THREE.Object3D[][] = [];
  const exhaustSpecs: { position: THREE.Vector3; radius: number; length: number }[] = [];

  for (const side of [-1, 1]) {
    const nx = side * intakeX;
    const ny = -0.14;
    const nz = 7.95;

    const nozzleGroup = new THREE.Group();
    nozzleGroup.name = side < 0 ? 'f14_engine_nozzle_left' : 'f14_engine_nozzle_right';
    nozzleGroup.position.set(nx, ny, nz);

    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.50, 0.46, 0.48, 18, 1, true),
      nozzleMat
    );
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 0, 0.22);

    const liner = new THREE.Mesh(
      new THREE.CylinderGeometry(0.41, 0.41, 0.65, 16, 1, true),
      intakeDarkMat
    );
    liner.rotation.x = Math.PI / 2;
    liner.position.set(0, 0, 0.18);

    const flameholderCone = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.36, 12), nozzleMat);
    flameholderCone.rotation.x = Math.PI / 2;
    flameholderCone.position.set(0, 0, 0.14);
    const flameholderRing = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.018, 6, 16), nozzleMat);
    flameholderRing.position.set(0, 0, 0.16);
    nozzleGroup.add(collar, liner, flameholderCone, flameholderRing);

    const petals: THREE.Object3D[] = [];
    for (let p = 0; p < 14; p++) {
      const ang = (p / 14) * Math.PI * 2;
      const pPivot = new THREE.Group();
      pPivot.position.set(Math.cos(ang) * 0.44, Math.sin(ang) * 0.44, 0.42);
      pPivot.rotation.z = ang + Math.PI / 2;
      const pMesh = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.032, 0.62), nozzleMat);
      pMesh.position.set(0, 0, 0.22);
      pMesh.rotation.x = -0.18;
      pPivot.add(pMesh);
      nozzleGroup.add(pPivot);
      petals.push(pMesh);
    }

    group.add(nozzleGroup);
    nozzlePetalSets.push(petals);
    exhaustSpecs.push({
      position: new THREE.Vector3(nx, ny, nz + 0.68),
      radius: 0.44,
      length: 5.2,
    });
  }

  // Nav, Anti-Collision & Strobe Lights + Muzzle Flash (M61A1 port cheek gun muzzle)
  const muzzleFlash = new THREE.PointLight('#ffaa22', 0, 28);
  muzzleFlash.position.set(-0.62, -0.14, -6.55);
  group.add(muzzleFlash);

  const extLights = createAircraftExternalLightsSystem(group, {
    portNav: { pos: new THREE.Vector3(-7.26, 0.02, 2.38), parent: swingWingPivots[0].pivot, scale: 0.92 },
    stbdNav: { pos: new THREE.Vector3(7.26, 0.02, 2.38), parent: swingWingPivots[1].pivot, scale: 0.92 },
    tailWhite: { pos: new THREE.Vector3(0, 0.18, 8.76), scale: 0.65 },
    beacons: [
      { pos: new THREE.Vector3(0, 0.68, 0.25), scale: 1.05 },
      { pos: new THREE.Vector3(0, -0.44, 2.2), scale: 0.95 },
    ],
    strobes: [
      { pos: new THREE.Vector3(-1.82, 2.82, 7.65), scale: 1.15 },
      { pos: new THREE.Vector3(-7.26, 0.04, 2.95), parent: swingWingPivots[0].pivot, scale: 1.05 },
      { pos: new THREE.Vector3(7.26, 0.04, 2.95), parent: swingWingPivots[1].pivot, scale: 1.05 },
    ],
    landingLights: [
      { pos: new THREE.Vector3(0, -0.58, -5.85), length: 12, radius: 1.85, pitchDownRad: 0.14, scale: 1.25 },
    ],
  });

  // Twin Afterburner Plumes & Heat Haze
  const exhaust = createRealisticExhaustSystem(group, exhaustSpecs, '#fb923c', '#bae6fd');

  // Carrier Tricycle Landing Gear (tires flush at y = -2.0m matching wheelBottomOffsetM = 2.0)
  const f14GearGeo = getAircraftProfile('f14').gearGeometry;
  const gearSystem = createAnimatedLandingGear(
    -2.0,
    f14GearGeo.noseZ,
    f14GearGeo.mainZ,
    f14GearGeo.trackX,
    f14GearGeo.hipY
  );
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

  let currentThrottle = 0.72;
  let currentSweepRad = 0;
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
    _firingCannon: boolean = false,
    mach: number = 0.65,
    _cobraActive: boolean = false,
    dt: number = 1 / 60
  ) => {
    const safeDt = Math.max(0.001, Math.min(dt, 0.05));
    const surfAlpha = 1 - Math.exp(-safeDt * 18.0);
    const wingAlpha = 1 - Math.exp(-safeDt * 2.8);
    const slowAlpha = 1 - Math.exp(-safeDt * 14.0);

    // Variable-sweep wing actuator schedules sweep smoothly 20 deg <-> 68 deg
    const targetSweepRad = computeF14WingSweepRad(mach, flapsLevel, airbrake);
    currentSweepRad = THREE.MathUtils.lerp(currentSweepRad, targetSweepRad, wingAlpha);
    for (const wp of swingWingPivots) {
      wp.pivot.rotation.y = -wp.side * currentSweepRad;
    }

    // Differential horizontal stabilators (pitch + roll authority when wings swept!)
    const stabPitch = computeStabilatorPitchAngle(pitch);
    for (const sp of stabPivots) {
      const diffRoll = -sp.side * roll * 0.18;
      sp.pivot.rotation.x = THREE.MathUtils.lerp(sp.pivot.rotation.x, stabPitch + diffRoll, surfAlpha);
    }

    // Trailing-edge flaps (retract cleanly as wings sweep past 35 deg)
    const sweepRetract = 1 - THREE.MathUtils.clamp(currentSweepRad / 0.35, 0, 1);
    const flapTarget = flapsLevel * 0.16 * sweepRetract;
    for (const fp of flapPivots) {
      fp.pivot.rotation.x = THREE.MathUtils.lerp(fp.pivot.rotation.x, flapTarget, slowAlpha);
    }

    // Upper-wing spoilers (roll assist + airbrake)
    for (const sp of spoilerPivots) {
      const rollUp = Math.max(0, sp.side * roll) * 0.52 * sweepRetract;
      const brakeUp = airbrake ? 0.58 : 0;
      const targetSpoiler = -Math.max(rollUp, brakeUp);
      sp.pivot.rotation.x = THREE.MathUtils.lerp(sp.pivot.rotation.x, targetSpoiler, surfAlpha);
    }

    // Twin outward-canted rudders + inward airbrake toe
    rudderPivots.forEach((rp, idx) => {
      const side = idx === 0 ? -1 : 1;
      const targetRudder = airbrake ? side * 0.32 : -yaw * 0.42;
      rp.rotation.y = THREE.MathUtils.lerp(rp.rotation.y, targetRudder, surfAlpha);
    });

    // F110 turkey-feather nozzle petals open on afterburner
    const petalTarget = computeNozzlePetalPitch(currentThrottle);
    for (const petals of nozzlePetalSets) {
      for (let i = 0; i < petals.length; i++) {
        petals[i].rotation.x = THREE.MathUtils.lerp(petals[i].rotation.x, petalTarget, slowAlpha);
      }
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
    updateExhaust: (
      throttle: number,
      mach: number,
      timeSec: number,
      airDensityRatio?: number,
      altitudeMeters?: number,
      groundClearance?: Parameters<typeof exhaust.update>[5]
    ) => {
      currentThrottle = throttle;
      exhaust.update(throttle, mach, timeSec, airDensityRatio, altitudeMeters, groundClearance);
    },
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
