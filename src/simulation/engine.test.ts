import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addRandomVehicles,
  buildSnapshot,
  calculateAdaptiveGreenDuration,
  cancelAmbulanceEmergency,
  completeAmbulanceTrip,
  computeAxisPriorityScore,
  createInitialSimulationState,
  createVehicleAt,
  dispatchAmbulanceToHospital,
  getAmbulanceTelemetry,
  getSignalForDirection,
  hasConflictingGreen,
  setDensityFactor,
  setTimeOfDay,
  setTrafficDensity,
  setWeather,
  stepSimulation,
  triggerAmbulanceEmergency,
  triggerFireEngineEmergency,
  triggerManualDriverAlert,
  triggerSixJunctionAmbulance,
  vehiclesOverlapOBB,
} from './engine';
import {
  CORRIDORS,
  CROSSWALK_INNER,
  CROSSWALK_OUTER,
  FIRE_STATION_ACCESS,
  FIRE_STATION_JUNCTION,
  HALF_ROAD,
  HOSPITAL_ACCESS,
  HOSPITAL_JUNCTIONS,
  JUNCTION_COORDS,
  JUNCTION_IDS,
  LANE_WIDTH,
  MIN_GREEN_SEC,
  MAX_GREEN_SEC,
  ROAD_WIDTH,
  STOP_LINE_DIST,
  TRAVEL_VECTORS,
  VEHICLE_SPECS,
} from './constants';
import type { SignalPhase } from './types';

test('signal phases never display conflicting green lights simultaneously', () => {
  const allPhases: SignalPhase[] = [
    'NS_GREEN',
    'NS_YELLOW',
    'ALL_RED_TO_EW',
    'EW_GREEN',
    'EW_YELLOW',
    'ALL_RED_TO_NS',
  ];
  for (const phase of allPhases) {
    assert.equal(hasConflictingGreen(phase), false, `Conflicting green in ${phase}`);
  }
  assert.equal(getSignalForDirection('NS_GREEN', 'N'), 'GREEN');
  assert.equal(getSignalForDirection('NS_GREEN', 'E'), 'RED');
  assert.equal(getSignalForDirection('ALL_RED_TO_EW', 'N'), 'RED');
  assert.equal(getSignalForDirection('ALL_RED_TO_EW', 'E'), 'RED');
});

test('adaptive green duration increases with queue length and stays within safe bounds', () => {
  const lightTraffic = calculateAdaptiveGreenDuration({
    activeQueue: 1,
    activeApproaching: 0,
    activeMaxWait: 2,
    opposingQueue: 4,
    opposingMaxWait: 10,
    upstreamPlatoonBonus: 0,
    downstreamOccupancyPenalty: 0,
    driverBoost: false,
  });

  const heavyTraffic = calculateAdaptiveGreenDuration({
    activeQueue: 16,
    activeApproaching: 5,
    activeMaxWait: 18,
    opposingQueue: 3,
    opposingMaxWait: 6,
    upstreamPlatoonBonus: 2,
    downstreamOccupancyPenalty: 0,
    driverBoost: false,
  });

  assert.ok(heavyTraffic.duration > lightTraffic.duration, 'Heavy traffic should receive longer green');
  assert.ok(lightTraffic.duration >= MIN_GREEN_SEC);
  assert.ok(heavyTraffic.duration <= MAX_GREEN_SEC);
});

test('road engineering dimensions provide safe side-by-side clearance for heavy vehicles, 4 hospitals, and J8 fire station', () => {
  assert.equal(JUNCTION_IDS.length, 8);
  assert.equal(CORRIDORS.length, 12);
  assert.deepEqual(HOSPITAL_JUNCTIONS, ['J1', 'J3', 'J5', 'J7']);
  assert.equal(FIRE_STATION_JUNCTION, 'J8');
  assert.ok(ROAD_WIDTH >= 18.0, `Expected wider road >= 18.0m, got ${ROAD_WIDTH}`);
  assert.ok(LANE_WIDTH >= 4.2, `Expected lane width >= 4.2m, got ${LANE_WIDTH}`);
  assert.ok(
    LANE_WIDTH - VEHICLE_SPECS.fire_engine.width >= 1.5,
    'Fire engine must have >= 1.5m lateral margin within a single lane'
  );
  assert.ok(STOP_LINE_DIST - CROSSWALK_OUTER >= 1.8, 'Stop line setback must be >= 1.8m');
});

test('ambulance enters hospital gate and parks inside bay at ALL 4 hospitals (J1, J3, J5, J7) then restores adaptive control', () => {
  for (const h of ['J1', 'J3', 'J5', 'J7'] as const) {
    const state = createInitialSimulationState();
    const ok = triggerAmbulanceEmergency(state, undefined, h);
    assert.equal(ok, true, `Failed to dispatch ambulance to ${h}`);
    assert.ok(state.ambulance !== null);
    const ambId = state.ambulance!.vehicleId;
    const spec = HOSPITAL_ACCESS[h];

    let parked = false;
    let sawEntering = false;
    for (let i = 0; i < 2400; i++) {
      stepSimulation(state, 0.05);
      for (const id of JUNCTION_IDS) {
        assert.equal(hasConflictingGreen(state.junctions[id].phase), false);
      }
      if (state.ambulance?.state === 'ENTERING_HOSPITAL') {
        sawEntering = true;
      }
      if (!state.ambulance && state.parkedAmbulance) {
        parked = true;
        break;
      }
    }

    assert.equal(sawEntering, true, `Ambulance to ${h} must pass through ENTERING_HOSPITAL phase`);
    assert.equal(parked, true, `Ambulance to ${h} must arrive and park inside bay`);
    assert.equal(state.parkedAmbulance?.parkedAtHospital, h);
    assert.equal(state.parkedAmbulance?.state, 'PARKED');

    const ambVeh = state.vehicles.find((v) => v.id === ambId);
    assert.ok(ambVeh !== undefined, `Parked ambulance ${ambId} must remain visible inside ${h} bay`);
    assert.equal(ambVeh!.specialState, 'PARKED_HOSPITAL');
    assert.equal(ambVeh!.speed, 0);
    const distToBay = Math.hypot(ambVeh!.x - spec.bayPoint.x, ambVeh!.z - spec.bayPoint.z);
    assert.ok(distToBay < 0.75, `Ambulance at ${h} parked ${distToBay.toFixed(2)}m from bayPoint`);
    for (const id of JUNCTION_IDS) {
      assert.equal(state.junctions[id].emergencyOverride, false, `${id} override must clear after ${h} parking`);
    }
  }
});

