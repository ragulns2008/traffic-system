import * as THREE from 'three';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

export interface ProceduralTextureSet {
  asphaltMap: THREE.CanvasTexture;
  asphaltBump: THREE.CanvasTexture;
  sidewalkMap: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  arrowForward: THREE.CanvasTexture;
  arrowStraightRight: THREE.CanvasTexture;
  arrowStraightLeft: THREE.CanvasTexture;
  windowFacadeLight: THREE.CanvasTexture;
  windowFacadeDark: THREE.CanvasTexture;
  windowFacadeWarm: THREE.CanvasTexture;
  windowFacadeGrey: THREE.CanvasTexture;
  windowFacadeBrown: THREE.CanvasTexture;
  shopfrontMap: THREE.CanvasTexture;
  grassMap: THREE.CanvasTexture;
  barkMap: THREE.CanvasTexture;
  leafClusterMap: THREE.CanvasTexture;
  stonePathMap: THREE.CanvasTexture;
  playFloorMap: THREE.CanvasTexture;
  soilMulchMap: THREE.CanvasTexture;
  dispose: () => void;
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTextureSet {
  const all: THREE.CanvasTexture[] = [];

  const finalizeColor = (c: HTMLCanvasElement, repeatX = 1, repeatY = 1) => {
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = Math.min(8, maxAnisotropy);
    all.push(tex);
    return tex;
  };

  // 1. Asphalt diffuse + grain bump
  const [ac, actx] = makeCanvas(256, 256);
  actx.fillStyle = '#333b48';
  actx.fillRect(0, 0, 256, 256);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const aImg = actx.getImageData(0, 0, 256, 256);
  const aData = aImg.data;
  for (let i = 0; i < 6500; i++) {
    const x = Math.floor(rand() * 255);
    const y = Math.floor(rand() * 255);
    const v = 42 + Math.floor(rand() * 28);
    const r = v;
    const g = v + 5;
    const b = v + 12;
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const idx = ((y + dy) * 256 + (x + dx)) * 4;
        aData[idx] = r;
        aData[idx + 1] = g;
        aData[idx + 2] = b;
        aData[idx + 3] = 255;
      }
    }
  }
  actx.putImageData(aImg, 0, 0);
  const asphaltMap = finalizeColor(ac, 4, 4);

  const [abc, abctx] = makeCanvas(256, 256);
  abctx.fillStyle = '#808080';
  abctx.fillRect(0, 0, 256, 256);
  const abImg = abctx.getImageData(0, 0, 256, 256);
  const abData = abImg.data;
  for (let i = 0; i < 8000; i++) {
    const x = Math.floor(rand() * 255);
    const y = Math.floor(rand() * 255);
    const v = 90 + Math.floor(rand() * 75);
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const idx = ((y + dy) * 256 + (x + dx)) * 4;
        abData[idx] = v;
        abData[idx + 1] = v;
        abData[idx + 2] = v;
        abData[idx + 3] = 255;
      }
    }
  }
  abctx.putImageData(abImg, 0, 0);
  const asphaltBump = new THREE.CanvasTexture(abc);
  asphaltBump.wrapS = THREE.RepeatWrapping;
  asphaltBump.wrapT = THREE.RepeatWrapping;
  asphaltBump.repeat.set(4, 4);
  asphaltBump.anisotropy = Math.min(8, maxAnisotropy);
  all.push(asphaltBump);

  // 2. Concrete sidewalk paving
  const [sc, sctx] = makeCanvas(256, 256);
  sctx.fillStyle = '#d8dde3';
  sctx.fillRect(0, 0, 256, 256);
  sctx.strokeStyle = '#c4cbd4';
  sctx.lineWidth = 2;
  for (let i = 0; i <= 256; i += 64) {
    sctx.beginPath();
    sctx.moveTo(i, 0);
    sctx.lineTo(i, 256);
    sctx.stroke();
    sctx.beginPath();
    sctx.moveTo(0, i);
    sctx.lineTo(256, i);
    sctx.stroke();
  }
  const sImg = sctx.getImageData(0, 0, 256, 256);
  const sData = sImg.data;
  for (let i = 0; i < 2000; i++) {
    const x = Math.floor(rand() * 255);
    const y = Math.floor(rand() * 255);
    const v = 205 + Math.floor(rand() * 24);
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const idx = ((y + dy) * 256 + (x + dx)) * 4;
        sData[idx] = Math.round(sData[idx] * 0.65 + v * 0.35);
        sData[idx + 1] = Math.round(sData[idx + 1] * 0.65 + (v + 2) * 0.35);
        sData[idx + 2] = Math.round(sData[idx + 2] * 0.65 + (v + 5) * 0.35);
      }
    }
  }
  sctx.putImageData(sImg, 0, 0);
  const sidewalkMap = finalizeColor(sc, 8, 8);

  // 3. Rich manicured Indian park lawn grass with crisp natural mowing bands & blade texture
  const [gc, gctx] = makeCanvas(256, 256);
  gctx.fillStyle = '#3f6a2e';
  gctx.fillRect(0, 0, 256, 256);
  for (let band = 0; band < 8; band++) {
    if (band % 2 === 0) {
      gctx.fillStyle = 'rgba(92, 138, 58, 0.28)';
      gctx.fillRect(band * 32, 0, 32, 256);
    } else {
      gctx.fillStyle = 'rgba(38, 66, 26, 0.22)';
      gctx.fillRect(band * 32, 0, 32, 256);
    }
  }
  const gImg = gctx.getImageData(0, 0, 256, 256);
  const gData = gImg.data;
  for (let i = 0; i < 6500; i++) {
    const x = Math.floor(rand() * 255);
    const y = Math.floor(rand() * 254);
    const g = 78 + Math.floor(rand() * 52);
    const sr = g - 26;
    const sg = g;
    const sb = g - 34;
    for (let dy = 0; dy < 3; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const idx = ((y + dy) * 256 + (x + dx)) * 4;
        gData[idx] = Math.round(gData[idx] * 0.52 + sr * 0.48);
        gData[idx + 1] = Math.round(gData[idx + 1] * 0.52 + sg * 0.48);
        gData[idx + 2] = Math.round(gData[idx + 2] * 0.52 + sb * 0.48);
      }
    }
  }
  gctx.putImageData(gImg, 0, 0);
  const grassMap = finalizeColor(gc, 4, 4);

  // 4. Soft radial contact shadow disc for vehicles
  const [shc, shctx] = makeCanvas(128, 128);
  const grad = shctx.createRadialGradient(64, 64, 12, 64, 64, 58);
  grad.addColorStop(0, 'rgba(15, 23, 42, 0.55)');
  grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.25)');
  grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
  shctx.fillStyle = grad;
  shctx.fillRect(0, 0, 128, 128);
  const contactShadow = new THREE.CanvasTexture(shc);
  contactShadow.colorSpace = THREE.SRGBColorSpace;
  all.push(contactShadow);

  // 5. Straight road direction arrow
  const [afc, afctx] = makeCanvas(128, 256);
  afctx.clearRect(0, 0, 128, 256);
  afctx.fillStyle = 'rgba(241, 245, 249, 0.88)';
  afctx.fillRect(54, 88, 20, 140);
  afctx.beginPath();
  afctx.moveTo(64, 24);
  afctx.lineTo(106, 102);
  afctx.lineTo(22, 102);
  afctx.closePath();
  afctx.fill();
  const arrowForward = new THREE.CanvasTexture(afc);
  arrowForward.colorSpace = THREE.SRGBColorSpace;
  arrowForward.anisotropy = Math.min(8, maxAnisotropy);
  all.push(arrowForward);

  // 6. Straight + right turn arrow
  const [arc, arctx] = makeCanvas(128, 256);
  arctx.clearRect(0, 0, 128, 256);
  arctx.fillStyle = 'rgba(241, 245, 249, 0.88)';
  arctx.fillRect(42, 92, 18, 134);
  arctx.beginPath();
  arctx.moveTo(51, 28);
  arctx.lineTo(86, 100);
  arctx.lineTo(16, 100);
  arctx.closePath();
  arctx.fill();
  arctx.fillRect(52, 145, 42, 16);
  arctx.beginPath();
  arctx.moveTo(116, 153);
  arctx.lineTo(86, 125);
  arctx.lineTo(86, 181);
  arctx.closePath();
  arctx.fill();
  const arrowStraightRight = new THREE.CanvasTexture(arc);
  arrowStraightRight.colorSpace = THREE.SRGBColorSpace;
  arrowStraightRight.anisotropy = Math.min(8, maxAnisotropy);
  all.push(arrowStraightRight);

  // 6b. Straight + left turn arrow (inner lane)
  const [alc, alctx] = makeCanvas(128, 256);
  alctx.clearRect(0, 0, 128, 256);
  alctx.fillStyle = 'rgba(241, 245, 249, 0.88)';
  alctx.fillRect(68, 92, 18, 134);
  alctx.beginPath();
  alctx.moveTo(77, 28);
  alctx.lineTo(112, 100);
  alctx.lineTo(42, 100);
  alctx.closePath();
  alctx.fill();
  alctx.fillRect(34, 145, 42, 16);
  alctx.beginPath();
  alctx.moveTo(12, 153);
  alctx.lineTo(42, 125);
  alctx.lineTo(42, 181);
  alctx.closePath();
  alctx.fill();
  const arrowStraightLeft = new THREE.CanvasTexture(alc);
  arrowStraightLeft.colorSpace = THREE.SRGBColorSpace;
  arrowStraightLeft.anisotropy = Math.min(8, maxAnisotropy);
  all.push(arrowStraightLeft);

  // 7. Realistic Indian urban building window facades (cream, beige, concrete grey, soft brown, muted blue)
  const makeDetailedFacade = (
    base: string,
    spandrel: string,
    glassDark: string,
    glassLit: string,
    accentTrim: string,
    balconyRail: boolean
  ) => {
    const [fc, fctx] = makeCanvas(256, 256);
    fctx.fillStyle = base;
    fctx.fillRect(0, 0, 256, 256);

    // Subtle plaster grain so walls never look flat plastic
    for (let i = 0; i < 1800; i++) {
      const gx = Math.floor(rand() * 256);
      const gy = Math.floor(rand() * 256);
      fctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(30,25,20,0.05)';
      fctx.fillRect(gx, gy, 3, 2);
    }

    const cols = 4;
    const rows = 6;
    const cw = 256 / cols;
    const ch = 256 / rows;

    for (let r = 0; r < rows; r++) {
      const ry = r * ch;
      // Floor slab ledge / chajja band
      fctx.fillStyle = spandrel;
      fctx.fillRect(0, ry, 256, 6);
      fctx.fillStyle = accentTrim;
      fctx.fillRect(0, ry + 6, 256, 3);

      for (let c = 0; c < cols; c++) {
        const cx = c * cw;
        const wx = cx + 8;
        const wy = ry + 13;
        const ww = cw - 16;
        const wh = ch - 19;

        // Window sunshade / recess shadow
        fctx.fillStyle = 'rgba(25, 30, 38, 0.25)';
        fctx.fillRect(wx - 2, wy - 2, ww + 4, wh + 3);

        // Window glass pane
        const isLit = rand() > 0.68;
        fctx.fillStyle = isLit ? glassLit : glassDark;
        fctx.fillRect(wx, wy, ww, wh);

        // Mullion crossbars
        fctx.fillStyle = spandrel;
        fctx.fillRect(wx + ww * 0.48, wy, 2, wh);
        fctx.fillRect(wx, wy + wh * 0.55, ww, 2);

        // Subtle daylight glass reflection streak
        fctx.fillStyle = 'rgba(255,255,255,0.16)';
        fctx.fillRect(wx + 2, wy + 2, 7, wh - 4);

        // Optional apartment balcony railing bars across alternating bays
        if (balconyRail && c % 2 === 1) {
          fctx.fillStyle = accentTrim;
          fctx.fillRect(cx + 4, ry + ch - 12, cw - 8, 3);
          fctx.fillStyle = '#334155';
          for (let bx = cx + 6; bx < cx + cw - 6; bx += 6) {
            fctx.fillRect(bx, ry + ch - 12, 2, 9);
          }
        }
      }
    }
    return finalizeColor(fc, 1, 1);
  };

  // Light cream & terracotta residential facade
  const windowFacadeLight = makeDetailedFacade('#ede0c8', '#d7c3a3', '#3b4e61', '#c7dce8', '#b86f52', true);
  // Muted slate-blue commercial glass tower
  const windowFacadeDark = makeDetailedFacade('#7f97ae', '#5f768c', '#2c4154', '#9ec2db', '#4a6075', false);
  // Warm sandstone beige plaza facade
  const windowFacadeWarm = makeDetailedFacade('#dcc9ad', '#c1ab8c', '#3d4854', '#d8cfa8', '#9e8463', true);
  // Urban architectural grey office facade
  const windowFacadeGrey = makeDetailedFacade('#aeb6be', '#8b959f', '#354352', '#bfd1de', '#64707c', false);
  // Soft brown / ochre Indian commercial building facade
  const windowFacadeBrown = makeDetailedFacade('#c89f81', '#a47d61', '#38414a', '#e0c69f', '#7d563c', true);

  // 8. Ground-floor Indian shopfront facade (shutters, display windows, colored signboards)
  const [sfc, sfctx] = makeCanvas(256, 128);
  sfctx.fillStyle = '#e6dac6';
  sfctx.fillRect(0, 0, 256, 128);
  const shopColors = ['#1d4ed8', '#b91c1c', '#15803d', '#b45309'];
  const shopLabels = ['PHARMACY', 'BAKERY', 'MOBILE', 'SUPERMART'];
  for (let i = 0; i < 4; i++) {
    const sx = i * 64;
    // Masonry pillar
    sfctx.fillStyle = '#c4b197';
    sfctx.fillRect(sx, 0, 5, 128);
    // Shop signboard fascia
    sfctx.fillStyle = shopColors[i];
    sfctx.fillRect(sx + 5, 14, 58, 22);
    sfctx.fillStyle = '#ffffff';
    sfctx.font = 'bold 8px sans-serif';
    sfctx.textAlign = 'center';
    sfctx.fillText(shopLabels[i], sx + 34, 28);
    // Striped fabric awning
    for (let st = 0; st < 6; st++) {
      sfctx.fillStyle = st % 2 === 0 ? shopColors[i] : '#f8fafc';
      sfctx.fillRect(sx + 5 + st * 9.6, 36, 9.6, 10);
    }
    // Dark recessed shopfront glass + rolling door
    sfctx.fillStyle = '#24303f';
    sfctx.fillRect(sx + 9, 50, 32, 54);
    sfctx.fillStyle = '#475569';
    sfctx.fillRect(sx + 44, 50, 16, 78);
    // Interior warm glow
    sfctx.fillStyle = 'rgba(253, 230, 138, 0.25)';
    sfctx.fillRect(sx + 12, 54, 26, 36);
    // Sidewalk plinth
    sfctx.fillStyle = '#9ca3af';
    sfctx.fillRect(sx + 5, 114, 59, 14);
  }
  const shopfrontMap = finalizeColor(sfc, 1, 1);

  // 9. Realistic fissured Indian roadside tree bark (Neem / Rain Tree style)
  const [bkc, bkctx] = makeCanvas(128, 256);
  bkctx.fillStyle = '#5a4d41';
  bkctx.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 65; i++) {
    const bx = Math.floor(rand() * 128);
    const bw = 2 + Math.floor(rand() * 5);
    const shade = 62 + Math.floor(rand() * 38);
    bkctx.fillStyle = `rgb(${shade + 8},${shade},${shade - 10})`;
    bkctx.fillRect(bx, 0, bw, 256);
  }
  for (let i = 0; i < 240; i++) {
    const bx = Math.floor(rand() * 128);
    const by = Math.floor(rand() * 256);
    const bh = 18 + Math.floor(rand() * 44);
    bkctx.fillStyle = rand() > 0.35 ? 'rgba(38, 30, 24, 0.55)' : 'rgba(130, 122, 108, 0.28)';
    bkctx.fillRect(bx, by, 1 + Math.floor(rand() * 3), bh);
  }
  // Subtle dry bark moss flecks
  for (let i = 0; i < 45; i++) {
    const bx = Math.floor(rand() * 128);
    const by = Math.floor(rand() * 256);
    bkctx.fillStyle = 'rgba(84, 98, 68, 0.22)';
    bkctx.fillRect(bx, by, 5, 6);
  }
  const barkMap = finalizeColor(bkc, 1, 2);

  // 10. Alpha-cutout botanical leaf-cluster spray texture (pointed Neem / Peepal leaflets + twigs)
  const [lfc, lfctx] = makeCanvas(256, 256);
  lfctx.clearRect(0, 0, 256, 256);

  // Fine branching woody twigs radiating from center-bottom
  lfctx.strokeStyle = '#534739';
  lfctx.lineWidth = 4;
  lfctx.lineCap = 'round';
  const twigEnds: Array<[number, number]> = [
    [54, 96], [84, 52], [128, 34], [174, 52], [206, 98],
    [68, 152], [190, 150], [128, 86], [100, 118], [156, 118],
  ];
  for (const [tx, ty] of twigEnds) {
    lfctx.beginPath();
    lfctx.moveTo(128, 178);
    lfctx.quadraticCurveTo((128 + tx) * 0.5, (178 + ty) * 0.5 + 10, tx, ty);
    lfctx.stroke();
  }

  // Paint ~235 layered pointed elliptical leaflets in varied natural shades (neutral bright green so instanceColor tints cleanly)
  const leafShades = ['#bfd4a8', '#a6c28f', '#8fab77', '#cde0b8', '#7d9966', '#98b47f'];
  for (let i = 0; i < 235; i++) {
    const anchor = twigEnds[i % twigEnds.length];
    const spread = 10 + rand() * 38;
    const ang = rand() * Math.PI * 2;
    const lx = anchor[0] + Math.cos(ang) * spread;
    const ly = anchor[1] + Math.sin(ang) * spread;
    const dCenter = Math.hypot(lx - 128, ly - 120);
    if (dCenter > 114) continue;

    const leafLen = 16 + rand() * 16;
    const leafWid = 7.2 + rand() * 6;
    const rot = Math.atan2(ly - 135, lx - 128) + (rand() - 0.5) * 0.9;

    lfctx.save();
    lfctx.translate(lx, ly);
    lfctx.rotate(rot);
    lfctx.fillStyle = leafShades[Math.floor(rand() * leafShades.length)];
    lfctx.beginPath();
    lfctx.moveTo(-leafLen * 0.5, 0);
    lfctx.quadraticCurveTo(0, -leafWid, leafLen * 0.55, 0);
    lfctx.quadraticCurveTo(0, leafWid, -leafLen * 0.5, 0);
    lfctx.closePath();
    lfctx.fill();
    // Subtle dark center vein
    lfctx.strokeStyle = 'rgba(55, 75, 42, 0.32)';
    lfctx.lineWidth = 1;
    lfctx.beginPath();
    lfctx.moveTo(-leafLen * 0.4, 0);
    lfctx.lineTo(leafLen * 0.42, 0);
    lfctx.stroke();
    lfctx.restore();
  }
  const leafClusterMap = new THREE.CanvasTexture(lfc);
  leafClusterMap.colorSpace = THREE.SRGBColorSpace;
  leafClusterMap.anisotropy = Math.min(8, maxAnisotropy);
  all.push(leafClusterMap);

  // 11. Natural warm Indian sandstone / cobblestone park walkway paving
  const [spc, spctx] = makeCanvas(256, 256);
  spctx.fillStyle = '#b9aa92';
  spctx.fillRect(0, 0, 256, 256);
  const stonePalette = ['#c8ba9f', '#b8a88e', '#c2b399', '#a99980', '#cfc2ab'];
  for (let row = 0; row < 8; row++) {
    const offset = row % 2 === 0 ? 0 : 24;
    for (let col = -1; col < 6; col++) {
      const sx = col * 48 + offset;
      const sy = row * 32;
      spctx.fillStyle = stonePalette[Math.floor(rand() * stonePalette.length)];
      spctx.fillRect(sx + 2, sy + 2, 44, 28);
      spctx.strokeStyle = 'rgba(84, 72, 58, 0.42)';
      spctx.lineWidth = 1.5;
      spctx.strokeRect(sx + 2, sy + 2, 44, 28);
    }
  }
  for (let i = 0; i < 2400; i++) {
    const gx = Math.floor(rand() * 256);
    const gy = Math.floor(rand() * 256);
    spctx.fillStyle = rand() > 0.5 ? 'rgba(255,246,230,0.18)' : 'rgba(72,62,50,0.2)';
    spctx.fillRect(gx, gy, 2, 2);
  }
  const stonePathMap = finalizeColor(spc, 5, 5);

  // 12. Soft speckled EPDM rubber playground safety flooring (rich terracotta + muted teal granules)
  const [pfc, pfctx] = makeCanvas(256, 256);
  pfc.width = 256;
  pfc.height = 256;
  pfctx.fillStyle = '#ad6846';
  pfctx.fillRect(0, 0, 256, 256);
  const epdmSpecks = ['#965436', '#c9855e', '#dfb997', '#744834', '#c9a26e', '#5b8270'];
  for (let i = 0; i < 6500; i++) {
    const gx = Math.floor(rand() * 256);
    const gy = Math.floor(rand() * 256);
    pfctx.fillStyle = epdmSpecks[Math.floor(rand() * epdmSpecks.length)];
    pfctx.fillRect(gx, gy, 2, 2);
  }
  // Subtle rubber tile seams
  pfctx.strokeStyle = 'rgba(72, 44, 28, 0.34)';
  pfctx.lineWidth = 2;
  for (let t = 64; t < 256; t += 64) {
    pfctx.beginPath();
    pfctx.moveTo(t, 0);
    pfctx.lineTo(t, 256);
    pfctx.stroke();
    pfctx.beginPath();
    pfctx.moveTo(0, t);
    pfctx.lineTo(256, t);
    pfctx.stroke();
  }
  const playFloorMap = finalizeColor(pfc, 3, 3);

  // 13. Dark garden bed mulch / soil texture
  const [slc, slctx] = makeCanvas(128, 128);
  slctx.fillStyle = '#4e3b2a';
  slctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 2400; i++) {
    const gx = Math.floor(rand() * 128);
    const gy = Math.floor(rand() * 128);
    slctx.fillStyle = rand() > 0.45 ? 'rgba(62,45,30,0.6)' : 'rgba(110,84,58,0.45)';
    slctx.fillRect(gx, gy, 3, 2);
  }
  const soilMulchMap = finalizeColor(slc, 3, 3);

  return {
    asphaltMap,
    asphaltBump,
    sidewalkMap,
    contactShadow,
    arrowForward,
    arrowStraightRight,
    arrowStraightLeft,
    windowFacadeLight,
    windowFacadeDark,
    windowFacadeWarm,
    windowFacadeGrey,
    windowFacadeBrown,
    shopfrontMap,
    grassMap,
    barkMap,
    leafClusterMap,
    stonePathMap,
    playFloorMap,
    soilMulchMap,
    dispose: () => {
      for (const t of all) t.dispose();
    },
  };
}

