import {
  ALL_RED_DURATION_SEC,
  APPROACH_DETECT_DIST,
  CAR_COLORS,
  CORRIDORS,
  CROSSWALK_OUTER,
  DENSITY_PRESETS,
  DESPAWN_X,
  DESPAWN_Z_NORTH,
  DESPAWN_Z_SOUTH,
  DIRECTIONS,
  DIR_LABELS,
  EMERGENCY_ALL_RED_SEC,
  EMERGENCY_YELLOW_SEC,
  FIRE_STATION_ACCESS,
  FIRE_STATION_JUNCTION,
  HALF_ROAD,
  HOSPITAL_ACCESS,
  HOSPITAL_JUNCTIONS,
  HOSPITAL_NAMES,
  JUNCTION_COORDS,
  JUNCTION_IDS,
  JUNCTION_LABELS,
  JUNCTION_NEIGHBORS,
  LEFT_TURN_DIR,
  LOOP_TURN_X,
  LOOP_TURN_Z_NORTH,
  LOOP_TURN_Z_SOUTH,
  MAX_GREEN_SEC,
  MAX_VEHICLES,
  MIN_GREEN_SEC,
  OPPOSITE_DIR,
  RIGHT_TURN_DIR,
  ROAD_AXIS_X,
  ROAD_AXIS_Z,
  STOP_GAP,
  STOP_LINE_DIST,
  TIME_OF_DAY_PROFILES,
  TRAVEL_VECTORS,
  TWO_WHEELER_COLORS,
  VAN_COLORS,
  VEHICLE_SPECS,
  WEATHER_PROFILES,
  YELLOW_DURATION_SEC,
  computeEnvironmentDemand,
  directionToAxis,
  factorToDensityPreset,
  getLaneOffset,
  type CorridorDef,
} from './constants';
import {
  computeExitRoadStatus,
  computeSharedNetworkState,
  findShortestSafeRoute,
  getDirectionBetweenJunctions,
} from './networkCoordinator';
import type {
  ActiveTimelineEvent,
  ActivityEvent,
  AmbulanceTelemetry,
  Axis,
  CongestionLevel,
  Direction,
  DriverAlert,
  EmergencyKind,
  EmergencyRouteInfo,
  JunctionId,
  JunctionState,
  LaneMetrics,
  ScheduledTimelineAction,
  SignalLight,
  SignalPhase,
  SimulationSnapshot,
  SimulationState,
  TimeOfDay,
  TimelineCategory,
  TrafficDensityPreset,
  Vehicle,
  VehicleType,
  WeatherCondition,
} from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function getSignalForDirection(phase: SignalPhase, approachDir: Direction): SignalLight {
  const isNS = approachDir === 'N' || approachDir === 'S';
  switch (phase) {
    case 'NS_GREEN':
      return isNS ? 'GREEN' : 'RED';
    case 'NS_YELLOW':
      return isNS ? 'YELLOW' : 'RED';
    case 'EW_GREEN':
      return isNS ? 'RED' : 'GREEN';
    case 'EW_YELLOW':
      return isNS ? 'RED' : 'YELLOW';
    case 'ALL_RED_TO_EW':
    case 'ALL_RED_TO_NS':
      return 'RED';
  }
}

export function hasConflictingGreen(phase: SignalPhase): boolean {
  const ns = getSignalForDirection(phase, 'N') === 'GREEN' || getSignalForDirection(phase, 'S') === 'GREEN';
  const ew = getSignalForDirection(phase, 'E') === 'GREEN' || getSignalForDirection(phase, 'W') === 'GREEN';
  return ns && ew;
}

export function getCongestionLevel(pct: number): CongestionLevel {
  if (pct >= 76) return 'CRITICAL';
  if (pct >= 52) return 'HIGH';
  if (pct >= 26) return 'MODERATE';
  return 'LOW';
}

export function getNextPlannedPhase(phase: SignalPhase): SignalPhase {
  switch (phase) {
    case 'NS_GREEN':
      return 'NS_YELLOW';
    case 'NS_YELLOW':
      return 'ALL_RED_TO_EW';
    case 'ALL_RED_TO_EW':
      return 'EW_GREEN';
    case 'EW_GREEN':
      return 'EW_YELLOW';
    case 'EW_YELLOW':
      return 'ALL_RED_TO_NS';
    case 'ALL_RED_TO_NS':
      return 'NS_GREEN';
  }
}

export function computeAxisPriorityScore(params: {
  queue: number;
  approaching: number;
  maxWait: number;
  congestionPct: number;
  upstreamPlatoonBonus?: number;
  downstreamOccupancyPenalty?: number;
  exitCapacityRatio?: number;
  driverBoost?: boolean;
}): number {
  const capRatio = clamp(params.exitCapacityRatio ?? 1.0, 0.08, 1.0);
  const rawDemand =
    params.queue * 3.0 +
    params.maxWait * 0.45 +
    params.approaching * 1.4 +
    params.congestionPct * 0.08 +
    (params.upstreamPlatoonBonus ?? 0) * 1.2 +
    (params.driverBoost ? 2.5 : 0);
  const afterPenalty = rawDemand - (params.downstreamOccupancyPenalty ?? 0) * 1.65;
  // Scale actionable priority by available downstream exit space so blocked lanes cannot hog green
  const actionable = Math.max(0, afterPenalty) * capRatio;
  return Math.round(actionable * 10) / 10;
}

export function calculateAdaptiveGreenDuration(params: {
  activeQueue: number;
  activeApproaching: number;
  activeMaxWait: number;
  opposingQueue: number;
  opposingMaxWait: number;
  upstreamPlatoonBonus: number;
  downstreamOccupancyPenalty: number;
  exitCapacityRatio?: number;
  driverBoost: boolean;
}): { duration: number; reason: string; priorityScore: number } {
  const {
    activeQueue,
    activeApproaching,
    activeMaxWait,
    opposingQueue,
    opposingMaxWait,
    upstreamPlatoonBonus,
    downstreamOccupancyPenalty,
    driverBoost,
  } = params;
  const exitCap = clamp(params.exitCapacityRatio ?? 1.0, 0.0, 1.0);

  const priorityScore = computeAxisPriorityScore({
    queue: activeQueue,
    approaching: activeApproaching,
    maxWait: activeMaxWait,
    congestionPct: clamp(activeQueue * 8 + activeApproaching * 3.5 + activeMaxWait * 0.8, 0, 100),
    upstreamPlatoonBonus,
    downstreamOccupancyPenalty,
    exitCapacityRatio: exitCap,
    driverBoost,
  });

  // Severely blocked exit road: strictly meter green to minimum safe window to avoid spillback
  if (exitCap <= 0.25 && activeQueue > 0) {
    return {
      duration: MIN_GREEN_SEC,
      priorityScore,
      reason: `Metered to ${MIN_GREEN_SEC.toFixed(0)}s (score ${priorityScore}): downstream exit blocked`,
    };
  }

  const base = MIN_GREEN_SEC + 1.2;
  const demandTerm = (activeQueue * 1.85 + activeApproaching * 0.9) * Math.max(0.35, exitCap);
  const waitTerm = Math.min(5.5, activeMaxWait * 0.14);
  const coordTerm = upstreamPlatoonBonus * 1.4 - downstreamOccupancyPenalty * 1.55;
  const opposingReduction = opposingQueue > activeQueue * 1.5 ? 2.5 : 0;
  const fairnessReduction = opposingMaxWait > 22 ? 2.2 : 0;
  const driverTerm = driverBoost ? 2.0 : 0;

  const raw = base + demandTerm + waitTerm + coordTerm + driverTerm - opposingReduction - fairnessReduction;
  const duration = Math.round(clamp(raw, MIN_GREEN_SEC, MAX_GREEN_SEC) * 10) / 10;

  if (downstreamOccupancyPenalty > 2.5 || exitCap < 0.55) {
    return {
      duration,
      priorityScore,
      reason: `Metered green to ${duration.toFixed(0)}s (score ${priorityScore}, exit ${Math.round(exitCap * 100)}% open) to prevent spillback`,
    };
  }
  if (driverBoost && activeQueue <= 3) {
    return {
      duration,
      priorityScore,
      reason: `Extended to ${duration.toFixed(0)}s (score ${priorityScore}) for approaching vehicle alert`,
    };
  }
  if (activeQueue >= 7) {
    return {
      duration,
      priorityScore,
      reason: `Extended to ${duration.toFixed(0)}s (score ${priorityScore}) for heavy queue (${activeQueue} waiting)`,
    };
  }
  if (upstreamPlatoonBonus >= 2) {
    return {
      duration,
      priorityScore,
      reason: `Coordinated ${duration.toFixed(0)}s (score ${priorityScore}) for incoming platoon wave`,
    };
  }
  if (activeQueue <= 1 && activeApproaching <= 1) {
    return {
      duration,
      priorityScore,
      reason: `Shortened to ${duration.toFixed(0)}s (score ${priorityScore}) due to low lane density`,
    };
  }
  return {
    duration,
    priorityScore,
    reason: `Adaptive ${duration.toFixed(0)}s (score ${priorityScore}; ${activeQueue} queued, ${activeApproaching} approaching)`,
  };
}

function createEmptyLane(dir: Direction): LaneMetrics {
  return {
    direction: dir,
    vehicleCount: 0,
    queueLength: 0,
    approachingCount: 0,
    avgWaitTime: 0,
    maxWaitTime: 0,
    arrivalRatePerMin: 0,
    congestionPct: 0,
    congestionLevel: 'LOW',
    signal: 'RED',
  };
}

function createJunction(id: JunctionId, initialPhase: SignalPhase, initialOffset: number): JunctionState {
  const coords = JUNCTION_COORDS[id];
  const lanes: Record<Direction, LaneMetrics> = {
    N: createEmptyLane('N'),
    S: createEmptyLane('S'),
    E: createEmptyLane('E'),
    W: createEmptyLane('W'),
  };
  for (const d of DIRECTIONS) {
    lanes[d].signal = getSignalForDirection(initialPhase, d);
  }
  return {
    id,
    name: coords.name,
    x: coords.x,
    z: coords.z,
    phase: initialPhase,
    phaseElapsed: initialOffset,
    phaseDuration: 12,
    minGreen: MIN_GREEN_SEC,
    maxGreen: MAX_GREEN_SEC,
    lanes,
    totalVehicles: 0,
    totalQueued: 0,
    vehiclesInJunction: 0,
    congestionPct: 0,
    congestionLevel: 'LOW',
    avgWaitTime: 0,
    nextPlannedPhase: getNextPlannedPhase(initialPhase),
    priorityScoreNS: 0,
    priorityScoreEW: 0,
    greenExtensionActive: false,
    aiReevalTimer: 0,
    lastDecisionReason:
      initialPhase === 'NS_GREEN'
        ? 'Initial North-South adaptive balancing cycle'
        : 'Initial East-West coordinated offset cycle',
    lastDecisionTime: 0,
    emergencyOverride: false,
    emergencyAxis: null,
    coordinatedNote: 'Synchronized with 8-junction controller',
    driverBoostAxis: null,
    driverBoostTimer: 0,
    throughputCount: 0,
    arrivalTimestamps: { N: [], S: [], E: [], W: [] },
  };
}

function pushTimelineEvent(
  state: SimulationState,
  category: TimelineCategory,
  junctionId: JunctionId | 'NETWORK',
  title: string,
  detail: string
) {
  state.nextEventSeq += 1;
  state.activeTimeline.unshift({
    id: `tl-${state.nextEventSeq}`,
    time: state.simTime,
    category,
    junctionId,
    title,
    detail,
    executed: true,
  });
  if (state.activeTimeline.length > 40) {
    state.activeTimeline.length = 40;
  }
}

function pushActivity(
  state: SimulationState,
  category: ActivityEvent['category'],
  junctionId: JunctionId | 'NETWORK',
  title: string,
  detail: string
) {
  state.nextEventSeq += 1;
  state.activityFeed.unshift({
    id: `ev-${state.nextEventSeq}`,
    time: state.simTime,
    category,
    junctionId,
    title,
    detail,
  });
  if (state.activityFeed.length > 56) {
    state.activityFeed.length = 56;
  }
  const tlCat: TimelineCategory =
    category === 'ADAPTIVE'
      ? 'SIGNAL'
      : category === 'COORDINATION'
        ? 'COORDINATION'
        : category === 'EMERGENCY'
          ? 'EMERGENCY'
          : category === 'DRIVER'
            ? 'DRIVER'
            : 'SYSTEM';
  pushTimelineEvent(state, tlCat, junctionId, title, detail);
}

function pickVehicleType(rng: () => number): VehicleType {
  const r = rng();
  if (r < 0.21) return 'car';
  if (r < 0.31) return 'suv';
  if (r < 0.44) return 'motorcycle';
  if (r < 0.54) return 'scooter';
  if (r < 0.64) return 'auto_rickshaw';
  if (r < 0.73) return 'van';
  if (r < 0.80) return 'mini_bus';
  if (r < 0.87) return 'city_bus';
  if (r < 0.93) return 'bus';
  return 'lorry';
}

function pickTurnIntentForLane(
  rng: () => number,
  type: VehicleType,
  laneIndex: 0 | 1,
  fromJunction: JunctionId,
  travelDir: Direction
): 'STRAIGHT' | 'RIGHT' | 'LEFT' {
  if (type === 'ambulance' || type === 'fire_engine') return 'STRAIGHT';
  const hasStraight = Boolean(JUNCTION_NEIGHBORS[fromJunction]?.[travelDir]);
  const rightDir = RIGHT_TURN_DIR[travelDir];
  const leftDir = LEFT_TURN_DIR[travelDir];
  const hasRight = Boolean(JUNCTION_NEIGHBORS[fromJunction]?.[rightDir]);
  const hasLeft = Boolean(JUNCTION_NEIGHBORS[fromJunction]?.[leftDir]);
  const r = rng();

  // Inner lane (0) serves STRAIGHT + LEFT turns; Outer lane (1) serves STRAIGHT + RIGHT turns
  if (laneIndex === 0) {
    if (hasLeft && (!hasStraight || r < 0.4)) return 'LEFT';
    return 'STRAIGHT';
  }
  if (hasRight && (!hasStraight || r < 0.42)) return 'RIGHT';
  return 'STRAIGHT';
}

function pickVehicleColor(type: VehicleType, seq: number): string {
  switch (type) {
    case 'ambulance':
      return '#f8fafc';
    case 'fire_engine':
      return '#dc2626';
    case 'auto_rickshaw':
      return '#eab308';
    case 'city_bus':
      return '#15803d';
    case 'mini_bus':
      return '#d97706';
    case 'bus':
      return '#1d4ed8';
    case 'lorry':
      return '#475569';
    case 'suv':
      return ['#1e293b', '#334155', '#e2e8f0', '#0f4c5c', '#5c2b29', '#3f4d3b'][seq % 6];
    case 'van':
      return VAN_COLORS[seq % VAN_COLORS.length];
    case 'motorcycle':
    case 'scooter':
      return TWO_WHEELER_COLORS[seq % TWO_WHEELER_COLORS.length];
    case 'car':
    default:
      return CAR_COLORS[seq % CAR_COLORS.length];
  }
}

function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

let runtimeRng = createSeededRng(42071);

export function createVehicleAt(
  state: SimulationState,
  corridor: CorridorDef,
  type: VehicleType,
  offsetAlong = 0,
  laneIndex?: 0 | 1,
  explicitTurn?: 'STRAIGHT' | 'RIGHT' | 'LEFT'
): Vehicle {
  state.nextVehicleSeq += 1;
  const spec = VEHICLE_SPECS[type];
  const vec = TRAVEL_VECTORS[corridor.travelDir];
  const isEmergency = type === 'ambulance' || type === 'fire_engine';
  const chosenLane: 0 | 1 =
    isEmergency
      ? 0
      : laneIndex !== undefined
        ? laneIndex
        : (state.nextVehicleSeq % 2) as 0 | 1;

  const off = getLaneOffset(corridor.travelDir, chosenLane);
  const startBaseX = corridor.axis === 'EW' ? corridor.spawnX : corridor.centerX + off.ox;
  const startBaseZ = corridor.axis === 'NS' ? corridor.spawnZ : corridor.centerZ + off.oz;

  const x = startBaseX + vec.dx * offsetAlong;
  const z = startBaseZ + vec.dz * offsetAlong;

  const turnIntent =
    explicitTurn ??
    pickTurnIntentForLane(runtimeRng, type, chosenLane, corridor.route[0], corridor.travelDir);

  const prefixMap: Record<VehicleType, string> = {
    motorcycle: 'MTC',
    scooter: 'SCT',
    car: 'CAR',
    suv: 'SUV',
    auto_rickshaw: 'AUT',
    van: 'VAN',
    mini_bus: 'MNB',
    city_bus: 'CTB',
    bus: 'BUS',
    lorry: 'LRY',
    ambulance: 'AMB',
    fire_engine: 'FIR',
  };

  return {
    id: `${prefixMap[type]}-${String(state.nextVehicleSeq).padStart(3, '0')}`,
    type,
    x,
    z,
    heading: vec.heading,
    dir: corridor.travelDir,
    approachDir: OPPOSITE_DIR[corridor.travelDir],
    speed: spec.maxSpeed * 0.72,
    maxSpeed: spec.maxSpeed,
    accel: spec.accel,
    decel: spec.decel,
    length: spec.length,
    width: spec.width,
    height: spec.height,
    laneIndex: chosenLane,
    laneShift: 0,
    targetLaneShift: 0,
    color: pickVehicleColor(type, state.nextVehicleSeq),
    waitTime: 0,
    totalWaitTime: 0,
    isStopped: false,
    route: [...corridor.route],
    routeIndex: 0,
    passedJunctions: [],
    turnIntent,
    turning: false,
    isLoopTurn: false,
    turnProgress: 0,
    turnStartX: 0,
    turnStartZ: 0,
    turnEndX: 0,
    turnEndZ: 0,
    turnCtrlX: 0,
    turnCtrlZ: 0,
    turnTargetDir: null,
    turnWaitTime: 0,
    isPriority: type === 'ambulance' || type === 'fire_engine',
    alertedFor: null,
  };
}

// Zero-allocation fixed spatial hash grid covering the full 8-junction 4x2 world (-192..+192)
const GRID_MIN = -192;
const GRID_CELL_SIZE = 16;
const GRID_DIM = 24; // 24 * 16 = 384m span (-192..+192)
const spatialBuckets: Vehicle[][] = Array.from({ length: GRID_DIM * GRID_DIM }, () => []);
const bucketUsedStamp = new Uint8Array(GRID_DIM * GRID_DIM);
const usedBucketList: number[] = [];
const _queryBuf: Vehicle[] = [];
const _queryBufAlt: Vehicle[] = [];
const _toRemoveSet = new Set<string>();
const MOVE_FRACS = [1.0, 0.6, 0.3, 0.1] as const;
const LOOP_SAMPLES = [0.12, 0.28, 0.5, 0.75, 1.0] as const;

function getGridCellIndex(x: number, z: number): number {
  let cx = Math.floor((x - GRID_MIN) / GRID_CELL_SIZE);
  let cz = Math.floor((z - GRID_MIN) / GRID_CELL_SIZE);
  if (cx < 0) cx = 0;
  else if (cx >= GRID_DIM) cx = GRID_DIM - 1;
  if (cz < 0) cz = 0;
  else if (cz >= GRID_DIM) cz = GRID_DIM - 1;
  return cz * GRID_DIM + cx;
}

function rebuildSpatialGrid(vehicles: Vehicle[]): void {
  for (let i = 0; i < usedBucketList.length; i++) {
    const idx = usedBucketList[i];
    spatialBuckets[idx].length = 0;
    bucketUsedStamp[idx] = 0;
  }
  usedBucketList.length = 0;
  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    const idx = getGridCellIndex(v.x, v.z);
    if (bucketUsedStamp[idx] === 0) {
      bucketUsedStamp[idx] = 1;
      usedBucketList.push(idx);
    }
    spatialBuckets[idx].push(v);
  }
}

function moveInSpatialGrid(v: Vehicle, oldX: number, oldZ: number): void {
  const oldIdx = getGridCellIndex(oldX, oldZ);
  const newIdx = getGridCellIndex(v.x, v.z);
  if (oldIdx === newIdx) return;
  const oldBucket = spatialBuckets[oldIdx];
  const pos = oldBucket.indexOf(v);
  if (pos >= 0) {
    oldBucket[pos] = oldBucket[oldBucket.length - 1];
    oldBucket.pop();
  }
  if (bucketUsedStamp[newIdx] === 0) {
    bucketUsedStamp[newIdx] = 1;
    usedBucketList.push(newIdx);
  }
  spatialBuckets[newIdx].push(v);
}

function querySpatialBox(minX: number, minZ: number, maxX: number, maxZ: number, out: Vehicle[]): Vehicle[] {
  out.length = 0;
  let cx0 = Math.floor((minX - GRID_MIN) / GRID_CELL_SIZE);
  let cx1 = Math.floor((maxX - GRID_MIN) / GRID_CELL_SIZE);
  let cz0 = Math.floor((minZ - GRID_MIN) / GRID_CELL_SIZE);
  let cz1 = Math.floor((maxZ - GRID_MIN) / GRID_CELL_SIZE);
  if (cx0 < 0) cx0 = 0;
  if (cx1 >= GRID_DIM) cx1 = GRID_DIM - 1;
  if (cz0 < 0) cz0 = 0;
  if (cz1 >= GRID_DIM) cz1 = GRID_DIM - 1;
  for (let cz = cz0; cz <= cz1; cz++) {
    const rowOff = cz * GRID_DIM;
    for (let cx = cx0; cx <= cx1; cx++) {
      const bucket = spatialBuckets[rowOff + cx];
      for (let i = 0; i < bucket.length; i++) {
        out.push(bucket[i]);
      }
    }
  }
  return out;
}

export function vehiclesOverlapOBB(
  a: { x: number; z: number; heading: number; length: number; width: number },
  b: { x: number; z: number; heading: number; length: number; width: number },
  pad = 0
): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  // Fast bounding-circle rejection
  const maxR = (a.length + b.length) * 0.55 + pad + 0.5;
  if (dx * dx + dz * dz > maxR * maxR) return false;

  const sinA = Math.sin(a.heading);
  const cosA = Math.cos(a.heading);
  const sinB = Math.sin(b.heading);
  const cosB = Math.cos(b.heading);

  const ahl = a.length * 0.5 + pad;
  const ahw = a.width * 0.5 + pad;
  const bhl = b.length * 0.5 + pad;
  const bhw = b.width * 0.5 + pad;

  // Inline 4 SAT axes (zero temporary array allocation):
  // Axis 0: A forward (sinA, cosA)
  let c1 = Math.abs(sinB * sinA + cosB * cosA);
  let c2 = Math.abs(cosB * sinA - sinB * cosA);
  if (Math.abs(dx * sinA + dz * cosA) >= ahl + bhl * c1 + bhw * c2) return false;

  // Axis 1: A right (cosA, -sinA)
  c1 = Math.abs(sinB * cosA - cosB * sinA);
  c2 = Math.abs(cosB * cosA + sinB * sinA);
  if (Math.abs(dx * cosA - dz * sinA) >= ahw + bhl * c1 + bhw * c2) return false;

  // Axis 2: B forward (sinB, cosB)
  c1 = Math.abs(sinA * sinB + cosA * cosB);
  c2 = Math.abs(cosA * sinB - sinA * cosB);
  if (Math.abs(dx * sinB + dz * cosB) >= bhl + ahl * c1 + ahw * c2) return false;

  // Axis 3: B right (cosB, -sinB)
  c1 = Math.abs(sinA * cosB - cosA * sinB);
  c2 = Math.abs(cosA * cosB + sinA * sinB);
  if (Math.abs(dx * cosB - dz * sinB) >= bhw + ahl * c1 + ahw * c2) return false;

  return true;
}

const _probeOBB = { x: 0, z: 0, heading: 0, length: 0, width: 0 };

function wouldCollideAt(
  _vehicles: Vehicle[],
  self: Vehicle,
  candX: number,
  candZ: number,
  candHeading: number,
  pad = 0.24
): boolean {
  _probeOBB.x = candX;
  _probeOBB.z = candZ;
  _probeOBB.heading = candHeading;
  _probeOBB.length = self.length;
  _probeOBB.width = self.width;
  const r = self.length * 0.55 + 5.0 + pad;
  let cx0 = Math.floor((candX - r - GRID_MIN) / GRID_CELL_SIZE);
  let cx1 = Math.floor((candX + r - GRID_MIN) / GRID_CELL_SIZE);
  let cz0 = Math.floor((candZ - r - GRID_MIN) / GRID_CELL_SIZE);
  let cz1 = Math.floor((candZ + r - GRID_MIN) / GRID_CELL_SIZE);
  if (cx0 < 0) cx0 = 0;
  if (cx1 >= GRID_DIM) cx1 = GRID_DIM - 1;
  if (cz0 < 0) cz0 = 0;
  if (cz1 >= GRID_DIM) cz1 = GRID_DIM - 1;
  for (let cz = cz0; cz <= cz1; cz++) {
    const rowOff = cz * GRID_DIM;
    for (let cx = cx0; cx <= cx1; cx++) {
      const bucket = spatialBuckets[rowOff + cx];
      for (let i = 0; i < bucket.length; i++) {
        const other = bucket[i];
        if (other.id === self.id) continue;
        if (vehiclesOverlapOBB(_probeOBB, other, pad)) {
          return true;
        }
      }
    }
  }
  return false;
}

