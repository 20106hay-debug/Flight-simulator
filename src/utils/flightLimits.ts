/**
 * Unlimited Flight Limits (解除 G 力與飛控限制) shared persistence & safe numerical guards.
 * Defaults to ON (true = 解除限制) when unset in localStorage.
 */

export const UNLIMITED_LIMITS_STORAGE_KEY = 'sim_unlimited_limits_v1';
export const DEFAULT_UNLIMITED_LIMITS = true;

// Strict finite anti-NaN / anti-Infinity safety ceilings when gameplay limits are bypassed.
export const SAFE_FINITE_MAX_SPEED_MS = 12000; // ~Mach 35 finite numerical cap to prevent float overflow
export const SAFE_FINITE_MAX_G = 120;
export const SAFE_FINITE_MAX_RATE_RAD_S = 18; // ~1030 deg/s finite numerical guard
export const UNLIMITED_AUTOPILOT_MAX_BANK_DEG = 75;
export const UNLIMITED_AUTOPILOT_MAX_CLIMB_PITCH_DEG = 45;
export const UNLIMITED_AUTOPILOT_MAX_DESCENT_PITCH_DEG = -35;

/**
 * Parses a persisted raw storage string for Unlimited Limits.
 * Returns DEFAULT_UNLIMITED_LIMITS (true) when null/empty/unrecognized.
 */
export function parseUnlimitedLimits(raw: string | null | undefined): boolean {
  if (raw == null) return DEFAULT_UNLIMITED_LIMITS;
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === '0' || normalized === 'false' || normalized === 'off') {
    return false;
  }
  if (normalized === '1' || normalized === 'true' || normalized === 'on') {
    return true;
  }
  return DEFAULT_UNLIMITED_LIMITS;
}

export function loadUnlimitedLimits(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return DEFAULT_UNLIMITED_LIMITS;
    }
    return parseUnlimitedLimits(window.localStorage.getItem(UNLIMITED_LIMITS_STORAGE_KEY));
  } catch {
    return DEFAULT_UNLIMITED_LIMITS;
  }
}

export function saveUnlimitedLimits(enabled: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(UNLIMITED_LIMITS_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage quota/privacy-mode errors
  }
}

/** Ensures a numeric value stays finite; falls back cleanly instead of propagating NaN/Infinity. */
export function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}