test('fire engine spawns inside J8 Fire Station EXIT bay, completes mission, and returns safely to RETURN bay', () => {
  const state = createInitialSimulationState();
  const ok = triggerFireEngineEmergency(state);
  assert.equal(ok, true);
  assert.ok(state.fireEngine !== null);
  const fireId = state.fireEngine!.vehicleId;
  const fireVeh = state.vehicles.find((v) => v.id === fireId);
  assert.ok(fireVeh !== undefined);
  assert.equal(fireVeh!.specialState, 'DEPARTING_STATION');
  const startDist = Math.hypot(
    fireVeh!.x - FIRE_STATION_ACCESS.bayPoint.x,
    fireVeh!.z - FIRE_STATION_ACCESS.bayPoint.z
  );
  assert.ok(startDist < 0.5, `Fire engine must spawn inside J8 EXIT bay, got dist=${startDist.toFixed(2)}m`);

  let mergedToRoad = false;
  let sawReturning = false;
  let sawEnteringReturn = false;
  let cleared = false;
  for (let i = 0; i < 4000; i++) {
    stepSimulation(state, 0.05);
    for (const id of JUNCTION_IDS) {
      assert.equal(hasConflictingGreen(state.junctions[id].phase), false);
    }
    const fv = state.vehicles.find((v) => v.id === fireId);
    if (fv && fv.specialState === 'NORMAL') {
      mergedToRoad = true;
    }
    if (state.fireEngine?.state === 'RETURNING') {
      sawReturning = true;
    }
    if (state.fireEngine?.state === 'ENTERING_STATION') {
      sawEnteringReturn = true;
    }
    if (!state.fireEngine) {
      cleared = true;
      break;
    }
  }

  assert.equal(mergedToRoad, true, 'Fire engine must roll out of J8 EXIT bay and merge onto South Corridor');
  assert.equal(sawReturning, true, 'Fire engine must automatically enter RETURNING phase toward J8');
  assert.equal(sawEnteringReturn, true, 'Fire engine must pull through J8 RETURN entrance');
  assert.equal(cleared, true, 'Fire engine must return safely to J8 bay and restore adaptive control');
  const parkedFire = state.vehicles.find((v) => v.id === fireId);
  assert.ok(parkedFire !== undefined, 'Returned fire engine should park cleanly in return bay');
  const retDist = Math.hypot(
    parkedFire!.x - FIRE_STATION_ACCESS.returnBayPoint.x,
    parkedFire!.z - FIRE_STATION_ACCESS.returnBayPoint.z
  );
  assert.ok(retDist < 0.75, `Fire engine parked ${retDist.toFixed(2)}m from returnBayPoint`);
});

test('ambulance emergency preemption spans hospital-to-hospital route safely and restores control', () => {
  const state = createInitialSimulationState();
  const dispatched = triggerAmbulanceEmergency(state);
  assert.equal(dispatched, true);
  assert.ok(state.ambulance !== null);
  const route = state.ambulance!.route;
  assert.ok(route.length >= 2, `Expected multi-junction hospital route, got ${route.join('->')}`);
  const destJ = state.ambulance!.destinationJunction ?? route[route.length - 1];
  assert.ok(HOSPITAL_JUNCTIONS.includes(destJ), `Destination ${destJ} must be a hospital junction`);

  let sawYellowOrAllRed = false;
  let cleared = false;

  for (let i = 0; i < 2200; i++) {
    stepSimulation(state, 0.05);
    for (const id of JUNCTION_IDS) {
      assert.equal(hasConflictingGreen(state.junctions[id].phase), false);
    }
    for (const id of route) {
      const p = state.junctions[id].phase;
      if (p === 'NS_YELLOW' || p === 'EW_YELLOW' || p === 'ALL_RED_TO_EW' || p === 'ALL_RED_TO_NS') {
        sawYellowOrAllRed = true;
      }
    }
    if (!state.ambulance) {
      cleared = true;
      break;
    }
  }

  assert.equal(sawYellowOrAllRed, true, 'Emergency switch must pass through yellow/all-red clearance');
  assert.equal(cleared, true, 'Ambulance must clear its full hospital-to-hospital route and restore control');
  for (const id of route) {
    assert.equal(state.junctions[id].emergencyOverride, false);
  }
});

test('independent fire engine and simultaneous ambulance run safely with zero overlaps and zero conflicting greens', () => {
  const state = createInitialSimulationState();
  assert.equal(triggerAmbulanceEmergency(state), true);
  assert.equal(triggerFireEngineEmergency(state), true);
  assert.ok(state.ambulance !== null && state.fireEngine !== null);
  assert.notEqual(state.ambulance!.vehicleId, state.fireEngine!.vehicleId);

  let ambCleared = false;
  let fireCleared = false;
  let overlaps = 0;
  let firstOverlap = '';

  for (let step = 0; step < 4200; step++) {
    stepSimulation(state, 0.05);
    for (const id of JUNCTION_IDS) {
      assert.equal(hasConflictingGreen(state.junctions[id].phase), false);
    }
    if (!state.ambulance) ambCleared = true;
    if (!state.fireEngine) fireCleared = true;
    if (step % 4 === 0) {
      for (let i = 0; i < state.vehicles.length; i++) {
        for (let j = i + 1; j < state.vehicles.length; j++) {
          if (vehiclesOverlapOBB(state.vehicles[i], state.vehicles[j], 0)) {
            overlaps += 1;
            if (!firstOverlap) {
              firstOverlap = `${state.vehicles[i].id} vs ${state.vehicles[j].id} @ t=${state.simTime.toFixed(1)}s`;
            }
          }
        }
      }
    }
    if (ambCleared && fireCleared) break;
  }

  assert.equal(overlaps, 0, `Dual emergency caused ${overlaps} overlaps (${firstOverlap})`);
  assert.equal(ambCleared, true, 'Ambulance must clear during dual emergency');
  assert.equal(fireCleared, true, 'Fire Engine must clear during dual emergency');
  for (const id of JUNCTION_IDS) {
    assert.equal(state.junctions[id].emergencyOverride, false);
  }
});

