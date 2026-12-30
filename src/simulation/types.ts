export type Direction = 'N' | 'S' | 'E' | 'W';
export type Axis = 'NS' | 'EW';
export type SignalLight = 'RED' | 'YELLOW' | 'GREEN';

export type SignalPhase =
  | 'NS_GREEN'
  | 'NS_YELLOW'
  | 'ALL_RED_TO_EW'
  | 'EW_GREEN'
  | 'EW_YELLOW'
  | 'ALL_RED_TO_NS';

export type JunctionId =
  | 'J1'
  | 'J2'
  | 'J3'
  | 'J4'
  | 'J5'
  | 'J6'
  | 'J7'
  | 'J8';

export type EmergencyKind = 'AMBULANCE' | 'FIRE_ENGINE';

export type VehicleType =
  | 'motorcycle'
  | 'scooter'
  | 'car'
  | 'suv'
  | 'auto_rickshaw'
  | 'van'
  | 'mini_bus'
  | 'city_bus'
  | 'bus'
  | 'lorry'
  | 'ambulance'
  | 'fire_engine';

export type CongestionLevel = 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL';

export type TrafficDensityPreset = 'LOW' | 'NORMAL' | 'HIGH' | 'EXTREME';
export type TimeOfDay = 'MORNING' | 'AFTERNOON' | 'EVENING' | 'NIGHT';
export type WeatherCondition = 'CLEAR' | 'CLOUDY' | 'RAIN' | 'FOG';

export type AmbulanceState =
  | 'IDLE'
  | 'APPROACHING'
  | 'TRANSITIONING'
  | 'PREEMPTING'
  | 'ENTERING_HOSPITAL'
  | 'PARKED'
  | 'DEPARTING_STATION'
  | 'RETURNING'
  | 'ENTERING_STATION'
  | 'CLEARING';

export type VehicleSpecialState =
  | 'NORMAL'
  | 'ENTERING_HOSPITAL'
  | 'PARKED_HOSPITAL'
  | 'DEPARTING_STATION'
  | 'ENTERING_STATION';

export interface RouteWaypoint {
  x: number;
  z: number;
  targetSpeed?: number;
  heading?: number;
}

export interface LaneMetrics {
  direction: Direction;
  vehicleCount: number;
  queueLength: number; // stopped or slow vehicles upstream of stop line
  approachingCount: number; // moving vehicles within 30m upstream
  avgWaitTime: number;
  maxWaitTime: number;
  arrivalRatePerMin: number;
  congestionPct: number;
  congestionLevel: CongestionLevel;
  signal: SignalLight;
}

export interface JunctionState {
  id: JunctionId;
  name: string;
  x: number;
  z: number;
  phase: SignalPhase;
  phaseElapsed: number;
  phaseDuration: number;
  minGreen: number;
  maxGreen: number;
  lanes: Record<Direction, LaneMetrics>;
  totalVehicles: number;
  totalQueued: number;
  vehiclesInJunction: number;
  congestionPct: number;
  congestionLevel: CongestionLevel;
  avgWaitTime: number;
  nextPlannedPhase: SignalPhase;
  priorityScoreNS: number;
  priorityScoreEW: number;
  greenExtensionActive: boolean;
  aiReevalTimer: number;
  lastDecisionReason: string;
  lastDecisionTime: number;
  emergencyOverride: boolean;
  emergencyAxis: Axis | null;
  coordinatedNote: string;
  driverBoostAxis: Axis | null;
  driverBoostTimer: number;
  throughputCount: number;
  arrivalTimestamps: Record<Direction, number[]>;
}

export interface Vehicle {
  id: string;
  type: VehicleType;
  x: number;
  z: number;
  heading: number; // radians, 0 = +Z, Math.PI = -Z, Math.PI/2 = +X, -Math.PI/2 = -X
  dir: Direction; // direction of travel: N (-Z), S (+Z), E (+X), W (-X)
  approachDir: Direction; // side of junction the vehicle approaches from (opposite of travel dir)
  speed: number;
  maxSpeed: number;
  accel: number;
  decel: number;
  length: number;
  width: number;
  height: number;
  laneIndex: 0 | 1; // 0 = inner lane (straight + left), 1 = outer lane (straight + right)
  laneShift: number; // lateral offset within own lane
  targetLaneShift: number;
  color: string;
  waitTime: number;
  totalWaitTime: number;
  isStopped: boolean;
  route: JunctionId[]; // ordered junctions this vehicle passes through
  routeIndex: number; // index of next target junction
  passedJunctions: JunctionId[];
  turnIntent: 'STRAIGHT' | 'RIGHT' | 'LEFT';
  turning: boolean;
  isLoopTurn: boolean; // smooth continuous U-turn loop at outer road end
  turnProgress: number;
  turnStartX: number;
  turnStartZ: number;
  turnEndX: number;
  turnEndZ: number;
  turnCtrlX: number;
  turnCtrlZ: number;
  turnTargetDir: Direction | null;
  turnWaitTime: number;
  isPriority: boolean;
  alertedFor: JunctionId | null;
  laneShiftCooldown?: number;
  // Hospital arrival / parking & Fire Station departure
  specialState?: VehicleSpecialState;
  waypoints?: RouteWaypoint[];
  waypointIndex?: number;
  parkedAtJunction?: JunctionId | null;
  destinationHospital?: JunctionId | null;
  originStation?: JunctionId | null;
  // Physics polish for realistic 3D animation
  steeringAngle?: number;
  pitchAngle?: number;
  bouncePhase?: number;
}

