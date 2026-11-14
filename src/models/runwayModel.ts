import * as THREE from 'three';
import { AirportInfo } from '../types/geofs';
import { EARTH_RADIUS, MIN_ALTITUDE } from '../physics/flightModel';

// Convert Lat/Lon (degrees) to 3D Cartesian position on Earth surface (1 unit = 1 meter)
export function latLonToVector3(lat: number, lon: number, altitudeOffset: number = 0.0): THREE.Vector3 {
  const phi = (90 - lat) * THREE.MathUtils.DEG2RAD;
  const theta = (lon + 180) * THREE.MathUtils.DEG2RAD;
  const radius = EARTH_RADIUS + altitudeOffset;

  const x = -(radius * Math.sin(phi) * Math.cos(theta));
  const z = radius * Math.sin(phi) * Math.sin(theta);
  const y = radius * Math.cos(phi);

  return new THREE.Vector3(x, y, z);
}

// Compute orthonormal tangent orientation matching magnetic heading at surface normal
export function buildSurfaceHeadingQuaternion(normal: THREE.Vector3, headingDeg: number): THREE.Quaternion {
  const northPole = new THREE.Vector3(0, 1, 0);
  const localNorth = northPole.clone().sub(normal.clone().multiplyScalar(northPole.dot(normal)));
  if (localNorth.lengthSq() < 1e-6) {
    localNorth.set(0, 0, -1);
  } else {
    localNorth.normalize();
  }
  const localEast = localNorth.clone().cross(normal).normalize();
  const hdgRad = headingDeg * THREE.MathUtils.DEG2RAD;
  const fwdHoriz = localNorth
    .clone()
    .multiplyScalar(Math.cos(hdgRad))
    .add(localEast.clone().multiplyScalar(Math.sin(hdgRad)))
    .normalize();
  const right = fwdHoriz.clone().cross(normal).normalize();
  const m = new THREE.Matrix4().makeBasis(right, normal, fwdHoriz.clone().negate());
  return new THREE.Quaternion().setFromRotationMatrix(m).normalize();
}

export interface AirportRunwayBundle {
  airport: AirportInfo;
  worldCenter: THREE.Vector3;
  group: THREE.Group;
}

function sphereDropY(x: number, z: number): number {
  return -(x * x + z * z) / (2 * EARTH_RADIUS);
}

function curveGeometryToSphere(geo: THREE.BufferGeometry, offsetX: number = 0, offsetZ: number = 0) {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + offsetX;
    const z = pos.getZ(i) + offsetZ;
    pos.setY(i, pos.getY(i) + sphereDropY(x, z));
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}

