import type {
  Axis,
  Direction,
  JunctionId,
  TimeOfDay,
  TrafficDensityPreset,
  WeatherCondition,
} from './types';

// Spatial geometry for connected 4x2 grid of 8 junctions (meters, right-handed Y-up)
export const WORLD_HALF_X = 176;
export const WORLD_MIN_Z = -104;
export const WORLD_MAX_Z = 104;
export const WORLD_HALF_Z = WORLD_MAX_Z; // kept for legacy imports needing max extent
export const LOOP_TURN_X = 160; // smooth perimeter U-turn point on East/West ends
export const LOOP_TURN_Z_NORTH = -90; // perimeter U-turn point on North end
export const LOOP_TURN_Z_SOUTH = 90; // perimeter U-turn point on South end
export const LOOP_TURN_Z = 90;
export const SPAWN_X = 152;
export const SPAWN_Z_NORTH = -82;
export const SPAWN_Z_SOUTH = 82;
export const SPAWN_Z = 82;
export const DESPAWN_X = 180; // emergency vehicle clean exit only
export const DESPAWN_Z_NORTH = -108;
export const DESPAWN_Z_SOUTH = 108;
export const DESPAWN_Z = 108;

export const JUNCTION_SPACING = 76; // center-to-center spacing between adjacent junctions
export const JUNCTION_X = 76; // columns at -114, -38, +38, +114
export const JUNCTION_Z = 38; // rows at -38, +38
export const ROAD_AXIS_X = [-114, -38, 38, 114] as const;
export const ROAD_AXIS_Z = [-38, 38] as const;
export const ROAD_AXIS_CENTERS = ROAD_AXIS_X;

// Roundabout-style wider circular turning aprons on central junctions
export const ROUNDABOUT_JUNCTIONS: JunctionId[] = ['J2', 'J3', 'J6', 'J7'];
export const ROUNDABOUT_APRON_RADIUS = 14.1;
export const OUTER_LOOP_RADIUS = 15.7; // generous cul-de-sac U-turn radius for buses, lorries & fire engines

// Engineered wider 4-lane roads (2 x 4.4m lanes per direction + 0.8m central median = 18.6m total)
// Sized for 2.46m heavy buses/lorries/fire engines with 0.97m lateral clearance per side (1.94m side-by-side gap)
export const MEDIAN_HALF_WIDTH = 0.4;
export const LANE_WIDTH = 4.4;
export const ROAD_WIDTH = 18.6;
export const HALF_ROAD = ROAD_WIDTH / 2; // 9.3m
export const INNER_LANE_OFFSET = 2.6; // lane 0 (0.40..4.80m: straight + left turn)
export const OUTER_LANE_OFFSET = 7.0; // lane 1 (4.80..9.20m: straight + right turn)
export const LANE_OFFSET = OUTER_LANE_OFFSET; // legacy helper
export const LANE_DIVIDER_OFFSET = 4.8; // dashed white divider between inner & outer
export const CROSSWALK_INNER = 9.8; // 0.5m outside intersection road edge
export const CROSSWALK_OUTER = 11.8; // 2.0m wide pedestrian zebra crossing
export const STOP_LINE_DIST = 14.0; // 2.2m clear setback behind zebra crossing

// Signal timing constants (adaptive — NEVER a fixed 20s timer)
export const MIN_GREEN_SEC = 6.0;
export const MAX_GREEN_SEC = 32.0;
export const YELLOW_DURATION_SEC = 2.6;
export const ALL_RED_DURATION_SEC = 1.1;
export const EMERGENCY_YELLOW_SEC = 1.8;
export const EMERGENCY_ALL_RED_SEC = 0.8;

// Vehicle motion constants
export const STOP_GAP = 1.95; // minimum bumper-to-bumper spacing
export const MAX_VEHICLES = 240;
export const APPROACH_DETECT_DIST = 34; // distance upstream monitored by virtual loop sensors

export const TRAFFIC_DENSITY_ORDER: TrafficDensityPreset[] = ['LOW', 'NORMAL', 'HIGH', 'EXTREME'];
export const TIME_OF_DAY_ORDER: TimeOfDay[] = ['MORNING', 'AFTERNOON', 'EVENING', 'NIGHT'];
export const WEATHER_ORDER: WeatherCondition[] = ['CLEAR', 'CLOUDY', 'RAIN', 'FOG'];

