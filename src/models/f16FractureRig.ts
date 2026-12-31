import * as THREE from 'three';

/**
 * Standardized Named Fracture Rig node list for F-16C Block 50.
 * Every part is addressable by name for animation control, soft-body denting/breakup,
 * and lossless Repair / Refly restoration.
 */
export const F16_FRACTURE_NODE_NAMES = [
  'fuselage_front',
  'fuselage_mid',
  'fuselage_rear',
  'wing_l',
  'wing_r',
  'aileron_l',
  'aileron_r',
  'flap_l',
  'flap_r',
  'stabilator_l',
  'stabilator_r',
  'rudder',
  'canopy_glass',
  'ejection_seat',
  'landing_gear_nose',
  'landing_gear_l',
  'landing_gear_r',
  'nozzle_petals',
  'intake_fan',
] as const;

export type F16FractureNodeName = (typeof F16_FRACTURE_NODE_NAMES)[number];

/**
 * Validates that an F-16 mesh hierarchy exposes all 19 standardized Named Fracture Rig nodes.
 */
export function validateF16FractureRig(root: THREE.Object3D): {
  valid: boolean;
  present: string[];
  missing: string[];
} {
  const present: string[] = [];
  const missing: string[] = [];
  for (const name of F16_FRACTURE_NODE_NAMES) {
    if (root.getObjectByName(name)) {
      present.push(name);
    } else {
      missing.push(name);
    }
  }
  return { valid: missing.length === 0, present, missing };
}

/**
 * Builds a single capped Lathe fuselage section oriented along Z (-Z nose, +Z tail),
 * scaled to F-16 Blended Wing-Body elliptical cross-section. Closing the end radius to 0
 * prevents hollow see-through interiors when fuselage_rear or fuselage_mid detaches.
 */
export function buildF16FuselageLatheSection(
  points: [number, number][],
  radialSegs = 24,
  scaleX = 1.14,
  scaleY = 0.80,
  capStart = false,
  capEnd = false
): THREE.BufferGeometry {
  const lathePts: THREE.Vector2[] = [];
  if (capStart && points.length > 0) {
    lathePts.push(new THREE.Vector2(0.0, points[0][1]));
  }
  for (const [r, z] of points) {
    lathePts.push(new THREE.Vector2(r, z));
  }
  if (capEnd && points.length > 0) {
    lathePts.push(new THREE.Vector2(0.0, points[points.length - 1][1]));
  }
  const geo = new THREE.LatheGeometry(lathePts, radialSegs);
  geo.rotateX(-Math.PI / 2);
  geo.scale(scaleX, scaleY, 1.0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a crisp ACES II ejection seat group (`ejection_seat`) with bucket pan, backrest,
 * side armor bolsters, headrest pack, twin pitot horns, and yellow-black ejection pull handle loop.
 */
export function buildAcesIIEjectionSeat(
  hardwareMat: THREE.Material,
  cushionMat: THREE.Material,
  pullLoopMat: THREE.Material
): THREE.Group {
  const seat = new THREE.Group();
  seat.name = 'ejection_seat';

  // Lower seat bucket pan & armored side bolsters
  const pan = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.08, 0.34), hardwareMat);
  pan.position.set(0, -0.24, -0.06);
  const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.055, 0.28), cushionMat);
  cushion.position.set(0, -0.185, -0.05);

  const bolsterGeo = new THREE.BoxGeometry(0.036, 0.16, 0.30);
  const bolsterL = new THREE.Mesh(bolsterGeo, hardwareMat);
  bolsterL.position.set(-0.175, -0.15, -0.04);
  const bolsterR = bolsterL.clone();
  bolsterR.position.x = 0.175;

  // Reclined 30-degree ACES II backrest & upper armor shroud
  const backFrame = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.56, 0.13), hardwareMat);
  backFrame.position.set(0, 0.04, 0.05);
  backFrame.rotation.x = -0.32;
  const backPad = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.44, 0.045), cushionMat);
  backPad.position.set(0, 0.03, -0.025);
  backPad.rotation.x = -0.32;

  // Upper parachute headbox & twin aerodynamic pitot horns
  const headbox = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.21, 0.16), hardwareMat);
  headbox.position.set(0, 0.30, 0.11);
  headbox.rotation.x = -0.18;
  const hornGeo = new THREE.BoxGeometry(0.028, 0.12, 0.038);
  const hornL = new THREE.Mesh(hornGeo, hardwareMat);
  hornL.position.set(-0.105, 0.41, 0.11);
  const hornR = hornL.clone();
  hornR.position.x = 0.105;

  // Yellow-black center ejection pull handle loop between legs
  const pullLoop = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.012, 8, 14), pullLoopMat);
  pullLoop.rotation.x = Math.PI * 0.42;
  pullLoop.position.set(0, -0.185, -0.21);

  seat.add(pan, cushion, bolsterL, bolsterR, backFrame, backPad, headbox, hornL, hornR, pullLoop);
  return seat;
}

