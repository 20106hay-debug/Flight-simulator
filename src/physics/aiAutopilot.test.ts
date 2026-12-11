import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getAutopilotEnvelope,
  computeLeadTurnDistanceMeters,
  computeCrossTrackMeters,
  computeWindCorrectedHeadingDeg,
  computeTopOfDescentMeters,
  buildDeterministicRoutePlan,
  computeAutonomousGuidance,
  evaluateAutopilotManualOverride,
  resolveAutopilotCruiseTarget,
  HIGH_ALT_MACH_SWITCH_METERS,
  AutonomousGuidanceFlightInput,
  offsetPointMeters,
  bearingDegrees,
} from './aiAutopilot';
import { FlightState } from '../types/flight';

function makeFlightState(
  overrides: Partial<FlightState & AutonomousGuidanceFlightInput> = {}
): FlightState & AutonomousGuidanceFlightInput {
  return {
    position: { x: 0, y: 6371000, z: 0 },
    velocity: { x: 0, y: 0, z: -120 },
    speedKmh: 432,
    speedKnots: 233,
    iasKnots: 233,
    mach: 0.35,
    altitudeMeters: 1500,
    altitudeFeet: 4921,
    vsiFpm: 0,
    aoaDeg: 2.5,
    pitchDeg: 2.0,
    rollDeg: 0,
    headingDeg: 53,
    gForce: 1.0,
    throttle: 0.75,
    isStalled: false,
    health: 100,
    maxHealth: 100,
    cannonAmmo: 500,
    missilesLeft: 6,
    flaresLeft: 30,
    latitude: 25.0797,
    longitude: 121.2342,
    gearDown: false,
    gearDeployProgress: 0,
    flapsLevel: 0,
    wheelBrakes: false,
    isOnGround: false,
    windSpeedKnots: 0,
    windDirectionDeg: 0,
    tasMs: 120,
    tasKnots: 233,
    ...overrides,
  };
}

test('getAutopilotEnvelope returns distinct flight-model-accurate envelopes for all 8 aircraft', () => {
  const ids = ['f16', 'f22', 'su57', 'a10', 'darkstar', 'f14', 'a350', 'x15'] as const;
  const envelopes = ids.map((id) => getAutopilotEnvelope(id));

  for (let i = 0; i < ids.length; i++) {
    const env = envelopes[i];
    assert.equal(env.aircraftId, ids[i]);
    assert.ok(env.vRotateKnots > 100 && env.vRotateKnots < env.vClimbKnots);
    assert.ok(env.vClimbKnots < env.vCruiseKnots);
    assert.ok(env.vTouchdownKnots < env.vApproachKnots);
    assert.ok(env.maxBankDeg >= 25 && env.maxBankDeg <= 45);
  }

  const a350 = getAutopilotEnvelope('a350');
  const darkstar = getAutopilotEnvelope('darkstar');
  const x15 = getAutopilotEnvelope('x15');
  assert.equal(a350.isCivilian, true);
  assert.equal(a350.hasThrustReverser, true);
  assert.ok(a350.maxBankDeg <= 26, 'Airliner bank limit should stay gentle for passenger comfort');
  assert.ok(darkstar.cruiseAltMeters > a350.cruiseAltMeters);
  assert.ok(darkstar.vCruiseKnots > a350.vCruiseKnots);
  assert.ok(x15.vTouchdownKnots >= 180 && x15.cruiseAltMeters >= 24000, 'X-15 requires high-energy deadstick approach & stratospheric cruise');
});

test('computeLeadTurnDistanceMeters increases monotonically with groundspeed and bank tightness, safely capped', () => {
  const slowLead = computeLeadTurnDistanceMeters(90, 0, 90, 30);
  const fastLead = computeLeadTurnDistanceMeters(260, 0, 90, 30);
  const gentleBankLead = computeLeadTurnDistanceMeters(180, 0, 90, 22);
  const steepBankLead = computeLeadTurnDistanceMeters(180, 0, 90, 42);
  const straightLead = computeLeadTurnDistanceMeters(220, 45, 45, 30);
  const hyperLead = computeLeadTurnDistanceMeters(1800, 0, 120, 25);

  assert.ok(fastLead > slowLead, `Expected fastLead (${fastLead}) > slowLead (${slowLead})`);
  assert.ok(gentleBankLead > steepBankLead, 'Gentler bank requires earlier turn lead');
  assert.ok(straightLead <= 800, 'Straight leg should not trigger premature huge turn lead');
  assert.ok(hyperLead <= 28000, 'Lead turn distance must stay safely capped');
});