export const DENSITY_PRESETS: Record<
  TrafficDensityPreset,
  { label: string; shortLabel: string; factor: number; targetVehicles: number; spawnRate: number; description: string }
> = {
  LOW: {
    label: 'Low Traffic',
    shortLabel: 'Low',
    factor: 0.45,
    targetVehicles: 40,
    spawnRate: 1.1,
    description: 'Open roads, short queues, quick green cycles',
  },
  NORMAL: {
    label: 'Normal Traffic',
    shortLabel: 'Normal',
    factor: 1.0,
    targetVehicles: 88,
    spawnRate: 2.1,
    description: 'Everyday urban flow across all 8 junctions',
  },
  HIGH: {
    label: 'High Traffic',
    shortLabel: 'High',
    factor: 1.6,
    targetVehicles: 140,
    spawnRate: 3.4,
    description: 'Busy corridors with longer adaptive queues',
  },
  EXTREME: {
    label: 'Extreme Traffic',
    shortLabel: 'Extreme',
    factor: 2.2,
    targetVehicles: 192,
    spawnRate: 4.8,
    description: 'Peak-hour saturation testing full 8-junction sync',
  },
};

export const TIME_OF_DAY_PROFILES: Record<
  TimeOfDay,
  { label: string; demandMult: number; speedMult: number; headwayAdd: number; description: string }
> = {
  MORNING: {
    label: 'Morning',
    demandMult: 1.12,
    speedMult: 1.0,
    headwayAdd: 0.0,
    description: 'Morning commute surge, crisp low sun',
  },
  AFTERNOON: {
    label: 'Afternoon',
    demandMult: 0.96,
    speedMult: 1.02,
    headwayAdd: 0.0,
    description: 'Bright midday daylight, steady traffic',
  },
  EVENING: {
    label: 'Evening',
    demandMult: 1.2,
    speedMult: 0.95,
    headwayAdd: 0.08,
    description: 'Sunset rush hour, streetlights warming up',
  },
  NIGHT: {
    label: 'Night',
    demandMult: 0.78,
    speedMult: 0.88,
    headwayAdd: 0.24,
    description: 'Dark sky, headlights, cautious night speed',
  },
};

export const WEATHER_PROFILES: Record<
  WeatherCondition,
  { label: string; speedMult: number; decelMult: number; headwayAdd: number; visibilityPct: number }
> = {
  CLEAR: {
    label: 'Clear',
    speedMult: 1.0,
    decelMult: 1.0,
    headwayAdd: 0.0,
    visibilityPct: 100,
  },
  CLOUDY: {
    label: 'Cloudy',
    speedMult: 0.96,
    decelMult: 0.96,
    headwayAdd: 0.05,
    visibilityPct: 88,
  },
  RAIN: {
    label: 'Rain',
    speedMult: 0.76,
    decelMult: 0.74,
    headwayAdd: 0.35,
    visibilityPct: 62,
  },
  FOG: {
    label: 'Fog',
    speedMult: 0.68,
    decelMult: 0.8,
    headwayAdd: 0.45,
    visibilityPct: 45,
  },
};

export function computeEnvironmentDemand(
  density: TrafficDensityPreset,
  timeOfDay: TimeOfDay,
  weather: WeatherCondition
): {
  targetVehicles: number;
  spawnRate: number;
  speedMult: number;
  decelMult: number;
  headwayAdd: number;
} {
  const dp = DENSITY_PRESETS[density];
  const tp = TIME_OF_DAY_PROFILES[timeOfDay];
  const wp = WEATHER_PROFILES[weather];
  return {
    targetVehicles: Math.max(16, Math.min(MAX_VEHICLES, Math.round(dp.targetVehicles * tp.demandMult))),
    spawnRate: Math.round(dp.spawnRate * tp.demandMult * 100) / 100,
    speedMult: Math.round(tp.speedMult * wp.speedMult * 100) / 100,
    decelMult: wp.decelMult,
    headwayAdd: tp.headwayAdd + wp.headwayAdd,
  };
}