/**
 * Builds the GE F110-GE-129 overlapping titanium convergent-divergent iris nozzle (`nozzle_petals`)
 * centered directly at its hinge ring pivot (0, 0, 0) in local group space so throttle actuation
 * opens/closes all 16 primary + 16 secondary petals & actuator linkages cleanly in 3 draw calls.
 */
export function buildF16NozzlePetalsAssembly(
  nozzleMat: THREE.Material,
  hardwareMat: THREE.Material
): {
  group: THREE.Group;
  syncPitch: (pitchRad: number) => void;
} {
  const group = new THREE.Group();
  group.name = 'nozzle_petals';

  const petalCount = 16;
  const primaryGeo = new THREE.BoxGeometry(0.175, 0.028, 0.72);
  primaryGeo.translate(0, 0, 0.34); // Hinge directly at z = 0
  const secondaryGeo = new THREE.BoxGeometry(0.13, 0.022, 0.65);
  secondaryGeo.translate(0, 0, 0.31);
  const rodGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.38, 6);
  rodGeo.rotateX(Math.PI / 2);
  rodGeo.translate(0, 0, 0.19);

  const primaryMesh = new THREE.InstancedMesh(primaryGeo, nozzleMat, petalCount);
  primaryMesh.name = 'f110_nozzle_primary_petals';
  const secondaryMesh = new THREE.InstancedMesh(secondaryGeo, hardwareMat, petalCount);
  secondaryMesh.name = 'f110_nozzle_secondary_petals';
  const rodsMesh = new THREE.InstancedMesh(rodGeo, nozzleMat, petalCount);
  rodsMesh.name = 'f110_nozzle_actuator_rods';

  group.add(primaryMesh, secondaryMesh, rodsMesh);

  const dummy = new THREE.Object3D();
  const syncPitch = (pitchRad: number) => {
    for (let p = 0; p < petalCount; p++) {
      const ang = (p / petalCount) * Math.PI * 2;
      dummy.position.set(Math.cos(ang) * 0.505, Math.sin(ang) * 0.505, 0.0);
      dummy.rotation.set(0, 0, ang + Math.PI / 2);
      dummy.rotateX(pitchRad);
      dummy.updateMatrix();
      primaryMesh.setMatrixAt(p, dummy.matrix);

      const secAng = ang + Math.PI / petalCount;
      dummy.position.set(Math.cos(secAng) * 0.468, Math.sin(secAng) * 0.468, 0.02);
      dummy.rotation.set(0, 0, secAng + Math.PI / 2);
      dummy.rotateX(pitchRad - 0.03);
      dummy.updateMatrix();
      secondaryMesh.setMatrixAt(p, dummy.matrix);

      dummy.position.set(Math.cos(ang) * 0.555, Math.sin(ang) * 0.555, -0.20);
      dummy.rotation.set(0, 0, ang + Math.PI / 2);
      dummy.rotateX(pitchRad * 0.65 - 0.06);
      dummy.updateMatrix();
      rodsMesh.setMatrixAt(p, dummy.matrix);
    }
    primaryMesh.instanceMatrix.needsUpdate = true;
    secondaryMesh.instanceMatrix.needsUpdate = true;
    rodsMesh.instanceMatrix.needsUpdate = true;
  };
  syncPitch(-0.18);

  return { group, syncPitch };
}

/**
 * Builds the recessed belly NSI S-duct intake tunnel and rotating 14-blade compressor fan (`intake_fan`).
 */