// Build 1:1 meter-scale 3D Runways, Airfield Aprons, Control Towers & Approach Lighting
export function buildGlobalAirportRunwayBundles(airports: AirportInfo[]): AirportRunwayBundle[] {
  const bundles: AirportRunwayBundle[] = [];

  // Shared materials for performance
  const airfieldMat = new THREE.MeshStandardMaterial({
    color: '#2b472c',
    roughness: 0.92,
    metalness: 0.05,
  });

  const apronMat = new THREE.MeshStandardMaterial({
    color: '#525a66',
    roughness: 0.85,
    metalness: 0.1,
  });

  const asphaltMat = new THREE.MeshStandardMaterial({
    color: '#323741',
    roughness: 0.88,
    metalness: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const markingMat = new THREE.MeshBasicMaterial({ color: '#f8fafc' });
  const yellowLineMat = new THREE.MeshBasicMaterial({ color: '#facc15' });
  const greenLightMat = new THREE.MeshBasicMaterial({ color: '#22c55e' });
  const redLightMat = new THREE.MeshBasicMaterial({ color: '#ef4444' });
  const edgeLightMat = new THREE.MeshBasicMaterial({ color: '#fef08a' });
  const buildingMat = new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.6, metalness: 0.25 });
  const towerGlassMat = new THREE.MeshStandardMaterial({
    color: '#38bdf8',
    emissive: '#0c4a6e',
    roughness: 0.2,
    metalness: 0.8,
  });

  for (const apt of airports) {
    // Ground plane sits at EARTH_RADIUS + (MIN_ALTITUDE - 2.0) = EARTH_RADIUS (wheel contact at MIN_ALTITUDE=2m puts wheels flush on runway!)
    const worldCenter = latLonToVector3(apt.lat, apt.lon, 0.0);
    const normal = worldCenter.clone().normalize();

    const rwyGroup = new THREE.Group();
    rwyGroup.name = `airport_${apt.icao}`;
    rwyGroup.quaternion.copy(buildSurfaceHeadingQuaternion(normal, apt.runwayHeadingDeg));

    const rwyLength = Math.max(2200, apt.runwayLengthMeters); // real 1:1 meters (e.g. 3800m)
    const rwyWidth = 45; // standard ICAO 45m wide runway

    // 1. Airfield Grass/Foundation Base curved to Earth sphere
    const baseWidth = 750;
    const baseLength = rwyLength + 900;
    const baseGeo = new THREE.BoxGeometry(baseWidth, 350, baseLength, 4, 1, 24);
    curveGeometryToSphere(baseGeo);
    const baseMesh = new THREE.Mesh(baseGeo, airfieldMat);
    baseMesh.name = 'airfield_base';
    baseMesh.position.set(0, -175.12, 0);
    rwyGroup.add(baseMesh);

    // 1b. Low-profile Runway Shoulder Apron curved to sphere
    const shoulderGeo = new THREE.PlaneGeometry(66, rwyLength + 80, 1, 24);
    shoulderGeo.rotateX(-Math.PI / 2);
    curveGeometryToSphere(shoulderGeo);
    const shoulderMesh = new THREE.Mesh(shoulderGeo, apronMat);
    shoulderMesh.position.set(0, 0.005, 0);
    rwyGroup.add(shoulderMesh);

    // 2. Main Asphalt Runway Strip (1:1 meters curved cleanly with Earth horizon)
    const rwyGeo = new THREE.PlaneGeometry(rwyWidth, rwyLength, 1, 24);
    rwyGeo.rotateX(-Math.PI / 2);
    curveGeometryToSphere(rwyGeo);
    const rwyMesh = new THREE.Mesh(rwyGeo, asphaltMat);
    rwyMesh.position.set(0, 0.02, 0);
    rwyGroup.add(rwyMesh);

    // 3. Parallel Taxiway & Apron Ramp on East side
    const taxiGeo = new THREE.PlaneGeometry(22, rwyLength * 0.92, 1, 24);
    taxiGeo.rotateX(-Math.PI / 2);
    curveGeometryToSphere(taxiGeo, 110, 0);
    const taxiMesh = new THREE.Mesh(taxiGeo, apronMat);
    taxiMesh.position.set(110, 0.02, 0);
    rwyGroup.add(taxiMesh);

    // Connecting taxiway stubs
    for (const zStub of [-rwyLength * 0.4, 0, rwyLength * 0.4]) {
      const stubGeo = new THREE.PlaneGeometry(90, 22);
      stubGeo.rotateX(-Math.PI / 2);
      const stub = new THREE.Mesh(stubGeo, apronMat);
      stub.position.set(65, 0.02 + sphereDropY(65, zStub), zStub);
      rwyGroup.add(stub);

      const centerYellow = new THREE.Mesh(new THREE.PlaneGeometry(85, 0.8).rotateX(-Math.PI / 2), yellowLineMat);
      centerYellow.position.set(65, 0.04 + sphereDropY(65, zStub), zStub);
      rwyGroup.add(centerYellow);
    }

    // Terminal Apron & Control Tower
    const apronPad = new THREE.Mesh(new THREE.PlaneGeometry(240, 520).rotateX(-Math.PI / 2), apronMat);
    apronPad.position.set(230, 0.03, 0);
    rwyGroup.add(apronPad);

    const terminal = new THREE.Mesh(new THREE.BoxGeometry(55, 22, 260), buildingMat);
    terminal.position.set(310, 11, 0);
    rwyGroup.add(terminal);

    const towerShaft = new THREE.Mesh(new THREE.CylinderGeometry(5, 7, 52, 8), buildingMat);
    towerShaft.position.set(290, 26, -170);
    const towerCab = new THREE.Mesh(new THREE.CylinderGeometry(11, 7, 10, 8), towerGlassMat);
    towerCab.position.set(290, 55, -170);
    rwyGroup.add(towerShaft, towerCab);

    // 4. Instanced Dashed Runway Centerline Markings + Threshold Piano Keys (1 Draw Call)
    const dashCount = Math.max(0, Math.floor(rwyLength / 60) - 2);
    const keyPositionsX: number[] = [];
    for (let k = -16; k <= 16; k += 4) {
      if (Math.abs(k) >= 2) keyPositionsX.push(k);
    }
    const dashGeo = new THREE.PlaneGeometry(1.4, 30);
    dashGeo.rotateX(-Math.PI / 2);
    const dashInst = new THREE.InstancedMesh(dashGeo, markingMat, Math.max(1, dashCount));
    const dummy = new THREE.Object3D();
    for (let idx = 0; idx < dashCount; idx++) {
      const s = idx + 1;
      const zOffset = -rwyLength / 2 + (s / (dashCount + 2)) * rwyLength;
      dummy.position.set(0, 0.05 + sphereDropY(0, zOffset), zOffset);
      dummy.updateMatrix();
      dashInst.setMatrixAt(idx, dummy.matrix);
    }
    dashInst.instanceMatrix.needsUpdate = true;
    dashInst.computeBoundingSphere();
    rwyGroup.add(dashInst);

    const keyGeo = new THREE.PlaneGeometry(2.2, 34);
    keyGeo.rotateX(-Math.PI / 2);
    const keyInst = new THREE.InstancedMesh(keyGeo, markingMat, keyPositionsX.length * 2);
    let keyIdx = 0;
    for (const endSign of [-1, 1]) {
      const thresholdZ = (endSign * rwyLength) / 2 - endSign * 30;
      for (const k of keyPositionsX) {
        dummy.position.set(k, 0.06 + sphereDropY(k, thresholdZ), thresholdZ);
        dummy.updateMatrix();
        keyInst.setMatrixAt(keyIdx++, dummy.matrix);
      }
    }
    keyInst.instanceMatrix.needsUpdate = true;
    keyInst.computeBoundingSphere();
    rwyGroup.add(keyInst);

    // 5. Edge White Stripes curved along sphere
    for (const side of [-1, 1]) {
      const stripeX = side * (rwyWidth / 2 - 1.5);
      const edgeStripeGeo = new THREE.PlaneGeometry(1.2, rwyLength - 20, 1, 24);
      edgeStripeGeo.rotateX(-Math.PI / 2);
      curveGeometryToSphere(edgeStripeGeo, stripeX, 0);
      const edgeStripe = new THREE.Mesh(edgeStripeGeo, markingMat);
      edgeStripe.position.set(stripeX, 0.05, 0);
      rwyGroup.add(edgeStripe);
    }

    // 6. Instanced Threshold Lights & Runway Edge Lighting (3 Draw Calls total vs ~100)
    const lightGeo = new THREE.SphereGeometry(0.9, 6, 6);
    const greenThreshInst = new THREE.InstancedMesh(lightGeo, greenLightMat, 9);
    const redThreshInst = new THREE.InstancedMesh(lightGeo, redLightMat, 9);
    let gIdx = 0;
    let rIdx = 0;
    for (const endSign of [-1, 1]) {
      const tz = (endSign * rwyLength) / 2;
      for (let l = -20; l <= 20; l += 5) {
        dummy.position.set(l, 0.5 + sphereDropY(l, tz), tz);
        dummy.updateMatrix();
        if (endSign === 1) greenThreshInst.setMatrixAt(gIdx++, dummy.matrix);
        else redThreshInst.setMatrixAt(rIdx++, dummy.matrix);
      }
    }
    greenThreshInst.instanceMatrix.needsUpdate = true;
    greenThreshInst.computeBoundingSphere();
    redThreshInst.instanceMatrix.needsUpdate = true;
    redThreshInst.computeBoundingSphere();
    rwyGroup.add(greenThreshInst, redThreshInst);

    const edgeLightSteps = Math.floor(rwyLength / 120) + 1;
    const edgeLightInst = new THREE.InstancedMesh(lightGeo, edgeLightMat, edgeLightSteps * 2);
    let eIdx = 0;
    for (let z = -rwyLength / 2; z <= rwyLength / 2 + 0.1 && eIdx < edgeLightSteps * 2; z += 120) {
      for (const side of [-1, 1]) {
        if (eIdx >= edgeLightSteps * 2) break;
        const lx = side * (rwyWidth / 2 + 1.5);
        dummy.position.set(lx, 0.45 + sphereDropY(lx, z), z);
        dummy.updateMatrix();
        edgeLightInst.setMatrixAt(eIdx++, dummy.matrix);
      }
    }
    edgeLightInst.count = eIdx;
    edgeLightInst.instanceMatrix.needsUpdate = true;
    edgeLightInst.computeBoundingSphere();
    rwyGroup.add(edgeLightInst);

    bundles.push({
      airport: apt,
      worldCenter,
      group: rwyGroup,
    });
  }

  return bundles;
}