function isAreaClearOBB(
  _vehicles: Vehicle[],
  selfId: string | null,
  x: number,
  z: number,
  heading: number,
  length: number,
  width: number,
  pad = 0.5
): boolean {
  _probeOBB.x = x;
  _probeOBB.z = z;
  _probeOBB.heading = heading;
  _probeOBB.length = length;
  _probeOBB.width = width;
  const r = Math.max(length, width) * 0.6 + 5.5 + pad;
  const nearby = querySpatialBox(x - r, z - r, x + r, z + r, _queryBuf);
  for (let i = 0; i < nearby.length; i++) {
    const other = nearby[i];
    if (selfId !== null && other.id === selfId) continue;
    if (vehiclesOverlapOBB(_probeOBB, other, pad)) {
      return false;
    }
  }
  return true;
}

function isSpawnClear(
  vehicles: Vehicle[],
  x: number,
  z: number,
  dir: Direction,
  minClearance: number
): boolean {
  const vec = TRAVEL_VECTORS[dir];
  _probeOBB.x = x;
  _probeOBB.z = z;
  _probeOBB.heading = vec.heading;
  _probeOBB.length = Math.max(2.0, minClearance);
  _probeOBB.width = 2.6;
  // Query local spatial bucket region (safe even if caller didn't rebuild yet if grid is warm,
  // but initial seeding passes few vehicles so fallback handles empty grid cleanly)
  const r = _probeOBB.length * 0.6 + 6.0;
  const nearby = vehicles.length > 0 ? querySpatialBox(x - r, z - r, x + r, z + r, _queryBuf) : vehicles;
  for (let i = 0; i < nearby.length; i++) {
    if (vehiclesOverlapOBB(_probeOBB, nearby[i], 0.45)) {
      return false;
    }
  }
  return true;
}

export function createInitialSimulationState(): SimulationState {
  runtimeRng = createSeededRng(42071);

  const initDemand = computeEnvironmentDemand('NORMAL', 'AFTERNOON', 'CLEAR');
  const state: SimulationState = {
    running: true,
    speedMultiplier: 1,
    simTime: 0,
    densityFactor: DENSITY_PRESETS.NORMAL.factor,
    trafficDensity: 'NORMAL',
    timeOfDay: 'AFTERNOON',
    weather: 'CLEAR',
    targetVehicles: initDemand.targetVehicles,
    effectiveSpawnRate: initDemand.spawnRate,
    spawnAccumulator: 0,
    junctions: {
      // Stagger phases in checkerboard across the 4x2 grid for smooth green-wave coordination
      J1: createJunction('J1', 'NS_GREEN', 0),
      J2: createJunction('J2', 'EW_GREEN', 1.6),
      J3: createJunction('J3', 'NS_GREEN', 2.4),
      J4: createJunction('J4', 'EW_GREEN', 1.0),
      J5: createJunction('J5', 'EW_GREEN', 1.4),
      J6: createJunction('J6', 'NS_GREEN', 0.6),
      J7: createJunction('J7', 'EW_GREEN', 2.2),
      J8: createJunction('J8', 'NS_GREEN', 0.8),
    },
    vehicles: [],
    ambulance: null,
    parkedAmbulance: null,
    fireEngine: null,
    driverAlerts: [],
    activityFeed: [],
    phaseHistory: [],
    emergencyHistory: [],
    densityHistory: [],
    sharedNetwork: null,
    activeTimeline: [],
    scheduledActions: [],
    totalThroughput: 0,
    nextVehicleSeq: 100,
    nextEventSeq: 0,
    lastSampleTime: -1,
    lastDriverAlertTime: -8,
    lastCoordCheckTime: 0,
    lastBlockageAlertKeyTime: {},
    lastCongestionAlertKeyTime: {},
    coordinationMode: '8-Junction Green-Wave Sync',
  };

  // Seed balanced traffic across ALL 8 junctions, ALL 12 corridors, and BOTH inner (0) & outer (1) lanes
  const guaranteedMix: VehicleType[] = [
    'car',
    'motorcycle',
    'suv',
    'auto_rickshaw',
    'scooter',
    'city_bus',
    'van',
    'mini_bus',
    'lorry',
    'bus',
    'car',
    'suv',
  ];
  let mixIdx = 0;
  // Clear any stale spatial grid entries from a prior simulation instance (e.g., on Reset)
  rebuildSpatialGrid([]);

  const seedEW = [14, 42, 76, 114, 152, 190, 228, 266, 290];
  const seedNS = [14, 46, 82, 116, 146];
  for (const corridor of CORRIDORS) {
    const seedPositions = corridor.axis === 'EW' ? seedEW : seedNS;
    seedPositions.forEach((off, idx) => {
      const laneIdx = (idx % 2) as 0 | 1;
      const type = guaranteedMix[mixIdx % guaranteedMix.length];
      mixIdx += 1;
      const v = createVehicleAt(state, corridor, type, off, laneIdx);
      const vec = TRAVEL_VECTORS[corridor.travelDir];
      // Advance routeIndex past any junctions already behind initial spawn offset
      while (v.routeIndex < v.route.length) {
        const jCoord = JUNCTION_COORDS[v.route[v.routeIndex]];
        const past = (v.x - jCoord.x) * vec.dx + (v.z - jCoord.z) * vec.dz > 9;
        if (past) {
          v.passedJunctions.push(v.route[v.routeIndex]);
          v.routeIndex += 1;
        } else {
          break;
        }
      }
      if (isSpawnClear(state.vehicles, v.x, v.z, v.dir, v.length + 3.2)) {
        state.vehicles.push(v);
        spatialBuckets[getGridCellIndex(v.x, v.z)].push(v);
      }
    });
  }

  rebuildSpatialGrid(state.vehicles);
  recomputeMetrics(state);
  recordDensitySample(state);

  pushActivity(
    state,
    'SYSTEM',
    'NETWORK',
    'SmartFlow 8-junction controller initialized',
    'All eight junctions synchronized across 64 active dual-lane approaches with 4 hospital hubs & J8 Fire Station'
  );
  pushActivity(
    state,
    'COORDINATION',
    'J2',
    '4×2 Grid green-wave active',
    'Wider 18.6m engineered roads & roundabout aprons connect J1–J8 with spillback protection, hospital bays, and fire dispatch'
  );

  // Genuine 18-second warm-up so charts, queues, arrival rates, and phase histories are live on load
  for (let i = 0; i < 180; i++) {
    stepSimulation(state, 0.1);
  }
  state.lastDriverAlertTime = state.simTime - 10;

  return state;
}

function getTargetJunctionForVehicle(v: Vehicle, state: SimulationState): JunctionState | null {
  if (v.routeIndex >= v.route.length) return null;
  return state.junctions[v.route[v.routeIndex]];
}

function signedDistanceToStopLine(v: Vehicle, j: JunctionState): number {
  const vec = TRAVEL_VECTORS[v.dir];
  const stopX = j.x - vec.dx * STOP_LINE_DIST;
  const stopZ = j.z - vec.dz * STOP_LINE_DIST;
  return (stopX - v.x) * vec.dx + (stopZ - v.z) * vec.dz - v.length * 0.5;
}

function getDistanceToJunctionCenter(v: Vehicle, j: JunctionState): number {
  const vec = TRAVEL_VECTORS[v.dir];
  return (j.x - v.x) * vec.dx + (j.z - v.z) * vec.dz;
}

interface ExitCapacityMetrics {
  count: number;
  stopped: number;
  nearExitStopped: number;
  capacityRatio: number; // 0.0 (completely full/blocked) -> 1.0 (wide open)
}

const EXIT_DIR_INDEX: Record<Direction, number> = { N: 0, S: 1, E: 2, W: 3 };
const JUNCTION_INDEX: Record<JunctionId, number> = JUNCTION_IDS.reduce((acc, id, idx) => {
  acc[id] = idx;
  return acc;
}, {} as Record<JunctionId, number>);

const _exitCacheSlots = new Array<ExitCapacityMetrics>(JUNCTION_IDS.length * 4);
const _exitCacheTokens = new Int32Array(JUNCTION_IDS.length * 4);
let _exitCacheState: SimulationState | null = null;
let globalSubstepToken = 1;

function invalidateExitStatusCache(state: SimulationState): void {
  globalSubstepToken++;
  if (_exitCacheState !== state || globalSubstepToken >= 0x3fffffff) {
    _exitCacheState = state;
    _exitCacheTokens.fill(0);
    globalSubstepToken = 1;
  }
}

function getExitCapacityMetrics(
  state: SimulationState,
  fromId: JunctionId,
  travelDir: Direction
): ExitCapacityMetrics {
  if (_exitCacheState !== state) {
    _exitCacheState = state;
    _exitCacheTokens.fill(0);
  }
  const slotIdx = JUNCTION_INDEX[fromId] * 4 + EXIT_DIR_INDEX[travelDir];
  if (_exitCacheTokens[slotIdx] === globalSubstepToken) {
    return _exitCacheSlots[slotIdx];
  }
  const computed = computeExitRoadStatus(state, fromId, travelDir);
  _exitCacheSlots[slotIdx] = computed;
  _exitCacheTokens[slotIdx] = globalSubstepToken;
  return computed;
}

function countDownstreamOccupancy(
  state: SimulationState,
  fromId: JunctionId,
  travelDir: Direction
): number {
  return getExitCapacityMetrics(state, fromId, travelDir).count;
}

function getAxisExitStatus(state: SimulationState, id: JunctionId, axis: Axis): {
  avgCapacity: number;
  maxDown: number;
  penalty: number;
  fullyBlocked: boolean;
} {
  const dirs: Direction[] = axis === 'NS' ? ['N', 'S'] : ['E', 'W'];
  const m0 = getExitCapacityMetrics(state, id, dirs[0]);
  const m1 = getExitCapacityMetrics(state, id, dirs[1]);
  const avgCapacity = (m0.capacityRatio + m1.capacityRatio) * 0.5;
  const maxDown = Math.max(m0.count, m1.count);
  const penalty = Math.max(
    m0.count >= 4 ? (m0.count - 3) * 1.15 : 0,
    m1.count >= 4 ? (m1.count - 3) * 1.15 : 0
  ) + (m0.nearExitStopped + m1.nearExitStopped) * 1.4;
  const fullyBlocked = m0.capacityRatio <= 0.24 && m1.capacityRatio <= 0.24;
  return { avgCapacity, maxDown, penalty, fullyBlocked };
}

interface LaneAcc {
  count: number;
  queue: number;
  approaching: number;
  waitSum: number;
  waitMax: number;
}

function recomputeMetrics(state: SimulationState) {
  const jCount = JUNCTION_IDS.length;
  const inBoxCounts = new Int16Array(jCount);
  const allLaneData: Array<Record<Direction, LaneAcc>> = new Array(jCount);
  for (let ji = 0; ji < jCount; ji++) {
    allLaneData[ji] = {
      N: { count: 0, queue: 0, approaching: 0, waitSum: 0, waitMax: 0 },
      S: { count: 0, queue: 0, approaching: 0, waitSum: 0, waitMax: 0 },
      E: { count: 0, queue: 0, approaching: 0, waitSum: 0, waitMax: 0 },
      W: { count: 0, queue: 0, approaching: 0, waitSum: 0, waitMax: 0 },
    };
  }

  // Single O(N) pass over all vehicles across all 8 junctions
  const vehicles = state.vehicles;
  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    const vx = v.x;
    const vz = v.z;
    for (let ji = 0; ji < jCount; ji++) {
      const j = state.junctions[JUNCTION_IDS[ji]];
      if (Math.abs(vx - j.x) < CROSSWALK_OUTER && Math.abs(vz - j.z) < CROSSWALK_OUTER) {
        inBoxCounts[ji] += 1;
        break;
      }
    }
    if (v.turning) continue;
    const target = getTargetJunctionForVehicle(v, state);
    if (!target) continue;
    const dist = signedDistanceToStopLine(v, target);
    if (dist >= -2.8 && dist <= 34) {
      const d = allLaneData[JUNCTION_INDEX[target.id]][v.approachDir];
      d.count += 1;
      if (v.isStopped || (v.speed < 2.2 && dist <= 26)) {
        d.queue += 1;
      } else if (dist > 0 && dist <= APPROACH_DETECT_DIST) {
        d.approaching += 1;
      }
      if (v.waitTime > 0) {
        d.waitSum += v.waitTime;
        if (v.waitTime > d.waitMax) d.waitMax = v.waitTime;
      }
    }
  }

  for (let ji = 0; ji < jCount; ji++) {
    const id = JUNCTION_IDS[ji];
    const j = state.junctions[id];
    const laneData = allLaneData[ji];
    const inBoxCount = inBoxCounts[ji];

    let jTotal = 0;
    let jQueued = 0;
    let jWaitSum = 0;
    let jWaitCount = 0;

    for (const dir of DIRECTIONS) {
      const d = laneData[dir];
      const arrivals = j.arrivalTimestamps[dir];
      let writeIdx = 0;
      for (let i = 0; i < arrivals.length; i++) {
        if (state.simTime - arrivals[i] <= 60) {
          arrivals[writeIdx++] = arrivals[i];
        }
      }
      arrivals.length = writeIdx;
      const arrivalRate = writeIdx;
      const laneCongestion = clamp(
        Math.round(d.queue * 9.5 + d.approaching * 4.0 + d.waitMax * 1.0),
        0,
        100
      );

      j.lanes[dir] = {
        direction: dir,
        vehicleCount: d.count,
        queueLength: d.queue,
        approachingCount: d.approaching,
        avgWaitTime: d.count > 0 ? Math.round((d.waitSum / d.count) * 10) / 10 : 0,
        maxWaitTime: Math.round(d.waitMax * 10) / 10,
        arrivalRatePerMin: arrivalRate,
        congestionPct: laneCongestion,
        congestionLevel: getCongestionLevel(laneCongestion),
        signal: getSignalForDirection(j.phase, dir),
      };

      jTotal += d.count;
      jQueued += d.queue;
      jWaitSum += d.waitSum;
      jWaitCount += d.count;
    }

    j.totalVehicles = jTotal;
    j.totalQueued = jQueued;
    j.vehiclesInJunction = inBoxCount;
    j.avgWaitTime = jWaitCount > 0 ? Math.round((jWaitSum / jWaitCount) * 10) / 10 : 0;
    const jCong = clamp(
      Math.round(jQueued * 8.0 + (jTotal - jQueued) * 2.8 + j.avgWaitTime * 1.3),
      0,
      100
    );
    j.congestionPct = jCong;
    j.congestionLevel = getCongestionLevel(jCong);

    // Live weighted AI priority scores per axis factoring REAL downstream exit capacity
    const nsExit = getAxisExitStatus(state, id, 'NS');
    const ewExit = getAxisExitStatus(state, id, 'EW');

    const nsQueue = j.lanes.N.queueLength + j.lanes.S.queueLength;
    const nsAppr = j.lanes.N.approachingCount + j.lanes.S.approachingCount;
    const nsWait = Math.max(j.lanes.N.maxWaitTime, j.lanes.S.maxWaitTime);
    const nsCong = Math.round((j.lanes.N.congestionPct + j.lanes.S.congestionPct) * 0.5);

    const ewQueue = j.lanes.E.queueLength + j.lanes.W.queueLength;
    const ewAppr = j.lanes.E.approachingCount + j.lanes.W.approachingCount;
    const ewWait = Math.max(j.lanes.E.maxWaitTime, j.lanes.W.maxWaitTime);
    const ewCong = Math.round((j.lanes.E.congestionPct + j.lanes.W.congestionPct) * 0.5);

    j.priorityScoreNS = computeAxisPriorityScore({
      queue: nsQueue,
      approaching: nsAppr,
      maxWait: nsWait,
      congestionPct: nsCong,
      downstreamOccupancyPenalty: nsExit.penalty,
      exitCapacityRatio: nsExit.avgCapacity,
      driverBoost: j.driverBoostAxis === 'NS',
    });
    j.priorityScoreEW = computeAxisPriorityScore({
      queue: ewQueue,
      approaching: ewAppr,
      maxWait: ewWait,
      congestionPct: ewCong,
      downstreamOccupancyPenalty: ewExit.penalty,
      exitCapacityRatio: ewExit.avgCapacity,
      driverBoost: j.driverBoostAxis === 'EW',
    });
    j.nextPlannedPhase = getNextPlannedPhase(j.phase);
  }
}

function transitionPhase(
  state: SimulationState,
  j: JunctionState,
  nextPhase: SignalPhase,
  duration: number,
  reason: string,
  isEmergency = false
) {
  const fromPhase = j.phase;
  if (fromPhase === nextPhase) return;

  j.phase = nextPhase;
  j.phaseElapsed = 0;
  j.phaseDuration = duration;
  j.nextPlannedPhase = getNextPlannedPhase(nextPhase);
  j.greenExtensionActive = false;
  j.aiReevalTimer = 0;
  j.lastDecisionReason = reason;
  j.lastDecisionTime = state.simTime;

  for (const d of DIRECTIONS) {
    j.lanes[d].signal = getSignalForDirection(nextPhase, d);
  }

  state.phaseHistory.unshift({
    id: `ph-${++state.nextEventSeq}`,
    time: state.simTime,
    junctionId: j.id,
    fromPhase,
    toPhase: nextPhase,
    durationSec: duration,
    reason,
    isEmergency,
  });
  if (state.phaseHistory.length > 60) {
    state.phaseHistory.length = 60;
  }

  if (nextPhase === 'NS_GREEN' || nextPhase === 'EW_GREEN') {
    pushActivity(
      state,
      isEmergency ? 'EMERGENCY' : 'ADAPTIVE',
      j.id,
      `${JUNCTION_LABELS[j.id]} ${nextPhase === 'NS_GREEN' ? 'North-South' : 'East-West'} Green (${duration.toFixed(0)}s)`,
      reason
    );
  }
}

function isIntersectionOccupiedByCrossAxis(
  j: JunctionState,
  targetAxis: Axis
): boolean {
  const clearBound = CROSSWALK_OUTER + 0.35;
  const nearby = querySpatialBox(j.x - clearBound - 4, j.z - clearBound - 4, j.x + clearBound + 4, j.z + clearBound + 4, _queryBuf);
  for (let i = 0; i < nearby.length; i++) {
    const v = nearby[i];
    const halfSpan = v.length * 0.5;
    const sinH = Math.abs(Math.sin(v.heading));
    const cosH = Math.abs(Math.cos(v.heading));
    const hx = sinH * halfSpan + cosH * v.width * 0.5;
    const hz = cosH * halfSpan + sinH * v.width * 0.5;
    if (Math.abs(v.x - j.x) > clearBound + hx || Math.abs(v.z - j.z) > clearBound + hz) continue;
    // Any vehicle physically overlapping the core intersection box or zebra crossings blocks conflicting green
    const inCore = Math.abs(v.x - j.x) < HALF_ROAD + hx && Math.abs(v.z - j.z) < HALF_ROAD + hz;
    if (!inCore) continue;
    if (v.turning || directionToAxis(v.dir) !== targetAxis) {
      return true;
    }
  }
  return false;
}

function getEmergencyAxisForJunction(
  route: JunctionId[],
  jIdx: number,
  fallbackAxis: Axis,
  currentDir: Direction
): Axis {
  if (jIdx + 1 < route.length) {
    const legDir = getDirectionBetweenJunctions(route[jIdx], route[jIdx + 1]);
    if (legDir) return directionToAxis(legDir);
  }
  if (jIdx > 0) {
    const incomingDir = getDirectionBetweenJunctions(route[jIdx - 1], route[jIdx]);
    if (incomingDir) return directionToAxis(incomingDir);
  }
  return currentDir ? directionToAxis(currentDir) : fallbackAxis;
}

function processEmergencyPreemption(
  state: SimulationState,
  slot: 'ambulance' | 'fireEngine',
  targets: Partial<Record<JunctionId, Axis>>,
  targetLabels: Partial<Record<JunctionId, string>>
): void {
  const emg = state[slot];
  if (!emg) return;
  const label = slot === 'ambulance' ? 'Ambulance' : 'Fire engine';
  const broadcast =
    slot === 'ambulance'
      ? state.sharedNetwork?.ambulanceBroadcast
      : state.sharedNetwork?.fireEngineBroadcast;
  const emgVehicle = state.vehicles.find((v) => v.id === emg.vehicleId);

  if (!emgVehicle) {
    const hist = state.emergencyHistory.find((e) => e.id === emg.id);
    if (hist) {
      hist.status = 'CLEARED';
      hist.clearedAt = state.simTime;
      hist.durationSec = Math.round((state.simTime - hist.triggeredAt) * 10) / 10;
      hist.impactNote = `Cleared corridor ${emg.route.map((id) => JUNCTION_LABELS[id]).join(' → ')} safely`;
    }
    state[slot] = null;
    return;
  }

  // Release traffic signal preemption once ambulance has turned off the main road into the hospital compound
  if (slot === 'ambulance' && (emgVehicle.specialState === 'ENTERING_HOSPITAL' || emgVehicle.specialState === 'PARKED_HOSPITAL')) {
    emg.state = emgVehicle.specialState === 'PARKED_HOSPITAL' ? 'PARKED' : 'ENTERING_HOSPITAL';
    emg.nextJunction = null;
    emg.flushJunction = null;
    return;
  }

  // While fire engine is rolling out of or returning into J8 Fire Station bay
  if (slot === 'fireEngine' && emgVehicle.specialState === 'ENTERING_STATION') {
    emg.state = 'ENTERING_STATION';
    emg.nextJunction = null;
    emg.flushJunction = null;
    return;
  }
  if (slot === 'fireEngine' && emgVehicle.specialState === 'DEPARTING_STATION') {
    emg.state = 'DEPARTING_STATION';
    const firstJ = emg.route[0];
    if (firstJ && !targets[firstJ]) {
      targets[firstJ] = emg.travelAxis;
      targetLabels[firstJ] = 'fire engine';
      emg.nextJunction = firstJ;
    }
    return;
  }

  const route = emg.route;
  let nextJ: JunctionId | null = null;
  let nextJIdx = -1;
  for (let idx = 0; idx < route.length; idx++) {
    const jId = route[idx];
    if (emg.clearedJunctions.includes(jId)) continue;
    const j = state.junctions[jId];
    if (!nextJ) {
      const distCenter = emg.isMultiTurnRoute
        ? Math.hypot(j.x - emgVehicle.x, j.z - emgVehicle.z) *
          ((j.x - emgVehicle.x) * TRAVEL_VECTORS[emgVehicle.dir].dx +
            (j.z - emgVehicle.z) * TRAVEL_VECTORS[emgVehicle.dir].dz < -11
            ? -1
            : 1)
        : getDistanceToJunctionCenter(emgVehicle, j);
      const passedMultiTurn =
        Boolean(emg.isMultiTurnRoute) && emgVehicle.passedJunctions.includes(jId);
      const distFromThisJ = Math.hypot(j.x - emgVehicle.x, j.z - emgVehicle.z);
      if (
        passedMultiTurn ||
        (!emg.isMultiTurnRoute && distCenter < -11) ||
        (emg.isMultiTurnRoute && distCenter < -11 && distFromThisJ < 32)
      ) {
        emg.clearedJunctions.push(jId);
        pushActivity(
          state,
          'EMERGENCY',
          jId,
          `${label} cleared ${JUNCTION_LABELS[jId]}`,
          `${emgVehicle.id} passed ${JUNCTION_LABELS[jId]} safely; restoring adaptive signal control`
        );
        continue;
      }
      nextJ = jId;
      nextJIdx = idx;
    }

    const distCenter = getDistanceToJunctionCenter(emgVehicle, j);
    const legAxis = getEmergencyAxisForJunction(route, idx, emg.travelAxis, emgVehicle.dir);

    if (emg.isMultiTurnRoute) {
      if (idx === nextJIdx && !targets[jId]) {
        const entryAxis: Axis =
          emgVehicle.dir === 'N' || emgVehicle.dir === 'S' ? 'NS' : 'EW';
        targets[jId] =
          nextJIdx > 0
            ? getEmergencyAxisForJunction(route, nextJIdx - 1, entryAxis, emgVehicle.dir)
            : entryAxis;
        targetLabels[jId] = label.toLowerCase();
      } else if (idx === nextJIdx + 1 && !targets[jId]) {
        targets[jId] = getEmergencyAxisForJunction(route, nextJIdx, legAxis, emgVehicle.dir);
        targetLabels[jId] = label.toLowerCase();
      }
    } else if (distCenter <= 150 && !targets[jId]) {
      targets[jId] = emg.travelAxis;
      targetLabels[jId] = label.toLowerCase();
    }
  }

  const broadcastFlush = broadcast?.flushJunction ?? null;
  emg.flushJunction = broadcastFlush;
  if (broadcastFlush) {
    const flushIdx = route.indexOf(broadcastFlush);
    if (flushIdx >= 0 && !targets[broadcastFlush]) {
      targets[broadcastFlush] = getEmergencyAxisForJunction(
        route,
        flushIdx > 0 ? flushIdx - 1 : flushIdx,
        emg.travelAxis,
        emgVehicle.dir
      );
      targetLabels[broadcastFlush] = label.toLowerCase();
    }
  }

  emg.nextJunction = nextJ;

  // Transition fire engine to RETURNING once it clears its outbound mission destination
  if (
    slot === 'fireEngine' &&
    emgVehicle.originStation === 'J8' &&
    !emg.returningToStation &&
    emg.destinationJunction &&
    emg.clearedJunctions.includes(emg.destinationJunction)
  ) {
    emg.returningToStation = true;
    emg.state = 'RETURNING';
    const remaining: JunctionId[] = [...route.filter((id) => !emg.clearedJunctions.includes(id)), 'J8'];
    emg.corridorName = `Returning to J8 Fire Station via ${remaining
      .map((id) => JUNCTION_LABELS[id])
      .join(' → ')}`;
    pushActivity(
      state,
      'EMERGENCY',
      emg.destinationJunction,
      `Fire engine returning to J8 (${emgVehicle.id})`,
      `${emgVehicle.id} completed response at ${JUNCTION_LABELS[emg.destinationJunction]} · Returning via J7 → J8 Fire Station return bay`
    );
  }

  if (!nextJ) {
    // If ambulance has a destination hospital bay, keep it active until it physically parks inside the compound!
    if (slot === 'ambulance' && emgVehicle.destinationHospital && emgVehicle.specialState !== 'PARKED_HOSPITAL') {
      emg.state = 'ENTERING_HOSPITAL';
      return;
    }
    // Keep fire engine active in RETURNING phase until it physically enters J8's dedicated return bay
    if (slot === 'fireEngine' && emgVehicle.originStation === 'J8' && emgVehicle.specialState !== 'ENTERING_STATION') {
      emg.returningToStation = true;
      emg.state = 'RETURNING';
      return;
    }
    const hist = state.emergencyHistory.find((e) => e.id === emg.id);
    if (hist) {
      hist.status = 'CLEARED';
      hist.clearedAt = state.simTime;
      hist.durationSec = Math.round((state.simTime - hist.triggeredAt) * 10) / 10;
      hist.impactNote = `Cleared ${route.map((id) => JUNCTION_LABELS[id]).join(' → ')} with zero conflicting green intervals`;
    }
    pushActivity(
      state,
      'EMERGENCY',
      'NETWORK',
      `${label} emergency priority completed`,
      `${emg.vehicleId} cleared ${route.map((id) => JUNCTION_LABELS[id]).join(' → ')}. Adaptive control resumed across all 8 junctions.`
    );
    state[slot] = null;
    return;
  }

  const jNext = state.junctions[nextJ];
  const reqAxis = targets[nextJ] ?? emg.travelAxis;
  const desiredGreen: SignalPhase = reqAxis === 'NS' ? 'NS_GREEN' : 'EW_GREEN';
  if (!emg.returningToStation) {
    emg.state = jNext.phase === desiredGreen ? 'PREEMPTING' : 'TRANSITIONING';
  }
  const dist = Math.max(0, Math.hypot(jNext.x - emgVehicle.x, jNext.z - emgVehicle.z));
  emg.estimatedClearSec = Math.round((dist / Math.max(emgVehicle.maxSpeed, 10)) * 10) / 10;
}

