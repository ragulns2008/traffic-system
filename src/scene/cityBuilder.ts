import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  CROSSWALK_INNER,
  CROSSWALK_OUTER,
  DIRECTIONS,
  HALF_ROAD,
  INNER_LANE_OFFSET,
  JUNCTION_COORDS,
  JUNCTION_IDS,
  JUNCTION_LABELS,
  JUNCTION_X,
  JUNCTION_Z,
  LANE_DIVIDER_OFFSET,
  LOOP_TURN_X,
  LOOP_TURN_Z_NORTH,
  LOOP_TURN_Z_SOUTH,
  OUTER_LANE_OFFSET,
  OUTER_LOOP_RADIUS,
  ROAD_AXIS_X,
  ROAD_AXIS_Z,
  ROAD_WIDTH,
  ROUNDABOUT_APRON_RADIUS,
  ROUNDABOUT_JUNCTIONS,
  STOP_LINE_DIST,
  WORLD_HALF_X,
  WORLD_MAX_Z,
  WORLD_MIN_Z,
} from '../simulation/constants';
import type { Direction, JunctionId } from '../simulation/types';
import { buildFireStation } from './fireStationBuilder';
import { buildCityHospitals } from './hospitalBuilder';
import { buildCircularParks } from './parkBuilder';
import { buildTrafficPoliceOfficer, type TrafficPoliceBundle } from './policeBuilder';
import { mergeGroupMeshesByMaterial } from './meshBatcher';
import { makeJunctionSignTexture, makeRoadSignTexture, type ProceduralTextureSet } from './textures';

export interface SignalLightMeshes {
  redMeshes: THREE.Mesh[];
  yellowMeshes: THREE.Mesh[];
  greenMeshes: THREE.Mesh[];
  currentState: 'RED' | 'YELLOW' | 'GREEN';
  onRed: THREE.MeshStandardMaterial;
  offRed: THREE.MeshStandardMaterial;
  onYellow: THREE.MeshStandardMaterial;
  offYellow: THREE.MeshStandardMaterial;
  onGreen: THREE.MeshStandardMaterial;
  offGreen: THREE.MeshStandardMaterial;
}

export type CorridorRibbonKey = 'NS_1' | 'NS_2' | 'NS_3' | 'NS_4' | 'EW_N' | 'EW_S';

export interface CityBuildResult {
  signalMeshes: Record<JunctionId, Record<Direction, SignalLightMeshes>>;
  policeOfficers: Record<JunctionId, TrafficPoliceBundle>;
  junctionHitMeshes: THREE.Mesh[];
  corridorHighlightMeshes: Record<CorridorRibbonKey, THREE.MeshBasicMaterial>;
  updateParks: (timeSec: number) => void;
  updateFireStation: (timeSec: number) => void;
  setEnvironmentVisuals: (nightFactor: number, rainFactor: number, fogFactor: number) => void;
  disposables: Array<{ dispose: () => void }>;
}

const OFF_RED = new THREE.Color(0x3b1214);
const ON_RED = new THREE.Color(0xff2e2e);
const OFF_YELLOW = new THREE.Color(0x3b2f0e);
const ON_YELLOW = new THREE.Color(0xffb703);
const OFF_GREEN = new THREE.Color(0x0c331e);
const ON_GREEN = new THREE.Color(0x22c55e);

export function updateSignalLensVisual(
  lens: SignalLightMeshes,
  state: 'RED' | 'YELLOW' | 'GREEN'
) {
  if (lens.currentState === state) return;
  lens.currentState = state;
  const rMat = state === 'RED' ? lens.onRed : lens.offRed;
  const yMat = state === 'YELLOW' ? lens.onYellow : lens.offYellow;
  const gMat = state === 'GREEN' ? lens.onGreen : lens.offGreen;
  for (let i = 0; i < lens.redMeshes.length; i++) lens.redMeshes[i].material = rMat;
  for (let i = 0; i < lens.yellowMeshes.length; i++) lens.yellowMeshes[i].material = yMat;
  for (let i = 0; i < lens.greenMeshes.length; i++) lens.greenMeshes[i].material = gMat;
}

