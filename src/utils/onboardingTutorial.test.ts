import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ONBOARDING_TUTORIAL_STEPS,
  parseTutorialCompletedFlag,
  shouldAutoOpenTutorial,
  getNextTutorialStepIndex,
  clampTutorialStepIndex,
} from './onboardingTutorial';

test('onboardingTutorial defines 4 required non-blocking steps covering flight, camera, quality, and navigation', () => {
  assert.equal(ONBOARDING_TUTORIAL_STEPS.length, 4);
  assert.deepEqual(
    ONBOARDING_TUTORIAL_STEPS.map((s) => s.id),
    ['controls_takeoff', 'free_camera', 'quality_settings', 'dest_autopilot']
  );
});

test('onboardingTutorial parses localStorage completion flags and advances/completes steps cleanly', () => {
  assert.equal(parseTutorialCompletedFlag(null), false);
  assert.equal(parseTutorialCompletedFlag('0'), false);
  assert.equal(parseTutorialCompletedFlag('1'), true);
  assert.equal(parseTutorialCompletedFlag('true'), true);

  assert.equal(shouldAutoOpenTutorial(null), true);
  assert.equal(shouldAutoOpenTutorial('1'), false);

  assert.equal(clampTutorialStepIndex(-5), 0);
  assert.equal(clampTutorialStepIndex(99), 3);

  assert.deepEqual(getNextTutorialStepIndex(0), { nextIndex: 1, completed: false });
  assert.deepEqual(getNextTutorialStepIndex(2), { nextIndex: 3, completed: false });
  assert.deepEqual(getNextTutorialStepIndex(3), { nextIndex: 3, completed: true });
});