export function factorToDensityPreset(factor: number): TrafficDensityPreset {
  if (factor <= 0.65) return 'LOW';
  if (factor <= 1.25) return 'NORMAL';
  if (factor <= 1.85) return 'HIGH';
  return 'EXTREME';
}

export const JUNCTION_LABELS: Record<JunctionId, string> = {
  J1: 'SONA HOSPITAL',
  J2: '5 ROADS',
  J3: 'NEW BUSSTAND',
  J4: 'FAIRLANDS',
  J5: 'OLD BUSSTAND',
  J6: 'KURANGUSAVADI',
  J7: 'HOSPITAL JUNCTION',
  J8: 'FIRE STATION',
};

export const HOSPITAL_JUNCTIONS: JunctionId[] = ['J1', 'J3', 'J5', 'J7'];
export const FIRE_STATION_JUNCTION: JunctionId = 'J8';

export const HOSPITAL_NAMES: Partial<Record<JunctionId, string>> = {
  J1: 'Sona City Hospital',
  J3: 'New Busstand Medical Center',
  J5: 'Old Busstand General Hospital',
  J7: 'Hospital Junction Medical Center',
};

export interface HospitalAccessSpec {
  junctionId: JunctionId;
  campusCenter: { x: number; z: number };
  rotY: number;
  plotW: number;
  plotD: number;
  floors: number;
  entryRoadPoint: { x: number; z: number };
  gatePoint: { x: number; z: number };
  bayPoint: { x: number; z: number };
  bayHeading: number;
  entryAxis: Axis;
}

// Exact world-space ambulance entry ramps, AMBULANCE ENTRY gate arches & interior drop-off parking bays
// Road edges sit at ±9.3m from road centerlines (-38 and +38); plotD=34 puts campus edge at ±12.0m (2.7m ramp)
export const HOSPITAL_ACCESS: Record<'J1' | 'J3' | 'J5' | 'J7', HospitalAccessSpec> = {
  J1: {
    junctionId: 'J1',
    campusCenter: { x: -76, z: -9 },
    rotY: Math.PI, // faces North (-Z) toward Row 0 (z = -38)
    plotW: 34,
    plotD: 34,
    floors: 4,
    entryRoadPoint: { x: -76.0, z: -38 + OUTER_LANE_OFFSET }, // -31.0 (E-bound right turn)
    gatePoint: { x: -76.0, z: -26.5 },
    bayPoint: { x: -76.0, z: -19.8 },
    bayHeading: 0, // facing South (+Z) toward emergency canopy
    entryAxis: 'EW',
  },
  J3: {
    junctionId: 'J3',
    campusCenter: { x: 0, z: -67 },
    rotY: 0, // faces South (+Z) toward Row 0 (z = -38)
    plotW: 34,
    plotD: 34,
    floors: 5,
    entryRoadPoint: { x: 0.0, z: -38 - OUTER_LANE_OFFSET }, // -45.0 (W-bound right turn)
    gatePoint: { x: 0.0, z: -49.5 },
    bayPoint: { x: 0.0, z: -56.2 },
    bayHeading: Math.PI, // facing North (-Z) toward emergency canopy
    entryAxis: 'EW',
  },
  J5: {
    junctionId: 'J5',
    campusCenter: { x: -76, z: 67 },
    rotY: Math.PI, // faces North (-Z) toward Row 1 (z = +38)
    plotW: 34,
    plotD: 34,
    floors: 4,
    entryRoadPoint: { x: -76.0, z: 38 + OUTER_LANE_OFFSET }, // +45.0 (E-bound right turn)
    gatePoint: { x: -76.0, z: 49.5 },
    bayPoint: { x: -76.0, z: 56.2 },
    bayHeading: 0, // facing South (+Z) toward emergency canopy
    entryAxis: 'EW',
  },
  J7: {
    junctionId: 'J7',
    campusCenter: { x: 0, z: 67 },
    rotY: Math.PI, // faces North (-Z) toward Row 1 (z = +38)
    plotW: 34,
    plotD: 34,
    floors: 5,
    entryRoadPoint: { x: 0.0, z: 38 + OUTER_LANE_OFFSET }, // +45.0 (E-bound right turn)
    gatePoint: { x: 0.0, z: 49.5 },
    bayPoint: { x: 0.0, z: 56.2 },
    bayHeading: 0, // facing South (+Z) toward emergency canopy
    entryAxis: 'EW',
  },
};