test('computeCrossTrackMeters accurately detects signed cross-track offset left vs right of course', () => {
  const refLat = 25.0;
  const refLon = 121.0;
  const trackDeg = 0; // Due North

  const rightPt = offsetPointMeters(refLat, refLon + 0.015, 0, 5000);
  const leftPt = offsetPointMeters(refLat, refLon - 0.015, 0, 5000);

  const rightRes = computeCrossTrackMeters(rightPt.lat, rightPt.lon, refLat, refLon, trackDeg);
  const leftRes = computeCrossTrackMeters(leftPt.lat, leftPt.lon, refLat, refLon, trackDeg);

  assert.ok(rightRes.crossMeters > 1000, `Expected positive right-of-track XTE, got ${rightRes.crossMeters}`);
  assert.ok(leftRes.crossMeters < -1000, `Expected negative left-of-track XTE, got ${leftRes.crossMeters}`);
  assert.ok(Math.abs(rightRes.alongMeters - 5000) < 120);
});

test('computeWindCorrectedHeadingDeg crabs symmetrically into left and right crosswinds', () => {
  const track = 90; // Flying East
  const tasMs = 150;
  // Wind FROM South (180°) blows North -> pushes plane left of 090° track -> crab right (+deg)
  const fromSouth = computeWindCorrectedHeadingDeg(track, tasMs, 35, 180);
  // Wind FROM North (000°) blows South -> pushes plane right of 090° track -> crab left (-deg)
  const fromNorth = computeWindCorrectedHeadingDeg(track, tasMs, 35, 0);

  assert.ok(fromSouth.crabAngleDeg > 3, `Expected right crab into South wind, got ${fromSouth.crabAngleDeg}`);
  assert.ok(fromNorth.crabAngleDeg < -3, `Expected left crab into North wind, got ${fromNorth.crabAngleDeg}`);
  assert.ok(
    Math.abs(Math.abs(fromSouth.crabAngleDeg) - Math.abs(fromNorth.crabAngleDeg)) < 0.2,
    'Crosswind crab symmetry must hold'
  );
});

test('computeTopOfDescentMeters scales sensibly with cruise altitude delta and 3-degree glide path', () => {
  const lowTod = computeTopOfDescentMeters(3000, 800, 260);
  const highTod = computeTopOfDescentMeters(11000, 800, 460);
  assert.ok(highTod > lowTod * 2.5, `Expected higher cruise altitude TOD (${highTod}) >> low TOD (${lowTod})`);
  assert.ok(highTod >= 180000 && highTod <= 260000);
});

