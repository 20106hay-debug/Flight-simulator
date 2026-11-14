export interface AircraftConfig {
  id: string;
  name: string;
  codename: string;
  description: string;
  role: string;
  price: number;
  unlocked: boolean;
  baseStats: {
    maxSpeed: number; // km/h (e.g. 2400)
    acceleration: number; // m/s^2
    turnRate: number; // deg/s
    rollRate: number; // deg/s
    liftCoeff: number;
    stallSpeed: number; // km/h
    durability: number; // HP
    cannonRate: number; // rounds per sec
    missileCount: number;
  };
  paintSchemes: {
    name: string;
    hullColor: string;
    accentColor: string;
    canopyColor: string;
  }[];
}

export interface AircraftUpgradeLevel {
  engine: number; // 0 to 5
  aerodynamics: number; // 0 to 5
  durability: number; // 0 to 5
  weapons: number; // 0 to 5
}

export type CameraViewMode = 'chase' | 'cockpit' | 'orbit' | 'flyby';
export type WeaponMode = 'cannon' | 'aim9' | 'bvr';
export type StickSensitivity = 'soft' | 'standard' | 'sport';

export interface FlightState {
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  speedKmh: number;
  speedKnots: number;
  iasKnots: number;
  mach: number;
  altitudeMeters: number;
  altitudeFeet: number;
  vsiFpm: number;
  aoaDeg: number;
  pitchDeg: number;
  rollDeg: number;
  headingDeg: number;
  gForce: number;
  throttle: number; // 0.0 to 1.0 (afterburner > 0.85)
  isStalled: boolean;
  health: number;
  maxHealth: number;
  cannonAmmo: number;
  missilesLeft: number;
  flaresLeft: number;
  latitude: number;
  longitude: number;
  gearDown: boolean;
  gearDeployProgress: number;
  flapsLevel: number;
  wheelBrakes: boolean;
  isOnGround: boolean;
  justSonicBoom?: boolean;
  touchdownEvent?: { vsiFpm: number; grade: 'BUTTER' | 'GOOD' | 'HARD'; id: number } | null;
}

export interface FlightInputs {
  pitch: number; // -1 to 1
  roll: number; // -1 to 1
  yaw: number; // -1 to 1
  throttle: number; // 0 to 1
  firingCannon: boolean;
  launchMissile: boolean;
  airbrake: boolean;
  pitchTrim?: number; // -0.35 to 0.35
  sasEnabled?: boolean;
  sensitivity?: StickSensitivity;
  difficulty?: 'realistic' | 'arcade';
}

export interface DroneTarget {
  id: number;
  position: { x: number; y: number; z: number };
  health: number;
  maxHealth: number;
  radius: number;
  active: boolean;
}

export interface WaypointRing {
  id: number;
  position: { x: number; y: number; z: number };
  radius: number;
  passed: boolean;
  rotationY: number;
}