export const FIRE_STATION_ACCESS = {
  junctionId: 'J8' as JunctionId,
  campusCenter: { x: 76, z: 67 },
  rotY: Math.PI, // local +Z faces North (-Z) toward Row 1 road (z = +38)
  plotW: 36,
  plotD: 34,
  // Dedicated center EXIT bay
  bayPoint: { x: 76.0, z: 58.0 },
  apronPoint: { x: 76.0, z: 50.5 },
  exitEastRoadPoint: { x: 82.0, z: 38 + OUTER_LANE_OFFSET }, // +45.0 E-bound toward J8
  exitWestRoadPoint: { x: 70.0, z: 38 - OUTER_LANE_OFFSET }, // +31.0 W-bound toward J7
  bayHeading: Math.PI, // faces North (-Z) out onto Row 1 road
  // Dedicated west-side RETURN entrance bay (right-hand turn when returning Eastbound from J7!)
  returnRoadPoint: { x: 64.5, z: 38 + OUTER_LANE_OFFSET }, // +45.0 E-bound approach
  returnGatePoint: { x: 68.8, z: 50.5 },
  returnBayPoint: { x: 68.8, z: 58.0 },
  returnBayHeading: 0, // faces South (+Z) parked inside open return bay
} as const;

export const JUNCTION_COORDS: Record<JunctionId, { x: number; z: number; name: string }> = {
  J1: { x: -114, z: -38, name: 'J1 · SONA HOSPITAL' },
  J2: { x: -38, z: -38, name: 'J2 · 5 ROADS' },
  J3: { x: 38, z: -38, name: 'J3 · NEW BUSSTAND' },
  J4: { x: 114, z: -38, name: 'J4 · FAIRLANDS' },
  J5: { x: -114, z: 38, name: 'J5 · OLD BUSSTAND' },
  J6: { x: -38, z: 38, name: 'J6 · KURANGUSAVADI' },
  J7: { x: 38, z: 38, name: 'J7 · HOSPITAL JUNCTION' },
  J8: { x: 114, z: 38, name: 'J8 · FIRE STATION' },
};

export const JUNCTION_IDS: JunctionId[] = ['J1', 'J2', 'J3', 'J4', 'J5', 'J6', 'J7', 'J8'];
export const DIRECTIONS: Direction[] = ['N', 'S', 'E', 'W'];

export const DIR_LABELS: Record<Direction, string> = {
  N: 'North',
  S: 'South',
  E: 'East',
  W: 'West',
};

// Given travel direction, heading vector (dx, dz) and Three.js rotation.y (forward = +Z at rotY=0)
export const TRAVEL_VECTORS: Record<Direction, { dx: number; dz: number; heading: number }> = {
  N: { dx: 0, dz: -1, heading: Math.PI },
  S: { dx: 0, dz: 1, heading: 0 },
  E: { dx: 1, dz: 0, heading: Math.PI / 2 },
  W: { dx: -1, dz: 0, heading: -Math.PI / 2 },
};

// Right-hand drive lane offsets perpendicular to travel direction
// Facing N (-Z) -> right is +X; Facing S (+Z) -> right is -X
// Facing E (+X) -> right is +Z; Facing W (-X) -> right is -Z
const LANE_OFFSETS: Record<Direction, readonly [{ readonly ox: number; readonly oz: number }, { readonly ox: number; readonly oz: number }]> = {
  N: [
    Object.freeze({ ox: INNER_LANE_OFFSET, oz: 0 }),
    Object.freeze({ ox: OUTER_LANE_OFFSET, oz: 0 }),
  ],
  S: [
    Object.freeze({ ox: -INNER_LANE_OFFSET, oz: 0 }),
    Object.freeze({ ox: -OUTER_LANE_OFFSET, oz: 0 }),
  ],
  E: [
    Object.freeze({ ox: 0, oz: INNER_LANE_OFFSET }),
    Object.freeze({ ox: 0, oz: OUTER_LANE_OFFSET }),
  ],
  W: [
    Object.freeze({ ox: 0, oz: -INNER_LANE_OFFSET }),
    Object.freeze({ ox: 0, oz: -OUTER_LANE_OFFSET }),
  ],
};

