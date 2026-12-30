import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Vehicle, VehicleType } from '../simulation/types';
import { mergeColoredGeometries, mergeGroupMeshesByMaterial } from './meshBatcher';

export interface VehicleMeshBundle {
  poolKey: string;
  group: THREE.Group;
  suspensionGroup: THREE.Group;
  detailGroup: THREE.Group;
  wheels: THREE.Object3D[];
  frontWheelPivots: THREE.Object3D[];
  brakeMeshes: THREE.Mesh[];
  leftIndicatorMeshes: THREE.Mesh[];
  rightIndicatorMeshes: THREE.Mesh[];
  isBrakeLit: boolean;
  activeIndicator: 'LEFT' | 'RIGHT' | 'NONE';
  shadowMesh: THREE.Mesh;
  headlightBeam: THREE.Mesh;
  redBeacon?: THREE.MeshStandardMaterial;
  blueBeacon?: THREE.MeshStandardMaterial;
}

// Geometry caches — created ONCE per unique dimension across the entire simulation
const boxGeoCache = new Map<string, THREE.BoxGeometry>();
const roundedBoxCache = new Map<string, THREE.ExtrudeGeometry>();
const sphereGeoCache = new Map<string, THREE.SphereGeometry>();
const bodyMatCache = new Map<string, THREE.MeshStandardMaterial>();
const shadowMatCache = new WeakMap<THREE.CanvasTexture, THREE.MeshBasicMaterial>();

function getBoxGeo(w: number, h: number, d: number): THREE.BoxGeometry {
  const key = `${w.toFixed(3)}x${h.toFixed(3)}x${d.toFixed(3)}`;
  let geo = boxGeoCache.get(key);
  if (!geo) {
    geo = new THREE.BoxGeometry(w, h, d);
    boxGeoCache.set(key, geo);
  }
  return geo;
}

/** Cached rounded-corner beveled body hull oriented along +Z forward, centered at (0,0,0) */
function getRoundedHullGeo(
  w: number,
  h: number,
  d: number,
  radius = 0.14,
  bevel = 0.055
): THREE.ExtrudeGeometry {
  const key = `${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}x${radius.toFixed(2)}x${bevel.toFixed(2)}`;
  let geo = roundedBoxCache.get(key);
  if (!geo) {
    const hw = Math.max(0.05, w * 0.5 - bevel);
    const hd = Math.max(0.05, d * 0.5 - bevel);
    const r = Math.min(radius, hw * 0.45, hd * 0.45);
    const shape = new THREE.Shape();
    shape.moveTo(-hw + r, -hd);
    shape.lineTo(hw - r, -hd);
    shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
    shape.lineTo(hw, hd - r);
    shape.quadraticCurveTo(hw, hd, hw - r, hd);
    shape.lineTo(-hw + r, hd);
    shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
    shape.lineTo(-hw, -hd + r);
    shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);

    const depth = Math.max(0.06, h - bevel * 2);
    geo = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 2,
      curveSegments: 4,
    });
    geo.rotateX(-Math.PI / 2);
    geo.center();
    roundedBoxCache.set(key, geo);
  }
  return geo;
}

/** Cached tapered greenhouse/cabin profile for realistic windshields (faces +Z forward) */
const cabinGeoCache = new Map<string, THREE.ExtrudeGeometry>();
function getTaperedCabinGeo(
  width: number,
  height: number,
  bottomLen: number,
  topLen: number,
  frontSlope = 0.36
): THREE.ExtrudeGeometry {
  const key = `${width.toFixed(2)}x${height.toFixed(2)}x${bottomLen.toFixed(2)}x${topLen.toFixed(2)}x${frontSlope.toFixed(2)}`;
  let geo = cabinGeoCache.get(key);
  if (!geo) {
    const hbl = bottomLen * 0.5;
    const htl = topLen * 0.5;
    const rearOff = -hbl + (bottomLen - topLen) * (1 - frontSlope);
    const s = new THREE.Shape();
    s.moveTo(-hbl, 0);
    s.lineTo(hbl, 0);
    s.lineTo(rearOff + topLen, height);
    s.lineTo(rearOff, height);
    s.closePath();

    geo = new THREE.ExtrudeGeometry(s, {
      depth: width,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.03,
      bevelSegments: 1,
    });
    // Extruded along +Z; rotate so shape X maps to world Z (+Z front) and extrusion maps to world X (width)
    geo.translate(0, -height * 0.5, -width * 0.5);
    geo.rotateY(-Math.PI / 2);
    cabinGeoCache.set(key, geo);
  }
  return geo;
}

function getSphereGeo(radius: number, wSeg = 8, hSeg = 6): THREE.SphereGeometry {
  const key = `${radius.toFixed(3)}x${wSeg}x${hSeg}`;
  let geo = sphereGeoCache.get(key);
  if (!geo) {
    geo = new THREE.SphereGeometry(radius, wSeg, hSeg);
    sphereGeoCache.set(key, geo);
  }
  return geo;
}

function getBodyMat(color: string): THREE.MeshStandardMaterial {
  let mat = bodyMatCache.get(color);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(color),
      roughness: 0.30,
      metalness: 0.48,
    });
    bodyMatCache.set(color, mat);
  }
  return mat;
}

function getShadowMat(tex: THREE.CanvasTexture): THREE.MeshBasicMaterial {
  let mat = shadowMatCache.get(tex);
  if (!mat) {
    mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      opacity: 0.65,
    });
    shadowMatCache.set(tex, mat);
  }
  return mat;
}

// Wheel cylinders (tires + metallic rims)
const sharedGeo = {
  wheel: new THREE.CylinderGeometry(0.32, 0.32, 0.25, 12),
  wheelHeavy: new THREE.CylinderGeometry(0.4, 0.4, 0.32, 12),
  wheelSmall: new THREE.CylinderGeometry(0.25, 0.25, 0.14, 10),
  wheelScooter: new THREE.CylinderGeometry(0.2, 0.2, 0.13, 10),
  wheelAuto: new THREE.CylinderGeometry(0.22, 0.22, 0.16, 10),
  rim: new THREE.CylinderGeometry(0.19, 0.19, 0.27, 10),
  rimHeavy: new THREE.CylinderGeometry(0.24, 0.24, 0.34, 10),
  hub: new THREE.CylinderGeometry(0.08, 0.08, 0.29, 8),
  hubHeavy: new THREE.CylinderGeometry(0.1, 0.1, 0.36, 8),
  shadowPlane: new THREE.PlaneGeometry(1, 1),
  lightUnit: getBoxGeo(0.34, 0.14, 0.08),
};
sharedGeo.wheel.rotateZ(Math.PI / 2);
sharedGeo.wheelHeavy.rotateZ(Math.PI / 2);
sharedGeo.wheelSmall.rotateZ(Math.PI / 2);
sharedGeo.wheelScooter.rotateZ(Math.PI / 2);
sharedGeo.wheelAuto.rotateZ(Math.PI / 2);
sharedGeo.rim.rotateZ(Math.PI / 2);
sharedGeo.rimHeavy.rotateZ(Math.PI / 2);
sharedGeo.hub.rotateZ(Math.PI / 2);
sharedGeo.hubHeavy.rotateZ(Math.PI / 2);
sharedGeo.shadowPlane.rotateX(-Math.PI / 2);