test('computeAutonomousGuidance executes full staged takeoff, positive-rate gear retraction, ILS approach, flare, and A350 reverser rollout', () => {
  const origin = {
    name: 'RCTP',
    icao: 'RCTP',
    lat: 25.0797,
    lon: 121.2342,
    runwayHeadingDeg: 53,
    elevationMeters: 33,
  };
  const dest = {
    name: 'RJTT',
    icao: 'RJTT',
    lat: 35.5494,
    lon: 139.7798,
    runwayHeadingDeg: 340,
    elevationMeters: 6,
  };

  const plan = buildDeterministicRoutePlan(origin, dest, undefined, 'a350');
  assert.ok(plan.waypoints.length >= 4, 'Long route should generate CLB, TOD_CRZ, IAF, and RWY waypoints');

  // 1a. Runway roll before VR
  const rollCmd = computeAutonomousGuidance(
    makeFlightState({
      latitude: origin.lat,
      longitude: origin.lon,
      altitudeMeters: 33,
      speedKnots: 85,
      iasKnots: 85,
      speedKmh: 157,
      tasMs: 44,
      headingDeg: 53,
      isOnGround: true,
      gearDown: true,
      flapsLevel: 1,
    }),
    plan,
    { aircraftId: 'a350' }
  );
  assert.equal(rollCmd.phase, 'TAKEOFF');
  assert.equal(rollCmd.subPhase, 'RUNWAY_ROLL');
  assert.equal(rollCmd.desiredGearDown, true);

  // 1b. Rotation above VR (148 KT for A350)
  const rotCmd = computeAutonomousGuidance(
    makeFlightState({
      latitude: origin.lat,
      longitude: origin.lon,
      altitudeMeters: 33,
      speedKnots: 156,
      iasKnots: 156,
      speedKmh: 289,
      tasMs: 81,
      headingDeg: 53,
      isOnGround: true,
      gearDown: true,
      flapsLevel: 1,
    }),
    plan,
    { aircraftId: 'a350' }
  );
  assert.equal(rotCmd.subPhase, 'ROTATE');
  assert.ok((rotCmd.targetPitchDeg ?? 0) >= 8.5);

  // 1c. Positive rate cleanup retracts gear cleanly
  const clbPt = offsetPointMeters(origin.lat, origin.lon, 53, 2100);
  const cleanupCmd = computeAutonomousGuidance(
    makeFlightState({
      latitude: clbPt.lat,
      longitude: clbPt.lon,
      altitudeMeters: 95,
      vsiFpm: 1600,
      speedKnots: 192,
      iasKnots: 192,
      speedKmh: 356,
      tasMs: 100,
      headingDeg: 53,
      isOnGround: false,
      gearDown: true,
      flapsLevel: 1,
    }),
    plan,
    { aircraftId: 'a350' }
  );
  assert.equal(cleanupCmd.phase, 'CLIMB');
  assert.equal(cleanupCmd.subPhase, 'POSITIVE_RATE_CLEANUP');
  assert.equal(cleanupCmd.desiredGearDown, false);

  // 2. ILS Final Approach (8km out on extended centerline, slightly right of centerline -> steers left)
  const finalPlan = { ...plan, activeWaypointIndex: plan.waypoints.length - 1 };
  const backBearing = (dest.runwayHeadingDeg + 180) % 360;
  const appBase = offsetPointMeters(dest.lat, dest.lon, backBearing, 8000);
  const appRightOfCenter = offsetPointMeters(appBase.lat, appBase.lon, (dest.runwayHeadingDeg + 90) % 360, 450);
  const ilsCmd = computeAutonomousGuidance(
    makeFlightState({
      latitude: appRightOfCenter.lat,
      longitude: appRightOfCenter.lon,
      altitudeMeters: 440,
      speedKnots: 155,
      iasKnots: 155,
      speedKmh: 287,
      tasMs: 82,
      headingDeg: dest.runwayHeadingDeg,
      gearDown: true,
      flapsLevel: 3,
      isOnGround: false,
    }),
    finalPlan,
    { aircraftId: 'a350' }
  );
  assert.equal(ilsCmd.subPhase, 'ILS_FINAL');
  assert.equal(ilsCmd.desiredGearDown, true);
  assert.equal(ilsCmd.desiredFlapsLevel, 3);
  assert.ok(ilsCmd.targetHeadingDeg < dest.runwayHeadingDeg, 'Right of localizer must steer left (< runwayHdg)');

  // 3. Flare window (< 24m AGL within 2.6 km)
  const flarePt = offsetPointMeters(dest.lat, dest.lon, backBearing, 450);
  const flareCmd = computeAutonomousGuidance(
    makeFlightState({
      latitude: flarePt.lat,
      longitude: flarePt.lon,
      altitudeMeters: 14,
      speedKnots: 138,
      iasKnots: 138,
      speedKmh: 256,
      tasMs: 71,
      headingDeg: dest.runwayHeadingDeg,
      gearDown: true,
      flapsLevel: 3,
      isOnGround: false,
    }),
    finalPlan,
    { aircraftId: 'a350' }
  );
  assert.equal(flareCmd.subPhase, 'FLARE');
  assert.ok((flareCmd.targetPitchDeg ?? 0) >= 4.0);

  // 4. Touchdown Rollout: A350 activates reversers + spoilers; fighter uses brake/spoiler rollout
  const a350Rollout = computeAutonomousGuidance(
    makeFlightState({
      latitude: dest.lat,
      longitude: dest.lon,
      altitudeMeters: dest.elevationMeters,
      speedKnots: 105,
      iasKnots: 105,
      speedKmh: 194,
      tasMs: 54,
      headingDeg: dest.runwayHeadingDeg,
      gearDown: true,
      flapsLevel: 3,
      isOnGround: true,
    }),
    finalPlan,
    { aircraftId: 'a350' }
  );
  assert.equal(a350Rollout.subPhase, 'REVERSER_ROLLOUT');
  assert.equal(a350Rollout.desiredReverseThrust, true);
  assert.equal(a350Rollout.desiredAirbrake, true);
  assert.equal(a350Rollout.desiredBrakes, true);

  const f16Rollout = computeAutonomousGuidance(
    makeFlightState({
      latitude: dest.lat,
      longitude: dest.lon,
      altitudeMeters: dest.elevationMeters,
      speedKnots: 105,
      iasKnots: 105,
      speedKmh: 194,
      tasMs: 54,
      headingDeg: dest.runwayHeadingDeg,
      gearDown: true,
      flapsLevel: 3,
      isOnGround: true,
    }),
    finalPlan,
    { aircraftId: 'f16' }
  );
  assert.equal(f16Rollout.subPhase, 'BRAKE_ROLLOUT');
  assert.equal(f16Rollout.desiredReverseThrust, false);

  // Also confirm bearingDegrees sanity
  const brng = bearingDegrees(origin.lat, origin.lon, dest.lat, dest.lon);
  assert.ok(brng > 20 && brng < 75);
});

