import * as THREE from 'three';
import { mergeColoredGeometries, mergeGroupMeshesByMaterial } from './meshBatcher';
import type { ProceduralTextureSet } from './textures';

export interface ParkBuildResult {
  updateParks: (timeSec: number) => void;
  disposables: Array<{ dispose: () => void }>;
}

const PARK_Y = 0.21; // exact top surface of raised park lawn pad

interface WalkerActor {
  pivot: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  centerX: number;
  centerZ: number;
  radius: number;
  speed: number;
  phase: number;
  isChild: boolean;
}

interface SwingActor {
  pivot: THREE.Group;
  phase: number;
  amp: number;
  freq: number;
}

interface SeesawActor {
  beam: THREE.Group;
  phase: number;
  freq: number;
}

interface BallGame {
  ball: THREE.Mesh;
  points: Array<[number, number]>;
  kids: Array<{
    pivot: THREE.Group;
    leftArm: THREE.Group;
    rightArm: THREE.Group;
    rightLeg: THREE.Group;
    baseYaw: number;
  }>;
  phase: number;
  speed: number;
}

interface SeatedPerson {
  headPivot: THREE.Group;
  armPivot: THREE.Group;
  phase: number;
}

interface FountainFX {
  ripples: THREE.Mesh[];
  jets: THREE.Mesh[];
  phase: number;
}

/**
 * Builds two realistic Indian circular urban parks (West Park at x=-22, East Park at x=+22)
 * completely enclosed inside the curb-protected central islands — zero overlap with roads,
 * signals, vehicles, or traffic police.
 */