export interface LaneBlockageState {
  direction: Direction;
  laneIndex: 0 | 1;
  blocked: boolean;
  stoppedCount: number;
  maxWaitSec: number;
  reason: string;
}

export interface JunctionNetworkIntel {
  id: JunctionId;
  congestionPct: number;
  spillbackRisk: number; // 0..1 predicted probability of congestion spilling into adjacent junctions
  blockedExitDirs: Direction[];
  openExitDirs: Direction[];
  blockedLanes: LaneBlockageState[];
  upstreamMeterDirs: Direction[]; // approaches that upstream neighbors should hold back
  greenWaveBoostAxis: Axis | null;
  coordinationDirective: string;
  plannedSwitchInSec: number;
  plannedNextPhase: SignalPhase;
  ambulanceEtaSec: number | null; // ETA if junction is on active ambulance route
  fireEngineEtaSec: number | null; // ETA if junction is on active fire engine route
}

export interface EmergencyBroadcast {
  kind: EmergencyKind;
  vehicleId: string;
  route: JunctionId[];
  currentDir: Direction;
  nextJunction: JunctionId | null;
  flushJunction: JunctionId | null; // downstream junction proactively flushed ahead of emergency vehicle
  etaByJunction: Partial<Record<JunctionId, number>>;
}

export interface SharedNetworkState {
  updatedAt: number;
  networkCongestionPct: number;
  congestedJunctions: JunctionId[];
  blockedCorridorCount: number;
  activeBlockages: Array<{
    junctionId: JunctionId;
    direction: Direction;
    laneIndex: 0 | 1;
    stoppedCount: number;
    maxWaitSec: number;
  }>;
  spillbackLinks: Array<{
    from: JunctionId;
    to: JunctionId;
    direction: Direction;
    severity: number;
  }>;
  ambulanceBroadcast: EmergencyBroadcast | null;
  fireEngineBroadcast: EmergencyBroadcast | null;
  junctionIntel: Record<JunctionId, JunctionNetworkIntel>;
}

export type TimelineCategory =
  | 'SIGNAL'
  | 'COORDINATION'
  | 'BLOCKAGE'
  | 'CONGESTION'
  | 'EMERGENCY'
  | 'ANALYSIS'
  | 'DRIVER'
  | 'SYSTEM';

export interface ActiveTimelineEvent {
  id: string;
  time: number;
  category: TimelineCategory;
  junctionId: JunctionId | 'NETWORK';
  title: string;
  detail: string;
  executed: true;
}

export interface ScheduledTimelineAction {
  id: string;
  executeAt: number;
  category: 'COORDINATION' | 'ANALYSIS' | 'SIGNAL' | 'EMERGENCY';
  junctionId: JunctionId | 'NETWORK';
  title: string;
  detail: string;
}

export interface EmergencyRouteInfo {
  id: string;
  kind: EmergencyKind;
  vehicleId: string;
  corridorName: string;
  route: JunctionId[];
  travelAxis: Axis;
  travelDir: Direction;
  entryJunction: JunctionId;
  destinationJunction?: JunctionId;
  nextJunction: JunctionId | null;
  clearedJunctions: JunctionId[];
  state: AmbulanceState;
  startedAt: number;
  estimatedClearSec: number;
  isMultiTurnRoute?: boolean;
  flushJunction?: JunctionId | null;
  parkedAtHospital?: JunctionId | null;
  originStation?: JunctionId | null;
  returningToStation?: boolean;
  completed?: boolean;
  completedAt?: number | null;
  tripId?: string | null;
  externalUnitId?: string | null;
}

export type AmbulanceRouteInfo = EmergencyRouteInfo;

