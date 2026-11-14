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
}

export interface FlightSurfaceControls {
  flapsLevel: number; // 0, 1 (15°), 2 (30°), 3 (45°)
  gearDown: boolean;
  wheelBrakes: boolean;
}