test('evaluateAutopilotManualOverride provides bump-free stick disengagement and throttle speedHold release', () => {
  const offRes = evaluateAutopilotManualOverride({
    enabled: false,
    pitchInput: 0.9,
    rollInput: 0.9,
    manualThrottleDelta: 0.5,
  });
  assert.equal(offRes.disengageAp, false);
  assert.equal(offRes.releaseSpeedHold, false);
  assert.equal(offRes.reason, null);

  // Small stick/throttle jitter below deadzone must not disrupt AP
  const deadzoneRes = evaluateAutopilotManualOverride({
    enabled: true,
    pitchInput: 0.08,
    rollInput: -0.09,
    yawInput: 0.15,
    manualThrottleDelta: 0.02,
    isOnGround: false,
  });
  assert.equal(deadzoneRes.disengageAp, false);
  assert.equal(deadzoneRes.releaseSpeedHold, false);
  assert.equal(deadzoneRes.reason, null);

  // Manual throttle input releases autothrottle speedHold without turning off lateral/vertical AP
  const thrRes = evaluateAutopilotManualOverride({
    enabled: true,
    pitchInput: 0.02,
    rollInput: 0.01,
    manualThrottleDelta: -0.18,
  });
  assert.equal(thrRes.disengageAp, false);
  assert.equal(thrRes.releaseSpeedHold, true);
  assert.equal(thrRes.reason, 'THROTTLE_OVERRIDE');

  // Sustained stick deflection disengages AP master cleanly
  const stickRes = evaluateAutopilotManualOverride({
    enabled: true,
    pitchInput: 0.42,
    rollInput: 0.0,
    manualThrottleDelta: 0,
  });
  assert.equal(stickRes.disengageAp, true);
  assert.equal(stickRes.releaseSpeedHold, true);
  assert.equal(stickRes.reason, 'STICK_OVERRIDE');

  // On-ground steering rudder input > 0.35 disengages AP cleanly
  const groundYawRes = evaluateAutopilotManualOverride({
    enabled: true,
    pitchInput: 0,
    rollInput: 0,
    yawInput: 0.65,
    isOnGround: true,
  });
  assert.equal(groundYawRes.disengageAp, true);
  assert.equal(groundYawRes.reason, 'STICK_OVERRIDE');
});