export function getLaneOffset(dir: Direction, laneIndex: 0 | 1): { ox: number; oz: number } {
  return LANE_OFFSETS[dir][laneIndex];
}

export const OPPOSITE_DIR: Record<Direction, Direction> = {
  N: 'S',
  S: 'N',
  E: 'W',
  W: 'E',
};

export const RIGHT_TURN_DIR: Record<Direction, Direction> = {
  N: 'E',
  E: 'S',
  S: 'W',
  W: 'N',
};

export const LEFT_TURN_DIR: Record<Direction, Direction> = {
  N: 'W',
  W: 'S',
  S: 'E',
  E: 'N',
};

export function directionToAxis(dir: Direction): Axis {
  return dir === 'N' || dir === 'S' ? 'NS' : 'EW';
}

// Fully connected 4x2 road network topology (8 junctions, 10 bidirectional road segments)
export const JUNCTION_NEIGHBORS: Record<
  JunctionId,
  Partial<Record<Direction, JunctionId>>
> = {
  J1: { E: 'J2', S: 'J5' },
  J2: { W: 'J1', E: 'J3', S: 'J6' },
  J3: { W: 'J2', E: 'J4', S: 'J7' },
  J4: { W: 'J3', S: 'J8' },
  J5: { N: 'J1', E: 'J6' },
  J6: { N: 'J2', W: 'J5', E: 'J7' },
  J7: { N: 'J3', W: 'J6', E: 'J8' },
  J8: { N: 'J4', W: 'J7' },
};

export interface CorridorDef {
  id: string;
  name: string;
  travelDir: Direction;
  axis: Axis;
  route: JunctionId[];
  centerX: number; // reference centerline X (used for NS)
  centerZ: number; // reference centerline Z (used for EW)
  spawnX: number;
  spawnZ: number;
}

// 12 directional through-corridors connecting all 8 junctions across 2 rows & 4 avenues
export const CORRIDORS: CorridorDef[] = [
  {
    id: 'C_N_E',
    name: 'North Corridor Eastbound',
    travelDir: 'E',
    axis: 'EW',
    route: ['J1', 'J2', 'J3', 'J4'],
    centerX: 0,
    centerZ: -38,
    spawnX: -SPAWN_X,
    spawnZ: -38 + OUTER_LANE_OFFSET,
  },
  {
    id: 'C_N_W',
    name: 'North Corridor Westbound',
    travelDir: 'W',
    axis: 'EW',
    route: ['J4', 'J3', 'J2', 'J1'],
    centerX: 0,
    centerZ: -38,
    spawnX: SPAWN_X,
    spawnZ: -38 - OUTER_LANE_OFFSET,
  },
  {
    id: 'C_S_E',
    name: 'South Corridor Eastbound',
    travelDir: 'E',
    axis: 'EW',
    route: ['J5', 'J6', 'J7', 'J8'],
    centerX: 0,
    centerZ: 38,
    spawnX: -SPAWN_X,
    spawnZ: 38 + OUTER_LANE_OFFSET,
  },
  {
    id: 'C_S_W',
    name: 'South Corridor Westbound',
    travelDir: 'W',
    axis: 'EW',
    route: ['J8', 'J7', 'J6', 'J5'],
    centerX: 0,
    centerZ: 38,
    spawnX: SPAWN_X,
    spawnZ: 38 - OUTER_LANE_OFFSET,
  },
  {
    id: 'C_A1_S',
    name: 'West Avenue Southbound',
    travelDir: 'S',
    axis: 'NS',
    route: ['J1', 'J5'],
    centerX: -114,
    centerZ: 0,
    spawnX: -114 - OUTER_LANE_OFFSET,
    spawnZ: SPAWN_Z_NORTH,
  },
  {
    id: 'C_A1_N',
    name: 'West Avenue Northbound',
    travelDir: 'N',
    axis: 'NS',
    route: ['J5', 'J1'],
    centerX: -114,
    centerZ: 0,
    spawnX: -114 + OUTER_LANE_OFFSET,
    spawnZ: SPAWN_Z_SOUTH,
  },
  {
    id: 'C_A2_S',
    name: 'Central West Avenue Southbound',
    travelDir: 'S',
    axis: 'NS',
    route: ['J2', 'J6'],
    centerX: -38,
    centerZ: 0,
    spawnX: -38 - OUTER_LANE_OFFSET,
    spawnZ: SPAWN_Z_NORTH,
  },
  {
    id: 'C_A2_N',
    name: 'Central West Avenue Northbound',
    travelDir: 'N',
    axis: 'NS',
    route: ['J6', 'J2'],
    centerX: -38,
    centerZ: 0,
    spawnX: -38 + OUTER_LANE_OFFSET,
    spawnZ: SPAWN_Z_SOUTH,
  },
  {
    id: 'C_A3_S',
    name: 'Central East Avenue Southbound',
    travelDir: 'S',
    axis: 'NS',
    route: ['J3', 'J7'],
    centerX: 38,
    centerZ: 0,
    spawnX: 38 - OUTER_LANE_OFFSET,
    spawnZ: SPAWN_Z_NORTH,
  },
  {
    id: 'C_A3_N',
    name: 'Central East Avenue Northbound',
    travelDir: 'N',
    axis: 'NS',
    route: ['J7', 'J3'],
    centerX: 38,
    centerZ: 0,
    spawnX: 38 + OUTER_LANE_OFFSET,
    spawnZ: SPAWN_Z_SOUTH,
  },
  {
    id: 'C_A4_S',
    name: 'East Avenue Southbound',
    travelDir: 'S',
    axis: 'NS',
    route: ['J4', 'J8'],
    centerX: 114,
    centerZ: 0,
    spawnX: 114 - OUTER_LANE_OFFSET,
    spawnZ: SPAWN_Z_NORTH,
  },
  {
    id: 'C_A4_N',
    name: 'East Avenue Northbound',
    travelDir: 'N',
    axis: 'NS',
    route: ['J8', 'J4'],
    centerX: 114,
    centerZ: 0,
    spawnX: 114 + OUTER_LANE_OFFSET,
    spawnZ: SPAWN_Z_SOUTH,
  },
];

