import { memo, useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { JUNCTION_COORDS, JUNCTION_IDS, DIRECTIONS, LEFT_TURN_DIR, RIGHT_TURN_DIR } from '../simulation/constants';
import { buildSnapshot, stepSimulation } from '../simulation/engine';
import type { JunctionId, SimulationSnapshot, SimulationState, TimeOfDay, WeatherCondition } from '../simulation/types';
import { buildCityEnvironment, updateSignalLensVisual, type CorridorRibbonKey } from './cityBuilder';
import { updateTrafficPoliceOfficer } from './policeBuilder';
import { AdaptiveQualityManager, type PerfStats, type QualityMode } from './qualityManager';
import { createProceduralTextures } from './textures';
import {
  brakeLightOffMat,
  brakeLightOnMat,
  buildVehicleMesh,
  getVehiclePoolKey,
  isHeadlightBeamActive,
  setHeadlightVisualLevel,
  turnIndicatorOffMat,
  turnIndicatorOnMat,
  type VehicleMeshBundle,
} from './vehicleBuilder';

interface AtmosphereTarget {
  sky: number;
  fogNear: number;
  fogFar: number;
  hemiSky: number;
  hemiGround: number;
  hemiInt: number;
  sunColor: number;
  sunInt: number;
  sunPos: [number, number, number];
  rimColor: number;
  rimInt: number;
  exposure: number;
  envInt: number;
  nightFactor: number;
  headlightLevel: number;
}

const TIME_ATMOSPHERE: Record<TimeOfDay, AtmosphereTarget> = {
  MORNING: {
    sky: 0xd9e6f3,
    fogNear: 230,
    fogFar: 440,
    hemiSky: 0xffe4cc,
    hemiGround: 0x9aa4ae,
    hemiInt: 0.92,
    sunColor: 0xffd09a,
    sunInt: 1.75,
    sunPos: [92, 46, 36],
    rimColor: 0xc2d8f5,
    rimInt: 0.46,
    exposure: 1.02,
    envInt: 0.85,
    nightFactor: 0.22,
    headlightLevel: 0.18,
  },
  AFTERNOON: {
    sky: 0xdbe6f2,
    fogNear: 300,
    fogFar: 600,
    hemiSky: 0xdce8f8,
    hemiGround: 0x9aa6b2,
    hemiInt: 1.05,
    sunColor: 0xfff5e4,
    sunInt: 1.85,
    sunPos: [55, 82, 48],
    rimColor: 0xc7dcf7,
    rimInt: 0.55,
    exposure: 1.08,
    envInt: 1.0,
    nightFactor: 0.0,
    headlightLevel: 0.0,
  },
  EVENING: {
    sky: 0xd98762,
    fogNear: 210,
    fogFar: 420,
    hemiSky: 0xf4a072,
    hemiGround: 0x453b4c,
    hemiInt: 0.62,
    sunColor: 0xff7e33,
    sunInt: 1.55,
    sunPos: [-95, 22, 38],
    rimColor: 0x5c72ab,
    rimInt: 0.42,
    exposure: 0.96,
    envInt: 0.44,
    nightFactor: 0.7,
    headlightLevel: 0.72,
  },
  NIGHT: {
    sky: 0x091224,
    fogNear: 185,
    fogFar: 390,
    hemiSky: 0x2a4066,
    hemiGround: 0x0f1624,
    hemiInt: 0.36,
    sunColor: 0x6f98d8,
    sunInt: 0.46,
    sunPos: [-52, 74, -42],
    rimColor: 0x3b5888,
    rimInt: 0.32,
    exposure: 0.94,
    envInt: 0.16,
    nightFactor: 1.0,
    headlightLevel: 1.0,
  },
};

type ComputedAtmosphere = AtmosphereTarget & { rainFactor: number; fogFactor: number };
const atmosphereCache = new Map<string, ComputedAtmosphere>();

function computeAtmosphere(tod: TimeOfDay, weather: WeatherCondition): ComputedAtmosphere {
  const key = `${tod}|${weather}`;
  const cached = atmosphereCache.get(key);
  if (cached) return cached;

  const base = TIME_ATMOSPHERE[tod];
  const rainFactor = weather === 'RAIN' ? 1 : 0;
  const fogFactor = weather === 'FOG' ? 1 : 0;
  const cloudyFactor = weather === 'CLOUDY' ? 1 : 0;

  const sky = new THREE.Color(base.sky);
  let sunInt = base.sunInt;
  let hemiInt = base.hemiInt;
  let envInt = base.envInt;
  let fogNear = base.fogNear;
  let fogFar = base.fogFar;
  let headlightLevel = base.headlightLevel;
  let exposure = base.exposure;

  if (cloudyFactor) {
    sky.lerp(new THREE.Color(tod === 'NIGHT' ? 0x0f1726 : tod === 'EVENING' ? 0x7d6b70 : 0xb2c0ce), 0.58);
    sunInt *= 0.6;
    hemiInt *= 0.9;
    envInt *= 0.88;
    fogNear *= 0.86;
    fogFar *= 0.82;
    headlightLevel = Math.max(headlightLevel, tod === 'AFTERNOON' ? 0.14 : 0.25);
  } else if (rainFactor) {
    sky.lerp(new THREE.Color(tod === 'NIGHT' ? 0x070e1c : tod === 'EVENING' ? 0x4b4f5e : 0x6e7f93), 0.72);
    sunInt *= 0.42;
    hemiInt *= 0.8;
    envInt *= 0.8;
    fogNear = Math.min(fogNear, 82);
    fogFar = Math.min(fogFar, 210);
    headlightLevel = Math.max(headlightLevel, 0.62);
    exposure *= 0.96;
  } else if (fogFactor) {
    sky.lerp(new THREE.Color(tod === 'NIGHT' ? 0x1c283b : tod === 'EVENING' ? 0xb8a39b : 0xd2dce5), 0.78);
    sunInt *= 0.46;
    hemiInt *= 0.9;
    envInt *= 0.78;
    fogNear = tod === 'NIGHT' ? 58 : 68;
    fogFar = tod === 'NIGHT' ? 182 : 196;
    headlightLevel = Math.max(headlightLevel, 0.65);
  }

  const computed: ComputedAtmosphere = {
    ...base,
    sky: sky.getHex(),
    fogNear,
    fogFar,
    hemiInt,
    sunInt,
    envInt,
    exposure,
    headlightLevel,
    rainFactor,
    fogFactor,
  };
  atmosphereCache.set(key, computed);
  return computed;
}

export type CameraPreset = 'OVERVIEW' | JunctionId | 'AMBULANCE' | 'FIRE_ENGINE';

interface TrafficScene3DProps {
  simRef: React.MutableRefObject<SimulationState>;
  onSnapshot: (snap: SimulationSnapshot) => void;
  selectedJunction: JunctionId;
  onSelectJunction: (id: JunctionId) => void;
  cameraPreset: CameraPreset;
  presetVersion: number;
  qualityMode?: QualityMode;
  onPerfStats?: (stats: PerfStats) => void;
  visible?: boolean;
  className?: string;
}

function getCameraGoal(preset: CameraPreset): { pos: [number, number, number]; target: [number, number, number] } {
  switch (preset) {
    case 'J1':
      // Frame J1 + Sona City Hospital (-76, -9) & AMBULANCE ENTRY gate clearly
      return { pos: [-102, 26, -64], target: [-84, 1.0, -24] };
    case 'J3':
      // Frame J3 + New Busstand Medical Center (0, -67) & AMBULANCE ENTRY gate clearly
      return { pos: [28, 28, -14], target: [8, 1.5, -56] };
    case 'J5':
      // Frame J5 + Old Busstand General Hospital (-76, +67) & AMBULANCE ENTRY gate clearly
      return { pos: [-102, 26, 12], target: [-84, 1.5, 52] };
    case 'J7':
      // Frame J7 + Hospital Junction Medical Center (0, +67) & AMBULANCE ENTRY gate clearly
      return { pos: [28, 28, 12], target: [8, 1.5, 54] };
    case 'J8':
      // Frame J8 + Central Fire Station HQ (+76, +67), EXIT & RETURN bays & J8 intersection
      return { pos: [104, 28, 10], target: [82, 2.0, 56] };
    case 'J2':
    case 'J4':
    case 'J6': {
      const c = JUNCTION_COORDS[preset];
      const xOffset = c.x > 0 ? -28 : 28;
      return { pos: [c.x + xOffset, 24, c.z + 30], target: [c.x, 0.5, c.z] };
    }
    case 'AMBULANCE':
    case 'FIRE_ENGINE':
    case 'OVERVIEW':
    default:
      return { pos: [0, 198, 258], target: [0, 0, 2] };
  }
}

function markRouteRibbons(
  route: JunctionId[],
  targetSet: Set<CorridorRibbonKey>
) {
  for (let i = 0; i < route.length - 1; i++) {
    const a = JUNCTION_COORDS[route[i]];
    const b = JUNCTION_COORDS[route[i + 1]];
    if (Math.abs(a.x - b.x) < 1) {
      if (a.x < -76) targetSet.add('NS_1');
      else if (a.x < 0) targetSet.add('NS_2');
      else if (a.x < 76) targetSet.add('NS_3');
      else targetSet.add('NS_4');
    } else if (Math.abs(a.z - b.z) < 1) {
      if (a.z < 0) targetSet.add('EW_N');
      else targetSet.add('EW_S');
    }
  }
}

export const TrafficScene3D = memo(function TrafficScene3D({
  simRef,
  onSnapshot,
  selectedJunction,
  onSelectJunction,
  cameraPreset,
  presetVersion,
  qualityMode = 'AUTO',
  onPerfStats,
  visible = true,
  className = '',
}: TrafficScene3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const onSnapshotRef = useRef(onSnapshot);
  const onSelectRef = useRef(onSelectJunction);
  const onPerfStatsRef = useRef(onPerfStats);
  const selectedRef = useRef(selectedJunction);
  const presetRef = useRef<CameraPreset>(cameraPreset);
  const visibleRef = useRef(visible);
  const wakeLoopRef = useRef<(() => void) | null>(null);
  const qualityMgrRef = useRef<AdaptiveQualityManager>(new AdaptiveQualityManager(qualityMode, 'HIGH'));
  const transitionActiveRef = useRef(false);
  const sceneDirtyRef = useRef(true);
  const goalPosRef = useRef(new THREE.Vector3(0, 198, 258));
  const goalTargetRef = useRef(new THREE.Vector3(0, 0, 2));

  onSnapshotRef.current = onSnapshot;
  onSelectRef.current = onSelectJunction;
  onPerfStatsRef.current = onPerfStats;
  selectedRef.current = selectedJunction;

  useEffect(() => {
    const wasVisible = visibleRef.current;
    visibleRef.current = visible;
    if (visible && !wasVisible) {
      sceneDirtyRef.current = true;
      wakeLoopRef.current?.();
    }
  }, [visible]);

  useEffect(() => {
    qualityMgrRef.current.setMode(qualityMode);
    sceneDirtyRef.current = true;
  }, [qualityMode]);

  useEffect(() => {
    presetRef.current = cameraPreset;
    if (cameraPreset !== 'AMBULANCE' && cameraPreset !== 'FIRE_ENGINE') {
      const g = getCameraGoal(cameraPreset);
      goalPosRef.current.set(...g.pos);
      goalTargetRef.current.set(...g.target);
    }
    transitionActiveRef.current = true;
    sceneDirtyRef.current = true;
  }, [cameraPreset, presetVersion]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    // Detect software WebGL (SwiftShader/llvmpipe) to keep rendering smooth in headless/VDI environments
    const isSoftwareGl = (() => {
      const testCanvas = document.createElement('canvas');
      const gl = testCanvas.getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const width = Math.max(320, container.clientWidth);
    const height = Math.max(260, container.clientHeight);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, qualityMgrRef.current.getSettings().dprCap));
    renderer.setSize(width, height, false);
    renderer.domElement.className = 'block w-full h-full';
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.needsUpdate = true;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xdbe6f2);
    scene.fog = new THREE.Fog(0xdbe6f2, 300, 600);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.5, 860);
    camera.position.set(0, 198, 258);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0, 2);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI * 0.46;
    controls.minDistance = 14;
    controls.maxDistance = 360;
    controls.update();

    const markDirty = () => {
      sceneDirtyRef.current = true;
    };
    const cancelTransition = () => {
      transitionActiveRef.current = false;
      sceneDirtyRef.current = true;
    };
    controls.addEventListener('start', cancelTransition);
    controls.addEventListener('change', markDirty);

    // Balanced daylight 3-point lighting rig (warm key + cool hemisphere + rim)
    const hemiLight = new THREE.HemisphereLight(0xdce8f8, 0x9aa6b2, 1.05);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xfff5e4, 1.85);
    sunLight.position.set(78, 118, 92);
    sunLight.castShadow = !isSoftwareGl;
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.left = -150;
    sunLight.shadow.camera.right = 150;
    sunLight.shadow.camera.top = 190;
    sunLight.shadow.camera.bottom = -150;
    sunLight.shadow.camera.near = 15;
    sunLight.shadow.camera.far = 420;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.02;
    scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight(0xc7dcf7, 0.55);
    rimLight.position.set(-68, 45, -72);
    scene.add(rimLight);

    // Procedural textures & city build
    const textures = createProceduralTextures(renderer.capabilities.getMaxAnisotropy());
    const city = buildCityEnvironment(scene, textures);

    // Lightweight 3D rain streak system (visible only when weather === 'RAIN')
    const rainCount = 620;
    const rainPositions = new Float32Array(rainCount * 6);
    const rainBaseX = new Float32Array(rainCount);
    const rainBaseY = new Float32Array(rainCount);
    const rainBaseZ = new Float32Array(rainCount);
    for (let i = 0; i < rainCount; i++) {
      const rx = ((i * 73.13) % 240) - 120;
      const rz = ((i * 41.77) % 290) - 115;
      const ry = ((i * 19.3) % 48) + 2;
      rainBaseX[i] = rx;
      rainBaseY[i] = ry;
      rainBaseZ[i] = rz;
      const b = i * 6;
      rainPositions[b] = rx;
      rainPositions[b + 1] = ry;
      rainPositions[b + 2] = rz;
      rainPositions[b + 3] = rx - 0.16;
      rainPositions[b + 4] = ry - 2.1;
      rainPositions[b + 5] = rz + 0.08;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
    const rainMat = new THREE.LineBasicMaterial({
      color: 0xcbe0f5,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const rainLines = new THREE.LineSegments(rainGeo, rainMat);
    rainLines.visible = false;
    scene.add(rainLines);

    // Pre-allocated colors for smooth zero-GC atmosphere interpolation
    const bgTarget = new THREE.Color();
    const hemiSkyTarget = new THREE.Color();
    const hemiGroundTarget = new THREE.Color();
    const sunColorTarget = new THREE.Color();
    const rimColorTarget = new THREE.Color();
    let curNight = 0;
    let curRain = 0;
    let curFog = 0;
    let curHeadlight = 0;
    let envInitialized = false;

    // Subtle selection ring placed under the currently inspected junction
    const selRingGeo = new THREE.RingGeometry(11.4, 12.1, 48);
    const selRingMat = new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const selRing = new THREE.Mesh(selRingGeo, selRingMat);
    selRing.rotation.x = -Math.PI / 2;
    selRing.position.set(JUNCTION_COORDS.J1.x, 0.052, JUNCTION_COORDS.J1.z);
    scene.add(selRing);

    const vehicleMeshes = new Map<string, VehicleMeshBundle>();
    const indicatorBlinkCache = new WeakMap<VehicleMeshBundle, boolean>();
    const vehiclePool = new Map<string, VehicleMeshBundle[]>();
    let pooledVehicleCount = 0;
    const prevPoses = new Map<string, { x: number; z: number; h: number }>();
    const posePool: Array<{ x: number; z: number; h: number }> = [];
    const activeIds = new Set<string>();
    const ambRibbons = new Set<CorridorRibbonKey>();
    const fireRibbons = new Set<CorridorRibbonKey>();
    const ALL_RIBBONS: CorridorRibbonKey[] = ['NS_1', 'NS_2', 'NS_3', 'NS_4', 'EW_N', 'EW_S'];
    const FIXED_DT = 0.025; // 40 Hz deterministic physics step for smooth continuous vehicle motion

    // Pre-allocated frustum culling scratch objects (zero GC per frame)
    const frustum = new THREE.Frustum();
    const projScreenMatrix = new THREE.Matrix4();
    const vehSphere = new THREE.Sphere(new THREE.Vector3(), 4.8);

    // Dirty/change tracking to eliminate redundant per-frame GPU state mutations
    let lastSelectedJunction: JunctionId | null = null;
    let corridorWasActive = false;
    let lastEnvSignature = '';
    let envConverged = false;
    let lastAppliedDprCap = qualityMgrRef.current.getSettings().dprCap;
    let lastAppliedRainCount = rainCount;
    let lastSimRefObj: SimulationState | null = null;
    let lastVehicleCount = -1;
    let lastCameraX = camera.position.x;
    let lastCameraY = camera.position.y;
    let lastCameraZ = camera.position.z;
    let lastTargetX = controls.target.x;
    let lastTargetY = controls.target.y;
    let lastTargetZ = controls.target.z;
    let shadowFrameCounter = 0;

    // Real performance metrics accumulators
    let simAccumulator = 0;
    let lastPushedRunning = true;
    let lastPushedSimTime = -1;
    let lastPerfSent = 0;
    let perfWindowStart = performance.now();
    let perfFrameCount = 0;
    let lastSimMs = 0;
    let lastRenderMs = 0;
    let emaFrameMs = 16.67;
    let displayFrameMs = 16.67;

    const acquirePose = (x: number, z: number, h: number) => {
      const p = posePool.pop();
      if (p) {
        p.x = x;
        p.z = z;
        p.h = h;
        return p;
      }
      return { x, z, h };
    };

    const releasePose = (p: { x: number; z: number; h: number }) => {
      if (posePool.length < 256) posePool.push(p);
    };

    const shortestAngle = (a: number, b: number) => {
      let d = (b - a) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      return d;
    };

    const acquireVehicleBundle = (v: SimulationState['vehicles'][number]): VehicleMeshBundle => {
      const key = getVehiclePoolKey(v);
      const list = vehiclePool.get(key);
      if (list && list.length > 0) {
        const reused = list.pop()!;
        pooledVehicleCount = Math.max(0, pooledVehicleCount - 1);
        reused.group.visible = true;
        return reused;
      }
      const created = buildVehicleMesh(v, textures.contactShadow);
      scene.add(created.group);
      return created;
    };

    const releaseVehicleBundle = (bundle: VehicleMeshBundle) => {
      bundle.group.visible = false;
      let list = vehiclePool.get(bundle.poolKey);
      if (!list) {
        list = [];
        vehiclePool.set(bundle.poolKey, list);
      }
      list.push(bundle);
      pooledVehicleCount++;
    };

    // Handle click to select a junction
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };
    const onPointerUp = (e: PointerEvent) => {
      const dx = e.clientX - pointerDownPos.x;
      const dy = e.clientY - pointerDownPos.y;
      if (dx * dx + dy * dy > 36) return; // drag, not click
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(city.junctionHitMeshes, false);
      if (hits.length > 0) {
        const jId = hits[0].object.userData.junctionId as JunctionId | undefined;
        if (jId) onSelectRef.current(jId);
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const onContextLost = (e: Event) => {
      e.preventDefault();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    let lastWidth = width;
    let lastHeight = height;
    let resizeRafId = 0;

    const handleResize = () => {
      if (!container) return;
      if (container.clientWidth < 10 || container.clientHeight < 10) return;
      const w = Math.max(280, container.clientWidth);
      const h = Math.max(240, container.clientHeight);
      if (w === lastWidth && h === lastHeight) return;
      lastWidth = w;
      lastHeight = h;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      sceneDirtyRef.current = true;
    };
    const resizeObserver = new ResizeObserver(() => {
      if (resizeRafId) return;
      resizeRafId = requestAnimationFrame(() => {
        resizeRafId = 0;
        handleResize();
      });
    });
    resizeObserver.observe(container);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Sync initial visual snapshot immediately
    let lastTime = performance.now();
    let lastSnapSent = 0;
    let frameId = 0;
    let hiddenTimerId = 0;
    let snapshotTimerId = 0;
    let perfTimerId = 0;
    let disposed = false;
    let loopSleeping = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const syncSceneFromState = (now: number, dt: number, interpAlpha: number): boolean => {
      const sim = simRef.current;
      const qSettings = qualityMgrRef.current.getSettings();
      let requiresShadowUpdate = false;

      // Apply adaptive DPR cap only when tier changes
      if (!isSoftwareGl && lastAppliedDprCap !== qSettings.dprCap) {
        lastAppliedDprCap = qSettings.dprCap;
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, qSettings.dprCap));
        const w = Math.max(280, container.clientWidth);
        const h = Math.max(240, container.clientHeight);
        renderer.setSize(w, h, false);
        lastWidth = w;
        lastHeight = h;
        sceneDirtyRef.current = true;
      }

      if (lastSimRefObj !== sim) {
        lastSimRefObj = sim;
        // Clear stale pre-Reset interpolation poses so reused vehicle IDs never interpolate across the city
        for (const p of prevPoses.values()) releasePose(p);
        prevPoses.clear();
        simAccumulator = 0;
        requiresShadowUpdate = true;
        sceneDirtyRef.current = true;
      }

      // Update traffic signals (O(1) no-op when unchanged) & articulated traffic police officers
      const timeSec = now * 0.001;
      for (let jIdx = 0; jIdx < JUNCTION_IDS.length; jIdx++) {
        const id = JUNCTION_IDS[jIdx];
        const j = sim.junctions[id];
        for (let dIdx = 0; dIdx < DIRECTIONS.length; dIdx++) {
          const dir = DIRECTIONS[dIdx];
          updateSignalLensVisual(city.signalMeshes[id][dir], j.lanes[dir].signal);
        }
        const officer = city.policeOfficers[id];
        if (officer && (sim.running || !envInitialized)) {
          updateTrafficPoliceOfficer(officer, j.phase, j.emergencyOverride, timeSec, jIdx * 1.15);
        }
      }

      // Cached & convergence-gated Time-of-Day & Weather lighting update
      const envSig = `${sim.timeOfDay}|${sim.weather}`;
      if (envSig !== lastEnvSignature) {
        lastEnvSignature = envSig;
        envConverged = false;
        requiresShadowUpdate = true;
        sceneDirtyRef.current = true;
      }

      if (!envConverged) {
        const atm = computeAtmosphere(sim.timeOfDay, sim.weather);
        const blend = envInitialized ? Math.min(1, isSoftwareGl ? 0.72 : dt * 6.5) : 1;
        envInitialized = true;
        bgTarget.setHex(atm.sky);
        hemiSkyTarget.setHex(atm.hemiSky);
        hemiGroundTarget.setHex(atm.hemiGround);
        sunColorTarget.setHex(atm.sunColor);
        rimColorTarget.setHex(atm.rimColor);

        (scene.background as THREE.Color).lerp(bgTarget, blend);
        const sceneFog = scene.fog as THREE.Fog;
        sceneFog.color.lerp(bgTarget, blend);
        sceneFog.near = THREE.MathUtils.lerp(sceneFog.near, atm.fogNear, blend);
        sceneFog.far = THREE.MathUtils.lerp(sceneFog.far, atm.fogFar, blend);

        hemiLight.color.lerp(hemiSkyTarget, blend);
        hemiLight.groundColor.lerp(hemiGroundTarget, blend);
        hemiLight.intensity = THREE.MathUtils.lerp(hemiLight.intensity, atm.hemiInt, blend);

        sunLight.color.lerp(sunColorTarget, blend);
        sunLight.intensity = THREE.MathUtils.lerp(sunLight.intensity, atm.sunInt, blend);
        sunLight.position.x = THREE.MathUtils.lerp(sunLight.position.x, atm.sunPos[0], blend);
        sunLight.position.y = THREE.MathUtils.lerp(sunLight.position.y, atm.sunPos[1], blend);
        sunLight.position.z = THREE.MathUtils.lerp(sunLight.position.z, atm.sunPos[2], blend);

        rimLight.color.lerp(rimColorTarget, blend);
        rimLight.intensity = THREE.MathUtils.lerp(rimLight.intensity, atm.rimInt, blend);
        scene.environmentIntensity = THREE.MathUtils.lerp(
          scene.environmentIntensity ?? 1,
          atm.envInt,
          blend
        );
        renderer.toneMappingExposure = THREE.MathUtils.lerp(renderer.toneMappingExposure, atm.exposure, blend);

        curNight = THREE.MathUtils.lerp(curNight, atm.nightFactor, blend);
        curRain = THREE.MathUtils.lerp(curRain, atm.rainFactor, blend);
        curFog = THREE.MathUtils.lerp(curFog, atm.fogFactor, blend);
        curHeadlight = THREE.MathUtils.lerp(curHeadlight, atm.headlightLevel, blend);

        city.setEnvironmentVisuals(curNight, curRain, curFog);
        setHeadlightVisualLevel(curHeadlight);
        requiresShadowUpdate = true;

        const maxDiff = Math.max(
          Math.abs(curNight - atm.nightFactor),
          Math.abs(curRain - atm.rainFactor),
          Math.abs(curFog - atm.fogFactor),
          Math.abs(curHeadlight - atm.headlightLevel),
          Math.abs(sunLight.position.x - atm.sunPos[0]) * 0.02,
          Math.abs(sceneFog.far - atm.fogFar) * 0.005
        );
        if (maxDiff < 0.003) {
          curNight = atm.nightFactor;
          curRain = atm.rainFactor;
          curFog = atm.fogFactor;
          curHeadlight = atm.headlightLevel;
          city.setEnvironmentVisuals(curNight, curRain, curFog);
          setHeadlightVisualLevel(curHeadlight);
          envConverged = true;
        }
      }

      // Adaptive rain streak draw range & animation
      const showRain = sim.weather === 'RAIN';
      if (rainLines.visible !== showRain) {
        rainLines.visible = showRain;
        sceneDirtyRef.current = true;
      }
      if (showRain) {
        const activeRain = Math.min(rainCount, qSettings.rainCount);
        if (lastAppliedRainCount !== activeRain) {
          lastAppliedRainCount = activeRain;
          rainGeo.setDrawRange(0, activeRain * 2);
        }
        if (sim.running) {
          const attr = rainGeo.getAttribute('position') as THREE.BufferAttribute;
          const fallSpeed = 34 * dt;
          for (let i = 0; i < activeRain; i++) {
            let ry = rainBaseY[i] - fallSpeed;
            if (ry < 0) ry += 46;
            rainBaseY[i] = ry;
            const b = i * 6;
            const rx = rainBaseX[i];
            const rz = rainBaseZ[i];
            rainPositions[b] = rx;
            rainPositions[b + 1] = ry;
            rainPositions[b + 2] = rz;
            rainPositions[b + 3] = rx - 0.16;
            rainPositions[b + 4] = ry - 2.2;
            rainPositions[b + 5] = rz + 0.08;
          }
          attr.needsUpdate = true;
        }
      }

      // Animate circular parks & J8 Fire Station beacons while running
      if (sim.running) {
        city.updateParks(timeSec);
        city.updateFireStation(timeSec);
      }

      // Update selected junction highlight ring only on change
      if (lastSelectedJunction !== selectedRef.current) {
        lastSelectedJunction = selectedRef.current;
        const sc = JUNCTION_COORDS[lastSelectedJunction];
        selRing.position.set(sc.x, 0.052, sc.z);
        sceneDirtyRef.current = true;
      }

      // Update emergency corridor ribbon highlights only when active or clearing
      const hasEmergency = Boolean(sim.ambulance || sim.fireEngine);
      if (hasEmergency || corridorWasActive) {
        corridorWasActive = hasEmergency;
        const pulse = hasEmergency ? 0.22 + 0.12 * Math.sin(now * 0.008) : 0;
        ambRibbons.clear();
        fireRibbons.clear();
        if (sim.ambulance) markRouteRibbons(sim.ambulance.route, ambRibbons);
        if (sim.fireEngine) markRouteRibbons(sim.fireEngine.route, fireRibbons);
        for (const rk of ALL_RIBBONS) {
          const mat = city.corridorHighlightMeshes[rk];
          if (ambRibbons.has(rk)) {
            mat.color.setHex(0xef4444);
            mat.opacity = pulse;
          } else if (fireRibbons.has(rk)) {
            mat.color.setHex(0xf97316);
            mat.opacity = pulse;
          } else {
            mat.opacity = 0;
          }
        }
        if (hasEmergency && sim.running) sceneDirtyRef.current = true;
      }

      // Update camera frustum once per frame for animation culling
      camera.updateMatrixWorld();
      projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(projScreenMatrix);

      // Sync vehicles with pooling, smooth pose interpolation, frustum culling & adaptive LOD
      activeIds.clear();
      const strobeRed = Math.floor(now / 170) % 2 === 0;
      const blinkOn = Math.floor(now / 360) % 2 === 0;
      const camX = camera.position.x;
      const camY = camera.position.y;
      const camZ = camera.position.z;
      const alpha = sim.running ? interpAlpha : 1;
      const nearLodSq = qSettings.nearLodDistSq;
      const detailLodSq = qSettings.detailLodDistSq;
      const beamVis = isHeadlightBeamActive();
      const ambId = sim.ambulance?.vehicleId ?? null;
      const fireId = sim.fireEngine?.vehicleId ?? null;
      let ambPos: SimulationState['vehicles'][number] | null = null;
      let firePos: SimulationState['vehicles'][number] | null = null;

      if (sim.vehicles.length !== lastVehicleCount) {
        lastVehicleCount = sim.vehicles.length;
        sceneDirtyRef.current = true;
      }

      for (let i = 0; i < sim.vehicles.length; i++) {
        const v = sim.vehicles[i];
        activeIds.add(v.id);
        if (ambId && v.id === ambId) ambPos = v;
        if (fireId && v.id === fireId) firePos = v;

        let bundle = vehicleMeshes.get(v.id);
        if (!bundle) {
          bundle = acquireVehicleBundle(v);
          vehicleMeshes.set(v.id, bundle);
          sceneDirtyRef.current = true;
        }

        const prev = prevPoses.get(v.id);
        const rx = prev ? prev.x + (v.x - prev.x) * alpha : v.x;
        const rz = prev ? prev.z + (v.z - prev.z) * alpha : v.z;
        const rh = prev ? prev.h + shortestAngle(prev.h, v.heading) * alpha : v.heading;

        bundle.group.position.set(rx, 0, rz);
        bundle.group.rotation.y = rh;

        // Cheap sphere check skips ALL animation updates for off-screen vehicles
        vehSphere.center.set(rx, 1.3, rz);
        const inView = frustum.intersectsSphere(vehSphere);
        if (!inView) {
          continue;
        }

        const cdx = rx - camX;
        const cdy = camY;
        const cdz = rz - camZ;
        const distSq = cdx * cdx + cdy * cdy + cdz * cdz;
        const nearCam = distSq <= nearLodSq;
        const detailCam = distSq <= detailLodSq;

        if (bundle.shadowMesh.visible !== nearCam) {
          bundle.shadowMesh.visible = nearCam;
        }
        if (bundle.detailGroup.visible !== detailCam) {
          bundle.detailGroup.visible = detailCam;
        }
        if (bundle.headlightBeam.visible !== beamVis) {
          bundle.headlightBeam.visible = beamVis;
        }
        if (nearCam) {
          if (sim.running && v.speed > 0.2) {
            const spin = v.speed * dt * 2.4;
            for (let wi = 0; wi < bundle.wheels.length; wi++) {
              bundle.wheels[wi].rotation.x += spin;
            }
          }
          const steer = v.steeringAngle ?? 0;
          for (let fi = 0; fi < bundle.frontWheelPivots.length; fi++) {
            bundle.frontWheelPivots[fi].rotation.y = steer;
          }
          bundle.suspensionGroup.rotation.x = v.pitchAngle ?? 0;
          bundle.suspensionGroup.position.y =
            v.speed > 0.5 ? Math.sin(v.bouncePhase ?? 0) * 0.014 : 0;
        } else {
          bundle.suspensionGroup.rotation.x = 0;
          bundle.suspensionGroup.position.y = 0;
        }

        if (bundle.isBrakeLit !== v.isStopped) {
          bundle.isBrakeLit = v.isStopped;
          const nextMat = v.isStopped ? brakeLightOnMat : brakeLightOffMat;
          for (let bi = 0; bi < bundle.brakeMeshes.length; bi++) {
            bundle.brakeMeshes[bi].material = nextMat;
          }
        }

        if (bundle.leftIndicatorMeshes.length > 0) {
          let desired: 'LEFT' | 'RIGHT' | 'NONE' = 'NONE';
          if (v.turning) {
            if (v.turnTargetDir === LEFT_TURN_DIR[v.dir]) desired = 'LEFT';
            else if (v.turnTargetDir === RIGHT_TURN_DIR[v.dir]) desired = 'RIGHT';
          } else if (v.turnIntent !== 'STRAIGHT') {
            const nextJ = v.route[v.routeIndex];
            if (nextJ) {
              const jc = JUNCTION_COORDS[nextJ];
              const dSq = (v.x - jc.x) * (v.x - jc.x) + (v.z - jc.z) * (v.z - jc.z);
              if (dSq < 30 * 30) {
                desired = v.turnIntent === 'LEFT' ? 'LEFT' : 'RIGHT';
              }
            }
          }
          const showLeft = detailCam || desired === 'LEFT';
          const showRight = detailCam || desired === 'RIGHT';
          const prevBlink = indicatorBlinkCache.get(bundle);
          const blinkChanged = desired !== 'NONE' && prevBlink !== blinkOn;
          if (desired !== bundle.activeIndicator || blinkChanged) {
            bundle.activeIndicator = desired;
            indicatorBlinkCache.set(bundle, blinkOn);
            const leftMat = desired === 'LEFT' && blinkOn ? turnIndicatorOnMat : turnIndicatorOffMat;
            const rightMat = desired === 'RIGHT' && blinkOn ? turnIndicatorOnMat : turnIndicatorOffMat;
            for (let ii = 0; ii < bundle.leftIndicatorMeshes.length; ii++) {
              bundle.leftIndicatorMeshes[ii].material = leftMat;
            }
            for (let ii = 0; ii < bundle.rightIndicatorMeshes.length; ii++) {
              bundle.rightIndicatorMeshes[ii].material = rightMat;
            }
          }
          for (let ii = 0; ii < bundle.leftIndicatorMeshes.length; ii++) {
            const m = bundle.leftIndicatorMeshes[ii];
            if (m.visible !== showLeft) m.visible = showLeft;
          }
          for (let ii = 0; ii < bundle.rightIndicatorMeshes.length; ii++) {
            const m = bundle.rightIndicatorMeshes[ii];
            if (m.visible !== showRight) m.visible = showRight;
          }
        }

        if (bundle.redBeacon && bundle.blueBeacon) {
          bundle.redBeacon.emissiveIntensity = strobeRed ? 3.2 : 0.35;
          bundle.blueBeacon.emissiveIntensity = strobeRed ? 0.35 : 3.2;
        }
      }

      // Return despawned vehicles & pose records to pools (zero GC churn)
      for (const [id, bundle] of vehicleMeshes.entries()) {
        if (!activeIds.has(id)) {
          releaseVehicleBundle(bundle);
          vehicleMeshes.delete(id);
          const p = prevPoses.get(id);
          if (p) {
            releasePose(p);
            prevPoses.delete(id);
          }
          sceneDirtyRef.current = true;
        }
      }

      // Follow ambulance or fire engine camera preset smoothly using cached refs
      if (presetRef.current === 'AMBULANCE' && ambPos) {
        goalTargetRef.current.set(ambPos.x, 1.0, ambPos.z);
        goalPosRef.current.set(ambPos.x - 18, 20, ambPos.z + 22);
        transitionActiveRef.current = true;
      } else if (presetRef.current === 'FIRE_ENGINE' && firePos) {
        goalTargetRef.current.set(firePos.x, 1.2, firePos.z);
        goalPosRef.current.set(firePos.x - 20, 22, firePos.z + 24);
        transitionActiveRef.current = true;
      }

      if (transitionActiveRef.current) {
        camera.position.x = THREE.MathUtils.damp(camera.position.x, goalPosRef.current.x, 5.2, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, goalPosRef.current.y, 5.2, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, goalPosRef.current.z, 5.2, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, goalTargetRef.current.x, 5.2, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, goalTargetRef.current.y, 5.2, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, goalTargetRef.current.z, 5.2, dt);
        sceneDirtyRef.current = true;
        if (
          camera.position.distanceTo(goalPosRef.current) < 0.25 &&
          controls.target.distanceTo(goalTargetRef.current) < 0.25
        ) {
          transitionActiveRef.current = false;
        }
      }

      return requiresShadowUpdate;
    };

    const scheduleHiddenTick = () => {
      if (disposed) return;
      clearTimeout(hiddenTimerId);
      hiddenTimerId = window.setTimeout(tick, 1000);
    };

    const tick = () => {
      if (disposed) return;
      loopSleeping = false;
      const frameStart = performance.now();
      const isViewportHidden = !visibleRef.current || document.hidden;

      if (isViewportHidden) {
        const sim = simRef.current;
        if (!document.hidden && sim.running) {
          const simStart = performance.now();
          const hiddenDt = Math.min(0.4, Math.max(0.04, (frameStart - lastTime) / 1000));
          const steps = Math.min(6, Math.max(1, Math.round(hiddenDt / FIXED_DT)));
          for (let s = 0; s < steps; s++) {
            stepSimulation(sim, FIXED_DT);
          }
          lastSimMs = lastSimMs * 0.8 + (performance.now() - simStart) * 0.2;
          lastPushedSimTime = sim.simTime;
          lastPushedRunning = sim.running;
          lastSnapSent = frameStart;
          onSnapshotRef.current(buildSnapshot(sim));
        }
        lastTime = frameStart;
        simAccumulator = 0;
        if (onPerfStatsRef.current && frameStart - lastPerfSent >= 1000) {
          lastPerfSent = frameStart;
          perfWindowStart = frameStart;
          perfFrameCount = 0;
          const perfMem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
          const memMb = perfMem ? Math.round((perfMem.usedJSHeapSize / (1024 * 1024)) * 10) / 10 : null;
          onPerfStatsRef.current({
            fps: 0,
            frameTimeMs: 0,
            simTimeMs: Math.round(lastSimMs * 100) / 100,
            renderTimeMs: 0,
            activeVehicles: sim.vehicles.length,
            pooledVehicles: pooledVehicleCount,
            drawCalls: 0,
            triangles: 0,
            memoryMb: memMb,
            qualityTier: qualityMgrRef.current.getTier(),
            qualityMode: qualityMgrRef.current.getMode(),
            idleSkipped: true,
          });
        }
        loopSleeping = true;
        scheduleHiddenTick();
        return;
      }

      const rawFrameMs = frameStart - lastTime;
      // Clamp physics frame delta cleanly so a transient stall never triggers a leap-and-freeze catch-up burst
      const dt = Math.min(0.05, Math.max(0.001, rawFrameMs / 1000));
      lastTime = frameStart;

      const sim = simRef.current;
      const qSettings = qualityMgrRef.current.getSettings();

      let simElapsedMs = 0;
      if (sim.running) {
        const simStart = performance.now();
        simAccumulator = Math.min(FIXED_DT * qSettings.maxSimSubsteps, simAccumulator + dt);
        let steps = 0;
        while (simAccumulator >= FIXED_DT && steps < qSettings.maxSimSubsteps) {
          // Only snapshot previous interpolation pose right before the final physics substep in this frame
          const isFinalSubstep = simAccumulator < FIXED_DT * 2 || steps === qSettings.maxSimSubsteps - 1;
          if (isFinalSubstep) {
            for (let i = 0; i < sim.vehicles.length; i++) {
              const v = sim.vehicles[i];
              const prev = prevPoses.get(v.id);
              if (prev) {
                prev.x = v.x;
                prev.z = v.z;
                prev.h = v.heading;
              } else {
                prevPoses.set(v.id, acquirePose(v.x, v.z, v.heading));
              }
            }
          }
          stepSimulation(sim, FIXED_DT);
          simAccumulator -= FIXED_DT;
          steps++;
        }
        // Shed excess backlog smoothly instead of clamping at 0.999 (which causes visible leap-back stutter)
        if (simAccumulator >= FIXED_DT) {
          simAccumulator = simAccumulator % FIXED_DT;
        }
        simElapsedMs = performance.now() - simStart;
        lastSimMs = lastSimMs * 0.8 + simElapsedMs * 0.2;
      } else {
        simAccumulator = 0;
        lastSimMs = 0;
      }

      const alpha = sim.running ? Math.min(1, Math.max(0, simAccumulator / FIXED_DT)) : 1;
      const shadowDirty = syncSceneFromState(frameStart, dt, alpha);
      controls.update();

      const camMoved =
        Math.abs(camera.position.x - lastCameraX) > 0.002 ||
        Math.abs(camera.position.y - lastCameraY) > 0.002 ||
        Math.abs(camera.position.z - lastCameraZ) > 0.002 ||
        Math.abs(controls.target.x - lastTargetX) > 0.002 ||
        Math.abs(controls.target.y - lastTargetY) > 0.002 ||
        Math.abs(controls.target.z - lastTargetZ) > 0.002;
      if (camMoved) {
        lastCameraX = camera.position.x;
        lastCameraY = camera.position.y;
        lastCameraZ = camera.position.z;
        lastTargetX = controls.target.x;
        lastTargetY = controls.target.y;
        lastTargetZ = controls.target.z;
        sceneDirtyRef.current = true;
      }

      const shouldRender =
        sim.running ||
        sceneDirtyRef.current ||
        !envConverged ||
        transitionActiveRef.current ||
        shadowDirty;

      let idleSkipped = false;
      if (shouldRender) {
        if (!isSoftwareGl) {
          shadowFrameCounter++;
          if (shadowDirty || (sim.running && shadowFrameCounter >= qSettings.shadowInterval)) {
            renderer.shadowMap.needsUpdate = true;
            shadowFrameCounter = 0;
          }
        }
        const renderStart = performance.now();
        renderer.render(scene, camera);
        const renderElapsedMs = performance.now() - renderStart;
        lastRenderMs = lastRenderMs * 0.8 + renderElapsedMs * 0.2;
        sceneDirtyRef.current = false;
        perfFrameCount++;
      } else {
        idleSkipped = true;
      }

      // Feed measured frame time into display & adaptive quality manager when actively rendering
      if (!idleSkipped && rawFrameMs > 0 && rawFrameMs < 5000) {
        displayFrameMs = displayFrameMs * 0.8 + rawFrameMs * 0.2;
        if (rawFrameMs < 200) {
          emaFrameMs = emaFrameMs * 0.88 + rawFrameMs * 0.12;
          qualityMgrRef.current.recordFrame(rawFrameMs);
        }
      }

      // Defer snapshot push to next macrotask so React reconciliation NEVER stalls the WebGL frame
      const stateChanged = sim.running !== lastPushedRunning || sim.simTime !== lastPushedSimTime;
      if (frameStart - lastSnapSent >= 750 && stateChanged && !snapshotTimerId) {
        lastSnapSent = frameStart;
        lastPushedRunning = sim.running;
        lastPushedSimTime = sim.simTime;
        snapshotTimerId = window.setTimeout(() => {
          snapshotTimerId = 0;
          if (!disposed) onSnapshotRef.current(buildSnapshot(simRef.current));
        }, 0);
      }

      // Real performance telemetry emitted every 600ms, deferred out of the WebGL render frame
      if (onPerfStatsRef.current && frameStart - lastPerfSent >= 600 && !perfTimerId) {
        const winSec = Math.max(0.001, (frameStart - perfWindowStart) / 1000);
        const realFps = idleSkipped ? 0 : Math.round(perfFrameCount / winSec);
        perfWindowStart = frameStart;
        perfFrameCount = 0;
        lastPerfSent = frameStart;

        const perfMem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
        const memMb = perfMem ? Math.round((perfMem.usedJSHeapSize / (1024 * 1024)) * 10) / 10 : null;
        const payload: PerfStats = {
          fps: realFps,
          frameTimeMs: Math.round(displayFrameMs * 10) / 10,
          simTimeMs: Math.round(lastSimMs * 100) / 100,
          renderTimeMs: Math.round(lastRenderMs * 100) / 100,
          activeVehicles: sim.vehicles.length,
          pooledVehicles: pooledVehicleCount,
          drawCalls: renderer.info.render.calls,
          triangles: renderer.info.render.triangles,
          memoryMb: memMb,
          qualityTier: qualityMgrRef.current.getTier(),
          qualityMode: qualityMgrRef.current.getMode(),
          idleSkipped,
        };
        perfTimerId = window.setTimeout(() => {
          perfTimerId = 0;
          if (!disposed) onPerfStatsRef.current?.(payload);
        }, 0);
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    const wakeLoop = () => {
      if (disposed) return;
      handleResize();
      lastTime = performance.now();
      simAccumulator = 0;
      sceneDirtyRef.current = true;
      if (loopSleeping) {
        clearTimeout(hiddenTimerId);
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        loopSleeping = false;
        if (isSoftwareGl) {
          frameId = window.setTimeout(tick, 0);
        } else {
          frameId = requestAnimationFrame(tick);
        }
      }
    };
    wakeLoopRef.current = wakeLoop;

    const onVisibilityChange = () => {
      if (!document.hidden && visibleRef.current) {
        wakeLoop();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    // Initial render & snapshot push
    syncSceneFromState(performance.now(), 0.016, 1);
    lastPushedRunning = simRef.current.running;
    lastPushedSimTime = simRef.current.simTime;
    onSnapshotRef.current(buildSnapshot(simRef.current));
    if (!isSoftwareGl) renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
    sceneDirtyRef.current = false;

    if (isSoftwareGl) {
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      wakeLoopRef.current = null;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      cancelAnimationFrame(frameId);
      cancelAnimationFrame(resizeRafId);
      clearTimeout(frameId);
      clearTimeout(hiddenTimerId);
      clearTimeout(snapshotTimerId);
      clearTimeout(perfTimerId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', cancelTransition);
      controls.removeEventListener('change', markDirty);
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      textures.dispose();
      selRingGeo.dispose();
      selRingMat.dispose();
      rainGeo.dispose();
      rainMat.dispose();
      for (const d of city.disposables) d.dispose();
      renderer.dispose();
    };
  }, [simRef]);

  return (
    <div
      ref={mountRef}
      data-testid="traffic-3d-canvas"
      className={`w-full h-full relative overflow-hidden bg-[#dbe6f2] ${className}`}
      aria-label="Interactive 3D eight-junction traffic simulation viewport"
    />
  );
});
