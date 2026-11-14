import * as THREE from 'three';
import { AircraftConfig, AircraftUpgradeLevel, FlightInputs, FlightState, StickSensitivity } from '../types/flight';
import { AirportInfo, AutopilotState } from '../types/geofs';
import { latLonToVector3 } from '../models/runwayModel';
import { sampleProceduralTerrainElevation } from '../models/terrainElevation';
import { GLOBAL_AIRPORTS } from '../data/globalAirports';

export type TerrainHeightFn = (latDeg: number, lonDeg: number) => number;

export const EARTH_RADIUS = 6371000; // True 1:1 Earth radius in meters (1 Three.js unit = 1 meter)
export const MIN_ALTITUDE = 2.0; // Landing gear wheel-to-ground clearance (meters)
export const ATMOSPHERE_ALTITUDE_METERS = 100000; // 100 km Kármán line atmosphere boundary
export const MAX_ALTITUDE = 120000; // Sub-orbital climb envelope up to 120 km (atmosphere ends at 100 km)
export const SEA_LEVEL_DENSITY = 1.225; // kg/m^3 (ISA sea level)

export interface AtmosphereSample {
  temperatureK: number;
  pressurePa: number;
  densityKgM3: number;
  densityRatio: number; // rho / rho0
  speedOfSoundMs: number;
}

// International Standard Atmosphere (ISA) model extending smoothly to 100 km Kármán line
export function computeAtmosphere(altitudeMeters: number): AtmosphereSample {
  const h = Math.max(0, Math.min(ATMOSPHERE_ALTITUDE_METERS, altitudeMeters));
  const g0 = 9.80665;
  const R = 287.058;
  const gamma = 1.4;

  let tempK = 288.15;
  let pressurePa = 101325;

  if (h <= 11000) {
    // Troposphere: -6.5 K / km lapse rate
    const lapse = -0.0065;
    tempK = 288.15 + lapse * h;
    pressurePa = 101325 * Math.pow(tempK / 288.15, -g0 / (lapse * R));
  } else if (h <= 20000) {
    // Lower Stratosphere (Isothermal 216.65 K)
    const p11 = 22632.1;
    tempK = 216.65;
    pressurePa = p11 * Math.exp((-g0 * (h - 11000)) / (R * tempK));
  } else if (h <= 32000) {
    // Mid Stratosphere: +1.0 K / km
    const p20 = 5474.89;
    const lapse = 0.001;
    tempK = 216.65 + lapse * (h - 20000);
    pressurePa = p20 * Math.pow(tempK / 216.65, -g0 / (lapse * R));
  } else if (h <= 50000) {
    // Upper Stratosphere -> Stratopause (~270 K at 50 km)
    const p32 = 868.02;
    tempK = 228.65 + 0.0023 * (h - 32000);
    pressurePa = p32 * Math.exp(-(h - 32000) / 6900);
  } else if (h <= 85000) {
    // Mesosphere cooling from 270 K -> 187 K at 85 km
    const p50 = 63.9;
    tempK = 270.0 - 0.00237 * (h - 50000);
    pressurePa = p50 * Math.exp(-(h - 50000) / 6200);
  } else {
    // Lower Thermosphere (85 km .. 100 km Kármán boundary)
    const p85 = 0.226;
    tempK = 187.0 + 0.0018 * (h - 85000);
    pressurePa = p85 * Math.exp(-(h - 85000) / 5600);
  }

  // Beyond 100 km Kármán line, atmospheric density tapers to near-vacuum floor
  const karmanFade = altitudeMeters > ATMOSPHERE_ALTITUDE_METERS
    ? Math.exp(-(altitudeMeters - ATMOSPHERE_ALTITUDE_METERS) / 5000)
    : 1.0;
  const densityKgM3 = Math.max(1e-6, (pressurePa / (R * tempK)) * karmanFade);
  const speedOfSoundMs = Math.sqrt(gamma * R * tempK);

  return {
    temperatureK: tempK,
    pressurePa: pressurePa * karmanFade,
    densityKgM3,
    densityRatio: densityKgM3 / SEA_LEVEL_DENSITY,
    speedOfSoundMs,
  };
}

// GeoFS-style exponential stick response curve with deadzone so small touches stay calm & accurate
export function shapeStickInput(
  raw: number,
  sensitivity: StickSensitivity = 'standard',
  deadzone: number = 0.07
): number {
  const clamped = Math.max(-1, Math.min(1, raw));
  const abs = Math.abs(clamped);
  if (abs <= deadzone) return 0;

  const sign = Math.sign(clamped);
  const normalized = (abs - deadzone) / (1 - deadzone);

  // Expo weight & authority scale tuned per mode:
  // 'soft': very gentle center for smooth GeoFS cruising & landings
  // 'standard': balanced GeoFS fly-by-wire feel
  // 'sport': crisp aerobatic response
  const config =
    sensitivity === 'soft'
      ? { expo: 0.72, scale: 0.72 }
      : sensitivity === 'sport'
      ? { expo: 0.42, scale: 1.0 }
      : { expo: 0.62, scale: 0.85 };

  const curved = normalized * (1 - config.expo) + Math.pow(normalized, 3) * config.expo;
  return sign * curved * config.scale;
}

// Pure helper: convert Cartesian position on Earth sphere to (lat, lon) in degrees
export function vector3ToLatLon(pos: { x: number; y: number; z: number }): { latitude: number; longitude: number } {
  const len = Math.hypot(pos.x, pos.y, pos.z) || 1;
  const uy = Math.max(-1, Math.min(1, pos.y / len));
  const ux = pos.x / len;
  const uz = pos.z / len;
  const latRad = Math.asin(uy);
  const lonRad = Math.atan2(-uz, ux);
  return {
    latitude: Number((latRad * THREE.MathUtils.RAD2DEG).toFixed(4)),
    longitude: Number((lonRad * THREE.MathUtils.RAD2DEG).toFixed(4)),
  };
}

