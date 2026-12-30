import * as THREE from 'three';
import type { SignalPhase } from '../simulation/types';
import { mergeColoredGeometries } from './meshBatcher';

export interface TrafficPoliceBundle {
  group: THREE.Group;
  bodyPivot: THREE.Group;
  headPivot: THREE.Group;
  leftShoulder: THREE.Group;
  rightShoulder: THREE.Group;
  leftElbow: THREE.Group;
  rightElbow: THREE.Group;
  disposables: Array<{ dispose: () => void }>;
}

interface SharedPoliceAssets {
  podiumMergedGeo: THREE.BufferGeometry;
  legsMergedGeo: THREE.BufferGeometry;
  torsoMergedGeo: THREE.BufferGeometry;
  headMergedGeo: THREE.BufferGeometry;
  leftArmMergedGeo: THREE.BufferGeometry;
  rightArmMergedGeo: THREE.BufferGeometry;
  batonTipGeo: THREE.BufferGeometry;
  vertexMat: THREE.MeshStandardMaterial;
  batonRedMat: THREE.MeshStandardMaterial;
}

let sharedPoliceAssets: SharedPoliceAssets | null = null;

function getSharedPoliceAssets(): SharedPoliceAssets {
  if (sharedPoliceAssets) return sharedPoliceAssets;

  const part = (geo: THREE.BufferGeometry, colorHex: number, tx = 0, ty = 0, tz = 0, rx = 0, sx = 1, sy = 1, sz = 1) => {
    if (sx !== 1 || sy !== 1 || sz !== 1) geo.scale(sx, sy, sz);
    if (rx !== 0) geo.rotateX(rx);
    if (tx !== 0 || ty !== 0 || tz !== 0) geo.translate(tx, ty, tz);
    return { geo, colorHex };
  };

  // 1. Podium + 4 striped corner bollards
  const podiumParts: Array<{ geo: THREE.BufferGeometry; colorHex: number }> = [
    part(new THREE.CylinderGeometry(1.18, 1.32, 0.16, 8), 0x1e293b, 0, 0.08, 0),
    part(new THREE.CylinderGeometry(1.06, 1.16, 0.12, 8), 0xeab308, 0, 0.22, 0),
    part(new THREE.CylinderGeometry(0.98, 1.0, 0.04, 8), 0x475569, 0, 0.29, 0),
  ];
  for (let i = 0; i < 4; i++) {
    const angle = Math.PI * 0.25 + i * Math.PI * 0.5;
    const bx = Math.cos(angle) * 1.12;
    const bz = Math.sin(angle) * 1.12;
    podiumParts.push(part(new THREE.CylinderGeometry(0.08, 0.1, 0.62, 8), 0x1e293b, bx, 0.38, bz));
    podiumParts.push(part(new THREE.CylinderGeometry(0.086, 0.086, 0.14, 8), 0xeab308, bx, 0.52, bz));
  }

  // 2. Static legs & boots
  const legsParts = [
    part(new THREE.CylinderGeometry(0.11, 0.095, 0.82, 8), 0x1e2f4a, -0.14, 0.48, 0),
    part(new THREE.BoxGeometry(0.18, 0.12, 0.28), 0x111827, -0.14, 0.06, 0.05),
    part(new THREE.CylinderGeometry(0.11, 0.095, 0.82, 8), 0x1e2f4a, 0.14, 0.48, 0),
    part(new THREE.BoxGeometry(0.18, 0.12, 0.28), 0x111827, 0.14, 0.06, 0.05),
  ];

  // 3. Upper torso + vest + belt + brass buckle + epaulettes
  const torsoParts = [
    part(new THREE.CylinderGeometry(0.24, 0.23, 0.08, 10), 0x18181b, 0, 0.04, 0),
    part(new THREE.BoxGeometry(0.1, 0.09, 0.05), 0xd4a017, 0, 0.04, 0.22),
    part(new THREE.BoxGeometry(0.46, 0.56, 0.28), 0xf4f6f8, 0, 0.34, 0),
    part(new THREE.BoxGeometry(0.48, 0.1, 0.3), 0xa3e635, 0, 0.22, 0),
    part(new THREE.BoxGeometry(0.08, 0.52, 0.305), 0xa3e635, -0.14, 0.36, 0),
    part(new THREE.BoxGeometry(0.08, 0.52, 0.305), 0xa3e635, 0.14, 0.36, 0),
    part(new THREE.BoxGeometry(0.14, 0.04, 0.12), 0x16243d, -0.21, 0.62, 0),
    part(new THREE.BoxGeometry(0.14, 0.04, 0.12), 0x16243d, 0.21, 0.62, 0),
  ];

  // 4. Head + neck + peaked cap + visor
  const headParts = [
    part(new THREE.CylinderGeometry(0.08, 0.095, 0.12, 8), 0xc68e65, 0, 0.04, 0),
    part(new THREE.SphereGeometry(0.165, 12, 10), 0xc68e65, 0, 0.2, 0),
    part(new THREE.CylinderGeometry(0.17, 0.168, 0.06, 12), 0xf4f6f8, 0, 0.3, 0),
    part(new THREE.CylinderGeometry(0.195, 0.172, 0.11, 12), 0x16243d, 0, 0.37, 0),
    part(new THREE.BoxGeometry(0.24, 0.025, 0.15), 0x111827, 0, 0.285, 0.155, 0.15),
  ];

  // 5. Left forearm + palm hand
  const leftArmParts = [
    part(new THREE.CylinderGeometry(0.056, 0.048, 0.26, 8), 0xc68e65, 0, -0.12, 0),
    part(new THREE.SphereGeometry(0.055, 8, 8), 0xc68e65, 0, -0.27, 0, 0, 1.2, 0.65, 1.0),
  ];

  // 6. Right forearm + hand + white baton shaft (tip stays separate for red emissive glow)
  const rightArmParts = [
    part(new THREE.CylinderGeometry(0.056, 0.048, 0.26, 8), 0xc68e65, 0, -0.12, 0),
    part(new THREE.SphereGeometry(0.055, 8, 8), 0xc68e65, 0, -0.27, 0),
    part(new THREE.CylinderGeometry(0.026, 0.026, 0.24, 8), 0xf8fafc, 0, -0.34, 0.1, Math.PI * 0.45),
  ];

  const batonTipGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.24, 8);
  batonTipGeo.rotateX(Math.PI * 0.45);
  batonTipGeo.translate(0, -0.37, 0.34);

  const disposeInputs = (arr: Array<{ geo: THREE.BufferGeometry }>) => {
    for (const p of arr) p.geo.dispose();
  };

  const podiumMergedGeo = mergeColoredGeometries(podiumParts);
  const legsMergedGeo = mergeColoredGeometries(legsParts);
  const torsoMergedGeo = mergeColoredGeometries(torsoParts);
  const headMergedGeo = mergeColoredGeometries(headParts);
  const leftArmMergedGeo = mergeColoredGeometries(leftArmParts);
  const rightArmMergedGeo = mergeColoredGeometries(rightArmParts);

  disposeInputs(podiumParts);
  disposeInputs(legsParts);
  disposeInputs(torsoParts);
  disposeInputs(headParts);
  disposeInputs(leftArmParts);
  disposeInputs(rightArmParts);

  sharedPoliceAssets = {
    podiumMergedGeo,
    legsMergedGeo,
    torsoMergedGeo,
    headMergedGeo,
    leftArmMergedGeo,
    rightArmMergedGeo,
    batonTipGeo,
    vertexMat: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.68,
      metalness: 0.08,
    }),
    batonRedMat: new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xb91c1c,
      emissiveIntensity: 0.75,
      roughness: 0.3,
    }),
  };
  return sharedPoliceAssets;
}