test('computeAutonomousGuidance enforces terrain clearance floors and VSI-damped progressive short-final ILS', () => {
  const origin = {
    name: 'RCTP',
    icao: 'RCTP',
    lat: 25.0797,
    lon: 121.2342,
    runwayHeadingDeg: 53,
    elevationMeters: 33,
  };
  const dest = {
    name: 'RJTT',
    icao: 'RJTT',
    lat: 35.5494,
    lon: 139.7798,
    runwayHeadingDeg: 340,
    elevationMeters: 6,
  };
  const plan = buildDeterministicRoutePlan(origin, dest, undefined, 'a350');

  // 1. High mountain ridge during initial climb forces target altitude >= ground + 550m
  const clbPt = offsetPointMeters(origin.lat, origin.lon, 53, 3500);
  const climbCmd = computeAutonomousGuidance(
    makeFlightState({
      latitude: clbPt.lat,
      longitude: clbPt.lon,
      altitudeMeters: 2300,
      vsiFpm: 900,
      speedKnots: 210,
      iasKnots: 210,
      speedKmh: 389,
      tasMs: 112,
      headingDeg: 53,
      groundElevationMeters: 2200,
    }),
    plan,
    { aircraftId: 'a350' }
  );
  assert.ok(
    climbCmd.targetAltitudeMeters >= 2200 + 550,
    `Expected terrain-cleared climb target >= 2750m, got ${climbCmd.targetAltitudeMeters}`
  );

  // 2. High mountain terrain under en-route leg raises floor >= terrain + 580m
  const midPlan = { ...plan, activeWaypointIndex: 1 };
  const midWp = midPlan.waypoints[1];
  const lowMidPt = offsetPointMeters(midWp.lat, midWp.lon, 233, 50000);
  const enrouteCmd = computeAutonomousGuidance(
    makeFlightState({
      latitude: lowMidPt.lat,
      longitude: lowMidPt.lon,
      altitudeMeters: 3100,
      speedKnots: 260,
      iasKnots: 260,
      speedKmh: 482,
      tasMs: 140,
      headingDeg: 53,
      groundElevationMeters: 12500,
    }),
    midPlan,
    { aircraftId: 'a350' }
  );
  assert.ok(
    enrouteCmd.targetAltitudeMeters >= 12500 + 420,
    `Expected enroute terrain floor >= 12920m, got ${enrouteCmd.targetAltitudeMeters}`
  );

  // 3. Progressive short-final bank limits & VSI-damped pitch response
  const finalPlan = { ...plan, activeWaypointIndex: plan.waypoints.length - 1 };
  const backBearing = (dest.runwayHeadingDeg + 180) % 360;
  const pt3500 = offsetPointMeters(dest.lat, dest.lon, backBearing, 3500);
  const pt1800 = offsetPointMeters(dest.lat, dest.lon, backBearing, 1800);

  const cmd3500 = computeAutonomousGuidance(
    makeFlightState({
      latitude: pt3500.lat,
      longitude: pt3500.lon,
      altitudeMeters: 195,
      vsiFpm: -750,
      speedKnots: 148,
      iasKnots: 148,
      tasMs: 76,
      headingDeg: dest.runwayHeadingDeg,
      gearDown: true,
      flapsLevel: 3,
    }),
    finalPlan,
    { aircraftId: 'a350' }
  );
  assert.equal(cmd3500.maxBankDeg, 18);

  const cmd1800 = computeAutonomousGuidance(
    makeFlightState({
      latitude: pt1800.lat,
      longitude: pt1800.lon,
      altitudeMeters: 105,
      vsiFpm: -750,
      speedKnots: 142,
      iasKnots: 142,
      tasMs: 73,
      headingDeg: dest.runwayHeadingDeg,
      gearDown: true,
      flapsLevel: 3,
    }),
    finalPlan,
    { aircraftId: 'a350' }
  );
  assert.equal(cmd1800.maxBankDeg, 12);

  // Steep sink rate (-2400 fpm) should command higher pitch damping than shallow (-150 fpm) at identical altitude
  const highSinkCmd = computeAutonomousGuidance(
    makeFlightState({
      latitude: pt3500.lat,
      longitude: pt3500.lon,
      altitudeMeters: 210,
      vsiFpm: -2400,
      speedKnots: 148,
      iasKnots: 148,
      tasMs: 76,
      headingDeg: dest.runwayHeadingDeg,
      gearDown: true,
      flapsLevel: 3,
    }),
    finalPlan,
    { aircraftId: 'a350' }
  );
  const lowSinkCmd = computeAutonomousGuidance(
    makeFlightState({
      latitude: pt3500.lat,
      longitude: pt3500.lon,
      altitudeMeters: 210,
      vsiFpm: -150,
      speedKnots: 148,
      iasKnots: 148,
      tasMs: 76,
      headingDeg: dest.runwayHeadingDeg,
      gearDown: true,
      flapsLevel: 3,
    }),
    finalPlan,
    { aircraftId: 'a350' }
  );
  assert.ok(
    (highSinkCmd.targetPitchDeg ?? 0) > (lowSinkCmd.targetPitchDeg ?? 0) + 1.0,
    `Steep sink pitch (${highSinkCmd.targetPitchDeg}) must damp upward relative to shallow sink (${lowSinkCmd.targetPitchDeg})`
  );
});

