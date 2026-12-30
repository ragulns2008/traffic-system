import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AdaptiveQualityManager, QUALITY_PRESETS } from './qualityManager';

describe('AdaptiveQualityManager', () => {
  it('starts in AUTO mode on the requested initial tier', () => {
    const mgr = new AdaptiveQualityManager('AUTO', 'HIGH');
    assert.equal(mgr.getMode(), 'AUTO');
    assert.equal(mgr.getTier(), 'HIGH');
    assert.deepEqual(mgr.getSettings(), QUALITY_PRESETS.HIGH);
  });

  it('ignores single spike frames and invalid/tab-pause samples', () => {
    const mgr = new AdaptiveQualityManager('AUTO', 'HIGH');
    assert.equal(mgr.recordFrame(Number.NaN), false);
    assert.equal(mgr.recordFrame(-5), false);
    assert.equal(mgr.recordFrame(500), false); // background tab pause
    assert.equal(mgr.recordFrame(60), false);  // single isolated hitch
    assert.equal(mgr.getTier(), 'HIGH');
  });

  it('downgrades HIGH -> BALANCED -> ECO on sustained slow frames', () => {
    const mgr = new AdaptiveQualityManager('AUTO', 'HIGH');

    let changedToBalanced = false;
    for (let i = 0; i < 120; i++) {
      if (mgr.recordFrame(34)) {
        changedToBalanced = true;
        break;
      }
    }
    assert.equal(changedToBalanced, true);
    assert.equal(mgr.getTier(), 'BALANCED');

    // Feed enough frames to clear cooldown and sustain downgrade threshold
    let changedToEco = false;
    for (let i = 0; i < 200; i++) {
      if (mgr.recordFrame(38)) {
        changedToEco = true;
        break;
      }
    }
    assert.equal(changedToEco, true);
    assert.equal(mgr.getTier(), 'ECO');

    // Should stay floored at ECO
    for (let i = 0; i < 120; i++) {
      assert.equal(mgr.recordFrame(50), false);
    }
    assert.equal(mgr.getTier(), 'ECO');
  });

  it('upgrades ECO -> BALANCED -> HIGH only after sustained fast frames', () => {
    const mgr = new AdaptiveQualityManager('AUTO', 'ECO');

    // Briefly fast frames should not trigger upgrade
    for (let i = 0; i < 40; i++) {
      mgr.recordFrame(12);
    }
    assert.equal(mgr.getTier(), 'ECO');

    // Sustained fast frames upgrade ECO -> BALANCED
    let upgradedToBal = false;
    for (let i = 0; i < 500; i++) {
      if (mgr.recordFrame(12)) {
        upgradedToBal = true;
        break;
      }
    }
    assert.equal(upgradedToBal, true);
    assert.equal(mgr.getTier(), 'BALANCED');

    // Sustained 12ms frames upgrade BALANCED -> HIGH
    let upgradedToHigh = false;
    for (let i = 0; i < 600; i++) {
      if (mgr.recordFrame(12)) {
        upgradedToHigh = true;
        break;
      }
    }
    assert.equal(upgradedToHigh, true);
    assert.equal(mgr.getTier(), 'HIGH');
  });

  it('stays stable inside the hysteresis deadband (18-23ms)', () => {
    const mgr = new AdaptiveQualityManager('AUTO', 'BALANCED');
    for (let i = 0; i < 400; i++) {
      assert.equal(mgr.recordFrame(20.5), false);
    }
    assert.equal(mgr.getTier(), 'BALANCED');
  });

  it('respects manual overrides and resumes cleanly when switching back to AUTO', () => {
    const mgr = new AdaptiveQualityManager('AUTO', 'HIGH');
    mgr.setMode('ECO');
    assert.equal(mgr.getMode(), 'ECO');
    assert.equal(mgr.getTier(), 'ECO');

    // Even very fast frames should not upgrade while locked in manual ECO
    for (let i = 0; i < 600; i++) {
      assert.equal(mgr.recordFrame(8), false);
    }
    assert.equal(mgr.getTier(), 'ECO');

    // Switching back to AUTO allows upgrading again
    mgr.setMode('AUTO');
    assert.equal(mgr.getMode(), 'AUTO');
    assert.equal(mgr.getTier(), 'ECO');
    let upgraded = false;
    for (let i = 0; i < 600; i++) {
      if (mgr.recordFrame(8)) {
        upgraded = true;
        break;
      }
    }
    assert.equal(upgraded, true);
    assert.equal(mgr.getTier(), 'BALANCED');
  });
});