let sharedUpperArmGeo: THREE.CylinderGeometry | null = null;
let sharedShirtMat: THREE.MeshStandardMaterial | null = null;

/**
 * Builds an articulated Indian Traffic Police officer standing safely on a
 * black-and-yellow striped corner podium beside a junction intersection.
 * Bottom of podium sits flush at y = 0.
 * Shared merged geometries keep all 12 officers under ~108 draw calls total.
 */
export function buildTrafficPoliceOfficer(
  x: number,
  z: number,
  facingAngle: number
): TrafficPoliceBundle {
  const assets = getSharedPoliceAssets();
  if (!sharedUpperArmGeo) sharedUpperArmGeo = new THREE.CylinderGeometry(0.065, 0.058, 0.28, 8);
  if (!sharedShirtMat) sharedShirtMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.76 });

  const disposables: Array<{ dispose: () => void }> = [];
  const root = new THREE.Group();
  root.position.set(x, 0, z);

  // 1. Batched striped octagonal podium & corner bollards (1 draw call)
  const podiumMesh = new THREE.Mesh(assets.podiumMergedGeo, assets.vertexMat);
  podiumMesh.castShadow = true;
  podiumMesh.receiveShadow = true;
  root.add(podiumMesh);

  // 2. Articulated Traffic Police Officer figure (hero scale 1.38x)
  const officer = new THREE.Group();
  officer.position.y = 0.31;
  officer.scale.setScalar(1.38);
  officer.rotation.y = facingAngle;
  root.add(officer);

  const legsMesh = new THREE.Mesh(assets.legsMergedGeo, assets.vertexMat);
  legsMesh.castShadow = true;
  officer.add(legsMesh);

  const bodyPivot = new THREE.Group();
  bodyPivot.position.y = 0.9;
  officer.add(bodyPivot);

  const torsoMesh = new THREE.Mesh(assets.torsoMergedGeo, assets.vertexMat);
  torsoMesh.castShadow = true;
  bodyPivot.add(torsoMesh);

  const headPivot = new THREE.Group();
  headPivot.position.y = 0.64;
  bodyPivot.add(headPivot);

  const headMesh = new THREE.Mesh(assets.headMergedGeo, assets.vertexMat);
  headMesh.castShadow = true;
  headPivot.add(headMesh);

  // Left arm (stop palm signal)
  const leftShoulder = new THREE.Group();
  leftShoulder.position.set(-0.29, 0.56, 0);
  bodyPivot.add(leftShoulder);
  const lUpper = new THREE.Mesh(sharedUpperArmGeo, sharedShirtMat);
  lUpper.position.y = -0.13;
  lUpper.castShadow = true;
  leftShoulder.add(lUpper);

  const leftElbow = new THREE.Group();
  leftElbow.position.set(0, -0.27, 0);
  leftShoulder.add(leftElbow);
  leftElbow.add(new THREE.Mesh(assets.leftArmMergedGeo, assets.vertexMat));

  // Right arm (reflective baton wave signal)
  const rightShoulder = new THREE.Group();
  rightShoulder.position.set(0.29, 0.56, 0);
  bodyPivot.add(rightShoulder);
  const rUpper = new THREE.Mesh(sharedUpperArmGeo, sharedShirtMat);
  rUpper.position.y = -0.13;
  rUpper.castShadow = true;
  rightShoulder.add(rUpper);

  const rightElbow = new THREE.Group();
  rightElbow.position.set(0, -0.27, 0);
  rightShoulder.add(rightElbow);
  rightElbow.add(new THREE.Mesh(assets.rightArmMergedGeo, assets.vertexMat));
  rightElbow.add(new THREE.Mesh(assets.batonTipGeo, assets.batonRedMat));

  return {
    group: root,
    bodyPivot,
    headPivot,
    leftShoulder,
    rightShoulder,
    leftElbow,
    rightElbow,
    disposables,
  };
}