test('driver approach alert registers approaching vehicle and tracks wait estimate', () => {
  const state = createInitialSimulationState();
  const alert = triggerManualDriverAlert(state, 'J1');
  assert.equal(alert.junctionId, 'J1');
  assert.equal(alert.status, 'APPROACHING');
  assert.ok(alert.expectedWaitSec >= 0);
  assert.ok(state.driverAlerts.length >= 1);
});

test('all eight junctions, all directions, and both inner/outer lanes circulate continuously without disappearing', () => {
  const state = createInitialSimulationState();
  assert.equal(JUNCTION_IDS.length, 8);

  const initialCount = state.vehicles.length;
  const seenDirs = new Set(state.vehicles.map((v) => v.dir));
  const seenLanes = new Set(state.vehicles.map((v) => v.laneIndex));
  assert.ok(seenDirs.has('N') && seenDirs.has('S') && seenDirs.has('E') && seenDirs.has('W'), 'All 4 directions must carry traffic');
  assert.ok(seenLanes.has(0) && seenLanes.has(1), 'Both inner (0) and outer (1) lanes must carry traffic');

  let loopTurnsSeen = 0;
  let multiJunctionVehicles = 0;
  for (let i = 0; i < 900; i++) {
    stepSimulation(state, 0.05);
    for (const id of JUNCTION_IDS) {
      assert.equal(hasConflictingGreen(state.junctions[id].phase), false);
    }
    for (const v of state.vehicles) {
      assert.ok(Number.isFinite(v.x) && Number.isFinite(v.z));
      assert.ok(Number.isFinite(v.speed) && v.speed >= 0);
      if (v.isLoopTurn) loopTurnsSeen += 1;
      if (v.passedJunctions.length >= 2) multiJunctionVehicles += 1;
    }
  }

  // Vehicles never vanish — count stays >= initialCount (only growing gently up to MAX_VEHICLES)
  assert.ok(state.vehicles.length >= initialCount, `Expected continuous traffic >= ${initialCount}, got ${state.vehicles.length}`);
  assert.ok(loopTurnsSeen > 0, 'Vehicles must execute smooth perimeter loop turnarounds instead of disappearing');
  assert.ok(multiJunctionVehicles > 0, 'Vehicles must cross multiple connected junctions continuously');
  for (const id of JUNCTION_IDS) {
    assert.ok(
      state.junctions[id].throughputCount > 0 && state.junctions[id].totalVehicles > 0,
      `Junction ${id} must remain active with live vehicles and throughput`
    );
  }
});

test('vehicles never collide, overlap, or pass through each other across all six junctions', () => {
  const state = createInitialSimulationState();
  // Trigger an ambulance mid-run to stress-test emergency & normal traffic interaction
  triggerAmbulanceEmergency(state, 0);

  let overlapViolations = 0;
  let firstDetail = '';
  for (let step = 0; step < 1000; step++) {
    stepSimulation(state, 0.05);
    if (step % 2 !== 0) continue; // check every 0.1s simulated time (500 full pairwise scans)
    const list = state.vehicles;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (vehiclesOverlapOBB(list[i], list[j], 0)) {
          overlapViolations += 1;
          if (!firstDetail) {
            const a = list[i];
            const b = list[j];
            firstDetail = `t=${state.simTime.toFixed(2)}s ${a.id}(${a.type},turn=${a.turning},${a.x.toFixed(2)},${a.z.toFixed(2)}) vs ${b.id}(${b.type},turn=${b.turning},${b.x.toFixed(2)},${b.z.toFixed(2)})`;
          }
        }
      }
    }
  }
  assert.equal(overlapViolations, 0, `Detected ${overlapViolations} OBB overlaps; first: ${firstDetail}`);
});

test('weighted AI priority scores allocate longer green to heavy queues and expose live telemetry', () => {
  const heavyNS = calculateAdaptiveGreenDuration({
    activeQueue: 50, // e.g., 30 North + 20 South
    activeApproaching: 10,
    activeMaxWait: 22,
    opposingQueue: 8, // e.g., 5 East + 3 West
    opposingMaxWait: 6,
    upstreamPlatoonBonus: 1.5,
    downstreamOccupancyPenalty: 0,
    driverBoost: false,
  });

  const lightEW = calculateAdaptiveGreenDuration({
    activeQueue: 8, // 5 East + 3 West
    activeApproaching: 1,
    activeMaxWait: 6,
    opposingQueue: 50,
    opposingMaxWait: 22,
    upstreamPlatoonBonus: 0,
    downstreamOccupancyPenalty: 0,
    driverBoost: false,
  });

  assert.ok(heavyNS.priorityScore > lightEW.priorityScore * 2.5, 'Heavy NS priority score must substantially exceed light EW');
  assert.ok(heavyNS.duration > lightEW.duration, 'Heavy NS must receive substantially longer adaptive green');
  assert.equal(heavyNS.duration, MAX_GREEN_SEC, 'Saturated queue should reach MAX_GREEN_SEC cap');
  assert.ok(lightEW.duration >= MIN_GREEN_SEC && lightEW.duration < heavyNS.duration);

  const state = createInitialSimulationState();
  for (let i = 0; i < 60; i++) stepSimulation(state, 0.05);
  for (const id of JUNCTION_IDS) {
    const j = state.junctions[id];
    assert.ok(j.nextPlannedPhase !== j.phase, `${id} nextPlannedPhase must advance cleanly from ${j.phase}`);
    assert.ok(Number.isFinite(j.priorityScoreNS) && j.priorityScoreNS >= 0);
    assert.ok(Number.isFinite(j.priorityScoreEW) && j.priorityScoreEW >= 0);
    assert.ok(Number.isInteger(j.vehiclesInJunction) && j.vehiclesInJunction >= 0);
  }
});

