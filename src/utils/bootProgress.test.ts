import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOT_AVIATION_TRIVIA,
  BOOT_MILESTONES,
  advanceBootMilestone,
  createBootSmoothnessGate,
  createNonRepeatingTipDeck,
  stepSmoothBootProgress,
} from './bootProgress';

test('BOOT_MILESTONES provides 12-16 strictly monotonic checkpoints from 5% to 100%', () => {
  assert.ok(BOOT_MILESTONES.length >= 12 && BOOT_MILESTONES.length <= 16);
  assert.equal(BOOT_MILESTONES[0].percent, 5);
  assert.equal(BOOT_MILESTONES[BOOT_MILESTONES.length - 1].percent, 100);
  for (let i = 1; i < BOOT_MILESTONES.length; i++) {
    assert.ok(
      BOOT_MILESTONES[i].percent > BOOT_MILESTONES[i - 1].percent,
      `Milestone ${i} must strictly exceed previous percent`
    );
    assert.ok(BOOT_MILESTONES[i].label.length >= 4);
  }
});

test('stepSmoothBootProgress smoothly chases targetPercent without skipping or jumping to 100% prematurely', () => {
  let state = {
    targetPercent: 42,
    displayedPercent: 5,
    finishRequested: false,
    finished: false,
    failed: false,
  };

  const history: number[] = [state.displayedPercent];
  for (let frame = 0; frame < 45; frame++) {
    const res = stepSmoothBootProgress(state, 16.67);
    assert.ok(
      res.nextDisplayed >= state.displayedPercent,
      'Displayed percent must remain monotonic'
    );
    assert.ok(
      res.nextDisplayed - state.displayedPercent <= 2.0,
      `Single 60fps frame step (${res.nextDisplayed - state.displayedPercent}) must not jump abruptly`
    );
    assert.ok(res.nextDisplayed <= state.targetPercent);
    assert.equal(res.reached100, false, 'Cannot finish before finishRequested=true');
    state = { ...state, displayedPercent: res.nextDisplayed };
    history.push(res.displayInt);
  }

  assert.equal(Math.round(state.displayedPercent), 42);
  assert.ok(new Set(history).size >= 15, 'Should smoothly flow through intermediate integers');

  // Cannot reach 100% even if targetPercent=100 unless finishRequested is true
  const preFinish = stepSmoothBootProgress(
    {
      targetPercent: 100,
      displayedPercent: 99.98,
      finishRequested: false,
      finished: false,
      failed: false,
    },
    16.67
  );
  assert.equal(preFinish.reached100, false);

  // Once finishRequested=true after first rendered frame, smoothly reaches 100
  let finishState = {
    targetPercent: 100,
    displayedPercent: 95,
    finishRequested: true,
    finished: false,
    failed: false,
  };
  let reached = false;
  let framesTo100 = 0;
  while (!reached && framesTo100 < 30) {
    framesTo100++;
    const step = stepSmoothBootProgress(finishState, 16.67);
    finishState = { ...finishState, displayedPercent: step.nextDisplayed };
    reached = step.reached100;
  }
  assert.equal(reached, true);
  assert.ok(framesTo100 >= 3, 'Should smoothly count 95->100 over multiple frames instead of snapping');

  // On error, progress freezes immediately
  const halted = stepSmoothBootProgress(
    {
      targetPercent: 84,
      displayedPercent: 52.3,
      finishRequested: false,
      finished: false,
      failed: true,
    },
    16.67
  );
  assert.equal(halted.nextDisplayed, 52.3);
  assert.equal(halted.reached100, false);
  assert.equal(advanceBootMilestone(56, 42), 56);
});

test('createBootSmoothnessGate holds during shader-warm jank, unlocks on smooth frames, and falls back at timeout', () => {
  const gate = createBootSmoothnessGate({
    minStableFrames: 4,
    maxFrameMs: 34,
    minWindowAvgFps: 30,
    fallbackTimeoutMs: 1200,
  });

  // Frame 0 initializes clock, then 2 jank spikes keep splash closed
  let t = 1000;
  assert.equal(gate.sampleFrame(t).ready, false);
  t += 110;
  assert.equal(gate.sampleFrame(t).ready, false);
  t += 85;
  assert.equal(gate.sampleFrame(t).ready, false);

  // Need 4 consecutive smooth frames (~16.6ms) to clear jank window
  for (let i = 0; i < 3; i++) {
    t += 16.67;
    const mid = gate.sampleFrame(t);
    assert.equal(mid.ready, false);
  }
  t += 16.67;
  const smoothUnlock = gate.sampleFrame(t);
  assert.equal(smoothUnlock.ready, true);
  assert.equal(smoothUnlock.reason, 'smooth');
  assert.ok(smoothUnlock.windowAvgFps >= 30);

  // Low-end / slow device that never stabilizes must still unlock at fallbackTimeoutMs
  const lowEndGate = createBootSmoothnessGate({
    minStableFrames: 4,
    maxFrameMs: 34,
    minWindowAvgFps: 30,
    fallbackTimeoutMs: 500,
  });
  let lt = 0;
  lowEndGate.sampleFrame(lt);
  for (let i = 0; i < 5; i++) {
    lt += 90;
    assert.equal(lowEndGate.sampleFrame(lt).ready, false);
  }
  lt += 90; // 540ms >= 500ms timeout
  const timeoutUnlock = lowEndGate.sampleFrame(lt);
  assert.equal(timeoutUnlock.ready, true);
  assert.equal(timeoutUnlock.reason, 'timeout');
});

test('BOOT_AVIATION_TRIVIA contains 15-20+ Traditional Chinese facts with no numeric counters and non-repeating shuffle deck', () => {
  assert.ok(BOOT_AVIATION_TRIVIA.length >= 15 && BOOT_AVIATION_TRIVIA.length <= 25);
  const seen = new Set<string>();
  for (const tip of BOOT_AVIATION_TRIVIA) {
    assert.ok(tip.length >= 20, `Trivia tip too short: ${tip}`);
    assert.ok(!seen.has(tip), `Duplicate trivia tip: ${tip}`);
    seen.add(tip);
    assert.ok(!/\b\d+\s*\/\s*\d+\b/.test(tip), `Must not contain fraction counter in tip: ${tip}`);
    assert.ok(!/#\d+/.test(tip), `Must not contain #N counter in tip: ${tip}`);
    assert.ok(!/第\s*\d+\s*個/.test(tip), `Must not contain 第X個 counter in tip: ${tip}`);
  }

  let seed = 42;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  let prevLast = -1;
  for (let cycle = 0; cycle < 5; cycle++) {
    const deck = createNonRepeatingTipDeck(BOOT_AVIATION_TRIVIA.length, prevLast, rng);
    assert.equal(deck.length, BOOT_AVIATION_TRIVIA.length);
    assert.equal(new Set(deck).size, BOOT_AVIATION_TRIVIA.length);
    assert.notEqual(deck[0], prevLast, 'Next deck must not repeat previous cycle last tip immediately');
    prevLast = deck[deck.length - 1];
  }
});

