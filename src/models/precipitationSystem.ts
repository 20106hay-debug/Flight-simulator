import * as THREE from 'three';
import { PrecipitationType } from '../physics/weatherSystem';

export interface PrecipitationSystemHandle {
  group: THREE.Group;
  update: (params: {
    dt: number;
    precipitationType: PrecipitationType;
    intensity: number;
    fallSpeedMs: number;
    windEastMs: number;
    windNorthMs: number;
    aircraftVelocity: THREE.Vector3;
    earthUp: THREE.Vector3;
    altitudeMeters: number;
    lightningFlash: number;
    daylightFactor?: number;
    inCockpit?: boolean;
    densityScale?: number;
    qualityLevel?: 'LOW' | 'MED' | 'HIGH';
  }) => void;
  dispose: () => void;
}

function createSnowflakeTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    tex.needsUpdate = true;
    return tex;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.45, 'rgba(235, 244, 255, 0.78)');
  grad.addColorStop(1, 'rgba(220, 235, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Pooled floating-origin 3D precipitation particle engine centered around the aircraft (0,0,0).
 * Wind velocity + aircraft airspeed stretch rain streaks along true apparent airflow and drift snowflakes organically,
 * while deflecting/excluding particles from the aircraft fuselage & cockpit interior.
 */
export function createPrecipitationSystem(isSoftwareGl: boolean = false): PrecipitationSystemHandle {
  const group = new THREE.Group();
  group.name = 'weather_precipitation_system';

  const volumeHalfSpan = 34;
  const volumeHalfHeight = 20;
  const span = volumeHalfSpan * 2;
  const heightSpan = volumeHalfHeight * 2;

  // 1. Rain / Storm Streaks (LineSegments, 1 draw call)
  const maxRainCount = isSoftwareGl ? 320 : 680;
  const rainHeads = new Float32Array(maxRainCount * 3);
  const rainSeeds = new Float32Array(maxRainCount);
  const rainPositions = new Float32Array(maxRainCount * 6);

  for (let i = 0; i < maxRainCount; i++) {
    const seedA = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
    const seedB = Math.sin(i * 39.3467 + 11.135) * 24634.6345;
    const seedC = Math.sin(i * 73.156 + 54.819) * 18372.1294;
    const rx = seedA - Math.floor(seedA);
    const ry = seedB - Math.floor(seedB);
    const rz = seedC - Math.floor(seedC);
    rainHeads[i * 3] = (rx - 0.5) * span;
    rainHeads[i * 3 + 1] = (ry - 0.5) * heightSpan;
    rainHeads[i * 3 + 2] = (rz - 0.5) * span;
    rainSeeds[i] = 0.75 + rx * 0.5;
  }

  const rainGeo = new THREE.BufferGeometry();
  const rainPosAttr = new THREE.BufferAttribute(rainPositions, 3);
  rainPosAttr.setUsage(THREE.DynamicDrawUsage);
  rainGeo.setAttribute('position', rainPosAttr);

  const rainMat = new THREE.LineBasicMaterial({
    color: '#dbeafe',
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainLines.frustumCulled = false;
  rainLines.renderOrder = 2;
  rainLines.visible = false;
  group.add(rainLines);

  // 2. Snowflakes (Points, 1 draw call)
  const maxSnowCount = isSoftwareGl ? 280 : 580;
  const snowHeads = new Float32Array(maxSnowCount * 3);
  const snowPositions = new Float32Array(maxSnowCount * 3);
  const snowPhases = new Float32Array(maxSnowCount);
  for (let i = 0; i < maxSnowCount; i++) {
    const s1 = Math.sin(i * 19.31 + 4.17) * 43758.5453;
    const s2 = Math.sin(i * 47.91 + 9.23) * 31928.1184;
    const s3 = Math.sin(i * 83.17 + 1.91) * 19283.7391;
    const sx = (s1 - Math.floor(s1) - 0.5) * span;
    const sy = (s2 - Math.floor(s2) - 0.5) * heightSpan;
    const sz = (s3 - Math.floor(s3) - 0.5) * span;
    snowHeads[i * 3] = sx;
    snowHeads[i * 3 + 1] = sy;
    snowHeads[i * 3 + 2] = sz;
    snowPositions[i * 3] = sx;
    snowPositions[i * 3 + 1] = sy;
    snowPositions[i * 3 + 2] = sz;
    snowPhases[i] = (s1 - Math.floor(s1)) * Math.PI * 2;
  }

  const snowGeo = new THREE.BufferGeometry();
  const snowPosAttr = new THREE.BufferAttribute(snowPositions, 3);
  snowPosAttr.setUsage(THREE.DynamicDrawUsage);
  snowGeo.setAttribute('position', snowPosAttr);

  const snowTex = createSnowflakeTexture();
  const snowMat = new THREE.PointsMaterial({
    map: snowTex,
    color: '#f8fafc',
    size: 0.44,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
  });
  const snowPoints = new THREE.Points(snowGeo, snowMat);
  snowPoints.frustumCulled = false;
  snowPoints.renderOrder = 2;
  snowPoints.visible = false;
  group.add(snowPoints);

  // Scratch vectors (zero-GC inside animation tick)
  const _north = new THREE.Vector3();
  const _east = new THREE.Vector3();
  const _relVel = new THREE.Vector3();
  const _streakVec = new THREE.Vector3();
  const _northPole = new THREE.Vector3(0, 1, 0);
  let swirlClock = 0;
  let lowStepParity = 0;

  const wrapAxis = (val: number, half: number) => {
    const full = half * 2;
    return (((val + half) % full) + full) % full - half;
  };

  const update: PrecipitationSystemHandle['update'] = ({
    dt,
    precipitationType,
    intensity,
    fallSpeedMs,
    windEastMs,
    windNorthMs,
    aircraftVelocity,
    earthUp,
    altitudeMeters,
    lightningFlash,
    daylightFactor = 1.0,
    inCockpit = false,
    densityScale = 1.0,
    qualityLevel = 'HIGH',
  }) => {
    const activeCeilingFade =
      altitudeMeters > 10500
        ? Math.max(0, 1 - (altitudeMeters - 10500) / 3000)
        : 1.0;

    const qualityCapScale = qualityLevel === 'LOW' ? 0.5 : qualityLevel === 'MED' ? 0.78 : 1.0;
    const clampedDensity =
      Math.max(0.25, Math.min(1, Number.isFinite(densityScale) ? densityScale : 1.0)) *
      qualityCapScale;
    const effIntensity = Math.max(0, Math.min(1, intensity)) * activeCeilingFade;
    if (precipitationType === 'none' || effIntensity <= 0.015) {
      rainLines.visible = false;
      snowPoints.visible = false;
      return;
    }
    if (qualityLevel === 'LOW') {
      lowStepParity = (lowStepParity + 1) & 1;
      if (lowStepParity === 1 && dt < 0.032) {
        return;
      }
    }

    const clampedDt = Math.max(0.001, Math.min(0.05, dt));
    const dl = Math.max(0.05, Math.min(1, daylightFactor));
    const flash = Math.max(0, Math.min(1, lightningFlash));
    const cockpitClearR = inCockpit ? 6.6 : 4.2;
    const cockpitClearSq = cockpitClearR * cockpitClearR;
    swirlClock += clampedDt;

    // Local tangent basis around Earth radial up
    _north.copy(_northPole).addScaledVector(earthUp, -_northPole.dot(earthUp));
    if (_north.lengthSq() < 1e-6) _north.set(0, 0, -1);
    else _north.normalize();
    _east.crossVectors(_north, earthUp).normalize();

    // Particle velocity relative to floating-origin aircraft:
    // Wind - EarthDown*fallSpeed - AircraftVelocity
    _relVel
      .copy(_east)
      .multiplyScalar(windEastMs)
      .addScaledVector(_north, windNorthMs)
      .addScaledVector(earthUp, -fallSpeedMs)
      .sub(aircraftVelocity);

    // Clamp apparent speed visually so supersonic Mach 2 flight keeps long crisp streaks instead of blank gaps
    const relSpeed = _relVel.length();
    const maxVisualSpeed = 95;
    if (relSpeed > maxVisualSpeed) {
      _relVel.multiplyScalar(maxVisualSpeed / relSpeed);
    }

    if (precipitationType === 'rain' || precipitationType === 'storm') {
      snowPoints.visible = false;
      rainLines.visible = true;

      const activeCount = Math.max(16, Math.round(maxRainCount * effIntensity * clampedDensity));
      rainGeo.setDrawRange(0, activeCount * 2);
      const dayLightScale = 0.42 + dl * 0.58;
      rainMat.opacity = Math.min(
        0.74,
        (0.18 + effIntensity * 0.40) * (0.68 + dl * 0.32) + flash * 0.28
      );
      rainMat.color.setRGB(
        Math.min(1, 0.78 * dayLightScale + flash * 0.35),
        Math.min(1, 0.88 * dayLightScale + flash * 0.30),
        Math.min(1, 0.98 * (0.52 + dl * 0.48) + flash * 0.25)
      );

      const streakSec = precipitationType === 'storm' ? 0.042 : 0.036;
      _streakVec.copy(_relVel).multiplyScalar(streakSec);

      for (let i = 0; i < activeCount; i++) {
        const b3 = i * 3;
        const speedScale = rainSeeds[i];
        let x = rainHeads[b3] + _relVel.x * clampedDt * speedScale;
        let y = rainHeads[b3 + 1] + _relVel.y * clampedDt * speedScale;
        let z = rainHeads[b3 + 2] + _relVel.z * clampedDt * speedScale;

        x = wrapAxis(x, volumeHalfSpan);
        y = wrapAxis(y, volumeHalfHeight);
        z = wrapAxis(z, volumeHalfSpan);

        rainHeads[b3] = x;
        rainHeads[b3 + 1] = y;
        rainHeads[b3 + 2] = z;

        const b6 = i * 6;
        // Hide rain streaks inside the fuselage/cockpit clear sphere via degenerate zero-length segment
        const tailX = x - _streakVec.x * speedScale;
        const tailY = y - _streakVec.y * speedScale;
        const tailZ = z - _streakVec.z * speedScale;
        if (
          x * x + y * y + z * z < cockpitClearSq ||
          tailX * tailX + tailY * tailY + tailZ * tailZ < cockpitClearSq
        ) {
          rainPositions[b6] = x;
          rainPositions[b6 + 1] = y;
          rainPositions[b6 + 2] = z;
          rainPositions[b6 + 3] = x;
          rainPositions[b6 + 4] = y;
          rainPositions[b6 + 5] = z;
        } else {
          rainPositions[b6] = x;
          rainPositions[b6 + 1] = y;
          rainPositions[b6 + 2] = z;
          rainPositions[b6 + 3] = tailX;
          rainPositions[b6 + 4] = tailY;
          rainPositions[b6 + 5] = tailZ;
        }
      }
      rainPosAttr.needsUpdate = true;
    } else {
      rainLines.visible = false;
      snowPoints.visible = true;

      const activeCount = Math.max(16, Math.round(maxSnowCount * effIntensity * clampedDensity));
      snowGeo.setDrawRange(0, activeCount);
      snowMat.opacity = Math.min(0.90, (0.36 + effIntensity * 0.50) * (0.64 + dl * 0.36));
      snowMat.color.setRGB(
        0.58 + dl * 0.40 + flash * 0.25,
        0.66 + dl * 0.32 + flash * 0.22,
        0.78 + dl * 0.22 + flash * 0.20
      );

      for (let i = 0; i < activeCount; i++) {
        const b3 = i * 3;
        const ph = snowPhases[i];
        const flutterX = Math.sin(swirlClock * 2.1 + ph) * 1.4;
        const flutterZ = Math.cos(swirlClock * 1.7 + ph * 1.3) * 1.4;

        let x = snowHeads[b3] + (_relVel.x + flutterX) * clampedDt;
        let y = snowHeads[b3 + 1] + _relVel.y * clampedDt;
        let z = snowHeads[b3 + 2] + (_relVel.z + flutterZ) * clampedDt;

        x = wrapAxis(x, volumeHalfSpan);
        y = wrapAxis(y, volumeHalfHeight);
        z = wrapAxis(z, volumeHalfSpan);

        snowHeads[b3] = x;
        snowHeads[b3 + 1] = y;
        snowHeads[b3 + 2] = z;

        const dSq = x * x + y * y + z * z;
        if (dSq < cockpitClearSq) {
          const d = Math.sqrt(dSq) || 0.01;
          const pushScale = (cockpitClearR + 0.8) / d;
          snowPositions[b3] = x * pushScale;
          snowPositions[b3 + 1] = y * pushScale;
          snowPositions[b3 + 2] = z * pushScale;
        } else {
          snowPositions[b3] = x;
          snowPositions[b3 + 1] = y;
          snowPositions[b3 + 2] = z;
        }
      }
      snowPosAttr.needsUpdate = true;
    }
  };

  const dispose = () => {
    rainGeo.dispose();
    rainMat.dispose();
    snowGeo.dispose();
    snowMat.dispose();
    snowTex.dispose();
  };

  return { group, update, dispose };
}
