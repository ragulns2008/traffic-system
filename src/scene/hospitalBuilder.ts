import * as THREE from 'three';
import { HOSPITAL_ACCESS, HOSPITAL_NAMES } from '../simulation/constants';
import { mergeGroupMeshesByMaterial } from './meshBatcher';
import {
  makeAmbulanceBayDecalTexture,
  makeAmbulanceEntrySignTexture,
  makeHospitalSignTexture,
  type ProceduralTextureSet,
} from './textures';

export interface HospitalBuildResult {
  disposables: Array<{ dispose: () => void }>;
}

/**
 * Builds all 4 unmistakable, realistic multi-story hospitals directly adjacent to
 * J1 (SONA HOSPITAL), J3 (NEW BUSSTAND), J5 (OLD BUSSTAND), and J7 (HOSPITAL JUNCTION).
 *
 * Every hospital includes:
 * - Dedicated paved access ramp extending flush to the adjacent main road edge
 * - High-visibility overhead "AMBULANCE ENTRY" gate arch
 * - Dedicated open center/front Ambulance Drop-off & Parking Bay aligned EXACTLY with HOSPITAL_ACCESS[jId].bayPoint
 * - Standby hospital ambulance parked safely off to the side bay (never obstructing live ambulance entry!)
 * - Crisp multi-story architecture, Red Cross emblem, rooftop helipad, and ROOF HOSPITAL signage
 */
