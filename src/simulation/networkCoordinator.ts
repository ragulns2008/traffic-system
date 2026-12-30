import {
  CROSSWALK_OUTER,
  DIRECTIONS,
  HALF_ROAD,
  JUNCTION_COORDS,
  JUNCTION_IDS,
  JUNCTION_LABELS,
  JUNCTION_NEIGHBORS,
  OPPOSITE_DIR,
  STOP_GAP,
  STOP_LINE_DIST,
  TRAVEL_VECTORS,
  directionToAxis,
} from './constants';
import type {
  Axis,
  Direction,
  EmergencyBroadcast,
  EmergencyKind,
  EmergencyRouteInfo,
  JunctionId,
  JunctionNetworkIntel,
  LaneBlockageState,
  SharedNetworkState,
  SimulationState,
} from './types';

export interface ExitRoadStatus {
  count: number;
  stopped: number;
  nearExitStopped: number;
  capacityRatio: number; // 0.0 (fully blocked) -> 1.0 (wide open)
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function getDirectionBetweenJunctions(
  from: JunctionId,
  to: JunctionId
): Direction | null {
  const neighbors = JUNCTION_NEIGHBORS[from];
  for (const d of DIRECTIONS) {
    if (neighbors[d] === to) return d;
  }
  return null;
}

export function computeExitRoadStatus(
  state: SimulationState,
  fromId: JunctionId,
  travelDir: Direction
): ExitRoadStatus {
  const from = JUNCTION_COORDS[fromId];
  const toId = JUNCTION_NEIGHBORS[fromId][travelDir];
  const to = toId ? JUNCTION_COORDS[toId] : null;
  const vec = TRAVEL_VECTORS[travelDir];
  // Real physical pavement storage between this junction's exit zebra crossing and next junction's stop line
  const segLen = to
    ? Math.max(18, (to.x - from.x) * vec.dx + (to.z - from.z) * vec.dz - CROSSWALK_OUTER - STOP_LINE_DIST)
    : 28;
  const totalLaneStorage = segLen * 2; // 2 same-direction exit lanes (lane 0 & lane 1)

  let count = 0;
  let stopped = 0;
  let nearExitStopped = 0;
  let occupiedMeters = 0;
  let lane0TailNear = false;
  let lane1TailNear = false;

  for (let i = 0; i < state.vehicles.length; i++) {
    const v = state.vehicles[i];
    if (v.specialState === 'PARKED_HOSPITAL' || v.specialState === 'ENTERING_HOSPITAL' || v.specialState === 'DEPARTING_STATION') continue;
    if (v.dir !== travelDir && !v.turning) continue;
    const along = (v.x - from.x) * vec.dx + (v.z - from.z) * vec.dz;
    const rearAlong = along - v.length * 0.5;
    if (along < CROSSWALK_OUTER - 1.2 || along > CROSSWALK_OUTER + segLen + 2.0) continue;
    const rightSign = (v.x - from.x) * -vec.dz + (v.z - from.z) * vec.dx;
    if (Math.abs(rightSign) > HALF_ROAD) continue;
    if (rightSign < -0.35 && v.dir === travelDir && !v.turning) continue;

    count += 1;
    occupiedMeters += v.length + STOP_GAP;
    if (v.speed < 1.8) {
      stopped += 1;
      // Exit is physically choked if rear bumper is within 9.5m of the exit zebra crossing
      if (rearAlong < CROSSWALK_OUTER + 9.5) {
        nearExitStopped += 1;
        if (v.laneIndex === 0) lane0TailNear = true;
        else lane1TailNear = true;
      }
    }
  }

  const meterRatio = 1.0 - occupiedMeters / Math.max(18, totalLaneStorage);
  const bothLanesChoked = lane0TailNear && lane1TailNear;
  const rawRatio = meterRatio - stopped * 0.06 - nearExitStopped * 0.14;
  const minFloor = to ? 0.08 : 0.42;
  const ratio =
    to && (bothLanesChoked || occupiedMeters >= totalLaneStorage * 0.85)
      ? Math.min(0.16, Math.max(minFloor, rawRatio))
      : clamp(rawRatio, minFloor, 1.0);
  return { count, stopped, nearExitStopped, capacityRatio: ratio };
}

/**
 * Dijkstra shortest safe route between any two junctions in the 8-junction grid,
 * weighted by base hop distance plus live downstream congestion and blockage penalty.
 */
export function findShortestSafeRoute(
  state: SimulationState,
  from: JunctionId,
  to: JunctionId,
  avoid?: Set<JunctionId>
): JunctionId[] {
  if (from === to) return [from];
  const dist: Partial<Record<JunctionId, number>> = { [from]: 0 };
  const prev: Partial<Record<JunctionId, JunctionId>> = {};
  const unvisited = new Set<JunctionId>(JUNCTION_IDS);

  while (unvisited.size > 0) {
    let curr: JunctionId | null = null;
    let best = Infinity;
    for (const id of unvisited) {
      const d = dist[id] ?? Infinity;
      if (d < best) {
        best = d;
        curr = id;
      }
    }
    if (!curr || best === Infinity) break;
    if (curr === to) break;
    unvisited.delete(curr);

    const neighbors = JUNCTION_NEIGHBORS[curr];
    for (const dir of DIRECTIONS) {
      const nb = neighbors[dir];
      if (!nb || !unvisited.has(nb)) continue;
      const exit = computeExitRoadStatus(state, curr, dir);
      const congPenalty = (state.junctions[nb].congestionPct / 100) * 1.4;
      const blockPenalty = exit.capacityRatio < 0.3 ? 2.2 : exit.capacityRatio < 0.55 ? 0.7 : 0;
      const avoidPenalty = avoid && avoid.has(nb) && nb !== to ? 3.5 : 0;
      const alt = best + 1.0 + congPenalty + blockPenalty + avoidPenalty;
      if (alt < (dist[nb] ?? Infinity)) {
        dist[nb] = alt;
        prev[nb] = curr;
      }
    }
  }

  const path: JunctionId[] = [];
  let cursor: JunctionId | undefined = to;
  while (cursor) {
    path.unshift(cursor);
    if (cursor === from) break;
    cursor = prev[cursor];
  }
  return path[0] === from ? path : [from, to];
}

function buildEmergencyBroadcast(
  state: SimulationState,
  emergency: EmergencyRouteInfo | null,
  kind: EmergencyKind,
  exitMap: Record<JunctionId, Record<Direction, ExitRoadStatus>>
): EmergencyBroadcast | null {
  if (!emergency || emergency.state === 'PARKED' || emergency.completed) return null;
  const veh = state.vehicles.find((v) => v.id === emergency.vehicleId);
  if (!veh || veh.specialState === 'PARKED_HOSPITAL') return null;

  const route = emergency.route;
  const etaByJunction: Partial<Record<JunctionId, number>> = {};
  let cumDist = 0;
  let prevX = veh.x;
  let prevZ = veh.z;
  const cruiseSpeed = Math.max(veh.maxSpeed * 0.85, 10.5);
  let nextJunction: JunctionId | null = null;
  let flushJunction: JunctionId | null = null;

  for (let i = 0; i < route.length; i++) {
    const jId = route[i];
    if (emergency.clearedJunctions.includes(jId)) continue;
    const jc = JUNCTION_COORDS[jId];
    cumDist += Math.hypot(jc.x - prevX, jc.z - prevZ);
    prevX = jc.x;
    prevZ = jc.z;
    etaByJunction[jId] = Math.round((cumDist / cruiseSpeed) * 10) / 10;
    if (!nextJunction) {
      nextJunction = jId;
      if (i + 1 < route.length) {
        const afterId = route[i + 1];
        const legDir = getDirectionBetweenJunctions(jId, afterId);
        if (legDir) {
          const legExit = exitMap[jId][legDir];
          if (legExit.capacityRatio < 0.55 || state.junctions[afterId].congestionPct >= 55) {
            flushJunction = afterId;
          }
        }
      }
    }
  }

  return {
    kind,
    vehicleId: veh.id,
    route: [...route],
    currentDir: veh.dir,
    nextJunction,
    flushJunction,
    etaByJunction,
  };
}

interface FlatExitAcc {
  count: number;
  stopped: number;
  nearExitStopped: number;
  occupiedMeters: number;
  lane0TailNear: boolean;
  lane1TailNear: boolean;
  readonly segLen: number;
  readonly totalLaneStorage: number;
  readonly hasNeighbor: boolean;
}
interface FlatLaneAcc {
  stoppedCount: number;
  maxWaitSec: number;
}

const J_COUNT = JUNCTION_IDS.length;
const J_INDEX = {} as Record<JunctionId, number>;
for (let i = 0; i < J_COUNT; i++) J_INDEX[JUNCTION_IDS[i]] = i;
const DIR_INDEX: Record<Direction, number> = { N: 0, E: 1, S: 2, W: 3 };

// Static geometry & reusable zeroed accumulators (allocated ONCE, zero per-tick GC churn)
const _exitAccPool: FlatExitAcc[] = [];
const _laneAccPool: FlatLaneAcc[] = [];
const _exitStatusPool: ExitRoadStatus[] = [];
const _exitMapPool = {} as Record<JunctionId, Record<Direction, ExitRoadStatus>>;
for (let ji = 0; ji < J_COUNT; ji++) {
  const id = JUNCTION_IDS[ji];
  const from = JUNCTION_COORDS[id];
  const row = {} as Record<Direction, ExitRoadStatus>;
  for (let di = 0; di < 4; di++) {
    const dir = DIRECTIONS[di];
    const toId = JUNCTION_NEIGHBORS[id][dir];
    const to = toId ? JUNCTION_COORDS[toId] : null;
    const vec = TRAVEL_VECTORS[dir];
    const segLen = to
      ? Math.max(18, (to.x - from.x) * vec.dx + (to.z - from.z) * vec.dz - CROSSWALK_OUTER - STOP_LINE_DIST)
      : 28;
    _exitAccPool.push({
      count: 0,
      stopped: 0,
      nearExitStopped: 0,
      occupiedMeters: 0,
      lane0TailNear: false,
      lane1TailNear: false,
      segLen,
      totalLaneStorage: segLen * 2,
      hasNeighbor: to !== null,
    });
    _laneAccPool.push({ stoppedCount: 0, maxWaitSec: 0 }, { stoppedCount: 0, maxWaitSec: 0 });
    const status: ExitRoadStatus = { count: 0, stopped: 0, nearExitStopped: 0, capacityRatio: 1 };
    _exitStatusPool.push(status);
    row[dir] = status;
  }
  _exitMapPool[id] = row;
}

export function computeSharedNetworkState(
  state: SimulationState
): SharedNetworkState {
  const activeBlockages: SharedNetworkState['activeBlockages'] = [];
  const spillbackLinks: SharedNetworkState['spillbackLinks'] = [];
  const congestedJunctions: JunctionId[] = [];
  let blockedCorridorCount = 0;

  // Reset reusable accumulators in-place (zero object allocations)
  for (let i = 0; i < _exitAccPool.length; i++) {
    const ea = _exitAccPool[i];
    ea.count = 0;
    ea.stopped = 0;
    ea.nearExitStopped = 0;
    ea.occupiedMeters = 0;
    ea.lane0TailNear = false;
    ea.lane1TailNear = false;
  }
  for (let i = 0; i < _laneAccPool.length; i++) {
    const la = _laneAccPool[i];
    la.stoppedCount = 0;
    la.maxWaitSec = 0;
  }

  // SINGLE O(N) PASS over active vehicles using flat array indexing
  const vehicles = state.vehicles;
  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    if (
      v.specialState === 'PARKED_HOSPITAL' ||
      v.specialState === 'ENTERING_HOSPITAL' ||
      v.specialState === 'DEPARTING_STATION'
    ) {
      continue;
    }
    const vx = v.x;
    const vz = v.z;
    const vDir = v.dir;
    const vDirIdx = DIR_INDEX[vDir];
    const vTurning = v.turning;
    const vSpeed = v.speed;
    const vLen = v.length;
    const vLane = v.laneIndex;
    const vWait = v.waitTime;
    const approachDirIdx = DIR_INDEX[OPPOSITE_DIR[vDir]];
    const vec = TRAVEL_VECTORS[vDir];

    for (let ji = 0; ji < J_COUNT; ji++) {
      const id = JUNCTION_IDS[ji];
      const jc = JUNCTION_COORDS[id];
      const dx = vx - jc.x;
      const dz = vz - jc.z;
      // Fast axis-aligned bounding reject: skip junctions > 84m away on either axis (76m spacing)
      if (dx > 84 || dx < -84 || dz > 84 || dz < -84) continue;

      const jBase = ji * 4;
      if (vTurning) {
        // Turning vehicles count toward whichever outgoing exit leg encloses them
        for (let di = 0; di < 4; di++) {
          const tv = TRAVEL_VECTORS[DIRECTIONS[di]];
          const along = dx * tv.dx + dz * tv.dz;
          const ea = _exitAccPool[jBase + di];
          if (along < CROSSWALK_OUTER - 1.2 || along > CROSSWALK_OUTER + ea.segLen + 2.0) continue;
          const rightSign = dx * -tv.dz + dz * tv.dx;
          if (rightSign > HALF_ROAD || rightSign < -HALF_ROAD) continue;
          ea.count += 1;
          ea.occupiedMeters += vLen + STOP_GAP;
          if (vSpeed < 1.8) {
            ea.stopped += 1;
            if (along - vLen * 0.5 < CROSSWALK_OUTER + 9.5) {
              ea.nearExitStopped += 1;
              if (vLane === 0) ea.lane0TailNear = true;
              else ea.lane1TailNear = true;
            }
          }
        }
      } else {
        // Non-turning vehicle: check exit leg in vDir
        const alongOut = dx * vec.dx + dz * vec.dz;
        const ea = _exitAccPool[jBase + vDirIdx];
        if (alongOut >= CROSSWALK_OUTER - 1.2 && alongOut <= CROSSWALK_OUTER + ea.segLen + 2.0) {
          const rightSign = dx * -vec.dz + dz * vec.dx;
          if (rightSign >= -0.35 && rightSign <= HALF_ROAD) {
            ea.count += 1;
            ea.occupiedMeters += vLen + STOP_GAP;
            if (vSpeed < 1.8) {
              ea.stopped += 1;
              if (alongOut - vLen * 0.5 < CROSSWALK_OUTER + 9.5) {
                ea.nearExitStopped += 1;
                if (vLane === 0) ea.lane0TailNear = true;
                else ea.lane1TailNear = true;
              }
            }
          }
        }

        // Check lane blockage on approach in opposite direction of travel
        const alongIn = -alongOut;
        if (alongIn >= 6.5 && alongIn <= 34 && vSpeed < 1.0) {
          const la = _laneAccPool[(jBase + approachDirIdx) * 2 + vLane];
          la.stoppedCount += 1;
          if (vWait > la.maxWaitSec) la.maxWaitSec = vWait;
        }
      }
    }
  }