const tireMat = new THREE.MeshStandardMaterial({ color: 0x161b22, roughness: 0.9, metalness: 0.05 });
const rimMat = new THREE.MeshStandardMaterial({ color: 0xdbe4ee, roughness: 0.24, metalness: 0.85 });
const wheelMergedMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.46,
  metalness: 0.42,
});
const wheelStdMergedGeo = mergeColoredGeometries([
  { geo: sharedGeo.wheel, colorHex: 0x161b22 },
  { geo: sharedGeo.rim, colorHex: 0xdbe4ee },
  { geo: sharedGeo.hub, colorHex: 0x2a3340 },
]);
const wheelHeavyMergedGeo = mergeColoredGeometries([
  { geo: sharedGeo.wheelHeavy, colorHex: 0x161b22 },
  { geo: sharedGeo.rimHeavy, colorHex: 0xdbe4ee },
  { geo: sharedGeo.hubHeavy, colorHex: 0x2a3340 },
]);
const bodyStaticMergedMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.4,
  metalness: 0.28,
});
const detailStaticMergedMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.48,
  metalness: 0.34,
});
const glassMat = new THREE.MeshStandardMaterial({
  color: 0x0f172a,
  roughness: 0.08,
  metalness: 0.78,
});
const trimMat = new THREE.MeshStandardMaterial({ color: 0x2a3340, roughness: 0.56, metalness: 0.35 });
const creamMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.38, metalness: 0.12 });
const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.26, metalness: 0.18 });
const helmetWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.16, metalness: 0.18 });
const helmetLightMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.24 });
const autoGreenMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.56, metalness: 0.1 });
const autoYellowMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.34, metalness: 0.2 });
const autoCanopyMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.88, metalness: 0.04 });
const headlightMat = new THREE.MeshStandardMaterial({
  color: 0xfefce8,
  emissive: 0xfef08a,
  emissiveIntensity: 0.85,
  roughness: 0.18,
});

function makeHeadlightBeamTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, 96, 128);
  const grad = ctx.createLinearGradient(0, 128, 0, 0);
  grad.addColorStop(0.0, 'rgba(255, 245, 200, 0.88)');
  grad.addColorStop(0.35, 'rgba(255, 240, 180, 0.42)');
  grad.addColorStop(1.0, 'rgba(255, 240, 180, 0.0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(32, 128);
  ctx.lineTo(64, 128);
  ctx.lineTo(94, 0);
  ctx.lineTo(2, 0);
  ctx.closePath();
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const headlightBeamGeo = new THREE.PlaneGeometry(1, 1);
headlightBeamGeo.rotateX(-Math.PI / 2);
const headlightBeamMat = new THREE.MeshBasicMaterial({
  map: makeHeadlightBeamTexture(),
  color: 0xfff3bf,
  transparent: true,
  opacity: 0,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
});

let currentBeamVisible = false;
export function setHeadlightVisualLevel(level: number): void {
  const clamped = Math.max(0, Math.min(1, level));
  headlightMat.emissiveIntensity = 0.5 + clamped * 3.5;
  headlightBeamMat.opacity = clamped * 0.52;
  currentBeamVisible = clamped > 0.05;
}
export function isHeadlightBeamActive(): boolean {
  return currentBeamVisible;
}

const ledDestMat = new THREE.MeshStandardMaterial({
  color: 0xfef3c7,
  emissive: 0xf59e0b,
  emissiveIntensity: 0.9,
  roughness: 0.2,
});
export const brakeLightOffMat = new THREE.MeshStandardMaterial({
  color: 0x991b1b,
  emissive: 0xdc2626,
  emissiveIntensity: 0.28,
  roughness: 0.25,
});
export const brakeLightOnMat = new THREE.MeshStandardMaterial({
  color: 0xef4444,
  emissive: 0xdc2626,
  emissiveIntensity: 2.1,
  roughness: 0.2,
});
export const turnIndicatorOffMat = new THREE.MeshStandardMaterial({
  color: 0x92400e,
  emissive: 0xd97706,
  emissiveIntensity: 0.08,
  roughness: 0.35,
});
export const turnIndicatorOnMat = new THREE.MeshStandardMaterial({
  color: 0xfbbf24,
  emissive: 0xf59e0b,
  emissiveIntensity: 2.6,
  roughness: 0.18,
});
const crossRedMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.38, metalness: 0.08 });
const fireRedMat = new THREE.MeshStandardMaterial({ color: 0xc81e1e, roughness: 0.26, metalness: 0.4 });
const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.18, metalness: 0.9 });
const shutterMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.4, metalness: 0.58 });
const cargoRibMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.5, metalness: 0.25 });
const cargoSteelMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.54, metalness: 0.18 });
const cityGreenMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.34, metalness: 0.25 });
const miniAmberMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.34, metalness: 0.24 });
const busBlueMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.34, metalness: 0.28 });
const lorryCabMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.34, metalness: 0.48 });
const riderJacketMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.78 });
const riderAltJacketMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.8 });

const indicatorUnitGeo = getBoxGeo(0.18, 0.12, 0.12);

// Local vehicle faces +Z (+Y up), so +X is driver's LEFT and -X is driver's RIGHT.
function addTurnIndicators(
  group: THREE.Group,
  leftList: THREE.Mesh[],
  rightList: THREE.Mesh[],
  halfWidth: number,
  y: number,
  frontZ: number,
  rearZ: number
) {
  for (const z of [frontZ, rearZ]) {
    const leftMesh = new THREE.Mesh(indicatorUnitGeo, turnIndicatorOffMat);
    leftMesh.position.set(halfWidth, y, z);
    group.add(leftMesh);
    leftList.push(leftMesh);

    const rightMesh = new THREE.Mesh(indicatorUnitGeo, turnIndicatorOffMat);
    rightMesh.position.set(-halfWidth, y, z);
    group.add(rightMesh);
    rightList.push(rightMesh);
  }
}

export function getVehiclePoolKey(v: Vehicle): string {
  return `${v.type}:${v.color}`;
}

const rearAxleGeoCache = new Map<string, THREE.BufferGeometry>();
function getRearAxleGeo(halfTrack: number, kind: 'std' | 'heavy' | 'auto'): THREE.BufferGeometry {
  const key = `${kind}|${halfTrack.toFixed(3)}`;
  let cached = rearAxleGeoCache.get(key);
  if (!cached) {
    const base =
      kind === 'heavy'
        ? wheelHeavyMergedGeo
        : kind === 'std'
          ? wheelStdMergedGeo
          : sharedGeo.wheelAuto;
    const left = base.clone();
    left.translate(-halfTrack, 0, 0);
    const right = base.clone();
    right.translate(halfTrack, 0, 0);
    const merged = mergeGeometries([left, right], false);
    left.dispose();
    right.dispose();
    if (!merged) throw new Error('Failed to merge rear wheel axle');
    merged.computeBoundingSphere();
    cached = merged;
    rearAxleGeoCache.set(key, cached);
  }
  return cached;
}

function addRearAxle(
  parent: THREE.Group,
  wheels: THREE.Object3D[],
  halfTrack: number,
  y: number,
  z: number,
  kind: 'std' | 'heavy' | 'auto' = 'std'
) {
  const mat = kind === 'auto' ? tireMat : wheelMergedMat;
  const axleMesh = new THREE.Mesh(getRearAxleGeo(halfTrack, kind), mat);
  axleMesh.position.set(0, y, z);
  parent.add(axleMesh);
  wheels.push(axleMesh);
}