export function buildCircularParks(
  scene: THREE.Scene,
  textures: ProceduralTextureSet
): ParkBuildResult {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };
  const staticParkGroup = new THREE.Group();
  const dynamicParkExclude = new Set<THREE.Object3D>();
  scene.add(staticParkGroup);

  // Deterministic PRNG for organic landscaping variation
  let seed = 48271;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Shared PBR Materials
  const lawnMat = track(
    new THREE.MeshStandardMaterial({
      map: textures.grassMap,
      color: 0xffffff,
      roughness: 0.94,
      metalness: 0.0,
    })
  );
  const stonePathMat = track(
    new THREE.MeshStandardMaterial({
      map: textures.stonePathMap,
      color: 0xffffff,
      roughness: 0.86,
      metalness: 0.0,
    })
  );
  const graniteMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xc8c2b7,
      roughness: 0.78,
      metalness: 0.04,
    })
  );
  const darkGraniteMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x5c6066,
      roughness: 0.65,
      metalness: 0.08,
    })
  );
  const soilMat = track(
    new THREE.MeshStandardMaterial({
      map: textures.soilMulchMap,
      color: 0xffffff,
      roughness: 0.98,
    })
  );
  const playFloorMat = track(
    new THREE.MeshStandardMaterial({
      map: textures.playFloorMap,
      color: 0xffffff,
      roughness: 0.88,
    })
  );
  const waterMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x2b7cb3,
      roughness: 0.1,
      metalness: 0.6,
      transparent: true,
      opacity: 0.9,
    })
  );
  const rippleMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xdff2ff,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    })
  );
  const jetMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xeaf6ff,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
    })
  );
  const teakMat = track(new THREE.MeshStandardMaterial({ color: 0x8b5a34, roughness: 0.76 }));
  const castIronMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e252d, roughness: 0.42, metalness: 0.72 })
  );
  const lampGlowMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xfff8e1,
      emissive: 0xffd57e,
      emissiveIntensity: 0.75,
      roughness: 0.2,
    })
  );
  const bollardMat = track(
    new THREE.MeshStandardMaterial({ color: 0x374151, roughness: 0.5, metalness: 0.55 })
  );
  const pillarCreamMat = track(new THREE.MeshStandardMaterial({ color: 0xebe3d3, roughness: 0.74 }));
  const timberRoofMat = track(new THREE.MeshStandardMaterial({ color: 0x6f4b2f, roughness: 0.82 }));
  const trashGreenMat = track(new THREE.MeshStandardMaterial({ color: 0x2d6a4f, roughness: 0.6 }));

  // Playground painted steel & plastic materials
  const pgBlueMat = track(new THREE.MeshStandardMaterial({ color: 0x1d6fa5, roughness: 0.36, metalness: 0.15 }));
  const pgCoralMat = track(new THREE.MeshStandardMaterial({ color: 0xd95f43, roughness: 0.38, metalness: 0.12 }));
  const pgAmberMat = track(new THREE.MeshStandardMaterial({ color: 0xd99b26, roughness: 0.38, metalness: 0.12 }));
  const pgTealMat = track(new THREE.MeshStandardMaterial({ color: 0x227c70, roughness: 0.38, metalness: 0.15 }));
  const pgSteelMat = track(new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.32, metalness: 0.76 }));
  const ballWhiteMat = track(new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }));
  const ballRedMat = track(new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.4 }));

  // Shared human character materials
  const skinTones = [
    track(new THREE.MeshStandardMaterial({ color: 0xc8926a, roughness: 0.68 })),
    track(new THREE.MeshStandardMaterial({ color: 0xaa734b, roughness: 0.68 })),
    track(new THREE.MeshStandardMaterial({ color: 0xd8a882, roughness: 0.68 })),
    track(new THREE.MeshStandardMaterial({ color: 0x8e5d3b, roughness: 0.7 })),
  ];
  const hairMat = track(new THREE.MeshStandardMaterial({ color: 0x1b1714, roughness: 0.82 }));
  const shoeMat = track(new THREE.MeshStandardMaterial({ color: 0x272b33, roughness: 0.6 }));
  const shirtMats = [
    0x2563eb, 0xd97706, 0x059669, 0xdc2626, 0x7c3aed, 0x0891b2, 0xe11d48, 0xf59e0b, 0x475569, 0x16a34a,
  ].map((hex) => track(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.76 })));
  const pantMats = [
    0x1e293b, 0x334155, 0x1e3a5f, 0x4b5563, 0x5c4738, 0x3b2f2f,
  ].map((hex) => track(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.82 })));

  // Animated actor registries
  const walkers: WalkerActor[] = [];
  const swings: SwingActor[] = [];
  const seesaws: SeesawActor[] = [];
  const ballGames: BallGame[] = [];
  const seatedPeople: SeatedPerson[] = [];
  const fountains: FountainFX[] = [];

  // Shared geometry helpers for people (realistic human proportions, pivoted bottom-center at feet y=0)
  const humanLegGeo = track(new THREE.CylinderGeometry(0.068, 0.056, 0.44, 7));
  const humanShoeGeo = track(new THREE.BoxGeometry(0.11, 0.07, 0.19));
  const humanTorsoGeo = track(new THREE.BoxGeometry(0.32, 0.44, 0.19));
  const humanArmGeo = track(new THREE.CylinderGeometry(0.048, 0.042, 0.36, 7));
  const humanHeadGeo = track(new THREE.SphereGeometry(0.125, 10, 8));
  const humanHairGeo = track(new THREE.SphereGeometry(0.128, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.58));
  const humanHandGeo = track(new THREE.SphereGeometry(0.042, 6, 6));

  const shirtHexes = [
    0x2563eb, 0xd97706, 0x059669, 0xdc2626, 0x7c3aed, 0x0891b2, 0xe11d48, 0xf59e0b, 0x475569, 0x16a34a,
  ];
  const pantHexes = [0x1e293b, 0x334155, 0x1e3a5f, 0x4b5563, 0x5c4738, 0x3b2f2f];
  const skinHexes = [0xc8926a, 0xaa734b, 0xd8a882, 0x8e5d3b];
  const personVertexMat = track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.74 }));
  const legLimbCache = new Map<number, THREE.BufferGeometry>();
  const armLimbCache = new Map<string, THREE.BufferGeometry>();
  const headLimbCache = new Map<number, THREE.BufferGeometry>();

  const getLegGeo = (pantHex: number) => {
    let g = legLimbCache.get(pantHex);
    if (!g) {
      const l = humanLegGeo.clone();
      l.translate(0, -0.22, 0);
      const s = humanShoeGeo.clone();
      s.translate(0, -0.44, 0.04);
      g = track(mergeColoredGeometries([
        { geo: l, colorHex: pantHex },
        { geo: s, colorHex: 0x272b33 },
      ]));
      l.dispose();
      s.dispose();
      legLimbCache.set(pantHex, g);
    }
    return g;
  };
  const getArmGeo = (shirtHex: number, skinHex: number) => {
    const key = `${shirtHex}|${skinHex}`;
    let g = armLimbCache.get(key);
    if (!g) {
      const a = humanArmGeo.clone();
      a.translate(0, -0.15, 0);
      const h = humanHandGeo.clone();
      h.translate(0, -0.35, 0);
      g = track(mergeColoredGeometries([
        { geo: a, colorHex: shirtHex },
        { geo: h, colorHex: skinHex },
      ]));
      a.dispose();
      h.dispose();
      armLimbCache.set(key, g);
    }
    return g;
  };
  const getHeadGeo = (skinHex: number) => {
    let g = headLimbCache.get(skinHex);
    if (!g) {
      const hd = humanHeadGeo.clone();
      hd.translate(0, 0.12, 0);
      const hr = humanHairGeo.clone();
      hr.translate(0, 0.135, -0.01);
      g = track(mergeColoredGeometries([
        { geo: hd, colorHex: skinHex },
        { geo: hr, colorHex: 0x1b1714 },
      ]));
      hd.dispose();
      hr.dispose();
      headLimbCache.set(skinHex, g);
    }
    return g;
  };

  void skinTones;
  void hairMat;
  void shoeMat;
  void pantMats;

  const createPerson = (
    scale: number,
    shirtIdx: number,
    pantIdx: number,
    skinIdx: number,
    seated = false
  ) => {
    const pivot = new THREE.Group();
    pivot.scale.setScalar(scale);

    const sIdx = shirtIdx % shirtMats.length;
    const pIdx = pantIdx % pantHexes.length;
    const kIdx = skinIdx % skinHexes.length;
    const shirt = shirtMats[sIdx];
    const legGeo = getLegGeo(pantHexes[pIdx]);
    const armGeo = getArmGeo(shirtHexes[sIdx], skinHexes[kIdx]);
    const headGeo = getHeadGeo(skinHexes[kIdx]);

    const leftLeg = new THREE.Group();
    const rightLeg = new THREE.Group();
    const leftArm = new THREE.Group();
    const rightArm = new THREE.Group();
    const headPivot = new THREE.Group();

    const hipY = seated ? 0.42 : 0.48;
    leftLeg.position.set(-0.085, hipY, 0);
    rightLeg.position.set(0.085, hipY, 0);

    const lMesh = new THREE.Mesh(legGeo, personVertexMat);
    lMesh.castShadow = true;
    leftLeg.add(lMesh);
    const rMesh = new THREE.Mesh(legGeo, personVertexMat);
    rMesh.castShadow = true;
    rightLeg.add(rMesh);

    if (seated) {
      leftLeg.rotation.x = -Math.PI * 0.46;
      rightLeg.rotation.x = -Math.PI * 0.46;
    }

    pivot.add(leftLeg, rightLeg);

    const torso = new THREE.Mesh(humanTorsoGeo, shirt);
    torso.position.y = hipY + 0.22;
    torso.castShadow = true;
    pivot.add(torso);

    headPivot.position.y = hipY + 0.47;
    const head = new THREE.Mesh(headGeo, personVertexMat);
    head.castShadow = true;
    headPivot.add(head);
    pivot.add(headPivot);

    leftArm.position.set(-0.205, hipY + 0.4, 0);
    rightArm.position.set(0.205, hipY + 0.4, 0);
    leftArm.add(new THREE.Mesh(armGeo, personVertexMat));
    rightArm.add(new THREE.Mesh(armGeo, personVertexMat));
    pivot.add(leftArm, rightArm);

    return { pivot, leftLeg, rightLeg, leftArm, rightArm, headPivot };
  };

  // Bench builder (realistic slatted teak + cast-iron legs, facing local +Z)
  const benchSeatGeo = track(new THREE.BoxGeometry(1.55, 0.06, 0.42));
  const benchBackGeo = track(new THREE.BoxGeometry(1.55, 0.34, 0.06));
  const benchLegGeo = track(new THREE.BoxGeometry(0.07, 0.4, 0.42));
  const benchArmGeo = track(new THREE.BoxGeometry(0.06, 0.18, 0.38));

  const addBench = (bx: number, bz: number, rotY: number) => {
    const g = new THREE.Group();
    g.position.set(bx, PARK_Y, bz);
    g.rotation.y = rotY;
    for (const sx of [-0.66, 0.66]) {
      const leg = new THREE.Mesh(benchLegGeo, castIronMat);
      leg.position.set(sx, 0.2, 0);
      g.add(leg);
      const arm = new THREE.Mesh(benchArmGeo, castIronMat);
      arm.position.set(sx, 0.49, 0.02);
      g.add(arm);
    }
    const seat = new THREE.Mesh(benchSeatGeo, teakMat);
    seat.position.set(0, 0.41, 0);
    seat.castShadow = true;
    seat.receiveShadow = true;
    g.add(seat);
    const back = new THREE.Mesh(benchBackGeo, teakMat);
    back.position.set(0, 0.67, -0.19);
    back.rotation.x = -0.18;
    back.castShadow = true;
    g.add(back);
    staticParkGroup.add(g);
    return g;
  };

  // Decorative cast-iron garden lamp post
  const lampBaseGeo = track(new THREE.CylinderGeometry(0.14, 0.2, 0.32, 8));
  const lampShaftGeo = track(new THREE.CylinderGeometry(0.045, 0.075, 2.75, 8));
  const lampCapGeo = track(new THREE.ConeGeometry(0.2, 0.18, 8));
  const lampGlobeGeo = track(new THREE.SphereGeometry(0.16, 10, 8));

  const addGardenLamp = (lx: number, lz: number) => {
    const g = new THREE.Group();
    g.position.set(lx, PARK_Y, lz);
    const base = new THREE.Mesh(lampBaseGeo, castIronMat);
    base.position.y = 0.16;
    g.add(base);
    const shaft = new THREE.Mesh(lampShaftGeo, castIronMat);
    shaft.position.y = 1.62;
    shaft.castShadow = true;
    g.add(shaft);
    const globe = new THREE.Mesh(lampGlobeGeo, lampGlowMat);
    globe.position.y = 3.06;
    g.add(globe);
    const cap = new THREE.Mesh(lampCapGeo, castIronMat);
    cap.position.y = 3.24;
    g.add(cap);
    staticParkGroup.add(g);
  };

  // Reusable instanced landscaping collectors
  const shrubMatrices: THREE.Matrix4[] = [];
  const shrubColors: THREE.Color[] = [];
  const flowerMatrices: THREE.Matrix4[] = [];
  const flowerColors: THREE.Color[] = [];
  const bollardMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  const colorTmp = new THREE.Color();

  const shrubPalette = [0x244c1e, 0x2f5f24, 0x3b6d2c, 0x2a5422, 0x467432];
  const flowerPalette = [0xd9480f, 0xe67700, 0xc92a2a, 0xc2255c, 0xe8b923, 0x862e9c];

  const pushShrubCluster = (cx: number, cz: number, scaleBase: number) => {
    const count = 3 + Math.floor(rand() * 2);
    for (let i = 0; i < count; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = i === 0 ? 0 : 0.16 + rand() * 0.24;
      const s = scaleBase * (0.72 + rand() * 0.45);
      dummy.position.set(cx + Math.cos(ang) * dist, PARK_Y + s * 0.34, cz + Math.sin(ang) * dist);
      dummy.rotation.set(rand() * 0.3, rand() * Math.PI * 2, rand() * 0.3);
      dummy.scale.set(s * 1.15, s * (0.78 + rand() * 0.25), s * 1.05);
      dummy.updateMatrix();
      shrubMatrices.push(dummy.matrix.clone());
      colorTmp.setHex(shrubPalette[Math.floor(rand() * shrubPalette.length)]);
      colorTmp.offsetHSL((rand() - 0.5) * 0.03, 0, (rand() - 0.5) * 0.05);
      shrubColors.push(colorTmp.clone());
    }
  };

  const pushFlowerBedArc = (cx: number, cz: number, r: number, a0: number, a1: number, count: number) => {
    // Low soil mulch bed strip
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      const a = a0 + (a1 - a0) * t;
      const rr = r + (rand() - 0.5) * 0.32;
      const fx = cx + Math.cos(a) * rr;
      const fz = cz + Math.sin(a) * rr;
      const s = 0.72 + rand() * 0.48;
      dummy.position.set(fx, PARK_Y + 0.19 + rand() * 0.12, fz);
      dummy.rotation.set(rand() * 0.4, rand() * Math.PI * 2, rand() * 0.4);
      dummy.scale.set(s, s * 0.85, s);
      dummy.updateMatrix();
      flowerMatrices.push(dummy.matrix.clone());
      // Keep cohesive Indian marigold/rose clusters per bed
      const baseHex = flowerPalette[Math.floor((a0 * 2.7 + i * 0.35 + 10) % flowerPalette.length)];
      colorTmp.setHex(baseHex);
      colorTmp.offsetHSL((rand() - 0.5) * 0.025, 0, (rand() - 0.5) * 0.05);
      flowerColors.push(colorTmp.clone());
    }
  };

  // Helper to build a realistic slide unit at (sx, sz)
  const addSlideSet = (sx: number, sz: number, rotY: number, chuteMat: THREE.MeshStandardMaterial, deckMat: THREE.MeshStandardMaterial) => {
    const g = new THREE.Group();
    g.position.set(sx, PARK_Y + 0.05, sz);
    g.rotation.y = rotY;

    // 4 steel support posts
    const postGeo = track(new THREE.CylinderGeometry(0.045, 0.045, 1.55, 8));
    for (const px of [-0.45, 0.45]) {
      for (const pz of [-0.45, 0.45]) {
        const p = new THREE.Mesh(postGeo, pgSteelMat);
        p.position.set(px, 0.77, pz);
        p.castShadow = true;
        g.add(p);
      }
    }
    // Elevated platform deck + canopy posts
    const deck = new THREE.Mesh(track(new THREE.BoxGeometry(1.05, 0.1, 1.05)), deckMat);
    deck.position.set(0, 1.12, 0);
    deck.castShadow = true;
    g.add(deck);
    // Low side safety rails
    const railGeo = track(new THREE.BoxGeometry(1.02, 0.32, 0.05));
    for (const sxOff of [-0.48, 0.48]) {
      const r = new THREE.Mesh(railGeo, deckMat);
      r.position.set(sxOff, 1.38, 0);
      r.rotation.y = Math.PI / 2;
      g.add(r);
    }
    // Small shade canopy roof over slide platform
    const canopy = new THREE.Mesh(track(new THREE.ConeGeometry(0.86, 0.42, 4)), chuteMat);
    canopy.position.set(0, 2.08, 0);
    canopy.rotation.y = Math.PI * 0.25;
    canopy.castShadow = true;
    g.add(canopy);
    const poleExtGeo = track(new THREE.CylinderGeometry(0.04, 0.04, 0.65, 6));
    for (const px of [-0.45, 0.45]) {
      for (const pz of [-0.45, 0.45]) {
        const pe = new THREE.Mesh(poleExtGeo, pgSteelMat);
        pe.position.set(px, 1.65, pz);
        g.add(pe);
      }
    }

    // Angled ladder on -Z side
    const railLGeo = track(new THREE.CylinderGeometry(0.032, 0.032, 1.35, 6));
    for (const lx of [-0.26, 0.26]) {
      const lr = new THREE.Mesh(railLGeo, pgSteelMat);
      lr.position.set(lx, 0.56, -0.78);
      lr.rotation.x = 0.42;
      g.add(lr);
    }
    const rungGeo = track(new THREE.BoxGeometry(0.54, 0.045, 0.08));
    for (let r = 0; r < 4; r++) {
      const t = (r + 0.5) / 4;
      const rung = new THREE.Mesh(rungGeo, pgAmberMat);
      rung.position.set(0, t * 1.05, -1.04 + t * 0.54);
      g.add(rung);
    }

    // Smooth angled slide chute + side edges on +Z side
    const chute = new THREE.Mesh(track(new THREE.BoxGeometry(0.68, 0.07, 1.85)), chuteMat);
    chute.position.set(0, 0.6, 1.24);
    chute.rotation.x = 0.58;
    chute.castShadow = true;
    g.add(chute);
    const edgeGeo = track(new THREE.BoxGeometry(0.07, 0.16, 1.86));
    for (const ex of [-0.34, 0.34]) {
      const edge = new THREE.Mesh(edgeGeo, chuteMat);
      edge.position.set(ex, 0.66, 1.24);
      edge.rotation.x = 0.58;
      g.add(edge);
    }

    // Child waiting/sliding joyfully at foot of slide
    const kid = createPerson(0.76, 3, 2, 0, false);
    kid.pivot.position.set(0.55, 0, 1.85);
    kid.pivot.rotation.y = -0.6;
    kid.rightArm.rotation.x = -2.2;
    g.add(kid.pivot);

    staticParkGroup.add(g);
  };

  // Helper to build an animated double swing set with 2 seated children
  const addSwingSet = (sx: number, sz: number, rotY: number) => {
    const g = new THREE.Group();
    g.position.set(sx, PARK_Y + 0.05, sz);
    g.rotation.y = rotY;

    const legGeo = track(new THREE.CylinderGeometry(0.045, 0.055, 2.25, 8));
    for (const ex of [-1.2, 1.2]) {
      for (const side of [-1, 1]) {
        const leg = new THREE.Mesh(legGeo, pgSteelMat);
        leg.position.set(ex, 1.06, side * 0.42);
        leg.rotation.x = -side * 0.28;
        leg.castShadow = true;
        g.add(leg);
      }
    }
    const topBar = new THREE.Mesh(track(new THREE.CylinderGeometry(0.055, 0.055, 2.65, 8)), pgCoralMat);
    topBar.rotation.z = Math.PI / 2;
    topBar.position.y = 2.1;
    topBar.castShadow = true;
    g.add(topBar);

    const chainGeo = track(new THREE.CylinderGeometry(0.012, 0.012, 1.5, 5));
    const seatGeo = track(new THREE.BoxGeometry(0.46, 0.05, 0.28));
    const seatPositions = [-0.52, 0.52];
    seatPositions.forEach((ox, idx) => {
      const pivot = new THREE.Group();
      pivot.position.set(ox, 2.08, 0);
      for (const cx of [-0.2, 0.2]) {
        const ch = new THREE.Mesh(chainGeo, castIronMat);
        ch.position.set(cx, -0.75, 0);
        pivot.add(ch);
      }
      const seat = new THREE.Mesh(seatGeo, idx === 0 ? pgBlueMat : pgAmberMat);
      seat.position.y = -1.5;
      pivot.add(seat);

      // Seated child swinging smoothly
      const kid = createPerson(0.7, idx === 0 ? 1 : 6, idx, idx + 1, true);
      kid.pivot.position.set(0, -1.48, 0.02);
      kid.leftArm.rotation.set(-1.35, 0, -0.18);
      kid.rightArm.rotation.set(-1.35, 0, 0.18);
      pivot.add(kid.pivot);

      dynamicParkExclude.add(pivot);
      g.add(pivot);
      swings.push({
        pivot,
        phase: idx * 2.1 + sx * 0.1,
        amp: 0.34,
        freq: 2.05 + idx * 0.18,
      });
    });

    staticParkGroup.add(g);
  };

  // Helper to build an animated seesaw with 2 children
  const addSeesaw = (sx: number, sz: number, rotY: number) => {
    const g = new THREE.Group();
    g.position.set(sx, PARK_Y + 0.05, sz);
    g.rotation.y = rotY;

    const fulcrum = new THREE.Mesh(track(new THREE.CylinderGeometry(0.08, 0.14, 0.52, 8)), pgSteelMat);
    fulcrum.position.y = 0.26;
    g.add(fulcrum);

    const beam = new THREE.Group();
    beam.position.y = 0.52;
    const plank = new THREE.Mesh(track(new THREE.BoxGeometry(2.35, 0.09, 0.3)), pgTealMat);
    plank.castShadow = true;
    beam.add(plank);

    const handleGeo = track(new THREE.CylinderGeometry(0.022, 0.022, 0.26, 6));
    const seatPadGeo = track(new THREE.BoxGeometry(0.32, 0.05, 0.32));
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const seat = new THREE.Mesh(seatPadGeo, pgAmberMat);
      seat.position.set(side * 0.96, 0.06, 0);
      beam.add(seat);
      const handle = new THREE.Mesh(handleGeo, castIronMat);
      handle.position.set(side * 0.62, 0.18, 0);
      beam.add(handle);

      const kid = createPerson(0.68, i === 0 ? 4 : 7, i + 2, i, true);
      kid.pivot.position.set(side * 0.96, 0.06, 0);
      kid.pivot.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2;
      kid.leftArm.rotation.x = -1.0;
      kid.rightArm.rotation.x = -1.0;
      beam.add(kid.pivot);
    }

    dynamicParkExclude.add(beam);
    g.add(beam);
    staticParkGroup.add(g);
    seesaws.push({ beam, phase: sx * 0.23, freq: 1.85 });
  };

  // Helper to build a modern tubular steel arch climbing frame
  const addClimbingArch = (cx: number, cz: number, rotY: number) => {
    const g = new THREE.Group();
    g.position.set(cx, PARK_Y + 0.05, cz);
    g.rotation.y = rotY;
    const archGeo = track(new THREE.TorusGeometry(0.95, 0.045, 7, 18, Math.PI));
    const mats = [pgBlueMat, pgCoralMat, pgAmberMat];
    for (let i = 0; i < 3; i++) {
      const a = new THREE.Mesh(archGeo, mats[i]);
      a.rotation.y = (i * Math.PI) / 3;
      a.castShadow = true;
      g.add(a);
    }
    // Lower ring anchor bar
    const baseRing = new THREE.Mesh(track(new THREE.TorusGeometry(0.95, 0.035, 6, 20)), pgSteelMat);
    baseRing.rotation.x = Math.PI / 2;
    baseRing.position.y = 0.05;
    g.add(baseRing);

    const kid = createPerson(0.72, 2, 1, 2, false);
    kid.pivot.position.set(1.15, 0, 0.45);
    kid.pivot.rotation.y = -Math.PI * 0.65;
    kid.leftArm.rotation.x = -1.3;
    g.add(kid.pivot);

    staticParkGroup.add(g);
  };

  // Helper to build a ball-passing circle of 3 children on open grass
  const addBallPlayGroup = (cx: number, cz: number, redBall: boolean) => {
    const ballGeo = track(new THREE.SphereGeometry(0.18, 12, 10));
    const ball = new THREE.Mesh(ballGeo, redBall ? ballRedMat : ballWhiteMat);
    ball.castShadow = true;
    ball.position.set(cx, PARK_Y + 0.18, cz);
    scene.add(ball);

    const points: Array<[number, number]> = [];
    const kids: BallGame['kids'] = [];
    const rad = 1.9;
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3 + (redBall ? 0.5 : 0.1);
      const kx = cx + Math.cos(a) * rad;
      const kz = cz + Math.sin(a) * rad;
      points.push([kx, kz]);
      const actor = createPerson(0.72 + (i % 2) * 0.05, (i * 3 + (redBall ? 2 : 0)) % shirtMats.length, i, i + 1, false);
      actor.pivot.position.set(kx, PARK_Y, kz);
      const yaw = Math.atan2(cx - kx, cz - kz);
      actor.pivot.rotation.y = yaw;
      scene.add(actor.pivot);
      kids.push({
        pivot: actor.pivot,
        leftArm: actor.leftArm,
        rightArm: actor.rightArm,
        rightLeg: actor.rightLeg,
        baseYaw: yaw,
      });
    }

    ballGames.push({
      ball,
      points,
      kids,
      phase: redBall ? 1.4 : 0.0,
      speed: redBall ? 0.55 : 0.48,
    });
  };

  // Build both circular urban parks cleanly inside the 4x2 Center (0, 0) & East (76, 0) inner blocks
  const parkCenters: Array<{ px: number; pz: number; isWest: boolean }> = [
    { px: 0, pz: 0, isWest: true },
    { px: 76, pz: 0, isWest: false },
  ];

  const lawnGeo = track(new THREE.BoxGeometry(27.6, 0.22, 27.6));
  const outerRingGeo = track(new THREE.RingGeometry(9.8, 11.2, 48));
  const innerRimGeo = track(new THREE.RingGeometry(9.55, 9.82, 48));
  const outerRimGeo = track(new THREE.RingGeometry(11.18, 11.45, 48));
  const radialGeo = track(new THREE.BoxGeometry(2.0, 0.06, 27.4));
  const padGeo = track(new THREE.CylinderGeometry(2.85, 2.95, 0.07, 28));
  const padRimGeo = track(new THREE.RingGeometry(2.82, 3.04, 30));
  const bedSoilGeo = track(new THREE.RingGeometry(3.8, 4.55, 32));
  const bedEdgeGeo = track(new THREE.RingGeometry(4.52, 4.72, 32));
  const bollardGeo = track(new THREE.CylinderGeometry(0.08, 0.09, 0.55, 7));

  for (const { px, pz, isWest } of parkCenters) {
    // 1. Rich manicured lawn island (sits flush inside curb-protected block)
    const lawn = new THREE.Mesh(lawnGeo, lawnMat);
    lawn.position.set(px, 0.1, pz);
    lawn.receiveShadow = true;
    staticParkGroup.add(lawn);

    // 2. Low perimeter safety bollards around all 4 park edges (marking pedestrian-only sanctuary)
    for (let s = -12.4; s <= 12.41; s += 3.1) {
      for (const side of [-1, 1]) {
        // Leave clean gaps at the 4 central walkway entrances
        if (Math.abs(s) < 1.8) continue;
        dummy.position.set(px + s, PARK_Y + 0.25, pz + side * 13.45);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        bollardMatrices.push(dummy.matrix.clone());

        dummy.position.set(px + side * 13.45, PARK_Y + 0.25, pz + s);
        dummy.updateMatrix();
        bollardMatrices.push(dummy.matrix.clone());
      }
    }

    // 3. Circular sandstone promenade path + granite borders
    const ring = new THREE.Mesh(outerRingGeo, stonePathMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(px, PARK_Y + 0.025, pz);
    ring.receiveShadow = true;
    staticParkGroup.add(ring);

    const innerRim = new THREE.Mesh(innerRimGeo, graniteMat);
    innerRim.rotation.x = -Math.PI / 2;
    innerRim.position.set(px, PARK_Y + 0.032, pz);
    staticParkGroup.add(innerRim);

    const outerRim = new THREE.Mesh(outerRimGeo, graniteMat);
    outerRim.rotation.x = -Math.PI / 2;
    outerRim.position.set(px, PARK_Y + 0.032, pz);
    staticParkGroup.add(outerRim);

    // 4. Radial N-S & E-W stone walking paths
    const rNS = new THREE.Mesh(radialGeo, stonePathMat);
    rNS.position.set(px, PARK_Y + 0.004, pz);
    rNS.receiveShadow = true;
    staticParkGroup.add(rNS);
    const rEW = new THREE.Mesh(radialGeo, stonePathMat);
    rEW.rotation.y = Math.PI / 2;
    rEW.position.set(px, PARK_Y + 0.004, pz);
    rEW.receiveShadow = true;
    staticParkGroup.add(rEW);

    // Circular soil flower bed ring surrounding the central roundabout plaza
    const bedSoil = new THREE.Mesh(bedSoilGeo, soilMat);
    bedSoil.rotation.x = -Math.PI / 2;
    bedSoil.position.set(px, PARK_Y + 0.036, pz);
    bedSoil.receiveShadow = true;
    staticParkGroup.add(bedSoil);

    const bedEdge = new THREE.Mesh(bedEdgeGeo, graniteMat);
    bedEdge.rotation.x = -Math.PI / 2;
    bedEdge.position.set(px, PARK_Y + 0.04, pz);
    staticParkGroup.add(bedEdge);

    // Vibrant flower arcs in the central circular border (skipping radial path entry gaps)
    const qArcs: Array<[number, number]> = [
      [0.34, 1.23],
      [1.91, 2.8],
      [3.48, 4.37],
      [5.05, 5.94],
    ];
    for (const [a0, a1] of qArcs) {
      pushFlowerBedArc(px, pz, 4.18, a0, a1, 14);
      const midA = (a0 + a1) * 0.5;
      pushShrubCluster(px + Math.cos(midA) * 11.75, pz + Math.sin(midA) * 11.75, 0.85);
      pushShrubCluster(px + Math.cos(a0 + 0.14) * 11.9, pz + Math.sin(a0 + 0.14) * 11.9, 0.68);
      pushShrubCluster(px + Math.cos(a1 - 0.14) * 11.9, pz + Math.sin(a1 - 0.14) * 11.9, 0.68);
    }

    // 5. Distinct Centerpiece Roundabout Landmark per Park
    if (isWest) {
      const basinBase = new THREE.Mesh(track(new THREE.CylinderGeometry(3.75, 3.95, 0.36, 28)), graniteMat);
      basinBase.position.set(px, PARK_Y + 0.18, pz);
      basinBase.receiveShadow = true;
      basinBase.castShadow = true;
      staticParkGroup.add(basinBase);

      const waterDisc = new THREE.Mesh(track(new THREE.CylinderGeometry(3.25, 3.25, 0.18, 28)), waterMat);
      waterDisc.position.set(px, PARK_Y + 0.34, pz);
      staticParkGroup.add(waterDisc);

      const pedestal = new THREE.Mesh(track(new THREE.CylinderGeometry(0.42, 0.72, 1.15, 14)), darkGraniteMat);
      pedestal.position.set(px, PARK_Y + 0.82, pz);
      pedestal.castShadow = true;
      staticParkGroup.add(pedestal);

      const bowl = new THREE.Mesh(track(new THREE.CylinderGeometry(1.38, 0.52, 0.38, 18)), graniteMat);
      bowl.position.set(px, PARK_Y + 1.48, pz);
      bowl.castShadow = true;
      staticParkGroup.add(bowl);

      const finial = new THREE.Mesh(track(new THREE.ConeGeometry(0.28, 0.9, 12)), darkGraniteMat);
      finial.position.set(px, PARK_Y + 2.05, pz);
      finial.castShadow = true;
      staticParkGroup.add(finial);

      const ripples: THREE.Mesh[] = [];
      for (let r = 0; r < 2; r++) {
        const rip = new THREE.Mesh(track(new THREE.RingGeometry(0.55, 0.72, 24)), rippleMat);
        rip.rotation.x = -Math.PI / 2;
        rip.position.set(px, PARK_Y + 0.45, pz);
        scene.add(rip);
        ripples.push(rip);
      }
      const jets: THREE.Mesh[] = [];
      for (let j = 0; j < 6; j++) {
        const ja = (j * Math.PI * 2) / 6;
        const jet = new THREE.Mesh(track(new THREE.CylinderGeometry(0.03, 0.055, 0.85, 6)), jetMat);
        jet.position.set(px + Math.cos(ja) * 0.52, PARK_Y + 1.88, pz + Math.sin(ja) * 0.52);
        jet.rotation.z = -Math.cos(ja) * 0.42;
        jet.rotation.x = Math.sin(ja) * 0.42;
        scene.add(jet);
        jets.push(jet);
      }
      fountains.push({ ripples, jets, phase: 0 });
    } else {
      const podium = new THREE.Mesh(track(new THREE.CylinderGeometry(3.6, 3.8, 0.24, 24)), stonePathMat);
      podium.position.set(px, PARK_Y + 0.12, pz);
      podium.receiveShadow = true;
      staticParkGroup.add(podium);

      const colGeo = track(new THREE.CylinderGeometry(0.11, 0.14, 2.75, 10));
      for (let c = 0; c < 6; c++) {
        const ca = (c * Math.PI * 2) / 6;
        const col = new THREE.Mesh(colGeo, pillarCreamMat);
        col.position.set(px + Math.cos(ca) * 2.55, PARK_Y + 1.56, pz + Math.sin(ca) * 2.55);
        col.castShadow = true;
        staticParkGroup.add(col);
      }
      const ringBeam = new THREE.Mesh(track(new THREE.TorusGeometry(2.55, 0.12, 8, 28)), timberRoofMat);
      ringBeam.rotation.x = Math.PI / 2;
      ringBeam.position.set(px, PARK_Y + 2.95, pz);
      ringBeam.castShadow = true;
      staticParkGroup.add(ringBeam);

      const dome = new THREE.Mesh(track(new THREE.ConeGeometry(3.15, 1.1, 12)), timberRoofMat);
      dome.position.set(px, PARK_Y + 3.5, pz);
      dome.castShadow = true;
      staticParkGroup.add(dome);
      const finial = new THREE.Mesh(track(new THREE.SphereGeometry(0.22, 10, 8)), graniteMat);
      finial.position.set(px, PARK_Y + 4.18, pz);
      staticParkGroup.add(finial);

      const urn = new THREE.Mesh(track(new THREE.CylinderGeometry(0.45, 0.28, 0.65, 12)), graniteMat);
      urn.position.set(px, PARK_Y + 0.56, pz);
      staticParkGroup.add(urn);
      pushFlowerBedArc(px, pz, 0.28, 0, Math.PI * 2 - 0.5, 8);
    }

    // 6. Modern Children's Playground Pad
    const pgOffX = isWest ? 4.72 : -4.72;
    const pgOffZ = 4.72;
    const pgX = px + pgOffX;
    const pgZ = pz + pgOffZ;

    const pad = new THREE.Mesh(padGeo, playFloorMat);
    pad.position.set(pgX, PARK_Y + 0.032, pgZ);
    pad.receiveShadow = true;
    staticParkGroup.add(pad);
    const padRim = new THREE.Mesh(padRimGeo, graniteMat);
    padRim.rotation.x = -Math.PI / 2;
    padRim.position.set(pgX, PARK_Y + 0.038, pgZ);
    staticParkGroup.add(padRim);

    if (isWest) {
      addSlideSet(pgX - 0.95, pgZ - 0.75, Math.PI * 0.22, pgBlueMat, pgAmberMat);
      addSwingSet(pgX + 0.85, pgZ - 0.45, -Math.PI * 0.45);
      addSeesaw(pgX - 0.1, pgZ + 1.35, 0.25);
    } else {
      addSlideSet(pgX + 0.9, pgZ - 0.8, -Math.PI * 0.3, pgCoralMat, pgTealMat);
      addClimbingArch(pgX - 0.95, pgZ - 0.25, 0.4);
      addSeesaw(pgX + 0.25, pgZ + 1.35, -0.2);
    }

    // 7. Ball-Play Safe Grass Quadrant
    if (isWest) {
      addBallPlayGroup(px - 5.1, pz - 5.1, false);
    } else {
      addBallPlayGroup(px + 5.1, pz - 5.1, true);
    }

    const quietX = isWest ? px + 5.4 : px - 5.4;
    pushShrubCluster(quietX, pz - 5.6, 0.78);
    pushFlowerBedArc(quietX, pz - 5.6, 1.35, 0, Math.PI * 2 - 0.6, 10);

    // 8. Benches + seated families
    const benchAngles = [0.68, 2.46, 3.82, 5.6];
    benchAngles.forEach((ba, idx) => {
      const bx = px + Math.cos(ba) * 9.05;
      const bz = pz + Math.sin(ba) * 9.05;
      const yaw = Math.atan2(px - bx, pz - bz);
      const benchGroup = addBench(bx, bz, yaw);

      if (idx % 2 === 0 || (!isWest && idx === 1)) {
        const adult = createPerson(0.95, (idx * 2 + (isWest ? 0 : 3)) % shirtMats.length, idx, idx % skinTones.length, true);
        adult.pivot.position.set(-0.34, 0.04, 0.05);
        adult.leftArm.rotation.x = -0.35;
        adult.rightArm.rotation.x = -0.45;
        dynamicParkExclude.add(adult.headPivot);
        dynamicParkExclude.add(adult.rightArm);
        benchGroup.add(adult.pivot);
        seatedPeople.push({ headPivot: adult.headPivot, armPivot: adult.rightArm, phase: idx * 1.4 });

        const partner = createPerson(0.86, (idx * 3 + (isWest ? 5 : 1)) % shirtMats.length, (idx + 2) % pantMats.length, (idx + 1) % skinTones.length, true);
        partner.pivot.position.set(0.32, 0.04, 0.05);
        partner.leftArm.rotation.x = -0.35;
        partner.rightArm.rotation.x = -0.35;
        dynamicParkExclude.add(partner.headPivot);
        dynamicParkExclude.add(partner.leftArm);
        benchGroup.add(partner.pivot);
        seatedPeople.push({ headPivot: partner.headPivot, armPivot: partner.leftArm, phase: idx * 1.4 + 1.1 });
      }
    });

    for (const [tx, tz] of [[1.45, 11.45], [-1.45, -11.45]]) {
      const bin = new THREE.Mesh(track(new THREE.CylinderGeometry(0.18, 0.16, 0.62, 10)), trashGreenMat);
      bin.position.set(px + tx, PARK_Y + 0.31, pz + tz);
      staticParkGroup.add(bin);
    }

    for (let l = 0; l < 6; l++) {
      const la = l * (Math.PI / 3) + 0.42;
      addGardenLamp(px + Math.cos(la) * 11.48, pz + Math.sin(la) * 11.48);
    }

    const walkerDefs: Array<{ r: number; spd: number; ph: number; child: boolean; s: number; sh: number; pa: number; sk: number }> =
      isWest
        ? [
            { r: 10.45, spd: 0.11, ph: 0.2, child: false, s: 0.98, sh: 0, pa: 1, sk: 0 },
            { r: 10.65, spd: 0.11, ph: 0.34, child: false, s: 0.9, sh: 6, pa: 2, sk: 2 },
            { r: 10.2, spd: -0.1, ph: 3.1, child: false, s: 0.96, sh: 8, pa: 0, sk: 1 },
            { r: 10.55, spd: 0.26, ph: 1.8, child: true, s: 0.72, sh: 3, pa: 2, sk: 0 },
            { r: 10.35, spd: 0.26, ph: 2.02, child: true, s: 0.68, sh: 7, pa: 4, sk: 3 },
          ]
        : [
            { r: 10.5, spd: -0.12, ph: 1.1, child: false, s: 0.96, sh: 2, pa: 0, sk: 1 },
            { r: 10.35, spd: 0.1, ph: 4.5, child: false, s: 0.92, sh: 4, pa: 3, sk: 0 },
            { r: 10.65, spd: 0.1, ph: 4.65, child: false, s: 0.88, sh: 9, pa: 1, sk: 2 },
            { r: 10.45, spd: -0.25, ph: 2.6, child: true, s: 0.74, sh: 1, pa: 0, sk: 2 },
            { r: 10.6, spd: -0.25, ph: 2.84, child: true, s: 0.69, sh: 5, pa: 5, sk: 1 },
          ];

    for (const wd of walkerDefs) {
      const p = createPerson(wd.s, wd.sh, wd.pa, wd.sk, false);
      scene.add(p.pivot);
      walkers.push({
        pivot: p.pivot,
        leftLeg: p.leftLeg,
        rightLeg: p.rightLeg,
        leftArm: p.leftArm,
        rightArm: p.rightArm,
        centerX: px,
        centerZ: pz,
        radius: wd.r,
        speed: wd.spd,
        phase: wd.ph,
        isChild: wd.child,
      });
    }
  }

  // Finalize Instanced Shrubs, Flowers & Bollards (just 3 draw calls total!)
  const shrubGeo = track(new THREE.IcosahedronGeometry(0.46, 1));
  const shrubMat = track(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 }));
  const shrubMesh = new THREE.InstancedMesh(shrubGeo, shrubMat, shrubMatrices.length);
  shrubMesh.castShadow = true;
  shrubMesh.receiveShadow = true;
  shrubMatrices.forEach((m, i) => {
    shrubMesh.setMatrixAt(i, m);
    shrubMesh.setColorAt(i, shrubColors[i]);
  });
  shrubMesh.instanceMatrix.needsUpdate = true;
  if (shrubMesh.instanceColor) shrubMesh.instanceColor.needsUpdate = true;
  shrubMesh.computeBoundingSphere();
  scene.add(shrubMesh);

  const flowerGeo = track(new THREE.DodecahedronGeometry(0.22, 0));
  const flowerMat = track(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }));
  const flowerMesh = new THREE.InstancedMesh(flowerGeo, flowerMat, flowerMatrices.length);
  flowerMatrices.forEach((m, i) => {
    flowerMesh.setMatrixAt(i, m);
    flowerMesh.setColorAt(i, flowerColors[i]);
  });
  flowerMesh.instanceMatrix.needsUpdate = true;
  if (flowerMesh.instanceColor) flowerMesh.instanceColor.needsUpdate = true;
  flowerMesh.computeBoundingSphere();
  scene.add(flowerMesh);

  const bollardMesh = new THREE.InstancedMesh(bollardGeo, bollardMat, bollardMatrices.length);
  bollardMatrices.forEach((m, i) => bollardMesh.setMatrixAt(i, m));
  bollardMesh.instanceMatrix.needsUpdate = true;
  bollardMesh.computeBoundingSphere();
  scene.add(bollardMesh);

  // Batch ALL static park architecture, benches, lamps, playground frames & seated bodies
  mergeGroupMeshesByMaterial(staticParkGroup, { exclude: dynamicParkExclude, disposables });

  // Zero-allocation per-frame park animation updater
  const updateParks = (timeSec: number) => {
    // 1. Walkers & running children around circular sandstone promenade
    for (let i = 0; i < walkers.length; i++) {
      const w = walkers[i];
      const ang = w.phase + timeSec * w.speed;
      const wx = w.centerX + Math.cos(ang) * w.radius;
      const wz = w.centerZ + Math.sin(ang) * w.radius;
      w.pivot.position.set(wx, PARK_Y + 0.03, wz);
      const dir = w.speed >= 0 ? 1 : -1;
      // Tangent heading along circle
      const tx = -Math.sin(ang) * dir;
      const tz = Math.cos(ang) * dir;
      w.pivot.rotation.y = Math.atan2(tx, tz);

      const freq = w.isChild ? 8.2 : 4.2;
      const amp = w.isChild ? 0.58 : 0.36;
      const stride = Math.sin(timeSec * freq + w.phase * 3.0) * amp;
      w.leftLeg.rotation.x = stride;
      w.rightLeg.rotation.x = -stride;
      w.leftArm.rotation.x = -stride * 0.8;
      w.rightArm.rotation.x = stride * 0.8;
      w.pivot.position.y = PARK_Y + 0.03 + Math.abs(Math.sin(timeSec * freq + w.phase * 3.0)) * (w.isChild ? 0.05 : 0.018);
    }

    // 2. Playground swings gently oscillating with children
    for (let i = 0; i < swings.length; i++) {
      const s = swings[i];
      s.pivot.rotation.x = Math.sin(timeSec * s.freq + s.phase) * s.amp;
    }

    // 3. Playground seesaws gently rocking
    for (let i = 0; i < seesaws.length; i++) {
      const ss = seesaws[i];
      ss.beam.rotation.z = Math.sin(timeSec * ss.freq + ss.phase) * 0.24;
    }

    // 4. Children passing/kicking balls smoothly along parabolic arcs inside safe grass
    for (let i = 0; i < ballGames.length; i++) {
      const bg = ballGames[i];
      const u = (timeSec * bg.speed + bg.phase) % 3;
      const fromIdx = Math.floor(u);
      const toIdx = (fromIdx + 1) % 3;
      const t = u - fromIdx;
      const p0 = bg.points[fromIdx];
      const p1 = bg.points[toIdx];
      const bx = p0[0] + (p1[0] - p0[0]) * t;
      const bz = p0[1] + (p1[1] - p0[1]) * t;
      const arc = Math.sin(t * Math.PI) * 0.85;
      bg.ball.position.set(bx, PARK_Y + 0.18 + arc, bz);
      bg.ball.rotation.x += 0.06;

      for (let k = 0; k < bg.kids.length; k++) {
        const kid = bg.kids[k];
        if (k === fromIdx && t < 0.28) {
          kid.rightLeg.rotation.x = -Math.sin((t / 0.28) * Math.PI) * 0.65;
          kid.rightArm.rotation.x = -0.35;
        } else {
          kid.rightLeg.rotation.x *= 0.85;
          kid.leftArm.rotation.x = Math.sin(timeSec * 3.0 + k) * 0.25 - 0.15;
          kid.rightArm.rotation.x = -Math.sin(timeSec * 3.0 + k) * 0.25 - 0.15;
        }
      }
    }

    // 5. Seated family subtle head-turns & natural idle motion
    for (let i = 0; i < seatedPeople.length; i++) {
      const sp = seatedPeople[i];
      sp.headPivot.rotation.y = Math.sin(timeSec * 0.8 + sp.phase) * 0.24;
      sp.armPivot.rotation.x = -0.38 + Math.sin(timeSec * 1.1 + sp.phase) * 0.08;
    }

    // 6. West Park Lotus Fountain gentle ripple & water shimmer
    for (let i = 0; i < fountains.length; i++) {
      const f = fountains[i];
      for (let r = 0; r < f.ripples.length; r++) {
        const rt = (timeSec * 0.45 + r * 0.5) % 1;
        const sc = 0.8 + rt * 3.2;
        f.ripples[r].scale.set(sc, sc, 1);
      }
      for (let j = 0; j < f.jets.length; j++) {
        const js = 0.88 + Math.sin(timeSec * 6.5 + j * 1.1) * 0.12;
        f.jets[j].scale.set(1, js, 1);
      }
    }
  };

  return { updateParks, disposables };
}