  // Finalize reusable exitMap in-place from single-pass accumulators
  const exitMap = _exitMapPool;
  for (let i = 0; i < _exitAccPool.length; i++) {
    const ea = _exitAccPool[i];
    const meterRatio = 1.0 - ea.occupiedMeters / Math.max(18, ea.totalLaneStorage);
    const bothLanesChoked = ea.lane0TailNear && ea.lane1TailNear;
    const rawRatio = meterRatio - ea.stopped * 0.06 - ea.nearExitStopped * 0.14;
    const minFloor = ea.hasNeighbor ? 0.08 : 0.42;
    const ratio =
      ea.hasNeighbor && (bothLanesChoked || ea.occupiedMeters >= ea.totalLaneStorage * 0.85)
        ? Math.min(0.16, Math.max(minFloor, rawRatio))
        : clamp(rawRatio, minFloor, 1.0);
    const st = _exitStatusPool[i];
    st.count = ea.count;
    st.stopped = ea.stopped;
    st.nearExitStopped = ea.nearExitStopped;
    st.capacityRatio = ratio;
  }

  // Dual emergency broadcasts across all 8 junctions (ambulance + fire engine)
  const ambulanceBroadcast = buildEmergencyBroadcast(state, state.ambulance, 'AMBULANCE', exitMap);
  const fireEngineBroadcast = buildEmergencyBroadcast(state, state.fireEngine, 'FIRE_ENGINE', exitMap);

