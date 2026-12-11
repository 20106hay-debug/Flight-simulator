export interface AirportInfo {
  icao: string;
  name: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  elevationMeters: number;
  runwayHeadingDeg: number;
  runwayLengthMeters: number;
  runwayDesignator: string; // e.g. "05L / 23R"
}

export interface AiTrafficPlane {
  id: string;
  callsign: string;
  aircraftType: string;
  lat: number;
  lon: number;
  altitudeMeters: number;
  headingDeg: number;
  speedKnots: number;
  originIcao: string;
  destIcao: string;
}

export interface AutopilotState {
  enabled: boolean;
  headingHold: boolean;
  targetHeadingDeg: number;
  altitudeHold: boolean;
  targetAltitudeMeters: number;
  speedHold: boolean;
  targetSpeedKnots: number;
  targetMach?: number;
  targetPitchDeg?: number;
  routeActive?: boolean;
  aircraftId?: string;
  category?: 'airliner' | 'fighter' | 'attacker' | 'hypersonic';
  profileLabel?: string;
  strategyBadge?: string;
  maxBankDeg?: number;
  maxClimbPitchDeg?: number;
  maxDescentPitchDeg?: number;
  desiredAirbrake?: boolean;
  desiredReverseThrust?: boolean;
  subPhase?: string;
}

export interface FlightSurfaceControls {
  flapsLevel: number; // 0, 1 (15°), 2 (30°), 3 (45°)
  gearDown: boolean;
  wheelBrakes: boolean;
}

export type FlightPhase =
  | 'IDLE'
  | 'TAKEOFF'
  | 'CLIMB'
  | 'CRUISE'
  | 'DESCENT'
  | 'APPROACH'
  | 'LANDING'
  | 'COMPLETED';

export type BuildingStyle =
  | 'tower'
  | 'supertall'
  | 'podium'
  | 'landmark'
  | 'bridge_pylon';

export type BuildingSource =
  | 'open3dhk_csdi'
  | 'open3dhk_curated'
  | 'osm_3d'
  | 'curated_city_3d'
  | 'procedural_3d'
  | 'ai_generated';

export interface DynamicBuildingSpec {
  id: string;
  name: string;
  lat: number;
  lon: number;
  widthM: number;
  depthM: number;
  heightM: number;
  yawDeg?: number;
  style?: BuildingStyle;
  colorHex?: string;
  source?: BuildingSource;
}

export interface AiRouteWaypoint {
  name: string;
  lat: number;
  lon: number;
  altitudeMeters: number;
  speedKnots: number;
  phase: FlightPhase;
}

export interface AiRouteEndpoint {
  name: string;
  icao?: string;
  lat: number;
  lon: number;
  runwayHeadingDeg?: number;
  elevationMeters?: number;
  isCurrentLocation?: boolean;
}

export interface AiFlightPlan {
  id: string;
  origin: AiRouteEndpoint;
  destination: AiRouteEndpoint;
  waypoints: AiRouteWaypoint[];
  briefing: string;
  aiBuildings: DynamicBuildingSpec[];
  activeWaypointIndex: number;
  phase: FlightPhase;
  statusLabel: string;
}

export interface AiMapOptimization {
  summary: string;
  terrainContrast: number;
  foliageVibrancy: number;
  oceanClarity: number;
  buildings: DynamicBuildingSpec[];
}