function updateJunctionSignals(state: SimulationState, dt: number) {
  const emgTargets: Partial<Record<JunctionId, Axis>> = {};
  const emgLabels: Partial<Record<JunctionId, string>> = {};
  // Ambulance preempts first so life-safety hospital runs win ties cleanly; fire engine preempts all other junctions independently
  processEmergencyPreemption(state, 'ambulance', emgTargets, emgLabels);
  processEmergencyPreemption(state, 'fireEngine', emgTargets, emgLabels);

  for (const id of JUNCTION_IDS) {
    const j = state.junctions[id];
    j.phaseElapsed += dt;
    if (j.driverBoostTimer > 0) {
      j.driverBoostTimer = Math.max(0, j.driverBoostTimer - dt);
      if (j.driverBoostTimer === 0) j.driverBoostAxis = null;
    }

    const emergencyAxis = emgTargets[id] ?? null;
    const emgName = emgLabels[id] ?? 'emergency vehicle';
    j.emergencyOverride = emergencyAxis !== null;
    j.emergencyAxis = emergencyAxis;

    if (emergencyAxis) {
      const targetGreen: SignalPhase = emergencyAxis === 'NS' ? 'NS_GREEN' : 'EW_GREEN';
      const targetYellow: SignalPhase = emergencyAxis === 'NS' ? 'EW_YELLOW' : 'NS_YELLOW';
      const targetAllRed: SignalPhase =
        emergencyAxis === 'NS' ? 'ALL_RED_TO_NS' : 'ALL_RED_TO_EW';

      if (j.phase === targetGreen) {
        j.phaseDuration = Math.max(j.phaseDuration, j.phaseElapsed + 5);
        j.lastDecisionReason = `Priority green held for ${emgName} along ${emergencyAxis === 'NS' ? 'North-South' : 'East-West'} route`;
        j.coordinatedNote = `Emergency corridor clearance active (${emergencyAxis})`;
        continue;
      }
      if (j.phase === 'NS_GREEN' || j.phase === 'EW_GREEN') {
        transitionPhase(
          state,
          j,
          targetYellow,
          EMERGENCY_YELLOW_SEC,
          `Safe clearance transition for approaching ambulance (${emergencyAxis})`,
          true
        );
        continue;
      }
      if (j.phase === 'NS_YELLOW' || j.phase === 'EW_YELLOW') {
        if (j.phaseElapsed >= j.phaseDuration) {
          transitionPhase(
            state,
            j,
            targetAllRed,
            EMERGENCY_ALL_RED_SEC,
            `All-red safety interval before ambulance green (${emergencyAxis})`,
            true
          );
        }
        continue;
      }
      if (j.phase === 'ALL_RED_TO_NS' || j.phase === 'ALL_RED_TO_EW') {
        // Hold all-red until conflicting cross-traffic clears both the box and zebra crossings
        const boxOccupied = isIntersectionOccupiedByCrossAxis(j, emergencyAxis);
        if (j.phaseElapsed >= j.phaseDuration && (!boxOccupied || j.phaseElapsed >= 4.2)) {
          transitionPhase(
            state,
            j,
            targetGreen,
            22,
            `Emergency green granted after box clearance (${emergencyAxis})`,
            true
          );
        }
        continue;
      }
    }

    if (j.phase === 'NS_YELLOW') {
      if (j.phaseElapsed >= j.phaseDuration) {
        transitionPhase(
          state,
          j,
          'ALL_RED_TO_EW',
          ALL_RED_DURATION_SEC,
          'All-red clearance interval before East-West green'
        );
      }
      continue;
    }
    if (j.phase === 'EW_YELLOW') {
      if (j.phaseElapsed >= j.phaseDuration) {
        transitionPhase(
          state,
          j,
          'ALL_RED_TO_NS',
          ALL_RED_DURATION_SEC,
          'All-red clearance interval before North-South green'
        );
      }
      continue;
    }
    if (j.phase === 'ALL_RED_TO_EW') {
      const boxBusy = isIntersectionOccupiedByCrossAxis(j, 'EW');
      if (j.phaseElapsed >= j.phaseDuration && (!boxBusy || j.phaseElapsed >= 4.5)) {
        const { duration, reason } = computeAdaptivePlan(state, j, 'EW');
        transitionPhase(state, j, 'EW_GREEN', duration, reason);
      }
      continue;
    }
    if (j.phase === 'ALL_RED_TO_NS') {
      const boxBusy = isIntersectionOccupiedByCrossAxis(j, 'NS');
      if (j.phaseElapsed >= j.phaseDuration && (!boxBusy || j.phaseElapsed >= 4.5)) {
        const { duration, reason } = computeAdaptivePlan(state, j, 'NS');
        transitionPhase(state, j, 'NS_GREEN', duration, reason);
      }
      continue;
    }

    const activeAxis: Axis = j.phase === 'NS_GREEN' ? 'NS' : 'EW';
    const oppAxis: Axis = activeAxis === 'NS' ? 'EW' : 'NS';
    const activeDirs: Direction[] = activeAxis === 'NS' ? ['N', 'S'] : ['E', 'W'];
    const oppDirs: Direction[] = oppAxis === 'NS' ? ['N', 'S'] : ['E', 'W'];

    const activeQueue = j.lanes[activeDirs[0]].queueLength + j.lanes[activeDirs[1]].queueLength;
    const activeApproaching =
      j.lanes[activeDirs[0]].approachingCount + j.lanes[activeDirs[1]].approachingCount;
    const oppQueue = j.lanes[oppDirs[0]].queueLength + j.lanes[oppDirs[1]].queueLength;
    const oppMaxWait = Math.max(j.lanes[oppDirs[0]].maxWaitTime, j.lanes[oppDirs[1]].maxWaitTime);
    const activeScore = activeAxis === 'NS' ? j.priorityScoreNS : j.priorityScoreEW;
    const oppScore = activeAxis === 'NS' ? j.priorityScoreEW : j.priorityScoreNS;

    // Periodic mid-green AI re-evaluation (every 2.0s) including downstream exit capacity!
    j.aiReevalTimer += dt;
    if (j.aiReevalTimer >= 2.0) {
      j.aiReevalTimer = 0;
      const activeExit = getAxisExitStatus(state, j.id, activeAxis);
      const oppExit = getAxisExitStatus(state, j.id, oppAxis);

      // Early switch if active lane exits are blocked while opposing axis has space to actually move!
      if (
        j.phaseElapsed >= MIN_GREEN_SEC &&
        activeExit.fullyBlocked &&
        !oppExit.fullyBlocked &&
        oppQueue >= 1
      ) {
        transitionPhase(
          state,
          j,
          activeAxis === 'NS' ? 'NS_YELLOW' : 'EW_YELLOW',
          YELLOW_DURATION_SEC,
          `Spillback cut: ${activeAxis} exit blocked; switching to open ${oppAxis} movement (${oppQueue} waiting)`
        );
        continue;
      }

      if (
        j.phaseElapsed >= MIN_GREEN_SEC &&
        activeQueue === 0 &&
        (activeApproaching <= 1 || oppQueue >= 3) &&
        oppQueue >= 2 &&
        !oppExit.fullyBlocked
      ) {
        transitionPhase(
          state,
          j,
          activeAxis === 'NS' ? 'NS_YELLOW' : 'EW_YELLOW',
          YELLOW_DURATION_SEC,
          `Early cut: ${activeAxis === 'NS' ? 'NS' : 'EW'} cleared (score ${activeScore} vs ${oppScore}); serving ${oppQueue} waiting`
        );
        continue;
      }
      if (
        activeQueue >= 6 &&
        !activeExit.fullyBlocked &&
        activeExit.avgCapacity >= 0.45 &&
        activeScore > oppScore * 1.25 &&
        oppMaxWait < 20 &&
        j.phaseDuration < MAX_GREEN_SEC &&
        j.phaseDuration - j.phaseElapsed < 5.0
      ) {
        const extra = Math.min(3.5, MAX_GREEN_SEC - j.phaseDuration);
        if (extra >= 1.0) {
          j.phaseDuration = Math.round((j.phaseDuration + extra) * 10) / 10;
          j.greenExtensionActive = true;
          j.lastDecisionReason = `Dynamic extension +${extra.toFixed(0)}s: heavy ${activeAxis === 'NS' ? 'NS' : 'EW'} priority (score ${activeScore} vs ${oppScore})`;
          j.lastDecisionTime = state.simTime;
        }
      }
    }

    const canGapOut =
      j.phaseElapsed >= MIN_GREEN_SEC &&
      activeQueue === 0 &&
      activeApproaching === 0 &&
      oppQueue > 0;

    const fairnessOverride =
      j.phaseElapsed >= MIN_GREEN_SEC + 2.0 &&
      ((oppMaxWait >= 16 && oppQueue >= 2) || (oppMaxWait >= 22 && oppQueue >= 1));

    if (canGapOut) {
      transitionPhase(
        state,
        j,
        activeAxis === 'NS' ? 'NS_YELLOW' : 'EW_YELLOW',
        YELLOW_DURATION_SEC,
        `${activeAxis === 'NS' ? 'North-South' : 'East-West'} cleared early; switching to serve ${oppQueue} waiting on ${oppAxis === 'NS' ? 'North-South' : 'East-West'}`
      );
    } else if (fairnessOverride) {
      transitionPhase(
        state,
        j,
        activeAxis === 'NS' ? 'NS_YELLOW' : 'EW_YELLOW',
        YELLOW_DURATION_SEC,
        `Anti-starvation yield: ${oppAxis === 'NS' ? 'North-South' : 'East-West'} waited ${oppMaxWait.toFixed(0)}s`
      );
    } else if (j.phaseElapsed >= j.phaseDuration) {
      const activeExit = getAxisExitStatus(state, j.id, activeAxis);
      if (
        activeQueue > oppQueue * 1.8 + 2 &&
        activeScore > oppScore * 1.2 &&
        !activeExit.fullyBlocked &&
        activeExit.avgCapacity >= 0.4 &&
        j.phaseDuration < MAX_GREEN_SEC &&
        oppMaxWait < 20
      ) {
        const extra = Math.min(4.0, MAX_GREEN_SEC - j.phaseDuration);
        if (extra > 0.5) {
          j.phaseDuration = Math.round((j.phaseDuration + extra) * 10) / 10;
          j.greenExtensionActive = true;
          j.lastDecisionReason = `Extended ${activeAxis === 'NS' ? 'North-South' : 'East-West'} by +${extra.toFixed(0)}s (score ${activeScore} vs ${oppScore}, ${activeQueue} queued)`;
          j.lastDecisionTime = state.simTime;
          continue;
        }
      }

      const switchReason =
        oppQueue > 0
          ? `Switching after ${j.phaseElapsed.toFixed(0)}s (score ${oppScore} vs ${activeScore}) to serve ${oppQueue} on ${oppAxis === 'NS' ? 'North-South' : 'East-West'}`
          : `Cycle completed (${j.phaseElapsed.toFixed(0)}s); rotating phase for fairness`;
      transitionPhase(
        state,
        j,
        activeAxis === 'NS' ? 'NS_YELLOW' : 'EW_YELLOW',
        YELLOW_DURATION_SEC,
        switchReason
      );
    }
  }
}

function computeAdaptivePlan(
  state: SimulationState,
  j: JunctionState,
  targetAxis: Axis
): { duration: number; reason: string } {
  const activeDirs: Direction[] = targetAxis === 'NS' ? ['N', 'S'] : ['E', 'W'];
  const oppDirs: Direction[] = targetAxis === 'NS' ? ['E', 'W'] : ['N', 'S'];

  const activeQueue = j.lanes[activeDirs[0]].queueLength + j.lanes[activeDirs[1]].queueLength;
  const activeApproaching =
    j.lanes[activeDirs[0]].approachingCount + j.lanes[activeDirs[1]].approachingCount;
  const activeMaxWait = Math.max(
    j.lanes[activeDirs[0]].maxWaitTime,
    j.lanes[activeDirs[1]].maxWaitTime
  );
  const opposingQueue = j.lanes[oppDirs[0]].queueLength + j.lanes[oppDirs[1]].queueLength;
  const opposingMaxWait = Math.max(
    j.lanes[oppDirs[0]].maxWaitTime,
    j.lanes[oppDirs[1]].maxWaitTime
  );

  const exitStatus = getAxisExitStatus(state, j.id, targetAxis);
  const maxDown = exitStatus.maxDown;
  const downstreamOccupancyPenalty = exitStatus.penalty;

  let upstreamPlatoonBonus = 0;
  for (const dir of activeDirs) {
    const opp = OPPOSITE_DIR[dir];
    const neighborId = JUNCTION_NEIGHBORS[j.id][opp];
    if (!neighborId) continue;
    const neighbor = state.junctions[neighborId];
    const alignedGreen =
      targetAxis === 'NS' ? neighbor.phase === 'NS_GREEN' : neighbor.phase === 'EW_GREEN';
    if (alignedGreen) {
      upstreamPlatoonBonus += Math.min(2, neighbor.lanes[dir].queueLength * 0.45);
    }
  }

  // Factor shared 8-junction network coordination directives (green-wave boost, perimeter cul-de-sac drain & upstream metering)
  const netIntel = state.sharedNetwork?.junctionIntel[j.id];
  if (netIntel?.greenWaveBoostAxis === targetAxis && !exitStatus.fullyBlocked) {
    upstreamPlatoonBonus = Math.min(3.0, upstreamPlatoonBonus + 1.25);
  }
  // If a perimeter approach (feeding from a turnaround loop) is queued >= 2 vehicles, prioritize draining it
  // so outer cul-de-sacs never spill back across junction zebra crossings!
  for (const dir of activeDirs) {
    if (!JUNCTION_NEIGHBORS[j.id][dir] && j.lanes[dir].queueLength >= 2) {
      upstreamPlatoonBonus = Math.min(3.8, upstreamPlatoonBonus + 1.35);
    }
  }
  const meterAdjPenalty =
    netIntel && activeDirs.some((d) => netIntel.upstreamMeterDirs.includes(d))
      ? downstreamOccupancyPenalty + 1.1
      : downstreamOccupancyPenalty;

  const plan = calculateAdaptiveGreenDuration({
    activeQueue,
    activeApproaching,
    activeMaxWait,
    opposingQueue,
    opposingMaxWait,
    upstreamPlatoonBonus,
    downstreamOccupancyPenalty: meterAdjPenalty,
    exitCapacityRatio: exitStatus.avgCapacity,
    driverBoost: j.driverBoostAxis === targetAxis,
  });

  if (netIntel?.coordinationDirective) {
    j.coordinatedNote = netIntel.coordinationDirective;
  } else if (exitStatus.fullyBlocked) {
    j.coordinatedNote = `Exit blocked (${maxDown} vehicles downstream) — green metered`;
  } else if (downstreamOccupancyPenalty > 0) {
    j.coordinatedNote = `Metered output: ${maxDown} vehicles in downstream segment`;
  } else if (upstreamPlatoonBonus >= 1.5) {
    j.coordinatedNote = `Green-wave sync with adjacent ${targetAxis === 'NS' ? 'North-South' : 'East-West'} flow`;
  } else {
    j.coordinatedNote = 'Balanced 8-junction coordination active';
  }

  return plan;
}

function estimateWaitTime(j: JunctionState, approachDir: Direction, aheadCount: number): number {
  const signal = getSignalForDirection(j.phase, approachDir);
  const remaining = Math.max(0, j.phaseDuration - j.phaseElapsed);
  if (signal === 'GREEN') {
    return Math.round(aheadCount * 1.1 * 10) / 10;
  }
  const isNS = approachDir === 'N' || approachDir === 'S';
  let baseWait = remaining + 1.1;
  if (
    (j.phase === 'EW_GREEN' && isNS) ||
    (j.phase === 'NS_GREEN' && !isNS)
  ) {
    baseWait += YELLOW_DURATION_SEC + ALL_RED_DURATION_SEC;
  }
  return Math.round((baseWait + aheadCount * 1.0) * 10) / 10;
}

function findEntryJunctionForReturn(dir: Direction, refX: number, refZ: number): JunctionId {
  // Choose closest junction along the return road axis
  let best: JunctionId = 'J1';
  let bestDist = Infinity;
  for (const id of JUNCTION_IDS) {
    const jc = JUNCTION_COORDS[id];
    const sameAxis =
      dir === 'E' || dir === 'W'
        ? Math.abs(jc.z - refZ) < 10
        : Math.abs(jc.x - refX) < 10;
    if (!sameAxis) continue;
    const dist = Math.hypot(jc.x - refX, jc.z - refZ);
    if (dist < bestDist) {
      bestDist = dist;
      best = id;
    }
  }
  return best;
}

function nearestRoadAxisCenter(coord: number, axis: 'X' | 'Z'): number {
  const arr = axis === 'X' ? ROAD_AXIS_X : ROAD_AXIS_Z;
  let best: number = arr[0];
  let bestDist = Math.abs(coord - best);
  for (let i = 1; i < arr.length; i++) {
    const d = Math.abs(coord - arr[i]);
    if (d < bestDist) {
      bestDist = d;
      best = arr[i];
    }
  }
  return best;
}

const _loopTurnQueryBuf: Vehicle[] = [];

function canStartOuterLoopTurnaround(vehicles: Vehicle[], v: Vehicle): boolean {
  const vec = TRAVEL_VECTORS[v.dir];
  const nearby = querySpatialBox(v.x - 25, v.z - 25, v.x + 25, v.z + 25, _loopTurnQueryBuf);
  for (let i = 0; i < nearby.length; i++) {
    const o = nearby[i];
    if (o.id === v.id) continue;
    const dx = o.x - v.x;
    const dz = o.z - v.z;
    const d2 = dx * dx + dz * dz;
    if (d2 >= 576) continue;
    if (o.isPriority) return false;
    if (o.isLoopTurn && d2 < 361) return false;
    if (v.laneIndex === 1 && !o.isLoopTurn && o.dir === v.dir && o.laneIndex === 0 && d2 < 132.25) {
      const fwd = dx * vec.dx + dz * vec.dz;
      if (fwd > -2.5 && o.waitTime < 1.0) return false;
    }
  }

  const oppDir = OPPOSITE_DIR[v.dir];
  const oppVec = TRAVEL_VECTORS[oppDir];
  const newOff = getLaneOffset(oppDir, v.laneIndex);
  const center =
    v.dir === 'E' || v.dir === 'W'
      ? nearestRoadAxisCenter(v.z, 'Z')
      : nearestRoadAxisCenter(v.x, 'X');

  const isHeavy = v.length >= 6.0;
  const apexPush = v.laneIndex === 1 ? (isHeavy ? 14.8 : 12.6) : isHeavy ? 12.4 : 10.2;
  const endX = v.dir === 'E' || v.dir === 'W' ? v.x - vec.dx * (v.laneIndex === 0 ? 0.25 : 0) : center + newOff.ox;
  const endZ = v.dir === 'E' || v.dir === 'W' ? center + newOff.oz : v.z - vec.dz * (v.laneIndex === 0 ? 0.25 : 0);
  const ctrlX = v.dir === 'E' || v.dir === 'W' ? v.x + vec.dx * apexPush : (v.x + endX) * 0.5;
  const ctrlZ = v.dir === 'E' || v.dir === 'W' ? (v.z + endZ) * 0.5 : v.z + vec.dz * apexPush;

  for (let s = 0; s < LOOP_SAMPLES.length; s++) {
    const t = LOOP_SAMPLES[s];
    const omt = 1 - t;
    const px = omt * omt * v.x + 2 * omt * t * ctrlX + t * t * endX;
    const pz = omt * omt * v.z + 2 * omt * t * ctrlZ + t * t * endZ;
    const tx = 2 * omt * (ctrlX - v.x) + 2 * t * (endX - ctrlX);
    const tz = 2 * omt * (ctrlZ - v.z) + 2 * t * (endZ - ctrlZ);
    const h = t === 1.0 ? oppVec.heading : Math.atan2(tx, tz);
    if (!isAreaClearOBB(vehicles, v.id, px, pz, h, v.length, v.width, 0.28)) {
      return false;
    }
  }
  return true;
}

function startOuterLoopTurnaround(v: Vehicle): void {
  const oppDir = OPPOSITE_DIR[v.dir];
  const vec = TRAVEL_VECTORS[v.dir];
  const newOff = getLaneOffset(oppDir, v.laneIndex);
  const center =
    v.dir === 'E' || v.dir === 'W'
      ? nearestRoadAxisCenter(v.z, 'Z')
      : nearestRoadAxisCenter(v.x, 'X');

  const isHeavy = v.length >= 6.0;
  const apexPush = v.laneIndex === 1 ? (isHeavy ? 14.8 : 12.6) : isHeavy ? 12.4 : 10.2;
  v.turning = true;
  v.isLoopTurn = true;
  v.turnProgress = 0;
  v.turnTargetDir = oppDir;
  v.turnStartX = v.x;
  v.turnStartZ = v.z;

  if (v.dir === 'E' || v.dir === 'W') {
    const apexX = v.x + vec.dx * apexPush;
    v.turnEndX = v.x - vec.dx * (v.laneIndex === 0 ? 0.2 : 0);
    v.turnEndZ = center + newOff.oz;
    v.turnCtrlX = apexX;
    v.turnCtrlZ = (v.z + v.turnEndZ) * 0.5;
  } else {
    const apexZ = v.z + vec.dz * apexPush;
    v.turnEndX = center + newOff.ox;
    v.turnEndZ = v.z - vec.dz * (v.laneIndex === 0 ? 0.2 : 0);
    v.turnCtrlX = (v.x + v.turnEndX) * 0.5;
    v.turnCtrlZ = apexZ;
  }
}

