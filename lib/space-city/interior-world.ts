import * as THREE from 'three';
import { SPACE_CITY } from './config';

// Colossal Sunlit O'Neill Cylinder Interior Metropolis (8 km diameter x 24 km long).
// Directly inspired by Blue Origin's O'Neill Cylinder Solarpunk & Rural-to-Urban concept art:
//   - 360-degree curved cylindrical interior (inner radius 3,960 m, 24 km long):
//       * 3 vast sunlit green land/city valleys (bottom valley where you stand + 2 valleys
//         curving UPSIDE DOWN OVERHEAD in the sky!)
//       * 3 colossal gridded panoramic space-window ceilings showing REAL live stars, Milky Way,
//         Sun, Moon & Earth right through the overhead glass!
//   - Bright daylight blue atmospheric glow & fluffy drifting 3D cloud deck inside the cylinder
//   - Winding reflective river & central lake + modern bridges + lush farmland & parks
//   - Monumental sweeping silver Central Elevator Spire rising ~3.9 km straight into the
//     overhead star-filled space-window ceiling
//   - Hero Solarpunk Diagrid Sky-Garden Towers (with rooftop forests & sky-parks),
//     arched eco-monument, Marina-Bay-style sky-park tri-towers + 1,200 instanced sunlit skyscrapers
//   - Elevated curved dual-track Maglev Viaduct with 3 animated aerodynamic Bullet Trains
//     racing from foreground straight up into the curving upside-down horizon!
//   - Foreground sleek curved glass Observation Terrace perched high above the valley.

export interface OneillInteriorWorld {
  group: THREE.Group;
  /** Local eye position (metres) on the elevated Observation Terrace. */
  eyeLocal: THREE.Vector3;
  /** Call each frame with elapsed time (s) to animate bullet trains & drifting clouds. */
  update: (elapsedS: number) => void;
  dispose: () => void;
}

