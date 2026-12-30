export type QualityTier = 'HIGH' | 'BALANCED' | 'ECO';
export type QualityMode = 'AUTO' | QualityTier;

export interface QualitySettings {
  tier: QualityTier;
  dprCap: number;
  shadowInterval: number;
  nearLodDistSq: number;
  detailLodDistSq: number;
  rainCount: number;
  maxSimSubsteps: number;
}

export interface PerfStats {
  fps: number;
  frameTimeMs: number;
  simTimeMs: number;
  renderTimeMs: number;
  activeVehicles: number;
  pooledVehicles: number;
  drawCalls: number;
  triangles: number;
  memoryMb: number | null;
  qualityTier: QualityTier;
  qualityMode: QualityMode;
  idleSkipped: boolean;
}

export const QUALITY_PRESETS: Record<QualityTier, QualitySettings> = {
  HIGH: {
    tier: 'HIGH',
    dprCap: 2.0,
    shadowInterval: 10,
    nearLodDistSq: 175 * 175,
    detailLodDistSq: 115 * 115,
    rainCount: 620,
    maxSimSubsteps: 2,
  },
  BALANCED: {
    tier: 'BALANCED',
    dprCap: 1.5,
    shadowInterval: 18,
    nearLodDistSq: 130 * 130,
    detailLodDistSq: 78 * 78,
    rainCount: 380,
    maxSimSubsteps: 2,
  },
  ECO: {
    tier: 'ECO',
    dprCap: 1.0,
    shadowInterval: 30,
    nearLodDistSq: 92 * 92,
    detailLodDistSq: 48 * 48,
    rainCount: 200,
    maxSimSubsteps: 2,
  },
};

const DOWNGRADE_FRAME_MS = 26.0;
const UPGRADE_ECO_TO_BAL_MS = 20.0;
const UPGRADE_BAL_TO_HIGH_MS = 15.0;
const DOWNGRADE_HOLD_SEC = 1.8;
const UPGRADE_HOLD_SEC = 4.5;
const COOLDOWN_SEC = 1.5;
const EMA_ALPHA = 0.12;
const MAX_VALID_SAMPLE_MS = 200;

export class AdaptiveQualityManager {
  private mode: QualityMode;
  private tier: QualityTier;
  private emaFrameMs: number;
  private slowAccumSec = 0;
  private fastAccumSec = 0;
  private cooldownSec = 0;

  constructor(initialMode: QualityMode = 'AUTO', initialTier: QualityTier = 'HIGH') {
    this.mode = initialMode;
    this.tier = initialMode === 'AUTO' ? initialTier : initialMode;
    this.emaFrameMs = 16.67;
  }

  public getMode(): QualityMode {
    return this.mode;
  }

  public getTier(): QualityTier {
    return this.tier;
  }

  public getSettings(): QualitySettings {
    return QUALITY_PRESETS[this.tier];
  }

  public getEmaFrameMs(): number {
    return this.emaFrameMs;
  }

  public setMode(mode: QualityMode): QualitySettings {
    this.mode = mode;
    this.slowAccumSec = 0;
    this.fastAccumSec = 0;
    this.cooldownSec = 0;
    if (mode !== 'AUTO') {
      this.tier = mode;
    }
    return QUALITY_PRESETS[this.tier];
  }

  /**
   * Feeds a measured frame duration (ms) into the adaptive controller.
   * Returns true if the active quality tier changed.
   */
  public recordFrame(frameMs: number): boolean {
    if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > MAX_VALID_SAMPLE_MS) {
      return false;
    }

    this.emaFrameMs = this.emaFrameMs * (1 - EMA_ALPHA) + frameMs * EMA_ALPHA;

    if (this.mode !== 'AUTO') {
      return false;
    }

    const dtSec = Math.min(0.1, frameMs / 1000);
    if (this.cooldownSec > 0) {
      this.cooldownSec = Math.max(0, this.cooldownSec - dtSec);
      return false;
    }

    // Downgrade path on sustained heavy frame times
    if (this.emaFrameMs > DOWNGRADE_FRAME_MS) {
      this.fastAccumSec = 0;
      this.slowAccumSec += dtSec;
      if (this.slowAccumSec >= DOWNGRADE_HOLD_SEC && this.tier !== 'ECO') {
        this.tier = this.tier === 'HIGH' ? 'BALANCED' : 'ECO';
        this.slowAccumSec = 0;
        this.cooldownSec = COOLDOWN_SEC;
        return true;
      }
      return false;
    }

    // Upgrade path on sustained fast frame times (with tier-specific thresholds)
    const upgradeThreshold = this.tier === 'ECO' ? UPGRADE_ECO_TO_BAL_MS : UPGRADE_BAL_TO_HIGH_MS;
    if (this.tier !== 'HIGH' && this.emaFrameMs < upgradeThreshold) {
      this.slowAccumSec = 0;
      this.fastAccumSec += dtSec;
      if (this.fastAccumSec >= UPGRADE_HOLD_SEC) {
        this.tier = this.tier === 'ECO' ? 'BALANCED' : 'HIGH';
        this.fastAccumSec = 0;
        this.cooldownSec = COOLDOWN_SEC;
        return true;
      }
      return false;
    }

    // Inside hysteresis deadband — gently decay both accumulators so brief hiccups don't trigger shifts
    this.slowAccumSec = Math.max(0, this.slowAccumSec - dtSec * 0.5);
    this.fastAccumSec = Math.max(0, this.fastAccumSec - dtSec * 0.5);
    return false;
  }
}
