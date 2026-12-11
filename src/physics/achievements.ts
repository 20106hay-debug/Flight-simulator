import { FlightState } from '../types/flight';

export type AchievementId =
  | 'perfect_barrel_roll'
  | 'long_distance_flight'
  | 'mach_breaker'
  | 'butter_landing'
  | 'high_g_ace'
  | 'edge_of_space';

export interface AchievementDef {
  id: AchievementId;
  titleEn: string;
  titleZh: string;
  description: string;
  rewardCredits: number;
  icon: 'roll' | 'distance' | 'mach' | 'landing' | 'gforce' | 'altitude';
  targetMeters?: number;
}

export const LONG_DISTANCE_FLIGHT_METERS = 20_000;
export const ACHIEVEMENTS_STORAGE_KEY = 'sim_achievements_v1';

export const ACHIEVEMENT_CATALOG: AchievementDef[] = [
  {
    id: 'perfect_barrel_roll',
    titleEn: 'Perfect Barrel Roll',
    titleZh: '完美桶滾',
    description: '空中穩定完成 360° 單向滾轉並平穩改出機翼',
    rewardCredits: 350,
    icon: 'roll',
  },
  {
    id: 'long_distance_flight',
    titleEn: 'Long-Distance Flight',
    titleZh: '遠航巡弋',
    description: '單次架次累計空中航程達 20.0 km',
    rewardCredits: 500,
    icon: 'distance',
    targetMeters: LONG_DISTANCE_FLIGHT_METERS,
  },
  {
    id: 'mach_breaker',
    titleEn: 'Supersonic Dash',
    titleZh: '突破音障',
    description: '空中飛行速度突破 Mach 1.00 超音速',
    rewardCredits: 300,
    icon: 'mach',
  },
  {
    id: 'butter_landing',
    titleEn: 'Butter Touchdown',
    titleZh: '絲滑著陸',
    description: '於跑道完成 BUTTER 等級超輕柔接地',
    rewardCredits: 400,
    icon: 'landing',
  },
  {
    id: 'high_g_ace',
    titleEn: 'High-G Pull',
    titleZh: '高過載戰術機動',
    description: '空中持續維持 6.0G 以上過載達 0.75 秒',
    rewardCredits: 250,
    icon: 'gforce',
  },
  {
    id: 'edge_of_space',
    titleEn: 'Stratospheric Climb',
    titleZh: '平流層巡航',
    description: '爬升突破 18,000 公尺平流層高度',
    rewardCredits: 450,
    icon: 'altitude',
  },
];

export const ACHIEVEMENT_BY_ID: Record<AchievementId, AchievementDef> = ACHIEVEMENT_CATALOG.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<AchievementId, AchievementDef>
);

export interface AchievementTrackerState {
  unlockedIds: Set<AchievementId>;
  airborneDistanceMeters: number;
  rollInProgress: boolean;
  rollDirection: -1 | 0 | 1;
  accumulatedRollDeg: number;
  peakSignedRollDeg: number;
  rollDurationSec: number;
  rollStartAltitudeMeters: number;
  rollMinAltMeters: number;
  rollMaxAltMeters: number;
  prevRollDeg: number | null;
  highGSustainedSec: number;
  lastTouchdownId: number | null;
}

export interface AchievementProgressSnapshot {
  unlockedIds: AchievementId[];
  airborneDistanceMeters: number;
  rollProgressPct: number;
}

export interface AchievementStepResult {
  newlyUnlocked: AchievementDef[];
  snapshot: AchievementProgressSnapshot;
}

export function createAchievementTrackerState(
  initialUnlocked: AchievementId[] = []
): AchievementTrackerState {
  return {
    unlockedIds: new Set<AchievementId>(initialUnlocked),
    airborneDistanceMeters: 0,
    rollInProgress: false,
    rollDirection: 0,
    accumulatedRollDeg: 0,
    peakSignedRollDeg: 0,
    rollDurationSec: 0,
    rollStartAltitudeMeters: 0,
    rollMinAltMeters: 0,
    rollMaxAltMeters: 0,
    prevRollDeg: null,
    highGSustainedSec: 0,
    lastTouchdownId: null,
  };
}

function resetBarrelRoll(tracker: AchievementTrackerState, nextPrevRoll: number | null) {
  tracker.rollInProgress = false;
  tracker.rollDirection = 0;
  tracker.accumulatedRollDeg = 0;
  tracker.peakSignedRollDeg = 0;
  tracker.rollDurationSec = 0;
  tracker.rollStartAltitudeMeters = 0;
  tracker.rollMinAltMeters = 0;
  tracker.rollMaxAltMeters = 0;
  tracker.prevRollDeg = nextPrevRoll;
}

function wrapRollDeltaDeg(prevDeg: number, curDeg: number): number {
  let delta = curDeg - prevDeg;
  while (delta > 180) delta -= 360;
  while (delta < -180) delta += 360;
  return delta;
}

