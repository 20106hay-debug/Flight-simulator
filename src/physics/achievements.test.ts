import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createAchievementTrackerState,
  stepAchievementTracker,
  LONG_DISTANCE_FLIGHT_METERS,
  loadUnlockedAchievements,
  saveUnlockedAchievements,
} from './achievements';

function baseFlight(overrides: Partial<Parameters<typeof stepAchievementTracker>[1]> = {}) {
  return {
    isOnGround: false,
    altitudeMeters: 3500,
    speedKmh: 792,
    speedKnots: 428,
    rollDeg: 0,
    pitchDeg: 2,
    mach: 0.65,
    gForce: 1.0,
    touchdownEvent: null,
    ...overrides,
  };
}

test('perfect_barrel_roll unlocks on clean 360° roll across -180/+180 wrap and wings-level exit', () => {
  const tracker = createAchievementTrackerState();
  // Simulate smooth right barrel roll: 0 -> -180 -> +180 -> 0 in 12° steps
  const rollAngles = [
    0, -16, -40, -75, -110, -145, -175, 165, 130, 95, 60, 28, 8,
  ];
  const unlockedIds: string[] = [];
  for (const rollDeg of rollAngles) {
    const res = stepAchievementTracker(tracker, baseFlight({ rollDeg }), 0.12);
    unlockedIds.push(...res.newlyUnlocked.map((a) => a.id));
  }
  assert.deepEqual(unlockedIds, ['perfect_barrel_roll']);

  // Repeating another roll does not double-unlock
  for (const rollDeg of rollAngles) {
    const res = stepAchievementTracker(tracker, baseFlight({ rollDeg }), 0.12);
    assert.equal(res.newlyUnlocked.length, 0);
  }
});

test('perfect_barrel_roll rejects oscillatory half-rolls and steep vertical gimbal loops', () => {
  const tracker = createAchievementTrackerState();
  // Oscillate +60 -> -60 -> +60 -> 0 (not a barrel roll)
  for (const rollDeg of [0, 20, 55, 25, -20, -55, -15, 0]) {
    const res = stepAchievementTracker(tracker, baseFlight({ rollDeg }), 0.15);
    assert.equal(res.newlyUnlocked.length, 0);
  }

  // Excessive pitch (>75°) near vertical should reset barrel roll tracking
  for (const rollDeg of [0, 30, 90, 150, -150, -90, 0]) {
    const res = stepAchievementTracker(tracker, baseFlight({ rollDeg, pitchDeg: 80 }), 0.12);
    assert.equal(res.newlyUnlocked.length, 0);
  }
});

test('perfect_barrel_roll rejects excessive altitude excursion (>850m) while permitting realistic roll dip', () => {
  const realisticTracker = createAchievementTrackerState();
  const rollAngles = [0, 25, 65, 110, 160, -155, -105, -55, -10];
  let realisticUnlocked = false;
  rollAngles.forEach((rollDeg, idx) => {
    const res = stepAchievementTracker(
      realisticTracker,
      baseFlight({ rollDeg, altitudeMeters: 3800 - idx * 42 }),
      0.14
    );
    if (res.newlyUnlocked.some((a) => a.id === 'perfect_barrel_roll')) {
      realisticUnlocked = true;
    }
  });
  assert.equal(realisticUnlocked, true);

  const diveTracker = createAchievementTrackerState();
  rollAngles.forEach((rollDeg, idx) => {
    const res = stepAchievementTracker(
      diveTracker,
      baseFlight({ rollDeg, altitudeMeters: 3800 - idx * 140 }),
      0.14
    );
    assert.equal(res.newlyUnlocked.length, 0);
  });
});

test('long_distance_flight tracks airborne km only and unlocks at 20 km', () => {
  const tracker = createAchievementTrackerState();
  // On ground taxiing should NOT count toward airborne distance
  stepAchievementTracker(tracker, baseFlight({ isOnGround: true, altitudeMeters: 0, speedKmh: 180 }), 10);
  assert.equal(tracker.airborneDistanceMeters, 0);

  // Airborne at 720 km/h = 200 m/s -> 100 steps of 1s? clamp dt is 0.25s, so simulate 0.25s ticks
  // 200 m/s * 0.25s = 50 m per step -> 400 steps = 20,000 m
  let triggeredAtStep = -1;
  for (let i = 1; i <= 405; i++) {
    const res = stepAchievementTracker(tracker, baseFlight({ speedKmh: 720 }), 0.25);
    if (res.newlyUnlocked.some((a) => a.id === 'long_distance_flight')) {
      triggeredAtStep = i;
    }
  }
  assert.equal(triggeredAtStep, 400);
  assert.ok(tracker.airborneDistanceMeters >= LONG_DISTANCE_FLIGHT_METERS);
});

test('supersonic, butter landing, high-G, and stratospheric achievements trigger accurately', () => {
  const tracker = createAchievementTrackerState();

  const machRes = stepAchievementTracker(tracker, baseFlight({ mach: 1.04 }), 0.1);
  assert.deepEqual(machRes.newlyUnlocked.map((a) => a.id), ['mach_breaker']);

  const butterRes = stepAchievementTracker(
    tracker,
    baseFlight({
      isOnGround: true,
      altitudeMeters: 0,
      touchdownEvent: {
        vsiFpm: -95,
        grade: 'BUTTER',
        id: 1,
      },
    }),
    0.1
  );
  assert.deepEqual(butterRes.newlyUnlocked.map((a) => a.id), ['butter_landing']);

  // High-G requires >= 0.75s sustained >= 6.0G
  const g1 = stepAchievementTracker(tracker, baseFlight({ gForce: 6.4 }), 0.25);
  const g2 = stepAchievementTracker(tracker, baseFlight({ gForce: 6.5 }), 0.25);
  assert.equal(g1.newlyUnlocked.length, 0);
  assert.equal(g2.newlyUnlocked.length, 0);
  const g3 = stepAchievementTracker(tracker, baseFlight({ gForce: 6.2 }), 0.25);
  assert.deepEqual(g3.newlyUnlocked.map((a) => a.id), ['high_g_ace']);

  const altRes = stepAchievementTracker(tracker, baseFlight({ altitudeMeters: 18250 }), 0.1);
  assert.deepEqual(altRes.newlyUnlocked.map((a) => a.id), ['edge_of_space']);
});

test('localStorage persistence helpers round-trip safely and ignore corrupt entries', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };

  saveUnlockedAchievements(['perfect_barrel_roll', 'long_distance_flight'], mockStorage);
  assert.deepEqual(loadUnlockedAchievements(mockStorage), [
    'perfect_barrel_roll',
    'long_distance_flight',
  ]);

  mockStorage.setItem('sim_achievements_v1', '["mach_breaker","unknown_id",123]');
  assert.deepEqual(loadUnlockedAchievements(mockStorage), ['mach_breaker']);
});