function isOpposingStraightThreat(
  _vehicles: Vehicle[],
  v: Vehicle,
  j: JunctionState
): boolean {
  const oppDir = OPPOSITE_DIR[v.dir];
  const oppVec = TRAVEL_VECTORS[oppDir];
  const isHeavy = v.length >= 5.2;
  const lookDist = isHeavy ? 29.0 : 25.0;
  const nearby = querySpatialBox(
    j.x - (Math.abs(oppVec.dx) > 0.5 ? lookDist + 2 : 12),
    j.z - (Math.abs(oppVec.dz) > 0.5 ? lookDist + 2 : 12),
    j.x + (Math.abs(oppVec.dx) > 0.5 ? lookDist + 2 : 12),
    j.z + (Math.abs(oppVec.dz) > 0.5 ? lookDist + 2 : 12),
    _queryBuf
  );
  for (let i = 0; i < nearby.length; i++) {
    const other = nearby[i];
    if (other.id === v.id) continue;
    if (other.dir !== oppDir) continue;
    if (other.turning) {
      // Opposing left-turner already inside the intersection crossing our path
      if (
        other.turnTargetDir === LEFT_TURN_DIR[oppDir] &&
        Math.abs(other.x - j.x) < 8.5 &&
        Math.abs(other.z - j.z) < 8.5
      ) {
        return true;
      }
      continue;
    }
    const along = (j.x - other.x) * oppVec.dx + (j.z - other.z) * oppVec.dz;
    // Detect approaching oncoming vehicles far enough away that they cannot arrive mid-turn (2.45s * ~10m/s)
    if (along > -8.5 && along < lookDist) {
      if (other.speed > 0.4 || along < 9.5) {
        return true;
      }
    }
  }
  return false;
}

function isBoxExitBlocked(
  _vehicles: Vehicle[],
  v: Vehicle,
  j: JunctionState,
  exitDir: Direction
): boolean {
  const exitVec = TRAVEL_VECTORS[exitDir];
  const exitOff = getLaneOffset(exitDir, v.laneIndex);
  const bx = j.x + exitOff.ox;
  const bz = j.z + exitOff.oz;
  const exitZebraEdge = CROSSWALK_OUTER + 0.55; // strict clear boundary past the exit zebra crossing
  const minRequiredSpace = v.length + STOP_GAP + 0.75; // full body length + safe gap + zebra margin
  const maxCheckDist = exitZebraEdge + minRequiredSpace + 12.0;

  const minX = Math.min(bx - exitVec.dx * 4, bx + exitVec.dx * maxCheckDist) - 4.8;
  const maxX = Math.max(bx - exitVec.dx * 4, bx + exitVec.dx * maxCheckDist) + 4.8;
  const minZ = Math.min(bz - exitVec.dz * 4, bz + exitVec.dz * maxCheckDist) - 4.8;
  const maxZ = Math.max(bz - exitVec.dz * 4, bz + exitVec.dz * maxCheckDist) + 4.8;
  const nearby = querySpatialBox(minX, minZ, maxX, maxZ, _queryBuf);
  const latBand = Math.max(1.9, v.width * 0.5 + 0.95);
  let stoppedAhead = 0;

  for (let i = 0; i < nearby.length; i++) {
    const other = nearby[i];
    if (other.id === v.id) continue;
    const along = (other.x - j.x) * exitVec.dx + (other.z - j.z) * exitVec.dz;
    const sinRel = Math.abs(Math.sin(other.heading - exitVec.heading));
    const cosRel = Math.abs(Math.cos(other.heading - exitVec.heading));
    const otherHalfFwd = other.length * 0.5 * cosRel + other.width * 0.5 * sinRel;
    const rearAlong = along - otherHalfFwd;
    const frontAlong = along + otherHalfFwd;
    const lat = Math.abs(
      (other.x - bx) * -exitVec.dz +
      (other.z - bz) * exitVec.dx
    );
    if (lat >= latBand) continue;

    // 1. NEVER enter if ANY vehicle inside the intersection box or exit zebra crossing is stopped or crawling
    if (frontAlong > -2.5 && rearAlong <= exitZebraEdge && other.speed < 3.6) {
      return true;
    }

    // 2. Check ACTUAL rear bumper of downstream vehicle past the exit zebra crossing!
    // Must leave enough room for THIS vehicle's FULL length + STOP_GAP completely past the exit zebra crossing.
    if (rearAlong > exitZebraEdge && rearAlong < exitZebraEdge + minRequiredSpace + 8.0) {
      if (other.speed < 3.2) {
        stoppedAhead += 1;
        const freeSpacePastZebra = rearAlong - exitZebraEdge;
        if (freeSpacePastZebra < minRequiredSpace) {
          return true;
        }
      } else if (rearAlong < exitZebraEdge + v.length + 0.8 && other.speed < 5.0) {
        // Vehicle just past zebra is moving slowly — hold briefly so we don't strand on the crossing
        return true;
      }
    }
  }
  return stoppedAhead >= 2;
}

function isTurnArcClear(
  vehicles: Vehicle[],
  v: Vehicle,
  startX: number,
  startZ: number,
  ctrlX: number,
  ctrlZ: number,
  endX: number,
  endZ: number,
  endHeading: number
): boolean {
  const samples = [0.08, 0.22, 0.44, 0.65, 0.84, 1.0];
  for (let s = 0; s < samples.length; s++) {
    const t = samples[s];
    const omt = 1 - t;
    const px = omt * omt * startX + 2 * omt * t * ctrlX + t * t * endX;
    const pz = omt * omt * startZ + 2 * omt * t * ctrlZ + t * t * endZ;
    const tx = 2 * omt * (ctrlX - startX) + 2 * t * (endX - ctrlX);
    const tz = 2 * omt * (ctrlZ - startZ) + 2 * t * (endZ - ctrlZ);
    const h = t === 1.0 ? endHeading : Math.atan2(tx, tz);
    if (!isAreaClearOBB(vehicles, v.id, px, pz, h, v.length, v.width, 0.42)) {
      return false;
    }
  }
  return true;
}

function getLaneForwardGap(
  v: Vehicle,
  targetLane: 0 | 1,
  refX: number,
  refZ: number
): number {
  const vec = TRAVEL_VECTORS[v.dir];
  const off = getLaneOffset(v.dir, targetLane);
  const cx = Math.abs(vec.dz) > 0.5 ? refX + off.ox : v.x;
  const cz = Math.abs(vec.dx) > 0.5 ? refZ + off.oz : v.z;
  const lookRange = 36;
  const minQx = Math.min(cx, cx + vec.dx * lookRange) - 5;
  const maxQx = Math.max(cx, cx + vec.dx * lookRange) + 5;
  const minQz = Math.min(cz, cz + vec.dz * lookRange) - 5;
  const maxQz = Math.max(cz, cz + vec.dz * lookRange) + 5;
  const nearby = querySpatialBox(minQx, minQz, maxQx, maxQz, _queryBuf);
  let minGap = Infinity;
  for (let i = 0; i < nearby.length; i++) {
    const other = nearby[i];
    if (other.id === v.id) continue;
    const dx = other.x - cx;
    const dz = other.z - cz;
    const forward = dx * vec.dx + dz * vec.dz;
    if (forward <= -v.length * 0.5) continue;
    const lateral = Math.abs(dx * -vec.dz + dz * vec.dx);
    const sinRel = Math.abs(Math.sin(other.heading - vec.heading));
    const cosRel = Math.abs(Math.cos(other.heading - vec.heading));
    const otherHalfFwd = other.length * 0.5 * cosRel + other.width * 0.5 * sinRel;
    const otherHalfLat = other.width * 0.5 * cosRel + other.length * 0.5 * sinRel;
    if (lateral < v.width * 0.5 + otherHalfLat + 0.34) {
      const gap = Math.max(0, forward - v.length * 0.5 - otherHalfFwd);
      if (gap < minGap) minGap = gap;
    }
  }
  return minGap;
}

function tryLaneShiftForEmergency(
  state: SimulationState,
  v: Vehicle,
  refX: number,
  refZ: number
): boolean {
  const altLane: 0 | 1 = v.laneIndex === 0 ? 1 : 0;
  const vec = TRAVEL_VECTORS[v.dir];
  const off = getLaneOffset(v.dir, altLane);
  const targetX = Math.abs(vec.dz) > 0.5 ? refX + off.ox : v.x;
  const targetZ = Math.abs(vec.dx) > 0.5 ? refZ + off.oz : v.z;
  // Require both target lane body area & short forward/rear buffer to be 100% OBB clear
  const checkLength = v.isPriority ? v.length + 4.5 : v.length + 1.8;
  if (
    isAreaClearOBB(state.vehicles, v.id, targetX, targetZ, vec.heading, checkLength, v.width, 0.3)
  ) {
    v.laneIndex = altLane;
    if (v.turnIntent !== 'STRAIGHT' && !v.isPriority) {
      v.turnIntent = 'STRAIGHT';
    }
    return true;
  }
  return false;
}

function wouldBlockActiveEmergencyCorridor(
  state: SimulationState,
  amb: Vehicle | null,
  fire: Vehicle | null,
  v: Vehicle,
  targetJ: JunctionState,
  nextDir: Direction
): boolean {
  if (v.isPriority) return false;
  if (amb && state.ambulance && nextDir === amb.dir && state.ambulance.route.includes(targetJ.id)) {
    const d = getDistanceToJunctionCenter(amb, targetJ);
    if (d > -10 && d < 110) return true;
  }
  if (fire && state.fireEngine && nextDir === fire.dir && state.fireEngine.route.includes(targetJ.id)) {
    const d = getDistanceToJunctionCenter(fire, targetJ);
    if (d > -10 && d < 110) return true;
  }
  return false;
}

function isJunctionCrossTrafficInside(
  _vehicles: Vehicle[],
  v: Vehicle,
  j: JunctionState
): boolean {
  const myAxis = directionToAxis(v.dir);
  const vec = TRAVEL_VECTORS[v.dir];
  const boxBound = CROSSWALK_OUTER + 0.2;
  const nearby = querySpatialBox(j.x - boxBound - 3, j.z - boxBound - 3, j.x + boxBound + 3, j.z + boxBound + 3, _queryBuf);
  for (let i = 0; i < nearby.length; i++) {
    const other = nearby[i];
    if (other.id === v.id) continue;
    if (directionToAxis(other.dir) === myAxis && !other.turning) continue;
    const dx = Math.abs(other.x - j.x);
    const dz = Math.abs(other.z - j.z);
    if (dx < boxBound && dz < boxBound) {
      // Wait cleanly behind stop line while another vehicle actively turns across our axis inside the box
      if (other.turning) {
        const oppRightTurn =
          other.dir === OPPOSITE_DIR[v.dir] &&
          other.turnTargetDir === RIGHT_TURN_DIR[other.dir];
        if (!oppRightTurn) {
          return true;
        }
      }
      const relX = other.x - v.x;
      const relZ = other.z - v.z;
      const forward = relX * vec.dx + relZ * vec.dz;
      const lateral = Math.abs(relX * -vec.dz + relZ * vec.dx);
      if (forward > -other.length * 0.25 && lateral < (v.width + other.length) * 0.55 + 0.85) {
        return true;
      }
    }
  }
  return false;
}

