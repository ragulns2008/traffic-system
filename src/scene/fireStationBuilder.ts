import * as THREE from 'three';
import { FIRE_STATION_ACCESS } from '../simulation/constants';
import { mergeGroupMeshesByMaterial } from './meshBatcher';
import { makeFireStationSignTexture, type ProceduralTextureSet } from './textures';

export interface FireStationBuildResult {
  updateFireStation: (timeSec: number) => void;
  disposables: Array<{ dispose: () => void }>;
}

/**
 * Builds the detailed Central Fire Station HQ at J8 (block center +76, +67),
 * facing North (-Z) toward the South Corridor road (z = +38).
 *
 * Includes:
 * - Wide paved emergency apron connecting flush to the South Corridor main road edge
 * - 3 large red roll-up apparatus bays (center EXIT bay + west RETURN bay OPEN for live fire engine!)
 * - Standby fire truck parked on the east apron wing (leaves EXIT & RETURN bays 100% unobstructed)
 * - Classic brick-red & charcoal fire station building with yellow safety striping
 * - Tall hose-drying / drill tower with blinking warning beacon
 * - Prominent roof parapet + floating "FIRE STATION" signage sprite
 */
export function buildFireStation(
  scene: THREE.Scene,
  textures: ProceduralTextureSet
): FireStationBuildResult {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const g = new THREE.Group();
  g.position.set(FIRE_STATION_ACCESS.campusCenter.x, 0, FIRE_STATION_ACCESS.campusCenter.z);
  g.rotation.y = FIRE_STATION_ACCESS.rotY; // local +Z faces North (-Z) toward z = +112 road

  const plotW = FIRE_STATION_ACCESS.plotW;
  const plotD = FIRE_STATION_ACCESS.plotD;

  const fireRedMat = track(new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.42, metalness: 0.14 }));
  const brickMat = track(new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.78, metalness: 0.04 }));
  const creamMat = track(new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.65, metalness: 0.05 }));
  const slateMat = track(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.58, metalness: 0.25 }));
  const shutterMat = track(new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.36, metalness: 0.35 }));
  const shutterDarkMat = track(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.9 }));
  const glassMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x334155,
      emissive: 0x1e293b,
      emissiveIntensity: 0.25,
      roughness: 0.14,
      metalness: 0.72,
    })
  );
  const yellowMat = track(new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4, metalness: 0.2 }));
  const chromeMat = track(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.22, metalness: 0.85 }));
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.88 }));
  const asphaltMat = track(
    new THREE.MeshStandardMaterial({
      map: textures.asphaltMap,
      color: 0x808894,
      roughness: 0.88,
    })
  );
  const curbMat = track(new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.86 }));
  const lawnMat = track(new THREE.MeshStandardMaterial({ map: textures.grassMap, roughness: 0.94 }));
  const yellowPaintMat = track(new THREE.MeshBasicMaterial({ color: 0xfbbf24 }));
  const redPaintMat = track(new THREE.MeshBasicMaterial({ color: 0xef4444 }));
  const beaconRedMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xff2222,
      emissiveIntensity: 2.0,
      roughness: 0.15,
    })
  );
  const beaconAmberMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.6,
      roughness: 0.15,
    })
  );

  // 1. Base pad + concrete apron leading straight out to Row 4 road (+Z edge in local space = z = +120.1 world)
  const baseLawn = new THREE.Mesh(track(new THREE.BoxGeometry(plotW, 0.16, plotD)), lawnMat);
  baseLawn.position.y = 0.06;
  baseLawn.receiveShadow = true;
  g.add(baseLawn);

  const curb = new THREE.Mesh(track(new THREE.BoxGeometry(plotW + 0.5, 0.12, plotD + 0.5)), curbMat);
  curb.position.y = 0.03;
  curb.receiveShadow = true;
  g.add(curb);

  // Wide paved apparatus apron covering entire front yard & connecting flush to Row 4 road
  const apron = new THREE.Mesh(track(new THREE.BoxGeometry(plotW - 1.2, 0.06, 15.6)), asphaltMat);
  apron.position.set(0, 0.13, plotD * 0.5 - 7.6);
  apron.receiveShadow = true;
  g.add(apron);

  const exitRamp = new THREE.Mesh(track(new THREE.BoxGeometry(20.6, 0.055, 5.4)), asphaltMat);
  exitRamp.position.set(2.4, 0.095, plotD * 0.5 + 1.5);
  exitRamp.receiveShadow = true;
  g.add(exitRamp);

  // Yellow & red hazard stripes framing center EXIT bay (local x=0) and west RETURN bay (local x=+7.2)
  for (const sx of [-3.4, 3.4, 10.6]) {
    const line = new THREE.Mesh(track(new THREE.PlaneGeometry(0.24, 14.2)), yellowPaintMat);
    line.rotation.x = -Math.PI / 2;
    line.position.set(sx, 0.168, plotD * 0.5 - 2.6);
    g.add(line);
  }
  const stopBar = new THREE.Mesh(track(new THREE.PlaneGeometry(6.6, 0.36)), redPaintMat);
  stopBar.rotation.x = -Math.PI / 2;
  stopBar.position.set(0, 0.17, plotD * 0.5 - 0.8);
  g.add(stopBar);
  const returnBar = new THREE.Mesh(track(new THREE.PlaneGeometry(6.2, 0.36)), yellowPaintMat);
  returnBar.rotation.x = -Math.PI / 2;
  returnBar.position.set(7.2, 0.17, plotD * 0.5 - 0.8);
  g.add(returnBar);

  // 2. Main Apparatus Hall (3 large bays: Left & Right rolled down/standby, Center OPEN for live Fire Engine!)
  const hallW = 24.4;
  const hallD = 12.6;
  const hallH = 9.4;
  const hallZ = -plotD * 0.5 + hallD * 0.5 + 2.2;

  const hallBody = new THREE.Mesh(track(new THREE.BoxGeometry(hallW, hallH, hallD)), creamMat);
  hallBody.position.set(0, hallH * 0.5 + 0.12, hallZ);
  hallBody.castShadow = true;
  hallBody.receiveShadow = true;
  g.add(hallBody);

  // Red brick lower ground facade band & yellow trim stripe
  const lowerFacade = new THREE.Mesh(track(new THREE.BoxGeometry(hallW + 0.25, 5.4, hallD + 0.2)), brickMat);
  lowerFacade.position.set(0, 2.82, hallZ);
  lowerFacade.receiveShadow = true;
  g.add(lowerFacade);

  const trimBand = new THREE.Mesh(track(new THREE.BoxGeometry(hallW + 0.45, 0.42, hallD + 0.4)), yellowMat);
  trimBand.position.set(0, 5.6, hallZ);
  g.add(trimBand);

  const roofCap = new THREE.Mesh(track(new THREE.BoxGeometry(hallW + 0.6, 0.65, hallD + 0.6)), slateMat);
  roofCap.position.set(0, hallH + 0.42, hallZ);
  g.add(roofCap);

  // Second-floor crew quarters windows (front & back)
  for (const sz of [-1, 1]) {
    const winBand = new THREE.Mesh(track(new THREE.BoxGeometry(hallW - 3.6, 1.85, 0.16)), glassMat);
    winBand.position.set(0, 7.4, hallZ + sz * (hallD * 0.5 + 0.08));
    g.add(winBand);
  }

  // 3 Garage Apparatus Bays facing +Z (toward Row 4 road)
  const bayFrontZ = hallZ + hallD * 0.5 + 0.12;
  const bayXs = [-7.2, 0, 7.2];
  bayXs.forEach((bx, idx) => {
    // Dark garage bay frame surround
    const frame = new THREE.Mesh(track(new THREE.BoxGeometry(5.6, 4.9, 0.36)), slateMat);
    frame.position.set(bx, 2.55, bayFrontZ);
    g.add(frame);

    if (idx === 1 || idx === 2) {
      // CENTER (EXIT) & LOCAL-RIGHT (RETURN) BAYS: Wide open recessed cavities (red roll-up doors raised!)
      const interior = new THREE.Mesh(track(new THREE.BoxGeometry(4.8, 4.4, 0.42)), shutterDarkMat);
      interior.position.set(bx, 2.35, bayFrontZ - 0.14);
      g.add(interior);
      const raisedDoor = new THREE.Mesh(track(new THREE.BoxGeometry(4.9, 0.72, 0.28)), shutterMat);
      raisedDoor.position.set(bx, 4.3, bayFrontZ + 0.1);
      g.add(raisedDoor);
    } else {
      // Side bays: sleek red roll-up garage door with horizontal ribs & top glass row
      const door = new THREE.Mesh(track(new THREE.BoxGeometry(4.9, 4.3, 0.18)), shutterMat);
      door.position.set(bx, 2.28, bayFrontZ + 0.08);
      g.add(door);
      for (const ry of [1.1, 2.0, 2.9]) {
        const rib = new THREE.Mesh(track(new THREE.BoxGeometry(4.88, 0.09, 0.24)), chromeMat);
        rib.position.set(bx, ry, bayFrontZ + 0.1);
        g.add(rib);
      }
      const doorGlass = new THREE.Mesh(track(new THREE.BoxGeometry(4.5, 0.65, 0.24)), glassMat);
      doorGlass.position.set(bx, 3.85, bayFrontZ + 0.1);
      g.add(doorGlass);
    }

    // Flashing red/amber bay beacon lights flanking each bay
    const bLight = new THREE.Mesh(track(new THREE.BoxGeometry(0.45, 0.28, 0.24)), idx === 1 ? beaconRedMat : beaconAmberMat);
    bLight.position.set(bx, 5.25, bayFrontZ + 0.22);
    g.add(bLight);
  });

  // 3. Tall Red/Cream Hose-Drying & Drill Tower on the right corner
  const towerH = 18.8;
  const towerX = hallW * 0.5 - 1.2;
  const towerZ = hallZ - 2.2;
  const towerBody = new THREE.Mesh(track(new THREE.BoxGeometry(5.2, towerH, 5.2)), fireRedMat);
  towerBody.position.set(towerX, towerH * 0.5 + 0.12, towerZ);
  towerBody.castShadow = true;
  g.add(towerBody);

  for (const ty of [6.5, 11.0, 15.2]) {
    const band = new THREE.Mesh(track(new THREE.BoxGeometry(5.45, 0.36, 5.45)), creamMat);
    band.position.set(towerX, ty, towerZ);
    g.add(band);
    const slit = new THREE.Mesh(track(new THREE.BoxGeometry(2.6, 1.5, 5.38)), glassMat);
    slit.position.set(towerX, ty + 1.6, towerZ);
    g.add(slit);
  }
  const towerCap = new THREE.Mesh(track(new THREE.BoxGeometry(5.7, 0.65, 5.7)), slateMat);
  towerCap.position.set(towerX, towerH + 0.44, towerZ);
  g.add(towerCap);
  const mast = new THREE.Mesh(track(new THREE.CylinderGeometry(0.08, 0.12, 3.2, 8)), chromeMat);
  mast.position.set(towerX, towerH + 2.2, towerZ);
  g.add(mast);
  const mastBeacon = new THREE.Mesh(track(new THREE.SphereGeometry(0.28, 10, 8)), beaconRedMat);
  mastBeacon.position.set(towerX, towerH + 3.9, towerZ);
  g.add(mastBeacon);

  // 4. Standby Pumper Fire Truck parked visibly on the east apron wing (local -X; leaves EXIT & RETURN bays clear!)
  const truck = new THREE.Group();
  truck.position.set(-12.6, 0.14, plotD * 0.5 - 6.2);
  truck.rotation.y = 0;
  const tBody = new THREE.Mesh(track(new THREE.BoxGeometry(2.2, 1.75, 4.4)), fireRedMat);
  tBody.position.set(0, 1.4, -0.9);
  truck.add(tBody);
  const tCab = new THREE.Mesh(track(new THREE.BoxGeometry(2.15, 1.9, 2.0)), fireRedMat);
  tCab.position.set(0, 1.48, 2.15);
  truck.add(tCab);
  const tStripe = new THREE.Mesh(track(new THREE.BoxGeometry(2.26, 0.22, 6.4)), creamMat);
  tStripe.position.set(0, 1.0, 0.1);
  truck.add(tStripe);
  const tGlass = new THREE.Mesh(track(new THREE.BoxGeometry(1.9, 0.62, 0.12)), glassMat);
  tGlass.position.set(0, 1.9, 3.16);
  truck.add(tGlass);
  const tLadder = new THREE.Mesh(track(new THREE.BoxGeometry(0.85, 0.16, 4.8)), chromeMat);
  tLadder.position.set(0, 2.42, -0.4);
  truck.add(tLadder);
  const twGeo = track(new THREE.CylinderGeometry(0.36, 0.36, 0.28, 10));
  twGeo.rotateZ(Math.PI / 2);
  for (const [wx, wz] of [[-1.02, 2.0], [1.02, 2.0], [-1.02, -1.6], [1.02, -1.6]]) {
    const w = new THREE.Mesh(twGeo, tireMat);
    w.position.set(wx, 0.36, wz);
    truck.add(w);
  }
  g.add(truck);

  // 5. Crisp Parapet Signboard + Roof Floating Signage Sprite
  const signTex = track(makeFireStationSignTexture());
  const signBoard = new THREE.Mesh(
    track(new THREE.PlaneGeometry(13.2, 3.2)),
    track(new THREE.MeshBasicMaterial({ map: signTex }))
  );
  signBoard.position.set(-1.2, hallH + 2.1, hallZ + hallD * 0.5 + 0.24);
  g.add(signBoard);

  const signSpriteMat = track(new THREE.SpriteMaterial({ map: signTex, depthTest: true }));
  const signSprite = new THREE.Sprite(signSpriteMat);
  signSprite.position.set(-0.5, hallH + 5.2, hallZ);
  signSprite.scale.set(13.4, 3.35, 1);
  g.add(signSprite);

  // Protective bollards flanking the EXIT and RETURN lanes
  const bolGeo = track(new THREE.CylinderGeometry(0.11, 0.13, 0.85, 8));
  for (const bx of [-4.1, 3.6, 10.9]) {
    const bol = new THREE.Mesh(bolGeo, yellowMat);
    bol.position.set(bx, 0.52, plotD * 0.5 + 0.6);
    g.add(bol);
  }

  mergeGroupMeshesByMaterial(g, { disposables });
  scene.add(g);

  const updateFireStation = (timeSec: number) => {
    const pulse = Math.sin(timeSec * 4.8) > 0 ? 3.2 : 0.35;
    beaconRedMat.emissiveIntensity = pulse;
    beaconAmberMat.emissiveIntensity = Math.sin(timeSec * 3.1 + 1.2) > 0 ? 2.2 : 0.25;
  };

  return { updateFireStation, disposables };
}