export function buildCityEnvironment(
  scene: THREE.Scene,
  textures: ProceduralTextureSet
): CityBuildResult {
  const disposables: Array<{ dispose: () => void }> = [];

  const worldSpanZ = WORLD_MAX_Z - WORLD_MIN_Z; // 208m (-104..+104)
  const worldCenterZ = (WORLD_MAX_Z + WORLD_MIN_Z) * 0.5; // 0m

  // 1. Extended daylight terrain plane (no floating diorama edges)
  const groundGeo = new THREE.PlaneGeometry(760, 560);
  const groundMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5df,
    roughness: 0.94,
    metalness: 0.0,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, -0.18, worldCenterZ);
  ground.receiveShadow = true;
  scene.add(ground);
  disposables.push(groundGeo, groundMat);

  // Subtle urban city grid base inside the 8-junction simulated district
  const districtGeo = new THREE.BoxGeometry(WORLD_HALF_X * 2 + 24, 0.16, worldSpanZ + 24);
  const districtMat = new THREE.MeshStandardMaterial({
    map: textures.sidewalkMap,
    color: 0xcbc8c0,
    roughness: 0.94,
    metalness: 0.0,
  });
  const district = new THREE.Mesh(districtGeo, districtMat);
  district.position.set(0, -0.09, worldCenterZ);
  district.receiveShadow = true;
  scene.add(district);
  disposables.push(districtGeo, districtMat);

  // 2. Non-overlapping Engineered Wider 4-Lane Asphalt Road Strips (18.6m wide, 4 NS x 2 EW)
  const asphaltMat = new THREE.MeshStandardMaterial({
    map: textures.asphaltMap,
    bumpMap: textures.asphaltBump,
    bumpScale: 0.04,
    color: 0xffffff,
    roughness: 0.86,
    metalness: 0.05,
  });
  const nsLen = worldSpanZ + 4;
  const ewLen = WORLD_HALF_X * 2 + 4;
  const nsRoadGeo = new THREE.PlaneGeometry(ROAD_WIDTH, nsLen);
  const ewRoadGeo = new THREE.PlaneGeometry(ewLen, ROAD_WIDTH);
  disposables.push(asphaltMat, nsRoadGeo, ewRoadGeo);

  const nsCenters: readonly number[] = ROAD_AXIS_X;
  const ewCenters: readonly number[] = ROAD_AXIS_Z;

  for (const x of nsCenters) {
    const r = new THREE.Mesh(nsRoadGeo, asphaltMat);
    r.rotation.x = -Math.PI / 2;
    r.position.set(x, 0.02, worldCenterZ);
    r.receiveShadow = true;
    scene.add(r);
  }
  for (const z of ewCenters) {
    const r = new THREE.Mesh(ewRoadGeo, asphaltMat);
    r.rotation.x = -Math.PI / 2;
    r.position.set(0, 0.025, z);
    r.receiveShadow = true;
    scene.add(r);
  }

  // Roundabout-style wider circular paved turning aprons on J2, J3, J6, and J7
  const apronGeo = new THREE.CircleGeometry(ROUNDABOUT_APRON_RADIUS, 32);
  apronGeo.rotateX(-Math.PI / 2);
  const apronGuideRingGeo = new THREE.RingGeometry(ROUNDABOUT_APRON_RADIUS - 0.55, ROUNDABOUT_APRON_RADIUS - 0.2, 32);
  apronGuideRingGeo.rotateX(-Math.PI / 2);
  const centerGuideRingGeo = new THREE.RingGeometry(3.4, 3.85, 28);
  centerGuideRingGeo.rotateX(-Math.PI / 2);
  const guideWhiteMat = new THREE.MeshBasicMaterial({ color: 0xf1f5f9, transparent: true, opacity: 0.65 });
  const guideYellowMat = new THREE.MeshBasicMaterial({ color: 0xf5b82e, transparent: true, opacity: 0.72 });
  disposables.push(apronGeo, apronGuideRingGeo, centerGuideRingGeo, guideWhiteMat, guideYellowMat);

  for (const rId of ROUNDABOUT_JUNCTIONS) {
    const rc = JUNCTION_COORDS[rId];
    const apron = new THREE.Mesh(apronGeo, asphaltMat);
    apron.position.set(rc.x, 0.028, rc.z);
    apron.receiveShadow = true;
    scene.add(apron);

    const outerRing = new THREE.Mesh(apronGuideRingGeo, guideWhiteMat);
    outerRing.position.set(rc.x, 0.046, rc.z);
    scene.add(outerRing);

    const innerRing = new THREE.Mesh(centerGuideRingGeo, guideYellowMat);
    innerRing.position.set(rc.x, 0.047, rc.z);
    scene.add(innerRing);
  }

  // Generous paved cul-de-sac turnaround loops at all 12 outer road ends (15.7m radius for heavy buses/lorries/fire engines!)
  const loopGeo = new THREE.CircleGeometry(OUTER_LOOP_RADIUS, 24);
  loopGeo.rotateX(-Math.PI / 2);
  const loopRingGeo = new THREE.RingGeometry(OUTER_LOOP_RADIUS - 0.9, OUTER_LOOP_RADIUS - 0.45, 24);
  loopRingGeo.rotateX(-Math.PI / 2);
  disposables.push(loopGeo, loopRingGeo);
  const loopMatrices: THREE.Matrix4[] = [];
  const tmpObj = new THREE.Object3D();
  for (const z of ewCenters) {
    for (const sx of [-1, 1]) {
      tmpObj.position.set(sx * (LOOP_TURN_X + 2.4), 0.021, z);
      tmpObj.rotation.set(0, 0, 0);
      tmpObj.scale.set(1, 1, 1);
      tmpObj.updateMatrix();
      loopMatrices.push(tmpObj.matrix.clone());
    }
  }
  for (const x of nsCenters) {
    for (const lz of [LOOP_TURN_Z_NORTH - 2.4, LOOP_TURN_Z_SOUTH + 2.4]) {
      tmpObj.position.set(x, 0.021, lz);
      tmpObj.rotation.set(0, 0, 0);
      tmpObj.scale.set(1, 1, 1);
      tmpObj.updateMatrix();
      loopMatrices.push(tmpObj.matrix.clone());
    }
  }
  const loopInst = new THREE.InstancedMesh(loopGeo, asphaltMat, loopMatrices.length);
  loopInst.receiveShadow = true;
  const loopRingInst = new THREE.InstancedMesh(loopRingGeo, guideWhiteMat, loopMatrices.length);
  loopMatrices.forEach((m, i) => {
    loopInst.setMatrixAt(i, m);
    loopRingInst.setMatrixAt(i, m);
  });
  loopInst.instanceMatrix.needsUpdate = true;
  loopRingInst.instanceMatrix.needsUpdate = true;
  loopRingInst.position.y = 0.025;
  scene.add(loopInst);
  scene.add(loopRingInst);

  // Emergency priority corridor highlight ribbons (supports ambulance red & fire engine orange)
  const makeCorridorHighlight = (w: number, h: number, x: number, z: number) => {
    const geo = new THREE.PlaneGeometry(w, h);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.048, z);
    scene.add(m);
    disposables.push(geo, mat);
    return mat;
  };
  const corridorHighlightMeshes: Record<CorridorRibbonKey, THREE.MeshBasicMaterial> = {
    NS_1: makeCorridorHighlight(ROAD_WIDTH - 1.2, nsLen, -114, worldCenterZ),
    NS_2: makeCorridorHighlight(ROAD_WIDTH - 1.2, nsLen, -38, worldCenterZ),
    NS_3: makeCorridorHighlight(ROAD_WIDTH - 1.2, nsLen, 38, worldCenterZ),
    NS_4: makeCorridorHighlight(ROAD_WIDTH - 1.2, nsLen, 114, worldCenterZ),
    EW_N: makeCorridorHighlight(ewLen, ROAD_WIDTH - 1.2, 0, -38),
    EW_S: makeCorridorHighlight(ewLen, ROAD_WIDTH - 1.2, 0, 38),
  };

  // Shared road marking & raised central median materials
  const whiteLineMat = new THREE.MeshBasicMaterial({ color: 0xf1f5f9 });
  const yellowLineMat = new THREE.MeshBasicMaterial({ color: 0xf5b82e });
  const curbMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.82 });
  const medianMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.78 });
  disposables.push(whiteLineMat, yellowLineMat, curbMat, medianMat);

  // Segments along NS and EW roads excluding intersection boxes (with wide clearance around roundabout aprons)
  const nsSegments: Array<[number, number]> = [
    [LOOP_TURN_Z_NORTH, -38 - HALF_ROAD - 2.6],
    [-38 + HALF_ROAD + 2.6, 38 - HALF_ROAD - 2.6],
    [38 + HALF_ROAD + 2.6, LOOP_TURN_Z_SOUTH],
  ];
  const ewSegments: Array<[number, number]> = [
    [-LOOP_TURN_X, -114 - HALF_ROAD - 2.6],
    [-114 + HALF_ROAD + 2.6, -38 - HALF_ROAD - 2.6],
    [-38 + HALF_ROAD + 2.6, 38 - HALF_ROAD - 2.6],
    [38 + HALF_ROAD + 2.6, 114 - HALF_ROAD - 2.6],
    [114 + HALF_ROAD + 2.6, LOOP_TURN_X],
  ];

  // Batch road medians, curbs, edge lines, yellow centerlines, and dashed lane dividers into InstancedMeshes
  const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  const unitPlaneGeo = new THREE.PlaneGeometry(1, 1);
  unitPlaneGeo.rotateX(-Math.PI / 2);
  disposables.push(unitBoxGeo, unitPlaneGeo);

  const medMats: THREE.Matrix4[] = [];
  const curbMats: THREE.Matrix4[] = [];
  const yellowMats: THREE.Matrix4[] = [];
  const whiteMats: THREE.Matrix4[] = [];

  const pushBox = (arr: THREE.Matrix4[], x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
    tmpObj.position.set(x, y, z);
    tmpObj.rotation.set(0, 0, 0);
    tmpObj.scale.set(sx, sy, sz);
    tmpObj.updateMatrix();
    arr.push(tmpObj.matrix.clone());
  };
  const pushFlat = (arr: THREE.Matrix4[], x: number, y: number, z: number, sx: number, sz: number) => {
    tmpObj.position.set(x, y, z);
    tmpObj.rotation.set(0, 0, 0);
    tmpObj.scale.set(sx, 1, sz);
    tmpObj.updateMatrix();
    arr.push(tmpObj.matrix.clone());
  };

  for (const x of nsCenters) {
    for (const [z0, z1] of nsSegments) {
      const len = z1 - z0;
      const cz = (z0 + z1) / 2;
      pushBox(medMats, x, 0.08, cz, 0.44, 0.12, Math.max(1, len - 2.0));
      for (const dyOff of [-0.32, 0.32]) pushFlat(yellowMats, x + dyOff, 0.055, cz, 0.11, len);
      for (const ld of [-LANE_DIVIDER_OFFSET, LANE_DIVIDER_OFFSET]) {
        for (let z = z0 + 1.8; z < z1 - 1.5; z += 4.6) {
          pushFlat(whiteMats, x + ld, 0.055, z, 0.11, 2.2);
        }
      }
      for (const sx of [-HALF_ROAD + 0.32, HALF_ROAD - 0.32]) pushFlat(whiteMats, x + sx, 0.055, cz, 0.13, len);
      for (const cx of [-HALF_ROAD - 0.42, HALF_ROAD + 0.42]) pushBox(curbMats, x + cx, 0.05, cz, 0.84, 0.14, len);
    }
  }

  for (const z of ewCenters) {
    for (const [x0, x1] of ewSegments) {
      const len = x1 - x0;
      const cx = (x0 + x1) / 2;
      pushBox(medMats, cx, 0.08, z, Math.max(1, len - 2.0), 0.12, 0.44);
      for (const dyOff of [-0.32, 0.32]) pushFlat(yellowMats, cx, 0.056, z + dyOff, len, 0.11);
      for (const ld of [-LANE_DIVIDER_OFFSET, LANE_DIVIDER_OFFSET]) {
        for (let x = x0 + 1.8; x < x1 - 1.5; x += 4.6) {
          pushFlat(whiteMats, x, 0.056, z + ld, 2.2, 0.11);
        }
      }
      for (const sz of [-HALF_ROAD + 0.32, HALF_ROAD - 0.32]) pushFlat(whiteMats, cx, 0.056, z + sz, len, 0.13);
      for (const cz of [-HALF_ROAD - 0.42, HALF_ROAD + 0.42]) pushBox(curbMats, cx, 0.05, z + cz, len, 0.14, 0.84);
    }
  }

  const addInstanced = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], recv = false) => {
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    im.receiveShadow = recv;
    list.forEach((m, i) => im.setMatrixAt(i, m));
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    scene.add(im);
    return im;
  };
  addInstanced(unitBoxGeo, medianMat, medMats, true);
  addInstanced(unitBoxGeo, curbMat, curbMats, true);
  addInstanced(unitPlaneGeo, yellowLineMat, yellowMats, false);

  // 3. Crosswalks, stop lines, dual lane arrows, signal poles & signage for ALL 8 junctions
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.42, metalness: 0.72 });
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.48, metalness: 0.35 });
  const arrowSLMat = new THREE.MeshBasicMaterial({ map: textures.arrowStraightLeft, transparent: true, depthWrite: false });
  const arrowSRMat = new THREE.MeshBasicMaterial({ map: textures.arrowStraightRight, transparent: true, depthWrite: false });
  const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
  disposables.push(poleMat, housingMat, arrowSLMat, arrowSRMat, hitMat);

  const signalMeshes = {} as Record<JunctionId, Record<Direction, SignalLightMeshes>>;
  const policeOfficers = {} as Record<JunctionId, TrafficPoliceBundle>;
  const junctionHitMeshes: THREE.Mesh[] = [];
  const staticCityGroup = new THREE.Group();
  const dynamicLensExclude = new Set<THREE.Object3D>();
  scene.add(staticCityGroup);

  const stopSignTex = makeRoadSignTexture('STOP');
  const speedSignTex = makeRoadSignTexture('SPEED');
  const busSignTex = makeRoadSignTexture('BUS');
  const stopSignMat = new THREE.MeshBasicMaterial({ map: stopSignTex, transparent: true, side: THREE.DoubleSide });
  const speedSignMat = new THREE.MeshBasicMaterial({ map: speedSignTex, transparent: true, side: THREE.DoubleSide });
  const busSignMat = new THREE.MeshBasicMaterial({ map: busSignTex, transparent: true, side: THREE.DoubleSide });
  const signPostGeo = new THREE.CylinderGeometry(0.045, 0.055, 2.75, 6);
  const signPlateGeo = new THREE.PlaneGeometry(0.95, 0.95);
  const curbBlackMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8 });
  const curbYellowMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.72 });
  disposables.push(
    stopSignTex, speedSignTex, busSignTex, stopSignMat, speedSignMat, busSignMat,
    signPostGeo, signPlateGeo, curbBlackMat, curbYellowMat
  );

  // Shared geometries & 6 shared ON/OFF materials across ALL 48 signal poles (eliminates 432 geos + 144 mats)
  const arrowGeoShared = new THREE.PlaneGeometry(1.6, 3.2);
  const sigBaseGeo = new THREE.CylinderGeometry(0.24, 0.3, 0.4, 8);
  const sigPostGeo = new THREE.CylinderGeometry(0.11, 0.14, 5.5, 10);
  const sigArmGeo = new THREE.BoxGeometry(4.4, 0.14, 0.14);
  const sigHeadGeo = new THREE.BoxGeometry(0.56, 1.48, 0.42);
  const sigPostHeadGeo = new THREE.BoxGeometry(0.42, 1.15, 0.32);
  const sigLensGeo = new THREE.CircleGeometry(0.16, 14);
  const sigPedLensGeo = new THREE.CircleGeometry(0.12, 10);
  const makeLensPairGeo = (mainY: number, repeatY: number) => {
    const a = sigLensGeo.clone();
    a.translate(-3.7, mainY, 0.34);
    const b = sigPedLensGeo.clone();
    b.translate(0, repeatY, 0.41);
    const merged = mergeGeometries([a, b], false);
    a.dispose();
    b.dispose();
    if (!merged) throw new Error('Failed to merge signal lens pair');
    merged.computeBoundingSphere();
    return merged;
  };
  const sigRedPairGeo = makeLensPairGeo(5.46, 3.4);
  const sigYellowPairGeo = makeLensPairGeo(5.0, 3.05);
  const sigGreenPairGeo = makeLensPairGeo(4.54, 2.7);
  const sigOnRedMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: ON_RED, emissiveIntensity: 2.4, roughness: 0.2 });
  const sigOffRedMat = new THREE.MeshStandardMaterial({ color: 0x5c2023, emissive: OFF_RED, emissiveIntensity: 0.15, roughness: 0.2 });
  const sigOnYellowMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: ON_YELLOW, emissiveIntensity: 2.3, roughness: 0.2 });
  const sigOffYellowMat = new THREE.MeshStandardMaterial({ color: 0x5c4717, emissive: OFF_YELLOW, emissiveIntensity: 0.15, roughness: 0.2 });
  const sigOnGreenMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: ON_GREEN, emissiveIntensity: 2.3, roughness: 0.2 });
  const sigOffGreenMat = new THREE.MeshStandardMaterial({ color: 0x184d31, emissive: OFF_GREEN, emissiveIntensity: 0.15, roughness: 0.2 });
  disposables.push(
    arrowGeoShared, sigBaseGeo, sigPostGeo, sigArmGeo, sigHeadGeo, sigPostHeadGeo, sigLensGeo, sigPedLensGeo,
    sigRedPairGeo, sigYellowPairGeo, sigGreenPairGeo,
    sigOnRedMat, sigOffRedMat, sigOnYellowMat, sigOffYellowMat, sigOnGreenMat, sigOffGreenMat
  );

  const safetyYellowMats: THREE.Matrix4[] = [];
  const safetyBlackMats: THREE.Matrix4[] = [];

  for (const id of JUNCTION_IDS) {
    const { x: jx, z: jz } = JUNCTION_COORDS[id];
    signalMeshes[id] = {} as Record<Direction, SignalLightMeshes>;

    const hitGeo = new THREE.CylinderGeometry(10.0, 10.0, 1.5, 10);
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    hitMesh.position.set(jx, 0.75, jz);
    hitMesh.userData.junctionId = id;
    scene.add(hitMesh);
    junctionHitMeshes.push(hitMesh);
    disposables.push(hitGeo);

    // Pedestrian crosswalk stripes (batched into InstancedMesh whiteMats!)
    const stripeCount = 13;
    const stripeLen = CROSSWALK_OUTER - CROSSWALK_INNER;
    const stripeCenter = (CROSSWALK_INNER + CROSSWALK_OUTER) / 2;
    for (let i = 0; i < stripeCount; i++) {
      const offset = -7.8 + i * 1.3;
      for (const s of [-1, 1]) {
        pushFlat(whiteMats, jx + offset, 0.058, jz + s * stripeCenter, 0.68, stripeLen);
        pushFlat(whiteMats, jx + s * stripeCenter, 0.058, jz + offset, stripeLen, 0.68);
      }
    }

    // Stop lines covering both approaching lanes + dual painted arrows (Inner: S+L, Outer: S+R)
    const halfSpan = HALF_ROAD - 0.55;
    const arrowDist = STOP_LINE_DIST + 4.8;
    const approaches: Array<{
      sx: number; sz: number; horiz: boolean;
      innerX: number; innerZ: number; outerX: number; outerZ: number; arrowRot: number;
    }> = [
      {
        sx: jx + halfSpan * 0.5 + 0.25, sz: jz + STOP_LINE_DIST, horiz: false,
        innerX: jx + INNER_LANE_OFFSET, innerZ: jz + arrowDist,
        outerX: jx + OUTER_LANE_OFFSET, outerZ: jz + arrowDist,
        arrowRot: 0,
      },
      {
        sx: jx - halfSpan * 0.5 - 0.25, sz: jz - STOP_LINE_DIST, horiz: false,
        innerX: jx - INNER_LANE_OFFSET, innerZ: jz - arrowDist,
        outerX: jx - OUTER_LANE_OFFSET, outerZ: jz - arrowDist,
        arrowRot: Math.PI,
      },
      {
        sx: jx - STOP_LINE_DIST, sz: jz + halfSpan * 0.5 + 0.25, horiz: true,
        innerX: jx - arrowDist, innerZ: jz + INNER_LANE_OFFSET,
        outerX: jx - arrowDist, outerZ: jz + OUTER_LANE_OFFSET,
        arrowRot: -Math.PI / 2,
      },
      {
        sx: jx + STOP_LINE_DIST, sz: jz - halfSpan * 0.5 - 0.25, horiz: true,
        innerX: jx + arrowDist, innerZ: jz - INNER_LANE_OFFSET,
        outerX: jx + arrowDist, outerZ: jz - OUTER_LANE_OFFSET,
        arrowRot: Math.PI / 2,
      },
    ];

    for (const a of approaches) {
      pushFlat(whiteMats, a.sx, 0.06, a.sz, a.horiz ? 0.42 : halfSpan, a.horiz ? halfSpan : 0.42);

      const inArrow = new THREE.Mesh(arrowGeoShared, arrowSLMat);
      inArrow.rotation.x = -Math.PI / 2;
      inArrow.rotation.z = a.arrowRot;
      inArrow.position.set(a.innerX, 0.061, a.innerZ);
      staticCityGroup.add(inArrow);

      const outArrow = new THREE.Mesh(arrowGeoShared, arrowSRMat);
      outArrow.rotation.x = -Math.PI / 2;
      outArrow.rotation.z = a.arrowRot;
      outArrow.position.set(a.outerX, 0.061, a.outerZ);
      staticCityGroup.add(outArrow);
    }

    // 4 traffic signal mast-arm poles positioned cleanly on wider junction corners (shared geos & mats)
    const poleDefs: Array<{ dir: Direction; px: number; pz: number; rotY: number }> = [
      { dir: 'N', px: jx - HALF_ROAD - 1.35, pz: jz + HALF_ROAD + 1.35, rotY: Math.PI },
      { dir: 'S', px: jx + HALF_ROAD + 1.35, pz: jz - HALF_ROAD - 1.35, rotY: 0 },
      { dir: 'E', px: jx - HALF_ROAD - 1.35, pz: jz - HALF_ROAD - 1.35, rotY: Math.PI / 2 },
      { dir: 'W', px: jx + HALF_ROAD + 1.35, pz: jz + HALF_ROAD + 1.35, rotY: -Math.PI / 2 },
    ];

    for (const p of poleDefs) {
      const pg = new THREE.Group();
      pg.position.set(p.px, 0, p.pz);
      pg.rotation.y = p.rotY;

      const base = new THREE.Mesh(sigBaseGeo, poleMat);
      base.position.y = 0.2;
      pg.add(base);
      const post = new THREE.Mesh(sigPostGeo, poleMat);
      post.position.y = 2.75;
      pg.add(post);

      const arm = new THREE.Mesh(sigArmGeo, poleMat);
      arm.position.set(-2.1, 5.25, 0);
      pg.add(arm);

      const head = new THREE.Mesh(sigHeadGeo, housingMat);
      head.position.set(-3.7, 5.0, 0.12);
      pg.add(head);

      // Post-mounted eye-level repeat head (merged with main lenses to halve lens draw calls)
      const postHead = new THREE.Mesh(sigPostHeadGeo, housingMat);
      postHead.position.set(0, 3.05, 0.24);
      pg.add(postHead);

      const rLens = new THREE.Mesh(sigRedPairGeo, sigOffRedMat);
      const yLens = new THREE.Mesh(sigYellowPairGeo, sigOffYellowMat);
      const gLens = new THREE.Mesh(sigGreenPairGeo, sigOffGreenMat);
      pg.add(rLens, yLens, gLens);

      dynamicLensExclude.add(rLens);
      dynamicLensExclude.add(yLens);
      dynamicLensExclude.add(gLens);

      staticCityGroup.add(pg);
      signalMeshes[id][p.dir] = {
        redMeshes: [rLens],
        yellowMeshes: [yLens],
        greenMeshes: [gLens],
        currentState: 'GREEN', // force initial updateSignalLensVisual(..., 'RED') to apply
        onRed: sigOnRedMat,
        offRed: sigOffRedMat,
        onYellow: sigOnYellowMat,
        offYellow: sigOffYellowMat,
        onGreen: sigOnGreenMat,
        offGreen: sigOffGreenMat,
      };
    }

    // Crisp corner junction identification plaque with exact junction name
    const signTex = makeJunctionSignTexture(id, JUNCTION_LABELS[id]);
    disposables.push(signTex);
    const signMat = new THREE.SpriteMaterial({ map: signTex, depthTest: true });
    const sign = new THREE.Sprite(signMat);
    sign.position.set(jx - HALF_ROAD - 4.2, 10.6, jz - HALF_ROAD - 4.2);
    sign.scale.set(13.2, 2.35, 1);
    scene.add(sign);
    disposables.push(signMat);

    // Yellow/black striped corner safety curbs framing each junction approach (batched into InstancedMesh!)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        for (let k = 0; k < 3; k++) {
          const target = k % 2 === 0 ? safetyYellowMats : safetyBlackMats;
          pushBox(target, jx + sx * (HALF_ROAD + 0.42), 0.1, jz + sz * (HALF_ROAD + 1.1 + k * 0.98), 0.75, 0.22, 0.95);
          pushBox(target, jx + sx * (HALF_ROAD + 1.1 + k * 0.98), 0.1, jz + sz * (HALF_ROAD + 0.42), 0.95, 0.22, 0.75);
        }
      }
    }

    // Articulated Indian Traffic Police Officer standing safely on striped corner podium
    const officerSideX = id === 'J4' || id === 'J8' ? -1 : 1;
    const ox = jx + officerSideX * (HALF_ROAD + 4.4);
    const oz = jz - (HALF_ROAD + 4.1);
    const facing = Math.atan2(jx - ox, jz - oz);
    const officer = buildTrafficPoliceOfficer(ox, oz, facing);
    scene.add(officer.group);
    policeOfficers[id] = officer;
    disposables.push(...officer.disposables);

    // Roadside Indian STOP & Speed 40 traffic signs on approaches
    const addSign = (sx: number, sz: number, mat: THREE.MeshBasicMaterial, rotY: number) => {
      const p = new THREE.Mesh(signPostGeo, poleMat);
      p.position.set(sx, 1.38, sz);
      staticCityGroup.add(p);
      const plate = new THREE.Mesh(signPlateGeo, mat);
      plate.position.set(sx, 2.75, sz);
      plate.rotation.y = rotY;
      staticCityGroup.add(plate);
    };
    addSign(jx + HALF_ROAD + 1.9, jz + STOP_LINE_DIST + 2.8, stopSignMat, 0);
    addSign(jx - HALF_ROAD - 1.9, jz - STOP_LINE_DIST - 2.8, speedSignMat, Math.PI);
  }

  // Commit ALL batched white road markings (dashes + shoulders + crosswalks + stop lines) & corner safety curbs
  addInstanced(unitPlaneGeo, whiteLineMat, whiteMats, false);
  addInstanced(unitBoxGeo, curbYellowMat, safetyYellowMats, false);
  addInstanced(unitBoxGeo, curbBlackMat, safetyBlackMats, false);

  // 4. Four Realistic Hospitals at J1, J3, J5, and J7 (with AMBULANCE ENTRY gates & parking bays)
  const hospitals = buildCityHospitals(scene, textures);
  disposables.push(...hospitals.disposables);

  // 4a. Central Fire Station HQ at J8 (+76, +67) facing North toward South Corridor road
  const fireStation = buildFireStation(scene, textures);
  disposables.push(...fireStation.disposables);

  // 4b. Realistic Circular Landscaped Parks in the free Center (0, 0) & East (76, 0) inner blocks
  const parks = buildCircularParks(scene, textures);
  disposables.push(...parks.disposables);

  // 5. Realistic Indian Urban Buildings (cream, beige, grey, soft brown, muted blue — shops, balconies, rooftops)
  const trimCreams = [
    new THREE.MeshStandardMaterial({ color: 0xbfae93, roughness: 0.85 }),
    new THREE.MeshStandardMaterial({ color: 0x717d8a, roughness: 0.78 }),
    new THREE.MeshStandardMaterial({ color: 0x9c7b60, roughness: 0.86 }),
    new THREE.MeshStandardMaterial({ color: 0x87929c, roughness: 0.8 }),
    new THREE.MeshStandardMaterial({ color: 0x8d6349, roughness: 0.85 }),
  ];
  const roofFloorMat = new THREE.MeshStandardMaterial({ color: 0x7b8085, roughness: 0.92 });
  const waterTankMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.48, metalness: 0.1 });
  const solarMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.22, metalness: 0.65 });
  const acUnitMat = new THREE.MeshStandardMaterial({ color: 0xc4c9cf, roughness: 0.6, metalness: 0.35 });
  const shopfrontMat = new THREE.MeshStandardMaterial({ map: textures.shopfrontMap, roughness: 0.62, metalness: 0.08 });
  const facadeMats = [
    new THREE.MeshStandardMaterial({ map: textures.windowFacadeLight, roughness: 0.62, metalness: 0.08 }),
    new THREE.MeshStandardMaterial({ map: textures.windowFacadeDark, roughness: 0.34, metalness: 0.32 }),
    new THREE.MeshStandardMaterial({ map: textures.windowFacadeWarm, roughness: 0.68, metalness: 0.06 }),
    new THREE.MeshStandardMaterial({ map: textures.windowFacadeGrey, roughness: 0.56, metalness: 0.14 }),
    new THREE.MeshStandardMaterial({ map: textures.windowFacadeBrown, roughness: 0.72, metalness: 0.06 }),
  ];
  const awningColors = [0xb91c1c, 0x1d4ed8, 0x15803d, 0xb45309, 0x7c2d12];
  const awningMats = awningColors.map(
    (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 })
  );
  disposables.push(
    ...trimCreams,
    roofFloorMat,
    waterTankMat,
    solarMat,
    acUnitMat,
    shopfrontMat,
    ...facadeMats,
    ...awningMats
  );

  // Shared rooftop water tank geometry + unitBoxGeo reuse saves ~160 duplicate building geometries
  const waterTankGeo = new THREE.CylinderGeometry(0.62, 0.62, 1.35, 10);
  disposables.push(waterTankGeo);

  const addUnitBox = (
    parent: THREE.Group,
    mat: THREE.Material,
    sx: number,
    sy: number,
    sz: number,
    px: number,
    py: number,
    pz: number,
    castShadow = false,
    receiveShadow = false
  ) => {
    const m = new THREE.Mesh(unitBoxGeo, mat);
    m.scale.set(sx, sy, sz);
    m.position.set(px, py, pz);
    if (castShadow) m.castShadow = true;
    if (receiveShadow) m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  const addDetailedBuilding = (
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    styleIdx: number,
    withShops = true
  ) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const idx = styleIdx % facadeMats.length;
    const trimMat = trimCreams[idx];

    // Raised plinth step
    addUnitBox(g, roofFloorMat, w + 1.8, 0.38, d + 1.8, 0, 0.19, 0, false, true);

    // Ground-floor commercial podium with Indian shopfront signs & doors
    const podH = 3.2;
    addUnitBox(g, withShops ? shopfrontMat : trimMat, w + 0.9, podH, d + 0.9, 0, 0.38 + podH / 2, 0, true, true);

    // Angled 3D fabric awnings along front and back faces (no tiny shadow casters)
    if (withShops) {
      const awningMat = awningMats[idx];
      for (const sz of [-1, 1]) {
        const awn = addUnitBox(g, awningMat, w + 0.7, 0.14, 1.1, 0, 2.72, sz * (d * 0.5 + 0.78));
        awn.rotation.x = sz * 0.28;
      }
    }

    // Main mid/upper tower with realistic plastered facade + recessed glass texture
    const towerH = Math.max(5.5, h - podH - 0.38);
    addUnitBox(g, facadeMats[idx], w, towerH, d, 0, 0.38 + podH + towerH / 2, 0, true, true);

    // Protruding 3D horizontal chajja / balcony ledges every ~4m
    const ledgeCount = Math.max(1, Math.floor(towerH / 4.2));
    for (let i = 1; i <= ledgeCount; i++) {
      const ly = 0.38 + podH + i * (towerH / (ledgeCount + 1));
      addUnitBox(g, trimMat, w + 0.55, 0.24, d + 0.55, 0, ly, 0);
    }

    // Detailed Indian rooftop: raised parapet rim, stair mumty, Sintex water tanks, AC unit & solar panels
    const roofY = h;
    addUnitBox(g, roofFloorMat, w + 0.4, 0.35, d + 0.4, 0, roofY + 0.15, 0);

    const wallH = 0.85;
    const wallThick = 0.35;
    for (const sz of [-1, 1]) {
      addUnitBox(g, trimMat, w + 0.4, wallH, wallThick, 0, roofY + 0.35 + wallH / 2, sz * (d * 0.5 + 0.02));
    }
    for (const sx of [-1, 1]) {
      addUnitBox(g, trimMat, wallThick, wallH, d + 0.4, sx * (w * 0.5 + 0.02), roofY + 0.35 + wallH / 2, 0);
    }

    // Staircase headroom (mumty)
    addUnitBox(g, trimMat, w * 0.3, 2.3, d * 0.3, -w * 0.2, roofY + 1.45, -d * 0.18, true, false);

    // Rooftop black Sintex-style water tanks (shared geometry, no redundant shadow cast)
    for (let t = 0; t < 2; t++) {
      const tank = new THREE.Mesh(waterTankGeo, waterTankMat);
      tank.position.set(w * 0.2 + t * 1.5, roofY + 1.0, -d * 0.22);
      g.add(tank);
    }

    // Angled solar panel rack + AC condenser boxes
    const solar = addUnitBox(g, solarMat, w * 0.34, 0.12, 2.4, w * 0.16, roofY + 1.15, d * 0.2);
    solar.rotation.x = 0.24;
    addUnitBox(g, acUnitMat, 1.4, 0.9, 0.95, -w * 0.22, roofY + 0.8, d * 0.22);

    staticCityGroup.add(g);
  };

  // Outer perimeter blocks around the 4x2 grid (leaving J1/J3/J5/J7 Hospitals, J8 Fire Station & both Parks 100% clear!)
  // North outer row (z = -68) — (0, -67) reserved for J3 Hospital
  addDetailedBuilding(-148, -68, 22, 18, 21, 0, true);
  addDetailedBuilding(-76, -68, 28, 18, 24, 2, true);
  addDetailedBuilding(76, -68, 28, 18, 22, 3, true);
  addDetailedBuilding(148, -68, 22, 18, 26, 1, false);

  // West & East outer wings (z = 0)
  addDetailedBuilding(-148, 0, 22, 26, 19, 4, true);
  addDetailedBuilding(148, 0, 22, 26, 22, 1, false);

  // South outer row (z = +68) — (-76, +67) J5 Hospital, (0, +67) J7 Hospital, (+76, +67) J8 Fire Station
  addDetailedBuilding(-148, 68, 22, 18, 20, 3, true);
  addDetailedBuilding(148, 68, 22, 18, 19, 0, true);

  // Compact Indian bus stop shelters along major avenues (outside curb, never blocking lanes)
  const shelterCanopyMat = new THREE.MeshStandardMaterial({ color: 0x1e40af, roughness: 0.45, metalness: 0.35 });
  const shelterGlassMat = new THREE.MeshStandardMaterial({
    color: 0x93c5fd,
    transparent: true,
    opacity: 0.45,
    roughness: 0.15,
  });
  const benchMat = new THREE.MeshStandardMaterial({ color: 0x78553a, roughness: 0.85 });
  disposables.push(shelterCanopyMat, shelterGlassMat, benchMat);

  // Shared bus stop shelter geometries across all 11 shelters
  const busPadGeo = new THREE.BoxGeometry(5.6, 0.18, 2.4);
  const busPostGeo = new THREE.CylinderGeometry(0.08, 0.09, 2.8, 8);
  const busRoofGeo = new THREE.BoxGeometry(5.4, 0.18, 2.3);
  const busGlassGeo = new THREE.BoxGeometry(4.8, 1.75, 0.08);
  const busBenchGeo = new THREE.BoxGeometry(3.4, 0.14, 0.55);
  disposables.push(busPadGeo, busPostGeo, busRoofGeo, busGlassGeo, busBenchGeo);

  const addBusStop = (bx: number, bz: number, rotY: number) => {
    const bg = new THREE.Group();
    bg.position.set(bx, 0, bz);
    bg.rotation.y = rotY;
    // Concrete bay floor
    const pad = new THREE.Mesh(busPadGeo, roofFloorMat);
    pad.position.y = 0.09;
    bg.add(pad);
    // Support posts
    for (const sx of [-2.4, 2.4]) {
      const post = new THREE.Mesh(busPostGeo, poleMat);
      post.position.set(sx, 1.4, -0.85);
      bg.add(post);
    }
    // Curved/angled blue shelter canopy
    const roof = new THREE.Mesh(busRoofGeo, shelterCanopyMat);
    roof.position.set(0, 2.82, 0);
    roof.rotation.x = -0.06;
    roof.castShadow = true;
    bg.add(roof);
    // Back glass panel & wooden waiting bench
    const glass = new THREE.Mesh(busGlassGeo, shelterGlassMat);
    glass.position.set(0, 1.45, -0.85);
    bg.add(glass);
    const bench = new THREE.Mesh(busBenchGeo, benchMat);
    bench.position.set(0, 0.65, -0.35);
    bg.add(bench);
    // Blue BUS STOP sign post at shelter end
    const sp = new THREE.Mesh(signPostGeo, poleMat);
    sp.position.set(3.15, 1.38, 0.25);
    bg.add(sp);
    const plate = new THREE.Mesh(signPlateGeo, busSignMat);
    plate.position.set(3.15, 2.75, 0.25);
    bg.add(plate);
    staticCityGroup.add(bg);
  };

  addBusStop(-76, -38 - HALF_ROAD - 2.6, 0);
  addBusStop(76, -38 - HALF_ROAD - 2.6, 0);
  addBusStop(0, 38 - HALF_ROAD - 2.6, 0);
  addBusStop(-114 - HALF_ROAD - 2.6, 0, Math.PI / 2);
  addBusStop(-38 + HALF_ROAD + 2.6, 0, -Math.PI / 2);
  addBusStop(38 + HALF_ROAD + 2.6, 0, -Math.PI / 2);
  addBusStop(114 + HALF_ROAD + 2.6, 0, -Math.PI / 2);
  addBusStop(-142, 38 + HALF_ROAD + 2.6, Math.PI);
  addBusStop(142, 38 + HALF_ROAD + 2.6, Math.PI);

  // 6. Realistic Instanced Indian Roadside Trees (Neem / Rain Tree / Peepal inspired)
  interface TreeSpot {
    x: number;
    z: number;
    roadside: boolean;
  }
  const treeSpots: TreeSpot[] = [];
  for (const [px, pz] of [[0, 0], [76, 0]] as Array<[number, number]>) {
    const parkOffsets: Array<[number, number]> = [
      [-11.2, -11.0], [-8.2, -11.5], [-11.5, -8.1],
      [11.0, -11.2], [8.3, -11.5], [11.5, -8.2],
      [-11.0, 11.2], [-8.2, 11.5], [-11.5, 8.2],
      [11.2, 11.0], [8.1, 11.5], [11.5, 8.0],
    ];
    for (const [ox, oz] of parkOffsets) {
      treeSpots.push({ x: px + ox, z: pz + oz, roadside: false });
    }
  }
  // Roadside avenue trees tucked cleanly inside wide sidewalk zones across 4x2 grid (zero road/hospital overlap)
  const roadsideCoords: Array<[number, number]> = [
    [-92, 16], [-76, 18], [-60, 16],
    [-128, -56], [-94, -56], [-56, -56], [56, -56], [94, -56], [128, -56],
    [-128, 56], [-56, 56], [56, 56], [128, 56],
    [-130, -16], [-130, 16], [130, -16], [130, 16],
    [-22, -18], [22, -18], [-22, 18], [22, 18],
    [56, -18], [96, -18], [56, 18], [96, 18],
  ];
  for (const [rx, rz] of roadsideCoords) {
    treeSpots.push({ x: rx, z: rz, roadside: true });
  }

  // Deterministic pseudo-random helper for natural variety across trees
  let tSeed = 9173;
  const tRand = () => {
    tSeed = (tSeed * 16807) % 2147483647;
    return (tSeed - 1) / 2147483646;
  };

  // Sculpted organic tapered trunk with subtle root flare & gentle curve
  const trunkGeo = new THREE.CylinderGeometry(0.13, 0.34, 3.0, 8, 5);
  {
    const pos = trunkGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i); // -1.5..+1.5
      const t = (y + 1.5) / 3.0; // 0 (base) -> 1 (fork)
      const rootFlare = t < 0.25 ? 1 + (0.25 - t) * 1.15 : 1.0;
      const bendX = Math.sin(t * Math.PI) * 0.14;
      const bendZ = Math.sin(t * Math.PI * 1.2) * 0.08;
      pos.setX(i, pos.getX(i) * rootFlare + bendX);
      pos.setZ(i, pos.getZ(i) * rootFlare + bendZ);
    }
    trunkGeo.computeVertexNormals();
  }

  // Primary angled branch geometry (pivoted at base for easy branching out from trunk fork)
  const branchGeo = new THREE.CylinderGeometry(0.055, 0.135, 2.25, 6, 3);
  branchGeo.translate(0, 1.125, 0);

  // Curved botanical foliage spray card (slightly arched dome shape so leaves read lush from all angles)
  const sprayGeo = new THREE.PlaneGeometry(2.75, 2.35, 3, 2);
  {
    const pos = sprayGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const droop = -(x * x * 0.14 + y * y * 0.12);
      pos.setZ(i, droop);
    }
    sprayGeo.computeVertexNormals();
  }

  // Soil tree pit disc for roadside sidewalk trees
  const pitGeo = new THREE.CylinderGeometry(1.05, 1.12, 0.07, 10);
  const pitMat = new THREE.MeshStandardMaterial({ color: 0x5c4c3c, roughness: 0.98 });

  const trunkMat = new THREE.MeshStandardMaterial({
    map: textures.barkMap,
    color: 0xffffff,
    roughness: 0.95,
    metalness: 0.0,
  });
  const canopyMat = new THREE.MeshStandardMaterial({
    map: textures.leafClusterMap,
    alphaTest: 0.30,
    side: THREE.DoubleSide,
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.0,
  });
  disposables.push(trunkGeo, branchGeo, sprayGeo, pitGeo, pitMat, trunkMat, canopyMat);

  const BRANCHES_PER_TREE = 4;
  const SPRAYS_PER_TREE = 22;
  const treeCount = treeSpots.length;
  const roadsideCount = treeSpots.filter((t) => t.roadside).length;

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
  const branches = new THREE.InstancedMesh(branchGeo, trunkMat, treeCount * BRANCHES_PER_TREE);
  const canopies = new THREE.InstancedMesh(sprayGeo, canopyMat, treeCount * SPRAYS_PER_TREE);
  const pits = new THREE.InstancedMesh(pitGeo, pitMat, roadsideCount);

  trunks.castShadow = true;
  trunks.receiveShadow = true;
  branches.castShadow = true;
  canopies.castShadow = true;
  canopies.receiveShadow = true;
  pits.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const cColor = new THREE.Color();
  // Realistic Indian roadside foliage palette (deep neem, rain-tree green, warm olive, sunlit peepal)
  const speciesPalettes: number[][] = [
    [0x3c5d30, 0x486d37, 0x567b41, 0x324f28], // Deep Neem
    [0x476634, 0x55773c, 0x628546, 0x3d582c], // Rain Tree olive-green
    [0x4c7138, 0x5c8243, 0x698f4d, 0x3f5e2e], // Peepal fresh green
    [0x506739, 0x5f7742, 0x6c844b, 0x425730], // Warm dry-season green
  ];

  let branchIdx = 0;
  let sprayIdx = 0;
  let pitIdx = 0;

  treeSpots.forEach((spot, idx) => {
    const speciesIdx = idx % speciesPalettes.length;
    const baseScale = (speciesIdx === 1 ? 0.94 : 0.84) + tRand() * 0.42; // Varied natural heights (5.1m–8.2m)
    const spreadFactor = (speciesIdx === 1 ? 1.12 : speciesIdx === 0 ? 0.9 : 0.98) + tRand() * 0.24; // Umbrella vs taller Neem
    const yaw = tRand() * Math.PI * 2;
    const leanX = (tRand() - 0.5) * 0.1;
    const leanZ = (tRand() - 0.5) * 0.1;
    const trunkH = 3.0 * baseScale;
    const palette = speciesPalettes[speciesIdx];

    // Tree pit under roadside sidewalk trees
    if (spot.roadside) {
      dummy.position.set(spot.x, 0.03, spot.z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(0.95 + tRand() * 0.2, 1, 0.95 + tRand() * 0.2);
      dummy.updateMatrix();
      pits.setMatrixAt(pitIdx++, dummy.matrix);
    }

    // Tapered organic trunk
    dummy.position.set(spot.x, trunkH * 0.5 - 0.05, spot.z);
    dummy.rotation.set(leanX, yaw, leanZ);
    dummy.scale.set(baseScale * 0.95, baseScale, baseScale * 0.95);
    dummy.updateMatrix();
    trunks.setMatrixAt(idx, dummy.matrix);

    // 4 spreading asymmetric primary branches radiating from the upper trunk fork
    const branchTips: Array<[number, number, number]> = [];
    for (let b = 0; b < BRANCHES_PER_TREE; b++) {
      const bYaw = yaw + (b * Math.PI * 2) / BRANCHES_PER_TREE + (tRand() - 0.5) * 0.55;
      const tilt = 0.52 + tRand() * 0.34;
      const bLen = (1.65 + tRand() * 0.7) * baseScale * spreadFactor;
      const forkY = trunkH * (0.76 + tRand() * 0.16);

      dummy.position.set(spot.x + leanZ * 0.4, forkY, spot.z - leanX * 0.4);
      dummy.rotation.set(0, 0, 0);
      dummy.rotateY(bYaw);
      dummy.rotateX(tilt);
      dummy.scale.set(baseScale * 0.85, bLen / 2.25, baseScale * 0.85);
      dummy.updateMatrix();
      branches.setMatrixAt(branchIdx++, dummy.matrix);

      // Compute branch tip in world space to anchor botanical leaf sprays realistically
      const horiz = Math.sin(tilt) * bLen;
      const vert = Math.cos(tilt) * bLen;
      branchTips.push([
        spot.x + Math.sin(bYaw) * horiz,
        forkY + vert,
        spot.z + Math.cos(bYaw) * horiz,
      ]);
    }

    // Layer 22 natural botanical leaf-cluster sprays around branch tips & central crown
    for (let s = 0; s < SPRAYS_PER_TREE; s++) {
      let sx: number;
      let sy: number;
      let sz: number;
      let sScale: number;

      if (s < 14) {
        // Outer canopy clusters anchored cleanly near spreading branch tips
        const tip = branchTips[s % branchTips.length];
        const jAng = tRand() * Math.PI * 2;
        const jRad = 0.18 + tRand() * 0.82 * spreadFactor;
        sx = tip[0] + Math.cos(jAng) * jRad;
        sy = tip[1] + (tRand() - 0.36) * 1.1 * baseScale;
        sz = tip[2] + Math.sin(jAng) * jRad;
        sScale = (0.88 + tRand() * 0.5) * baseScale * spreadFactor;
      } else {
        // Upper crown dome sprays filling out top-down silhouette naturally
        const cAng = tRand() * Math.PI * 2;
        const cRad = tRand() * 1.25 * spreadFactor;
        sx = spot.x + Math.cos(cAng) * cRad;
        sy = trunkH + (1.1 + tRand() * 1.35) * baseScale;
        sz = spot.z + Math.sin(cAng) * cRad;
        sScale = (0.98 + tRand() * 0.48) * baseScale * spreadFactor;
      }

      dummy.position.set(sx, sy, sz);
      // Mix tilted horizontal umbrella sprays (great top-down) with angled side sprays (great street view)
      if (s % 2 === 0) {
        dummy.rotation.set(-Math.PI * 0.42 + (tRand() - 0.5) * 0.42, tRand() * Math.PI * 2, (tRand() - 0.5) * 0.34);
      } else {
        dummy.rotation.set((tRand() - 0.5) * 0.9, tRand() * Math.PI * 2, (tRand() - 0.5) * 0.55);
      }
      dummy.scale.set(sScale, sScale * (0.84 + tRand() * 0.26), sScale);
      dummy.updateMatrix();
      canopies.setMatrixAt(sprayIdx, dummy.matrix);

      // Slight height-based sun brightening (darker inside lower crown, brighter sunlit top leaves)
      cColor.setHex(palette[s % palette.length]);
      if (s >= 14) {
        cColor.offsetHSL(0.0, -0.02, 0.04);
      } else if (s < 5) {
        cColor.offsetHSL(0.0, 0.0, -0.04);
      }
      canopies.setColorAt(sprayIdx, cColor);
      sprayIdx++;
    }
  });

  trunks.instanceMatrix.needsUpdate = true;
  branches.instanceMatrix.needsUpdate = true;
  canopies.instanceMatrix.needsUpdate = true;
  pits.instanceMatrix.needsUpdate = true;
  if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
  trunks.computeBoundingSphere();
  branches.computeBoundingSphere();
  canopies.computeBoundingSphere();
  pits.computeBoundingSphere();
  scene.add(pits);
  scene.add(trunks);
  scene.add(branches);
  scene.add(canopies);

  // 7. Street lamps along all 4 NS avenues (4x2 spacing & 18.6m wider roads)
  const lampCoords: Array<[number, number]> = [];
  for (const x of nsCenters) {
    for (const z of [-72, -56, -14, 14, 56, 72]) {
      lampCoords.push([x - HALF_ROAD - 1.65, z]);
      lampCoords.push([x + HALF_ROAD + 1.65, z]);
    }
  }
  const lampPostGeo = new THREE.CylinderGeometry(0.06, 0.09, 4.6, 6);
  const lampBulbGeo = new THREE.BoxGeometry(0.35, 0.12, 0.2);
  const lampBulbMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    emissive: 0xfef3c7,
    emissiveIntensity: 0.4,
    roughness: 0.2,
  });
  const lampPosts = new THREE.InstancedMesh(lampPostGeo, poleMat, lampCoords.length);
  const lampBulbs = new THREE.InstancedMesh(lampBulbGeo, lampBulbMat, lampCoords.length);
  lampCoords.forEach(([lx, lz], idx) => {
    dummy.position.set(lx, 2.3, lz);
    dummy.scale.set(1, 1, 1);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    lampPosts.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(lx, 4.62, lz);
    dummy.updateMatrix();
    lampBulbs.setMatrixAt(idx, dummy.matrix);
  });
  lampPosts.instanceMatrix.needsUpdate = true;
  lampBulbs.instanceMatrix.needsUpdate = true;
  lampPosts.computeBoundingSphere();
  lampBulbs.computeBoundingSphere();
  scene.add(lampPosts);
  scene.add(lampBulbs);
  disposables.push(lampPostGeo, lampBulbGeo, lampBulbMat);

  // Soft additive warm glow pools beneath every streetlamp (active at Evening/Night/Rain/Fog)
  const poolCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  let lampPoolTex: THREE.CanvasTexture | null = null;
  if (poolCanvas) {
    poolCanvas.width = 96;
    poolCanvas.height = 96;
    const pctx = poolCanvas.getContext('2d');
    if (pctx) {
      const grad = pctx.createRadialGradient(48, 48, 2, 48, 48, 46);
      grad.addColorStop(0.0, 'rgba(255, 224, 148, 0.85)');
      grad.addColorStop(0.45, 'rgba(255, 200, 108, 0.32)');
      grad.addColorStop(1.0, 'rgba(255, 190, 96, 0.0)');
      pctx.fillStyle = grad;
      pctx.fillRect(0, 0, 96, 96);
      lampPoolTex = new THREE.CanvasTexture(poolCanvas);
      lampPoolTex.colorSpace = THREE.SRGBColorSpace;
      disposables.push(lampPoolTex);
    }
  }
  const lampPoolGeo = new THREE.PlaneGeometry(11.5, 11.5);
  lampPoolGeo.rotateX(-Math.PI / 2);
  const lampPoolMat = new THREE.MeshBasicMaterial({
    map: lampPoolTex,
    color: 0xffd580,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const lampPools = new THREE.InstancedMesh(lampPoolGeo, lampPoolMat, lampCoords.length);
  lampCoords.forEach(([lx, lz], idx) => {
    dummy.position.set(lx, 0.08, lz);
    dummy.scale.set(1, 1, 1);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    lampPools.setMatrixAt(idx, dummy.matrix);
  });
  lampPools.instanceMatrix.needsUpdate = true;
  lampPools.computeBoundingSphere();
  lampPools.visible = false;
  scene.add(lampPools);
  disposables.push(lampPoolGeo, lampPoolMat);

  // Prepare emissive window maps on buildings so Evening & Night illuminate windows realistically
  const facadeTexList = [
    textures.windowFacadeLight,
    textures.windowFacadeDark,
    textures.windowFacadeWarm,
    textures.windowFacadeGrey,
    textures.windowFacadeBrown,
  ];
  facadeMats.forEach((m, i) => {
    m.emissiveMap = facadeTexList[i];
    m.emissive = new THREE.Color(0xffd27a);
    m.emissiveIntensity = 0;
  });
  shopfrontMat.emissiveMap = textures.shopfrontMap;
  shopfrontMat.emissive = new THREE.Color(0xffe0a3);
  shopfrontMat.emissiveIntensity = 0;

  const dryGroundColor = new THREE.Color(0xcbd5df);
  const duskGroundColor = new THREE.Color(0x9a8f88);
  const nightGroundColor = new THREE.Color(0x1b2434);
  const dryDistrictColor = new THREE.Color(0xcbc8c0);
  const nightDistrictColor = new THREE.Color(0x303949);

  const setEnvironmentVisuals = (nightFactor: number, rainFactor: number, fogFactor: number) => {
    const n = Math.max(0, Math.min(1, nightFactor));
    const r = Math.max(0, Math.min(1, rainFactor));
    const f = Math.max(0, Math.min(1, fogFactor));
    const lampLevel = Math.max(n, r * 0.6, f * 0.45);

    lampBulbMat.emissiveIntensity = 0.25 + lampLevel * 4.6;
    lampPoolMat.opacity = Math.max(0, n - 0.12) * 0.72 + r * n * 0.14;
    lampPools.visible = lampPoolMat.opacity > 0.03;

    // Warm window glow on buildings & shopfronts in Evening/Night
    const bldgGlow = Math.max(0, n - 0.15) * 1.55;
    for (let i = 0; i < facadeMats.length; i++) {
      facadeMats[i].emissiveIntensity = bldgGlow * (i === 1 ? 1.15 : 0.85);
    }
    shopfrontMat.emissiveIntensity = bldgGlow * 1.45;

    // Subtle wet sheen on asphalt during Rain & natural ground tone shift across day/evening/night
    asphaltMat.roughness = 0.86 - r * 0.44;
    asphaltMat.metalness = 0.05 + r * 0.22;
    const roadBrightness = 1.0 - r * 0.22 - n * 0.18;
    asphaltMat.color.setRGB(roadBrightness, roadBrightness, Math.min(1, roadBrightness + r * 0.03));

    if (n <= 0.5) {
      groundMat.color.copy(dryGroundColor).lerp(duskGroundColor, n * 2);
      districtMat.color.copy(dryDistrictColor).lerp(nightDistrictColor, n * 0.6);
    } else {
      groundMat.color.copy(duskGroundColor).lerp(nightGroundColor, (n - 0.5) * 2);
      districtMat.color.copy(dryDistrictColor).lerp(nightDistrictColor, 0.3 + (n - 0.5) * 1.4);
    }
  };

  // Batch ALL static city hardware (32 signal poles, 32 arrows, 16 signs, 8 buildings, 9 bus stops) into minimal draw calls!
  mergeGroupMeshesByMaterial(staticCityGroup, { exclude: dynamicLensExclude, disposables });

  for (const id of JUNCTION_IDS) {
    for (const dir of DIRECTIONS) {
      updateSignalLensVisual(signalMeshes[id][dir], 'RED');
    }
  }

  return {
    signalMeshes,
    policeOfficers,
    junctionHitMeshes,
    corridorHighlightMeshes,
    updateParks: parks.updateParks,
    updateFireStation: fireStation.updateFireStation,
    setEnvironmentVisuals,
    disposables,
  };
}