export function makeJunctionSignTexture(label: string, subtitle: string): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 92);
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.roundRect(6, 6, 500, 80, 16);
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 4;
  ctx.stroke();

  const text = `${label} · ${subtitle}`;
  const fontSize = text.length > 18 ? 34 : text.length > 14 ? 38 : 42;
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 47);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeRoadSignTexture(kind: 'STOP' | 'SPEED' | 'BUS'): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  ctx.clearRect(0, 0, 128, 128);
  if (kind === 'STOP') {
    ctx.fillStyle = '#dc2626';
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = Math.PI / 8 + (i * Math.PI) / 4;
      const px = 64 + Math.cos(a) * 56;
      const py = 64 + Math.sin(a) * 56;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('STOP', 64, 66);
  } else if (kind === 'SPEED') {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(64, 64, 54, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 12;
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 46px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('40', 64, 67);
  } else {
    ctx.fillStyle = '#1d4ed8';
    ctx.beginPath();
    ctx.roundRect(10, 26, 108, 76, 10);
    ctx.fill();
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('BUS', 64, 52);
    ctx.font = '600 18px system-ui, sans-serif';
    ctx.fillText('STOP', 64, 78);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeHospitalSignTexture(name: string): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 128);
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.roundRect(6, 6, 500, 116, 14);
  ctx.fill();
  ctx.strokeStyle = '#dc2626';
  ctx.lineWidth = 8;
  ctx.stroke();

  // Red cross badge on left
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(36, 48, 52, 28);
  ctx.fillRect(48, 36, 28, 52);

  // Main HOSPITAL title
  ctx.fillStyle = '#991b1b';
  ctx.font = '800 46px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('HOSPITAL', 112, 50);

  // Subtitle / name
  ctx.fillStyle = '#0f172a';
  ctx.font = '700 22px system-ui, -apple-system, sans-serif';
  ctx.fillText(name.slice(0, 28), 114, 92);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeAmbulanceEntrySignTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 96);
  ctx.fillStyle = '#991b1b';
  ctx.beginPath();
  ctx.roundRect(4, 4, 504, 88, 12);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 6;
  ctx.stroke();

  // White arrow pointing down/inward
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(48, 22);
  ctx.lineTo(66, 22);
  ctx.lineTo(66, 52);
  ctx.lineTo(78, 52);
  ctx.lineTo(57, 76);
  ctx.lineTo(36, 52);
  ctx.lineTo(48, 52);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#fef2f2';
  ctx.font = '800 38px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('AMBULANCE ENTRY', 274, 50);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeAmbulanceBayDecalTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 512);
  ctx.clearRect(0, 0, 256, 512);

  // Subtle dark bay fill
  ctx.fillStyle = 'rgba(127, 29, 29, 0.34)';
  ctx.fillRect(10, 10, 236, 492);

  // Crisp red-and-white border frame
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 14;
  ctx.strokeRect(14, 14, 228, 484);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 6;
  ctx.setLineDash([22, 14]);
  ctx.strokeRect(28, 28, 200, 456);
  ctx.setLineDash([]);

  // Center red cross emblem
  ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.fillRect(106, 178, 44, 118);
  ctx.fillRect(69, 215, 118, 44);
  ctx.fillStyle = 'rgba(220, 38, 38, 0.92)';
  ctx.fillRect(114, 186, 28, 102);
  ctx.fillRect(77, 223, 102, 28);

  // Stenciled bay text
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 30px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('AMB', 128, 86);
  ctx.fillText('BAY', 128, 424);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeFireStationSignTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 128);
  ctx.fillStyle = '#7f1d1d';
  ctx.beginPath();
  ctx.roundRect(6, 6, 500, 116, 14);
  ctx.fill();
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 8;
  ctx.stroke();

  // Flame / shield badge on left
  ctx.fillStyle = '#fbbf24';
  ctx.beginPath();
  ctx.moveTo(64, 26);
  ctx.quadraticCurveTo(96, 58, 84, 88);
  ctx.quadraticCurveTo(64, 104, 44, 88);
  ctx.quadraticCurveTo(32, 58, 64, 26);
  ctx.fill();
  ctx.fillStyle = '#dc2626';
  ctx.beginPath();
  ctx.moveTo(64, 48);
  ctx.quadraticCurveTo(80, 66, 74, 84);
  ctx.quadraticCurveTo(64, 92, 54, 84);
  ctx.quadraticCurveTo(48, 66, 64, 48);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 44px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('FIRE STATION', 112, 50);

  ctx.fillStyle = '#fde68a';
  ctx.font = '700 22px system-ui, -apple-system, sans-serif';
  ctx.fillText('J8 · EMERGENCY RESPONSE HQ', 114, 92);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