export function stepAchievementTracker(
  tracker: AchievementTrackerState,
  state: Pick<
    FlightState,
    | 'isOnGround'
    | 'altitudeMeters'
    | 'speedKmh'
    | 'speedKnots'
    | 'rollDeg'
    | 'pitchDeg'
    | 'mach'
    | 'gForce'
    | 'touchdownEvent'
  >,
  dtRaw: number
): AchievementStepResult {
  const dt = Math.max(0, Math.min(0.25, Number.isFinite(dtRaw) ? dtRaw : 0));
  const newlyUnlocked: AchievementDef[] = [];

  const unlock = (id: AchievementId) => {
    if (tracker.unlockedIds.has(id)) return;
    tracker.unlockedIds.add(id);
    newlyUnlocked.push(ACHIEVEMENT_BY_ID[id]);
  };

  // 1. Long-Distance Flight (cumulative airborne ground-track distance >= 20 km)
  if (!state.isOnGround && state.altitudeMeters >= 5) {
    const groundSpeedMs = Math.max(0, state.speedKmh / 3.6);
    tracker.airborneDistanceMeters += groundSpeedMs * dt;
    if (tracker.airborneDistanceMeters >= LONG_DISTANCE_FLIGHT_METERS) {
      unlock('long_distance_flight');
    }
  }

  // 2. Perfect Barrel Roll (smooth 360° roll with bounded altitude & wings-level recovery)
  const canTrackBarrelRoll =
    !state.isOnGround &&
    state.altitudeMeters >= 20 &&
    state.speedKnots >= 110 &&
    Math.abs(state.pitchDeg) <= 68;

  if (!canTrackBarrelRoll) {
    resetBarrelRoll(tracker, state.isOnGround ? null : state.rollDeg);
  } else {
    if (tracker.prevRollDeg === null) {
      tracker.prevRollDeg = state.rollDeg;
    } else {
      const delta = wrapRollDeltaDeg(tracker.prevRollDeg, state.rollDeg);
      tracker.prevRollDeg = state.rollDeg;

      if (!tracker.rollInProgress) {
        if (Math.abs(state.rollDeg) > 14 && Math.abs(delta) > 0.15) {
          tracker.rollInProgress = true;
          tracker.rollDirection = delta >= 0 ? 1 : -1;
          tracker.accumulatedRollDeg = delta;
          tracker.peakSignedRollDeg = Math.abs(delta);
          tracker.rollDurationSec = dt;
          tracker.rollStartAltitudeMeters = state.altitudeMeters;
          tracker.rollMinAltMeters = state.altitudeMeters;
          tracker.rollMaxAltMeters = state.altitudeMeters;
        }
      } else {
        tracker.accumulatedRollDeg += delta;
        tracker.rollDurationSec += dt;
        tracker.rollMinAltMeters = Math.min(tracker.rollMinAltMeters, state.altitudeMeters);
        tracker.rollMaxAltMeters = Math.max(tracker.rollMaxAltMeters, state.altitudeMeters);

        const signedProgress = tracker.accumulatedRollDeg * tracker.rollDirection;
        tracker.peakSignedRollDeg = Math.max(tracker.peakSignedRollDeg, signedProgress);

        const altExcursion = Math.max(
          tracker.rollMaxAltMeters - tracker.rollStartAltitudeMeters,
          tracker.rollStartAltitudeMeters - tracker.rollMinAltMeters
        );

        const reversedMidRoll =
          tracker.peakSignedRollDeg < 320 &&
          (signedProgress < -15 || tracker.peakSignedRollDeg - signedProgress > 38);

        if (reversedMidRoll || tracker.rollDurationSec > 18 || altExcursion > 850) {
          resetBarrelRoll(tracker, state.rollDeg);
        } else if (
          (signedProgress >= 340 && Math.abs(state.rollDeg) <= 26) ||
          signedProgress >= 372
        ) {
          unlock('perfect_barrel_roll');
          resetBarrelRoll(tracker, state.rollDeg);
        }
      }
    }
  }

  // 3. Supersonic Dash
  if (!state.isOnGround && state.mach >= 1.0) {
    unlock('mach_breaker');
  }

  // 4. Butter Touchdown
  if (
    state.touchdownEvent &&
    state.touchdownEvent.grade === 'BUTTER' &&
    state.touchdownEvent.id !== tracker.lastTouchdownId
  ) {
    tracker.lastTouchdownId = state.touchdownEvent.id;
    unlock('butter_landing');
  }

  // 5. High-G Pull
  if (!state.isOnGround && state.gForce >= 6.0) {
    tracker.highGSustainedSec += dt;
    if (tracker.highGSustainedSec >= 0.75) {
      unlock('high_g_ace');
    }
  } else {
    tracker.highGSustainedSec = Math.max(0, tracker.highGSustainedSec - dt * 2.0);
  }

  // 6. Stratospheric Climb
  if (!state.isOnGround && state.altitudeMeters >= 18_000) {
    unlock('edge_of_space');
  }

  const rollProgressPct = tracker.unlockedIds.has('perfect_barrel_roll')
    ? 100
    : tracker.rollInProgress
    ? Math.max(0, Math.min(99, Math.round((tracker.peakSignedRollDeg / 360) * 100)))
    : 0;

  return {
    newlyUnlocked,
    snapshot: {
      unlockedIds: Array.from(tracker.unlockedIds),
      airborneDistanceMeters: tracker.airborneDistanceMeters,
      rollProgressPct,
    },
  };
}

export function loadUnlockedAchievements(storage?: Pick<Storage, 'getItem'> | null): AchievementId[] {
  const target = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!target) return [];
  try {
    const raw = target.getItem(ACHIEVEMENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is AchievementId => typeof id === 'string' && id in ACHIEVEMENT_BY_ID);
  } catch {
    return [];
  }
}

export function saveUnlockedAchievements(
  ids: AchievementId[],
  storage?: Pick<Storage, 'setItem'> | null
): void {
  const target = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!target) return;
  try {
    target.setItem(ACHIEVEMENTS_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage quota errors
  }
}