test('AI signal controller meters blocked-exit lanes instead of granting blind long green', () => {
  const blockedPlan = calculateAdaptiveGreenDuration({
    activeQueue: 30,
    activeApproaching: 6,
    activeMaxWait: 25,
    opposingQueue: 6,
    opposingMaxWait: 8,
    upstreamPlatoonBonus: 1,
    downstreamOccupancyPenalty: 6.5,
    exitCapacityRatio: 0.14,
    driverBoost: false,
  });

  const openModestPlan = calculateAdaptiveGreenDuration({
    activeQueue: 8,
    activeApproaching: 2,
    activeMaxWait: 10,
    opposingQueue: 30,
    opposingMaxWait: 25,
    upstreamPlatoonBonus: 0,
    downstreamOccupancyPenalty: 0,
    exitCapacityRatio: 0.95,
    driverBoost: false,
  });

  assert.equal(blockedPlan.duration, MIN_GREEN_SEC, 'Blocked downstream exit must meter green to MIN_GREEN_SEC');
  assert.match(blockedPlan.reason, /exit blocked/i);
  assert.ok(
    openModestPlan.priorityScore > blockedPlan.priorityScore,
    `Open modest lane (${openModestPlan.priorityScore}) should outrank blocked heavy lane (${blockedPlan.priorityScore})`
  );

  const blockedScore = computeAxisPriorityScore({
    queue: 30,
    approaching: 5,
    maxWait: 20,
    congestionPct: 95,
    downstreamOccupancyPenalty: 6,
    exitCapacityRatio: 0.12,
  });
  const openScore = computeAxisPriorityScore({
    queue: 10,
    approaching: 3,
    maxWait: 12,
    congestionPct: 55,
    downstreamOccupancyPenalty: 0,
    exitCapacityRatio: 1.0,
  });
  assert.ok(openScore > blockedScore, `Open score (${openScore}) must exceed blocked score (${blockedScore})`);
});

test('heavy 6-junction stress test prevents OBB overlaps, conflicting greens, and intersection deadlocks', () => {
  const state = createInitialSimulationState();
  setDensityFactor(state, 2.0);
  addRandomVehicles(state, 40);

  const startThroughput = Object.fromEntries(
    JUNCTION_IDS.map((id) => [id, state.junctions[id].throughputCount])
  );
  const inBoxStuckTime = new Map<string, number>();
  const turnStuckTime = new Map<string, number>();
  let maxBoxStuckSec = 0;
  let maxBoxStuckDetail = '';
  let maxTurnStuckSec = 0;
  let maxTurnStuckDetail = '';
  let overlapViolations = 0;
  let firstOverlap = '';

  for (let step = 0; step < 1400; step++) {
    stepSimulation(state, 0.05);
    for (const id of JUNCTION_IDS) {
      assert.equal(hasConflictingGreen(state.junctions[id].phase), false);
    }

    const list = state.vehicles;
    for (const v of list) {
      let insideBox = false;
      for (const id of JUNCTION_IDS) {
        const jc = JUNCTION_COORDS[id];
        if (Math.abs(v.x - jc.x) < HALF_ROAD - 0.1 && Math.abs(v.z - jc.z) < HALF_ROAD - 0.1) {
          insideBox = true;
          break;
        }
      }
      if (insideBox && v.speed < 0.25) {
        const t = (inBoxStuckTime.get(v.id) ?? 0) + 0.05;
        inBoxStuckTime.set(v.id, t);
        if (t > maxBoxStuckSec) {
          maxBoxStuckSec = t;
          maxBoxStuckDetail = `${v.id}(${v.type},dir=${v.dir},turn=${v.turning},intent=${v.turnIntent},x=${v.x.toFixed(1)},z=${v.z.toFixed(1)})`;
        }
        if (v.turning) {
          const tt = (turnStuckTime.get(v.id) ?? 0) + 0.05;
          turnStuckTime.set(v.id, tt);
          if (tt > maxTurnStuckSec) {
            maxTurnStuckSec = tt;
            maxTurnStuckDetail = maxBoxStuckDetail;
          }
        } else {
          turnStuckTime.set(v.id, 0);
        }
      } else {
        inBoxStuckTime.set(v.id, 0);
        turnStuckTime.set(v.id, 0);
      }
    }

    if (step % 2 !== 0) continue;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (vehiclesOverlapOBB(list[i], list[j], 0)) {
          overlapViolations += 1;
          if (!firstOverlap) {
            const a = list[i];
            const b = list[j];
            firstOverlap = `t=${state.simTime.toFixed(2)}s ${a.id}(${a.x.toFixed(2)},${a.z.toFixed(2)}) vs ${b.id}(${b.x.toFixed(2)},${b.z.toFixed(2)})`;
          }
        }
      }
    }
  }

  assert.equal(overlapViolations, 0, `Heavy traffic produced ${overlapViolations} OBB overlaps; first: ${firstOverlap}`);
  assert.ok(
    maxTurnStuckSec < 10,
    `Turning vehicle locked inside intersection box for ${maxTurnStuckSec.toFixed(2)}s: ${maxTurnStuckDetail}`
  );
  assert.ok(
    maxBoxStuckSec < 36,
    `Vehicle deadlocked inside intersection box for ${maxBoxStuckSec.toFixed(2)}s: ${maxBoxStuckDetail}`
  );
  for (const id of JUNCTION_IDS) {
    const gained = state.junctions[id].throughputCount - startThroughput[id];
    assert.ok(gained > 0, `Junction ${id} failed to maintain throughput under heavy load (gained ${gained})`);
  }
});