function shortestAngleDelta(from: number, to: number): number {
  let diff = (to - from) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function updateVehicles(state: SimulationState, dt: number) {
  _toRemoveSet.clear();
  const toRemove = _toRemoveSet;
  const envDemand = computeEnvironmentDemand(state.trafficDensity, state.timeOfDay, state.weather);
  const activeAmb = state.ambulance
    ? state.vehicles.find((veh) => veh.id === state.ambulance?.vehicleId) ?? null
    : null;
  const activeFire = state.fireEngine
    ? state.vehicles.find((veh) => veh.id === state.fireEngine?.vehicleId) ?? null
    : null;

  for (const v of state.vehicles) {
    // Track previous speed for realistic suspension pitch tilt on accel/braking
    const prevSpeed = v.speed;

    // 0a. Permanently parked ambulance inside hospital compound bay
    if (v.specialState === 'PARKED_HOSPITAL') {
      v.speed = 0;
      v.isStopped = true;
      v.steeringAngle = 0;
      v.pitchAngle = (v.pitchAngle ?? 0) * Math.max(0, 1 - dt * 8);
      continue;
    }

    // 0b. Special waypoint navigation: ambulance entering hospital bay OR fire engine departing/returning J8 Fire Station
    if (
      (v.specialState === 'ENTERING_HOSPITAL' ||
        v.specialState === 'DEPARTING_STATION' ||
        v.specialState === 'ENTERING_STATION') &&
      v.waypoints &&
      v.waypoints.length > 0
    ) {
      const wpIdx = v.waypointIndex ?? 0;
      const wp = v.waypoints[wpIdx];
      if (wp) {
        const dx = wp.x - v.x;
        const dz = wp.z - v.z;
        const dist = Math.hypot(dx, dz);
        const isLast = wpIdx >= v.waypoints.length - 1;
        const desiredSpeed =
          v.specialState === 'ENTERING_HOSPITAL' || v.specialState === 'ENTERING_STATION'
            ? isLast
              ? Math.max(0.45, Math.min(6.0, dist * 0.9))
              : wp.targetSpeed ?? 6.2
            : wp.targetSpeed ?? 8.2;

        const targetHeading = dist > 0.25 ? Math.atan2(dx, dz) : (wp.heading ?? v.heading);
        const angDelta = shortestAngleDelta(v.heading, targetHeading);
        const steerTarget = clamp(angDelta * 1.4, -0.52, 0.52);
        v.steeringAngle = (v.steeringAngle ?? 0) + (steerTarget - (v.steeringAngle ?? 0)) * Math.min(1, dt * 10);

        // Prevent clipping vehicles stopped on the road or apron during merge-out or turn-in
        let blockedOnMerge = false;
        if (dist > 0.5) {
          if (v.specialState === 'DEPARTING_STATION' && wpIdx >= 1) {
            const stepProbe = Math.min(dist, Math.max(1.5, v.speed * dt + 0.8));
            const px = v.x + (dx / dist) * stepProbe;
            const pz = v.z + (dz / dist) * stepProbe;
            blockedOnMerge = wouldCollideAt(state.vehicles, v, px, pz, targetHeading, 0.16);
            if (!blockedOnMerge && isLast && dist < 4.5) {
              const mergeDir: Direction = v.turnTargetDir ?? 'E';
              const mergeHeading = TRAVEL_VECTORS[mergeDir].heading;
              blockedOnMerge = wouldCollideAt(state.vehicles, v, px, pz, mergeHeading, 0.28);
            }
          } else if (
            (v.specialState === 'ENTERING_HOSPITAL' || v.specialState === 'ENTERING_STATION') &&
            wpIdx === 0
          ) {
            const stepProbe = Math.min(dist, Math.max(1.2, v.speed * dt + 1.0));
            const px = v.x + (dx / dist) * stepProbe;
            const pz = v.z + (dz / dist) * stepProbe;
            blockedOnMerge = wouldCollideAt(state.vehicles, v, px, pz, targetHeading, 0.22);
          }
        }

        if (blockedOnMerge) {
          v.speed = Math.max(0, v.speed - v.decel * 1.4 * dt);
          v.isStopped = true;
        } else {
          if (v.speed < desiredSpeed) {
            v.speed = Math.min(desiredSpeed, v.speed + v.accel * 0.85 * dt);
          } else {
            v.speed = Math.max(desiredSpeed, v.speed - v.decel * 0.9 * dt);
          }
          const stepDist = Math.min(dist, Math.max(0.08, v.speed * dt));
          const oldX = v.x;
          const oldZ = v.z;
          if (dist > 0.05) {
            v.x += (dx / dist) * stepDist;
            v.z += (dz / dist) * stepDist;
            v.heading += angDelta * Math.min(1, dt * 9.5);
            moveInSpatialGrid(v, oldX, oldZ);
          }
          v.isStopped = v.speed < 0.25;
        }

        // Suspension pitch & subtle bounce while moving
        const accelVal = (v.speed - prevSpeed) / Math.max(0.01, dt);
        const pitchTarget = clamp(-accelVal * 0.0085, -0.055, 0.055);
        v.pitchAngle = (v.pitchAngle ?? 0) + (pitchTarget - (v.pitchAngle ?? 0)) * Math.min(1, dt * 8);
        if (v.speed > 0.5) v.bouncePhase = (v.bouncePhase ?? 0) + dt * (5.5 + v.speed * 0.35);

        if (dist <= 0.45) {
          if (!isLast) {
            v.waypointIndex = wpIdx + 1;
          } else if (v.specialState === 'ENTERING_HOSPITAL') {
            // Arrived cleanly inside the hospital drop-off parking bay — STOP and STAY PARKED!
            const oldX = v.x;
            const oldZ = v.z;
            v.x = wp.x;
            v.z = wp.z;
            moveInSpatialGrid(v, oldX, oldZ);
            if (wp.heading !== undefined) v.heading = wp.heading;
            v.speed = 0;
            v.isStopped = true;
            v.steeringAngle = 0;
            v.pitchAngle = 0;
            v.specialState = 'PARKED_HOSPITAL';
            v.parkedAtJunction = v.destinationHospital ?? null;
            v.waypoints = undefined;
            v.waypointIndex = 0;

            if (state.ambulance && state.ambulance.vehicleId === v.id) {
              const hospId = v.destinationHospital ?? state.ambulance.destinationJunction ?? 'J1';
              const hospName = HOSPITAL_NAMES[hospId] ?? JUNCTION_LABELS[hospId];
              const completedInfo: EmergencyRouteInfo = {
                ...state.ambulance,
                route: [...state.ambulance.route],
                clearedJunctions: [...state.ambulance.clearedJunctions],
                state: 'PARKED',
                nextJunction: null,
                flushJunction: null,
                parkedAtHospital: hospId,
                completed: true,
                completedAt: state.simTime,
                estimatedClearSec: 0,
              };
              const hist = state.emergencyHistory.find((e) => e.id === completedInfo.id);
              if (hist) {
                hist.status = 'CLEARED';
                hist.clearedAt = state.simTime;
                hist.durationSec = Math.round((state.simTime - hist.triggeredAt) * 10) / 10;
                hist.impactNote = `Entered AMBULANCE ENTRY & parked inside ${hospName} bay`;
              }
              pushActivity(
                state,
                'EMERGENCY',
                hospId,
                `Ambulance parked at ${hospName}`,
                `${v.id} arrived & parked safely inside ${hospName} compound bay. Adaptive signals restored across all 8 junctions.`
              );
              state.parkedAmbulance = completedInfo;
              state.ambulance = null;
            }
          } else if (v.specialState === 'ENTERING_STATION') {
            // Fire engine safely returned through dedicated J8 RETURN bay — STOP and complete mission!
            const oldX = v.x;
            const oldZ = v.z;
            v.x = wp.x;
            v.z = wp.z;
            moveInSpatialGrid(v, oldX, oldZ);
            if (wp.heading !== undefined) v.heading = wp.heading;
            v.speed = 0;
            v.isStopped = true;
            v.steeringAngle = 0;
            v.pitchAngle = 0;
            v.specialState = 'PARKED_HOSPITAL';
            v.parkedAtJunction = FIRE_STATION_JUNCTION;
            v.waypoints = undefined;
            v.waypointIndex = 0;
            if (state.fireEngine && state.fireEngine.vehicleId === v.id) {
              const hist = state.emergencyHistory.find((e) => e.id === state.fireEngine!.id);
              if (hist) {
                hist.status = 'CLEARED';
                hist.clearedAt = state.simTime;
                hist.durationSec = Math.round((state.simTime - hist.triggeredAt) * 10) / 10;
                hist.impactNote = `Completed response & returned safely to J8 Fire Station bay`;
              }
              pushActivity(
                state,
                'EMERGENCY',
                FIRE_STATION_JUNCTION,
                `Fire engine returned to J8 Fire Station`,
                `${v.id} pulled safely into J8 return bay. Adaptive signals restored across all 8 junctions.`
              );
              state.fireEngine = null;
            }
          } else if (v.specialState === 'DEPARTING_STATION') {
            // Fire engine exited J8 Fire Station apron onto active lane — transition to normal priority route driving!
            const mergeDir: Direction = v.turnTargetDir ?? 'E';
            v.specialState = 'NORMAL';
            v.waypoints = undefined;
            v.waypointIndex = 0;
            v.turnTargetDir = null;
            v.dir = mergeDir;
            v.approachDir = OPPOSITE_DIR[mergeDir];
            v.heading = TRAVEL_VECTORS[mergeDir].heading;
            v.laneIndex = 1;
            v.laneShift = 0;
            v.targetLaneShift = 0;
            v.steeringAngle = 0;
            v.routeIndex = 0;
            if (state.fireEngine && state.fireEngine.vehicleId === v.id) {
              state.fireEngine.state = 'APPROACHING';
              state.fireEngine.travelDir = mergeDir;
              state.fireEngine.travelAxis = directionToAxis(mergeDir);
              pushActivity(
                state,
                'EMERGENCY',
                FIRE_STATION_JUNCTION,
                `Fire engine departed J8 Fire Station`,
                `${v.id} cleared exit bay & merged ${DIR_LABELS[mergeDir]}bound onto South Corridor`
              );
            }
          }
        }
        continue;
      }
    }

    // 0c. Check if an active ambulance with a destinationHospital has reached the hospital driveway trigger
    if (
      v.type === 'ambulance' &&
      v.destinationHospital &&
      (!v.specialState || v.specialState === 'NORMAL') &&
      !v.turning
    ) {
      const hospId = v.destinationHospital as 'J1' | 'J3' | 'J5' | 'J7';
      const access = HOSPITAL_ACCESS[hospId];
      if (access) {
        const distToEntry = Math.hypot(v.x - access.entryRoadPoint.x, v.z - access.entryRoadPoint.z);
        const passedFinalLeg =
          (hospId === 'J1' && v.dir === 'E' && Math.abs(v.z - -38) < 12 && v.x >= -96 && v.x <= -62) ||
          (hospId === 'J3' && v.dir === 'W' && Math.abs(v.z - -38) < 12 && v.x <= 24 && v.x >= -14) ||
          (hospId === 'J5' && v.dir === 'E' && Math.abs(v.z - 38) < 12 && v.x >= -96 && v.x <= -62) ||
          (hospId === 'J7' && v.dir === 'E' && Math.abs(v.z - 38) < 12 && v.x >= -20 && v.x <= 14);
        const alreadyPastDest =
          v.passedJunctions.includes(hospId) && distToEntry < 38;

        if (passedFinalLeg || (alreadyPastDest && distToEntry < 30)) {
          v.specialState = 'ENTERING_HOSPITAL';
          v.turning = false;
          v.isLoopTurn = false;
          v.laneShift = 0;
          v.targetLaneShift = 0;
          v.waypoints = [
            { x: access.entryRoadPoint.x, z: access.entryRoadPoint.z, targetSpeed: 7.4 },
            { x: access.gatePoint.x, z: access.gatePoint.z, targetSpeed: 5.2 },
            { x: access.bayPoint.x, z: access.bayPoint.z, targetSpeed: 1.8, heading: access.bayHeading },
          ];
          v.waypointIndex = 0;
          if (state.ambulance && state.ambulance.vehicleId === v.id) {
            state.ambulance.state = 'ENTERING_HOSPITAL';
            state.ambulance.nextJunction = null;
            state.ambulance.flushJunction = null;
            pushActivity(
              state,
              'EMERGENCY',
              hospId,
              `Ambulance entering ${HOSPITAL_NAMES[hospId] ?? hospId}`,
              `${v.id} turning off main road through AMBULANCE ENTRY gate toward parking bay`
            );
          }
          continue;
        }
      }
    }

    // 0d. Check if returning fire engine has reached J8 Fire Station's dedicated RETURN entrance
    if (
      v.type === 'fire_engine' &&
      v.originStation === 'J8' &&
      (!v.specialState || v.specialState === 'NORMAL') &&
      !v.turning &&
      state.fireEngine &&
      state.fireEngine.vehicleId === v.id &&
      state.fireEngine.state === 'RETURNING'
    ) {
      if (v.dir === 'E' && Math.abs(v.z - 38) < 12 && v.x >= 48 && v.x <= 72) {
        v.specialState = 'ENTERING_STATION';
        v.turning = false;
        v.isLoopTurn = false;
        v.laneShift = 0;
        v.targetLaneShift = 0;
        v.waypoints = [
          { x: FIRE_STATION_ACCESS.returnRoadPoint.x, z: FIRE_STATION_ACCESS.returnRoadPoint.z, targetSpeed: 7.0 },
          { x: FIRE_STATION_ACCESS.returnGatePoint.x, z: FIRE_STATION_ACCESS.returnGatePoint.z, targetSpeed: 4.8 },
          {
            x: FIRE_STATION_ACCESS.returnBayPoint.x,
            z: FIRE_STATION_ACCESS.returnBayPoint.z,
            targetSpeed: 1.6,
            heading: FIRE_STATION_ACCESS.returnBayHeading,
          },
        ];
        v.waypointIndex = 0;
        state.fireEngine.state = 'ENTERING_STATION';
        state.fireEngine.nextJunction = null;
        state.fireEngine.flushJunction = null;
        pushActivity(
          state,
          'EMERGENCY',
          FIRE_STATION_JUNCTION,
          `Fire engine entering J8 Return Bay`,
          `${v.id} turning off South Corridor into dedicated Fire Station RETURN entrance`
        );
        continue;
      }
    }

    // 1. Handle smooth quadratic Bezier turn (junction RIGHT/LEFT or perimeter continuous U-turn loop)
    if (v.turning && v.turnTargetDir) {
      const isLoop = v.isLoopTurn;
      const isLeft = !isLoop && v.turnTargetDir === LEFT_TURN_DIR[v.dir];
      const baseDur = isLoop ? 2.15 : isLeft ? 2.5 : 1.8;
      const heavyFactor =
        v.type === 'fire_engine'
          ? 1.05
          : v.type === 'lorry' || v.type === 'city_bus' || v.type === 'bus'
            ? 1.32
            : v.type === 'mini_bus'
              ? 1.15
              : 1.0;
      const turnDuration = baseDur * heavyFactor;

      const cruiseTurnSpeed = v.maxSpeed * (isLoop ? 0.48 : isLeft ? 0.50 : 0.56);
      const nextTurnSpeed =
        v.speed < cruiseTurnSpeed
          ? Math.min(cruiseTurnSpeed, v.speed + v.accel * dt)
          : Math.max(cruiseTurnSpeed, v.speed - v.decel * dt);
      // Scale arc progress by actual accelerating speed so resuming from a yield accelerates smoothly instead of jumping
      const turnSpeedRatio = Math.max(0.22, Math.min(1.0, nextTurnSpeed / Math.max(1.0, cruiseTurnSpeed)));
      const nextT = Math.min(1, v.turnProgress + (dt / turnDuration) * turnSpeedRatio);
      const nextOmt = 1 - nextT;
      const nextX =
        nextOmt * nextOmt * v.turnStartX +
        2 * nextOmt * nextT * v.turnCtrlX +
        nextT * nextT * v.turnEndX;
      const nextZ =
        nextOmt * nextOmt * v.turnStartZ +
        2 * nextOmt * nextT * v.turnCtrlZ +
        nextT * nextT * v.turnEndZ;
      const dx = nextX - v.x;
      const dz = nextZ - v.z;
      const stepLen = Math.hypot(dx, dz);

      const targetHeading =
        nextT >= 0.72
          ? TRAVEL_VECTORS[v.turnTargetDir].heading
          : stepLen > 1e-5
            ? Math.atan2(dx, dz)
            : v.heading;
      const smoothHeading =
        v.heading + shortestAngleDelta(v.heading, targetHeading) * Math.min(1, dt * (nextT >= 0.72 ? 14.0 : 9.5));

      // Strict OBB collision check along candidate turning step (ZERO overlap guarantee!)
      // After 1.2s wait, relax only safety margin (0.18 -> 0.04) — NEVER allows actual body overlap
      const turnPad = v.turnWaitTime > 1.2 ? 0.04 : 0.18;
      const blockedByOBB = wouldCollideAt(state.vehicles, v, nextX, nextZ, smoothHeading, turnPad);
      // Modest look-ahead cone check so vehicles decelerate smoothly without ghost-locking on adjacent-lane traffic
      let blockedAhead = blockedByOBB;
      if (!blockedAhead && v.turnWaitTime <= 0.35 && stepLen > 1e-4) {
        const fx = dx / stepLen;
        const fz = dz / stepLen;
        const lookX = nextX + fx * 0.42;
        const lookZ = nextZ + fz * 0.42;
        if (wouldCollideAt(state.vehicles, v, lookX, lookZ, smoothHeading, 0.08)) {
          blockedAhead = true;
        }
      }

      if (blockedAhead) {
        v.speed = Math.max(0, v.speed - v.decel * 1.45 * dt);
        v.isStopped = v.isStopped ? v.speed < 0.45 : v.speed < 0.25;
        v.waitTime += dt;
        v.totalWaitTime += dt;
        v.turnWaitTime += dt;
        continue;
      }

      v.turnProgress = nextT;
      const turnSteer = shortestAngleDelta(v.heading, targetHeading);
      v.steeringAngle = (v.steeringAngle ?? 0) + (clamp(turnSteer * 1.45, -0.5, 0.5) - (v.steeringAngle ?? 0)) * Math.min(1, dt * 10);
      v.heading = smoothHeading;
      const prevTX = v.x;
      const prevTZ = v.z;
      v.x = nextX;
      v.z = nextZ;
      moveInSpatialGrid(v, prevTX, prevTZ);
      v.speed = nextTurnSpeed;
      const turnAccel = (v.speed - prevSpeed) / Math.max(0.01, dt);
      v.pitchAngle = (v.pitchAngle ?? 0) + (clamp(-turnAccel * 0.008, -0.05, 0.05) - (v.pitchAngle ?? 0)) * Math.min(1, dt * 8);
      if (v.speed > 0.5) v.bouncePhase = (v.bouncePhase ?? 0) + dt * (5.2 + v.speed * 0.35);
      v.isStopped = false;
      v.waitTime = 0;
      v.turnWaitTime = 0;

      if (v.turnProgress >= 1) {
        const targetDir = v.turnTargetDir;
        const wasLoop = v.isLoopTurn;
        const lastJ = !wasLoop ? v.route[v.routeIndex] : undefined;
        v.turning = false;
        v.isLoopTurn = false;
        v.dir = targetDir;
        v.approachDir = OPPOSITE_DIR[targetDir];
        v.heading = TRAVEL_VECTORS[targetDir].heading;
        v.turnTargetDir = null;
        v.laneShift = 0;
        v.targetLaneShift = 0;
        v.alertedFor = null;

        if (wasLoop) {
          const entryJ = findEntryJunctionForReturn(targetDir, v.x, v.z);
          v.route = [entryJ];
          v.routeIndex = 0;
          v.turnIntent = pickTurnIntentForLane(runtimeRng, v.type, v.laneIndex, entryJ, targetDir);
        } else if (lastJ) {
          v.passedJunctions.push(lastJ);
          state.junctions[lastJ].throughputCount += 1;
          state.totalThroughput += 1;
          const ownEmergency =
            v.type === 'ambulance' ? state.ambulance : v.type === 'fire_engine' ? state.fireEngine : null;
          if (v.isPriority && ownEmergency?.isMultiTurnRoute && v.routeIndex + 1 < v.route.length) {
            // Preserve the emergency vehicle's full multi-turn route across all 8 junctions
            v.routeIndex += 1;
          } else {
            const nextNeighbor = JUNCTION_NEIGHBORS[lastJ]?.[targetDir];
            if (nextNeighbor) {
              v.route = [lastJ, nextNeighbor];
              v.routeIndex = 1;
              v.turnIntent = pickTurnIntentForLane(runtimeRng, v.type, v.laneIndex, nextNeighbor, targetDir);
            } else {
              v.route = [];
              v.routeIndex = 0;
              v.turnIntent = 'STRAIGHT';
            }
          }
        }
      }
      continue;
    }

    const vec = TRAVEL_VECTORS[v.dir];
    const targetJ = getTargetJunctionForVehicle(v, state);
    const refCoord =
      targetJ ??
      (v.passedJunctions.length > 0 ? JUNCTION_COORDS[v.passedJunctions[v.passedJunctions.length - 1]] : null);

    // Gently align heading straight along assigned lane without snapping
    v.heading += shortestAngleDelta(v.heading, vec.heading) * Math.min(1, dt * 10);

    // 2. Closest physical obstacle strictly ahead using direct spatial bucket iteration (zero temp array copy)
    let minGapAhead = Infinity;
    let leaderSpeed = v.maxSpeed;
    const lookRange = 36;
    const vHalfW = v.width * 0.5;
    const minQx = Math.min(v.x, v.x + vec.dx * lookRange) - 6;
    const maxQx = Math.max(v.x, v.x + vec.dx * lookRange) + 6;
    const minQz = Math.min(v.z, v.z + vec.dz * lookRange) - 6;
    const maxQz = Math.max(v.z, v.z + vec.dz * lookRange) + 6;
    let cx0 = Math.floor((minQx - GRID_MIN) / GRID_CELL_SIZE);
    let cx1 = Math.floor((maxQx - GRID_MIN) / GRID_CELL_SIZE);
    let cz0 = Math.floor((minQz - GRID_MIN) / GRID_CELL_SIZE);
    let cz1 = Math.floor((maxQz - GRID_MIN) / GRID_CELL_SIZE);
    if (cx0 < 0) cx0 = 0;
    if (cx1 >= GRID_DIM) cx1 = GRID_DIM - 1;
    if (cz0 < 0) cz0 = 0;
    if (cz1 >= GRID_DIM) cz1 = GRID_DIM - 1;
    const oppDir = OPPOSITE_DIR[v.dir];
    for (let cz = cz0; cz <= cz1; cz++) {
      const rowOff = cz * GRID_DIM;
      for (let cx = cx0; cx <= cx1; cx++) {
        const bucket = spatialBuckets[rowOff + cx];
        for (let i = 0; i < bucket.length; i++) {
          const other = bucket[i];
          if (other.id === v.id) continue;
          const dx = other.x - v.x;
          const dz = other.z - v.z;
          const forward = dx * vec.dx + dz * vec.dz;
          if (forward <= 0.1 || forward > lookRange + 7) continue;
          const lateral = Math.abs(dx * -vec.dz + dz * vec.dx);
          // Cheap bounding reject skips trig calls for vehicles clearly in adjacent or far lanes
          const maxLatBand = vHalfW + (other.turning ? other.length * 0.55 : other.width * 0.55) + 1.1;
          if (lateral > maxLatBand) continue;

          const relH = other.heading - v.heading;
          let sinRel = 0;
          let cosRel = 1;
          if (Math.abs(relH) > 0.015) {
            sinRel = Math.abs(Math.sin(relH));
            cosRel = Math.abs(Math.cos(relH));
          }
          const otherHalfFwd = other.length * 0.5 * cosRel + other.width * 0.5 * sinRel;
          const otherHalfLat = other.width * 0.5 * cosRel + other.length * 0.5 * sinRel;

          // Strict opposite-direction separation: ignore oncoming vehicles traveling cleanly in their own separated lane
          const isCleanOppositeLane =
            !other.turning && other.dir === oppDir && lateral > vHalfW + otherHalfLat + 0.14;
          if (isCleanOppositeLane) continue;

          // Give actively turning vehicles extra lateral buffer so straight cars don't pin their rear corner;
          // outer-loop U-turns curve outward away from the inner lane, so use a tighter buffer and project their forward speed.
          const isOtherLoopTurn = other.turning && other.isLoopTurn && !v.isLoopTurn && other.dir === v.dir;
          const turnMargin = other.turning ? (isOtherLoopTurn ? 0.22 : 0.55) : 0.0;
          const collisionBand = vHalfW + otherHalfLat + 0.34 + turnMargin;
          if (lateral < collisionBand) {
            const gap = forward - v.length * 0.5 - otherHalfFwd;
            if (gap < minGapAhead) {
              minGapAhead = gap;
              if (other.dir === v.dir && !other.turning) {
                leaderSpeed = other.speed;
              } else if (isOtherLoopTurn) {
                leaderSpeed = Math.max(0, other.speed * Math.cos(relH));
              } else {
                leaderSpeed = 0;
              }
            }
          }
        }
      }
    }

    if ((v.laneShiftCooldown ?? 0) > 0) {
      v.laneShiftCooldown = Math.max(0, (v.laneShiftCooldown ?? 0) - dt);
    }

    // Active emergency corridor cooperation: vehicles strictly ahead of ambulance or fire engine smoothly yield to adjacent lane
    let clearingForAmbulance = false;
    for (let eIdx = 0; eIdx < 2; eIdx++) {
      const emgVeh = eIdx === 0 ? activeAmb : activeFire;
      if (!emgVeh || v.turning || v.dir !== emgVeh.dir) continue;
      const relFwd = (v.x - emgVeh.x) * vec.dx + (v.z - emgVeh.z) * vec.dz;
      const relLat = Math.abs((v.x - emgVeh.x) * -vec.dz + (v.z - emgVeh.z) * vec.dx);
      if (!v.isPriority && relFwd > 1.5 && relFwd < 78 && relLat < 2.6) {
        clearingForAmbulance = true;
        if (v.laneIndex === emgVeh.laneIndex) {
          if (tryLaneShiftForEmergency(state, v, refCoord?.x ?? v.x, refCoord?.z ?? v.z)) {
            v.laneShiftCooldown = 1.6;
          }
        }
        if (targetJ && JUNCTION_NEIGHBORS[targetJ.id]?.[v.dir]) {
          v.turnIntent = 'STRAIGHT';
        }
        break;
      }
    }
    if (v.isPriority && refCoord && minGapAhead < 16 && leaderSpeed < 3.5 && (v.laneShiftCooldown ?? 0) <= 0) {
      const altLane: 0 | 1 = v.laneIndex === 0 ? 1 : 0;
      const altGap = getLaneForwardGap(v, altLane, refCoord.x, refCoord.z);
      if (altGap > Math.max(minGapAhead + 6.0, 9.0) && tryLaneShiftForEmergency(state, v, refCoord.x, refCoord.z)) {
        v.laneShiftCooldown = 0.9;
      } else {
        v.laneShiftCooldown = 0.25;
      }
    }

    // Lane-level blockage bypass: if a normal vehicle is stalled behind a blocked lane upstream of the stop line,
    // safely glide into the adjacent free same-direction lane (with cooldown & strict OBB check) so adjacent lanes stay moving!
    if (
      !v.isPriority &&
      !clearingForAmbulance &&
      !v.turning &&
      refCoord &&
      (v.laneShiftCooldown ?? 0) <= 0 &&
      v.speed < 2.2 &&
      minGapAhead < 6.5 &&
      leaderSpeed < 1.8 &&
      (!targetJ || signedDistanceToStopLine(v, targetJ) > 2.5)
    ) {
      const altLane: 0 | 1 = v.laneIndex === 0 ? 1 : 0;
      const altGap = getLaneForwardGap(v, altLane, refCoord.x, refCoord.z);
      if (altGap > minGapAhead + 8.0 && tryLaneShiftForEmergency(state, v, refCoord.x, refCoord.z)) {
        v.laneShiftCooldown = 2.6;
      } else {
        v.laneShiftCooldown = 0.45;
      }
    }

    // Smooth lateral drift recovery back toward assigned inner/outer lane center
    if (refCoord) {
      const targetOff = getLaneOffset(v.dir, v.laneIndex);
      if (Math.abs(vec.dz) > 0.5) {
        const idealX = refCoord.x + targetOff.ox;
        const dxCenter = idealX - v.x;
        if (Math.abs(dxCenter) > 0.005) {
          const candX = v.x + dxCenter * Math.min(1, dt * (clearingForAmbulance || v.isPriority ? 6.0 : 4.5));
          if (!wouldCollideAt(state.vehicles, v, candX, v.z, v.heading, 0.2)) {
            const oldX = v.x;
            v.x = candX;
            moveInSpatialGrid(v, oldX, v.z);
          }
        }
      } else {
        const idealZ = refCoord.z + targetOff.oz;
        const dzCenter = idealZ - v.z;
        if (Math.abs(dzCenter) > 0.005) {
          const candZ = v.z + dzCenter * Math.min(1, dt * (clearingForAmbulance || v.isPriority ? 6.0 : 4.5));
          if (!wouldCollideAt(state.vehicles, v, v.x, candZ, v.heading, 0.2)) {
            const oldZ = v.z;
            v.z = candZ;
            moveInSpatialGrid(v, v.x, oldZ);
          }
        }
      }
    }

    // 3. Signal, Don't-Block-the-Box, Pre-Entry Turn Conflict, and Ambulance Feeder Rules
    let effectiveGap = minGapAhead;
    let effectiveLeaderSpeed = leaderSpeed;
    let shouldStopAtLine = false;

    if (targetJ) {
      const distToStop = signedDistanceToStopLine(v, targetJ);
      const signal = getSignalForDirection(targetJ.phase, v.approachDir);

      if (distToStop <= APPROACH_DETECT_DIST && distToStop > 0 && v.alertedFor !== targetJ.id) {
        targetJ.arrivalTimestamps[v.approachDir].push(state.simTime);
        v.alertedFor = targetJ.id;
      }

      // Physics-based stopping lookahead so heavy buses/lorries & fast cars stop BEFORE STOP_LINE_DIST (never on Zebra Crossing!)
      const brakeDist = (v.speed * v.speed) / (2 * Math.max(4.0, v.decel)) + 2.4;
      const entryCheckDist = Math.max(4.8, Math.min(22.0, brakeDist));

      const hasNeighborStraight = Boolean(JUNCTION_NEIGHBORS[targetJ.id]?.[v.dir]);
      // Every junction in the 3x2 grid also has a physical paved perimeter straight road with turnaround loop
      const hasPhysicalStraightRoad = true;

      // Multi-turn emergency vehicle (ambulance or fire engine): follow exact route turn & lane alignment cleanly upstream
      const ownEmergency =
        v.type === 'ambulance' ? state.ambulance : v.type === 'fire_engine' ? state.fireEngine : null;
      if (v.isPriority && ownEmergency?.isMultiTurnRoute) {
        const nextIdx = v.routeIndex + 1;
        if (nextIdx < v.route.length) {
          const reqDir = getDirectionBetweenJunctions(targetJ.id, v.route[nextIdx]);
          if (reqDir === LEFT_TURN_DIR[v.dir]) v.turnIntent = 'LEFT';
          else if (reqDir === RIGHT_TURN_DIR[v.dir]) v.turnIntent = 'RIGHT';
          else v.turnIntent = 'STRAIGHT';
        } else {
          v.turnIntent = 'STRAIGHT';
        }
        if (distToStop > 2.5 && distToStop < 44 && refCoord && v.turnIntent !== 'STRAIGHT') {
          const desiredLane: 0 | 1 = v.turnIntent === 'RIGHT' ? 1 : 0;
          if (v.laneIndex !== desiredLane && (v.laneShiftCooldown ?? 0) <= 0) {
            if (tryLaneShiftForEmergency(state, v, refCoord.x, refCoord.z)) {
              v.laneShiftCooldown = 1.1;
            }
          }
        }
      }

      const plannedExitDir =
        v.turnIntent === 'LEFT'
          ? LEFT_TURN_DIR[v.dir]
          : v.turnIntent === 'RIGHT'
            ? RIGHT_TURN_DIR[v.dir]
            : v.dir;

      const yellowReachableStop =
        signal === 'YELLOW' &&
        distToStop > 0.25 &&
        (v.speed < 7.5 || distToStop >= (v.speed * v.speed) / (2 * Math.max(4.0, v.decel) * 1.35) - 0.35);
      const stopForSignal = signal === 'RED' || yellowReachableStop;

      // Per-tick local memoization: avoid re-running identical spatial-grid checks up to 5× for the same vehicle & junction
      let straightExitBlockedCache: boolean | null = null;
      let plannedExitBlockedCache: boolean | null = null;
      let opposingThreatCache: boolean | null = null;
      const checkExitBlocked = (dir: Direction): boolean => {
        if (dir === v.dir) {
          if (straightExitBlockedCache === null) {
            straightExitBlockedCache = isBoxExitBlocked(state.vehicles, v, targetJ, dir);
          }
          return straightExitBlockedCache;
        }
        if (dir === plannedExitDir) {
          if (plannedExitBlockedCache === null) {
            plannedExitBlockedCache = isBoxExitBlocked(state.vehicles, v, targetJ, dir);
          }
          return plannedExitBlockedCache;
        }
        return isBoxExitBlocked(state.vehicles, v, targetJ, dir);
      };
      const checkOpposingThreat = (): boolean => {
        if (opposingThreatCache === null) {
          opposingThreatCache = isOpposingStraightThreat(state.vehicles, v, targetJ);
        }
        return opposingThreatCache;
      };

      const stopForCrossTraffic =
        distToStop >= 0 && distToStop <= entryCheckDist && isJunctionCrossTrafficInside(state.vehicles, v, targetJ);

      const ambTurnExitBlocked =
        v.isPriority &&
        Boolean(ownEmergency?.isMultiTurnRoute) &&
        v.turnIntent !== 'STRAIGHT' &&
        distToStop >= 0 &&
        distToStop <= entryCheckDist &&
        checkExitBlocked(plannedExitDir);

      // Prevent LEFT-turning vehicles from entering and stalling head-on against oncoming straight traffic
      const stopBeforeLeftConflict =
        !v.isPriority &&
        !clearingForAmbulance &&
        signal === 'GREEN' &&
        v.turnIntent === 'LEFT' &&
        distToStop >= 0 &&
        distToStop <= entryCheckDist &&
        checkOpposingThreat();

      // Heavy vehicle right-turn rear-swing pre-check BEFORE crossing stop line
      let preEntryTailSwingBlocked = false;
      if (
        !v.isPriority &&
        !clearingForAmbulance &&
        signal === 'GREEN' &&
        v.turnIntent === 'RIGHT' &&
        v.length >= 5.5 &&
        distToStop >= 0 &&
        distToStop <= Math.min(entryCheckDist, 10.0)
      ) {
        const adjOff = getLaneOffset(v.dir, 0);
        const adjX = Math.abs(vec.dz) > 0.5 ? targetJ.x + adjOff.ox : v.x;
        const adjZ = Math.abs(vec.dx) > 0.5 ? targetJ.z + adjOff.oz : v.z;
        if (!isAreaClearOBB(state.vehicles, v.id, adjX - vec.dx * 1.2, adjZ - vec.dz * 1.2, vec.heading, v.length + 1.0, v.width, 0.35)) {
          preEntryTailSwingBlocked = true;
        }
      }

      // Safe pre-entry turn diversion when straight exit is blocked while a legal turn exit is open
      if (
        !v.isPriority &&
        !clearingForAmbulance &&
        signal === 'GREEN' &&
        v.turnIntent === 'STRAIGHT' &&
        v.waitTime > 1.5 &&
        distToStop >= 0 &&
        distToStop <= 6.5 &&
        checkExitBlocked(v.dir)
      ) {
        const altDir = v.laneIndex === 0 ? LEFT_TURN_DIR[v.dir] : RIGHT_TURN_DIR[v.dir];
        if (
          JUNCTION_NEIGHBORS[targetJ.id]?.[altDir] &&
          !wouldBlockActiveEmergencyCorridor(state, activeAmb, activeFire, v, targetJ, altDir) &&
          getExitCapacityMetrics(state, targetJ.id, altDir).capacityRatio >= 0.5 &&
          !checkExitBlocked(altDir)
        ) {
          v.turnIntent = v.laneIndex === 0 ? 'LEFT' : 'RIGHT';
        }
      }

      // Pre-entry fallback: if a LEFT or RIGHT turn is blocked at the stop line and straight pavement is wide open,
      // convert cleanly to STRAIGHT BEFORE crossing the stop line instead of stalling behind it or inside the box!
      const turnBlockedPreEntry =
        !v.isPriority &&
        !clearingForAmbulance &&
        signal === 'GREEN' &&
        v.turnIntent !== 'STRAIGHT' &&
        distToStop >= 0 &&
        distToStop <= 6.5 &&
        (stopBeforeLeftConflict || preEntryTailSwingBlocked || checkExitBlocked(plannedExitDir));
      if (turnBlockedPreEntry && hasPhysicalStraightRoad && !checkExitBlocked(v.dir)) {
        v.turnWaitTime += dt;
        if (v.turnWaitTime > (hasNeighborStraight ? 0.9 : 1.8)) {
          v.turnIntent = 'STRAIGHT';
          v.turnWaitTime = 0;
        }
      }

      const finalExitDir =
        v.turnIntent === 'LEFT'
          ? LEFT_TURN_DIR[v.dir]
          : v.turnIntent === 'RIGHT'
            ? RIGHT_TURN_DIR[v.dir]
            : v.dir;
      const finalBlockedBox =
        !v.isPriority &&
        signal === 'GREEN' &&
        distToStop >= 0 &&
        distToStop <= entryCheckDist &&
        (checkExitBlocked(finalExitDir) ||
          (v.turnIntent !== 'STRAIGHT' &&
            wouldBlockActiveEmergencyCorridor(state, activeAmb, activeFire, v, targetJ, finalExitDir)));
      const finalLeftConflict =
        !v.isPriority &&
        !clearingForAmbulance &&
        signal === 'GREEN' &&
        v.turnIntent === 'LEFT' &&
        distToStop >= 0 &&
        distToStop <= entryCheckDist &&
        checkOpposingThreat();
      const finalTailSwingBlocked = v.turnIntent === 'RIGHT' && preEntryTailSwingBlocked;

      // STRICT STOP LINE BOUNDARY: stop strictly BEFORE STOP_LINE_DIST (never creep onto the zebra crossing!)
      // Vehicles that have already crossed (distToStop < -0.05) MUST keep moving to clear the box!
      if (
        (stopForSignal || stopForCrossTraffic || finalBlockedBox || finalLeftConflict || finalTailSwingBlocked || ambTurnExitBlocked) &&
        distToStop >= -0.05
      ) {
        shouldStopAtLine = true;
        const clampedStop = Math.max(0, distToStop);
        if (clampedStop < effectiveGap) {
          effectiveGap = clampedStop;
          effectiveLeaderSpeed = 0;
        }
      }

      // Execute RIGHT (from outer lane) or LEFT (from inner lane) turn on GREEN when entire Bezier arc & exit past zebra crossing are clear
      if (
        signal === 'GREEN' &&
        v.turnIntent !== 'STRAIGHT' &&
        (!v.isPriority || Boolean(ownEmergency?.isMultiTurnRoute)) &&
        distToStop <= -1.2 &&
        distToStop >= -8.0
      ) {
        const isLeft = v.turnIntent === 'LEFT';
        const nextDir = isLeft ? LEFT_TURN_DIR[v.dir] : RIGHT_TURN_DIR[v.dir];
        const blockAmbFeed = wouldBlockActiveEmergencyCorridor(state, activeAmb, activeFire, v, targetJ, nextDir);

        // Never hold up an active emergency corridor or turn into an emergency vehicle's path
        if (!v.isPriority && (targetJ.emergencyOverride || clearingForAmbulance || blockAmbFeed) && hasPhysicalStraightRoad) {
          v.turnIntent = 'STRAIGHT';
          v.turnWaitTime = 0;
        } else {
          const nextOff = getLaneOffset(nextDir, v.laneIndex);
          const nextVec = TRAVEL_VECTORS[nextDir];
          // Guarantee vehicle's REAR bumper completes the turn strictly PAST the exit zebra crossing!
          const exitCenterDist = CROSSWALK_OUTER + 0.9 + v.length * 0.5;

          const turnEndX = targetJ.x + nextOff.ox + nextVec.dx * exitCenterDist;
          const turnEndZ = targetJ.z + nextOff.oz + nextVec.dz * exitCenterDist;
          const turnCtrlX = Math.abs(vec.dz) > 0.5 ? v.x : targetJ.x + nextOff.ox;
          const turnCtrlZ = Math.abs(vec.dz) > 0.5 ? targetJ.z + nextOff.oz : v.z;

          // Heavy vehicles making a RIGHT turn swing their rear flank slightly toward the adjacent inner lane
          let tailSwingBlocked = false;
          if (!isLeft && v.length >= 5.5) {
            const adjOff = getLaneOffset(v.dir, 0);
            const adjX = Math.abs(vec.dz) > 0.5 ? targetJ.x + adjOff.ox : v.x;
            const adjZ = Math.abs(vec.dx) > 0.5 ? targetJ.z + adjOff.oz : v.z;
            if (!isAreaClearOBB(state.vehicles, v.id, adjX - vec.dx * 2.2, adjZ - vec.dz * 2.2, vec.heading, v.length + 1.0, v.width, 0.35)) {
              tailSwingBlocked = true;
            }
          }

          const opposingThreat = isLeft ? checkOpposingThreat() : false;
          const arcClear = !tailSwingBlocked && isTurnArcClear(
            state.vehicles,
            v,
            v.x,
            v.z,
            turnCtrlX,
            turnCtrlZ,
            turnEndX,
            turnEndZ,
            nextVec.heading
          );
          const exitClear = !checkExitBlocked(nextDir);

          if (opposingThreat || !arcClear || !exitClear) {
            // Once already inside the crossing/intersection box, NEVER sit parked! Immediately continue straight out of the box if clear
            if (!v.isPriority && hasPhysicalStraightRoad && !checkExitBlocked(v.dir)) {
              v.turnIntent = 'STRAIGHT';
              v.turnWaitTime = 0;
            } else if (!v.isPriority && v.turnWaitTime > 0.35 && hasPhysicalStraightRoad) {
              v.turnIntent = 'STRAIGHT';
              v.turnWaitTime = 0;
            } else {
              effectiveGap = Math.min(effectiveGap, 1.4);
              effectiveLeaderSpeed = 0;
              v.turnWaitTime += dt;
            }
          } else {
            v.turning = true;
            v.isLoopTurn = false;
            v.turnProgress = 0;
            v.turnTargetDir = nextDir;
            v.turnStartX = v.x;
            v.turnStartZ = v.z;
            v.turnEndX = turnEndX;
            v.turnEndZ = turnEndZ;
            v.turnCtrlX = turnCtrlX;
            v.turnCtrlZ = turnCtrlZ;
            v.turnWaitTime = 0;
            continue;
          }
        }
      }

      // Cleared junction box & exit zebra crossing -> continue to next connected junction (or smooth perimeter loop!)
      const distCenter = getDistanceToJunctionCenter(v, targetJ);
      if (distCenter < -(CROSSWALK_OUTER + 0.4)) {
        v.passedJunctions.push(targetJ.id);
        targetJ.throughputCount += 1;
        state.totalThroughput += 1;
        v.routeIndex += 1;
        v.alertedFor = null;
        v.turnWaitTime = 0;

        const nextNeighbor = JUNCTION_NEIGHBORS[targetJ.id]?.[v.dir];
        if (nextNeighbor) {
          if (v.routeIndex >= v.route.length) {
            v.route.push(nextNeighbor);
          }
          v.turnIntent = pickTurnIntentForLane(runtimeRng, v.type, v.laneIndex, nextNeighbor, v.dir);
        } else {
          // Outer perimeter road segment: proceed cleanly to turnaround loop and re-enter the network
          v.route = [];
          v.routeIndex = 0;
          v.turnIntent = 'STRAIGHT';
        }

        for (const alert of state.driverAlerts) {
          if (alert.vehicleId === v.id && alert.junctionId === targetJ.id && alert.status === 'APPROACHING') {
            alert.status = 'PASSED';
            alert.clearedAt = state.simTime;
            alert.controllerAction = 'Vehicle departed · Queue density recalculated';
            pushActivity(
              state,
              'DRIVER',
              targetJ.id,
              `Vehicle ${v.id} cleared ${JUNCTION_LABELS[targetJ.id]}`,
              'Approach alert closed; sensor count updated'
            );
          }
        }
      }
    }

    // 4. Intelligent Driver Model (IDM) car-following acceleration & smooth braking (weather & time-of-day responsive)
    const isHeavy = v.type === 'lorry' || v.type === 'city_bus' || v.type === 'bus';
    const minStopGap = STOP_GAP + (isHeavy ? 0.75 : v.type === 'mini_bus' ? 0.35 : 0.05);
    const safeHeadwaySec = (isHeavy ? 1.05 : 0.78) + (v.isPriority ? 0 : envDemand.headwayAdd);
    const effMaxSpeed = v.isPriority
      ? Math.max(v.maxSpeed * (0.9 + 0.1 * envDemand.speedMult), 10.5)
      : v.maxSpeed * envDemand.speedMult;
    const effDecel = v.isPriority ? v.decel : v.decel * envDemand.decelMult;

    // 4b. Smooth outer turnaround loop approach so vehicles NEVER slam from full cruise speed to 0 at the perimeter edge
    const isEmergencyVeh = v.type === 'ambulance' || v.type === 'fire_engine';
    const loopX = LOOP_TURN_X + (v.laneIndex === 0 ? 3.8 : -3.4);
    const loopZNorth = LOOP_TURN_Z_NORTH - (v.laneIndex === 0 ? 3.8 : -3.4);
    const loopZSouth = LOOP_TURN_Z_SOUTH + (v.laneIndex === 0 ? 3.8 : -3.4);
    let desiredCruiseSpeed = effMaxSpeed;
    if (!isEmergencyVeh && !targetJ) {
      const distToLoop =
        v.dir === 'E'
          ? loopX - v.x
          : v.dir === 'W'
            ? v.x + loopX
            : v.dir === 'S'
              ? loopZSouth - v.z
              : v.z - loopZNorth;
      if (distToLoop >= -0.5 && distToLoop <= 24) {
        const willRetire = state.vehicles.length - toRemove.size > state.targetVehicles && !v.isPriority;
        if (!willRetire) {
          const loopCruise = Math.max(3.6, effMaxSpeed * 0.5);
          if (distToLoop <= 18 && !canStartOuterLoopTurnaround(state.vehicles, v)) {
            if (distToLoop < effectiveGap) {
              effectiveGap = Math.max(0.05, distToLoop);
              effectiveLeaderSpeed = 0;
            }
          } else {
            // Smoothly taper cruising speed down toward the U-turn entry speed over the final 24m
            const t = clamp(distToLoop / 24, 0, 1);
            desiredCruiseSpeed = loopCruise + (effMaxSpeed - loopCruise) * t;
          }
        }
      }
    }

    const freeRatio = v.speed / Math.max(0.5, desiredCruiseSpeed);
    const fr2 = freeRatio * freeRatio;
    const freeTerm = 1 - fr2 * fr2;

    let idmAccel = v.accel * freeTerm;
    if (effectiveGap < Infinity) {
      const gapForIdm = shouldStopAtLine && targetJ && effectiveGap === Math.max(0, signedDistanceToStopLine(v, targetJ))
        ? Math.max(0.05, effectiveGap)
        : Math.max(0.05, effectiveGap - minStopGap * 0.15);
      const deltaV = v.speed - effectiveLeaderSpeed;
      const desiredGap =
        (shouldStopAtLine && effectiveLeaderSpeed === 0 ? 0.35 : minStopGap) +
        Math.max(
          0,
          v.speed * safeHeadwaySec +
            (v.speed * deltaV) / (2 * Math.sqrt(Math.max(0.1, v.accel * effDecel)))
        );
      const gr = desiredGap / gapForIdm;
      const interact = gr * gr;
      idmAccel = v.accel * (freeTerm - interact);
    }

    idmAccel = clamp(idmAccel, -effDecel * 1.45, v.accel);
    v.speed = clamp(v.speed + idmAccel * dt, 0, effMaxSpeed);

    let step = v.speed * dt;
    if (minGapAhead < Infinity && step > minGapAhead - minStopGap * 0.9) {
      const allowedGap = Math.max(0, minGapAhead - minStopGap * 0.9);
      step = allowedGap;
      if (allowedGap <= 0.008 && v.speed < 0.7) {
        v.speed = 0;
      } else {
        v.speed = Math.max(0, v.speed - effDecel * 2.2 * dt);
      }
    }
    if (shouldStopAtLine && targetJ) {
      const distToStop = signedDistanceToStopLine(v, targetJ);
      if (distToStop >= 0 && step > distToStop) {
        step = Math.max(0, distToStop);
        if (distToStop <= 0.08 && v.speed < 0.7) {
          v.speed = 0;
        } else {
          v.speed = Math.max(0, v.speed - effDecel * 2.2 * dt);
        }
      }
    }

    // 5. Hard OBB post-move safety gate — NEVER allow any vehicle body to enter another body!
    // Try fractional sub-steps on graze so vehicles glide smoothly up to clearance instead of slamming to 0 mid-road.
    if (step > 0) {
      let moved = false;
      for (let fi = 0; fi < MOVE_FRACS.length; fi++) {
        const f = MOVE_FRACS[fi];
        const candStep = step * f;
        if (candStep < 0.001) continue;
        const candX = v.x + vec.dx * candStep;
        const candZ = v.z + vec.dz * candStep;
        if (!wouldCollideAt(state.vehicles, v, candX, candZ, v.heading, 0.22)) {
          const oldX = v.x;
          const oldZ = v.z;
          v.x = candX;
          v.z = candZ;
          moveInSpatialGrid(v, oldX, oldZ);
          if (f < 1.0) {
            v.speed = Math.max(0, v.speed - effDecel * 1.8 * dt);
          }
          moved = true;
          break;
        }
      }
      if (!moved) {
        v.speed = Math.max(0, v.speed - effDecel * 2.4 * dt);
      }
    }

    // Prevent IDM, gap clamp, stop-line clamp, and OBB gate from stacking beyond one physical braking budget per tick
    if (!(v.speed === 0 && prevSpeed < 0.7)) {
      v.speed = Math.max(v.speed, Math.max(0, prevSpeed - effDecel * 2.4 * dt));
    }

    // Hysteresis prevents rapid brake-light flickering & stop/start jitter while creeping in a queue
    const stoppedNow = v.isStopped ? v.speed < 0.5 : v.speed < 0.28;
    if (stoppedNow) {
      v.isStopped = true;
      v.waitTime += dt;
      v.totalWaitTime += dt;
    } else {
      v.isStopped = false;
      if (v.speed > 2.2) {
        v.waitTime = Math.max(0, v.waitTime - dt * 1.4);
      }
    }

    // Update steering angle (returns gently to center on straights), pitch tilt & suspension bounce
    const straightSteer = clamp((v.targetLaneShift - v.laneShift) * 0.55, -0.25, 0.25);
    v.steeringAngle = (v.steeringAngle ?? 0) + (straightSteer - (v.steeringAngle ?? 0)) * Math.min(1, dt * 10);
    const instAccel = (v.speed - prevSpeed) / Math.max(0.01, dt);
    const pitchTarget = clamp(-instAccel * 0.008, -0.055, 0.055);
    v.pitchAngle = (v.pitchAngle ?? 0) + (pitchTarget - (v.pitchAngle ?? 0)) * Math.min(1, dt * 8);
    if (v.speed > 0.5) {
      v.bouncePhase = (v.bouncePhase ?? 0) + dt * (5.5 + v.speed * 0.36);
    }

    // 6. Continuous never-ending circulation via safe outer turnaround loop
    if (isEmergencyVeh) {
      if (Math.abs(v.x) > DESPAWN_X || v.z < DESPAWN_Z_NORTH || v.z > DESPAWN_Z_SOUTH) {
        toRemove.add(v.id);
      }
    } else {
      const atEastEdge = v.dir === 'E' && v.x >= loopX;
      const atWestEdge = v.dir === 'W' && v.x <= -loopX;
      const atSouthEdge = v.dir === 'S' && v.z >= loopZSouth;
      const atNorthEdge = v.dir === 'N' && v.z <= loopZNorth;
      if (atEastEdge || atWestEdge || atSouthEdge || atNorthEdge) {
        // Gradual zero-teleport scaling down: when current population exceeds targetVehicles,
        // retire departing vehicles cleanly at the outer perimeter instead of turning them back around!
        if (state.vehicles.length - toRemove.size > state.targetVehicles && !v.isPriority) {
          toRemove.add(v.id);
        } else if (canStartOuterLoopTurnaround(state.vehicles, v)) {
          startOuterLoopTurnaround(v);
        } else {
          // Hold smoothly right before lane-specific loop edge until return lane clears (no instant snap to 0)
          v.x = clamp(v.x, -loopX, loopX);
          v.z = clamp(v.z, loopZNorth, loopZSouth);
          v.speed = Math.max(0, v.speed - effDecel * 2.2 * dt);
          v.isStopped = v.speed < 0.35;
        }
      }
    }
  }

  if (toRemove.size > 0) {
    state.vehicles = state.vehicles.filter((v) => !toRemove.has(v.id));
  }
}

function maybeSpawnTraffic(state: SimulationState, dt: number) {
  const demand = computeEnvironmentDemand(state.trafficDensity, state.timeOfDay, state.weather);
  state.targetVehicles = demand.targetVehicles;
  state.effectiveSpawnRate = demand.spawnRate;

  const cap = Math.min(MAX_VEHICLES, state.targetVehicles);
  if (state.vehicles.length >= cap) {
    state.spawnAccumulator = 0;
    return;
  }

  // Smooth ramp-up when well below the target population so density changes visibly take effect quickly
  const deficitRatio = (cap - state.vehicles.length) / Math.max(1, cap);
  const rampBoost = deficitRatio > 0.35 ? 1.8 : deficitRatio > 0.15 ? 1.35 : 1.0;
  state.spawnAccumulator += dt * state.effectiveSpawnRate * rampBoost;

  while (state.spawnAccumulator >= 1 && state.vehicles.length < cap) {
    state.spawnAccumulator -= 1;

    // Balance spawning evenly across entry junctions with fewest vehicles & both inner/outer lanes
    const entryCounts = CORRIDORS.map((c) => state.junctions[c.route[0]].totalVehicles);
    let minLoad = Infinity;
    for (const cnt of entryCounts) {
      if (cnt < minLoad) minLoad = cnt;
    }
    const weights = CORRIDORS.map((_, i) => Math.max(0.6, 2.5 - (entryCounts[i] - minLoad) * 0.35));
    const totalW = weights.reduce((a, b) => a + b, 0);
    let pick = runtimeRng() * totalW;
    let startIdx = 0;
    for (let i = 0; i < weights.length; i++) {
      pick -= weights[i];
      if (pick <= 0) {
        startIdx = i;
        break;
      }
    }

    const type = pickVehicleType(runtimeRng);
    const minClear = VEHICLE_SPECS[type].length + 5.2;
    const laneStart = runtimeRng() < 0.5 ? 0 : 1;
    let spawned = false;

    // Try up to 6 different corridors and both lanes so High/Extreme densities fill reliably across all 8 junctions
    for (let attempt = 0; attempt < 6 && !spawned; attempt++) {
      const corridor = CORRIDORS[(startIdx + attempt) % CORRIDORS.length];
      for (let lOff = 0; lOff < 2; lOff++) {
        const laneIdx = ((laneStart + lOff) % 2) as 0 | 1;
        const off = getLaneOffset(corridor.travelDir, laneIdx);
        const sx = corridor.axis === 'EW' ? corridor.spawnX : corridor.centerX + off.ox;
        const sz = corridor.axis === 'NS' ? corridor.spawnZ : corridor.centerZ + off.oz;
        // Never spawn onto an already-busy cul-de-sac return zone (spatial box lookup instead of full O(N) scan)
        let culDeSacBusy = false;
        const spawnNearby = querySpatialBox(sx - 13, sz - 13, sx + 13, sz + 13, _queryBuf);
        for (let k = 0; k < spawnNearby.length; k++) {
          const o = spawnNearby[k];
          const dx = o.x - sx;
          const dz = o.z - sz;
          if (dx * dx + dz * dz < 156.25 && (o.isLoopTurn || o.speed < 1.8)) {
            culDeSacBusy = true;
            break;
          }
        }
        if (!culDeSacBusy && isSpawnClear(state.vehicles, sx, sz, corridor.travelDir, minClear)) {
          const nv = createVehicleAt(state, corridor, type, 0, laneIdx);
          state.vehicles.push(nv);
          const sIdx = getGridCellIndex(nv.x, nv.z);
          if (bucketUsedStamp[sIdx] === 0) {
            bucketUsedStamp[sIdx] = 1;
            usedBucketList.push(sIdx);
          }
          spatialBuckets[sIdx].push(nv);
          spawned = true;
          break;
        }
      }
    }
  }
}

function maybeEmitAutoDriverAlert(state: SimulationState) {
  if (state.simTime - state.lastDriverAlertTime < 14) return;
  const activeApproachingAlerts = state.driverAlerts.filter((a) => a.status === 'APPROACHING').length;
  if (activeApproachingAlerts >= 3) return;

  const candidates = state.vehicles.filter((v) => {
    if (v.isPriority || v.turning) return false;
    const target = getTargetJunctionForVehicle(v, state);
    if (!target) return false;
    const dist = signedDistanceToStopLine(v, target);
    return dist > 8 && dist < 30 && !state.driverAlerts.some((a) => a.vehicleId === v.id && a.status === 'APPROACHING');
  });

  if (candidates.length === 0) return;
  const j1Pick = candidates.find((v) => v.route[v.routeIndex] === 'J1');
  emitDriverAlertForVehicle(state, j1Pick ?? candidates[0]);
}

function emitDriverAlertForVehicle(state: SimulationState, v: Vehicle): DriverAlert | null {
  const j = getTargetJunctionForVehicle(v, state);
  if (!j) return null;

  const signal = getSignalForDirection(j.phase, v.approachDir);
  const aheadCount = j.lanes[v.approachDir].queueLength;
  const expectedWaitSec = estimateWaitTime(j, v.approachDir, aheadCount);
  const axis = directionToAxis(v.approachDir);

  let controllerAction = 'Monitoring lane density';
  if (signal === 'GREEN' && j.phaseDuration - j.phaseElapsed < 5 && !j.emergencyOverride) {
    j.driverBoostAxis = axis;
    j.driverBoostTimer = 6;
    controllerAction = 'Notified controller · Preparing safe green extension';
  } else if (signal === 'RED') {
    j.driverBoostAxis = axis;
    j.driverBoostTimer = 5;
    controllerAction = 'Notified controller · Queued for next adaptive cycle';
  }

  const alert: DriverAlert = {
    id: `drv-${++state.nextEventSeq}`,
    vehicleId: v.id,
    junctionId: j.id,
    approachDir: v.approachDir,
    currentSignal: signal,
    expectedWaitSec,
    status: 'APPROACHING',
    message: `Vehicle approaching ${JUNCTION_LABELS[j.id]} (${DIR_LABELS[v.approachDir]} lane)`,
    controllerAction,
    createdAt: state.simTime,
    clearedAt: null,
  };

  state.driverAlerts.unshift(alert);
  if (state.driverAlerts.length > 18) state.driverAlerts.length = 18;
  state.lastDriverAlertTime = state.simTime;

  pushActivity(
    state,
    'DRIVER',
    j.id,
    `Driver alert · ${JUNCTION_LABELS[j.id]} ${DIR_LABELS[v.approachDir]}`,
    `${v.id} approaching · Signal ${signal} · Est. wait ${expectedWaitSec.toFixed(0)}s`
  );
  return alert;
}

function recordDensitySample(state: SimulationState) {
  const totalVehicles = state.vehicles.length;
  const jValues = JUNCTION_IDS.map((id) => state.junctions[id].congestionPct);
  const avgCong = Math.round(jValues.reduce((a, b) => a + b, 0) / JUNCTION_IDS.length);
  const avgWait =
    Math.round(
      (JUNCTION_IDS.reduce((a, id) => a + state.junctions[id].avgWaitTime, 0) / JUNCTION_IDS.length) * 10
    ) / 10;

  const mins = Math.floor(state.simTime / 60);
  const secs = Math.floor(state.simTime % 60);
  const label = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  state.densityHistory.push({
    timeSec: state.simTime,
    label,
    totalVehicles,
    avgWaitTime: avgWait,
    networkCongestion: avgCong,
    J1: state.junctions.J1.congestionPct,
    J2: state.junctions.J2.congestionPct,
    J3: state.junctions.J3.congestionPct,
    J4: state.junctions.J4.congestionPct,
    J5: state.junctions.J5.congestionPct,
    J6: state.junctions.J6.congestionPct,
    J7: state.junctions.J7.congestionPct,
    J8: state.junctions.J8.congestionPct,
  });

  if (state.densityHistory.length > 36) {
    state.densityHistory.shift();
  }
  state.lastSampleTime = state.simTime;
}

function emitRealNetworkAlertsAndTimeline(state: SimulationState) {
  const net = state.sharedNetwork;
  if (!net) return;

  // 1. Real lane blockage alerts (deduplicated per junction+dir+lane for 14s simTime)
  for (const b of net.activeBlockages) {
    const key = `${b.junctionId}-${b.direction}-${b.laneIndex}`;
    const last = state.lastBlockageAlertKeyTime[key] ?? -999;
    if (state.simTime - last >= 14) {
      state.lastBlockageAlertKeyTime[key] = state.simTime;
      pushTimelineEvent(
        state,
        'BLOCKAGE',
        b.junctionId,
        `Lane blockage detected · ${JUNCTION_LABELS[b.junctionId]} ${DIR_LABELS[b.direction]} L${b.laneIndex + 1}`,
        `${b.stoppedCount} stopped vehicles (max wait ${b.maxWaitSec.toFixed(0)}s) — diversion & bypass enabled`
      );
    }
  }

  // 2. Real congestion / spillback prediction alerts (deduplicated per junction for 18s simTime)
  for (const jId of net.congestedJunctions) {
    const intel = net.junctionIntel[jId];
    const last = state.lastCongestionAlertKeyTime[jId] ?? -999;
    if (intel.spillbackRisk >= 0.55 && state.simTime - last >= 18) {
      state.lastCongestionAlertKeyTime[jId] = state.simTime;
      pushTimelineEvent(
        state,
        'CONGESTION',
        jId,
        `Spillback risk ${Math.round(intel.spillbackRisk * 100)}% at ${JUNCTION_LABELS[jId]}`,
        intel.coordinationDirective
      );
    }
  }

  // 3. Rebuild REAL upcoming scheduled actions strictly from live simTime state
  const upcoming: ScheduledTimelineAction[] = [];

  // Soonest 2 real junction signal phase transitions
  const sortedJ = JUNCTION_IDS.map((id) => ({
    id,
    rem: Math.max(0, state.junctions[id].phaseDuration - state.junctions[id].phaseElapsed),
    nextPhase: state.junctions[id].nextPlannedPhase,
    isEmg: state.junctions[id].emergencyOverride,
  })).sort((a, b) => a.rem - b.rem);

  for (const item of sortedJ.slice(0, 2)) {
    const nextLbl =
      item.nextPhase === 'NS_GREEN'
        ? 'NS Green'
        : item.nextPhase === 'EW_GREEN'
          ? 'EW Green'
          : item.nextPhase.includes('YELLOW')
            ? 'Yellow Clearance'
            : 'All-Red Interval';
    upcoming.push({
      id: `sched-sig-${item.id}`,
      executeAt: state.simTime + item.rem,
      category: item.isEmg ? 'EMERGENCY' : 'SIGNAL',
      junctionId: item.id,
      title: `${JUNCTION_LABELS[item.id]} → ${nextLbl}`,
      detail: item.isEmg ? 'Emergency priority sequence' : 'Adaptive controller transition',
    });
  }

  // Next real ambulance / fire engine arrival milestones
  for (const bc of [net.ambulanceBroadcast, net.fireEngineBroadcast]) {
    if (bc?.nextJunction) {
      const nj = bc.nextJunction;
      const eta = bc.etaByJunction[nj] ?? 0;
      upcoming.push({
        id: `sched-${bc.kind.toLowerCase()}-${nj}`,
        executeAt: state.simTime + eta,
        category: 'EMERGENCY',
        junctionId: nj,
        title: `${bc.vehicleId} ETA · ${JUNCTION_LABELS[nj]}`,
        detail: bc.flushJunction
          ? `Flushing downstream ${JUNCTION_LABELS[bc.flushJunction]}`
          : 'Priority green wave held',
      });
    }
  }

  // Next real 8-junction coordination rebalance
  upcoming.push({
    id: 'sched-net-coord',
    executeAt: state.lastCoordCheckTime + 6.0,
    category: 'COORDINATION',
    junctionId: 'NETWORK',
    title: '8-Junction Network Rebalance',
    detail: 'Evaluate spillback links & green-wave offsets',
  });

  upcoming.sort((a, b) => a.executeAt - b.executeAt);
  state.scheduledActions = upcoming;
}

const cadenceCache = new WeakMap<
  SimulationState,
  { lastMetricsAt: number; lastNetworkAt: number; lastTimelineAt: number; lastEmgHash: string }
>();

export function stepSimulation(state: SimulationState, rawDt: number): void {
  if (!state.running) return;
  const clamped = Math.min(rawDt, 0.1) * state.speedMultiplier;
  if (clamped <= 0) return;

  const subSteps = Math.max(1, Math.ceil(clamped / 0.04));
  const dt = clamped / subSteps;

  for (let i = 0; i < subSteps; i++) {
    state.simTime += dt;
    rebuildSpatialGrid(state.vehicles);
    invalidateExitStatusCache(state);
    maybeSpawnTraffic(state, dt);
    updateJunctionSignals(state, dt);
    updateVehicles(state, dt);
  }

  let cadence = cadenceCache.get(state);
  if (!cadence) {
    cadence = { lastMetricsAt: -999, lastNetworkAt: -999, lastTimelineAt: -999, lastEmgHash: '' };
    cadenceCache.set(state, cadence);
  }

  const emgHash = `${state.ambulance?.vehicleId ?? ''}:${state.ambulance?.state ?? ''}|${state.fireEngine?.vehicleId ?? ''}:${state.fireEngine?.state ?? ''}`;
  const emgChanged = emgHash !== cadence.lastEmgHash;
  if (emgChanged) cadence.lastEmgHash = emgHash;

  // Stagger recomputeMetrics (0.25s) and computeSharedNetworkState (0.35s, offset) so they never spike on the same tick
  const needMetrics =
    emgChanged ||
    state.simTime - cadence.lastMetricsAt >= 0.25 ||
    state.simTime < cadence.lastMetricsAt;
  if (needMetrics) {
    cadence.lastMetricsAt = state.simTime;
    recomputeMetrics(state);
  }

  const needNetwork =
    emgChanged ||
    !state.sharedNetwork ||
    (!needMetrics && state.simTime - cadence.lastNetworkAt >= 0.35) ||
    state.simTime < cadence.lastNetworkAt;
  if (needNetwork) {
    cadence.lastNetworkAt = state.simTime;
    state.sharedNetwork = computeSharedNetworkState(state);
  }

  maybeEmitAutoDriverAlert(state);

  if (state.simTime - state.lastSampleTime >= 2.0) {
    recordDensitySample(state);
  }

  let forceTimeline = emgChanged;
  if (state.simTime - state.lastCoordCheckTime >= 6.0) {
    state.lastCoordCheckTime = state.simTime;
    forceTimeline = true;
    const net = state.sharedNetwork;
    const nsGreenCount = JUNCTION_IDS.filter((id) => state.junctions[id].phase === 'NS_GREEN').length;
    const activeEmgParts: string[] = [];
    if (state.ambulance) activeEmgParts.push(`Ambulance: ${state.ambulance.route.map((id) => id).join('→')}`);
    if (state.fireEngine) activeEmgParts.push(`Fire: ${state.fireEngine.route.map((id) => id).join('→')}`);
    state.coordinationMode =
      activeEmgParts.length > 0
        ? `Emergency Priority (${activeEmgParts.join(' | ')})`
        : net && net.spillbackLinks.length > 0
          ? `Spillback Metering (${net.spillbackLinks.length} links)`
          : nsGreenCount >= 3 && nsGreenCount <= 5
            ? '8-Junction Green-Wave Sync'
            : 'Congestion Balancing Offset';

    // Execute real network analysis & log coordination action onto the Active Timeline
    const congestedLbl =
      net && net.congestedJunctions.length > 0
        ? net.congestedJunctions.map((id) => JUNCTION_LABELS[id]).join(', ')
        : 'None';
    pushTimelineEvent(
      state,
      'COORDINATION',
      'NETWORK',
      `8-Junction Sync · ${state.coordinationMode}`,
      `Avg congestion ${net?.networkCongestionPct ?? 0}% · Blocked corridors: ${net?.blockedCorridorCount ?? 0} · Congested: ${congestedLbl}`
    );
  }

  if (
    forceTimeline ||
    state.simTime - cadence.lastTimelineAt >= 0.5 ||
    state.simTime < cadence.lastTimelineAt
  ) {
    cadence.lastTimelineAt = state.simTime;
    emitRealNetworkAlertsAndTimeline(state);
  }
}

function selectBestLaneForCorridor(
  state: SimulationState,
  corridor: CorridorDef
): 0 | 1 {
  const vec = TRAVEL_VECTORS[corridor.travelDir];
  let load0 = 0;
  let load1 = 0;
  for (const v of state.vehicles) {
    if (v.dir !== corridor.travelDir) continue;
    const lat =
      corridor.axis === 'EW'
        ? Math.abs(v.z - corridor.centerZ)
        : Math.abs(v.x - corridor.centerX);
    if (lat > HALF_ROAD) continue;
    const along =
      corridor.axis === 'EW'
        ? (v.x - corridor.spawnX) * vec.dx
        : (v.z - corridor.spawnZ) * vec.dz;
    if (along >= 0 && along < 120) {
      if (v.laneIndex === 0) load0 += v.isStopped ? 2 : 1;
      else load1 += v.isStopped ? 2 : 1;
    }
  }
  return load1 < load0 ? 1 : 0;
}

function clearSpawnBubble(state: SimulationState, x: number, z: number): void {
  state.vehicles = state.vehicles.filter((v) => {
    if (v.isPriority) return true;
    const dx = v.x - x;
    const dz = v.z - z;
    const d2 = dx * dx + dz * dz;
    if (v.isLoopTurn && d2 <= 196) return false;
    return d2 > 49;
  });
}

function dispatchEmergencyVehicle(
  state: SimulationState,
  kind: EmergencyKind,
  corridor: CorridorDef,
  route: JunctionId[],
  corridorName: string,
  destinationJunction?: JunctionId,
  forceMultiTurn = false,
  options?: { vehicleId?: string; tripId?: string; driverName?: string }
): boolean {
  const slot: 'ambulance' | 'fireEngine' = kind === 'AMBULANCE' ? 'ambulance' : 'fireEngine';
  if (state[slot]) return false;
  const vehType: VehicleType = kind === 'AMBULANCE' ? 'ambulance' : 'fire_engine';
  const label = kind === 'AMBULANCE' ? 'Ambulance' : 'Fire Engine';

  let bestLane = selectBestLaneForCorridor(state, corridor);
  if (forceMultiTurn && route.length >= 2) {
    const firstTurnDir = getDirectionBetweenJunctions(route[0], route[1]);
    if (firstTurnDir === RIGHT_TURN_DIR[corridor.travelDir]) bestLane = 1;
    else if (firstTurnDir === LEFT_TURN_DIR[corridor.travelDir]) bestLane = 0;
  }

  const veh = createVehicleAt(state, corridor, vehType, 0, bestLane, 'STRAIGHT');
  const requestedId = options?.vehicleId?.trim();

  // If dispatching a new ambulance to a hospital bay that still holds a previously parked ambulance,
  // or reusing a registered ambulance ID that is parked elsewhere, clear the stale parked record first
  // so the moving ambulance keeps its exact registered ID (e.g. AMB-101..AMB-104) with no duplicate.
  if (kind === 'AMBULANCE' && (destinationJunction || requestedId)) {
    state.vehicles = state.vehicles.filter((o) => {
      if (o.specialState !== 'PARKED_HOSPITAL') return true;
      if (destinationJunction && o.parkedAtJunction === destinationJunction) return false;
      if (requestedId && o.id === requestedId) return false;
      return true;
    });
    if (
      state.parkedAmbulance &&
      ((destinationJunction && state.parkedAmbulance.parkedAtHospital === destinationJunction) ||
        (requestedId && state.parkedAmbulance.vehicleId === requestedId))
    ) {
      state.parkedAmbulance = null;
    }
  }

  if (requestedId && kind === 'AMBULANCE') {
    // Avoid colliding with an existing active vehicle ID in the scene
    if (!state.vehicles.some((o) => o.id === requestedId)) {
      veh.id = requestedId;
    }
  }
  veh.route = [...route];
  veh.routeIndex = 0;
  const isRealHospitalDest = Boolean(destinationJunction && HOSPITAL_JUNCTIONS.includes(destinationJunction));
  veh.destinationHospital = kind === 'AMBULANCE' && isRealHospitalDest ? (destinationJunction ?? null) : null;
  veh.specialState = 'NORMAL';

  clearSpawnBubble(state, veh.x, veh.z);
  state.vehicles.push(veh);
  rebuildSpatialGrid(state.vehicles);

  const emergId = options?.tripId?.trim() || `emg-${++state.nextEventSeq}`;
  const info: EmergencyRouteInfo = {
    id: emergId,
    kind,
    vehicleId: veh.id,
    corridorName,
    route: [...route],
    travelAxis: corridor.axis,
    travelDir: corridor.travelDir,
    entryJunction: route[0],
    destinationJunction: destinationJunction ?? route[route.length - 1],
    nextJunction: route[0],
    clearedJunctions: [],
    state: 'APPROACHING',
    startedAt: state.simTime,
    estimatedClearSec: Math.round(route.length * 4.5 * 10) / 10,
    isMultiTurnRoute: forceMultiTurn || route.length > 3,
    flushJunction: route[1] ?? null,
    parkedAtHospital: null,
    originStation: null,
    completed: false,
    completedAt: null,
    tripId: options?.tripId ?? null,
    externalUnitId: requestedId ?? null,
  };
  state[slot] = info;

  const driverSuffix = options?.driverName ? ` · Driver: ${options.driverName}` : '';
  const tripPrefix = options?.tripId ? `[${options.tripId}] ` : '';

  state.emergencyHistory.unshift({
    id: emergId,
    kind,
    vehicleId: veh.id,
    corridorName,
    route: [...route],
    triggeredAt: state.simTime,
    clearedAt: null,
    durationSec: 0,
    status: 'ACTIVE',
    impactNote: `${tripPrefix}Coordinating ${label.toLowerCase()} green wave across ${route.map((id) => JUNCTION_LABELS[id]).join(' → ')}${driverSuffix}`,
  });

  pushActivity(
    state,
    'EMERGENCY',
    route[0],
    `${label} dispatched (${veh.id})`,
    `${tripPrefix}${corridorName} · Preempting ${route.map((id) => JUNCTION_LABELS[id]).join(' → ')} safely via clearance intervals${driverSuffix}`
  );

  recomputeMetrics(state);
  state.sharedNetwork = computeSharedNetworkState(state);
  emitRealNetworkAlertsAndTimeline(state);
  return true;
}

const HOSPITAL_DISPATCH_SPECS: Array<{
  fromEntryCorridorId: string;
  toH: 'J1' | 'J3' | 'J5' | 'J7';
  route: JunctionId[];
}> = [
  { fromEntryCorridorId: 'C_N_E', toH: 'J1', route: ['J1', 'J2'] }, // E-bound on z=-38, turns right into J1 bay (-76, -19.8)
  { fromEntryCorridorId: 'C_N_W', toH: 'J3', route: ['J4', 'J3', 'J2'] }, // W-bound on z=-38, turns right into J3 bay (0, -56.2)
  { fromEntryCorridorId: 'C_S_E', toH: 'J5', route: ['J5', 'J6'] }, // E-bound on z=+38, turns right into J5 bay (-76, +56.2)
  { fromEntryCorridorId: 'C_S_E', toH: 'J7', route: ['J5', 'J6', 'J7'] }, // E-bound on z=+38, turns right into J7 bay (0, +56.2)
];

/**
 * Dispatches an ambulance along the shortest congestion-aware route to one of the
 * 4 city hospitals (J1 SONA HOSPITAL, J3 NEW BUSSTAND, J5 OLD BUSSTAND, J7 HOSPITAL JUNCTION).
 * Each route finishes with a smooth right-hand approach directly past the hospital's AMBULANCE ENTRY gate
 * so the ambulance physically drives into the compound and parks inside its bay.
 */
export function triggerAmbulanceEmergency(
  state: SimulationState,
  corridorIndex?: number,
  targetHospital?: 'J1' | 'J3' | 'J5' | 'J7'
): boolean {
  if (state.ambulance) return false;
  if (corridorIndex !== undefined && !targetHospital) {
    const corridor = CORRIDORS[corridorIndex % CORRIDORS.length];
    return dispatchEmergencyVehicle(
      state,
      'AMBULANCE',
      corridor,
      [...corridor.route],
      corridor.name,
      undefined,
      false
    );
  }

  // Rotate destinations across ALL 4 hospitals (J1, J3, J5, J7), each with a clean road-side right-turn entry corridor!
  const ambRuns = state.emergencyHistory.filter((e) => (e.kind ?? 'AMBULANCE') === 'AMBULANCE').length;
  const spec = targetHospital
    ? HOSPITAL_DISPATCH_SPECS.find((h) => h.toH === targetHospital) ?? HOSPITAL_DISPATCH_SPECS[0]
    : HOSPITAL_DISPATCH_SPECS[ambRuns % HOSPITAL_DISPATCH_SPECS.length];
  const entryCorridor =
    CORRIDORS.find((c) => c.id === spec.fromEntryCorridorId) ?? CORRIDORS[0];
  const fullName = `${JUNCTION_LABELS[spec.route[0]]} → ${HOSPITAL_NAMES[spec.toH] ?? spec.toH}`;
  return dispatchEmergencyVehicle(
    state,
    'AMBULANCE',
    entryCorridor,
    [...spec.route],
    fullName,
    spec.toH,
    true
  );
}

/**
 * Dispatches a registered external ambulance (e.g. from SMARTFLOW EMERGENCY CONNECT)
 * to one of the 4 real hospital campuses (J1, J3, J5, J7), linking the external tripId
 * and activating real emergency signal preemption + hospital bay parking.
 */
export function dispatchAmbulanceToHospital(
  state: SimulationState,
  params: {
    hospitalId: 'J1' | 'J3' | 'J5' | 'J7';
    vehicleId?: string;
    tripId?: string;
    driverName?: string;
  }
): { ok: boolean; error?: string; route?: JunctionId[]; vehicleId?: string; corridorName?: string } {
  // Idempotent guard: if this exact tripId is already active, return success without duplicating
  if (params.tripId && state.ambulance?.tripId === params.tripId) {
    return {
      ok: true,
      route: [...state.ambulance.route],
      vehicleId: state.ambulance.vehicleId,
      corridorName: state.ambulance.corridorName,
    };
  }
  if (state.ambulance) {
    return {
      ok: false,
      error: `Another ambulance (${state.ambulance.vehicleId}) is already active on ${state.ambulance.corridorName}`,
    };
  }
  const spec = HOSPITAL_DISPATCH_SPECS.find((h) => h.toH === params.hospitalId);
  if (!spec) {
    return { ok: false, error: `Unknown hospital junction: ${params.hospitalId}` };
  }
  // Ensure live simulation advances when an external dispatch arrives
  if (!state.running) {
    state.running = true;
  }
  const entryCorridor = CORRIDORS.find((c) => c.id === spec.fromEntryCorridorId) ?? CORRIDORS[0];
  const fullName = `${JUNCTION_LABELS[spec.route[0]]} → ${HOSPITAL_NAMES[spec.toH] ?? spec.toH}`;
  const started = dispatchEmergencyVehicle(
    state,
    'AMBULANCE',
    entryCorridor,
    [...spec.route],
    fullName,
    spec.toH,
    true,
    {
      vehicleId: params.vehicleId,
      tripId: params.tripId,
      driverName: params.driverName,
    }
  );
  const created = state.ambulance as EmergencyRouteInfo | null;
  if (!started || !created) {
    return { ok: false, error: 'Unable to dispatch ambulance in simulation' };
  }
  return {
    ok: true,
    route: [...created.route],
    vehicleId: created.vehicleId,
    corridorName: created.corridorName,
  };
}

/**
 * Cancels an active ambulance dispatch (restores adaptive signals immediately across all 8 junctions).
 */
export function cancelAmbulanceEmergency(
  state: SimulationState,
  tripId?: string,
  reason = 'Cancelled by driver'
): boolean {
  const emg = state.ambulance;
  if (!emg) return false;
  if (tripId && emg.tripId && emg.tripId !== tripId) return false;

  const activeVehId = emg.vehicleId;
  state.vehicles = state.vehicles.filter((v) => v.id !== activeVehId);
  rebuildSpatialGrid(state.vehicles);

  for (const jId of JUNCTION_IDS) {
    const j = state.junctions[jId];
    if (j.emergencyOverride && !state.fireEngine) {
      j.emergencyOverride = false;
      j.emergencyAxis = null;
    }
  }

  const hist = state.emergencyHistory.find((e) => e.id === emg.id);
  if (hist) {
    hist.status = 'CLEARED';
    hist.clearedAt = state.simTime;
    hist.durationSec = Math.round((state.simTime - hist.triggeredAt) * 10) / 10;
    hist.impactNote = `${reason} · Adaptive signal control restored`;
  }

  pushActivity(
    state,
    'EMERGENCY',
    'NETWORK',
    `Ambulance dispatch cancelled (${activeVehId})`,
    `${reason}. Adaptive signal control restored across all 8 junctions.`
  );

  state.ambulance = null;
  recomputeMetrics(state);
  state.sharedNetwork = computeSharedNetworkState(state);
  emitRealNetworkAlertsAndTimeline(state);
  return true;
}

/**
 * Marks an active or parked ambulance trip as completed and ensures adaptive signals are restored.
 */
export function completeAmbulanceTrip(
  state: SimulationState,
  tripId?: string,
  reason = 'Trip completed by driver'
): boolean {
  const active = state.ambulance;
  if (active && (!tripId || !active.tripId || active.tripId === tripId)) {
    const hist = state.emergencyHistory.find((e) => e.id === active.id);
    if (hist) {
      hist.status = 'CLEARED';
      hist.clearedAt = state.simTime;
      hist.durationSec = Math.round((state.simTime - hist.triggeredAt) * 10) / 10;
      hist.impactNote = `${reason} · Adaptive signal control restored`;
    }
    const veh = state.vehicles.find((v) => v.id === active.vehicleId);
    const hospId = (active.destinationJunction ?? 'J1') as 'J1' | 'J3' | 'J5' | 'J7';
    if (veh) {
      const access = HOSPITAL_ACCESS[hospId];
      if (access) {
        veh.x = access.bayPoint.x;
        veh.z = access.bayPoint.z;
        veh.heading = access.bayHeading;
      }
      veh.speed = 0;
      veh.isStopped = true;
      veh.specialState = 'PARKED_HOSPITAL';
      veh.parkedAtJunction = hospId;
      veh.waypoints = undefined;
      veh.waypointIndex = 0;
    }
    state.parkedAmbulance = {
      ...active,
      route: [...active.route],
      clearedJunctions: [...active.clearedJunctions],
      state: 'PARKED',
      nextJunction: null,
      flushJunction: null,
      parkedAtHospital: hospId,
      completed: true,
      completedAt: state.simTime,
      estimatedClearSec: 0,
    };
    state.ambulance = null;
    for (const jId of JUNCTION_IDS) {
      const j = state.junctions[jId];
      if (j.emergencyOverride && !state.fireEngine) {
        j.emergencyOverride = false;
        j.emergencyAxis = null;
      }
    }
    pushActivity(
      state,
      'EMERGENCY',
      hospId,
      `Ambulance trip completed (${active.vehicleId})`,
      `${reason}. Adaptive signals restored across all 8 junctions.`
    );
    rebuildSpatialGrid(state.vehicles);
    recomputeMetrics(state);
    state.sharedNetwork = computeSharedNetworkState(state);
    emitRealNetworkAlertsAndTimeline(state);
    return true;
  }

  const parked = state.parkedAmbulance;
  if (parked && (!tripId || parked.tripId === tripId)) {
    state.vehicles = state.vehicles.filter(
      (v) => !(v.id === parked.vehicleId && v.specialState === 'PARKED_HOSPITAL')
    );
    state.parkedAmbulance = null;
    rebuildSpatialGrid(state.vehicles);
    return true;
  }
  return false;
}

/**
 * Extracts real-time ambulance position, heading, speed, route progress, and corridor signal states
 * straight from the live simulation state for streaming to SMARTFLOW EMERGENCY CONNECT.
 */
export function getAmbulanceTelemetry(state: SimulationState): AmbulanceTelemetry {
  const junctionCongestion: Partial<Record<JunctionId, number>> = {};
  for (const jId of JUNCTION_IDS) {
    junctionCongestion[jId] = state.junctions[jId].congestionPct;
  }

  const emg = state.ambulance;
  if (!emg) {
    const parked = state.parkedAmbulance;
    const parkedVeh = parked ? state.vehicles.find((v) => v.id === parked.vehicleId) : null;
    const parkedHosp = (parked?.parkedAtHospital ?? null) as 'J1' | 'J3' | 'J5' | 'J7' | null;
    return {
      active: false,
      tripId: parked?.tripId ?? null,
      vehicleId: parked?.vehicleId ?? null,
      externalUnitId: parked?.externalUnitId ?? null,
      state: parked ? 'PARKED' : 'IDLE',
      x: parkedVeh ? Math.round(parkedVeh.x * 100) / 100 : null,
      z: parkedVeh ? Math.round(parkedVeh.z * 100) / 100 : null,
      heading: parkedVeh ? Math.round(parkedVeh.heading * 1000) / 1000 : null,
      speed: parkedVeh ? Math.round(parkedVeh.speed * 100) / 100 : 0,
      dir: parkedVeh?.dir ?? null,
      destinationHospital: parkedHosp,
      hospitalName: parkedHosp ? HOSPITAL_NAMES[parkedHosp] ?? JUNCTION_LABELS[parkedHosp] : null,
      nextJunction: null,
      clearedJunctions: parked ? [...parked.clearedJunctions] : [],
      route: parked ? [...parked.route] : [],
      corridorName: parked?.corridorName ?? null,
      estimatedClearSec: 0,
      parkedAtHospital: parkedHosp,
      corridorSignals: [],
      junctionCongestion,
      simTime: Math.round(state.simTime * 10) / 10,
      simRunning: state.running,
    };
  }

  const veh = state.vehicles.find((v) => v.id === emg.vehicleId);
  const destHosp =
    emg.destinationJunction && HOSPITAL_JUNCTIONS.includes(emg.destinationJunction)
      ? (emg.destinationJunction as 'J1' | 'J3' | 'J5' | 'J7')
      : null;

  return {
    active: true,
    tripId: emg.tripId ?? null,
    vehicleId: emg.vehicleId,
    externalUnitId: emg.externalUnitId ?? null,
    state: emg.state,
    x: veh ? Math.round(veh.x * 100) / 100 : null,
    z: veh ? Math.round(veh.z * 100) / 100 : null,
    heading: veh ? Math.round(veh.heading * 1000) / 1000 : null,
    speed: veh ? Math.round(veh.speed * 100) / 100 : null,
    dir: veh?.dir ?? emg.travelDir,
    destinationHospital: destHosp,
    hospitalName: destHosp ? HOSPITAL_NAMES[destHosp] ?? JUNCTION_LABELS[destHosp] : null,
    nextJunction: emg.nextJunction,
    clearedJunctions: [...emg.clearedJunctions],
    route: [...emg.route],
    corridorName: emg.corridorName,
    estimatedClearSec: emg.estimatedClearSec,
    parkedAtHospital: emg.parkedAtHospital ?? null,
    corridorSignals: emg.route.map((jId) => {
      const j = state.junctions[jId];
      return {
        junctionId: jId,
        name: JUNCTION_LABELS[jId],
        phase: j.phase,
        emergencyOverride: j.emergencyOverride,
        emergencyAxis: j.emergencyAxis,
        congestionPct: j.congestionPct,
      };
    }),
    junctionCongestion,
    simTime: Math.round(state.simTime * 10) / 10,
    simRunning: state.running,
  };
}

/**
 * Independent Fire Engine Emergency Dispatch System from J8 CENTRAL FIRE STATION.
 * Spawns physically inside J8 Fire Station's open center EXIT garage bay, rolls out onto the South Corridor,
 * responds to an assigned destination across the 8-junction grid, and automatically RETURNS to J8's RETURN bay!
 */
export function triggerFireEngineEmergency(
  state: SimulationState,
  corridorIndex?: number
): boolean {
  if (state.fireEngine) return false;
  if (corridorIndex !== undefined) {
    let idx = corridorIndex % CORRIDORS.length;
    if (
      state.ambulance &&
      CORRIDORS[idx].route[0] === state.ambulance.entryJunction &&
      CORRIDORS[idx].travelDir === state.ambulance.travelDir
    ) {
      idx = (idx + 2) % CORRIDORS.length;
    }
    const corridor = CORRIDORS[idx];
    return dispatchEmergencyVehicle(
      state,
      'FIRE_ENGINE',
      corridor,
      [...corridor.route],
      `Fire Response · ${corridor.name}`,
      corridor.route[corridor.route.length - 1],
      false
    );
  }

  // Clear any previously returned fire engine parked in the return bay so bays stay clean
  state.vehicles = state.vehicles.filter(
    (v) => !(v.type === 'fire_engine' && v.specialState === 'PARKED_HOSPITAL' && v.parkedAtJunction === 'J8')
  );

  const missions: Array<{ dest: JunctionId; label: string; fullRoute: JunctionId[] }> = [
    { dest: 'J4', label: 'Fire Response · Fairlands Commercial', fullRoute: ['J8', 'J4', 'J3', 'J7', 'J8'] },
    { dest: 'J3', label: 'Fire Response · New Busstand Depot', fullRoute: ['J8', 'J4', 'J3', 'J7', 'J8'] },
    { dest: 'J2', label: 'Fire Response · 5 Roads Plaza', fullRoute: ['J8', 'J4', 'J3', 'J2', 'J6', 'J7', 'J8'] },
    { dest: 'J6', label: 'Fire Response · Kurangusavadi District', fullRoute: ['J8', 'J4', 'J3', 'J2', 'J6', 'J7', 'J8'] },
    { dest: 'J1', label: 'Fire Response · Sona Sector', fullRoute: ['J8', 'J4', 'J3', 'J2', 'J1', 'J5', 'J6', 'J7', 'J8'] },
  ];
  const fireRuns = state.emergencyHistory.filter((e) => e.kind === 'FIRE_ENGINE').length;
  const mission = missions[fireRuns % missions.length];
  // emg.route omits the trailing duplicate 'J8' (so J8 index 0 isn't confused with J8 return bay),
  // while veh.route includes 'J8' so the truck turns cleanly Eastbound at J7 toward the J8 RETURN bay.
  const route = mission.fullRoute.slice(0, -1);

  const spec = VEHICLE_SPECS.fire_engine;
  const vehId = `FIR-${state.nextVehicleSeq++}`;
  const veh: Vehicle = {
    id: vehId,
    type: 'fire_engine',
    x: FIRE_STATION_ACCESS.bayPoint.x,
    z: FIRE_STATION_ACCESS.bayPoint.z,
    heading: FIRE_STATION_ACCESS.bayHeading,
    dir: 'N',
    approachDir: 'S',
    speed: 0,
    maxSpeed: spec.maxSpeed,
    accel: spec.accel,
    decel: spec.decel,
    length: spec.length,
    width: spec.width,
    height: spec.height,
    laneIndex: 1,
    laneShift: 0,
    targetLaneShift: 0,
    color: '#b91c1c',
    waitTime: 0,
    totalWaitTime: 0,
    isStopped: false,
    route: [...mission.fullRoute],
    routeIndex: 0,
    passedJunctions: [],
    turnIntent: 'STRAIGHT',
    turning: false,
    isLoopTurn: false,
    turnProgress: 0,
    turnStartX: 0,
    turnStartZ: 0,
    turnEndX: 0,
    turnEndZ: 0,
    turnCtrlX: 0,
    turnCtrlZ: 0,
    turnTargetDir: 'E', // merge smoothly Eastbound onto South Corridor toward J8 intersection!
    turnWaitTime: 0,
    isPriority: true,
    alertedFor: null,
    specialState: 'DEPARTING_STATION',
    waypoints: [
      { x: FIRE_STATION_ACCESS.apronPoint.x, z: FIRE_STATION_ACCESS.apronPoint.z, targetSpeed: 5.8 },
      { x: FIRE_STATION_ACCESS.exitEastRoadPoint.x, z: FIRE_STATION_ACCESS.exitEastRoadPoint.z, targetSpeed: 8.6 },
    ],
    waypointIndex: 0,
    originStation: 'J8',
    steeringAngle: 0,
    pitchAngle: 0,
    bouncePhase: 0,
  };

  state.vehicles.push(veh);
  rebuildSpatialGrid(state.vehicles);

  const emergId = `emg-${++state.nextEventSeq}`;
  const info: EmergencyRouteInfo = {
    id: emergId,
    kind: 'FIRE_ENGINE',
    vehicleId: veh.id,
    corridorName: `J8 Fire Station → ${mission.label.replace('Fire Response · ', '')}`,
    route: [...route],
    travelAxis: 'EW',
    travelDir: 'E',
    entryJunction: 'J8',
    destinationJunction: mission.dest,
    nextJunction: 'J8',
    clearedJunctions: [],
    state: 'DEPARTING_STATION',
    startedAt: state.simTime,
    estimatedClearSec: Math.round(route.length * 5.6 * 10) / 10,
    isMultiTurnRoute: true,
    flushJunction: route[1] ?? null,
    originStation: 'J8',
    returningToStation: false,
    completed: false,
    completedAt: null,
  };
  state.fireEngine = info;

  state.emergencyHistory.unshift({
    id: emergId,
    kind: 'FIRE_ENGINE',
    vehicleId: veh.id,
    corridorName: info.corridorName,
    route: [...route],
    triggeredAt: state.simTime,
    clearedAt: null,
    durationSec: 0,
    status: 'ACTIVE',
    impactNote: `Departing J8 Fire Station exit bay · Preempting ${route.map((id) => JUNCTION_LABELS[id]).join(' → ')} (auto-return to J8)`,
  });

  pushActivity(
    state,
    'EMERGENCY',
    'J8',
    `Fire Engine departing J8 (${veh.id})`,
    `${info.corridorName} · Leaving Central Fire Station exit bay toward ${JUNCTION_LABELS[mission.dest]}`
  );

  recomputeMetrics(state);
  state.sharedNetwork = computeSharedNetworkState(state);
  emitRealNetworkAlertsAndTimeline(state);
  return true;
}

/**
 * Dispatches an ambulance along a connected multi-junction emergency route
 * (J1 → J2 → J3 → J7 → J6 → J5) with real turning navigation & downstream flush preemption.
 */
export function triggerSixJunctionAmbulance(state: SimulationState): boolean {
  if (state.ambulance) return false;
  const corridor = CORRIDORS[0];
  const fullRoute: JunctionId[] = ['J1', 'J2', 'J3', 'J7', 'J6', 'J5'];
  return dispatchEmergencyVehicle(
    state,
    'AMBULANCE',
    corridor,
    fullRoute,
    'Full Multi-Junction Emergency Ring',
    'J5',
    true
  );
}

export function addRandomVehicles(state: SimulationState, count = 10): number {
  rebuildSpatialGrid(state.vehicles);
  let added = 0;
  for (let i = 0; i < count; i++) {
    if (state.vehicles.length >= MAX_VEHICLES) break;
    const corridor = CORRIDORS[Math.floor(runtimeRng() * CORRIDORS.length)];
    const laneIdx = (i % 2) as 0 | 1;
    const offVec = getLaneOffset(corridor.travelDir, laneIdx);
    const vec = TRAVEL_VECTORS[corridor.travelDir];
    const firstJ = state.junctions[corridor.route[0]];
    for (let attempt = 0; attempt < 5; attempt++) {
      const off = attempt * 7.5;
      const sx = (corridor.axis === 'EW' ? corridor.spawnX : corridor.centerX + offVec.ox) + vec.dx * off;
      const sz = (corridor.axis === 'NS' ? corridor.spawnZ : corridor.centerZ + offVec.oz) + vec.dz * off;
      const type = pickVehicleType(runtimeRng);
      const vLen = VEHICLE_SPECS[type].length;
      if (firstJ) {
        const alongToJ = (firstJ.x - sx) * vec.dx + (firstJ.z - sz) * vec.dz;
        const distToStop = alongToJ - STOP_LINE_DIST - vLen * 0.5;
        if (distToStop < 14.0) continue;
      }
      if (isSpawnClear(state.vehicles, sx, sz, corridor.travelDir, 7.6)) {
        const nv = createVehicleAt(state, corridor, type, off, laneIdx);
        state.vehicles.push(nv);
        spatialBuckets[getGridCellIndex(nv.x, nv.z)].push(nv);
        added += 1;
        break;
      }
    }
  }
  recomputeMetrics(state);
  pushActivity(
    state,
    'SYSTEM',
    'NETWORK',
    `Added ${added} simulated vehicles`,
    'Adaptive controllers recalculated lane pressure across all eight junctions'
  );
  return added;
}

export function triggerManualDriverAlert(
  state: SimulationState,
  junctionId: JunctionId = 'J1'
): DriverAlert {
  const existingVehicle = state.vehicles.find((v) => {
    if (v.isPriority || v.turning) return false;
    const t = getTargetJunctionForVehicle(v, state);
    if (!t || t.id !== junctionId) return false;
    const dist = signedDistanceToStopLine(v, t);
    return dist > 2 && dist < 35;
  });

  if (existingVehicle) {
    const alert = emitDriverAlertForVehicle(state, existingVehicle);
    if (alert) return alert;
  }

  const corridor = CORRIDORS.find((c) => c.route[0] === junctionId) ?? CORRIDORS[0];
  const spawned = createVehicleAt(state, corridor, 'car', 14, 0, 'STRAIGHT');
  if (isSpawnClear(state.vehicles, spawned.x, spawned.z, spawned.dir, 6.0)) {
    state.vehicles.push(spawned);
  }
  recomputeMetrics(state);
  const alert = emitDriverAlertForVehicle(state, spawned);
  if (alert) return alert;

  const j = state.junctions[junctionId];
  return {
    id: `drv-${++state.nextEventSeq}`,
    vehicleId: spawned.id,
    junctionId,
    approachDir: spawned.approachDir,
    currentSignal: getSignalForDirection(j.phase, spawned.approachDir),
    expectedWaitSec: estimateWaitTime(j, spawned.approachDir, j.lanes[spawned.approachDir].queueLength),
    status: 'APPROACHING',
    message: `Vehicle approaching ${JUNCTION_LABELS[junctionId]} (${DIR_LABELS[spawned.approachDir]} lane)`,
    controllerAction: 'Notified controller · Simulated approach event active',
    createdAt: state.simTime,
    clearedAt: null,
  };
}

function syncEnvironmentDemand(state: SimulationState): void {
  const demand = computeEnvironmentDemand(state.trafficDensity, state.timeOfDay, state.weather);
  state.targetVehicles = demand.targetVehicles;
  state.effectiveSpawnRate = demand.spawnRate;
}

export function setTrafficDensity(state: SimulationState, density: TrafficDensityPreset): void {
  state.trafficDensity = density;
  state.densityFactor = DENSITY_PRESETS[density].factor;
  syncEnvironmentDemand(state);
  const dp = DENSITY_PRESETS[density];
  const detail = `${dp.label} active · Target ${state.targetVehicles} vehicles (${state.effectiveSpawnRate.toFixed(1)}/s) · ${dp.description}`;
  pushActivity(state, 'SYSTEM', 'NETWORK', `Traffic density set to ${dp.label}`, detail);
  pushTimelineEvent(state, 'ANALYSIS', 'NETWORK', `Density → ${dp.shortLabel} (target ${state.targetVehicles})`, detail);
}

export function setTimeOfDay(state: SimulationState, timeOfDay: TimeOfDay): void {
  state.timeOfDay = timeOfDay;
  syncEnvironmentDemand(state);
  const tp = TIME_OF_DAY_PROFILES[timeOfDay];
  const detail = `${tp.description} · Target ${state.targetVehicles} vehicles (${Math.round(tp.demandMult * 100)}% demand)`;
  pushActivity(state, 'SYSTEM', 'NETWORK', `Time of day set to ${tp.label}`, detail);
  pushTimelineEvent(state, 'ANALYSIS', 'NETWORK', `Time → ${tp.label} (${state.targetVehicles} target)`, detail);
}

export function setWeather(state: SimulationState, weather: WeatherCondition): void {
  state.weather = weather;
  syncEnvironmentDemand(state);
  const wp = WEATHER_PROFILES[weather];
  const detail = `Visibility ${wp.visibilityPct}% · Speed factor ${Math.round(wp.speedMult * 100)}% · Safe headway +${wp.headwayAdd.toFixed(2)}s`;
  pushActivity(state, 'SYSTEM', 'NETWORK', `Weather set to ${wp.label}`, detail);
  pushTimelineEvent(state, 'ANALYSIS', 'NETWORK', `Weather → ${wp.label} (${wp.visibilityPct}% vis)`, detail);
}

export function setDensityFactor(state: SimulationState, factor: number): void {
  const clamped = Math.round(clamp(factor, 0.3, 2.2) * 10) / 10;
  const preset = factorToDensityPreset(clamped);
  state.trafficDensity = preset;
  state.densityFactor = clamped;
  syncEnvironmentDemand(state);
  pushActivity(
    state,
    'SYSTEM',
    'NETWORK',
    `Traffic arrival rate set to ${Math.round(state.densityFactor * 100)}% (${DENSITY_PRESETS[preset].label})`,
    `Target population updated to ${state.targetVehicles} vehicles across all eight junctions`
  );
}

interface SnapshotSliceCache {
  densityKey: string;
  densityHistory: SimulationSnapshot['densityHistory'];
  alertsKey: string;
  driverAlerts: SimulationSnapshot['driverAlerts'];
  feedKey: string;
  activityFeed: SimulationSnapshot['activityFeed'];
  phaseKey: string;
  phaseHistory: SimulationSnapshot['phaseHistory'];
  emgHistKey: string;
  emergencyHistory: SimulationSnapshot['emergencyHistory'];
  timelineKey: string;
  activeTimeline: SimulationSnapshot['activeTimeline'];
  vehicleCounts: Record<VehicleType, number> | null;
  junctionKeys: Record<JunctionId, string>;
  junctionCopies: Partial<Record<JunctionId, JunctionState>>;
  junctionsRecord: Record<JunctionId, JunctionState> | null;
}

const snapshotSliceCache = new WeakMap<SimulationState, SnapshotSliceCache>();

export function buildSnapshot(state: SimulationState): SimulationSnapshot {
  let cache = snapshotSliceCache.get(state);
  if (!cache) {
    cache = {
      densityKey: '',
      densityHistory: [],
      alertsKey: '',
      driverAlerts: [],
      feedKey: '',
      activityFeed: [],
      phaseKey: '',
      phaseHistory: [],
      emgHistKey: '',
      emergencyHistory: [],
      timelineKey: '',
      activeTimeline: [],
      vehicleCounts: null,
      junctionKeys: {} as Record<JunctionId, string>,
      junctionCopies: {},
      junctionsRecord: null,
    };
    snapshotSliceCache.set(state, cache);
  }

  let totalQueued = 0;
  let congSum = 0;
  let waitSum = 0;
  let anyJunctionChanged = !cache.junctionsRecord;

  const junctionsCopy = anyJunctionChanged
    ? ({} as Record<JunctionId, JunctionState>)
    : (cache.junctionsRecord as Record<JunctionId, JunctionState>);

  for (let i = 0; i < JUNCTION_IDS.length; i++) {
    const id = JUNCTION_IDS[i];
    const j = state.junctions[id];
    const jKey = `${j.phase}|${Math.floor(j.phaseElapsed * 2)}|${j.phaseDuration}|${j.totalVehicles}|${j.totalQueued}|${j.congestionPct}|${j.avgWaitTime}|${j.emergencyOverride ? 1 : 0}|${j.vehiclesInJunction}|${j.greenExtensionActive ? 1 : 0}|${j.throughputCount}|${j.nextPlannedPhase}|${j.lanes.N.signal}${j.lanes.S.signal}${j.lanes.E.signal}${j.lanes.W.signal}|${j.lanes.N.queueLength},${j.lanes.S.queueLength},${j.lanes.E.queueLength},${j.lanes.W.queueLength}|${j.lastDecisionReason}|${j.coordinatedNote}`;
    if (cache.junctionKeys[id] !== jKey || !cache.junctionCopies[id]) {
      cache.junctionKeys[id] = jKey;
      cache.junctionCopies[id] = {
        ...j,
        lanes: {
          N: { ...j.lanes.N },
          S: { ...j.lanes.S },
          E: { ...j.lanes.E },
          W: { ...j.lanes.W },
        },
      };
      anyJunctionChanged = true;
    }
    totalQueued += j.totalQueued;
    congSum += j.congestionPct;
    waitSum += j.avgWaitTime;
  }

  let finalJunctions = junctionsCopy;
  if (anyJunctionChanged) {
    finalJunctions = {} as Record<JunctionId, JunctionState>;
    for (let i = 0; i < JUNCTION_IDS.length; i++) {
      const id = JUNCTION_IDS[i];
      finalJunctions[id] = cache.junctionCopies[id]!;
    }
    cache.junctionsRecord = finalJunctions;
  }

  const count = JUNCTION_IDS.length;
  const networkCongestionPct = Math.round(congSum / count);
  const avgWaitTime = Math.round((waitSum / count) * 10) / 10;
  const envDemand = computeEnvironmentDemand(state.trafficDensity, state.timeOfDay, state.weather);

  const nextCounts: Record<VehicleType, number> = {
    motorcycle: 0,
    scooter: 0,
    car: 0,
    suv: 0,
    auto_rickshaw: 0,
    van: 0,
    mini_bus: 0,
    city_bus: 0,
    bus: 0,
    lorry: 0,
    ambulance: 0,
    fire_engine: 0,
  };
  for (let i = 0; i < state.vehicles.length; i++) {
    nextCounts[state.vehicles[i].type] += 1;
  }

  let vehicleCountsByType = nextCounts;
  const prevC = cache.vehicleCounts;
  if (
    prevC &&
    prevC.motorcycle === nextCounts.motorcycle &&
    prevC.scooter === nextCounts.scooter &&
    prevC.car === nextCounts.car &&
    prevC.suv === nextCounts.suv &&
    prevC.auto_rickshaw === nextCounts.auto_rickshaw &&
    prevC.van === nextCounts.van &&
    prevC.mini_bus === nextCounts.mini_bus &&
    prevC.city_bus === nextCounts.city_bus &&
    prevC.bus === nextCounts.bus &&
    prevC.lorry === nextCounts.lorry &&
    prevC.ambulance === nextCounts.ambulance &&
    prevC.fire_engine === nextCounts.fire_engine
  ) {
    vehicleCountsByType = prevC;
  } else {
    cache.vehicleCounts = nextCounts;
  }

  const dHist = state.densityHistory;
  const dLast = dHist.length > 0 ? dHist[dHist.length - 1] : null;
  const densityKey = `${dHist.length}|${dLast?.timeSec ?? -1}|${dLast?.networkCongestion ?? -1}|${dLast?.totalVehicles ?? -1}|${dLast?.avgWaitTime ?? -1}`;
  if (cache.densityKey !== densityKey) {
    cache.densityKey = densityKey;
    cache.densityHistory = dHist.slice(-30);
  }

  const alertsLen = Math.min(12, state.driverAlerts.length);
  let alertsStatusSig = '';
  for (let i = 0; i < alertsLen; i++) {
    alertsStatusSig += state.driverAlerts[i].status[0];
  }
  const alertsKey = `${state.driverAlerts.length}|${state.driverAlerts[0]?.id ?? ''}|${alertsStatusSig}`;
  if (cache.alertsKey !== alertsKey) {
    cache.alertsKey = alertsKey;
    cache.driverAlerts = state.driverAlerts.slice(0, 12);
  }

  const feedKey = `${state.activityFeed.length}|${state.activityFeed[0]?.id ?? ''}`;
  if (cache.feedKey !== feedKey) {
    cache.feedKey = feedKey;
    cache.activityFeed = state.activityFeed.slice(0, 24);
  }

  const phaseKey = `${state.phaseHistory.length}|${state.phaseHistory[0]?.id ?? ''}`;
  if (cache.phaseKey !== phaseKey) {
    cache.phaseKey = phaseKey;
    cache.phaseHistory = state.phaseHistory.slice(0, 30);
  }

  let activeEmergencyCount = 0;
  for (let i = 0; i < state.emergencyHistory.length; i++) {
    if (state.emergencyHistory[i].status === 'ACTIVE') activeEmergencyCount++;
  }
  const emgHistKey = `${state.emergencyHistory.length}|${state.emergencyHistory[0]?.id ?? ''}|${state.emergencyHistory[0]?.status ?? ''}|${activeEmergencyCount}`;
  if (cache.emgHistKey !== emgHistKey) {
    cache.emgHistKey = emgHistKey;
    cache.emergencyHistory = state.emergencyHistory.slice(0, 20);
  }

  const timelineKey = `${state.activeTimeline.length}|${state.activeTimeline[0]?.id ?? ''}`;
  if (cache.timelineKey !== timelineKey) {
    cache.timelineKey = timelineKey;
    cache.activeTimeline = state.activeTimeline.slice(0, 16);
  }

  return {
    running: state.running,
    speedMultiplier: state.speedMultiplier,
    simTime: state.simTime,
    densityFactor: state.densityFactor,
    trafficDensity: state.trafficDensity,
    timeOfDay: state.timeOfDay,
    weather: state.weather,
    targetVehicles: state.targetVehicles,
    effectiveSpawnRate: state.effectiveSpawnRate,
    effectiveSpeedMult: envDemand.speedMult,
    junctions: finalJunctions,
    totalVehicles: state.vehicles.length,
    totalQueued,
    networkCongestionPct,
    networkCongestionLevel: getCongestionLevel(networkCongestionPct),
    avgWaitTime,
    totalThroughput: state.totalThroughput,
    ambulance: state.ambulance
      ? {
          ...state.ambulance,
          route: [...state.ambulance.route],
          clearedJunctions: [...state.ambulance.clearedJunctions],
        }
      : null,
    parkedAmbulance: state.parkedAmbulance
      ? {
          ...state.parkedAmbulance,
          route: [...state.parkedAmbulance.route],
          clearedJunctions: [...state.parkedAmbulance.clearedJunctions],
        }
      : null,
    fireEngine: state.fireEngine
      ? {
          ...state.fireEngine,
          route: [...state.fireEngine.route],
          clearedJunctions: [...state.fireEngine.clearedJunctions],
        }
      : null,
    activeEmergencyCount,
    driverAlerts: cache.driverAlerts,
    activityFeed: cache.activityFeed,
    phaseHistory: cache.phaseHistory,
    emergencyHistory: cache.emergencyHistory,
    densityHistory: cache.densityHistory,
    sharedNetwork: state.sharedNetwork,
    activeTimeline: cache.activeTimeline,
    upcomingTimeline: state.scheduledActions.slice(0, 4),
    coordinationMode: state.coordinationMode,
    vehicleCountsByType,
  };
}