export function buildCityHospitals(
  scene: THREE.Scene,
  textures: ProceduralTextureSet
): HospitalBuildResult {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // Shared realistic hospital architectural materials
  const wallWhite = track(new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.62, metalness: 0.04 }));
  const wallTrim = track(new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.72, metalness: 0.08 }));
  const medicalTeal = track(new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.38, metalness: 0.18 }));
  const glassTeal = track(
    new THREE.MeshStandardMaterial({
      color: 0x0e7490,
      emissive: 0x155e75,
      emissiveIntensity: 0.18,
      roughness: 0.16,
      metalness: 0.65,
    })
  );
  const redCrossMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      emissive: 0xb91c1c,
      emissiveIntensity: 0.35,
      roughness: 0.32,
    })
  );
  const gateSteelMat = track(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.65 }));
  const bollardMat = track(new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.45, metalness: 0.3 }));
  const plinthMat = track(new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.88 }));
  const asphaltBayMat = track(
    new THREE.MeshStandardMaterial({
      map: textures.asphaltMap,
      color: 0x868f9b,
      roughness: 0.88,
    })
  );
  const lawnMat = track(
    new THREE.MeshStandardMaterial({
      map: textures.grassMap,
      color: 0xffffff,
      roughness: 0.94,
    })
  );
  const whitePaintMat = track(new THREE.MeshBasicMaterial({ color: 0xf8fafc }));
  const redBayLineMat = track(new THREE.MeshBasicMaterial({ color: 0xef4444 }));
  const yellowLineMat = track(new THREE.MeshBasicMaterial({ color: 0xf59e0b }));
  const helipadMat = track(new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85 }));
  const roofUnitMat = track(new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.65, metalness: 0.3 }));
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x1e242c, roughness: 0.88 }));
  const ambulanceWhite = track(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.15 }));
  const beaconRed = track(new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 1.4 }));
  const beaconBlue = track(new THREE.MeshStandardMaterial({ color: 0x3b82f6, emissive: 0x2563eb, emissiveIntensity: 1.2 }));

  const entrySignTex = track(makeAmbulanceEntrySignTexture());
  const entrySignMat = track(new THREE.MeshBasicMaterial({ map: entrySignTex, side: THREE.DoubleSide }));
  const bayDecalTex = track(makeAmbulanceBayDecalTexture());
  const bayDecalMat = track(new THREE.MeshBasicMaterial({ map: bayDecalTex, transparent: true, depthWrite: false }));

  // Shared geometries for standby ambulance & gate parts
  const sAmbBodyGeo = track(new THREE.BoxGeometry(2.1, 1.8, 3.6));
  const sAmbCabGeo = track(new THREE.BoxGeometry(1.98, 1.22, 1.7));
  const sAmbWsGeo = track(new THREE.BoxGeometry(1.75, 0.52, 0.12));
  const sAmbStripeGeo = track(new THREE.BoxGeometry(2.16, 0.22, 5.25));
  const sAmbCrossV = track(new THREE.BoxGeometry(2.18, 0.55, 0.18));
  const sAmbCrossH = track(new THREE.BoxGeometry(2.18, 0.18, 0.55));
  const sBeaconGeo = track(new THREE.BoxGeometry(0.55, 0.16, 0.24));
  const sWheelGeo = track(new THREE.CylinderGeometry(0.32, 0.32, 0.24, 10));
  sWheelGeo.rotateZ(Math.PI / 2);
  const bollardGeo = track(new THREE.CylinderGeometry(0.11, 0.13, 0.85, 8));

  const addStandbyAmbulance = (parent: THREE.Group, x: number, z: number, rotY: number) => {
    const amb = new THREE.Group();
    amb.position.set(x, 0.14, z);
    amb.rotation.y = rotY;

    const body = new THREE.Mesh(sAmbBodyGeo, ambulanceWhite);
    body.position.set(0, 1.32, -0.75);
    amb.add(body);
    const cab = new THREE.Mesh(sAmbCabGeo, ambulanceWhite);
    cab.position.set(0, 1.02, 1.72);
    amb.add(cab);
    const ws = new THREE.Mesh(sAmbWsGeo, glassTeal);
    ws.position.set(0, 1.3, 2.54);
    amb.add(ws);
    const stripe = new THREE.Mesh(sAmbStripeGeo, redCrossMat);
    stripe.position.set(0, 1.02, 0.02);
    amb.add(stripe);
    const vCross = new THREE.Mesh(sAmbCrossV, redCrossMat);
    vCross.position.set(0, 1.56, -0.7);
    amb.add(vCross);
    const hCross = new THREE.Mesh(sAmbCrossH, redCrossMat);
    hCross.position.set(0, 1.56, -0.7);
    amb.add(hCross);
    const bL = new THREE.Mesh(sBeaconGeo, beaconRed);
    bL.position.set(-0.4, 2.28, 0.72);
    amb.add(bL);
    const bR = new THREE.Mesh(sBeaconGeo, beaconBlue);
    bR.position.set(0.4, 2.28, 0.72);
    amb.add(bR);

    for (const [wx, wz] of [[-0.96, 1.65], [0.96, 1.65], [-0.96, -1.5], [0.96, -1.5]]) {
      const w = new THREE.Mesh(sWheelGeo, tireMat);
      w.position.set(wx, 0.32, wz);
      amb.add(w);
    }
    parent.add(amb);
  };

  const placements = [
    HOSPITAL_ACCESS.J1,
    HOSPITAL_ACCESS.J3,
    HOSPITAL_ACCESS.J5,
    HOSPITAL_ACCESS.J7,
  ];

  for (const p of placements) {
    const g = new THREE.Group();
    g.position.set(p.campusCenter.x, 0, p.campusCenter.z);
    g.rotation.y = p.rotY;

    // 1. Landscaped hospital campus base pad
    const campusPad = new THREE.Mesh(
      track(new THREE.BoxGeometry(p.plotW, 0.16, p.plotD)),
      lawnMat
    );
    campusPad.position.y = 0.06;
    campusPad.receiveShadow = true;
    g.add(campusPad);

    const curbTrim = new THREE.Mesh(
      track(new THREE.BoxGeometry(p.plotW + 0.5, 0.12, p.plotD + 0.5)),
      plinthMat
    );
    curbTrim.position.y = 0.03;
    curbTrim.receiveShadow = true;
    g.add(curbTrim);

    // 2. Paved Emergency Ambulance Driveway & wide Entrance Apron connecting straight to the main road edge (+Z front)
    const driveApron = new THREE.Mesh(
      track(new THREE.BoxGeometry(p.plotW - 1.6, 0.06, 12.2)),
      asphaltBayMat
    );
    driveApron.position.set(0, 0.13, p.plotD * 0.5 - 5.8);
    driveApron.receiveShadow = true;
    g.add(driveApron);

    // Main center Ambulance Entry road ramp connecting flush from campus gate (+17.0) to road edge (+19.7)
    const centerEntryRamp = new THREE.Mesh(
      track(new THREE.BoxGeometry(9.2, 0.055, 5.4)),
      asphaltBayMat
    );
    centerEntryRamp.position.set(0, 0.095, p.plotD * 0.5 + 1.5);
    centerEntryRamp.receiveShadow = true;
    g.add(centerEntryRamp);

    // Dedicated painted live AMBULANCE PARKING BAY at local (0, 10.8) — matches HOSPITAL_ACCESS.bayPoint!
    const bayDecal = new THREE.Mesh(track(new THREE.PlaneGeometry(3.8, 7.6)), bayDecalMat);
    bayDecal.rotation.x = -Math.PI / 2;
    bayDecal.position.set(0, 0.172, 10.8);
    g.add(bayDecal);

    // Painted RED center entry guide stripes leading straight into the bay
    for (const bx of [-2.8, 2.8]) {
      const guide = new THREE.Mesh(track(new THREE.PlaneGeometry(0.18, 9.8)), redBayLineMat);
      guide.rotation.x = -Math.PI / 2;
      guide.position.set(bx, 0.168, p.plotD * 0.5 - 1.8);
      g.add(guide);
    }
    // Side standby bay stripes
    for (const bx of [-11.8, -6.8, 6.8, 11.8]) {
      const stripe = new THREE.Mesh(track(new THREE.PlaneGeometry(0.16, 6.2)), yellowLineMat);
      stripe.rotation.x = -Math.PI / 2;
      stripe.position.set(bx, 0.168, p.plotD * 0.5 - 4.4);
      g.add(stripe);
    }

    // One standby ambulance parked safely in the LEFT side bay (leaving center bay 100% clear for arriving ambulance!)
    addStandbyAmbulance(g, -9.3, p.plotD * 0.5 - 4.8, 0);

    // Protective yellow bollards flanking the Ambulance Entry lane
    for (const bx of [-4.4, 4.4]) {
      for (const bz of [p.plotD * 0.5 - 0.6, p.plotD * 0.5 + 1.4]) {
        const bol = new THREE.Mesh(bollardGeo, bollardMat);
        bol.position.set(bx, 0.52, bz);
        g.add(bol);
      }
    }

    // High-visibility overhead "AMBULANCE ENTRY" Gate Arch spanning the exact entrance driveway
    const gateZ = p.plotD * 0.5 + 0.5;
    for (const gx of [-4.1, 4.1]) {
      const pillar = new THREE.Mesh(track(new THREE.BoxGeometry(0.55, 5.2, 0.55)), gateSteelMat);
      pillar.position.set(gx, 2.6, gateZ);
      pillar.castShadow = true;
      g.add(pillar);
      const redBand = new THREE.Mesh(track(new THREE.BoxGeometry(0.62, 0.75, 0.62)), redCrossMat);
      redBand.position.set(gx, 1.8, gateZ);
      g.add(redBand);
    }
    const header = new THREE.Mesh(track(new THREE.BoxGeometry(8.9, 1.15, 0.52)), redCrossMat);
    header.position.set(0, 5.05, gateZ);
    header.castShadow = true;
    g.add(header);
    const signFront = new THREE.Mesh(track(new THREE.PlaneGeometry(8.4, 1.0)), entrySignMat);
    signFront.position.set(0, 5.05, gateZ + 0.28);
    g.add(signFront);
    const signBack = new THREE.Mesh(track(new THREE.PlaneGeometry(8.4, 1.0)), entrySignMat);
    signBack.rotation.y = Math.PI;
    signBack.position.set(0, 5.05, gateZ - 0.28);
    g.add(signBack);

    // 3. Main Multi-Story Hospital Tower (clean clinical white & teal glass)
    const mainW = p.plotW - 5.5;
    const mainD = 12.6;
    const mainH = p.floors * 3.8 + 2.2;
    const towerZ = -p.plotD * 0.5 + mainD * 0.5 + 2.4;

    const podium = new THREE.Mesh(
      track(new THREE.BoxGeometry(mainW + 1.4, 3.6, mainD + 1.2)),
      wallTrim
    );
    podium.position.set(0, 1.9, towerZ);
    podium.castShadow = true;
    podium.receiveShadow = true;
    g.add(podium);

    const tower = new THREE.Mesh(
      track(new THREE.BoxGeometry(mainW, mainH, mainD)),
      wallWhite
    );
    tower.position.set(0, mainH * 0.5 + 0.12, towerZ);
    tower.castShadow = true;
    tower.receiveShadow = true;
    g.add(tower);

    const wing = new THREE.Mesh(
      track(new THREE.BoxGeometry(5.6, mainH + 2.0, mainD + 1.8)),
      medicalTeal
    );
    wing.position.set(-mainW * 0.34, (mainH + 2.0) * 0.5 + 0.12, towerZ + 0.4);
    wing.castShadow = true;
    wing.receiveShadow = true;
    g.add(wing);

    for (let f = 1; f <= p.floors; f++) {
      const fy = 2.6 + f * 3.45;
      if (fy > mainH - 1.2) continue;
      for (const sz of [-1, 1]) {
        const band = new THREE.Mesh(
          track(new THREE.BoxGeometry(mainW - 2.2, 1.45, 0.18)),
          glassTeal
        );
        band.position.set(0.8, fy, towerZ + sz * (mainD * 0.5 + 0.04));
        g.add(band);
      }
      const ledge = new THREE.Mesh(
        track(new THREE.BoxGeometry(mainW + 0.45, 0.22, mainD + 0.45)),
        wallTrim
      );
      ledge.position.set(0, fy - 0.9, towerZ);
      g.add(ledge);
    }

    // 4. Covered Emergency Drop-off Canopy directly behind the live parking bay (plenty of clearance!)
    const canopyZ = towerZ + mainD * 0.5 + 3.0;
    const canopyRoof = new THREE.Mesh(
      track(new THREE.BoxGeometry(10.8, 0.72, 5.2)),
      wallWhite
    );
    canopyRoof.position.set(0, 4.45, canopyZ);
    canopyRoof.castShadow = true;
    g.add(canopyRoof);

    const canopyStripe = new THREE.Mesh(
      track(new THREE.BoxGeometry(10.95, 0.26, 5.32)),
      redCrossMat
    );
    canopyStripe.position.set(0, 4.72, canopyZ);
    g.add(canopyStripe);

    const colGeo = track(new THREE.BoxGeometry(0.45, 4.35, 0.45));
    for (const cx of [-4.6, 4.6]) {
      const col = new THREE.Mesh(colGeo, medicalTeal);
      col.position.set(cx, 2.25, canopyZ + 2.0);
      g.add(col);
    }

    // 5. Prominent Illuminated 3D Red Cross Emblem on front facade
    const crossV = new THREE.Mesh(track(new THREE.BoxGeometry(1.15, 3.6, 0.28)), redCrossMat);
    crossV.position.set(-mainW * 0.34, mainH - 1.2, towerZ + mainD * 0.5 + 1.45);
    g.add(crossV);
    const crossH = new THREE.Mesh(track(new THREE.BoxGeometry(3.6, 1.15, 0.28)), redCrossMat);
    crossH.position.set(-mainW * 0.34, mainH - 1.2, towerZ + mainD * 0.5 + 1.45);
    g.add(crossH);

    // 6. Roof-mounted HOSPITAL Name Signage Sprite
    const signTex = makeHospitalSignTexture(HOSPITAL_NAMES[p.junctionId] ?? `${p.junctionId} Hospital`);
    disposables.push(signTex);
    const signMat = track(new THREE.SpriteMaterial({ map: signTex, depthTest: true }));
    const signSprite = new THREE.Sprite(signMat);
    signSprite.position.set(0, mainH + 4.4, towerZ);
    signSprite.scale.set(11.6, 2.9, 1);
    g.add(signSprite);

    const roofY = mainH + 0.28;
    const roofSlab = new THREE.Mesh(
      track(new THREE.BoxGeometry(mainW + 0.5, 0.38, mainD + 0.5)),
      wallTrim
    );
    roofSlab.position.set(0, roofY, towerZ);
    g.add(roofSlab);

    const heliPad = new THREE.Mesh(
      track(new THREE.CylinderGeometry(3.8, 3.9, 0.22, 20)),
      helipadMat
    );
    heliPad.position.set(mainW * 0.22, roofY + 0.26, towerZ);
    g.add(heliPad);

    const heliRing = new THREE.Mesh(
      track(new THREE.RingGeometry(2.9, 3.25, 20)),
      whitePaintMat
    );
    heliRing.rotation.x = -Math.PI / 2;
    heliRing.position.set(mainW * 0.22, roofY + 0.39, towerZ);
    g.add(heliRing);

    const hL = new THREE.Mesh(track(new THREE.PlaneGeometry(0.45, 2.7)), whitePaintMat);
    hL.rotation.x = -Math.PI / 2;
    hL.position.set(mainW * 0.22 - 0.8, roofY + 0.4, towerZ);
    g.add(hL);
    const hR = new THREE.Mesh(track(new THREE.PlaneGeometry(0.45, 2.7)), whitePaintMat);
    hR.rotation.x = -Math.PI / 2;
    hR.position.set(mainW * 0.22 + 0.8, roofY + 0.4, towerZ);
    g.add(hR);
    const hM = new THREE.Mesh(track(new THREE.PlaneGeometry(1.6, 0.45)), whitePaintMat);
    hM.rotation.x = -Math.PI / 2;
    hM.position.set(mainW * 0.22, roofY + 0.4, towerZ);
    g.add(hM);

    const hvac = new THREE.Mesh(track(new THREE.BoxGeometry(3.4, 1.4, 2.4)), roofUnitMat);
    hvac.position.set(-mainW * 0.12, roofY + 0.88, towerZ - 1.2);
    g.add(hvac);

    const signBoard = new THREE.Mesh(
      track(new THREE.PlaneGeometry(11.4, 2.85)),
      track(new THREE.MeshBasicMaterial({ map: signTex }))
    );
    signBoard.position.set(1.2, mainH + 1.9, towerZ + mainD * 0.5 + 0.28);
    g.add(signBoard);

    mergeGroupMeshesByMaterial(g, { disposables });
    scene.add(g);
  }

  return { disposables };
}