test('ambulance clears congested multi-junction corridor without overlapping and restores adaptive control', () => {
  const state = createInitialSimulationState();
  setDensityFactor(state, 1.8);
  addRandomVehicles(state, 35);
  // Warm up congestion across all 6 junctions before dispatching emergency
  for (let i = 0; i < 200; i++) stepSimulation(state, 0.05);

  const ok = triggerAmbulanceEmergency(state, 0); // J1 -> J2 -> J3
  assert.equal(ok, true);
  assert.ok(state.ambulance !== null);

  let cleared = false;
  let overlapViolations = 0;
  let firstOverlap = '';

  for (let step = 0; step < 1800; step++) {
    stepSimulation(state, 0.05);
    for (const id of JUNCTION_IDS) {
      assert.equal(hasConflictingGreen(state.junctions[id].phase), false);
    }
    if (step % 2 === 0) {
      const list = state.vehicles;
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          if (vehiclesOverlapOBB(list[i], list[j], 0)) {
            overlapViolations += 1;
            if (!firstOverlap) {
              const a = list[i];
              const b = list[j];
              firstOverlap = `t=${state.simTime.toFixed(2)}s ${a.id}(${a.x.toFixed(2)},${a.z.toFixed(2)}) vs ${b.id}(${b.x.toFixed(2)},${b.z.toFixed(2)})`;
            }
          }
        }
      }
    }
    if (!state.ambulance) {
      cleared = true;
      break;
    }
  }

  assert.equal(overlapViolations, 0, `Congested ambulance run produced ${overlapViolations} OBB overlaps; first: ${firstOverlap}`);
  assert.equal(cleared, true, 'Ambulance must clear congested corridor and park cleanly');
  for (const id of JUNCTION_IDS) {
    assert.equal(state.junctions[id].emergencyOverride, false, `${id} must restore adaptive control after ambulance clears`);
  }
});

test('Active Timeline executes real events strictly tied to simTime, pause/resume, and speedMultiplier', () => {
  const state = createInitialSimulationState();
  assert.ok(state.sharedNetwork !== null, 'Shared 6-junction network intelligence must be populated');
  assert.ok(state.activeTimeline.length > 0, 'Active Timeline must contain real warm-up simulation events');
  assert.ok(state.scheduledActions.length > 0, 'Active Timeline must expose real upcoming scheduled actions');

  const tBeforePause = state.simTime;
  const evCountBeforePause = state.activeTimeline.length;
  const topEvBeforePause = state.activeTimeline[0].id;

  // Pause must freeze simulation clock and timeline completely
  state.running = false;
  for (let i = 0; i < 40; i++) stepSimulation(state, 0.05);
  assert.equal(state.simTime, tBeforePause, 'Paused simulation must not advance simTime');
  assert.equal(state.activeTimeline.length, evCountBeforePause, 'Paused timeline must not emit fake events');
  assert.equal(state.activeTimeline[0].id, topEvBeforePause);

  // Resume at 2x speed and verify simTime advances exactly 2x faster with valid timestamps
  state.running = true;
  state.speedMultiplier = 2;
  for (let i = 0; i < 140; i++) stepSimulation(state, 0.05); // +14.0s simTime
  assert.ok(Math.abs(state.simTime - (tBeforePause + 14.0)) < 0.05, '2x speed must scale simTime accurately');
  assert.ok(state.activeTimeline.some((ev) => ev.time > tBeforePause && ev.category === 'COORDINATION'), 'Real coordination sync must execute on timeline');
  for (const ev of state.activeTimeline) {
    assert.equal(ev.executed, true);
    assert.ok(ev.time >= 0 && ev.time <= state.simTime + 0.001, `Event timestamp ${ev.time} exceeds simTime ${state.simTime}`);
  }
  for (const act of state.scheduledActions) {
    assert.ok(Number.isFinite(act.executeAt), 'Scheduled action executeAt must be finite');
  }
});

test('single-lane blockage is detected by shared network and vehicles safely bypass via adjacent free lane', () => {
  const state = createInitialSimulationState();
  const corridor = CORRIDORS[0]; // North Corridor Eastbound -> J1
  const j1 = JUNCTION_COORDS.J1;
  // Clear approach West of J1 first for deterministic single-lane blockage test
  state.vehicles = state.vehicles.filter(
    (v) => !(Math.abs(v.z - j1.z) < 12 && v.x < j1.x - 8 && v.x > j1.x - 52)
  );

  // Place 3 stopped vehicles tightly in INNER lane (0) approaching J1 Eastbound
  const stops = [j1.x - STOP_LINE_DIST - 4, j1.x - STOP_LINE_DIST - 10, j1.x - STOP_LINE_DIST - 16];
  for (const xPos of stops) {
    const off = xPos - corridor.spawnX;
    const b = createVehicleAt(state, corridor, 'car', off, 0, 'STRAIGHT');
    b.speed = 0;
    b.isStopped = true;
    b.waitTime = 9.0;
    state.vehicles.push(b);
  }
  // Place a follower behind them in lane 0 with lane 1 wide open
  const follower = createVehicleAt(
    state,
    corridor,
    'car',
    j1.x - STOP_LINE_DIST - 21 - corridor.spawnX,
    0,
    'STRAIGHT'
  );
  follower.speed = 1.0;
  follower.route = ['J1', 'J2', 'J3'];
  follower.routeIndex = 0;
  state.vehicles.push(follower);

  // Force J1 EW_GREEN so follower can move once it shifts around blockage if needed
  let detected = false;
  let shiftedToOpenLane = false;
  for (let i = 0; i < 60; i++) {
    stepSimulation(state, 0.05);
    if (
      state.sharedNetwork?.activeBlockages.some(
        (b) => b.junctionId === 'J1' && b.direction === 'W' && b.laneIndex === 0
      )
    ) {
      detected = true;
    }
    if (follower.laneIndex === 1) {
      shiftedToOpenLane = true;
    }
  }

  assert.equal(detected, true, 'Shared network coordinator must detect blocked inner lane at J1 West approach');
  assert.equal(shiftedToOpenLane, true, 'Blocked follower must safely shift into the open adjacent lane');
});