function addWheel(
  parent: THREE.Group,
  wheels: THREE.Object3D[],
  frontWheelPivots: THREE.Object3D[],
  x: number,
  y: number,
  z: number,
  kind: 'std' | 'heavy' | 'small' | 'scooter' | 'auto' = 'std',
  isFront = false
) {
  const pivot = new THREE.Group();
  pivot.position.set(x, y, z);

  const spinGroup = new THREE.Group();
  if (kind === 'std' || kind === 'heavy') {
    const mergedWheel = new THREE.Mesh(
      kind === 'heavy' ? wheelHeavyMergedGeo : wheelStdMergedGeo,
      wheelMergedMat
    );
    spinGroup.add(mergedWheel);
  } else {
    const geo =
      kind === 'small'
        ? sharedGeo.wheelSmall
        : kind === 'scooter'
          ? sharedGeo.wheelScooter
          : sharedGeo.wheelAuto;
    spinGroup.add(new THREE.Mesh(geo, tireMat));
  }
  pivot.add(spinGroup);
  parent.add(pivot);
  wheels.push(spinGroup);
  if (isFront) frontWheelPivots.push(pivot);
}

/**
 * Builds realistic multi-part procedural 3D vehicles facing +Z at rotation.y = 0.
 * Features:
 * - Rounded beveled body silhouettes & tapered windshields (not plain boxes)
 * - suspensionGroup for realistic braking dive / acceleration squat & road bounce
 * - frontWheelPivots for visible front-wheel steering on turns
 * - detailGroup for distance-based LOD culling of mirrors, racks, ribs, and small trims
 * - Fully cached geometries & shared materials for high FPS across 200+ vehicles
 */