test('aircraft-specific autopilot profiles differentiate airliner, fighter, attacker, and hypersonic policies', () => {
  const a350 = getAutopilotEnvelope('a350');
  const f22 = getAutopilotEnvelope('f22');
  const a10 = getAutopilotEnvelope('a10');
  const x15 = getAutopilotEnvelope('x15');
  const darkstar = getAutopilotEnvelope('darkstar');

  assert.equal(a350.category, 'airliner');
  assert.equal(f22.category, 'fighter');
  assert.equal(a10.category, 'attacker');
  assert.equal(x15.category, 'hypersonic');
  assert.equal(darkstar.category, 'hypersonic');

  assert.equal(a350.profileLabel, '客機舒適航線模式');
  assert.equal(f22.profileLabel, '戰機敏捷戰術模式');
  assert.equal(a10.profileLabel, '重裝低空精準模式');
  assert.equal(x15.profileLabel, '高超音速大提前量模式');

  // Comfort airliner limits bank, VSI, pitch slew & climb throttle below fighters
  assert.ok(a350.maxBankDeg < a10.maxBankDeg && a10.maxBankDeg < f22.maxBankDeg);
  assert.ok(a350.maxVsiClimbMps < f22.maxVsiClimbMps);
  assert.ok(a350.pitchSlewHz < f22.pitchSlewHz);
  assert.equal(a350.allowAfterburnerClimb, false);
  assert.equal(a10.allowAfterburnerClimb, false);
  assert.equal(f22.allowAfterburnerClimb, true);

  // Hypersonic X-15 long-haul plan uses high cruise speed/altitude + HYP_DECEL momentum gate + higher IAF speed
  const rctp = {
    name: 'RCTP',
    icao: 'RCTP',
    lat: 25.0797,
    lon: 121.2342,
    runwayHeadingDeg: 53,
    elevationMeters: 33,
  };
  const rjtt = {
    name: 'RJTT',
    icao: 'RJTT',
    lat: 35.5494,
    lon: 139.7798,
    runwayHeadingDeg: 340,
    elevationMeters: 6,
  };
  const x15Plan = buildDeterministicRoutePlan(rctp, rjtt, undefined, 'x15');
  const a10Plan = buildDeterministicRoutePlan(rctp, rjtt, undefined, 'a10');

  assert.ok(x15Plan.waypoints.some((w) => w.name === 'HYP_DECEL'), 'Long hypersonic plan should include HYP_DECEL energy bleed gate');
  const x15CruiseWp = x15Plan.waypoints.find((w) => w.name === 'TOD_CRZ')!;
  const a10CruiseWp = a10Plan.waypoints.find((w) => w.name === 'TOD_CRZ')!;
  assert.ok(x15CruiseWp.speedKnots >= 1200 && x15CruiseWp.altitudeMeters >= 24000);
  assert.ok(a10CruiseWp.speedKnots <= 310 && a10CruiseWp.altitudeMeters <= 4500);

  const x15IafWp = x15Plan.waypoints.find((w) => w.name.endsWith('_IAF'))!;
  assert.ok(x15IafWp.speedKnots >= 265, `X-15 IAF speed (${x15IafWp.speedKnots}) must keep safe stall margin`);

  // Turn speed coordination trims speed when facing large cross-heading turn during CRUISE
  const f22CruisePlan = buildDeterministicRoutePlan(rctp, rjtt, undefined, 'f22');
  const f22Track = bearingDegrees(rctp.lat, rctp.lon, f22CruisePlan.waypoints[1].lat, f22CruisePlan.waypoints[1].lon);
  const f22MidCruisePt = offsetPointMeters(
    f22CruisePlan.waypoints[1].lat,
    f22CruisePlan.waypoints[1].lon,
    (f22Track + 180) % 360,
    260000
  );
  const straightCmd = computeAutonomousGuidance(
    makeFlightState({
      latitude: f22MidCruisePt.lat,
      longitude: f22MidCruisePt.lon,
      altitudeMeters: 7800,
      speedKnots: 540,
      iasKnots: 540,
      headingDeg: f22Track,
    }),
    { ...f22CruisePlan, activeWaypointIndex: 1 },
    { aircraftId: 'f22' }
  );
  const sharpTurnCmd = computeAutonomousGuidance(
    makeFlightState({
      latitude: f22MidCruisePt.lat,
      longitude: f22MidCruisePt.lon,
      altitudeMeters: 7800,
      speedKnots: 540,
      iasKnots: 540,
      headingDeg: (f22Track + 95) % 360,
    }),
    { ...f22CruisePlan, activeWaypointIndex: 1 },
    { aircraftId: 'f22' }
  );
  assert.equal(straightCmd.phase, 'CRUISE');
  assert.ok(
    sharpTurnCmd.targetSpeedKnots < straightCmd.targetSpeedKnots,
    `Expected sharp turn target speed (${sharpTurnCmd.targetSpeedKnots}) < straight speed (${straightCmd.targetSpeedKnots})`
  );

  // A-10 low-alt CAS terrain floor >= 760m above terrain
  const a10LowCmd = computeAutonomousGuidance(
    makeFlightState({
      latitude: a10Plan.waypoints[1].lat,
      longitude: a10Plan.waypoints[1].lon,
      altitudeMeters: 2200,
      speedKnots: 260,
      iasKnots: 260,
      headingDeg: 53,
      groundElevationMeters: 2500,
    }),
    { ...a10Plan, activeWaypointIndex: 1 },
    { aircraftId: 'a10' }
  );
  assert.ok(a10LowCmd.targetAltitudeMeters >= 2500 + 760);
});