export function buildF16IntakeSDuctAssembly(
  hullMat: THREE.Material,
  navyMat: THREE.Material,
  hardwareMat: THREE.Material,
  nozzleMat: THREE.Material,
  intakeDarkMat: THREE.Material
): {
  shellGroup: THREE.Group;
  intakeFan: THREE.Group;
  fanBlurMat: THREE.MeshBasicMaterial;
} {
  const shellGroup = new THREE.Group();
  shellGroup.name = 'f16_nsi_sduct_intake';

  const outerGeo = new THREE.CylinderGeometry(0.49, 0.58, 4.5, 20);
  outerGeo.rotateX(Math.PI / 2);
  outerGeo.scale(1.22, 0.58, 1.0);
  const intakeOuter = new THREE.Mesh(outerGeo, hullMat);
  intakeOuter.position.set(0, -0.49, -1.65);

  // Curved S-duct interior tunnel curving upward slightly toward the F110 compressor face
  const sCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.50, -3.72),
    new THREE.Vector3(0, -0.47, -2.75),
    new THREE.Vector3(0, -0.34, -1.75),
    new THREE.Vector3(0, -0.22, -0.95),
  ]);
  const sDuctGeo = new THREE.TubeGeometry(sCurve, 16, 0.42, 16, false);
  sDuctGeo.scale(1.16, 0.52, 1.0);
  const sDuctTunnel = new THREE.Mesh(sDuctGeo, intakeDarkMat);
  sDuctTunnel.position.set(0, -0.22, 0);

  const intakeBackplate = new THREE.Mesh(new THREE.CircleGeometry(0.42, 16), intakeDarkMat);
  intakeBackplate.scale.set(1.16, 0.52, 1.0);
  intakeBackplate.position.set(0, -0.44, -0.95);
  intakeBackplate.rotation.y = Math.PI;

  const intakeLip = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.085, 0.30), navyMat);
  intakeLip.position.set(0, -0.73, -3.76);
  const intakeUpperLip = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.06, 0.34), navyMat);
  intakeUpperLip.position.set(0, -0.24, -3.72);
  const intakeSplitter = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.54), hardwareMat);
  intakeSplitter.name = 'f16_intake_splitter';
  intakeSplitter.position.set(0, -0.20, -3.48);

  shellGroup.add(intakeOuter, sDuctTunnel, intakeBackplate, intakeLip, intakeUpperLip, intakeSplitter);

  // Independent rotating compressor fan group (`intake_fan`)
  const intakeFan = new THREE.Group();
  intakeFan.name = 'intake_fan';
  intakeFan.position.set(0, -0.49, -1.98);
  const fanHub = new THREE.Mesh(new THREE.ConeGeometry(0.095, 0.26, 12), hardwareMat);
  fanHub.rotation.x = -Math.PI / 2;
  intakeFan.add(fanHub);
  for (let b = 0; b < 14; b++) {
    const ang = (b / 14) * Math.PI * 2;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.015, 0.058), nozzleMat);
    blade.position.set(Math.cos(ang) * 0.19, Math.sin(ang) * 0.105, 0);
    blade.rotation.z = ang;
    blade.rotation.y = 0.44;
    intakeFan.add(blade);
  }

  const fanBlurMat = new THREE.MeshBasicMaterial({
    color: '#64748b',
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const fanBlurDisc = new THREE.Mesh(new THREE.CircleGeometry(0.36, 20), fanBlurMat);
  fanBlurDisc.scale.set(1.06, 0.52, 1.0);
  fanBlurDisc.position.set(0, 0, 0.02);
  fanBlurDisc.userData.noShadow = true;
  intakeFan.add(fanBlurDisc);

  return { shellGroup, intakeFan, fanBlurMat };
}

/**
 * Builds the detailed LAU-129 wingtip missile launch rail with forward/aft fairings and AIM-9X.
 * Coordinates are returned in wing-local space relative to the wing root pivot.
 */
export function buildF16WingtipRailAssembly(
  accentMat: THREE.Material,
  hardwareMat: THREE.Material,
  missileBodyMat: THREE.Material,
  seekerMat: THREE.Material,
  stripeMat: THREE.Material,
  side: -1 | 1,
  wingPivotX: number
): THREE.Group {
  const g = new THREE.Group();
  g.name = side < 0 ? 'f16_wingtip_rail_l' : 'f16_wingtip_rail_r';
  const rx = side * 4.86 - wingPivotX;

  const railBody = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.13, 1.98), accentMat);
  railBody.position.set(rx, -0.04, 2.18);
  const railSlot = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.04, 1.88), hardwareMat);
  railSlot.position.set(rx + side * 0.065, -0.04, 2.18);
  const railCapFront = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.24, 6), hardwareMat);
  railCapFront.rotation.x = -Math.PI / 2;
  railCapFront.position.set(rx, -0.04, 1.08);
  g.add(railBody, railSlot, railCapFront);

  const aim9Group = new THREE.Group();
  aim9Group.position.set(side * 4.98 - wingPivotX, -0.04, 1.95);
  const aim9Body = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.064, 2.65, 10), missileBodyMat);
  aim9Body.rotation.x = Math.PI / 2;
  const aim9Seeker = new THREE.Mesh(new THREE.SphereGeometry(0.062, 10, 8), seekerMat);
  aim9Seeker.position.z = -1.34;
  const aim9Stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.066, 0.14, 10), stripeMat);
  aim9Stripe.rotation.x = Math.PI / 2;
  aim9Stripe.position.z = -0.85;
  for (const fAng of [0, Math.PI / 2]) {
    const canardFin = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.012, 0.18), hardwareMat);
    canardFin.position.z = -1.02;
    canardFin.rotation.z = fAng;
    const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.014, 0.26), hardwareMat);
    tailFin.position.z = 1.08;
    tailFin.rotation.z = fAng;
    aim9Group.add(canardFin, tailFin);
  }
  aim9Group.add(aim9Body, aim9Seeker, aim9Stripe);
  g.add(aim9Group);
  return g;
}