export const VEHICLE_SPECS = {
  motorcycle: { length: 2.15, width: 0.78, height: 1.32, maxSpeed: 11.4, accel: 8.6, decel: 12.2 },
  scooter: { length: 1.95, width: 0.74, height: 1.24, maxSpeed: 9.2, accel: 7.4, decel: 11.5 },
  car: { length: 4.15, width: 1.84, height: 1.44, maxSpeed: 10.2, accel: 6.8, decel: 10.8 },
  suv: { length: 4.65, width: 1.98, height: 1.78, maxSpeed: 9.6, accel: 6.3, decel: 10.2 },
  auto_rickshaw: { length: 2.75, width: 1.36, height: 1.78, maxSpeed: 7.6, accel: 5.8, decel: 10.2 },
  van: { length: 4.9, width: 1.96, height: 2.02, maxSpeed: 9.0, accel: 5.6, decel: 9.8 },
  mini_bus: { length: 5.8, width: 2.12, height: 2.42, maxSpeed: 8.0, accel: 4.8, decel: 8.6 },
  city_bus: { length: 7.9, width: 2.42, height: 2.86, maxSpeed: 6.8, accel: 3.6, decel: 7.2 },
  bus: { length: 7.6, width: 2.4, height: 2.95, maxSpeed: 7.3, accel: 3.9, decel: 7.4 },
  lorry: { length: 8.1, width: 2.44, height: 2.92, maxSpeed: 6.1, accel: 3.2, decel: 6.8 },
  ambulance: { length: 5.4, width: 2.16, height: 2.4, maxSpeed: 15.6, accel: 8.6, decel: 12.6 },
  fire_engine: { length: 8.2, width: 2.46, height: 3.05, maxSpeed: 13.8, accel: 6.8, decel: 11.2 },
} as const;

export const CAR_COLORS = [
  '#334155',
  '#1e3a5f',
  '#64748b',
  '#e2e8f0',
  '#94a3b8',
  '#0f4c5c',
  '#7c2d12',
  '#3f4d3b',
  '#475569',
  '#8b2635',
];

export const TWO_WHEELER_COLORS = ['#0f172a', '#b91c1c', '#1d4ed8', '#334155', '#0f766e', '#d97706'];
export const VAN_COLORS = ['#f8fafc', '#cbd5e1', '#1e3a5f', '#475569'];
