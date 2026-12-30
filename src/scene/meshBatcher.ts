import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export interface MergeOptions {
  /** Meshes that must remain untouched (e.g., animated parts, dynamic material swaps, raycast hit meshes). */
  exclude?: Set<THREE.Object3D>;
  /** Optional collector for newly created merged BufferGeometries so they can be disposed cleanly. */
  disposables?: Array<{ dispose: () => void }>;
  /** Preserve original local transform relative to root (default true). */
  bakeRelativeToRoot?: boolean;
}

/**
 * Safely merges static non-animated Mesh children inside a Group that share the
 * exact same Material, castShadow, and receiveShadow flags.
 * Preserves identical PBR appearance, lighting, UVs, and shadows while slashing draw calls.
 */
export function mergeGroupMeshesByMaterial(
  root: THREE.Group,
  options: MergeOptions = {}
): number {
  const { exclude, disposables, bakeRelativeToRoot = true } = options;

  root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4();
  if (bakeRelativeToRoot) {
    rootInv.copy(root.matrixWorld).invert();
  }

  interface Bucket {
    material: THREE.Material;
    castShadow: boolean;
    receiveShadow: boolean;
    geometries: THREE.BufferGeometry[];
    sources: THREE.Mesh[];
  }

  const buckets = new Map<string, Bucket>();
  const relMatrix = new THREE.Matrix4();

  const shouldSkipBranch = (obj: THREE.Object3D): boolean => {
    if (exclude && exclude.has(obj)) return true;
    return false;
  };

  const visit = (obj: THREE.Object3D) => {
    if (shouldSkipBranch(obj)) return;
    if (obj instanceof THREE.Mesh) {
      if (obj instanceof THREE.InstancedMesh) return;
      if (obj instanceof THREE.SkinnedMesh) return;
      if (!obj.visible) return;
      if (Array.isArray(obj.material)) return;
      const mat = obj.material;
      if (!mat) return;
      const geo = obj.geometry;
      if (!geo || !geo.attributes.position) return;

      const key = `${mat.uuid}|${obj.castShadow ? 1 : 0}|${obj.receiveShadow ? 1 : 0}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          material: mat,
          castShadow: obj.castShadow,
          receiveShadow: obj.receiveShadow,
          geometries: [],
          sources: [],
        };
        buckets.set(key, bucket);
      }

      const cloned = geo.index ? geo.toNonIndexed() : geo.clone();
      if (!cloned.attributes.normal) {
        cloned.computeVertexNormals();
      }
      if (bakeRelativeToRoot) {
        relMatrix.multiplyMatrices(rootInv, obj.matrixWorld);
        cloned.applyMatrix4(relMatrix);
      } else {
        cloned.applyMatrix4(obj.matrixWorld);
      }

      bucket.geometries.push(cloned);
      bucket.sources.push(obj);
      return;
    }

    // Recurse on a shallow copy of children
    const children = obj.children;
    for (let i = 0; i < children.length; i++) {
      visit(children[i]);
    }
  };

  visit(root);

  let mergedRemoved = 0;

  for (const bucket of buckets.values()) {
    if (bucket.sources.length < 2) {
      // Nothing to gain from merging a single mesh; dispose temporary clone
      for (const g of bucket.geometries) g.dispose();
      continue;
    }

    // Keep only attributes present in EVERY geometry in this bucket
    const commonAttrs = new Set<string>(Object.keys(bucket.geometries[0].attributes));
    for (let i = 1; i < bucket.geometries.length; i++) {
      const keys = bucket.geometries[i].attributes;
      for (const attr of Array.from(commonAttrs)) {
        if (!keys[attr]) commonAttrs.delete(attr);
      }
    }
    // Always drop tangent/morph attributes if unused
    commonAttrs.delete('tangent');
    if (!commonAttrs.has('position') || !commonAttrs.has('normal')) {
      for (const g of bucket.geometries) g.dispose();
      continue;
    }

    for (const g of bucket.geometries) {
      for (const attr of Object.keys(g.attributes)) {
        if (!commonAttrs.has(attr)) g.deleteAttribute(attr);
      }
    }

    const merged = mergeGeometries(bucket.geometries, false);
    for (const g of bucket.geometries) g.dispose();

    if (!merged) continue;
    merged.computeBoundingSphere();

    // Detach original meshes from their parents
    for (const src of bucket.sources) {
      src.parent?.remove(src);
    }

    const mesh = new THREE.Mesh(merged, bucket.material);
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    root.add(mesh);
    if (disposables) disposables.push(merged);
    mergedRemoved += bucket.sources.length - 1;
  }

  // Prune now-empty nested groups inside root (bottom-up)
  const pruneEmpty = (obj: THREE.Object3D) => {
    for (let i = obj.children.length - 1; i >= 0; i--) {
      const child = obj.children[i];
      if (child instanceof THREE.Group && (!exclude || !exclude.has(child))) {
        pruneEmpty(child);
        if (child.children.length === 0) {
          obj.remove(child);
        }
      }
    }
  };
  pruneEmpty(root);

  return mergedRemoved;
}

/**
 * Merges multiple BufferGeometries with explicit per-part vertex colors into a
 * single vertex-colored BufferGeometry (e.g., tire + metallic rim + hub in 1 draw call).
 */
export function mergeColoredGeometries(
  parts: Array<{ geo: THREE.BufferGeometry; colorHex: number }>
): THREE.BufferGeometry {
  const prepared: THREE.BufferGeometry[] = [];
  const tmpColor = new THREE.Color();

  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    // Strip everything except position & normal for guaranteed merge compatibility
    for (const attr of Object.keys(g.attributes)) {
      if (attr !== 'position' && attr !== 'normal') g.deleteAttribute(attr);
    }
    const count = g.attributes.position.count;
    const colors = new Float32Array(count * 3);
    tmpColor.setHex(part.colorHex);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = tmpColor.r;
      colors[i * 3 + 1] = tmpColor.g;
      colors[i * 3 + 2] = tmpColor.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    prepared.push(g);
  }

  const merged = mergeGeometries(prepared, false);
  for (const g of prepared) g.dispose();
  if (!merged) {
    throw new Error('Failed to merge colored geometries');
  }
  merged.computeBoundingSphere();
  return merged;
}
