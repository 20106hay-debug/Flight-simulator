import * as THREE from 'three';
import { AircraftConfig } from '../types/flight';
import { getAircraftProfile } from '../data/aircraftConfigs';
import {
  AircraftMeshBundle,
  buildCockpitDetailGroup,
  computeLeadingEdgeFlapAngle,
  computeNozzlePetalPitch,
  computeStabilatorPitchAngle,
  createAircraftExternalLightsSystem,
  createAnimatedLandingGear,
  createHeadlessTextureFallback,
  createRealisticExhaustSystem,
  getAircraftSurfacePbrMaps,
  getGunSootDecalTexture,
  getTitaniumHeatTintTexture,
} from './jetShared';
import {
  createSu57DigitalSplinterTextureHiRes,
  normalizeExtrudeWingUvs,
} from './aircraftMaterials';

export interface Su57TvcNozzleAngles {
  leftPitchRad: number;
  leftYawRad: number;
  rightPitchRad: number;
  rightYawRad: number;
  petalPitchRad: number;
}

const SU57_TVC_MAX_RAD = (20 * Math.PI) / 180; // ±20 degrees 3D vectoring cone

/**
 * Compute Su-57 Felon Saturn AL-41F1 3D Thrust-Vectoring nozzle angles.
 * Both circular nozzles gimbal in Pitch & Yaw independently, creating asymmetric
 * differential vectoring during aggressive rolls, yaw turns, and Cobra maneuvers.
 */
export function computeSu57TvcNozzleAngles(
  pitch: number,
  roll: number,
  yaw: number,
  throttle: number,
  cobraActive: boolean = false
): Su57TvcNozzleAngles {
  const p = Number.isFinite(pitch) ? THREE.MathUtils.clamp(pitch, -1, 1) : 0;
  const r = Number.isFinite(roll) ? THREE.MathUtils.clamp(roll, -1, 1) : 0;
  const y = Number.isFinite(yaw) ? THREE.MathUtils.clamp(yaw, -1, 1) : 0;
  const t = Number.isFinite(throttle) ? THREE.MathUtils.clamp(throttle, 0, 1) : 0.65;

  const cobraGain = cobraActive ? 1.15 : 1.0;
  const asymDiff = r * 0.52 + (cobraActive ? Math.sin(y * Math.PI * 0.5) * 0.28 : 0);

  // Around local +X, negative rotation lifts +Z nozzle aft UP (+Y) to pitch nose UP (+pitch)
  const leftPitchRad = THREE.MathUtils.clamp((-p + asymDiff) * SU57_TVC_MAX_RAD * cobraGain, -SU57_TVC_MAX_RAD, SU57_TVC_MAX_RAD);
  const rightPitchRad = THREE.MathUtils.clamp((-p - asymDiff) * SU57_TVC_MAX_RAD * cobraGain, -SU57_TVC_MAX_RAD, SU57_TVC_MAX_RAD);

  // Around local +Y, positive rotation swings +Z nozzle aft RIGHT (+X) to yaw nose LEFT (-yaw)
  const baseYaw = -y * SU57_TVC_MAX_RAD * 0.92 * cobraGain;
  const diffYaw = r * SU57_TVC_MAX_RAD * 0.24;
  const leftYawRad = THREE.MathUtils.clamp(baseYaw + diffYaw, -SU57_TVC_MAX_RAD, SU57_TVC_MAX_RAD);
  const rightYawRad = THREE.MathUtils.clamp(baseYaw - diffYaw, -SU57_TVC_MAX_RAD, SU57_TVC_MAX_RAD);

  return {
    leftPitchRad: Number(leftPitchRad.toFixed(4)),
    leftYawRad: Number(leftYawRad.toFixed(4)),
    rightPitchRad: Number(rightPitchRad.toFixed(4)),
    rightYawRad: Number(rightYawRad.toFixed(4)),
    petalPitchRad: computeNozzlePetalPitch(t),
  };
}

/**
 * Compute Su-57 LEVCON (Leading Edge Vortex Controller) deflection angle around local +X.
 * Droops downward (-X) on positive AoA to energize vortex lift over wing roots,
 * and flares aggressively during Cobra (> 35 deg AoA) to maintain pitch-recovery authority.
 */
export function computeSu57LevconAngle(
  aoaDeg: number,
  pitch: number,
  cobraActive: boolean = false
): number {
  const safeAoa = Number.isFinite(aoaDeg) ? aoaDeg : 0;
  const safePitch = Number.isFinite(pitch) ? THREE.MathUtils.clamp(pitch, -1, 1) : 0;
  const aoaSched = Math.max(0, Math.min(1, safeAoa / 45.0)) * -0.48;
  const pitchSched = -safePitch * 0.22;
  const cobraSched = cobraActive ? -0.18 : 0;
  return Number(THREE.MathUtils.clamp(aoaSched + pitchSched + cobraSched, -0.68, 0.28).toFixed(4));
}

/**
 * High-resolution 1024x1024 Russian Aerospace Forces Pixelated Digital Splinter Camouflage texture.
 */