export function buildVehicleMesh(
  vehicle: Vehicle,
  contactShadowTex: THREE.CanvasTexture
): VehicleMeshBundle {
  const group = new THREE.Group();
  group.frustumCulled = true;

  const suspensionGroup = new THREE.Group();
  const detailGroup = new THREE.Group();
  suspensionGroup.add(detailGroup);
  group.add(suspensionGroup);

  const wheels: THREE.Object3D[] = [];
  const frontWheelPivots: THREE.Object3D[] = [];
  const brakeMeshes: THREE.Mesh[] = [];
  const leftIndicatorMeshes: THREE.Mesh[] = [];
  const rightIndicatorMeshes: THREE.Mesh[] = [];
  const poolKey = getVehiclePoolKey(vehicle);

  // Grounded contact shadow disc
  const shadowMesh = new THREE.Mesh(sharedGeo.shadowPlane, getShadowMat(contactShadowTex));
  shadowMesh.position.set(0, 0.032, 0);
  shadowMesh.scale.set(vehicle.width * 1.4, 1, vehicle.length * 1.24);
  group.add(shadowMesh);

  // Additive ground headlight beam cone
  const beamLen = vehicle.type === 'motorcycle' || vehicle.type === 'scooter' ? 4.4 : 7.8;
  const beamW = vehicle.type === 'motorcycle' || vehicle.type === 'scooter' ? 2.1 : Math.max(2.9, vehicle.width * 1.9);
  const headlightBeam = new THREE.Mesh(headlightBeamGeo, headlightBeamMat);
  headlightBeam.position.set(0, 0.075, vehicle.length * 0.5 + beamLen * 0.45);
  headlightBeam.scale.set(beamW, 1, beamLen);
  headlightBeam.visible = currentBeamVisible;
  group.add(headlightBeam);

  const bodyMat = getBodyMat(vehicle.color);
  const type: VehicleType = vehicle.type;

  const mergeDynamicMeshList = (list: THREE.Mesh[], mat: THREE.Material) => {
    if (list.length < 2) return;
    suspensionGroup.updateMatrixWorld(true);
    const geos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      if (!g.attributes.normal) g.computeVertexNormals();
      for (const attr of Object.keys(g.attributes)) {
        if (attr !== 'position' && attr !== 'normal') g.deleteAttribute(attr);
      }
      g.applyMatrix4(m.matrix);
      geos.push(g);
    }
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) return;
    merged.computeBoundingSphere();
    for (const m of list) m.parent?.remove(m);
    const combined = new THREE.Mesh(merged, mat);
    suspensionGroup.add(combined);
    list.length = 0;
    list.push(combined);
  };

  // Collapses all static opaque non-glass, non-emissive meshes in a group into ONE vertex-colored draw call
  const mergeStaticOpaqueVertexColored = (
    root: THREE.Group,
    mat: THREE.Material,
    exclude: Set<THREE.Object3D>
  ) => {
    root.updateMatrixWorld(true);
    const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const rel = new THREE.Matrix4();
    const sources: THREE.Mesh[] = [];
    const geos: THREE.BufferGeometry[] = [];
    const tmpColor = new THREE.Color();
    let anyCastShadow = false;
    let anyReceiveShadow = false;

    for (let i = 0; i < root.children.length; i++) {
      const child = root.children[i];
      if (exclude.has(child) || !(child instanceof THREE.Mesh)) continue;
      if (Array.isArray(child.material)) continue;
      const cm = child.material as THREE.MeshStandardMaterial;
      if (cm === glassMat || cm === headlightMat || cm === ledDestMat) continue;
      if (cm.transparent) continue;
      if (
        cm.emissive &&
        cm.emissive.r + cm.emissive.g + cm.emissive.b > 0.001 &&
        cm.emissiveIntensity > 0.2
      ) {
        continue;
      }
      if (!child.geometry || !child.geometry.attributes.position) continue;

      const g = child.geometry.index ? child.geometry.toNonIndexed() : child.geometry.clone();
      if (!g.attributes.normal) g.computeVertexNormals();
      for (const attr of Object.keys(g.attributes)) {
        if (attr !== 'position' && attr !== 'normal') g.deleteAttribute(attr);
      }
      rel.multiplyMatrices(rootInv, child.matrixWorld);
      g.applyMatrix4(rel);
      tmpColor.copy(cm.color ?? new THREE.Color(0xffffff));
      const vCount = g.attributes.position.count;
      const colors = new Float32Array(vCount * 3);
      for (let vi = 0; vi < vCount; vi++) {
        colors[vi * 3] = tmpColor.r;
        colors[vi * 3 + 1] = tmpColor.g;
        colors[vi * 3 + 2] = tmpColor.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geos.push(g);
      sources.push(child);
      if (child.castShadow) anyCastShadow = true;
      if (child.receiveShadow) anyReceiveShadow = true;
    }

    if (sources.length < 2) {
      for (const g of geos) g.dispose();
      return;
    }

    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) return;
    merged.computeBoundingSphere();
    for (const s of sources) s.parent?.remove(s);
    const combined = new THREE.Mesh(merged, mat);
    combined.castShadow = anyCastShadow;
    combined.receiveShadow = anyReceiveShadow;
    root.add(combined);
  };

  const bundle = (redBeacon?: THREE.MeshStandardMaterial, blueBeacon?: THREE.MeshStandardMaterial): VehicleMeshBundle => {
    // Collapse paired dynamic lights (2 brakes -> 1, 2 left/right indicators -> 1 each)
    mergeDynamicMeshList(brakeMeshes, brakeLightOffMat);
    mergeDynamicMeshList(leftIndicatorMeshes, turnIndicatorOffMat);
    mergeDynamicMeshList(rightIndicatorMeshes, turnIndicatorOffMat);

    // Batch LOD detailGroup parts into 1 vertex-colored draw call (mirrors, racks, ribs, shutters, ladders, spare tire)
    if (detailGroup.children.length > 1) {
      mergeStaticOpaqueVertexColored(detailGroup, detailStaticMergedMat, new Set());
      if (detailGroup.children.length > 1) {
        mergeGroupMeshesByMaterial(detailGroup);
      }
    }

    // Batch static body parts inside suspensionGroup (leaving glass, glowing lights, detailGroup, dynamic lights & beacons untouched)
    const exclude = new Set<THREE.Object3D>([detailGroup, ...brakeMeshes, ...leftIndicatorMeshes, ...rightIndicatorMeshes]);
    if (redBeacon || blueBeacon) {
      suspensionGroup.traverse((child) => {
        if (child instanceof THREE.Mesh && (child.material === redBeacon || child.material === blueBeacon)) {
          exclude.add(child);
        }
      });
    }
    mergeStaticOpaqueVertexColored(suspensionGroup, bodyStaticMergedMat, exclude);
    // Merge any remaining duplicate non-opaque/emissive materials (e.g., paired headlights -> 1 draw call)
    mergeGroupMeshesByMaterial(suspensionGroup, { exclude });

    return {
      poolKey, group, suspensionGroup, detailGroup, wheels, frontWheelPivots,
      brakeMeshes, leftIndicatorMeshes, rightIndicatorMeshes,
      isBrakeLit: false, activeIndicator: 'NONE', shadowMesh, headlightBeam, redBeacon, blueBeacon,
    };
  };

  // 1. CAR (rounded sedan with tapered greenhouse & styled bumpers)
  if (type === 'car') {
    const w = 1.84;
    const l = 4.15;
    const hull = new THREE.Mesh(getRoundedHullGeo(w, 0.64, l, 0.24, 0.07), bodyMat);
    hull.position.set(0, 0.62, 0);
    hull.castShadow = true;
    hull.receiveShadow = true;
    suspensionGroup.add(hull);

    const cabin = new THREE.Mesh(getTaperedCabinGeo(w * 0.84, 0.54, l * 0.54, l * 0.36, 0.4), glassMat);
    cabin.position.set(0, 1.18, -0.2);
    suspensionGroup.add(cabin);

    const roof = new THREE.Mesh(getRoundedHullGeo(w * 0.8, 0.1, l * 0.34, 0.14, 0.03), bodyMat);
    roof.position.set(0, 1.46, -0.22);
    suspensionGroup.add(roof);

    // LOD detail: mirrors, grille, door handles
    for (const sx of [-w / 2 - 0.06, w / 2 + 0.06]) {
      const mirror = new THREE.Mesh(getBoxGeo(0.14, 0.1, 0.18), trimMat);
      mirror.position.set(sx, 1.0, 0.48);
      detailGroup.add(mirror);
    }
    const grille = new THREE.Mesh(getBoxGeo(w * 0.52, 0.2, 0.08), trimMat);
    grille.position.set(0, 0.52, l * 0.5 + 0.01);
    detailGroup.add(grille);

    const frontBumper = new THREE.Mesh(getBoxGeo(w * 0.98, 0.2, 0.18), trimMat);
    frontBumper.position.set(0, 0.38, l * 0.5 - 0.04);
    suspensionGroup.add(frontBumper);
    const rearBumper = new THREE.Mesh(getBoxGeo(w * 0.98, 0.2, 0.18), trimMat);
    rearBumper.position.set(0, 0.38, -l * 0.5 + 0.04);
    suspensionGroup.add(rearBumper);

    for (const sx of [-0.62, 0.62]) {
      const hl = new THREE.Mesh(sharedGeo.lightUnit, headlightMat);
      hl.position.set(sx, 0.66, l * 0.5 + 0.01);
      suspensionGroup.add(hl);
      const tl = new THREE.Mesh(sharedGeo.lightUnit, brakeLightOffMat);
      tl.position.set(sx, 0.68, -l * 0.5 - 0.01);
      suspensionGroup.add(tl);
      brakeMeshes.push(tl);
    }

    addTurnIndicators(suspensionGroup, leftIndicatorMeshes, rightIndicatorMeshes, w * 0.5 - 0.12, 0.66, l * 0.5 - 0.03, -l * 0.5 + 0.03);
    addWheel(group, wheels, frontWheelPivots, -0.84, 0.32, 1.25, 'std', true);
    addWheel(group, wheels, frontWheelPivots, 0.84, 0.32, 1.25, 'std', true);
    addRearAxle(group, wheels, 0.84, 0.32, -1.25, 'std');
    return bundle();
  }

  // 1b. SUV (beveled urban SUV with tapered windshield, cladding, chrome rails & spare tire)
  if (type === 'suv') {
    const w = 1.98;
    const l = 4.65;
    const hull = new THREE.Mesh(getRoundedHullGeo(w, 0.8, l, 0.22, 0.07), bodyMat);
    hull.position.set(0, 0.78, 0);
    hull.castShadow = true;
    hull.receiveShadow = true;
    suspensionGroup.add(hull);

    const lowerCladding = new THREE.Mesh(getBoxGeo(w + 0.04, 0.22, l * 0.96), trimMat);
    lowerCladding.position.set(0, 0.44, 0);
    suspensionGroup.add(lowerCladding);

    const cabin = new THREE.Mesh(getTaperedCabinGeo(w * 0.88, 0.6, l * 0.64, l * 0.54, 0.28), glassMat);
    cabin.position.set(0, 1.44, -0.34);
    suspensionGroup.add(cabin);

    const roof = new THREE.Mesh(getRoundedHullGeo(w * 0.86, 0.11, l * 0.54, 0.12, 0.03), bodyMat);
    roof.position.set(0, 1.76, -0.36);
    suspensionGroup.add(roof);

    for (const sx of [-0.66, 0.66]) {
      const rail = new THREE.Mesh(getBoxGeo(0.08, 0.09, l * 0.48), chromeMat);
      rail.position.set(sx, 1.85, -0.36);
      detailGroup.add(rail);
    }
    const spare = new THREE.Mesh(getRoundedHullGeo(0.68, 0.68, 0.22, 0.26, 0.04), tireMat);
    spare.position.set(0, 0.98, -l * 0.5 - 0.1);
    detailGroup.add(spare);

    for (const sx of [-0.68, 0.68]) {
      const hl = new THREE.Mesh(sharedGeo.lightUnit, headlightMat);
      hl.position.set(sx, 0.84, l * 0.5 + 0.01);
      suspensionGroup.add(hl);
      const tl = new THREE.Mesh(sharedGeo.lightUnit, brakeLightOffMat);
      tl.position.set(sx, 0.88, -l * 0.5 - 0.01);
      suspensionGroup.add(tl);
      brakeMeshes.push(tl);
    }

    addTurnIndicators(suspensionGroup, leftIndicatorMeshes, rightIndicatorMeshes, w * 0.5 - 0.1, 0.86, l * 0.5 - 0.02, -l * 0.5 + 0.02);
    addWheel(group, wheels, frontWheelPivots, -0.92, 0.36, 1.42, 'std', true);
    addWheel(group, wheels, frontWheelPivots, 0.92, 0.36, 1.42, 'std', true);
    addRearAxle(group, wheels, 0.92, 0.36, -1.38, 'std');
    return bundle();
  }

  // 2. AUTO RICKSHAW
  if (type === 'auto_rickshaw') {
    const w = 1.34;
    const lowerBase = new THREE.Mesh(getRoundedHullGeo(w, 0.42, 2.25, 0.18, 0.05), autoGreenMat);
    lowerBase.position.set(0, 0.46, -0.18);
    lowerBase.castShadow = true;
    lowerBase.receiveShadow = true;
    suspensionGroup.add(lowerBase);

    const frontCowl = new THREE.Mesh(getRoundedHullGeo(w * 0.72, 0.74, 0.58, 0.18, 0.05), autoYellowMat);
    frontCowl.position.set(0, 0.74, 0.92);
    suspensionGroup.add(frontCowl);

    const yellowBody = new THREE.Mesh(getBoxGeo(w, 0.36, 1.38), autoYellowMat);
    yellowBody.position.set(0, 0.84, -0.58);
    suspensionGroup.add(yellowBody);

    const windshield = new THREE.Mesh(getBoxGeo(w * 0.78, 0.52, 0.08), glassMat);
    windshield.position.set(0, 1.28, 0.78);
    windshield.rotation.x = -0.22;
    suspensionGroup.add(windshield);

    for (const sx of [-w * 0.44, w * 0.44]) {
      const fPillar = new THREE.Mesh(getBoxGeo(0.06, 0.68, 0.06), trimMat);
      fPillar.position.set(sx, 1.3, 0.66);
      detailGroup.add(fPillar);
      const rPillar = new THREE.Mesh(getBoxGeo(0.06, 0.68, 0.06), trimMat);
      rPillar.position.set(sx, 1.3, -1.16);
      detailGroup.add(rPillar);
    }

    const canopy = new THREE.Mesh(getRoundedHullGeo(w * 1.02, 0.2, 2.0, 0.22, 0.06), autoCanopyMat);
    canopy.position.set(0, 1.68, -0.24);
    canopy.castShadow = true;
    suspensionGroup.add(canopy);

    const hl = new THREE.Mesh(getBoxGeo(0.26, 0.18, 0.08), headlightMat);
    hl.position.set(0, 0.66, 1.22);
    suspensionGroup.add(hl);
    for (const sx of [-0.46, 0.46]) {
      const tl = new THREE.Mesh(getBoxGeo(0.22, 0.12, 0.07), brakeLightOffMat);
      tl.position.set(sx, 0.64, -1.32);
      suspensionGroup.add(tl);
      brakeMeshes.push(tl);
    }

    addWheel(group, wheels, frontWheelPivots, 0, 0.22, 1.02, 'auto', true);
    addRearAxle(group, wheels, 0.62, 0.22, -0.82, 'auto');
    return bundle();
  }

  // 3. MOTORCYCLE
  if (type === 'motorcycle') {
    const frame = new THREE.Mesh(getBoxGeo(0.32, 0.44, 1.38), trimMat);
    frame.position.set(0, 0.56, 0);
    frame.castShadow = true;
    suspensionGroup.add(frame);

    const tank = new THREE.Mesh(getRoundedHullGeo(0.4, 0.28, 0.66, 0.12, 0.04), bodyMat);
    tank.position.set(0, 0.8, 0.2);
    suspensionGroup.add(tank);

    const fairing = new THREE.Mesh(getRoundedHullGeo(0.42, 0.34, 0.32, 0.1, 0.04), bodyMat);
    fairing.position.set(0, 0.82, 0.68);
    suspensionGroup.add(fairing);

    const handlebar = new THREE.Mesh(getBoxGeo(0.68, 0.06, 0.08), rimMat);
    handlebar.position.set(0, 0.98, 0.52);
    detailGroup.add(handlebar);

    const torso = new THREE.Mesh(getRoundedHullGeo(0.42, 0.54, 0.34, 0.1, 0.04), riderJacketMat);
    torso.position.set(0, 1.05, -0.05);
    torso.rotation.x = 0.26;
    suspensionGroup.add(torso);

    const helmet = new THREE.Mesh(getSphereGeo(0.16, 10, 8), helmetWhiteMat);
    helmet.position.set(0, 1.44, 0.08);
    suspensionGroup.add(helmet);

    const hl = new THREE.Mesh(getBoxGeo(0.16, 0.12, 0.06), headlightMat);
    hl.position.set(0, 0.78, 0.84);
    suspensionGroup.add(hl);
    const tl = new THREE.Mesh(getBoxGeo(0.16, 0.1, 0.06), brakeLightOffMat);
    tl.position.set(0, 0.74, -0.78);
    suspensionGroup.add(tl);
    brakeMeshes.push(tl);

    addWheel(group, wheels, frontWheelPivots, 0, 0.24, 0.7, 'small', true);
    addWheel(group, wheels, frontWheelPivots, 0, 0.24, -0.68, 'small', false);
    return bundle();
  }

  // 4. SCOOTER
  if (type === 'scooter') {
    const floor = new THREE.Mesh(getBoxGeo(0.44, 0.14, 1.24), trimMat);
    floor.position.set(0, 0.32, 0.04);
    floor.castShadow = true;
    suspensionGroup.add(floor);

    const apron = new THREE.Mesh(getRoundedHullGeo(0.48, 0.68, 0.32, 0.12, 0.04), bodyMat);
    apron.position.set(0, 0.66, 0.56);
    suspensionGroup.add(apron);

    const rearCowling = new THREE.Mesh(getRoundedHullGeo(0.46, 0.42, 0.76, 0.14, 0.04), bodyMat);
    rearCowling.position.set(0, 0.54, -0.34);
    suspensionGroup.add(rearCowling);

    const topBox = new THREE.Mesh(getRoundedHullGeo(0.36, 0.28, 0.32, 0.08, 0.03), trimMat);
    topBox.position.set(0, 0.88, -0.76);
    detailGroup.add(topBox);

    const handlebar = new THREE.Mesh(getBoxGeo(0.6, 0.06, 0.08), rimMat);
    handlebar.position.set(0, 0.96, 0.48);
    detailGroup.add(handlebar);

    const torso = new THREE.Mesh(getRoundedHullGeo(0.36, 0.52, 0.28, 0.08, 0.03), riderAltJacketMat);
    torso.position.set(0, 1.0, -0.14);
    suspensionGroup.add(torso);

    const helmet = new THREE.Mesh(getSphereGeo(0.15, 10, 8), helmetLightMat);
    helmet.position.set(0, 1.4, -0.1);
    suspensionGroup.add(helmet);

    const hl = new THREE.Mesh(getBoxGeo(0.16, 0.12, 0.06), headlightMat);
    hl.position.set(0, 0.76, 0.72);
    suspensionGroup.add(hl);
    const tl = new THREE.Mesh(getBoxGeo(0.18, 0.1, 0.06), brakeLightOffMat);
    tl.position.set(0, 0.62, -0.74);
    suspensionGroup.add(tl);
    brakeMeshes.push(tl);

    addWheel(group, wheels, frontWheelPivots, 0, 0.2, 0.62, 'scooter', true);
    addWheel(group, wheels, frontWheelPivots, 0, 0.2, -0.58, 'scooter', false);
    return bundle();
  }

  // 5. VAN
  if (type === 'van') {
    const w = 1.94;
    const l = 4.86;
    const cargo = new THREE.Mesh(getRoundedHullGeo(w, 1.5, 3.38, 0.16, 0.06), bodyMat);
    cargo.position.set(0, 1.18, -0.68);
    cargo.castShadow = true;
    cargo.receiveShadow = true;
    suspensionGroup.add(cargo);

    const nose = new THREE.Mesh(getRoundedHullGeo(w * 0.94, 0.88, 1.28, 0.2, 0.06), bodyMat);
    nose.position.set(0, 0.82, 1.72);
    suspensionGroup.add(nose);

    const ws = new THREE.Mesh(getBoxGeo(w * 0.86, 0.56, 0.14), glassMat);
    ws.position.set(0, 1.44, 1.38);
    ws.rotation.x = -0.32;
    suspensionGroup.add(ws);

    for (const rz of [-1.4, -0.2]) {
      const rack = new THREE.Mesh(getBoxGeo(w * 0.86, 0.08, 0.12), trimMat);
      rack.position.set(0, 1.98, rz);
      detailGroup.add(rack);
    }

    for (const sx of [-0.66, 0.66]) {
      const hl = new THREE.Mesh(sharedGeo.lightUnit, headlightMat);
      hl.position.set(sx, 0.66, l * 0.5 - 0.05);
      suspensionGroup.add(hl);
      const tl = new THREE.Mesh(sharedGeo.lightUnit, brakeLightOffMat);
      tl.position.set(sx, 0.78, -l * 0.5 + 0.04);
      suspensionGroup.add(tl);
      brakeMeshes.push(tl);
    }

    addTurnIndicators(suspensionGroup, leftIndicatorMeshes, rightIndicatorMeshes, w * 0.5 - 0.1, 0.72, l * 0.5 - 0.08, -l * 0.5 + 0.06);
    addWheel(group, wheels, frontWheelPivots, -0.88, 0.32, 1.56, 'std', true);
    addWheel(group, wheels, frontWheelPivots, 0.88, 0.32, 1.56, 'std', true);
    addRearAxle(group, wheels, 0.88, 0.32, -1.52, 'std');
    return bundle();
  }

  // 6. MINI BUS
  if (type === 'mini_bus') {
    const w = 2.08;
    const l = 5.65;
    const lower = new THREE.Mesh(getRoundedHullGeo(w, 0.9, l, 0.22, 0.06), miniAmberMat);
    lower.position.set(0, 0.78, 0);
    lower.castShadow = true;
    lower.receiveShadow = true;
    suspensionGroup.add(lower);

    const upper = new THREE.Mesh(getRoundedHullGeo(w * 0.98, 0.98, l * 0.98, 0.2, 0.05), creamMat);
    upper.position.set(0, 1.7, 0);
    upper.castShadow = true;
    suspensionGroup.add(upper);

    const windows = new THREE.Mesh(getBoxGeo(w + 0.03, 0.6, l * 0.88), glassMat);
    windows.position.set(0, 1.7, 0.06);
    suspensionGroup.add(windows);

    const acPod = new THREE.Mesh(getRoundedHullGeo(1.12, 0.22, 1.42, 0.16, 0.04), trimMat);
    acPod.position.set(0, 2.28, -0.2);
    detailGroup.add(acPod);

    const dest = new THREE.Mesh(getBoxGeo(0.95, 0.18, 0.06), ledDestMat);
    dest.position.set(0, 2.04, l * 0.5 - 0.03);
    suspensionGroup.add(dest);

    for (const sx of [-0.7, 0.7]) {
      const hl = new THREE.Mesh(sharedGeo.lightUnit, headlightMat);
      hl.position.set(sx, 0.64, l * 0.5 + 0.01);
      suspensionGroup.add(hl);
      const tl = new THREE.Mesh(sharedGeo.lightUnit, brakeLightOffMat);
      tl.position.set(sx, 0.74, -l * 0.5 - 0.01);
      suspensionGroup.add(tl);
      brakeMeshes.push(tl);
    }

    addTurnIndicators(suspensionGroup, leftIndicatorMeshes, rightIndicatorMeshes, w * 0.5 - 0.1, 0.74, l * 0.5 - 0.04, -l * 0.5 + 0.04);
    addWheel(group, wheels, frontWheelPivots, -0.94, 0.32, 1.75, 'std', true);
    addWheel(group, wheels, frontWheelPivots, 0.94, 0.32, 1.75, 'std', true);
    addRearAxle(group, wheels, 0.94, 0.32, -1.7, 'std');
    return bundle();
  }

  // 7. CITY BUS
  if (type === 'city_bus') {
    const w = 2.34;
    const l = 7.75;
    const lower = new THREE.Mesh(getRoundedHullGeo(w, 0.98, l, 0.22, 0.06), cityGreenMat);
    lower.position.set(0, 0.78, 0);
    lower.castShadow = true;
    lower.receiveShadow = true;
    suspensionGroup.add(lower);

    const upper = new THREE.Mesh(getRoundedHullGeo(w * 0.98, 1.2, l * 0.99, 0.2, 0.06), creamMat);
    upper.position.set(0, 1.86, 0);
    upper.castShadow = true;
    suspensionGroup.add(upper);

    const windows = new THREE.Mesh(getBoxGeo(w + 0.03, 0.78, l * 0.92), glassMat);
    windows.position.set(0, 1.85, 0.06);
    suspensionGroup.add(windows);

    const topBand = new THREE.Mesh(getBoxGeo(w * 0.99, 0.16, l * 0.99), cityGreenMat);
    topBand.position.set(0, 2.46, 0);
    suspensionGroup.add(topBand);

    for (const az of [1.25, -1.45]) {
      const pod = new THREE.Mesh(getRoundedHullGeo(1.4, 0.26, 1.52, 0.16, 0.04), trimMat);
      pod.position.set(0, 2.66, az);
      detailGroup.add(pod);
    }

    const dest = new THREE.Mesh(getBoxGeo(1.25, 0.22, 0.06), ledDestMat);
    dest.position.set(0, 2.28, l * 0.5 - 0.01);
    suspensionGroup.add(dest);

    for (const sx of [-0.78, 0.78]) {
      const hl = new THREE.Mesh(sharedGeo.lightUnit, headlightMat);
      hl.position.set(sx, 0.62, l * 0.5 + 0.01);
      suspensionGroup.add(hl);
      const tl = new THREE.Mesh(sharedGeo.lightUnit, brakeLightOffMat);
      tl.position.set(sx, 0.82, -l * 0.5 - 0.01);
      suspensionGroup.add(tl);
      brakeMeshes.push(tl);
    }

    addTurnIndicators(suspensionGroup, leftIndicatorMeshes, rightIndicatorMeshes, w * 0.5 - 0.1, 0.76, l * 0.5 - 0.04, -l * 0.5 + 0.04);
    addWheel(group, wheels, frontWheelPivots, -1.06, 0.36, 2.38, 'heavy', true);
    addWheel(group, wheels, frontWheelPivots, 1.06, 0.36, 2.38, 'heavy', true);
    addRearAxle(group, wheels, 1.06, 0.36, -2.28, 'heavy');
    return bundle();
  }

  // 8. BUS (intercity express coach)
  if (type === 'bus') {
    const w = 2.32;
    const l = 7.45;
    const lower = new THREE.Mesh(getRoundedHullGeo(w, 1.1, l, 0.24, 0.06), busBlueMat);
    lower.position.set(0, 0.88, 0);
    lower.castShadow = true;
    lower.receiveShadow = true;
    suspensionGroup.add(lower);

    const upper = new THREE.Mesh(getRoundedHullGeo(w * 0.98, 1.14, l * 0.98, 0.22, 0.06), creamMat);
    upper.position.set(0, 1.98, 0);
    upper.castShadow = true;
    suspensionGroup.add(upper);

    const windows = new THREE.Mesh(getBoxGeo(w + 0.03, 0.72, l * 0.9), glassMat);
    windows.position.set(0, 1.96, 0.08);
    suspensionGroup.add(windows);

    const roofUnit = new THREE.Mesh(getRoundedHullGeo(1.32, 0.28, 2.22, 0.16, 0.04), trimMat);
    roofUnit.position.set(0, 2.66, -0.4);
    detailGroup.add(roofUnit);

    for (const sx of [-0.78, 0.78]) {
      const hl = new THREE.Mesh(sharedGeo.lightUnit, headlightMat);
      hl.position.set(sx, 0.68, l * 0.5 + 0.01);
      suspensionGroup.add(hl);
      const tl = new THREE.Mesh(sharedGeo.lightUnit, brakeLightOffMat);
      tl.position.set(sx, 0.86, -l * 0.5 - 0.01);
      suspensionGroup.add(tl);
      brakeMeshes.push(tl);
    }

    addTurnIndicators(suspensionGroup, leftIndicatorMeshes, rightIndicatorMeshes, w * 0.5 - 0.1, 0.82, l * 0.5 - 0.04, -l * 0.5 + 0.04);
    addWheel(group, wheels, frontWheelPivots, -1.06, 0.36, 2.28, 'heavy', true);
    addWheel(group, wheels, frontWheelPivots, 1.06, 0.36, 2.28, 'heavy', true);
    addRearAxle(group, wheels, 1.06, 0.36, -2.18, 'heavy');
    return bundle();
  }

  // 9. LORRY
  if (type === 'lorry') {
    const w = 2.34;
    const l = 7.95;

    const chassis = new THREE.Mesh(getBoxGeo(w * 0.86, 0.36, l * 0.96), trimMat);
    chassis.position.set(0, 0.56, 0);
    suspensionGroup.add(chassis);

    const cargo = new THREE.Mesh(getRoundedHullGeo(w, 2.18, 5.48, 0.12, 0.05), cargoSteelMat);
    cargo.position.set(0, 1.82, -1.16);
    cargo.castShadow = true;
    cargo.receiveShadow = true;
    suspensionGroup.add(cargo);

    for (const rz of [-3.4, -2.2, -1.0, 0.2, 1.2]) {
      const rib = new THREE.Mesh(getBoxGeo(w + 0.06, 2.08, 0.14), cargoRibMat);
      rib.position.set(0, 1.82, rz);
      detailGroup.add(rib);
    }

    const cab = new THREE.Mesh(getRoundedHullGeo(w * 0.94, 1.74, 1.9, 0.18, 0.06), lorryCabMat);
    cab.position.set(0, 1.48, 2.86);
    cab.castShadow = true;
    suspensionGroup.add(cab);

    const ws = new THREE.Mesh(getBoxGeo(w * 0.86, 0.68, 0.12), glassMat);
    ws.position.set(0, 1.74, 3.81);
    suspensionGroup.add(ws);

    const visor = new THREE.Mesh(getBoxGeo(w * 0.94, 0.14, 0.32), trimMat);
    visor.position.set(0, 2.26, 3.78);
    detailGroup.add(visor);

    for (const sx of [-0.82, 0.82]) {
      const hl = new THREE.Mesh(sharedGeo.lightUnit, headlightMat);
      hl.position.set(sx, 0.72, 3.84);
      suspensionGroup.add(hl);
      const tl = new THREE.Mesh(sharedGeo.lightUnit, brakeLightOffMat);
      tl.position.set(sx, 0.66, -l * 0.5 + 0.06);
      suspensionGroup.add(tl);
      brakeMeshes.push(tl);
    }

    addTurnIndicators(suspensionGroup, leftIndicatorMeshes, rightIndicatorMeshes, w * 0.5 - 0.08, 0.72, 3.82, -l * 0.5 + 0.08);
    addWheel(group, wheels, frontWheelPivots, -1.08, 0.4, 2.75, 'heavy', true);
    addWheel(group, wheels, frontWheelPivots, 1.08, 0.4, 2.75, 'heavy', true);
    addRearAxle(group, wheels, 1.08, 0.4, -1.7, 'heavy');
    addRearAxle(group, wheels, 1.08, 0.4, -2.7, 'heavy');
    return bundle();
  }

  // 9b. FIRE ENGINE (heavy emergency pumper departing J8 Fire Station)
  if (type === 'fire_engine') {
    const w = 2.46;
    const l = 8.2;

    const chassis = new THREE.Mesh(getBoxGeo(w * 0.9, 0.36, l * 0.98), trimMat);
    chassis.position.set(0, 0.54, 0);
    suspensionGroup.add(chassis);

    const body = new THREE.Mesh(getRoundedHullGeo(w, 1.84, 5.18, 0.14, 0.06), fireRedMat);
    body.position.set(0, 1.56, -1.35);
    body.castShadow = true;
    body.receiveShadow = true;
    suspensionGroup.add(body);

    const cab = new THREE.Mesh(getRoundedHullGeo(w * 0.98, 2.04, 2.46, 0.18, 0.06), fireRedMat);
    cab.position.set(0, 1.66, 2.68);
    cab.castShadow = true;
    suspensionGroup.add(cab);

    const ws = new THREE.Mesh(getBoxGeo(w * 0.9, 0.74, 0.14), glassMat);
    ws.position.set(0, 2.05, 3.9);
    suspensionGroup.add(ws);

    const stripeRear = new THREE.Mesh(getBoxGeo(w + 0.04, 0.24, 5.2), whiteMat);
    stripeRear.position.set(0, 1.15, -1.35);
    suspensionGroup.add(stripeRear);
    const stripeCab = new THREE.Mesh(getBoxGeo(w + 0.02, 0.24, 2.46), whiteMat);
    stripeCab.position.set(0, 1.15, 2.68);
    suspensionGroup.add(stripeCab);

    const bumper = new THREE.Mesh(getRoundedHullGeo(w * 1.04, 0.32, 0.38, 0.08, 0.04), chromeMat);
    bumper.position.set(0, 0.52, l * 0.5 - 0.1);
    suspensionGroup.add(bumper);

    for (const sx of [-w * 0.5 - 0.015, w * 0.5 + 0.015]) {
      for (const sz of [-2.85, -1.35, 0.15]) {
        const shutter = new THREE.Mesh(getBoxGeo(0.04, 1.08, 1.12), shutterMat);
        shutter.position.set(sx, 1.72, sz);
        detailGroup.add(shutter);
      }
    }

    for (const sx of [-0.46, 0.46]) {
      const rail = new THREE.Mesh(getBoxGeo(0.09, 0.14, 6.2), chromeMat);
      rail.position.set(sx, 2.64, -1.05);
      detailGroup.add(rail);
    }
    for (let rz = -3.8; rz <= 1.8; rz += 0.7) {
      const rung = new THREE.Mesh(getBoxGeo(0.92, 0.06, 0.08), chromeMat);
      rung.position.set(0, 2.64, rz);
      detailGroup.add(rung);
    }

    const cannonBase = new THREE.Mesh(getBoxGeo(0.32, 0.26, 0.32), trimMat);
    cannonBase.position.set(0, 2.8, 1.95);
    detailGroup.add(cannonBase);
    const cannonPipe = new THREE.Mesh(getBoxGeo(0.14, 0.14, 0.75), chromeMat);
    cannonPipe.position.set(0, 2.94, 2.25);
    detailGroup.add(cannonPipe);

    const redBeacon = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xff1f1f,
      emissiveIntensity: 2.5,
      roughness: 0.15,
    });
    const blueBeacon = new THREE.MeshStandardMaterial({
      color: 0x3b82f6,
      emissive: 0x2563eb,
      emissiveIntensity: 0.8,
      roughness: 0.15,
    });
    const barBase = new THREE.Mesh(getBoxGeo(1.9, 0.12, 0.36), trimMat);
    barBase.position.set(0, 2.74, 3.12);
    suspensionGroup.add(barBase);
    const beaconL = new THREE.Mesh(getBoxGeo(0.76, 0.18, 0.28), redBeacon);
    beaconL.position.set(-0.52, 2.84, 3.12);
    suspensionGroup.add(beaconL);
    const beaconR = new THREE.Mesh(getBoxGeo(0.76, 0.18, 0.28), blueBeacon);
    beaconR.position.set(0.52, 2.84, 3.12);
    suspensionGroup.add(beaconR);

    for (const sx of [-0.88, 0.88]) {
      const hl = new THREE.Mesh(sharedGeo.lightUnit, headlightMat);
      hl.position.set(sx, 0.78, l * 0.5 - 0.14);
      suspensionGroup.add(hl);
      const tl = new THREE.Mesh(sharedGeo.lightUnit, brakeLightOffMat);
      tl.position.set(sx, 0.74, -l * 0.5 + 0.16);
      suspensionGroup.add(tl);
      brakeMeshes.push(tl);
    }

    addTurnIndicators(suspensionGroup, leftIndicatorMeshes, rightIndicatorMeshes, w * 0.5 - 0.08, 0.82, l * 0.5 - 0.16, -l * 0.5 + 0.16);
    addWheel(group, wheels, frontWheelPivots, -1.12, 0.4, 2.65, 'heavy', true);
    addWheel(group, wheels, frontWheelPivots, 1.12, 0.4, 2.65, 'heavy', true);
    addRearAxle(group, wheels, 1.12, 0.4, -1.75, 'heavy');
    addRearAxle(group, wheels, 1.12, 0.4, -2.75, 'heavy');
    return bundle(redBeacon, blueBeacon);
  }

  // 10. AMBULANCE (beveled clinical white unit with cross emblem & strobe bar)
  const w = 2.15;
  const l = 5.3;

  const box = new THREE.Mesh(getRoundedHullGeo(w, 1.86, l * 0.68, 0.16, 0.06), whiteMat);
  box.position.set(0, 1.38, -0.78);
  box.castShadow = true;
  box.receiveShadow = true;
  suspensionGroup.add(box);

  const cab = new THREE.Mesh(getRoundedHullGeo(w * 0.94, 1.26, l * 0.32, 0.18, 0.05), whiteMat);
  cab.position.set(0, 1.06, 1.72);
  cab.castShadow = true;
  suspensionGroup.add(cab);

  const hood = new THREE.Mesh(getRoundedHullGeo(w * 0.92, 0.68, 0.85, 0.16, 0.05), whiteMat);
  hood.position.set(0, 0.74, 2.24);
  suspensionGroup.add(hood);

  const ws = new THREE.Mesh(getBoxGeo(w * 0.86, 0.52, 0.12), glassMat);
  ws.position.set(0, 1.32, 1.88);
  ws.rotation.x = -0.25;
  suspensionGroup.add(ws);

  const stripe = new THREE.Mesh(getBoxGeo(w + 0.04, 0.22, l * 0.69), crossRedMat);
  stripe.position.set(0, 1.05, -0.78);
  suspensionGroup.add(stripe);

  const sideStripeFront = new THREE.Mesh(getBoxGeo(w * 0.96, 0.18, l * 0.28), crossRedMat);
  sideStripeFront.position.set(0, 0.86, 1.7);
  suspensionGroup.add(sideStripeFront);

  for (const sx of [-w / 2 - 0.02, w / 2 + 0.02]) {
    const vBar = new THREE.Mesh(getBoxGeo(0.03, 0.55, 0.18), crossRedMat);
    vBar.position.set(sx, 1.56, -0.75);
    suspensionGroup.add(vBar);
    const hBar = new THREE.Mesh(getBoxGeo(0.03, 0.18, 0.55), crossRedMat);
    hBar.position.set(sx, 1.56, -0.75);
    suspensionGroup.add(hBar);
  }

  const redBeacon = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xff1f1f,
    emissiveIntensity: 2.2,
    roughness: 0.15,
  });
  const blueBeacon = new THREE.MeshStandardMaterial({
    color: 0x3b82f6,
    emissive: 0x2563eb,
    emissiveIntensity: 0.6,
    roughness: 0.15,
  });

  const barBase = new THREE.Mesh(getBoxGeo(1.55, 0.12, 0.34), trimMat);
  barBase.position.set(0, 2.36, 0.68);
  suspensionGroup.add(barBase);
  const beaconL = new THREE.Mesh(getBoxGeo(0.62, 0.16, 0.26), redBeacon);
  beaconL.position.set(-0.42, 2.44, 0.68);
  suspensionGroup.add(beaconL);
  const beaconR = new THREE.Mesh(getBoxGeo(0.62, 0.16, 0.26), blueBeacon);
  beaconR.position.set(0.42, 2.44, 0.68);
  suspensionGroup.add(beaconR);

  for (const sx of [-0.68, 0.68]) {
    const hl = new THREE.Mesh(sharedGeo.lightUnit, headlightMat);
    hl.position.set(sx, 0.72, l * 0.5 + 0.02);
    suspensionGroup.add(hl);
    const tl = new THREE.Mesh(sharedGeo.lightUnit, brakeLightOffMat);
    tl.position.set(sx, 0.85, -l * 0.5 + 0.06);
    suspensionGroup.add(tl);
    brakeMeshes.push(tl);
  }

  addTurnIndicators(suspensionGroup, leftIndicatorMeshes, rightIndicatorMeshes, w * 0.5 - 0.08, 0.78, l * 0.5, -l * 0.5 + 0.08);
  addWheel(group, wheels, frontWheelPivots, -0.96, 0.32, 1.72, 'std', true);
  addWheel(group, wheels, frontWheelPivots, 0.96, 0.32, 1.72, 'std', true);
  addRearAxle(group, wheels, 0.96, 0.32, -1.55, 'std');

  return bundle(redBeacon, blueBeacon);
}