  const junctionIntel = {} as Record<JunctionId, JunctionNetworkIntel>;
  let congSum = 0;

  for (const id of JUNCTION_IDS) {
    const j = state.junctions[id];
    congSum += j.congestionPct;
    if (j.congestionPct >= 62) {
      congestedJunctions.push(id);
    }

    const blockedExitDirs: Direction[] = [];
    const openExitDirs: Direction[] = [];
    const upstreamMeterDirs: Direction[] = [];

    for (const dir of DIRECTIONS) {
      const ex = exitMap[id][dir];
      const neighborId = JUNCTION_NEIGHBORS[id][dir];
      if (ex.capacityRatio <= 0.28) {
        blockedExitDirs.push(dir);
        if (neighborId) {
          blockedCorridorCount += 1;
          spillbackLinks.push({
            from: id,
            to: neighborId,
            direction: dir,
            severity: Math.round((1 - ex.capacityRatio) * 100) / 100,
          });
        }
      } else if (ex.capacityRatio >= 0.52) {
        openExitDirs.push(dir);
      }

      if (neighborId) {
        const opp = OPPOSITE_DIR[dir];
        const neighborExitTowardUs = exitMap[neighborId][opp];
        if (j.lanes[dir].congestionPct >= 65 || neighborExitTowardUs.capacityRatio <= 0.35) {
          upstreamMeterDirs.push(dir);
        }
      }
    }

    const blockedLanes: LaneBlockageState[] = [];
    const jLaneBase = J_INDEX[id] * 4;
    for (const approachDir of DIRECTIONS) {
      const dLaneBase = (jLaneBase + DIR_INDEX[approachDir]) * 2;
      for (const laneIndex of [0, 1] as const) {
        const la = _laneAccPool[dLaneBase + laneIndex];
        const blocked = la.stoppedCount >= 3 || (la.stoppedCount >= 2 && la.maxWaitSec >= 8.0);
        if (blocked) {
          blockedLanes.push({
            direction: approachDir,
            laneIndex,
            blocked: true,
            stoppedCount: la.stoppedCount,
            maxWaitSec: Math.round(la.maxWaitSec * 10) / 10,
            reason: `${la.stoppedCount} stopped vehicles (max wait ${la.maxWaitSec.toFixed(0)}s) in ${laneIndex === 0 ? 'inner' : 'outer'} lane`,
          });
          activeBlockages.push({
            junctionId: id,
            direction: approachDir,
            laneIndex,
            stoppedCount: la.stoppedCount,
            maxWaitSec: Math.round(la.maxWaitSec * 10) / 10,
          });
        }
      }
    }

    // Spillback risk score across all outgoing links + internal queue
    let maxExitRisk = 0;
    for (const dir of DIRECTIONS) {
      const r = 1 - exitMap[id][dir].capacityRatio;
      if (r > maxExitRisk) maxExitRisk = r;
    }
    const spillbackRisk = Math.round(clamp(maxExitRisk * 0.65 + (j.congestionPct / 100) * 0.35, 0, 1) * 100) / 100;

    // Inter-junction green-wave boost: favor an axis whose upstream neighbor is GREEN & whose own exits are OPEN
    let bestWaveAxis: Axis | null = null;
    let bestWaveScore = 0;
    for (const axis of ['NS', 'EW'] as const) {
      const axisDirs: Direction[] = axis === 'NS' ? ['N', 'S'] : ['E', 'W'];
      const exitsOpen = axisDirs.some((d) => exitMap[id][d].capacityRatio >= 0.5);
      if (!exitsOpen) continue;
      let wave = 0;
      for (const d of axisDirs) {
        const opp = OPPOSITE_DIR[d];
        const nbId = JUNCTION_NEIGHBORS[id][opp];
        if (!nbId) continue;
        const nb = state.junctions[nbId];
        const nbGreenAligned = axis === 'NS' ? nb.phase === 'NS_GREEN' : nb.phase === 'EW_GREEN';
        if (nbGreenAligned && exitMap[nbId][d].count >= 2) {
          wave += exitMap[nbId][d].count * 0.8 + (nb.lanes[d].queueLength * 0.3);
        }
      }
      if (wave > bestWaveScore && wave >= 2.2) {
        bestWaveScore = wave;
        bestWaveAxis = axis;
      }
    }

    const ambEta = ambulanceBroadcast?.etaByJunction[id] ?? null;
    const fireEta = fireEngineBroadcast?.etaByJunction[id] ?? null;
    let coordinationDirective = 'Balanced 8-junction sync';
    if (ambulanceBroadcast && ambulanceBroadcast.nextJunction === id) {
      coordinationDirective = `Ambulance priority · ${ambulanceBroadcast.vehicleId} ETA ${ambEta?.toFixed(1) ?? '0.0'}s`;
    } else if (fireEngineBroadcast && fireEngineBroadcast.nextJunction === id) {
      coordinationDirective = `Fire priority · ${fireEngineBroadcast.vehicleId} ETA ${fireEta?.toFixed(1) ?? '0.0'}s`;
    } else if (ambulanceBroadcast && ambulanceBroadcast.flushJunction === id) {
      coordinationDirective = `Downstream flush · Clearing exit ahead of ${ambulanceBroadcast.vehicleId}`;
    } else if (fireEngineBroadcast && fireEngineBroadcast.flushJunction === id) {
      coordinationDirective = `Downstream flush · Clearing exit ahead of ${fireEngineBroadcast.vehicleId}`;
    } else if (blockedExitDirs.length > 0) {
      coordinationDirective = `Metering ${blockedExitDirs.join('/')} to prevent spillback`;
    } else if (bestWaveAxis) {
      const upstreamDir = bestWaveAxis === 'NS' ? 'North-South' : 'East-West';
      coordinationDirective = `Green-wave sync accepting ${upstreamDir} platoon`;
    } else if (blockedLanes.length > 0) {
      coordinationDirective = `Bypassing blocked lane (${blockedLanes[0].direction} L${blockedLanes[0].laneIndex + 1})`;
    } else if (congestedJunctions.length > 0 && !congestedJunctions.includes(id)) {
      coordinationDirective = `Supporting ${JUNCTION_LABELS[congestedJunctions[0]]} relief`;
    }

    junctionIntel[id] = {
      id,
      congestionPct: j.congestionPct,
      spillbackRisk,
      blockedExitDirs,
      openExitDirs,
      blockedLanes,
      upstreamMeterDirs,
      greenWaveBoostAxis: bestWaveAxis,
      coordinationDirective,
      plannedSwitchInSec: Math.round(Math.max(0, j.phaseDuration - j.phaseElapsed) * 10) / 10,
      plannedNextPhase: j.nextPlannedPhase,
      ambulanceEtaSec: ambEta,
      fireEngineEtaSec: fireEta,
    };
  }

  return {
    updatedAt: state.simTime,
    networkCongestionPct: Math.round(congSum / JUNCTION_IDS.length),
    congestedJunctions,
    blockedCorridorCount,
    activeBlockages,
    spillbackLinks,
    ambulanceBroadcast,
    fireEngineBroadcast,
    junctionIntel,
  };
}

export function getAxisDirection(dir: Direction): Axis {
  return directionToAxis(dir);
}