/** High-resolution (2048x1024) sunlit countryside, winding river, farmland & urban tapestry for the 3 land strips. */
function buildLandStripTexture() {
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 1024;
  const ctx = c.getContext('2d');
  if (ctx) {
    // Rich sunlit valley grass & rolling hills base.
    const bg = ctx.createLinearGradient(0, 0, 2048, 0);
    bg.addColorStop(0, '#3a6b35');
    bg.addColorStop(0.25, '#598d42');
    bg.addColorStop(0.5, '#4b7e3c');
    bg.addColorStop(0.75, '#649648');
    bg.addColorStop(1, '#376432');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 2048, 1024);

    // Patchwork sunlit agricultural fields & golden-green terraced farms.
    const fieldCols = ['#6ea043', '#84ad4a', '#4e833b', '#98b052', '#3f7337', '#b4ba5e'];
    for (let i = 0; i < 240; i++) {
      const fx = (i * 193) % 2048;
      const fy = (i * 131) % 1024;
      const fw = 60 + ((i * 37) % 140);
      const fh = 36 + ((i * 53) % 100);
      ctx.fillStyle = fieldCols[i % fieldCols.length];
      ctx.globalAlpha = 0.55;
      ctx.fillRect(fx, fy, fw, fh);
    }
    ctx.globalAlpha = 1.0;

    // Winding shimmering blue river & central lakes running along the 24 km valley (X axis = length).
    ctx.strokeStyle = '#2579a8';
    ctx.lineWidth = 46;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let x = 0; x <= 2048; x += 24) {
      const y = 512 + Math.sin(x * 0.0085) * 145 + Math.cos(x * 0.019) * 55;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Sunlit cyan highlight along river center.
    ctx.strokeStyle = '#5bbce8';
    ctx.lineWidth = 18;
    ctx.stroke();

    // Scenic lakes along the valley.
    for (const [lx, ly, rx, ry] of [
      [420, 480, 95, 55],
      [1080, 560, 130, 75],
      [1640, 440, 110, 60]
    ]) {
      ctx.fillStyle = '#2b86b8';
      ctx.beginPath();
      ctx.ellipse(lx, ly, rx, ry, 0.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Urban city districts (white/silver streets & plazas) flanking the river.
    for (const [ux, uy, uw, uh] of [
      [620, 260, 340, 200],
      [960, 620, 420, 220],
      [1420, 280, 360, 210]
    ]) {
      ctx.fillStyle = 'rgba(205, 215, 224, 0.52)';
      ctx.fillRect(ux, uy, uw, uh);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 2;
      for (let gx = ux; gx <= ux + uw; gx += 22) {
        ctx.beginPath();
        ctx.moveTo(gx, uy);
        ctx.lineTo(gx, uy + uh);
        ctx.stroke();
      }
      for (let gy = uy; gy <= uy + uh; gy += 22) {
        ctx.beginPath();
        ctx.moveTo(ux, gy);
        ctx.lineTo(ux + uw, gy);
        ctx.stroke();
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Crisp transparent space-frame glass grid for the 3 giant overhead space windows (lets real stars & Earth shine through!). */
function buildWindowGridTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 512, 512);
    // Faint sky-blue atmospheric glass tint (very transparent so stars & Earth stay crisp).
    ctx.fillStyle = 'rgba(130, 195, 255, 0.08)';
    ctx.fillRect(0, 0, 512, 512);
    // Structural aerospace glass mullions & illuminated rim ribs.
    ctx.strokeStyle = 'rgba(190, 212, 232, 0.72)';
    ctx.lineWidth = 5;
    for (let x = 0; x <= 512; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 512);
      ctx.stroke();
    }
    for (let y = 0; y <= 512; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(512, y);
      ctx.stroke();
    }
    // Thin white specular highlights along major ribs.
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 2;
    for (let x = 0; x <= 512; x += 128) {
      ctx.beginPath();
      ctx.moveTo(x + 2, 0);
      ctx.lineTo(x + 2, 512);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 18);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Diagrid Solarpunk glass skyscraper texture with green vertical sky-gardens. */
function buildDiagridTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#1b354c';
    ctx.fillRect(0, 0, 256, 512);
    // Sunlit cyan-silver glass reflections.
    const g = ctx.createLinearGradient(0, 0, 256, 512);
    g.addColorStop(0, '#78b7de');
    g.addColorStop(0.5, '#2d5778');
    g.addColorStop(1, '#a9daf5');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 512);
    // Lush green sky-garden triangle cutouts.
    ctx.fillStyle = '#38853f';
    for (let y = 32; y < 512; y += 96) {
      for (let x = 0; x < 256; x += 64) {
        if ((x + y) % 128 === 0) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + 32, y - 32);
          ctx.lineTo(x + 64, y);
          ctx.closePath();
          ctx.fill();
        }
      }
    }
    // Crisp white diagrid exoskeleton.
    ctx.strokeStyle = '#e5eef5';
    ctx.lineWidth = 6;
    for (let i = -512; i < 768; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 512, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(i + 512, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildOneillInteriorWorld(): OneillInteriorWorld {
  const group = new THREE.Group();
  group.name = 'oneill-interior-metropolis';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T) => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T) => {
    materials.push(m);
    return m;
  };

  const R = SPACE_CITY.radiusM - 40; // 3,960 m inner habitat radius
  const L = SPACE_CITY.lengthM; // 24,000 m length along local Z

  // Deterministic RNG for consistent, lush urban composition.
  let seed = 0x51a7c17;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // Materials (bright sunlit daytime Solarpunk palette matching the reference images!)
  const landTex = buildLandStripTexture();
  const winGridTex = buildWindowGridTexture();
  const diagridTex = buildDiagridTexture();
  textures.push(landTex, winGridTex, diagridTex);

  const landMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: landTex,
      roughness: 0.82,
      metalness: 0.05,
      side: THREE.BackSide
    })
  );
  const windowGridMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: winGridTex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  );
  const diagridMat = trackMat(new THREE.MeshStandardMaterial({ map: diagridTex, roughness: 0.25, metalness: 0.55 }));
  const towerWhite = trackMat(new THREE.MeshStandardMaterial({ color: 0xe6eff7, roughness: 0.32, metalness: 0.35 }));
  const towerGlass = trackMat(new THREE.MeshStandardMaterial({ color: 0x6bb0d8, roughness: 0.16, metalness: 0.72 }));
  const spireSilver = trackMat(new THREE.MeshStandardMaterial({ color: 0xd4e1ee, roughness: 0.24, metalness: 0.78 }));
  const parkGreen = trackMat(new THREE.MeshStandardMaterial({ color: 0x3b8438, roughness: 0.85, metalness: 0.02 }));
  const waterMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x2689be, roughness: 0.08, metalness: 0.35 }));
  const railMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xcfd8e3, roughness: 0.35, metalness: 0.75 }));
  const trainWhite = trackMat(new THREE.MeshStandardMaterial({ color: 0xf6f9fc, roughness: 0.18, metalness: 0.35 }));
  const trainBlue = trackMat(new THREE.MeshBasicMaterial({ color: 0x2e8bff }));
  const cloudMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0.0,
      transparent: true,
      opacity: 0.78,
      depthWrite: false
    })
  );
  const skyHazeMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x8cc9f5,
      transparent: true,
      opacity: 0.16,
      side: THREE.BackSide,
      depthWrite: false
    })
  );

  // ===========================================================================
  // 1. 360-DEGREE CYLINDRICAL WORLD: 3 SUNLIT LAND VALLEYS + 3 SPACE WINDOWS!
  //    In CylinderGeometry rotated X by +PI/2:
  //      theta = PI corresponds to local -Y (BOTTOM valley where we stand!)
  //      theta = 0 corresponds to local +Y (STRAIGHT OVERHEAD!)
  //    Wait: we want an UPSIDE-DOWN LAND STRIP straight overhead (theta = 0) flanked
  //    by TWO HUGE STAR-FILLED GLASS WINDOWS on left & right (just like Ref Image 1!),
  //    OR our bottom valley at theta = PI with 2 windows flanking overhead!
  //    With 3 land strips centered at theta = PI (bottom), PI/3 (upper-right), 5*PI/3 (upper-left)
  //    and 3 space windows centered at theta = 0 (overhead), 2*PI/3 (mid-right), 4*PI/3 (mid-left):
  //    Actually: if land is at PI (bottom) and 0 (overhead) -> that's 2 or 4 strips, OR with 3 strips:
  //    Center land strip #0 at PI (bottom, 150..210 deg) -> then land #1 is at 30..90 deg (upper-right)
  //    and land #2 is at 270..330 deg (upper-left), while straight overhead (330..30 deg) is a MASSIVE
  //    star-filled panoramic space window! Look at Ref Image 2: straight overhead IS a huge gridded
  //    star-filled window AND curving up on the right is the upside-down city strip!
  // ===========================================================================
  const stripArc = Math.PI / 3; // 60 degrees per strip
  for (let i = 0; i < 3; i++) {
    const landStart = Math.PI - stripArc * 0.5 + (i * Math.PI * 2) / 3;
    const winStart = landStart + stripArc;

    // Land valley shell (rendered from inside via BackSide)
    const landGeo = trackGeo(new THREE.CylinderGeometry(R, R, L, 24, 1, true, landStart, stripArc));
    landGeo.rotateX(Math.PI / 2);
    group.add(new THREE.Mesh(landGeo, landMat));

    // Giant transparent gridded space-window strip (real stars, Milky Way & Earth shine through!)
    const winGeo = trackGeo(new THREE.CylinderGeometry(R + 10, R + 10, L, 16, 1, true, winStart, stripArc));
    winGeo.rotateX(Math.PI / 2);
    group.add(new THREE.Mesh(winGeo, windowGridMat));

    // Massive structural boundary ribs separating land valleys from space windows
    for (const edgeAng of [landStart, winStart]) {
      const rib = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(110, 110, L)), spireSilver);
      rib.position.set(Math.sin(edgeAng) * R, Math.cos(edgeAng) * R, 0);
      rib.rotation.z = -edgeAng;
      group.add(rib);
    }
  }

  // Soft sunlit atmospheric sky-haze shell at far end-cap so distant 20 km horizon fades into bright blue air!
  const endHazeGeo = trackGeo(new THREE.SphereGeometry(R - 10, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.5));
  endHazeGeo.rotateX(-Math.PI / 2);
  const farCap = new THREE.Mesh(endHazeGeo, skyHazeMat);
  farCap.position.z = -L * 0.5;
  group.add(farCap);

  // Helper to place any object on the inner surface of the cylinder at (angle theta, z along length, height above ground)
  // On the bottom valley (theta = PI): x = sin(PI)*r = 0, y = cos(PI)*r = -r, UP points toward +Y (center)!
  const placeOnHull = (obj: THREE.Object3D, theta: number, z: number, heightAboveGround: number) => {
    const rad = R - heightAboveGround;
    obj.position.set(Math.sin(theta) * rad, Math.cos(theta) * rad, z);
    // Local +Y points radially INWARD toward the cylinder axis (artificial-gravity UP!)
    obj.rotation.set(0, 0, Math.PI - theta);
  };

  // ===========================================================================
  // 2. MONUMENTAL SWEEPING SILVER CENTRAL ELEVATOR SPIRE (Ref Image #2 hero!)
  //    Rises ~3,900 m from the bottom valley waterfront straight up into the
  //    star-filled overhead glass ceiling & central zero-G axis!
  // ===========================================================================
  const spireGroup = new THREE.Group();
  const spireZ = -4800;
  // Flared sweeping aerodynamic base + soaring tapered central shaft + observation rings
  const spireBase = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(160, 480, 1100, 28)), spireSilver);
  spireBase.position.y = 550;
  spireGroup.add(spireBase);

  const spireShaft = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(115, 165, 2900, 28)), spireSilver);
  spireShaft.position.y = 2500;
  spireGroup.add(spireShaft);

  const spireGlassCore = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(125, 175, 2600, 20)), towerGlass);
  spireGlassCore.position.y = 2400;
  spireGroup.add(spireGlassCore);

  // Iconic upper sky-hub rings near the central zero-G axis
  for (const ry of [2900, 3550]) {
    const ring = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(260, 42, 12, 32)), spireSilver);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = ry;
    spireGroup.add(ring);
  }
  placeOnHull(spireGroup, Math.PI - 0.12, spireZ, 0);
  group.add(spireGroup);

  // ===========================================================================
  // 3. HERO SOLARPUNK LANDMARKS (Diagrid Sky-Garden Towers, Arched Eco-Hall, Tri-Towers!)
  // ===========================================================================
  // Hero 1: Foreground-left Diagrid Sky-Garden Tower with lush mid-air tree deck (Ref Image #2 left!)
  const buildDiagridHero = (theta: number, z: number, height: number, radius: number) => {
    const g = new THREE.Group();
    const lower = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(radius * 0.92, radius, height * 0.62, 14)), diagridMat);
    lower.position.y = height * 0.31;
    g.add(lower);

    // Mid-tower sky-garden cutout with lush green trees & cantilevered observation slab!
    const deck = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(radius * 1.18, radius * 1.12, 8, 24)), towerWhite);
    deck.position.y = height * 0.63;
    g.add(deck);

    for (let t = 0; t < 7; t++) {
      const a = (t / 7) * Math.PI * 2;
      const tr = new THREE.Mesh(trackGeo(new THREE.IcosahedronGeometry(radius * 0.34, 1)), parkGreen);
      tr.position.set(Math.cos(a) * radius * 0.55, height * 0.69 + (t % 2) * 8, Math.sin(a) * radius * 0.55);
      g.add(tr);
    }

    // Upper sky-crown held by 4 slender white columns
    for (let c = 0; c < 4; c++) {
      const a = (c / 4) * Math.PI * 2;
      const col = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(2.5, 2.5, height * 0.18, 8)), towerWhite);
      col.position.set(Math.cos(a) * radius * 0.72, height * 0.72, Math.sin(a) * radius * 0.72);
      g.add(col);
    }
    const upperDeck = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(radius * 1.12, radius * 1.08, 7, 24)), towerWhite);
    upperDeck.position.y = height * 0.81;
    g.add(upperDeck);
    const crown = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(radius * 0.55, radius * 0.85, height * 0.2, 12)), diagridMat);
    crown.position.y = height * 0.91;
    g.add(crown);

    placeOnHull(g, theta, z, 0);
    group.add(g);
  };

  buildDiagridHero(Math.PI + 0.085, -1050, 310, 42);
  buildDiagridHero(Math.PI + 0.14, -1750, 380, 50);

  // Hero 2: Iconic Arched Eco-Monument in the central park (Ref Image #2 center!)
  const archGroup = new THREE.Group();
  const archGeo = trackGeo(new THREE.TorusGeometry(135, 34, 12, 28, Math.PI));
  const archMesh = new THREE.Mesh(archGeo, towerWhite);
  archGroup.add(archMesh);
  const archGreen = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(142, 16, 8, 28, Math.PI)), parkGreen);
  archGroup.add(archGreen);
  placeOnHull(archGroup, Math.PI + 0.025, -2450, 0);
  group.add(archGroup);

  // Hero 3: Marina-Bay-Style Tri-Tower SkyPark Complex along the river!
  const triGroup = new THREE.Group();
  for (const tx of [-120, 0, 120]) {
    const leg = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(58, 340, 82)), towerGlass);
    leg.position.set(tx, 170, 0);
    triGroup.add(leg);
  }
  const skyBoat = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(420, 26, 98)), towerWhite);
  skyBoat.position.set(0, 355, 0);
  triGroup.add(skyBoat);
  const skyLawn = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(390, 10, 80)), parkGreen);
  skyLawn.position.set(0, 372, 0);
  triGroup.add(skyLawn);
  placeOnHull(triGroup, Math.PI + 0.09, -3400, 0);
  group.add(triGroup);

  // ===========================================================================
  // 4. 1,100 INSTANCED SUNLIT SKYSCRAPERS + 800 INSTANCED PARK TREES
  //    Distributed across ALL 3 land valleys (so even the upside-down overhead
  //    continents have real 3D skyscrapers curving across the sky!)
  // ===========================================================================
  const dummy = new THREE.Object3D();
  const TOWER_COUNT = 1100;
  const towerGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const towersWhiteInst = new THREE.InstancedMesh(towerGeo, towerWhite, Math.floor(TOWER_COUNT / 2));
  const towersGlassInst = new THREE.InstancedMesh(towerGeo, towerGlass, Math.ceil(TOWER_COUNT / 2));
  let iw = 0;
  let ig = 0;

  for (let i = 0; i < TOWER_COUNT; i++) {
    // 65% in the main bottom valley (rich detail in view), 35% in the 2 overhead valleys!
    const strip = i < TOWER_COUNT * 0.65 ? 0 : i % 2 === 0 ? 1 : 2;
    const stripCenter = Math.PI + (strip * Math.PI * 2) / 3;
    const offAng = (rand() - 0.5) * (stripArc * 0.86);
    // Keep the central river & maglev corridor clear in the foreground of strip 0
    const z = strip === 0 ? -750 - rand() * 11500 : (rand() - 0.5) * 18000;
    if (strip === 0 && Math.abs(offAng) < 0.045 && z > -4200) continue;

    const theta = stripCenter + offAng;
    const w = 32 + rand() * 68;
    const d = 32 + rand() * 68;
    const h = 65 + Math.pow(rand(), 1.6) * 380;
    const rad = R - h * 0.5;

    dummy.position.set(Math.sin(theta) * rad, Math.cos(theta) * rad, z);
    dummy.rotation.set(0, 0, Math.PI - theta);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();

    if (i % 2 === 0 && iw < towersWhiteInst.count) towersWhiteInst.setMatrixAt(iw++, dummy.matrix);
    else if (ig < towersGlassInst.count) towersGlassInst.setMatrixAt(ig++, dummy.matrix);
  }
  towersWhiteInst.count = iw;
  towersGlassInst.count = ig;
  towersWhiteInst.instanceMatrix.needsUpdate = true;
  towersGlassInst.instanceMatrix.needsUpdate = true;
  group.add(towersWhiteInst, towersGlassInst);

  // 800 instanced lush green park trees along the foreground valley & riverbanks
  const TREE_COUNT = 800;
  const treeGeo = trackGeo(new THREE.IcosahedronGeometry(1, 1));
  const treesInst = new THREE.InstancedMesh(treeGeo, parkGreen, TREE_COUNT);
  for (let i = 0; i < TREE_COUNT; i++) {
    const offAng = (rand() - 0.5) * (stripArc * 0.88);
    const theta = Math.PI + offAng;
    const z = -200 - rand() * 6500;
    const s = 14 + rand() * 26;
    const rad = R - s * 0.7;
    dummy.position.set(Math.sin(theta) * rad, Math.cos(theta) * rad, z);
    dummy.rotation.set(0, 0, Math.PI - theta);
    dummy.scale.set(s * 1.15, s, s * 1.15);
    dummy.updateMatrix();
    treesInst.setMatrixAt(i, dummy.matrix);
  }
  treesInst.instanceMatrix.needsUpdate = true;
  group.add(treesInst);

  // ===========================================================================
  // 5. REFLECTIVE FOREGROUND RIVER RIBBON + ELEVATED MAGLEV VIADUCT & 3 BULLET TRAINS
  // ===========================================================================
  const riverRibbon = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(260, 14000)), waterMat);
  riverRibbon.rotation.x = -Math.PI / 2;
  riverRibbon.position.set(110, -R + 6, -6500);
  group.add(riverRibbon);

  // Elevated dual-track Maglev Viaduct sweeping straight from foreground into the far city!
  const railX = -65;
  const railY = -R + 55;
  const viaduct = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(28, 12, 14000)), railMat);
  viaduct.position.set(railX, railY, -6500);
  group.add(viaduct);

  const railPillarGeo = trackGeo(new THREE.CylinderGeometry(6, 10, 60, 10));
  const railPillars = new THREE.InstancedMesh(railPillarGeo, railMat, 40);
  for (let i = 0; i < 40; i++) {
    dummy.position.set(railX, -R + 28, -200 - i * 320);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    railPillars.setMatrixAt(i, dummy.matrix);
  }
  railPillars.instanceMatrix.needsUpdate = true;
  group.add(railPillars);

  // 3 Animated Sleek Aerodynamic Maglev Bullet Trains (white hull + blue racing stripe!)
  const trains: { group: THREE.Group; speed: number; offset: number; dir: number }[] = [];
  for (let t = 0; t < 3; t++) {
    const tg = new THREE.Group();
    for (let c = 0; c < 4; c++) {
      const car = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(11, 10, 56)), trainWhite);
      car.position.z = c * 62;
      tg.add(car);
      const stripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(11.6, 3.2, 54)), trainBlue);
      stripe.position.set(0, 1.5, c * 62);
      tg.add(stripe);
    }
    tg.position.set(railX + (t % 2 === 0 ? -7 : 7), railY + 11, -1200 - t * 2400);
    group.add(tg);
    trains.push({ group: tg, speed: 240 + t * 45, offset: t * 3800, dir: t % 2 === 0 ? -1 : 1 });
  }

  // ===========================================================================
  // 6. FLUFFY DRIFTING 3D CLOUD DECK INSIDE THE CYLINDER (Ref Images #1 & #2!)
  // ===========================================================================
  const CLOUD_COUNT = 65;
  const cloudGeo = trackGeo(new THREE.IcosahedronGeometry(1, 2));
  const clouds = new THREE.InstancedMesh(cloudGeo, cloudMat, CLOUD_COUNT);
  const cloudSpecs: { theta: number; z: number; alt: number; sx: number; sy: number; sz: number; drift: number }[] = [];
  for (let i = 0; i < CLOUD_COUNT; i++) {
    const theta = Math.PI + (rand() - 0.5) * 2.2;
    const z = -1200 - rand() * 14000;
    const alt = 950 + rand() * 900;
    const sx = 240 + rand() * 480;
    const sy = 55 + rand() * 90;
    const sz = 220 + rand() * 420;
    cloudSpecs.push({ theta, z, alt, sx, sy, sz, drift: 8 + rand() * 14 });
  }
  group.add(clouds);

  // ===========================================================================
  // 7. FOREGROUND SLEEK CURVED GLASS OBSERVATION TERRACE (Ref Image #2 lower-right!)
  // ===========================================================================
  const terrace = new THREE.Group();
  const terraceY = -R + 155;
  const terraceZ = -260;
  terrace.position.set(0, terraceY, terraceZ);

  const deckSlab = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(58, 52, 5, 32)), spireSilver);
  deckSlab.position.set(18, -3, 18);
  terrace.add(deckSlab);

  const glassBalustrade = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(57.5, 57.5, 3.2, 32, 1, true)),
    trackMat(new THREE.MeshPhysicalMaterial({ color: 0x9ed8ff, transparent: true, opacity: 0.22, roughness: 0.08, side: THREE.DoubleSide }))
  );
  glassBalustrade.position.set(18, 1.2, 18);
  terrace.add(glassBalustrade);

  const topRail = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(57.5, 0.35, 8, 48)), spireSilver);
  topRail.rotation.x = Math.PI / 2;
  topRail.position.set(18, 2.8, 18);
  terrace.add(topRail);
  group.add(terrace);

  // ===========================================================================
  // 8. WARM GOLDEN-DAYLIGHT INTERIOR ILLUMINATION (makes the whole valley glow!)
  // ===========================================================================
  const hemi = new THREE.HemisphereLight(0xcfeaff, 0x4b6e3c, 1.35);
  group.add(hemi);

  const goldenSun = new THREE.DirectionalLight(0xfff1d4, 2.2);
  goldenSun.position.set(1800, 3200, 1200);
  group.add(goldenSun);

  const eyeLocal = new THREE.Vector3(-4, terraceY + 5.5, terraceZ - 14);

  const update = (elapsedS: number) => {
    // Animate sleek bullet trains smoothly along the 12 km maglev viaduct.
    for (const tr of trains) {
      const span = 11500;
      const travel = (elapsedS * tr.speed + tr.offset) % span;
      tr.group.position.z = tr.dir < 0 ? -400 - travel : -11900 + travel;
    }
    // Gently drift the sunlit cloud deck inside the cylinder.
    for (let i = 0; i < CLOUD_COUNT; i++) {
      const c = cloudSpecs[i];
      const z = -1000 - ((Math.abs(c.z) + elapsedS * c.drift) % 14500);
      const rad = R - c.alt;
      dummy.position.set(Math.sin(c.theta) * rad, Math.cos(c.theta) * rad, z);
      dummy.rotation.set(0, 0, Math.PI - c.theta);
      dummy.scale.set(c.sx, c.sy, c.sz);
      dummy.updateMatrix();
      clouds.setMatrixAt(i, dummy.matrix);
    }
    clouds.instanceMatrix.needsUpdate = true;
  };

  const dispose = () => {
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
    textures.forEach((t) => t.dispose());
  };

  return { group, eyeLocal, update, dispose };
}