/**
 * Animates the officer's posture & hand gestures smoothly in sync with the junction's real signal phase.
 */
export function updateTrafficPoliceOfficer(
  officer: TrafficPoliceBundle,
  phase: SignalPhase,
  emergencyOverride: boolean,
  timeSec: number,
  phaseOffset: number
): void {
  const t = timeSec + phaseOffset;

  if (emergencyOverride) {
    // Urgent brisk clear-way waving gesture toward the emergency corridor
    const fast = Math.sin(t * 7.5);
    officer.bodyPivot.rotation.y = Math.sin(t * 2.2) * 0.25;
    officer.headPivot.rotation.y = Math.sin(t * 3.0) * 0.28;
    officer.rightShoulder.rotation.set(-1.35 + fast * 0.28, 0, -0.35 + fast * 0.2);
    officer.rightElbow.rotation.set(-0.55 - Math.abs(fast) * 0.45, 0, 0);
    // Left arm firmly extended palm-out stopping cross traffic
    officer.leftShoulder.rotation.set(-1.45, 0, 0.45);
    officer.leftElbow.rotation.set(-0.2, 0, 0);
    return;
  }

  switch (phase) {
    case 'NS_GREEN': {
      // Face slightly to monitor North-South flow; right baton waves proceed, left holds EW stop
      const wave = Math.sin(t * 4.2);
      officer.bodyPivot.rotation.y = 0.22 + Math.sin(t * 0.7) * 0.1;
      officer.headPivot.rotation.y = Math.sin(t * 1.15) * 0.25;
      officer.rightShoulder.rotation.set(-1.1 + wave * 0.25, 0, -0.25 + wave * 0.25);
      officer.rightElbow.rotation.set(-0.65 - wave * 0.35, 0, 0);
      officer.leftShoulder.rotation.set(-1.48, 0, 0.28);
      officer.leftElbow.rotation.set(-0.35, 0, 0);
      break;
    }
    case 'EW_GREEN': {
      // Face East-West flow; right baton beckons East-West, left holds NS stop
      const wave = Math.sin(t * 4.2);
      officer.bodyPivot.rotation.y = -0.35 + Math.sin(t * 0.7) * 0.1;
      officer.headPivot.rotation.y = Math.sin(t * 1.2) * 0.28;
      officer.rightShoulder.rotation.set(-1.1 + wave * 0.25, 0, -0.45 + wave * 0.22);
      officer.rightElbow.rotation.set(-0.65 - wave * 0.35, 0, 0);
      officer.leftShoulder.rotation.set(-1.48, 0, 0.18);
      officer.leftElbow.rotation.set(-0.35, 0, 0);
      break;
    }
    case 'NS_YELLOW':
    case 'EW_YELLOW': {
      // Caution / clearing intersection: both hands lifted oscillating gently
      const sway = Math.sin(t * 6.0);
      officer.bodyPivot.rotation.y = sway * 0.12;
      officer.headPivot.rotation.y = sway * 0.18;
      officer.rightShoulder.rotation.set(-2.25, 0, -0.35 + sway * 0.25);
      officer.rightElbow.rotation.set(-0.4, 0, 0);
      officer.leftShoulder.rotation.set(-2.15, 0, 0.35 - sway * 0.25);
      officer.leftElbow.rotation.set(-0.35, 0, 0);
      break;
    }
    case 'ALL_RED_TO_EW':
    case 'ALL_RED_TO_NS':
    default: {
      // Full halt gesture: both arms straight out stopping all approaches
      officer.bodyPivot.rotation.y = Math.sin(t * 1.4) * 0.16;
      officer.headPivot.rotation.y = Math.sin(t * 2.0) * 0.24;
      officer.rightShoulder.rotation.set(-1.52, 0, -0.52);
      officer.rightElbow.rotation.set(-0.12, 0, 0);
      officer.leftShoulder.rotation.set(-1.52, 0, 0.52);
      officer.leftElbow.rotation.set(-0.12, 0, 0);
      break;
    }
  }
}