test('full 6-junction ambulance route clears all 6 connected junctions during peak traffic with zero overlaps', () => {
  const state = createInitialSimulationState();
  setDensityFactor(state, 1.5);
  addRandomVehicles(state, 24);
  for (let i = 0; i < 120; i++) stepSimulation(state, 0.05);

  const ok = triggerSixJunctionAmbulance(state);
  assert.equal(ok, true);
  assert.deepEqual(state.ambulance?.route, ['J1', 'J2', 'J3', 'J7', 'J6', 'J5']);

  let overlapViolations = 0;
  let firstOverlap = '';
  const maxCleared = new Set<string>();
  let clearedAll = false;

  for (let step = 0; step < 2200; step++) {
    stepSimulation(state, 0.05);
    for (const id of JUNCTION_IDS) {
      assert.equal(hasConflictingGreen(state.junctions[id].phase), false);
    }
    if (state.ambulance) {
      for (const cid of state.ambulance.clearedJunctions) maxCleared.add(cid);
    }
    if (step % 2 === 0) {
      const list = state.vehicles;
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          if (vehiclesOverlapOBB(list[i], list[j], 0)) {
            overlapViolations += 1;
            if (!firstOverlap) {
              const a = list[i];
              const b = list[j];
              firstOverlap = `t=${state.simTime.toFixed(2)}s ${a.id}(${a.x.toFixed(2)},${a.z.toFixed(2)}) vs ${b.id}(${b.x.toFixed(2)},${b.z.toFixed(2)})`;
            }
          }
        }
      }
    }
    if (!state.ambulance) {
      clearedAll = true;
      break;
    }
  }

  assert.equal(overlapViolations, 0, `6-junction ambulance produced ${overlapViolations} OBB overlaps; first: ${firstOverlap}`);
  assert.equal(clearedAll, true, `Ambulance must clear all 6 junctions; only cleared: ${[...maxCleared].join(',')}`);
  for (const id of JUNCTION_IDS) {
    assert.equal(state.junctions[id].emergencyOverride, false, `${id} must restore adaptive control after full ring`);
  }
  assert.ok(state.sharedNetwork !== null && state.sharedNetwork.ambulanceBroadcast === null);
});

test('vehicles stop strictly before zebra crossings on red and never deadlock in intersection centers', () => {
  const scenarios: Array<{
    name: string;
    setup: (s: ReturnType<typeof createInitialSimulationState>) => void;
  }> = [
    { name: 'normal-100', setup: () => {} },
    {
      name: 'heavy-200',
      setup: (s) => {
        setDensityFactor(s, 2.0);
        addRandomVehicles(s, 40);
      },
    },
    {
      name: 'heavy-6j-amb',
      setup: (s) => {
        setDensityFactor(s, 1.8);
        addRandomVehicles(s, 30);
        triggerSixJunctionAmbulance(s);
      },
    },
  ];

  for (const sc of scenarios) {
    const state = createInitialSimulationState();
    sc.setup(state);
    assert.ok(STOP_LINE_DIST - CROSSWALK_OUTER >= 1.5, 'Stop line must sit at least 1.5m behind zebra crossing');

    const zebraStreak = new Map<string, number>();
    const boxStreak = new Map<string, number>();
    let maxZebraSec = 0;
    let maxBoxSec = 0;
    let redStopOnZebra = 0;
    let overlaps = 0;

    for (let step = 0; step < 1200; step++) {
      stepSimulation(state, 0.05);
      for (const jId of JUNCTION_IDS) {
        assert.equal(hasConflictingGreen(state.junctions[jId].phase), false);
      }

      for (const v of state.vehicles) {
        let onZebra = false;
        let inBox = false;
        for (const jId of JUNCTION_IDS) {
          const j = state.junctions[jId];
          const dx = v.x - j.x;
          const dz = v.z - j.z;
          if (Math.abs(dx) > CROSSWALK_OUTER + v.length || Math.abs(dz) > CROSSWALK_OUTER + v.length) continue;

          const sinH = Math.sin(v.heading);
          const cosH = Math.cos(v.heading);
          const hx = Math.abs(sinH) * v.length * 0.5 + Math.abs(cosH) * v.width * 0.5;
          const hz = Math.abs(cosH) * v.length * 0.5 + Math.abs(sinH) * v.width * 0.5;
          const minX = dx - hx;
          const maxX = dx + hx;
          const minZ = dz - hz;
          const maxZ = dz + hz;

          if (maxX > -HALF_ROAD + 0.1 && minX < HALF_ROAD - 0.1 && maxZ > -HALF_ROAD + 0.1 && minZ < HALF_ROAD - 0.1) {
            inBox = true;
          }
          const overlapsZebra =
            (maxX > -HALF_ROAD && minX < HALF_ROAD && ((maxZ > CROSSWALK_INNER && minZ < CROSSWALK_OUTER) || (maxZ > -CROSSWALK_OUTER && minZ < -CROSSWALK_INNER))) ||
            (maxZ > -HALF_ROAD && minZ < HALF_ROAD && ((maxX > CROSSWALK_INNER && minX < CROSSWALK_OUTER) || (maxX > -CROSSWALK_OUTER && minX < -CROSSWALK_INNER)));
          if (overlapsZebra) {
            onZebra = true;
            // Any vehicle stopped on its ENTRY zebra crossing while its signal is RED is a strict boundary violation
            if (!v.turning && v.speed < 0.35 && v.route[v.routeIndex] === jId) {
              const vec = TRAVEL_VECTORS[v.dir];
              const alongCenter = (v.x - j.x) * vec.dx + (v.z - j.z) * vec.dz;
              const frontAlong = alongCenter + v.length * 0.5;
              if (frontAlong < 0 && getSignalForDirection(j.phase, v.approachDir) === 'RED') {
                redStopOnZebra += 1;
              }
            }
          }
        }

        if (v.speed < 0.35 && onZebra) {
          const st = (zebraStreak.get(v.id) ?? 0) + 0.05;
          zebraStreak.set(v.id, st);
          if (st > maxZebraSec) maxZebraSec = st;
        } else {
          zebraStreak.set(v.id, 0);
        }

        if (v.speed < 0.35 && inBox) {
          const st = (boxStreak.get(v.id) ?? 0) + 0.05;
          boxStreak.set(v.id, st);
          if (st > maxBoxSec) maxBoxSec = st;
        } else {
          boxStreak.set(v.id, 0);
        }
      }

      if (step % 4 === 0) {
        const list = state.vehicles;
        for (let i = 0; i < list.length; i++) {
          for (let j = i + 1; j < list.length; j++) {
            if (vehiclesOverlapOBB(list[i], list[j], 0)) overlaps += 1;
          }
        }
      }
    }

    assert.equal(overlaps, 0, `${sc.name}: expected 0 OBB overlaps, got ${overlaps}`);
    assert.equal(redStopOnZebra, 0, `${sc.name}: expected 0 vehicles stopped on entry zebra crossing at RED, got ${redStopOnZebra}`);
    assert.ok(maxZebraSec < 8.5, `${sc.name}: vehicle stopped too long on zebra crossing (${maxZebraSec.toFixed(2)}s)`);
    assert.ok(maxBoxSec < 8.5, `${sc.name}: vehicle stopped too long inside intersection center (${maxBoxSec.toFixed(2)}s)`);
  }
});

