import * as THREE from 'three';
import { METRE } from '@/lib/chase-camera';

// Procedural PBR Command Center & Observation Deck with 90-degree Corner
// Floor-to-Ceiling Panoramic Windows (Three-Body Bunker Era / Orbital Megacity aesthetic).
//
// Features:
//  - Two-tier deck (raised rear command platform with glowing amber step edges +
//    lower panoramic glass gallery right up to the corner windows).
//  - 90-degree wrap-around floor-to-ceiling windows (-Z front toward Earth/deep space,
//    -X left looking out along the curving 720 m Space City ring & skyline).
//  - 3-wing angled command console with high-contrast orbital telemetry displays.
//  - Animated 3D Holographic Orbital Tactical Table (glowing wireframe Earth +
//    spinning Space City ring & orbital arcs floating above an obsidian pedestal).
//  - Cleanly isolated so it can later be enriched or swapped with a Cycles-baked Blender .glb.

export interface CommandCenterRoom {
  group: THREE.Group;
  /** Call each frame with elapsed time (s) to animate the holographic tactical table. */
  update: (elapsedS: number) => void;
  dispose: () => void;
}

/** Generate crisp tactical Space City orbital telemetry display texture. */
function buildConsoleTexture(title: string, mode: 'center' | 'left' | 'right') {
  const c = document.createElement('canvas');
  c.width = 768;
  c.height = 320;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#050b14';
    ctx.fillRect(0, 0, c.width, c.height);

    // Subtle tactical grid.
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.12)';
    ctx.lineWidth = 1;
    for (let x = 0; x < c.width; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, c.height);
      ctx.stroke();
    }
    for (let y = 0; y < c.height; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(c.width, y);
      ctx.stroke();
    }

    // Header bar.
    ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.fillRect(0, 0, c.width, 44);
    ctx.fillStyle = '#7dd3fc';
    ctx.font = '600 20px monospace';
    ctx.fillText(title, 20, 29);

    if (mode === 'center') {
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '400 18px monospace';
      ctx.fillText('ORBIT       520.0 KM   INC 51.6 DEG   LEO', 24, 86);
      ctx.fillText('VELOCITY    7.60 KM/S  PERIOD 95.0 MIN', 24, 120);
      ctx.fillText('RING SPIN   0.90 RPM   RIM GRAV 0.33 G', 24, 154);
      ctx.fillStyle = '#4ade80';
      ctx.fillText('HULL SEAL   NOMINAL    ATMOS 101.3 kPa', 24, 194);
      ctx.fillStyle = '#fbbf24';
      ctx.fillText('SOLAR WIND  MONITORING AURORAL OVAL', 24, 228);

      // Orbital sine ground-track curve.
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let x = 24; x < 744; x += 6) {
        const y = 278 + Math.sin(x * 0.018) * 22;
        if (x === 24) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    } else if (mode === 'left') {
      // Rotating ring schematic.
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(150, 185, 86, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(150, 185, 62, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        ctx.beginPath();
        ctx.moveTo(150 + Math.cos(a) * 18, 185 + Math.sin(a) * 18);
        ctx.lineTo(150 + Math.cos(a) * 86, 185 + Math.sin(a) * 86);
        ctx.stroke();
      }
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '400 18px monospace';
      ctx.fillText('HABITAT SECTORS  1–6 OK', 280, 112);
      ctx.fillText('BIO-RING PARKS   98.4%', 280, 152);
      ctx.fillText('MAGLEV SPOKES    6 ACTIVE', 280, 192);
      ctx.fillStyle = '#4ade80';
      ctx.fillText('POPULATION       14,200', 280, 232);
    } else {
      ctx.fillStyle = '#4ade80';
      ctx.font = '400 18px monospace';
      ctx.fillText('PORT +Z   STARSHIP-04   [DOCKED / SEALED]', 24, 92);
      ctx.fillText('PORT +Y   CREW DRAGON   [DOCKED / STANDBY]', 24, 128);
      ctx.fillStyle = '#7dd3fc';
      ctx.fillText('SHUTTLES  3 IN PATROL CORRIDOR', 24, 164);

      const bars = [
        { label: 'SOLAR A', v: 0.91, col: '#38bdf8' },
        { label: 'SOLAR B', v: 0.88, col: '#38bdf8' },
        { label: 'THERMAL', v: 0.62, col: '#fbbf24' }
      ];
      bars.forEach((b, idx) => {
        const y = 205 + idx * 36;
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '600 15px monospace';
        ctx.fillText(b.label, 24, y + 13);
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(130, y, 590, 16);
        ctx.fillStyle = b.col;
        ctx.fillRect(130, y, 590 * b.v, 16);
      });
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildCommandCenterRoom(): CommandCenterRoom {
  const group = new THREE.Group();
  group.name = 'space-city-command-room';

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

  // Room footprint: 12 m wide (X: -6..6), 4.3 m tall (Y: 0..4.3), 10 m deep (Z: -5..5).
  const W = 12;
  const H = 4.3;
  const D = 10;

  const floorMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x131822, roughness: 0.44, metalness: 0.38 }));
  const deckMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x181f2b, roughness: 0.5, metalness: 0.32 }));
  const wallMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1b2230, roughness: 0.6, metalness: 0.28 }));
  const frameMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x2a3444, roughness: 0.34, metalness: 0.76 }));
  const consoleMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x101620, roughness: 0.38, metalness: 0.68 }));
  const warmAccent = trackMat(new THREE.MeshBasicMaterial({ color: 0xffcc80 }));
  const cyanAccent = trackMat(new THREE.MeshBasicMaterial({ color: 0x4fd8ff }));
  const holoMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x4fd8ff,
      wireframe: true,
      transparent: true,
      opacity: 0.42
    })
  );
  const holoRingMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x7effc4,
      transparent: true,
      opacity: 0.72
    })
  );
  const glassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xaad8ff,
      transparent: true,
      opacity: 0.055,
      roughness: 0.05,
      metalness: 0.1,
      reflectivity: 0.9,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  );

  // Lower main floor & upper rear command platform (two-tier depth!).
  const floor = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(W, 0.24, D)), floorMat);
  floor.position.set(0, -0.12, 0);
  group.add(floor);

  const upperDeck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(W - 1.2, 0.34, 3.8)), deckMat);
  upperDeck.position.set(0.6, 0.17, 3.1);
  group.add(upperDeck);

  // Illuminated amber step-edge strip along the raised command platform.
  const stepStrip = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(W - 1.4, 0.03, 0.04)), warmAccent);
  stepStrip.position.set(0.6, 0.33, 1.2);
  group.add(stepStrip);

  // Ceiling slab + recessed structural aerospace ribs + warm architectural light strips.
  const ceiling = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(W, 0.26, D)), wallMat);
  ceiling.position.set(0, H + 0.13, 0);
  group.add(ceiling);

  for (let z = -3.4; z <= 3.6; z += 2.2) {
    const rib = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(W - 0.3, 0.18, 0.26)), frameMat);
    rib.position.set(0, H - 0.09, z);
    group.add(rib);

    const lightStrip = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(W - 3.2, 0.03, 0.06)), warmAccent);
    lightStrip.position.set(0.6, H - 0.185, z);
    group.add(lightStrip);
  }

  // Solid back (+Z) and right (+X) bulkheads with architectural wall pilasters.
  const backWall = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(W, H, 0.28)), wallMat);
  backWall.position.set(0, H / 2, D / 2 + 0.14);
  group.add(backWall);

  const rightWall = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, H, D)), wallMat);
  rightWall.position.set(W / 2 + 0.14, H / 2, 0);
  group.add(rightWall);

  for (let z = -2.5; z <= 2.5; z += 2.5) {
    const pilaster = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, H, 0.35)), frameMat);
    pilaster.position.set(W / 2 - 0.12, H / 2, z);
    group.add(pilaster);
  }

  // ===========================================================================
  // 90-DEGREE CORNER FLOOR-TO-CEILING PANORAMIC WINDOWS (-Z front & -X left)
  // ===========================================================================
  const frontGlass = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(W - 0.2, H - 0.2)), glassMat);
  frontGlass.position.set(0, H / 2, -D / 2 + 0.08);
  group.add(frontGlass);

  const leftGlass = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(D - 0.2, H - 0.2)), glassMat);
  leftGlass.rotation.y = Math.PI / 2;
  leftGlass.position.set(-W / 2 + 0.08, H / 2, 0);
  group.add(leftGlass);

  // Heavy structural corner mullion + clean wide-span vertical mullions.
  const cornerPost = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.36, H, 0.36)), frameMat);
  cornerPost.position.set(-W / 2 + 0.18, H / 2, -D / 2 + 0.18);
  group.add(cornerPost);

  for (const x of [-2.0, 2.2]) {
    const strut = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.15, H, 0.24)), frameMat);
    strut.position.set(x, H / 2, -D / 2 + 0.12);
    group.add(strut);
  }
  const leftStrut = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, H, 0.15)), frameMat);
  leftStrut.position.set(-W / 2 + 0.12, H / 2, -0.2);
  group.add(leftStrut);

  // Floor-level window sills + cool cyan perimeter strip lights + safety handrails.
  const frontSill = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(W, 0.16, 0.36)), frameMat);
  frontSill.position.set(0, 0.08, -D / 2 + 0.18);
  group.add(frontSill);
  const frontEdgeGlow = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(W - 0.8, 0.025, 0.04)), cyanAccent);
  frontEdgeGlow.position.set(0, 0.17, -D / 2 + 0.35);
  group.add(frontEdgeGlow);

  const leftSill = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.36, 0.16, D)), frameMat);
  leftSill.position.set(-W / 2 + 0.18, 0.08, 0);
  group.add(leftSill);
  const leftEdgeGlow = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.04, 0.025, D - 0.8)), cyanAccent);
  leftEdgeGlow.position.set(-W / 2 + 0.35, 0.17, 0);
  group.add(leftEdgeGlow);

  const frontRail = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.025, 0.025, W - 0.7, 10)), frameMat);
  frontRail.rotation.z = Math.PI / 2;
  frontRail.position.set(0, 0.98, -D / 2 + 0.48);
  group.add(frontRail);

  const leftRail = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.025, 0.025, D - 0.7, 10)), frameMat);
  leftRail.rotation.x = Math.PI / 2;
  leftRail.position.set(-W / 2 + 0.48, 0.98, 0);
  group.add(leftRail);

  // ===========================================================================
  // 3D HOLOGRAPHIC ORBITAL TACTICAL TABLE (centerpiece in front of the console)
  // ===========================================================================
  const holoTable = new THREE.Group();
  holoTable.position.set(-1.35, 0, -1.9);

  const pedestal = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.95, 1.15, 0.76, 24)), consoleMat);
  pedestal.position.y = 0.38;
  holoTable.add(pedestal);

  const projectorRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.9, 0.03, 10, 32)), cyanAccent);
  projectorRing.rotation.x = Math.PI / 2;
  projectorRing.position.y = 0.77;
  holoTable.add(projectorRing);

  const holoGroup = new THREE.Group();
  holoGroup.position.y = 1.42;
  const holoEarth = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.42, 18, 12)), holoMat);
  holoGroup.add(holoEarth);

  const holoOrbit = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.64, 0.012, 8, 48)), holoRingMat);
  holoOrbit.rotation.x = Math.PI / 2.6;
  holoGroup.add(holoOrbit);

  const holoCityRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.14, 0.014, 8, 24)), warmAccent);
  holoCityRing.position.set(0.64, 0.08, 0);
  holoGroup.add(holoCityRing);

  holoTable.add(holoGroup);
  group.add(holoTable);

  // ===========================================================================
  // 3-WING CURVED AEROSPACE COMMAND CONSOLE (on raised platform facing corner)
  // ===========================================================================
  const consoleGroup = new THREE.Group();
  consoleGroup.position.set(1.1, 0.34, 1.55);
  consoleGroup.rotation.y = 0.32; // angled directly toward the 90-degree corner glass

  const addWing = (x: number, z: number, rotY: number, title: string, mode: 'center' | 'left' | 'right') => {
    const wing = new THREE.Group();
    wing.position.set(x, 0, z);
    wing.rotation.y = rotY;

    const base = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.15, 0.78, 0.85)), consoleMat);
    base.position.y = 0.39;
    wing.add(base);

    const top = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.28, 0.07, 1.0)), frameMat);
    top.position.y = 0.81;
    wing.add(top);

    const tex = buildConsoleTexture(title, mode);
    textures.push(tex);
    const screen = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(1.9, 0.64)),
      trackMat(new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.92 }))
    );
    screen.position.set(0, 0.98, -0.14);
    screen.rotation.x = -0.68;
    wing.add(screen);

    const edge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.05, 0.02, 0.03)), cyanAccent);
    edge.position.set(0, 0.8, 0.51);
    wing.add(edge);

    consoleGroup.add(wing);
  };

  addWing(0, 0, 0, 'ORBITAL CITY // COMMAND DECK 01', 'center');
  addWing(-2.15, 0.42, 0.36, 'HABITAT RING // GRAVITY & BIO', 'left');
  addWing(2.15, 0.42, -0.36, 'ZERO-G PORT // DOCKING & POWER', 'right');

  // Three operator chairs behind the curved command console.
  for (const [cx, cz, cr] of [
    [0, 1.05, 0],
    [-1.75, 1.35, 0.32],
    [1.75, 1.35, -0.32]
  ] as const) {
    const chair = new THREE.Group();
    chair.position.set(cx, 0, cz);
    chair.rotation.y = cr;
    const stem = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.06, 0.24, 0.44, 12)), frameMat);
    stem.position.y = 0.22;
    chair.add(stem);
    const seat = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.56, 0.09, 0.54)), consoleMat);
    seat.position.y = 0.47;
    chair.add(seat);
    const back = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.52, 0.72, 0.09)), consoleMat);
    back.position.set(0, 0.85, 0.24);
    back.rotation.x = -0.12;
    chair.add(back);
    consoleGroup.add(chair);
  }
  group.add(consoleGroup);

  // Warm architectural overhead + cool holographic accent lights (decay=0, METRE-scaled distance).
  const keyLight = new THREE.PointLight(0xffdfb8, 1.4, 20 * METRE, 0);
  keyLight.position.set(1.2, 3.7, 2.2);
  group.add(keyLight);

  const holoLight = new THREE.PointLight(0x4fd8ff, 0.95, 9 * METRE, 0);
  holoLight.position.set(-1.35, 1.8, -1.9);
  group.add(holoLight);

  const update = (elapsedS: number) => {
    holoEarth.rotation.y = elapsedS * 0.25;
    holoOrbit.rotation.z = elapsedS * 0.18;
    holoCityRing.rotation.x = elapsedS * 0.9;
    holoCityRing.rotation.y = elapsedS * 0.45;
  };

  const dispose = () => {
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
    textures.forEach((t) => t.dispose());
  };

  return { group, update, dispose };
}