export interface AmbulanceTelemetry {
  active: boolean;
  tripId: string | null;
  vehicleId: string | null;
  externalUnitId: string | null;
  state: AmbulanceState | 'IDLE';
  x: number | null;
  z: number | null;
  heading: number | null;
  speed: number | null;
  dir: Direction | null;
  destinationHospital: 'J1' | 'J3' | 'J5' | 'J7' | null;
  hospitalName: string | null;
  nextJunction: JunctionId | null;
  clearedJunctions: JunctionId[];
  route: JunctionId[];
  corridorName: string | null;
  estimatedClearSec: number | null;
  parkedAtHospital: JunctionId | null;
  corridorSignals: Array<{
    junctionId: JunctionId;
    name: string;
    phase: SignalPhase;
    emergencyOverride: boolean;
    emergencyAxis: Axis | null;
    congestionPct: number;
  }>;
  junctionCongestion: Partial<Record<JunctionId, number>>;
  simTime: number;
  simRunning: boolean;
}

export interface DriverAlert {
  id: string;
  vehicleId: string;
  junctionId: JunctionId;
  approachDir: Direction;
  currentSignal: SignalLight;
  expectedWaitSec: number;
  status: 'APPROACHING' | 'PASSED';
  message: string;
  controllerAction: string;
  createdAt: number;
  clearedAt: number | null;
}

export interface ActivityEvent {
  id: string;
  time: number;
  category: 'ADAPTIVE' | 'COORDINATION' | 'EMERGENCY' | 'DRIVER' | 'SYSTEM';
  junctionId: JunctionId | 'NETWORK';
  title: string;
  detail: string;
}

export interface PhaseHistoryEntry {
  id: string;
  time: number;
  junctionId: JunctionId;
  fromPhase: SignalPhase;
  toPhase: SignalPhase;
  durationSec: number;
  reason: string;
  isEmergency: boolean;
}

export interface EmergencyHistoryEntry {
  id: string;
  kind?: EmergencyKind;
  vehicleId: string;
  corridorName: string;
  route: JunctionId[];
  triggeredAt: number;
  clearedAt: number | null;
  durationSec: number;
  status: 'ACTIVE' | 'CLEARED';
  impactNote: string;
}

export interface DensitySample {
  timeSec: number;
  label: string;
  totalVehicles: number;
  avgWaitTime: number;
  networkCongestion: number;
  J1: number;
  J2: number;
  J3: number;
  J4: number;
  J5: number;
  J6: number;
  J7: number;
  J8: number;
}

export interface SimulationState {
  running: boolean;
  speedMultiplier: number;
  simTime: number;
  densityFactor: number; // 0.3 to 2.2 (kept synced with trafficDensity preset)
  trafficDensity: TrafficDensityPreset;
  timeOfDay: TimeOfDay;
  weather: WeatherCondition;
  targetVehicles: number;
  effectiveSpawnRate: number;
  spawnAccumulator: number;
  junctions: Record<JunctionId, JunctionState>;
  vehicles: Vehicle[];
  ambulance: EmergencyRouteInfo | null;
  parkedAmbulance: EmergencyRouteInfo | null;
  fireEngine: EmergencyRouteInfo | null;
  driverAlerts: DriverAlert[];
  activityFeed: ActivityEvent[];
  phaseHistory: PhaseHistoryEntry[];
  emergencyHistory: EmergencyHistoryEntry[];
  densityHistory: DensitySample[];
  sharedNetwork: SharedNetworkState | null;
  activeTimeline: ActiveTimelineEvent[];
  scheduledActions: ScheduledTimelineAction[];
  totalThroughput: number;
  nextVehicleSeq: number;
  nextEventSeq: number;
  lastSampleTime: number;
  lastDriverAlertTime: number;
  lastCoordCheckTime: number;
  lastBlockageAlertKeyTime: Record<string, number>;
  lastCongestionAlertKeyTime: Record<string, number>;
  coordinationMode: string;
}

export interface SimulationSnapshot {
  running: boolean;
  speedMultiplier: number;
  simTime: number;
  densityFactor: number;
  trafficDensity: TrafficDensityPreset;
  timeOfDay: TimeOfDay;
  weather: WeatherCondition;
  targetVehicles: number;
  effectiveSpawnRate: number;
  effectiveSpeedMult: number;
  junctions: Record<JunctionId, JunctionState>;
  totalVehicles: number;
  totalQueued: number;
  networkCongestionPct: number;
  networkCongestionLevel: CongestionLevel;
  avgWaitTime: number;
  totalThroughput: number;
  ambulance: EmergencyRouteInfo | null;
  parkedAmbulance: EmergencyRouteInfo | null;
  fireEngine: EmergencyRouteInfo | null;
  activeEmergencyCount: number;
  driverAlerts: DriverAlert[];
  activityFeed: ActivityEvent[];
  phaseHistory: PhaseHistoryEntry[];
  emergencyHistory: EmergencyHistoryEntry[];
  densityHistory: DensitySample[];
  sharedNetwork: SharedNetworkState | null;
  activeTimeline: ActiveTimelineEvent[];
  upcomingTimeline: ScheduledTimelineAction[];
  coordinationMode: string;
  vehicleCountsByType: Record<VehicleType, number>;
}