test('manual traffic density presets visibly scale real vehicle population up and gradually down without resets or overlaps', () => {
  const state = createInitialSimulationState();
  const initialSimTime = state.simTime;
  const startCount = state.vehicles.length;

  // Scale UP: NORMAL -> HIGH
  setTrafficDensity(state, 'HIGH');
  assert.equal(state.trafficDensity, 'HIGH');
  assert.ok(state.targetVehicles > startCount, 'HIGH target must exceed initial NORMAL count');
  for (let i = 0; i < 600; i++) stepSimulation(state, 0.05);
  const highCount = state.vehicles.length;
  assert.ok(highCount > startCount + 12, `HIGH must increase real vehicles (start=${startCount}, high=${highCount})`);
  assert.ok(state.simTime > initialSimTime, 'Switching density must never reset simulation clock');

  // Scale UP: HIGH -> EXTREME
  setTrafficDensity(state, 'EXTREME');
  assert.ok(state.targetVehicles > 100);
  for (let i = 0; i < 600; i++) stepSimulation(state, 0.05);
  const extremeCount = state.vehicles.length;
  assert.ok(extremeCount >= highCount + 10, `EXTREME must increase vehicles further (high=${highCount}, extreme=${extremeCount})`);

  // Scale DOWN: EXTREME -> LOW (must retire vehicles gradually at perimeter, never remove vehicles inside intersections)
  setTrafficDensity(state, 'LOW');
  const lowTarget = state.targetVehicles;
  assert.ok(lowTarget <= 48, `LOW target must be compact for 8 junctions, got ${lowTarget}`);
  let immediateCount = state.vehicles.length;
  assert.equal(immediateCount, extremeCount, 'Switching to LOW must NOT instantaneously teleport/delete vehicles');
  for (let i = 0; i < 1600; i++) {
    stepSimulation(state, 0.05);
    if (i % 8 === 0) {
      for (let a = 0; a < state.vehicles.length; a++) {
        for (let b = a + 1; b < state.vehicles.length; b++) {
          assert.equal(vehiclesOverlapOBB(state.vehicles[a], state.vehicles[b], 0), false);
        }
      }
    }
  }
  const lowCount = state.vehicles.length;
  assert.ok(lowCount < highCount - 15, `LOW must gradually drain active vehicles (extreme=${extremeCount}, low=${lowCount})`);
});

test('independent Time of Day and Weather controls update demand, speed multipliers, and stay safe across combinations', () => {
  const state = createInitialSimulationState();

  setTrafficDensity(state, 'HIGH');
  setTimeOfDay(state, 'EVENING');
  setWeather(state, 'RAIN');
  const eveRain = buildSnapshot(state);
  assert.equal(eveRain.trafficDensity, 'HIGH');
  assert.equal(eveRain.timeOfDay, 'EVENING');
  assert.equal(eveRain.weather, 'RAIN');
  assert.ok(eveRain.effectiveSpeedMult < 0.78, `Rain+Evening must slow driving speed, got ${eveRain.effectiveSpeedMult}`);

  setTimeOfDay(state, 'NIGHT');
  setWeather(state, 'CLEAR');
  const nightClear = buildSnapshot(state);
  assert.equal(nightClear.trafficDensity, 'HIGH', 'Changing Time/Weather must preserve Traffic Density');
  assert.ok(nightClear.targetVehicles < eveRain.targetVehicles, 'Night demand must be lower than Evening rush demand');
  assert.ok(nightClear.effectiveSpeedMult > eveRain.effectiveSpeedMult, 'Clear night must allow higher speed than rainy evening');

  setTrafficDensity(state, 'LOW');
  setTimeOfDay(state, 'MORNING');
  setWeather(state, 'FOG');
  const mornFog = buildSnapshot(state);
  assert.equal(mornFog.weather, 'FOG');
  assert.ok(mornFog.effectiveSpeedMult < 0.72, `Fog must substantially slow driving speed, got ${mornFog.effectiveSpeedMult}`);

  // Run combined Rain + Night + High Traffic + active 6-junction coordination
  setTrafficDensity(state, 'HIGH');
  setTimeOfDay(state, 'NIGHT');
  setWeather(state, 'RAIN');
  for (let i = 0; i < 400; i++) {
    stepSimulation(state, 0.05);
    for (const jId of JUNCTION_IDS) {
      assert.equal(hasConflictingGreen(state.junctions[jId].phase), false);
    }
  }
  let overlaps = 0;
  for (let a = 0; a < state.vehicles.length; a++) {
    for (let b = a + 1; b < state.vehicles.length; b++) {
      if (vehiclesOverlapOBB(state.vehicles[a], state.vehicles[b], 0)) overlaps += 1;
    }
  }
  assert.equal(overlaps, 0, 'Combined Rain + Night + High Traffic must produce 0 OBB overlaps');
});