test('high-altitude Mach/TAS cruise targets and thermal modulation scale realistically per aircraft category', () => {
  const x15Env = getAutopilotEnvelope('x15');
  const darkstarEnv = getAutopilotEnvelope('darkstar');
  const f22Env = getAutopilotEnvelope('f22');
  const f16Env = getAutopilotEnvelope('f16');
  const a350Env = getAutopilotEnvelope('a350');
  const a10Env = getAutopilotEnvelope('a10');

  // High-alt hypersonic cruise targets Mach 3.5–5.5 with thermal throttling trim
  const x15Cool = resolveAutopilotCruiseTarget({
    env: x15Env,
    phase: 'CRUISE',
    altitudeMeters: 28000,
    remainingDistanceMeters: 520000,
    thermalLoad: 0.35,
  });
  const x15Hot = resolveAutopilotCruiseTarget({
    env: x15Env,
    phase: 'CRUISE',
    altitudeMeters: 28000,
    remainingDistanceMeters: 520000,
    thermalLoad: 0.94,
  });
  assert.ok(x15Cool.targetMach >= 4.5 && x15Cool.targetMach <= 5.5, `X-15 cruise Mach (${x15Cool.targetMach}) should sit in hypersonic band`);
  assert.ok(x15Cool.targetSpeedKnots >= 2500, `X-15 high-alt cruise TAS (${x15Cool.targetSpeedKnots} kt) must not be capped low`);
  assert.ok(x15Hot.targetMach < x15Cool.targetMach && x15Hot.targetMach >= 3.55, `X-15 high thermal load should trim Mach (${x15Hot.targetMach}) safely`);

  const darkstarCruise = resolveAutopilotCruiseTarget({
    env: darkstarEnv,
    phase: 'CRUISE',
    altitudeMeters: 19500,
    remainingDistanceMeters: 480000,
    thermalLoad: 0.4,
  });
  assert.ok(darkstarCruise.targetMach >= 4.0 && darkstarCruise.targetMach <= 5.5);

  // Fighters maintain Mach 0.90–1.60 above 25,000 ft (7,620 m) crossover
  const f22Cruise = resolveAutopilotCruiseTarget({
    env: f22Env,
    phase: 'CRUISE',
    altitudeMeters: HIGH_ALT_MACH_SWITCH_METERS + 3000,
    remainingDistanceMeters: 400000,
  });
  const f16Cruise = resolveAutopilotCruiseTarget({
    env: f16Env,
    phase: 'CRUISE',
    altitudeMeters: 9200,
    remainingDistanceMeters: 400000,
  });
  assert.ok(f22Cruise.targetMach >= 1.35 && f22Cruise.targetMach <= 1.6);
  assert.ok(f16Cruise.targetMach >= 1.0 && f16Cruise.targetMach <= 1.3);

  // A350 maintains realistic Mach 0.85 (~480–505 kt TAS) at 10,600 m
  const a350Cruise = resolveAutopilotCruiseTarget({
    env: a350Env,
    phase: 'CRUISE',
    altitudeMeters: 10600,
    remainingDistanceMeters: 600000,
  });
  assert.ok(Math.abs(a350Cruise.targetMach - 0.85) <= 0.03);
  assert.ok(a350Cruise.targetSpeedKnots >= 475 && a350Cruise.targetSpeedKnots <= 515);

  // A-10 cruises efficiently around 320–380 kt TAS
  const a10Cruise = resolveAutopilotCruiseTarget({
    env: a10Env,
    phase: 'CRUISE',
    altitudeMeters: 4200,
    remainingDistanceMeters: 300000,
  });
  assert.ok(a10Cruise.targetSpeedKnots >= 320 && a10Cruise.targetSpeedKnots <= 380);
});