// Pure helper: spherical Earth great-circle distance (meters) and initial true bearing (deg 0..359)
export function computeNavBearingAndDistance(
  fromLatDeg: number,
  fromLonDeg: number,
  toLatDeg: number,
  toLonDeg: number
): { distanceMeters: number; bearingDeg: number } {
  const phi1 = fromLatDeg * THREE.MathUtils.DEG2RAD;
  const phi2 = toLatDeg * THREE.MathUtils.DEG2RAD;
  const dPhi = (toLatDeg - fromLatDeg) * THREE.MathUtils.DEG2RAD;
  const dLambda = (toLonDeg - fromLonDeg) * THREE.MathUtils.DEG2RAD;

  const a =
    Math.sin(dPhi / 2) * Math.sin(dPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLambda / 2) * Math.sin(dLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  const distanceMeters = Math.round(EARTH_RADIUS * c);

  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  const bearingDeg = (Math.round(Math.atan2(y, x) * THREE.MathUtils.RAD2DEG) + 360) % 360;

  return { distanceMeters, bearingDeg };
}

// Math scratch vectors to avoid GC in animation loop
const _vForward = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _vRight = new THREE.Vector3();
const _vGravity = new THREE.Vector3();
const _vLift = new THREE.Vector3();
const _vThrust = new THREE.Vector3();
const _vDrag = new THREE.Vector3();
const _vSideForce = new THREE.Vector3();
const _vPos = new THREE.Vector3();
const _vPostUp = new THREE.Vector3();
const _vTotalAccel = new THREE.Vector3();
const _qRot = new THREE.Quaternion();
const _qGround = new THREE.Quaternion();
const _mat4 = new THREE.Matrix4();
const _tNorthPole = new THREE.Vector3(0, 1, 0);
const _tNorth = new THREE.Vector3();
const _tEast = new THREE.Vector3();
const _tNormal = new THREE.Vector3();
const _tPostNormal = new THREE.Vector3();
const _tSlopeFwd = new THREE.Vector3();
const _tSlopeRight = new THREE.Vector3();
const _tNegFwd = new THREE.Vector3();
const _tAccelTan = new THREE.Vector3();
const _axisLocalX = new THREE.Vector3(1, 0, 0);
const _axisLocalY = new THREE.Vector3(0, 1, 0);
const _axisLocalZ = new THREE.Vector3(0, 0, 1);

function extractExactLatLon(unitUp: THREE.Vector3): { latDeg: number; lonDeg: number } {
  const uy = Math.max(-1, Math.min(1, unitUp.y));
  const latDeg = Math.asin(uy) * THREE.MathUtils.RAD2DEG;
  const lonDeg = Math.atan2(-unitUp.z, unitUp.x) * THREE.MathUtils.RAD2DEG;
  return { latDeg, lonDeg };
}

export class FlightPhysics {
  public position: THREE.Vector3;
  public velocity: THREE.Vector3;
  public rotation: THREE.Quaternion;
  public speedKmh: number = 792;
  public altitude: number = 3802; // meters from Earth surface
  public gForce: number = 1.0;
  public aoaDeg: number = 2.0;
  public isStalled: boolean = false;
  public hadSonicBoom: boolean = false;
  public health: number = 100;
  public maxHealth: number = 100;
  public cannonAmmo: number = 800;
  public missilesLeft: number = 6;
  public flaresLeft: number = 24;

  // GeoFS flight surfaces and ground states
  public gearDown: boolean = false;
  public gearDeployProgress: number = 0.0; // 0 = retracted, 1 = fully extended
  public flapsLevel: number = 0; // 0, 1 (15°), 2 (30°), 3 (45°)
  public wheelBrakes: boolean = false;
  public isOnGround: boolean = false;

  // Real-time sloped terrain surface tracking
  public lastGroundElevation: number = 0;
  public lastGroundNormal: THREE.Vector3 = new THREE.Vector3(0, 1, 0);
  private terrainHeightFn: TerrainHeightFn = (lat, lon) =>
    sampleProceduralTerrainElevation(lat, lon, GLOBAL_AIRPORTS);
  private proceduralTerrainEnabled: boolean = true;

  // Smoothed actuator & turbine states (for realistic response & non-twitchy controls)
  private smoothedPitch: number = 0;
  private smoothedRoll: number = 0;
  private smoothedYaw: number = 0;
  private smoothedThrottle: number = 0.65;
  private angularPitchRate: number = 0;
  private angularRollRate: number = 0;
  private angularYawRate: number = 0;
  private airborneSeconds: number = 2.0;
  private touchdownSeq: number = 0;
  private lastTouchdownEvent: { vsiFpm: number; grade: 'BUTTER' | 'GOOD' | 'HARD'; id: number } | null = null;
  public levelingActive: boolean = false;

  private aircraft: AircraftConfig;
  private upgrades: AircraftUpgradeLevel;

  constructor(aircraft: AircraftConfig, upgrades: AircraftUpgradeLevel) {
    this.aircraft = aircraft;
    this.upgrades = upgrades;
    const startPos = latLonToVector3(25.0797, 121.2342, 3800 + MIN_ALTITUDE);
    const startNormal = startPos.clone().normalize();
    this.position = startPos;
    this.lastGroundNormal.copy(startNormal);
    this.rotation = this.buildHeadingQuaternion(startNormal, 53, 0);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.rotation);
    this.velocity = fwd.multiplyScalar(220);
    this.altitude = 3800 + MIN_ALTITUDE;
    this.applyUpgrades();
  }

  public get quaternion(): THREE.Quaternion {
    return this.rotation;
  }

  public setTerrainHeightFn(fn: TerrainHeightFn) {
    this.terrainHeightFn = fn;
  }

  public setProceduralTerrainEnabled(enabled: boolean) {
    this.proceduralTerrainEnabled = enabled;
  }

  private sampleTerrainSurface(
    latDeg: number,
    lonDeg: number,
    earthUp: THREE.Vector3,
    outNormal: THREE.Vector3
  ): { elevationMeters: number; slopeCos: number; targetCenterAlt: number } {
    if (!this.proceduralTerrainEnabled) {
      outNormal.copy(earthUp);
      return {
        elevationMeters: 0,
        slopeCos: 1,
        targetCenterAlt: MIN_ALTITUDE,
      };
    }

    const elev = this.terrainHeightFn(latDeg, lonDeg);
    _tNorth.copy(_tNorthPole).addScaledVector(earthUp, -_tNorthPole.dot(earthUp));
    if (_tNorth.lengthSq() < 1e-6) {
      _tNorth.set(0, 0, -1);
    } else {
      _tNorth.normalize();
    }
    _tEast.crossVectors(_tNorth, earthUp).normalize();

    // 5.5m footprint matches fighter landing-gear wheelbase, filtering micro-kinks
    const stepMeters = 5.5;
    const cosLat = Math.max(0.2, Math.cos(latDeg * THREE.MathUtils.DEG2RAD));
    const dLat = stepMeters / 111320;
    const dLon = stepMeters / (111320 * cosLat);

    const hN = this.terrainHeightFn(latDeg + dLat, lonDeg);
    const hS = this.terrainHeightFn(latDeg - dLat, lonDeg);
    const hE = this.terrainHeightFn(latDeg, lonDeg + dLon);
    const hW = this.terrainHeightFn(latDeg, lonDeg - dLon);

    const dhNorth = (hN - hS) / (2 * stepMeters);
    const dhEast = (hE - hW) / (2 * stepMeters);

    outNormal
      .copy(earthUp)
      .addScaledVector(_tEast, -dhEast)
      .addScaledVector(_tNorth, -dhNorth)
      .normalize();

    const slopeCos = Math.max(0.45, outNormal.dot(earthUp));
    const targetCenterAlt = elev + MIN_ALTITUDE / slopeCos;
    return {
      elevationMeters: elev,
      slopeCos,
      targetCenterAlt,
    };
  }

  // Place aircraft directly flush on terrain (including hillsides/slopes) facing headingDeg
  public placeOnGroundAt(latDeg: number, lonDeg: number, headingDeg: number, throttle: number = 0) {
    const seaPos = latLonToVector3(latDeg, lonDeg, 0);
    const earthUp = seaPos.clone().normalize();
    const slopeNormal = new THREE.Vector3();
    const { elevationMeters, targetCenterAlt } = this.sampleTerrainSurface(latDeg, lonDeg, earthUp, slopeNormal);

    this.position.copy(earthUp).multiplyScalar(EARTH_RADIUS + targetCenterAlt);
    this.rotation.copy(this.buildHeadingQuaternion(slopeNormal, headingDeg, 0));
    this.velocity.set(0, 0, 0);
    this.speedKmh = 0;
    this.altitude = targetCenterAlt;
    this.lastGroundElevation = elevationMeters;
    this.lastGroundNormal.copy(slopeNormal);
    this.gearDown = true;
    this.gearDeployProgress = 1.0;
    this.flapsLevel = 1;
    this.isOnGround = true;
    this.airborneSeconds = 0;
    this.lastTouchdownEvent = null;
    this.isStalled = false;
    this.angularPitchRate = 0;
    this.angularRollRate = 0;
    this.angularYawRate = 0;
    this.smoothedPitch = 0;
    this.smoothedRoll = 0;
    this.smoothedYaw = 0;
    this.smoothedThrottle = throttle;
  }

  // Slerp aircraft quaternion smoothly toward lastGroundNormal so wings & fuselage stay parallel to runway/slope
  public alignToGroundNormal(dt: number, speedMs: number): void {
    if (!this.isOnGround) return;

    const clampedDt = Math.max(0.001, Math.min(dt, 0.05));
    const groundNormal = _tPostNormal.copy(this.lastGroundNormal);
    if (groundNormal.lengthSq() < 1e-6) {
      groundNormal.copy(this.position).normalize();
    } else {
      groundNormal.normalize();
    }

    _vForward.set(0, 0, -1).applyQuaternion(this.rotation);
    _tSlopeFwd.copy(_vForward).addScaledVector(groundNormal, -_vForward.dot(groundNormal));
    if (_tSlopeFwd.lengthSq() < 1e-6) {
      _tSlopeFwd.set(0, 0, -1).addScaledVector(groundNormal, -groundNormal.z);
    }
    _tSlopeFwd.normalize();
    _tSlopeRight.crossVectors(_tSlopeFwd, groundNormal).normalize();

    const relPitchAngle = Math.max(
      0,
      Math.min(0.21, Math.asin(Math.max(-1, Math.min(1, _vForward.dot(groundNormal)))))
    );

    // Gravity settles nose gear parallel onto slope below rotation speed or when stick is released/braking
    const rotationAuth = THREE.MathUtils.clamp((speedMs - 52) / 32, 0, 1);
    const activeRotatePitch =
      Math.max(0, this.smoothedPitch) * 0.21 * rotationAuth * (this.wheelBrakes ? 0.15 : 1.0);
    const settleRate = this.wheelBrakes || speedMs < 52 ? 4.0 : 2.3;
    const settledPitchAngle = THREE.MathUtils.lerp(
      relPitchAngle,
      activeRotatePitch,
      1 - Math.exp(-clampedDt * settleRate)
    );

    _tNegFwd.copy(_tSlopeFwd).negate();
    _mat4.makeBasis(_tSlopeRight, groundNormal, _tNegFwd);
    _qGround.setFromRotationMatrix(_mat4);
    if (settledPitchAngle > 0.001) {
      _qGround.multiply(_qRot.setFromAxisAngle(_axisLocalX, settledPitchAngle));
    }

    // Adaptive oleo-suspension Slerp: soft over micro-bumps to eliminate jitter, responsive on true slopes
    const angleErrorRad = this.rotation.angleTo(_qGround);
    const slerpRate = THREE.MathUtils.lerp(11.0, 15.0, THREE.MathUtils.clamp(angleErrorRad / 0.25, 0, 1));
    const alignAlpha = THREE.MathUtils.clamp(1 - Math.exp(-clampedDt * slerpRate), 0.04, 0.55);
    this.rotation.slerp(_qGround, alignAlpha);
    this.rotation.normalize();

    if (settledPitchAngle < relPitchAngle) {
      this.angularPitchRate *= Math.exp(-clampedDt * 8);
    }
  }

  public setAircraft(aircraft: AircraftConfig, upgrades: AircraftUpgradeLevel) {
    this.aircraft = aircraft;
    this.upgrades = upgrades;
    this.applyUpgrades();
  }

  private applyUpgrades() {
    this.maxHealth = this.aircraft.baseStats.durability * (1 + this.upgrades.durability * 0.2);
    this.health = this.maxHealth;
    this.missilesLeft = this.aircraft.baseStats.missileCount + this.upgrades.weapons * 2;
  }

  // Helper: compute orthonormal tangent orientation aligned to magnetic heading at surface normal
  public buildHeadingQuaternion(normal: THREE.Vector3, headingDeg: number, glidePitchRad: number = 0): THREE.Quaternion {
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
    const q = new THREE.Quaternion().setFromRotationMatrix(m);
    if (glidePitchRad !== 0) {
      const qGlide = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), glidePitchRad);
      q.multiply(qGlide);
    }
    return q.normalize();
  }

  // GeoFS: Spawn aligned on Airport Runway start threshold ready for takeoff
  public spawnAtAirportRunway(airport: AirportInfo) {
    const aptCenter = latLonToVector3(airport.lat, airport.lon, MIN_ALTITUDE);
    const normal = aptCenter.clone().normalize();
    const qAligned = this.buildHeadingQuaternion(normal, airport.runwayHeadingDeg, 0);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(qAligned);

    const startOffset = -airport.runwayLengthMeters * 0.42;
    const startPos = aptCenter.clone().addScaledVector(fwd, startOffset);
    const startNormal = startPos.clone().normalize();
    this.position.copy(startNormal).multiplyScalar(EARTH_RADIUS + MIN_ALTITUDE);
    this.rotation.copy(this.buildHeadingQuaternion(startNormal, airport.runwayHeadingDeg, 0));
    this.lastGroundElevation = 0;
    this.lastGroundNormal.copy(startNormal);

    this.velocity.set(0, 0, 0);
    this.speedKmh = 0;
    this.altitude = MIN_ALTITUDE;
    this.gearDown = true;
    this.gearDeployProgress = 1.0;
    this.flapsLevel = 1;
    this.wheelBrakes = false;
    this.isOnGround = true;
    this.airborneSeconds = 0;
    this.lastTouchdownEvent = null;
    this.isStalled = false;
    this.angularPitchRate = 0;
    this.angularRollRate = 0;
    this.angularYawRate = 0;
    this.smoothedPitch = 0;
    this.smoothedRoll = 0;
    this.smoothedYaw = 0;
  }

  // GeoFS: Spawn on 5 Nautical Miles (9,260m) Final Approach to Runway on 3 deg ILS Glideslope
  public spawnAtAirportApproach(airport: AirportInfo) {
    const aptCenter = latLonToVector3(airport.lat, airport.lon, MIN_ALTITUDE);
    const aptNormal = aptCenter.clone().normalize();
    const qAligned = this.buildHeadingQuaternion(aptNormal, airport.runwayHeadingDeg, 0);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(qAligned);

    const approachDist = 9260;
    const approachAlt = MIN_ALTITUDE + 485;
    const rawApproach = aptCenter.clone().addScaledVector(fwd, -approachDist);
    const approachNormal = rawApproach.clone().normalize();
    this.position.copy(approachNormal).multiplyScalar(EARTH_RADIUS + approachAlt);

    this.rotation.copy(this.buildHeadingQuaternion(approachNormal, airport.runwayHeadingDeg, -0.052));

    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.rotation);
    const approachSpeedMs = 82; // ~160 knots stable final approach speed
    this.velocity.copy(forward).multiplyScalar(approachSpeedMs);
    this.speedKmh = approachSpeedMs * 3.6;
    this.altitude = approachAlt;
    this.gearDown = true;
    this.gearDeployProgress = 1.0;
    this.flapsLevel = 2;
    this.wheelBrakes = false;
    this.isOnGround = false;
    this.airborneSeconds = 3.0;
    this.lastTouchdownEvent = null;
    this.isStalled = false;
    this.angularPitchRate = 0;
    this.angularRollRate = 0;
    this.angularYawRate = 0;
  }

  public toggleGear(): boolean {
    this.gearDown = !this.gearDown;
    return this.gearDown;
  }

  public setFlaps(level: number) {
    this.flapsLevel = Math.max(0, Math.min(3, level));
  }

  public setBrakes(brakes: boolean) {
    this.wheelBrakes = brakes;
  }

  public triggerLevelWings() {
    if (!this.isOnGround) {
      this.levelingActive = true;
    }
  }

  public update(dt: number, rawInputs: FlightInputs, autopilot?: AutopilotState): FlightState {
    const clampedDt = Math.max(0.001, Math.min(dt, 0.05));
    const sasEnabled = rawInputs.sasEnabled !== false; // Fly-by-wire SAS ON by default
    const sensitivity = rawInputs.sensitivity || 'soft';

    // 0. Shape stick inputs with GeoFS deadzone + cubic expo, unless autopilot drives directly
    let pitchCmd = shapeStickInput(rawInputs.pitch, sensitivity);
    let rollCmd = shapeStickInput(rawInputs.roll, sensitivity);
    let yawCmd = shapeStickInput(rawInputs.yaw, sensitivity, 0.05);
    let throttleCmd = Math.max(0, Math.min(1, rawInputs.throttle));

    if (autopilot?.enabled) {
      const apOut = this.applyAutopilotGuidance(
        { ...rawInputs, pitch: pitchCmd, roll: rollCmd, yaw: yawCmd, throttle: throttleCmd },
        autopilot,
        clampedDt
      );
      pitchCmd = apOut.pitch;
      rollCmd = apOut.roll;
      yawCmd = apOut.yaw;
      throttleCmd = apOut.throttle;
    }

    const pitchTrim = Math.max(-0.35, Math.min(0.35, rawInputs.pitchTrim ?? 0));

    // Smooth actuator lag (prevents sudden jerks on tap or touch)
    const stickAlpha = 1 - Math.exp(-clampedDt / 0.14);
    const engineAlpha = 1 - Math.exp(-clampedDt / 0.22);
    this.smoothedPitch += (pitchCmd - this.smoothedPitch) * stickAlpha;
    this.smoothedRoll += (rollCmd - this.smoothedRoll) * stickAlpha;
    this.smoothedYaw += (yawCmd - this.smoothedYaw) * stickAlpha;
    this.smoothedThrottle += (throttleCmd - this.smoothedThrottle) * engineAlpha;

    const engineMult = 1.0 + this.upgrades.engine * 0.14;
    const aeroMult = 1.0 + this.upgrades.aerodynamics * 0.12;
    const durMult = 1.0 + this.upgrades.durability * 0.15;

    // 1. Spherical Earth + 3D Sloped Terrain Height & ISA Atmosphere
    const distFromCenter = this.position.length();
    const earthUp = _vPos.copy(this.position).normalize();
    const exactCoords = extractExactLatLon(earthUp);
    const groundSample = this.sampleTerrainSurface(
      exactCoords.latDeg,
      exactCoords.lonDeg,
      earthUp,
      _tNormal
    );
    this.lastGroundElevation = groundSample.elevationMeters;
    if (!this.isOnGround) {
      this.lastGroundNormal.copy(_tNormal);
    }

    const groundSurfaceAlt = groundSample.targetCenterAlt;
    this.altitude = Math.max(groundSurfaceAlt, distFromCenter - EARTH_RADIUS);
    const aglMeters = Math.max(0, distFromCenter - EARTH_RADIUS - groundSurfaceAlt);
    const mslMeters = Math.max(0, groundSample.elevationMeters + aglMeters);
    const atm = computeAtmosphere(mslMeters);

    // 2. Local Aircraft Axes
    _mat4.makeRotationFromQuaternion(this.rotation);
    _vForward.set(0, 0, -1).applyQuaternion(this.rotation).normalize();
    _vUp.set(0, 1, 0).applyQuaternion(this.rotation).normalize();
    _vRight.set(1, 0, 0).applyQuaternion(this.rotation).normalize();

    // Animate landing gear deployment smoothly (~1.2 seconds full cycle)
    const gearTarget = this.gearDown ? 1.0 : 0.0;
    if (this.gearDeployProgress < gearTarget) {
      this.gearDeployProgress = Math.min(1.0, this.gearDeployProgress + clampedDt / 1.2);
    } else if (this.gearDeployProgress > gearTarget) {
      this.gearDeployProgress = Math.max(0.0, this.gearDeployProgress - clampedDt / 1.2);
    }

    // 3. Sloped Terrain Touchdown, Oleo Suspension & Tire Cornering / Rolling / Braking Physics
    const wasOnGround = this.isOnGround;
    let preContactNormalVel = 0;
    const contactBand = this.isOnGround ? 0.35 : 0.16;
    if (distFromCenter <= EARTH_RADIUS + groundSurfaceAlt + contactBand) {
      const normalVelocity = this.velocity.dot(_tNormal);
      preContactNormalVel = normalVelocity;

      if (normalVelocity < 0) {
        if (this.gearDown && Math.abs(normalVelocity) < 11.5) {
          this.isOnGround = true;
          this.velocity.addScaledVector(_tNormal, -normalVelocity);
        } else {
          this.isOnGround = true;
          this.health -= (Math.abs(normalVelocity) * 2.5) / durMult;
          this.velocity.addScaledVector(_tNormal, -normalVelocity * 0.72);
        }
      } else {
        this.isOnGround = normalVelocity < 2.2;
      }

      if (this.isOnGround) {
        if (distFromCenter < EARTH_RADIUS + groundSurfaceAlt || normalVelocity <= 0.25) {
          this.position.copy(earthUp).multiplyScalar(EARTH_RADIUS + groundSurfaceAlt);
          this.altitude = groundSurfaceAlt;
        }

        if (!wasOnGround && this.airborneSeconds >= 1.5 && this.gearDown) {
          const vsiFpm = Math.round(preContactNormalVel * 196.85);
          const absFpm = Math.abs(vsiFpm);
          const grade: 'BUTTER' | 'GOOD' | 'HARD' =
            absFpm <= 220 ? 'BUTTER' : absFpm <= 550 ? 'GOOD' : 'HARD';
          this.lastTouchdownEvent = { vsiFpm, grade, id: ++this.touchdownSeq };
        }
        this.airborneSeconds = 0;

        // Project velocity strictly tangent to the local terrain slope normal
        const vNormRes = this.velocity.dot(_tNormal);
        if (vNormRes < 0) {
          this.velocity.addScaledVector(_tNormal, -vNormRes);
        }

        // Decompose ground velocity into longitudinal (wheel track) & lateral (tire cornering grip)
        _tSlopeFwd.copy(_vForward).addScaledVector(_tNormal, -_vForward.dot(_tNormal));
        if (_tSlopeFwd.lengthSq() < 1e-6) {
          _tSlopeFwd.set(0, 0, -1).addScaledVector(_tNormal, -_tNormal.z);
        }
        _tSlopeFwd.normalize();
        _tSlopeRight.crossVectors(_tSlopeFwd, _tNormal).normalize();

        let vLong = this.velocity.dot(_tSlopeFwd);
        let vLat = this.velocity.dot(_tSlopeRight);

        // High-grip tire cornering prevents sideways cross-slope ice-sliding
        const latGripRate = this.wheelBrakes ? 18.0 : 11.0;
        vLat *= Math.exp(-latGripRate * clampedDt);

        // Realistic linear tarmac/grass rolling & anti-skid brake deceleration
        const absLong = Math.abs(vLong);
        if (absLong > 0.001) {
          const decelRate = this.wheelBrakes
            ? 5.2 + 0.012 * absLong
            : 0.24 + 0.008 * absLong;
          const nextAbsLong = Math.max(0, absLong - decelRate * clampedDt);
          if (nextAbsLong < 0.14 && this.wheelBrakes && throttleCmd < 0.1) {
            vLong = 0;
            vLat = 0;
          } else {
            vLong = Math.sign(vLong) * nextAbsLong;
          }
        }
        this.velocity.copy(_tSlopeFwd).multiplyScalar(vLong).addScaledVector(_tSlopeRight, vLat);
      }
    } else {
      this.isOnGround = false;
      this.airborneSeconds += clampedDt;
    }

    // 4. Airspeed (TAS, IAS, Mach) & Relative Airflow Angles (AoA, Sideslip Beta)
    const speed = this.velocity.length(); // TAS m/s
    this.speedKmh = speed * 3.6;
    const speedKnots = this.speedKmh * 0.539957;
    const sqrtSigma = Math.sqrt(atm.densityRatio);
    const iasMs = speed * sqrtSigma;
    const iasKnots = iasMs * 3.6 * 0.539957;
    const mach = speed / atm.speedOfSoundMs;

    let justSonicBoom = false;
    if (mach >= 1.0 && !this.hadSonicBoom) {
      this.hadSonicBoom = true;
      justSonicBoom = true;
    } else if (mach < 0.95) {
      this.hadSonicBoom = false;
    }

    const vFwd = this.velocity.dot(_vForward);
    const vUp = this.velocity.dot(_vUp);
    const vRight = this.velocity.dot(_vRight);

    // True Angle of Attack (positive when nose is pitched above velocity vector)
    const rawAoaRad = speed > 5 ? Math.atan2(-vUp, Math.max(1, vFwd)) : 0;
    const betaRad = speed > 5 ? Math.atan2(vRight, Math.max(1, vFwd)) : 0;
    this.aoaDeg = THREE.MathUtils.clamp(rawAoaRad * THREE.MathUtils.RAD2DEG, -45, 45);

    // 5. Stall Physics: depends on BOTH IAS (dynamic pressure) and critical AoA (Arcade mode widens safety envelope)
    const isArcade = rawInputs.difficulty === 'arcade';
    const flapsStallFactor = (1.0 + this.flapsLevel * 0.16) * (isArcade ? 1.28 : 1.0);
    const criticalAoaDeg = (isArcade ? 26.0 : 18.0) + this.flapsLevel * 1.5;
    const minFlightIasMs =
      this.aircraft.baseStats.stallSpeed / (1 + this.upgrades.aerodynamics * 0.08) / flapsStallFactor / 3.6;

    const iasStalled = iasMs < minFlightIasMs && aglMeters > 12 && !this.isOnGround;
    const aoaStalled = Math.abs(this.aoaDeg) > criticalAoaDeg && speed > 25 && !this.isOnGround;
    this.isStalled = iasStalled || aoaStalled;

    // 6. Turbine Thrust Force with Altitude Lapse
    const maxThrustAccel = this.aircraft.baseStats.acceleration * engineMult * 0.72;
    const isAfterburner = this.smoothedThrottle > 0.85;
    const throttleFactor = isAfterburner
      ? 0.85 + (this.smoothedThrottle - 0.85) * 2.6
      : this.smoothedThrottle;
    // Jet engine thrust lapses with air density (with supersonic ram-air partial recovery)
    const ramRecovery = 1.0 + Math.min(0.35, mach * 0.14);
    const engineDensityLapse = Math.max(0.06, Math.pow(atm.densityRatio, 0.72) * ramRecovery);
    const thrustMag = maxThrustAccel * throttleFactor * engineDensityLapse;
    _vThrust.copy(_vForward).multiplyScalar(thrustMag);

    // 7. Aerodynamic Lift Curve (Real q-bar * CL(alpha) + Ground Effect + G-Limiter)
    const gravityAccel = 9.80665;
    const groundEffectBoost = aglMeters < 18 ? 1.0 + (1.0 - aglMeters / 18) * 0.14 : 1.0;

    // Design trim lift coefficient needed to sustain 1G at cruise IAS (~180 m/s)
    const refCruiseMs = 155;
    const qBar = 0.5 * atm.densityKgM3 * speed * speed;
    const qRef = 0.5 * SEA_LEVEL_DENSITY * refCruiseMs * refCruiseMs;
    const qRatio = qBar / qRef;

    // Base CL from AoA + camber + flaps + gentle elevator direct lift
    const aoaCl = THREE.MathUtils.clamp(rawAoaRad * 4.2, -1.1, 1.35);
    const baseTrimCl = 0.38 * this.aircraft.baseStats.liftCoeff;
    const flapsCl = this.flapsLevel * 0.24;
    let totalCl = baseTrimCl + aoaCl * this.aircraft.baseStats.liftCoeff + flapsCl;

    // Soft post-stall lift drop-off beyond critical AoA
    if (Math.abs(this.aoaDeg) > criticalAoaDeg) {
      const excessDeg = Math.abs(this.aoaDeg) - criticalAoaDeg;
      const stallRetention = Math.max(0.32, 1.0 - excessDeg * 0.045);
      totalCl *= stallRetention;
    }

    // Smoothly blend in 1G trim assist when SAS is active at normal cruise speed so level flight feels natural
    let liftMag = gravityAccel * (totalCl / Math.max(0.25, baseTrimCl)) * qRatio * groundEffectBoost;
    if (sasEnabled && !this.isStalled && !this.isOnGround && Math.abs(this.smoothedPitch) < 0.08 && iasMs > minFlightIasMs * 1.15) {
      // Gentle Fly-by-Wire 1G trim authority matching GeoFS stable hands-off cruising
      const upAlign = Math.max(0, _vUp.dot(earthUp));
      const trimTargetLift = gravityAccel * upAlign;
      liftMag = THREE.MathUtils.lerp(liftMag, trimTargetLift, 0.45);
    }

    // Structural 9.0G fly-by-wire limiter
    const maxStructuralG = 9.0 * aeroMult;
    liftMag = THREE.MathUtils.clamp(liftMag, -3.5 * gravityAccel, maxStructuralG * gravityAccel);

    if (this.isOnGround && this.smoothedPitch <= 0.02) {
      liftMag = Math.min(liftMag, gravityAccel * 0.9);
    }

    _vLift.copy(_vUp).multiplyScalar(liftMag);

    // 8. Aerodynamic Drag Polar: Parasitic + Induced (CL^2) + Transonic Wave + Gear/Flaps/Brake
    const targetMaxSpeedMs = (this.aircraft.baseStats.maxSpeed / 3.6) * engineMult;
    // Calibrate CD0 factor so sea-level full-AB thrust balances parasitic drag near targetMaxSpeedMs
    const cd0Factor = (2.0 * maxThrustAccel * 1.24) / (SEA_LEVEL_DENSITY * targetMaxSpeedMs * targetMaxSpeedMs);

    // Downward flight / dive ratio (0 = level/climb, 1 = vertical dive)
    const diveSin = speed > 1 && !this.isOnGround ? Math.max(0, -this.velocity.dot(earthUp) / speed) : 0;

    // Transonic wave drag peak around Mach 0.95 - 1.20
    const transonicDelta = mach - 1.03;
    const waveDrag = Math.exp(-(transonicDelta * transonicDelta) / 0.018) * cd0Factor * 0.42;

    // Induced drag proportional to load factor^2 (turns & high AoA bleed speed naturally!)
    const loadFactor = liftMag / gravityAccel;
    const inducedFactor = (loadFactor * loadFactor) * 0.000018 * (this.isStalled ? 4.5 : 1.0) / aeroMult;

    const brakeDrag = rawInputs.airbrake ? 0.0024 : 0;
    const gearDrag = this.gearDown ? 0.00048 : 0;
    const flapsDrag = this.flapsLevel * 0.00032;

    // Clean unloaded dive cuts parasitic/wave drag resistance noticeably unless airbrake is deployed
    const diveDragRelief = rawInputs.airbrake ? 1.0 : 1.0 - 0.36 * diveSin;

    const totalDragArea =
      (cd0Factor + waveDrag) * qBar * diveDragRelief +
      (inducedFactor + brakeDrag + gearDrag + flapsDrag) * 0.5 * atm.densityKgM3 * speed * speed;

    if (speed > 0.01) {
      _vDrag.copy(this.velocity).normalize().multiplyScalar(-totalDragArea);
    } else {
      _vDrag.set(0, 0, 0);
    }

    // 9. Lateral Keel / Weathercock Restoring Force (eliminates arcade slide while preserving slip realism)
    const sideSlipForce = -vRight * Math.min(2.8, 0.95 * sqrtSigma * (this.isOnGround ? 3.0 : 1.0));
    _vSideForce.copy(_vRight).multiplyScalar(sideSlipForce);

    // 10. Spherical Gravity + Responsive Dive Potential-to-Kinetic Energy Acceleration
    _vGravity.copy(earthUp).multiplyScalar(-gravityAccel);
    if (diveSin > 0.02 && !rawInputs.airbrake && speed > 5) {
      // Unloaded dive gravity energy assist so nosing down delivers crisp, immediate speed buildup
      const diveBoost = gravityAccel * 1.18 * diveSin;
      _vGravity.addScaledVector(_vForward, diveBoost);
    }

    // 11. Integrate Velocity & Position (preserving tangential downslope gravity & static brake hold)
    _vTotalAccel.copy(_vThrust).add(_vDrag).add(_vLift).add(_vSideForce).add(_vGravity);
    if (this.isOnGround) {
      const accelIntoSlope = _vTotalAccel.dot(_tNormal);
      if (accelIntoSlope < 0) {
        // Normal reaction from sloped ground balances weight; downslope tangential gravity component stays!
        _vTotalAccel.addScaledVector(_tNormal, -accelIntoSlope);
      }

      // Static wheel brake hold prevents slow creep on slopes up to ~40 deg when idle & braked
      if (this.wheelBrakes && throttleCmd < 0.12 && this.velocity.lengthSq() < 0.12) {
        const normalPart = _vTotalAccel.dot(_tNormal);
        _tAccelTan.copy(_vTotalAccel).addScaledVector(_tNormal, -normalPart);
        const maxStaticFriction = 0.85 * gravityAccel * groundSample.slopeCos;
        if (_tAccelTan.length() <= maxStaticFriction) {
          _vTotalAccel.addScaledVector(_tAccelTan, -1);
          this.velocity.set(0, 0, 0);
        }
      }
    }
    this.velocity.addScaledVector(_vTotalAccel, clampedDt);

    // Keep AoA physically bounded while preserving kinetic energy during airborne flight
    if (!this.isOnGround && speed > 4.0) {
      const fwdComp = this.velocity.dot(_vForward);
      const upComp = this.velocity.dot(_vUp);
      if (fwdComp > 0 && Math.abs(upComp) > 0.01) {
        const preSpeed = this.velocity.length();
        const weathercockStrength = Math.min(0.45, 0.85 * Math.min(1, qRatio) * clampedDt * 8);
        this.velocity.addScaledVector(_vUp, -upComp * weathercockStrength * 0.32);
        const postSpeed = this.velocity.length();
        if (postSpeed > 0.1) {
          this.velocity.multiplyScalar(preSpeed / postSpeed);
        }
      }
    }

    this.position.addScaledVector(this.velocity, clampedDt);

    // Post-integration terrain normal clamp: wheels stay flush on hills/valleys/runways without sinking or creeping
    const postUp = _vPostUp.copy(this.position).normalize();
    const postCoords = extractExactLatLon(postUp);
    const postSample = this.sampleTerrainSurface(
      postCoords.latDeg,
      postCoords.lonDeg,
      postUp,
      _tPostNormal
    );
    const postTargetAlt = postSample.targetCenterAlt;
    const postNormalVel = this.velocity.dot(_tPostNormal);
    const postDist = this.position.length();

    this.lastGroundElevation = postSample.elevationMeters;
    if (wasOnGround && this.isOnGround && this.lastGroundNormal.lengthSq() > 1e-6) {
      // Smoothly filter ground normal while rolling over uneven terrain to eliminate high-frequency jitter
      const normalSmoothAlpha = THREE.MathUtils.clamp(1 - Math.exp(-clampedDt * 9.0), 0.04, 0.42);
      this.lastGroundNormal.lerp(_tPostNormal, normalSmoothAlpha).normalize();
    } else {
      this.lastGroundNormal.copy(_tPostNormal);
    }

    const liftingOff = liftMag > gravityAccel * 0.92 && speed > 45 && postNormalVel > 0.6;
    if (this.isOnGround) {
      if (postNormalVel < 0 || (!liftingOff && postNormalVel > 0)) {
        this.velocity.addScaledVector(_tPostNormal, -postNormalVel);
      }
      if (!liftingOff && postDist <= EARTH_RADIUS + postTargetAlt + 1.1) {
        this.position.copy(postUp).multiplyScalar(EARTH_RADIUS + postTargetAlt);
        this.altitude = postTargetAlt;
      }
    } else if (postDist < EARTH_RADIUS + postTargetAlt) {
      this.position.copy(postUp).multiplyScalar(EARTH_RADIUS + postTargetAlt);
      this.altitude = postTargetAlt;
      if (postNormalVel < 0) {
        this.velocity.addScaledVector(_tPostNormal, -postNormalVel);
      }
    }

    // 12. GeoFS-Calibrated Angular Dynamics (Smooth rates + Q-bar authority + RCS floor near 100 km)
    const qAuthority = Math.max(0.16, THREE.MathUtils.clamp(iasMs / 58.0, 0.05, 1.0));
    const highSpeedStiffening = 1.0 / (1.0 + Math.max(0, mach - 0.85) * 0.55);
    const groundSteering = this.isOnGround && speed > 2.5 ? THREE.MathUtils.clamp(speed / 30.0, 0.15, 0.85) : 0;

    // GeoFS-calibrated comfortable angular rates (never twitchy!)
    const maxPitchRate = this.aircraft.baseStats.turnRate * 0.72 * aeroMult * THREE.MathUtils.DEG2RAD * qAuthority * highSpeedStiffening;
    const maxRollRate = this.aircraft.baseStats.rollRate * 0.62 * aeroMult * THREE.MathUtils.DEG2RAD * qAuthority * highSpeedStiffening;
    const maxYawRate = this.aircraft.baseStats.turnRate * 0.42 * THREE.MathUtils.DEG2RAD * Math.max(qAuthority, groundSteering);

    let desiredPitchRate = (this.smoothedPitch + pitchTrim) * maxPitchRate;
    let desiredRollRate = -this.smoothedRoll * maxRollRate;
    // Subtle coordinated-turn yaw when banking + explicit rudder input
    const bankSin = _vRight.dot(earthUp);
    const coordYaw = sasEnabled && !this.isOnGround ? bankSin * 0.075 * qAuthority : 0;
    const desiredYawRate = -this.smoothedYaw * maxYawRate + coordYaw;

    // Measure ground pitch relative to smoothed slope normal so downhill nose-down attitude isn't locked horizontal
    const curGroundPitchRad = Math.asin(Math.max(-1, Math.min(1, _vForward.dot(this.lastGroundNormal))));
    if (this.isOnGround) {
      // Grounded gear resists independent wing roll so roll commands cannot fight ground Slerp alignment
      desiredRollRate = 0;
      if (desiredPitchRate < 0 && curGroundPitchRad <= 0.003) {
        desiredPitchRate = 0;
      }
      if (desiredPitchRate > 0 && (speed < 50 || curGroundPitchRad >= 0.21)) {
        desiredPitchRate = 0;
      }
    }

    if (this.isStalled) {
      desiredPitchRate -= 0.22;
      desiredRollRate += Math.sin(performance.now() * 0.004) * 0.28;
    }

    // First-order rotational inertia damping (aircraft doesn't snap instantaneously)
    const rotDamping = 1 - Math.exp(-clampedDt / (sasEnabled ? 0.09 : 0.16));
    this.angularPitchRate += (desiredPitchRate - this.angularPitchRate) * rotDamping;
    this.angularRollRate += (desiredRollRate - this.angularRollRate) * rotDamping;
    this.angularYawRate += (desiredYawRate - this.angularYawRate) * rotDamping;

    if (this.isOnGround) {
      this.angularRollRate *= Math.exp(-clampedDt * 12);
      if (curGroundPitchRad <= 0.003 && this.angularPitchRate < 0) {
        this.angularPitchRate = 0;
      }
    }

    const pitchDelta = this.angularPitchRate * clampedDt;
    const rollDelta = this.angularRollRate * clampedDt;
    const yawDelta = this.angularYawRate * clampedDt;

    this.rotation.multiply(_qRot.setFromAxisAngle(_axisLocalX, pitchDelta));
    this.rotation.multiply(_qRot.setFromAxisAngle(_axisLocalZ, rollDelta));
    this.rotation.multiply(_qRot.setFromAxisAngle(_axisLocalY, yawDelta));
    this.rotation.normalize();

    // Gentle auto-level tendency only when SAS is on and bank is very small (< 8 deg) and stick is centered
    if (sasEnabled && !this.isOnGround && !this.levelingActive && Math.abs(this.smoothedRoll) < 0.02 && Math.abs(bankSin) < 0.14) {
      this.rotation.multiply(_qRot.setFromAxisAngle(_axisLocalZ, bankSin * 0.35 * clampedDt));
      this.rotation.normalize();
    }

    // Smooth gradual wings/horizon leveling triggered by Level Wings button (~46 deg/s calm recovery)
    if (this.levelingActive) {
      if (this.isOnGround || Math.abs(rawInputs.pitch) > 0.15 || Math.abs(rawInputs.roll) > 0.15) {
        this.levelingActive = false;
      } else {
        const curForward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.rotation);
        const fwdHoriz = curForward.sub(earthUp.clone().multiplyScalar(curForward.dot(earthUp)));
        if (fwdHoriz.lengthSq() < 1e-6) fwdHoriz.set(0, 0, -1);
        else fwdHoriz.normalize();
        const rightHoriz = fwdHoriz.clone().cross(earthUp).normalize();
        const levelMat = new THREE.Matrix4().makeBasis(rightHoriz, earthUp, fwdHoriz.clone().negate());
        const qLevelTarget = new THREE.Quaternion().setFromRotationMatrix(levelMat).normalize();

        const angleRemaining = this.rotation.angleTo(qLevelTarget);
        const maxStepRad = 0.8 * clampedDt;
        const stepT = angleRemaining > 0.001 ? Math.min(1, maxStepRad / Math.max(angleRemaining, 0.22)) : 1;
        this.rotation.slerp(qLevelTarget, stepT);
        this.rotation.normalize();

        const damp = Math.exp(-clampedDt * 5.0);
        this.angularPitchRate *= damp;
        this.angularRollRate *= damp;
        this.angularYawRate *= damp;

        if (this.rotation.angleTo(qLevelTarget) < 0.008) {
          this.rotation.copy(qLevelTarget);
          this.levelingActive = false;
        }
      }
    }

    // Conform aircraft quaternion to lastGroundNormal via smooth Slerp while on the ground
    this.alignToGroundNormal(clampedDt, speed);

    // 13. Re-sync Updated Aircraft Axes & True Normal Load Factor
    const finalEarthUp = _vPos.copy(this.position).normalize();
    _vForward.set(0, 0, -1).applyQuaternion(this.rotation).normalize();
    _vUp.set(0, 1, 0).applyQuaternion(this.rotation).normalize();
    _vRight.set(1, 0, 0).applyQuaternion(this.rotation).normalize();
    const finalAglMeters = Math.max(0, this.position.length() - EARTH_RADIUS - postTargetAlt);

    const normalG = Math.abs(liftMag) / gravityAccel;
    const netAccelG = _vTotalAccel.dot(_vUp) / gravityAccel;
    const displayedG = this.isOnGround
      ? 1.0
      : Math.max(-2.5, Math.min(9.5, normalG * 0.8 + (netAccelG + _vUp.dot(finalEarthUp)) * 0.2));
    this.gForce = THREE.MathUtils.lerp(this.gForce, displayedG, 0.18);

    // 14. Flight Instrument Angles & Vertical Speed
    const forwardHorizontal = _vForward.clone().sub(finalEarthUp.clone().multiplyScalar(_vForward.dot(finalEarthUp)));
    if (forwardHorizontal.lengthSq() > 1e-6) forwardHorizontal.normalize();
    const pitchRad = Math.asin(Math.max(-1, Math.min(1, _vForward.dot(finalEarthUp))));
    const pitchDeg = pitchRad * THREE.MathUtils.RAD2DEG;

    const horizonRight = forwardHorizontal.clone().cross(finalEarthUp).normalize();
    const rollRad = Math.atan2(_vRight.dot(finalEarthUp), _vRight.dot(horizonRight));
    const rollDeg = rollRad * THREE.MathUtils.RAD2DEG;

    const northPole = new THREE.Vector3(0, 1, 0);
    const localNorth = northPole.clone().sub(finalEarthUp.clone().multiplyScalar(northPole.dot(finalEarthUp)));
    if (localNorth.lengthSq() > 1e-6) localNorth.normalize();
    const localEast = localNorth.clone().cross(finalEarthUp).normalize();
    const headingRad = Math.atan2(forwardHorizontal.dot(localEast), forwardHorizontal.dot(localNorth));
    let headingDeg = headingRad * THREE.MathUtils.RAD2DEG;
    if (headingDeg < 0) headingDeg += 360;

    const vsiMps = this.velocity.dot(finalEarthUp);
    const vsiFpm = Math.round(vsiMps * 196.85);

    const { latitude, longitude } = vector3ToLatLon(this.position);

    return {
      position: { x: this.position.x, y: this.position.y, z: this.position.z },
      velocity: { x: this.velocity.x, y: this.velocity.y, z: this.velocity.z },
      speedKmh: Math.round(this.speedKmh),
      speedKnots: Math.round(speedKnots),
      iasKnots: Math.round(iasKnots),
      mach: Number(mach.toFixed(2)),
      altitudeMeters: Math.round(finalAglMeters),
      altitudeFeet: Math.round(finalAglMeters * 3.28084),
      vsiFpm,
      aoaDeg: Number(this.aoaDeg.toFixed(1)),
      pitchDeg: Math.round(pitchDeg),
      rollDeg: Math.round(rollDeg),
      headingDeg: Math.round(headingDeg) % 360,
      gForce: Number(this.gForce.toFixed(1)),
      throttle: this.smoothedThrottle,
      isStalled: this.isStalled,
      health: Math.max(0, Math.round(this.health)),
      maxHealth: Math.round(this.maxHealth),
      cannonAmmo: this.cannonAmmo,
      missilesLeft: this.missilesLeft,
      flaresLeft: this.flaresLeft,
      latitude: Number(latitude.toFixed(2)),
      longitude: Number(longitude.toFixed(2)),
      gearDown: this.gearDown,
      gearDeployProgress: Number(this.gearDeployProgress.toFixed(3)),
      flapsLevel: this.flapsLevel,
      wheelBrakes: this.wheelBrakes,
      isOnGround: this.isOnGround,
      justSonicBoom,
      touchdownEvent: this.lastTouchdownEvent,
    };
  }

  // GeoFS Autopilot PID calculations
  private applyAutopilotGuidance(
    inputs: FlightInputs,
    ap: AutopilotState,
    _dt: number
  ): FlightInputs {
    const updated = { ...inputs };

    if (ap.headingHold) {
      const earthUp = _vPos.copy(this.position).normalize();
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.rotation);
      const fwdHoriz = fwd.sub(earthUp.clone().multiplyScalar(fwd.dot(earthUp))).normalize();

      const northPole = new THREE.Vector3(0, 1, 0);
      const localNorth = northPole.clone().sub(earthUp.clone().multiplyScalar(northPole.dot(earthUp))).normalize();
      const localEast = localNorth.clone().cross(earthUp).normalize();
      const curHdg = (Math.atan2(fwdHoriz.dot(localEast), fwdHoriz.dot(localNorth)) * THREE.MathUtils.RAD2DEG + 360) % 360;

      let deltaHdg = ap.targetHeadingDeg - curHdg;
      if (deltaHdg > 180) deltaHdg -= 360;
      if (deltaHdg < -180) deltaHdg += 360;

      updated.roll = Math.max(-0.55, Math.min(0.55, deltaHdg * 0.02));
    }

    if (ap.altitudeHold) {
      const currentAltMeters = Math.max(0, this.altitude - MIN_ALTITUDE);
      const altDelta = ap.targetAltitudeMeters - currentAltMeters;
      updated.pitch = Math.max(-0.4, Math.min(0.4, altDelta * 0.0005));
    }

    if (ap.speedHold) {
      const curKnots = this.speedKmh * 0.539957;
      const speedDelta = ap.targetSpeedKnots - curKnots;
      if (speedDelta > 15) {
        updated.throttle = Math.min(1.0, updated.throttle + 0.02);
      } else if (speedDelta < -15) {
        updated.throttle = Math.max(0.15, updated.throttle - 0.02);
      }
    }

    return updated;
  }

  public resetPositionAboveEquator() {
    const startPos = latLonToVector3(25.0797, 121.2342, 3800 + MIN_ALTITUDE);
    const startNormal = startPos.clone().normalize();
    this.position.copy(startPos);
    this.lastGroundNormal.copy(startNormal);
    this.lastGroundElevation = 0;
    this.rotation.copy(this.buildHeadingQuaternion(startNormal, 53, 0));
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.rotation);
    this.velocity.copy(fwd).multiplyScalar(220);
    this.speedKmh = 792;
    this.health = this.maxHealth;
    this.isStalled = false;
    this.gearDown = false;
    this.gearDeployProgress = 0.0;
    this.flapsLevel = 0;
    this.wheelBrakes = false;
    this.isOnGround = false;
    this.airborneSeconds = 2.0;
    this.lastTouchdownEvent = null;
    this.angularPitchRate = 0;
    this.angularRollRate = 0;
    this.angularYawRate = 0;
    this.levelingActive = false;
  }
}