test('Reset restores exact initial vehicle count without stale spatial grid leaks and Extreme Evening handles ambulance safely', () => {
  const first = createInitialSimulationState();
  const initialCount = first.vehicles.length;
  setTrafficDensity(first, 'EXTREME');
  setTimeOfDay(first, 'EVENING');
  for (let i = 0; i < 600; i++) stepSimulation(first, 0.05);
  assert.ok(first.vehicles.length >= 110, `EXTREME + EVENING must fill roads substantially, got ${first.vehicles.length}`);

  // Reset must yield exact clean initial population with no stale spatial buckets blocking spawn
  const afterReset = createInitialSimulationState();
  assert.equal(afterReset.vehicles.length, initialCount, 'Reset must restore exact initial vehicle count');
  assert.equal(afterReset.trafficDensity, 'NORMAL');
  assert.equal(afterReset.timeOfDay, 'AFTERNOON');
  assert.equal(afterReset.weather, 'CLEAR');

  // Extreme + Evening + Active Ambulance preemption must clear safely with zero overlaps/conflicts
  setTrafficDensity(afterReset, 'EXTREME');
  setTimeOfDay(afterReset, 'EVENING');
  for (let i = 0; i < 120; i++) stepSimulation(afterReset, 0.05);
  assert.equal(triggerAmbulanceEmergency(afterReset, 0), true);
  let ambCleared = false;
  let overlaps = 0;
  for (let i = 0; i < 1500; i++) {
    stepSimulation(afterReset, 0.05);
    for (const jId of JUNCTION_IDS) {
      assert.equal(hasConflictingGreen(afterReset.junctions[jId].phase), false);
    }
    if (!afterReset.ambulance) {
      ambCleared = true;
      break;
    }
    if (i % 10 === 0) {
      for (let a = 0; a < afterReset.vehicles.length; a++) {
        for (let b = a + 1; b < afterReset.vehicles.length; b++) {
          if (vehiclesOverlapOBB(afterReset.vehicles[a], afterReset.vehicles[b], 0)) overlaps += 1;
        }
      }
    }
  }
  assert.equal(overlaps, 0, 'Extreme + Evening + Ambulance must produce 0 OBB overlaps');
  assert.equal(ambCleared, true, 'Ambulance must clear corridor even during Extreme Evening peak traffic');
});

test('external mobile bridge dispatch links tripId and registered vehicleId, streams telemetry, cancels, and completes safely', () => {
  const s = createInitialSimulationState();
  const d1 = dispatchAmbulanceToHospital(s, {
    hospitalId: 'J1',
    vehicleId: 'AMB-101',
    tripId: 'TRIP-TEST-01',
    driverName: 'Unit Lead',
  });
  assert.equal(d1.ok, true);
  assert.equal(d1.vehicleId, 'AMB-101');
  assert.equal(s.ambulance?.tripId, 'TRIP-TEST-01');

  // Idempotent re-delivery of the same tripId must succeed without duplicating vehicles
  const dup = dispatchAmbulanceToHospital(s, {
    hospitalId: 'J1',
    vehicleId: 'AMB-101',
    tripId: 'TRIP-TEST-01',
  });
  assert.equal(dup.ok, true);
  assert.equal(s.vehicles.filter((v) => v.id === 'AMB-101').length, 1);

  const t0 = getAmbulanceTelemetry(s);
  assert.equal(t0.active, true);
  assert.equal(t0.tripId, 'TRIP-TEST-01');
  assert.equal(t0.vehicleId, 'AMB-101');
  assert.equal(t0.destinationHospital, 'J1');
  assert.ok(t0.corridorSignals.length >= 2);
  const startX = t0.x;

  for (let i = 0; i < 60; i++) stepSimulation(s, 0.04);
  const t1 = getAmbulanceTelemetry(s);
  assert.equal(t1.active, true);
  assert.notEqual(t1.x, startX, 'Dispatched ambulance must actually move in the simulation');

  // Cancel restores adaptive signals and clears active ambulance
  assert.equal(cancelAmbulanceEmergency(s, 'TRIP-TEST-01', 'Driver cancelled'), true);
  assert.equal(s.ambulance, null);
  assert.equal(getAmbulanceTelemetry(s).active, false);
  for (const jId of JUNCTION_IDS) {
    assert.equal(s.junctions[jId].emergencyOverride, false);
  }

  // Complete parks ambulance inside hospital bay and clears active override
  const d2 = dispatchAmbulanceToHospital(s, {
    hospitalId: 'J3',
    vehicleId: 'AMB-102',
    tripId: 'TRIP-TEST-02',
    driverName: 'Unit Two',
  });
  assert.equal(d2.ok, true);
  for (let i = 0; i < 40; i++) stepSimulation(s, 0.04);
  assert.equal(completeAmbulanceTrip(s, 'TRIP-TEST-02', 'Patient handed off'), true);
  assert.equal(s.ambulance, null);
  assert.equal(s.parkedAmbulance?.parkedAtHospital, 'J3');
  assert.equal(s.parkedAmbulance?.tripId, 'TRIP-TEST-02');

  // Re-dispatching the exact same parked unit (AMB-102) to a DIFFERENT hospital (J7) while paused
  // must clear the stale parked unit at J3, keep ID AMB-102, resume s.running, and physically move.
  s.running = false;
  const d3 = dispatchAmbulanceToHospital(s, {
    hospitalId: 'J7',
    vehicleId: 'AMB-102',
    tripId: 'TRIP-TEST-03',
    driverName: 'Unit Two',
  });
  assert.equal(d3.ok, true);
  assert.equal(d3.vehicleId, 'AMB-102', 'Re-dispatched unit must keep registered ID AMB-102');
  assert.equal(s.running, true, 'Dispatch must automatically resume a paused simulation');
  assert.equal(s.vehicles.filter((v) => v.id === 'AMB-102').length, 1, 'No duplicate AMB-102 may remain parked');
  assert.equal(s.parkedAmbulance, null);
  const t3Start = getAmbulanceTelemetry(s);
  for (let i = 0; i < 40; i++) stepSimulation(s, 0.04);
  const t3After = getAmbulanceTelemetry(s);
  assert.equal(t3After.active, true);
  assert.notEqual(t3After.x, t3Start.x, 'Re-dispatched AMB-102 must physically move toward J7');
});