export function createSu57DigitalSplinterTexture(
  lightHex: string = '#8ba1b2',
  darkHex: string = '#3f4c58'
): THREE.Texture {
  return createSu57DigitalSplinterTextureHiRes(lightHex, darkHex);
}

/**
 * Build 1:1 19.8m Sukhoi Su-57 Felon 5th-generation stealth fighter:
 * - Flattened Blended Wing-Body (BWB) with wide-spaced twin engine nacelles
 * - Articulated Leading Edge Vortex Controllers (LEVCON)
 * - All-moving canted twin vertical tails
 * - S-duct trapezoidal air intakes with visible radar blockers
 * - Segmented framed bubble canopy with metallic gold tint + off-center IRST glass ball
 * - Pixelated digital splinter camouflage + bare titanium heat-stained rear engine shrouds
 * - Twin wide-spaced round Saturn AL-41F1 3D thrust-vectoring nozzles
 */
export function buildSu57FelonMesh(
  paintSchemeIndex: number,
  config: AircraftConfig
): AircraftMeshBundle {
  const group = new THREE.Group();
  group.name = 'fighter_su57';

  const paint = config.paintSchemes[paintSchemeIndex] || config.paintSchemes[0];
  const camoTex = createSu57DigitalSplinterTexture(paint.hullColor, paint.accentColor);
  const ramPbr = getAircraftSurfacePbrMaps('stealth-ram');
  const nozzlePbr = getAircraftSurfacePbrMaps('titanium-nozzle');
  const heatTintTex = getTitaniumHeatTintTexture();
  const gunSootTex = getGunSootDecalTexture();

  const hullMat = new THREE.MeshPhysicalMaterial({
    map: camoTex,
    normalMap: ramPbr.normalMap,
    normalScale: new THREE.Vector2(0.78, 0.78),
    bumpMap: ramPbr.bumpMap,
    bumpScale: 0.014,
    roughnessMap: ramPbr.roughnessMap,
    metalnessMap: ramPbr.metalnessMap,
    color: '#ffffff',
    metalness: 0.62,
    roughness: 0.94,
    clearcoat: 0.22,
    clearcoatRoughness: 0.34,
    envMapIntensity: 1.28,
  });

  const darkSlateMat = new THREE.MeshPhysicalMaterial({
    color: paint.accentColor,
    normalMap: ramPbr.normalMap,
    normalScale: new THREE.Vector2(0.6, 0.6),
    bumpMap: ramPbr.bumpMap,
    bumpScale: 0.012,
    roughnessMap: ramPbr.roughnessMap,
    metalness: 0.38,
    roughness: 0.96,
    clearcoat: 0.18,
    envMapIntensity: 1.15,
  });

  const radomeMat = new THREE.MeshPhysicalMaterial({
    color: paintSchemeIndex === 0 ? '#cad4de' : '#2a333c',
    normalMap: ramPbr.normalMap,
    normalScale: new THREE.Vector2(0.25, 0.25),
    roughnessMap: ramPbr.roughnessMap,
    metalness: 0.16,
    roughness: 0.88,
    clearcoat: 0.22,
    envMapIntensity: 1.1,
  });

  // Bare titanium heat-stained aft engine shroud material (blue/violet thermal tint)
  const titaniumHeatMat = new THREE.MeshPhysicalMaterial({
    map: heatTintTex,
    normalMap: nozzlePbr.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    bumpMap: nozzlePbr.bumpMap,
    bumpScale: 0.016,
    roughnessMap: nozzlePbr.roughnessMap,
    metalnessMap: nozzlePbr.metalnessMap,
    color: '#d4dce8',
    metalness: 1.0,
    roughness: 1.0,
    iridescence: 0.68,
    iridescenceIOR: 1.45,
    clearcoat: 0.3,
    envMapIntensity: 1.75,
  });

  const nozzleMat = new THREE.MeshPhysicalMaterial({
    map: heatTintTex,
    normalMap: nozzlePbr.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    bumpMap: nozzlePbr.bumpMap,
    bumpScale: 0.016,
    roughnessMap: nozzlePbr.roughnessMap,
    metalnessMap: nozzlePbr.metalnessMap,
    color: '#dce4f0',
    metalness: 1.0,
    roughness: 1.0,
    envMapIntensity: 1.72,
  });

  const intakeDarkMat = new THREE.MeshStandardMaterial({
    color: '#070a0f',
    roughness: 0.92,
    metalness: 0.15,
  });

  // Segmented framed canopy with metallic gold radar-absorbent ITO tint
  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: paint.canopyColor || '#d9a441',
    metalness: 0.22,
    roughness: 0.04,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    iridescence: 0.82,
    iridescenceIOR: 1.4,
    envMapIntensity: 2.35,
    transparent: true,
    opacity: 0.64,
    side: THREE.DoubleSide,
  });

  const irstGlassMat = new THREE.MeshPhysicalMaterial({
    color: '#7dd3fc',
    metalness: 0.18,
    roughness: 0.04,
    clearcoat: 1.0,
    iridescence: 0.9,
    envMapIntensity: 2.5,
    transparent: true,
    opacity: 0.84,
  });

  const cockpitOccludingMeshes: THREE.Object3D[] = [];

  // 1. Flattened Blended Wing-Body (BWB) Planform (19.8m length: nose -9.90m, tail +9.90m; 14.1m span: ±7.05m)
  const bwbShape = new THREE.Shape();
  bwbShape.moveTo(0, -9.85);       // Radome apex
  bwbShape.lineTo(0.46, -7.85);    // Forebody chine
  bwbShape.lineTo(1.06, -5.25);    // Cheek chine ahead of LEVCON
  bwbShape.lineTo(1.88, -3.15);    // Wing strake shoulder
  bwbShape.lineTo(6.95, 2.25);     // Outer wing leading tip
  bwbShape.lineTo(6.88, 3.88);     // Cropped wingtip trailing edge
  bwbShape.lineTo(2.45, 5.15);     // Flaperon inner root
  bwbShape.lineTo(2.15, 7.65);     // Wide-spaced engine nacelle outer fairing
  bwbShape.lineTo(1.75, 8.75);     // Right nozzle collar root
  bwbShape.lineTo(0.72, 8.55);     // Right inner nacelle wall
  bwbShape.lineTo(0.0, 9.75);      // Signature Su-57 central "stinger" tailboom tip!
  bwbShape.lineTo(-0.72, 8.55);
  bwbShape.lineTo(-1.75, 8.75);
  bwbShape.lineTo(-2.15, 7.65);
  bwbShape.lineTo(-2.45, 5.15);
  bwbShape.lineTo(-6.88, 3.88);
  bwbShape.lineTo(-6.95, 2.25);
  bwbShape.lineTo(-1.88, -3.15);
  bwbShape.lineTo(-1.06, -5.25);
  bwbShape.lineTo(-0.46, -7.85);
  bwbShape.closePath();

  const bwbGeo = new THREE.ExtrudeGeometry(bwbShape, {
    depth: 0.24,
    bevelEnabled: true,
    bevelThickness: 0.085,
    bevelSize: 0.14,
    bevelSegments: 2,
  });
  bwbGeo.rotateX(Math.PI / 2);
  // Smoothly taper forebody thickness toward sharp chined nose tip (-9.85m) and outer wingtips
  const bwbPos = bwbGeo.getAttribute('position');
  for (let i = 0; i < bwbPos.count; i++) {
    const px = bwbPos.getX(i);
    const py = bwbPos.getY(i);
    const pz = bwbPos.getZ(i);
    const noseTaper = pz < -5.8 ? Math.max(0.28, 1.0 - ((-5.8 - pz) / 4.2) * 0.72) : 1.0;
    const spanTaper = Math.abs(px) > 2.2 ? Math.max(0.32, 1.0 - ((Math.abs(px) - 2.2) / 5.0) * 0.68) : 1.0;
    bwbPos.setY(i, py * noseTaper * spanTaper);
  }
  bwbPos.needsUpdate = true;
  bwbGeo.computeVertexNormals();
  normalizeExtrudeWingUvs(bwbGeo, 3.4);

  const bwbHull = new THREE.Mesh(bwbGeo, hullMat);
  bwbHull.position.set(0, 0.12, 0);
  group.add(bwbHull);

  // 2. Sculpted Central Lifting Spine & Seamless Radome Nose Cone
  const spinePts = [
    new THREE.Vector2(0.005, -9.90),
    new THREE.Vector2(0.24, -8.80),
    new THREE.Vector2(0.56, -6.90),
    new THREE.Vector2(0.84, -4.60),
    new THREE.Vector2(0.94, -1.80),
    new THREE.Vector2(0.88, 1.80),
    new THREE.Vector2(0.72, 4.90),
    new THREE.Vector2(0.46, 7.60),
    new THREE.Vector2(0.26, 9.20),
    new THREE.Vector2(0.06, 9.80),
  ];
  const spineGeo = new THREE.LatheGeometry(spinePts, 24);
  spineGeo.rotateX(Math.PI / 2);
  spineGeo.scale(1.18, 0.56, 1.0);
  const centralSpine = new THREE.Mesh(spineGeo, hullMat);
  centralSpine.position.set(0, 0.08, 0);
  group.add(centralSpine);

  const radomePts = [
    new THREE.Vector2(0.004, -9.92),
    new THREE.Vector2(0.23, -8.84),
    new THREE.Vector2(0.47, -7.45),
    new THREE.Vector2(0.62, -6.30),
  ];
  const radomeGeo = new THREE.LatheGeometry(radomePts, 22);
  radomeGeo.rotateX(Math.PI / 2);
  radomeGeo.scale(1.18, 0.56, 1.0);
  const radome = new THREE.Mesh(radomeGeo, radomeMat);
  radome.position.set(0, 0.08, 0);
  group.add(radome);

  // Nose pitot & dorsal SATCOM/L-band sensor blades
  const nosePitot = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.024, 0.65, 8), nozzleMat);
  nosePitot.rotation.x = Math.PI / 2;
  nosePitot.position.set(0, 0.08, -10.12);
  const dorsalAntenna = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.18, 0.34), darkSlateMat);
  dorsalAntenna.position.set(0, 0.62, -1.2);
  dorsalAntenna.rotation.x = 0.28;
  group.add(nosePitot, dorsalAntenna);

  // Right wing-root GSh-30-1 30mm internal cannon port + carbon gun soot decal
  const cannonPort = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 0.52, 10), nozzleMat);
  cannonPort.rotation.x = Math.PI / 2;
  cannonPort.position.set(1.28, 0.22, -4.15);
  const sootMat = new THREE.MeshBasicMaterial({
    map: gunSootTex,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const gunSootPatch = new THREE.Mesh(new THREE.PlaneGeometry(0.48, 1.45), sootMat);
  gunSootPatch.rotation.x = -Math.PI / 2;
  gunSootPatch.position.set(1.28, 0.29, -3.35);
  group.add(cannonPort, gunSootPatch);

  // 3. Signature Off-Center Spherical IRST (OLS-50M) Sensor Ball ahead of Windshield (bezel + sapphire aperture lens)
  const irstGroup = new THREE.Group();
  irstGroup.name = 'su57_irst_ball';
  irstGroup.position.set(0.18, 0.56, -6.32);
  const irstBase = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.135, 0.16, 14), darkSlateMat);
  irstBase.position.y = -0.05;
  const irstApertureRing = new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.016, 8, 16), nozzleMat);
  irstApertureRing.rotation.x = Math.PI / 2;
  irstApertureRing.position.y = 0.01;
  const irstInnerCore = new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 10), intakeDarkMat);
  irstInnerCore.position.set(0, 0.04, -0.015);
  const irstBall = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 14), irstGlassMat);
  irstBall.position.y = 0.04;
  irstGroup.add(irstBase, irstApertureRing, irstInnerCore, irstBall);
  group.add(irstGroup);

  // 4. Segmented Framed Bubble Canopy (Gold Metallic ITO Tint) + Detailed Cockpit
  const canopyGroup = new THREE.Group();
  canopyGroup.name = 'su57_canopy';
  const canopyPts = [
    new THREE.Vector2(0.02, -1.95),
    new THREE.Vector2(0.42, -1.40),
    new THREE.Vector2(0.60, -0.55),
    new THREE.Vector2(0.62, 0.45),
    new THREE.Vector2(0.46, 1.45),
    new THREE.Vector2(0.18, 2.25),
    new THREE.Vector2(0.01, 2.55),
  ];
  const canopyGeo = new THREE.LatheGeometry(canopyPts, 24, 0, Math.PI);
  canopyGeo.rotateZ(-Math.PI / 2);
  canopyGeo.rotateY(Math.PI / 2);
  canopyGeo.scale(1.06, 0.92, 1.0);
  const canopyGlass = new THREE.Mesh(canopyGeo, canopyMat);
  canopyGlass.position.set(0, 0.50, -4.48);

  // Signature Su-57 segmented canopy arch bow + windshield frame
  const frontWindshieldBow = new THREE.Mesh(
    new THREE.TorusGeometry(0.55, 0.036, 8, 20, Math.PI),
    darkSlateMat
  );
  frontWindshieldBow.position.set(0, 0.48, -5.05);
  frontWindshieldBow.scale.set(1.04, 0.96, 1.0);

  const rearCanopyBow = new THREE.Mesh(
    new THREE.TorusGeometry(0.52, 0.036, 8, 20, Math.PI),
    darkSlateMat
  );
  rearCanopyBow.position.set(0, 0.48, -3.55);
  rearCanopyBow.scale.set(1.02, 0.92, 1.0);

  const canopySpineStrut = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.05, 4.1), darkSlateMat);
  canopySpineStrut.position.set(0, 0.54, -4.35);

  canopyGroup.add(canopyGlass, frontWindshieldBow, rearCanopyBow, canopySpineStrut);
  group.add(canopyGroup);
  cockpitOccludingMeshes.push(canopyGroup);

  const cockpitDetail = buildCockpitDetailGroup({
    position: new THREE.Vector3(0, 0.56, -4.62),
    scale: 1.04,
    hudColorHex: '#18f0d8',
    mfdColorHex: '#18f0d8',
    visorColorHex: '#eab308',
    helmetColorHex: '#e2e8f0',
    sidestick: false,
    wideCombiner: true,
    canopyOpticsPreset: 'emerald-ar',
  });
  group.add(cockpitDetail.detailGroup);
  cockpitOccludingMeshes.push(...cockpitDetail.occludingMeshes);

  // 5. Wide-Spaced S-Duct Air Intakes (with Radar Blockers) + Central Twin Weapons Bays + Bare Titanium Rear Nacelles
  const nacelleX = 1.36; // Wide-spaced Saturn AL-41F1 tunnel separation!
  const mainBayDoorPivots: { side: number; pivot: THREE.Group }[] = [];

  // Central tandem belly tunnel weapons bay doors (flush closed in cruise, swing open in BVR)
  for (const bayZ of [-1.2, 2.2]) {
    const bayRecess = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.22, 2.9), intakeDarkMat);
    bayRecess.position.set(0, -0.24, bayZ);
    group.add(bayRecess);

    for (const side of [-1, 1]) {
      const mPivot = new THREE.Group();
      mPivot.name = `su57_bay_door_${bayZ < 0 ? 'fwd' : 'aft'}_${side < 0 ? 'left' : 'right'}`;
      mPivot.position.set(side * 0.59, -0.34, bayZ);
      const dMesh = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.04, 2.85), darkSlateMat);
      dMesh.position.set(-side * 0.29, 0, 0);
      mPivot.add(dMesh);
      group.add(mPivot);
      mainBayDoorPivots.push({ side, pivot: mPivot });
    }
  }

  const nacelleTrunkShape = new THREE.Shape();
  nacelleTrunkShape.moveTo(-0.48, -0.26);
  nacelleTrunkShape.lineTo(0.48, -0.26);
  nacelleTrunkShape.lineTo(0.44, 0.26);
  nacelleTrunkShape.lineTo(-0.44, 0.26);
  nacelleTrunkShape.closePath();
  const nacelleTrunkGeo = new THREE.ExtrudeGeometry(nacelleTrunkShape, {
    depth: 9.45,
    bevelEnabled: true,
    bevelThickness: 0.055,
    bevelSize: 0.055,
    bevelSegments: 2,
  });
  normalizeExtrudeWingUvs(nacelleTrunkGeo, 3.0);

  for (const side of [-1, 1]) {
    const nx = side * nacelleX;
    // Chamfered engine nacelle tunnel trunk
    const trunk = new THREE.Mesh(nacelleTrunkGeo, hullMat);
    trunk.position.set(nx, -0.14, -2.60);
    group.add(trunk);

    // Sculpted upper nacelle hump blending forward toward LEVCON
    const upperNacelleGeo = new THREE.CylinderGeometry(0.48, 0.56, 8.8, 16);
    upperNacelleGeo.rotateX(Math.PI / 2);
    upperNacelleGeo.scale(1.12, 0.52, 1.0);
    const upperNacelle = new THREE.Mesh(upperNacelleGeo, hullMat);
    upperNacelle.position.set(nx, 0.16, 2.45);
    group.add(upperNacelle);

    // S-duct trapezoidal intake fairing + deeper dark throat + angled radar blocker compressor vanes
    const intakeGroup = new THREE.Group();
    intakeGroup.name = side < 0 ? 'su57_intake_left' : 'su57_intake_right';
    intakeGroup.position.set(nx, -0.18, -2.65);

    const lipTop = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.08, 0.72), darkSlateMat);
    lipTop.position.set(0, 0.28, -0.05);
    lipTop.rotation.x = 0.08;
    const lipBottom = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.08, 0.65), hullMat);
    lipBottom.position.set(0, -0.28, 0.02);
    const lipOut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.60, 0.72), hullMat);
    lipOut.position.set(side * 0.54, 0, 0);
    lipOut.rotation.z = side * -0.16;
    const lipIn = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.60, 0.72), darkSlateMat);
    lipIn.position.set(-side * 0.52, 0, 0);

    const throat = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.48, 2.15), intakeDarkMat);
    throat.position.set(0, 0, 0.92);

    // Visible S-duct radar-blocker radial guide vanes recessed deeper inside intake tunnel
    const blockerHub = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.18, 12), nozzleMat);
    blockerHub.rotation.x = Math.PI / 2;
    blockerHub.position.set(0, 0.03, 1.48);
    intakeGroup.add(lipTop, lipBottom, lipOut, lipIn, throat, blockerHub);
    for (let v = 0; v < 8; v++) {
      const vaneAng = (v / 8) * Math.PI * 2;
      const vane = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.025, 0.12), nozzleMat);
      vane.position.set(Math.cos(vaneAng) * 0.24, Math.sin(vaneAng) * 0.18 + 0.03, 1.48);
      vane.rotation.z = vaneAng + 0.35;
      intakeGroup.add(vane);
    }
    group.add(intakeGroup);

    // Bare Titanium Heat-Stained Rear Engine Shroud Collar (signature Su-57 unpainted metallic tail)
    const tiShroudGeo = new THREE.CylinderGeometry(0.56, 0.52, 2.35, 20);
    tiShroudGeo.rotateX(Math.PI / 2);
    tiShroudGeo.scale(1.06, 0.92, 1.0);
    const tiShroud = new THREE.Mesh(tiShroudGeo, titaniumHeatMat);
    tiShroud.position.set(nx, 0.0, 7.25);
    group.add(tiShroud);
  }

  // 6. Articulated Leading Edge Vortex Controllers (LEVCON) ahead of Intakes
  const levconPivots: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const levPivot = new THREE.Group();
    levPivot.name = side < 0 ? 'su57_levcon_left' : 'su57_levcon_right';
    levPivot.position.set(side * 1.18, 0.14, -3.55);

    const levShape = new THREE.Shape();
    levShape.moveTo(0, -1.65);
    levShape.lineTo(side * 0.68, 0.25);
    levShape.lineTo(side * 0.72, 1.05);
    levShape.lineTo(0, 0.95);
    levShape.closePath();
    const levGeo = new THREE.ExtrudeGeometry(levShape, {
      depth: 0.075,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize: 0.02,
      bevelSegments: 1,
    });
    levGeo.rotateX(Math.PI / 2);
    normalizeExtrudeWingUvs(levGeo, 2.4);
    const levMesh = new THREE.Mesh(levGeo, darkSlateMat);
    levMesh.position.set(0, 0.03, 0);
    levPivot.add(levMesh);

    // LEVCON root actuator blister fairing & hinge collar
    const levActuator = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 0.72, 10), titaniumHeatMat);
    levActuator.name = side < 0 ? 'su57_levcon_actuator_left' : 'su57_levcon_actuator_right';
    levActuator.rotation.x = Math.PI / 2;
    levActuator.position.set(side * 1.15, 0.14, -3.55);
    group.add(levActuator, levPivot);
    levconPivots.push(levPivot);
  }

  // 7. Leading Edge Flaps, Flaperons, Ailerons & All-Moving Horizontal Stabilators
  const lefPivots: THREE.Group[] = [];
  const flaperonPivots: { side: number; pivot: THREE.Group }[] = [];
  const aileronPivots: { side: number; pivot: THREE.Group }[] = [];
  const stabPivots: THREE.Group[] = [];

  for (const side of [-1, 1]) {
    const lefPivot = new THREE.Group();
    lefPivot.position.set(side * 4.35, 0.05, -0.52);
    lefPivot.rotation.y = side * -0.78;
    const lefMesh = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.075, 0.42), darkSlateMat);
    lefMesh.position.set(0, 0, -0.18);
    lefPivot.add(lefMesh);
    group.add(lefPivot);
    lefPivots.push(lefPivot);

    const flapPivot = new THREE.Group();
    flapPivot.position.set(side * 3.45, 0.01, 4.78);
    flapPivot.rotation.y = side * 0.26;
    const flapMesh = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.08, 0.56), hullMat);
    flapMesh.position.set(0, 0, 0.28);
    flapPivot.add(flapMesh);
    group.add(flapPivot);
    flaperonPivots.push({ side, pivot: flapPivot });

    const ailPivot = new THREE.Group();
    ailPivot.position.set(side * 5.65, 0.01, 4.18);
    ailPivot.rotation.y = side * 0.26;
    const ailMesh = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.07, 0.48), darkSlateMat);
    ailMesh.position.set(0, 0, 0.24);
    ailPivot.add(ailMesh);
    group.add(ailPivot);
    aileronPivots.push({ side, pivot: ailPivot });

    // All-moving horizontal stabilators
    const stabShape = new THREE.Shape();
    stabShape.moveTo(0, -1.15);
    stabShape.lineTo(side * 2.55, 0.45);
    stabShape.lineTo(side * 2.45, 1.48);
    stabShape.lineTo(0, 1.62);
    stabShape.closePath();
    const stabGeo = new THREE.ExtrudeGeometry(stabShape, {
      depth: 0.07,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.02,
      bevelSegments: 1,
    });
    stabGeo.rotateX(Math.PI / 2);
    normalizeExtrudeWingUvs(stabGeo, 2.8);

    const stabPivot = new THREE.Group();
    stabPivot.name = side < 0 ? 'horizontal_stabilator_left' : 'horizontal_stabilator_right';
    stabPivot.position.set(side * 1.98, 0.02, 6.95);
    const stabMesh = new THREE.Mesh(stabGeo, hullMat);
    stabMesh.position.set(0, 0.03, 0);
    stabPivot.add(stabMesh);
    group.add(stabPivot);
    stabPivots.push(stabPivot);
  }

  // 8. Signature All-Moving Canted Twin Vertical Tails (whole fin rotates on spindle!)
  const allMovingTailPivots: THREE.Group[] = [];
  const vtailShape = new THREE.Shape();
  vtailShape.moveTo(0, 0);
  vtailShape.lineTo(1.22, 2.15);
  vtailShape.lineTo(2.42, 2.15);
  vtailShape.lineTo(2.75, 0);
  vtailShape.closePath();
  const vtailGeo = new THREE.ExtrudeGeometry(vtailShape, {
    depth: 0.075,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.02,
    bevelSegments: 1,
  });
  vtailGeo.rotateY(-Math.PI / 2);
  normalizeExtrudeWingUvs(vtailGeo, 3.0);

  for (const side of [-1, 1]) {
    const tailCant = new THREE.Group();
    tailCant.position.set(side * 1.72, 0.24, 6.25);
    tailCant.rotation.z = side * -0.45; // ~26° outward stealth cant

    const vtailSpindle = new THREE.Group();
    vtailSpindle.name = side < 0 ? 'su57_vtail_left' : 'su57_vtail_right';
    vtailSpindle.position.set(0, 0, 1.05);

    const vtailMesh = new THREE.Mesh(vtailGeo, hullMat);
    vtailMesh.position.set(0.035, 0, -1.05);
    const vtailTip = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.14, 1.24), darkSlateMat);
    vtailTip.position.set(0, 2.08, 0.78);
    vtailSpindle.add(vtailMesh, vtailTip);

    // Titanium all-moving vertical tail spindle bearing housing
    const spindleHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.54, 12), titaniumHeatMat);
    spindleHousing.name = side < 0 ? 'su57_vtail_spindle_left' : 'su57_vtail_spindle_right';
    spindleHousing.rotation.x = Math.PI / 2;
    spindleHousing.position.set(0, 0.04, 1.05);
    tailCant.add(spindleHousing, vtailSpindle);
    group.add(tailCant);
    allMovingTailPivots.push(vtailSpindle);
  }

  // 9. Twin Wide-Spaced Circular Saturn AL-41F1 3D-TVC Nozzles (12 overlapping petals + 2-axis gimbal + flameholder)
  const nozzleGimbalPivots: { side: number; pivot: THREE.Group; petals: THREE.Object3D[] }[] = [];
  const exhaustSpecs: { position: THREE.Vector3; radius: number; length: number }[] = [];
  const nozzleAttachParents: THREE.Object3D[] = [];

  for (const side of [-1, 1]) {
    const nx = side * nacelleX;
    // Outer 3D-TVC gimbal actuator collar ring mounted to aft titanium shroud
    const gimbalRing = new THREE.Mesh(new THREE.TorusGeometry(0.51, 0.032, 8, 22), titaniumHeatMat);
    gimbalRing.name = side < 0 ? 'su57_tvc_gimbal_ring_left' : 'su57_tvc_gimbal_ring_right';
    gimbalRing.position.set(nx, 0.0, 8.28);
    group.add(gimbalRing);

    const gimbalPivot = new THREE.Group();
    gimbalPivot.name = side < 0 ? 'su57_tvc_nozzle_left' : 'su57_tvc_nozzle_right';
    gimbalPivot.position.set(nx, 0.0, 8.28);
    group.add(gimbalPivot);

    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.49, 0.45, 0.55, 18, 1, true),
      nozzleMat
    );
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 0, 0.26);

    const liner = new THREE.Mesh(
      new THREE.CylinderGeometry(0.40, 0.40, 0.65, 16, 1, true),
      intakeDarkMat
    );
    liner.rotation.x = Math.PI / 2;
    liner.position.set(0, 0, 0.18);

    const flameholderCone = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.36, 12), nozzleMat);
    flameholderCone.rotation.x = Math.PI / 2;
    flameholderCone.position.set(0, 0, 0.14);
    const flameholderRing = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.018, 6, 16), nozzleMat);
    flameholderRing.position.set(0, 0, 0.16);
    gimbalPivot.add(collar, liner, flameholderCone, flameholderRing);

    const petals: THREE.Object3D[] = [];
    for (let p = 0; p < 12; p++) {
      const ang = (p / 12) * Math.PI * 2;
      const pPivot = new THREE.Group();
      pPivot.position.set(Math.cos(ang) * 0.43, Math.sin(ang) * 0.43, 0.46);
      pPivot.rotation.z = ang + Math.PI / 2;
      const pMesh = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.032, 0.64), nozzleMat);
      pMesh.position.set(0, 0, 0.24);
      pMesh.rotation.x = -0.18;
      pPivot.add(pMesh);
      gimbalPivot.add(pPivot);
      petals.push(pMesh);
    }

    nozzleGimbalPivots.push({ side, pivot: gimbalPivot, petals });
    nozzleAttachParents.push(gimbalPivot);
    exhaustSpecs.push({
      position: new THREE.Vector3(0, 0, 0.72),
      radius: 0.42,
      length: 4.8,
    });
  }

  // Nav, Anti-Collision & Strobe Lights + Muzzle Flash
  const muzzleFlash = new THREE.PointLight('#ffaa22', 0, 28);
  muzzleFlash.position.set(1.28, 0.22, -4.65);
  group.add(muzzleFlash);

  const extLights = createAircraftExternalLightsSystem(group, {
    portNav: { pos: new THREE.Vector3(-6.94, 0.12, 2.35), scale: 0.9 },
    stbdNav: { pos: new THREE.Vector3(6.94, 0.12, 2.35), scale: 0.9 },
    tailWhite: { pos: new THREE.Vector3(0, 0.22, 9.76), scale: 0.65 },
    beacons: [
      { pos: new THREE.Vector3(0, 0.54, 1.25), scale: 1.0 },
      { pos: new THREE.Vector3(0, -0.36, 3.6), scale: 0.95 },
    ],
    strobes: [
      { pos: new THREE.Vector3(0, 0.34, 9.76), scale: 1.15 },
      { pos: new THREE.Vector3(-6.92, 0.12, 3.55), scale: 1.05 },
      { pos: new THREE.Vector3(6.92, 0.12, 3.55), scale: 1.05 },
    ],
    landingLights: [
      { pos: new THREE.Vector3(0, -0.48, -6.2), length: 12, radius: 1.85, pitchDownRad: 0.14, scale: 1.25 },
    ],
  });

  // Exhaust System attached directly to 3D-TVC gimbal pivots so plumes vector with nozzles!
  const exhaust = createRealisticExhaustSystem(
    group,
    exhaustSpecs,
    '#fb923c',
    '#bae6fd',
    nozzleAttachParents
  );

  // 1:1 Retractable Landing Gear (wheels touch groundContactY = -2.0m)
  const su57GearGeo = getAircraftProfile('su57').gearGeometry;
  const gearSystem = createAnimatedLandingGear(-2.0, su57GearGeo.noseZ, su57GearGeo.mainZ, su57GearGeo.trackX, su57GearGeo.hipY, {
    mainHipXRatio: 0.66,
    mainFoldInwardRad: 0.07,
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
      if (!(mat instanceof THREE.ShaderMaterial) && (!mat.transparent || mat === canopyMat || mat === irstGlassMat)) {
        obj.castShadow = true;
        obj.receiveShadow = !obj.userData.disableSelfShadow && mat !== canopyMat && mat !== irstGlassMat;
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
    cobraActive: boolean = false,
    dt: number = 1 / 60
  ) => {
    const safeDt = Math.max(0.001, Math.min(dt, 0.05));
    const surfAlpha = 1 - Math.exp(-safeDt * 19.5);
    const slowAlpha = 1 - Math.exp(-safeDt * 16.0);
    const tvcAlpha = 1 - Math.exp(-safeDt * 21.5);

    const stabTarget = computeStabilatorPitchAngle(pitch);
    for (const sp of stabPivots) {
      sp.rotation.x = THREE.MathUtils.lerp(sp.rotation.x, stabTarget, surfAlpha);
    }

    const flapBase = flapsLevel * 0.14;
    for (const fp of flaperonPivots) {
      const target = airbrake ? -0.34 : flapBase - fp.side * roll * 0.28;
      fp.pivot.rotation.x = THREE.MathUtils.lerp(fp.pivot.rotation.x, target, surfAlpha);
    }
    for (const ap of aileronPivots) {
      const target = -ap.side * roll * 0.42;
      ap.pivot.rotation.x = THREE.MathUtils.lerp(ap.pivot.rotation.x, target, surfAlpha);
    }

    const lefTarget = computeLeadingEdgeFlapAngle(aoaDeg, flapsLevel);
    for (const lp of lefPivots) {
      lp.rotation.x = THREE.MathUtils.lerp(lp.rotation.x, lefTarget, slowAlpha);
    }

    // LEVCON deflection tracks AoA, pitch & Cobra mode
    const levTarget = computeSu57LevconAngle(aoaDeg, pitch, cobraActive);
    for (const lv of levconPivots) {
      lv.rotation.x = THREE.MathUtils.lerp(lv.rotation.x, levTarget, surfAlpha);
    }

    // All-moving canted twin vertical tails rotate whole fin on yaw & inward airbrake toe
    allMovingTailPivots.forEach((tp, idx) => {
      const side = idx === 0 ? -1 : 1;
      const tailTarget = airbrake ? side * 0.36 : -yaw * 0.44 + (Math.abs(aoaDeg) > 25 ? -yaw * 0.12 : 0);
      tp.rotation.y = THREE.MathUtils.lerp(tp.rotation.y, tailTarget, surfAlpha);
    });

    // 3D Asymmetric Thrust-Vectoring (pitch + yaw gimbal on wide-spaced Saturn AL-41F1 nozzles)
    const tvc = computeSu57TvcNozzleAngles(pitch, roll, yaw, currentThrottle, cobraActive);
    for (const ng of nozzleGimbalPivots) {
      const pTarget = ng.side < 0 ? tvc.leftPitchRad : tvc.rightPitchRad;
      const yTarget = ng.side < 0 ? tvc.leftYawRad : tvc.rightYawRad;
      ng.pivot.rotation.x = THREE.MathUtils.lerp(ng.pivot.rotation.x, pTarget, tvcAlpha);
      ng.pivot.rotation.y = THREE.MathUtils.lerp(ng.pivot.rotation.y, yTarget, tvcAlpha);
      for (let i = 0; i < ng.petals.length; i++) {
        ng.petals[i].rotation.x = THREE.MathUtils.lerp(ng.petals[i].rotation.x, tvc.petalPitchRad, slowAlpha);
      }
    }

    // Central tandem internal weapons bays swing cleanly open in BVR mode
    const doorTarget = bayOpen ? 1.42 : 0;
    for (const md of mainBayDoorPivots) {
      md.pivot.rotation.z = THREE.MathUtils.lerp(md.pivot.rotation.z, md.side * doorTarget, slowAlpha);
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