test('smart TOD preserves full high-Mach cruise before TOD and steps speed down smoothly after TOD', () => {
  const rctp = { name: 'RCTP', icao: 'RCTP', lat: 25.0797, lon: 121.2342, runwayHeadingDeg: 53, elevationMeters: 33 };
  const rjtt = { name: 'RJTT', icao: 'RJTT', lat: 35.5494, lon: 139.7798, runwayHeadingDeg: 340, elevationMeters: 6 };
  const x15Plan = buildDeterministicRoutePlan(rctp, rjtt, undefined, 'x15');
  const legBrg = bearingDegrees(rctp.lat, rctp.lon, rjtt.lat, rjtt.lon);

  const farCruisePt = offsetPointMeters(rjtt.lat, rjtt.lon, (legBrg + 180) % 360, 750000);
  const farCmd = computeAutonomousGuidance(
    makeFlightState({
      latitude: farCruisePt.lat,
      longitude: farCruisePt.lon,
      altitudeMeters: 28000,
      speedKnots: 1850,
      iasKnots: 380,
      tasMs: 950,
      tasKnots: 1850,
      mach: 3.15,
      headingDeg: legBrg,
    }),
    { ...x15Plan, activeWaypointIndex: 1 },
    { aircraftId: 'x15' }
  );
  assert.equal(farCmd.phase, 'CRUISE');
  assert.ok((farCmd.targetMach ?? 0) >= 4.5, `Far cruise must demand Mach >= 4.5 (got ${farCmd.targetMach})`);
  assert.ok(farCmd.targetSpeedKnots >= 2500);

  const earlyTodPt = offsetPointMeters(rjtt.lat, rjtt.lon, (legBrg + 180) % 360, 140000);
  const lateTodPt = offsetPointMeters(rjtt.lat, rjtt.lon, (legBrg + 180) % 360, 55000);
  const earlyTodCmd = computeAutonomousGuidance(
    makeFlightState({
      latitude: earlyTodPt.lat,
      longitude: earlyTodPt.lon,
      altitudeMeters: 26000,
      speedKnots: 2800,
      iasKnots: 520,
      tasMs: 1440,
      tasKnots: 2800,
      mach: 4.8,
      headingDeg: legBrg,
    }),
    { ...x15Plan, activeWaypointIndex: 2 },
    { aircraftId: 'x15' }
  );
  const lateTodCmd = computeAutonomousGuidance(
    makeFlightState({
      latitude: lateTodPt.lat,
      longitude: lateTodPt.lon,
      altitudeMeters: 12000,
      speedKnots: 1450,
      iasKnots: 540,
      tasMs: 745,
      tasKnots: 1450,
      mach: 2.5,
      headingDeg: legBrg,
    }),
    { ...x15Plan, activeWaypointIndex: 2 },
    { aircraftId: 'x15' }
  );
  assert.equal(earlyTodCmd.phase, 'DESCENT');
  assert.equal(lateTodCmd.phase, 'DESCENT');
  assert.ok(
    earlyTodCmd.targetSpeedKnots > lateTodCmd.targetSpeedKnots,
    `TOD speed should step down smoothly from ${earlyTodCmd.targetSpeedKnots} to ${lateTodCmd.targetSpeedKnots}`
  );
});

test('autopilot honors explicit slower waypoint speed restrictions and advances cleanly past overshot waypoints at Mach 5', () => {
  const x15Env = getAutopilotEnvelope('x15');
  const restrictedRes = resolveAutopilotCruiseTarget({
    env: x15Env,
    phase: 'CRUISE',
    altitudeMeters: 28000,
    remainingDistanceMeters: 520000,
    waypointSpeedKnots: 420,
    thermalLoad: 0.35,
  });
  assert.equal(
    restrictedRes.targetSpeedKnots,
    420,
    `Explicit slower waypoint restriction (420 kt) must override high-Mach cruise target (got ${restrictedRes.targetSpeedKnots})`
  );

  const rctp = { name: 'RCTP', icao: 'RCTP', lat: 25.0797, lon: 121.2342, runwayHeadingDeg: 53, elevationMeters: 33 };
  const rjtt = { name: 'RJTT', icao: 'RJTT', lat: 35.5494, lon: 139.7798, runwayHeadingDeg: 340, elevationMeters: 6 };
  const x15Plan = buildDeterministicRoutePlan(rctp, rjtt, undefined, 'x15');
  const wp1 = x15Plan.waypoints[1];
  const wp2 = x15Plan.waypoints[2];
  const legBrg = bearingDegrees(wp1.lat, wp1.lon, wp2.lat, wp2.lon);
  // Position 6 km past wp1 along leg toward wp2 (overshot waypoint plane)
  const overshotPt = offsetPointMeters(wp1.lat, wp1.lon, legBrg, 6000);
  const overshootCmd = computeAutonomousGuidance(
    makeFlightState({
      latitude: overshotPt.lat,
      longitude: overshotPt.lon,
      altitudeMeters: 28000,
      speedKnots: 2850,
      tasMs: 1465,
      tasKnots: 2850,
      mach: 4.9,
      headingDeg: legBrg,
    }),
    { ...x15Plan, activeWaypointIndex: 1 },
    { aircraftId: 'x15' }
  );
  assert.equal(overshootCmd.nextWaypointIndex, 2);
});




