/**
 * FORGE Interactive 0-Drive Compound Epicyclic Gearbox Viewer (Three.js)
 * Generates solid 20-degree involute 3D spur gears (I, p1 bottom; p0, O top) with a
 * sandwiched middle carrier spider supporting N planets, centered gear labels
 * (bottom gears labeled underneath, top gears labeled above), dynamic ID/OD/module/tooth
 * equation coupling, fraction = decimal ratio readout, and forward/reverse drive.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

function gcd(a, b) {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

function createSpurGearGeometry({
  teeth,
  module = 1,
  pressureAngleDeg = 20,
  depth = 7.5,
  boreRadius = 4.5
}) {
  const alpha = (pressureAngleDeg * Math.PI) / 180;
  const rp = (module * teeth) / 2;
  const rb = rp * Math.cos(alpha);
  const ra = rp + module * 0.92;
  const rd = Math.max(rp - module * 1.18, boreRadius + Math.max(module * 0.8, 0.8));
  const invAlpha = Math.tan(alpha) - alpha;
  const halfPitchAngle = Math.PI / (2 * teeth) + invAlpha;
  const maxT = Math.sqrt(Math.max((ra * ra) / (rb * rb) - 1, 0.001));

  const involuteSteps = 4;
  const pts = [];

  for (let i = 0; i < teeth; i++) {
    const centerAng = (2 * Math.PI * i) / teeth;
    const pitchAng = (2 * Math.PI) / teeth;
    const rootMidPrev = centerAng - pitchAng * 0.5;
    const rootStartRight = centerAng - halfPitchAngle;
    const rootEndLeft = centerAng + halfPitchAngle;

    pts.push(new THREE.Vector2(rd * Math.cos(rootMidPrev), rd * Math.sin(rootMidPrev)));

    if (rd < rb) {
      pts.push(new THREE.Vector2(rd * Math.cos(rootStartRight), rd * Math.sin(rootStartRight)));
      pts.push(new THREE.Vector2(rb * Math.cos(rootStartRight), rb * Math.sin(rootStartRight)));
    } else {
      const rStart = Math.max(rd, rb);
      pts.push(new THREE.Vector2(rStart * Math.cos(rootStartRight), rStart * Math.sin(rootStartRight)));
    }

    for (let s = 1; s <= involuteSteps; s++) {
      const t = (maxT * s) / involuteSteps;
      const r = rb * Math.sqrt(1 + t * t);
      if (r < rd) continue;
      const invT = t - Math.atan(t);
      const a = centerAng - (halfPitchAngle - invT);
      pts.push(new THREE.Vector2(r * Math.cos(a), r * Math.sin(a)));
    }

    for (let s = involuteSteps; s >= 1; s--) {
      const t = (maxT * s) / involuteSteps;
      const r = rb * Math.sqrt(1 + t * t);
      if (r < rd) continue;
      const invT = t - Math.atan(t);
      const a = centerAng + (halfPitchAngle - invT);
      pts.push(new THREE.Vector2(r * Math.cos(a), r * Math.sin(a)));
    }

    if (rd < rb) {
      pts.push(new THREE.Vector2(rb * Math.cos(rootEndLeft), rb * Math.sin(rootEndLeft)));
      pts.push(new THREE.Vector2(rd * Math.cos(rootEndLeft), rd * Math.sin(rootEndLeft)));
    } else {
      const rEnd = Math.max(rd, rb);
      pts.push(new THREE.Vector2(rEnd * Math.cos(rootEndLeft), rEnd * Math.sin(rootEndLeft)));
    }
  }

  // Solid gear body with center shaft bore
  const shape = new THREE.Shape(pts);
  if (boreRadius > 0.3 && boreRadius < rd - 0.3) {
    const bore = new THREE.Path();
    bore.absarc(0, 0, boreRadius, 0, Math.PI * 2, true);
    shape.holes.push(bore);
  }

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    curveSegments: 1,
    steps: 1
  });
  geom.translate(0, 0, -depth * 0.5);
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

function createCarrierSpiderGeometry({
  centerDist,
  planets = 1,
  rHub = 8,
  rPin = 6.5,
  thickness = 4.2,
  hubBore = 3.6,
  pinBore = 3.0
}) {
  const n = Math.max(1, Math.round(planets));
  const rootR = Math.min(Math.max(rHub * 1.35, hubBore * 1.55), centerDist * 0.76);
  const maxSafeW = n === 1 ? rPin : rootR * Math.sin((Math.PI / n) * 0.82);
  const w = Math.max(Math.min(rPin, maxSafeW), 1.4);
  const safePinBore = Math.min(pinBore, w * 0.68);
  const halfAng = Math.asin(Math.min(0.92, w / rootR));
  const rootStartX = Math.sqrt(Math.max(rootR * rootR - w * w, 0.01));

  const shape = new THREE.Shape();
  const tipSegs = 10;
  const arcSegs = 6;

  function rot(x, y, ang) {
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    return [x * c - y * s, x * s + y * c];
  }

  for (let k = 0; k < n; k++) {
    const ak = (2 * Math.PI * k) / n;
    const [sx, sy] = rot(rootStartX, -w, ak);
    if (k === 0) {
      shape.moveTo(sx, sy);
    } else {
      shape.lineTo(sx, sy);
    }

    for (let i = 0; i <= tipSegs; i++) {
      const a = -Math.PI * 0.5 + (Math.PI * i) / tipSegs;
      const [tx, ty] = rot(centerDist + w * Math.cos(a), w * Math.sin(a), ak);
      shape.lineTo(tx, ty);
    }

    const [ex, ey] = rot(rootStartX, w, ak);
    shape.lineTo(ex, ey);

    const aStart = ak + halfAng;
    const aEnd = ((2 * Math.PI * (k + 1)) / n) - halfAng;
    if (aEnd > aStart + 0.005) {
      for (let j = 1; j <= arcSegs; j++) {
        const a = aStart + ((aEnd - aStart) * j) / arcSegs;
        shape.lineTo(rootR * Math.cos(a), rootR * Math.sin(a));
      }
    }
  }
  shape.closePath();

  const hubHole = new THREE.Path();
  hubHole.absarc(0, 0, hubBore, 0, Math.PI * 2, true);
  shape.holes.push(hubHole);

  for (let k = 0; k < n; k++) {
    const ak = (2 * Math.PI * k) / n;
    const pinHole = new THREE.Path();
    pinHole.absarc(centerDist * Math.cos(ak), centerDist * Math.sin(ak), safePinBore, 0, Math.PI * 2, true);
    shape.holes.push(pinHole);
  }

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    curveSegments: 1,
    steps: 1
  });
  geom.translate(0, 0, -thickness * 0.5);
  return geom;
}

export async function mountZeroDriveViewer(container, options = {}) {
  const state = {
    z1: Math.round(options.z1 ?? 60), // Bottom Sun I
    z2: Math.round(options.z2 ?? 61), // Bottom Planet p1
    z3: Math.round(options.z3 ?? 60), // Top Planet p0
    z4: Math.round(options.z4 ?? 61), // Top Output Sun O
    module: Number(options.module ?? 1),
    planets: Math.round(options.planets ?? 3),
    idMm: Number(options.idMm ?? 9.6),
    odMm: 0,
    inputRpm: Number(options.inputRpm ?? 10),
    lockCoaxial: true
  };

  function computeOuterDiameterMm() {
    const m1 = state.module;
    const c = (m1 * (state.z1 + state.z2)) / 2;
    const m2 = (2 * c) / (state.z3 + state.z4);
    const maxPlanetAdd = Math.max((m1 * state.z2) / 2 + m1 * 0.92, (m2 * state.z3) / 2 + m2 * 0.92);
    return 2 * (c + maxPlanetAdd);
  }
  state.odMm = computeOuterDiameterMm();

  const interactiveCamera = options.interactiveCamera ?? true;
  const {
    showHud = true,
    autoPlay = interactiveCamera
  } = options;

  container.style.position = 'relative';
  container.style.overflow = 'hidden';
  container.style.userSelect = 'none';
  container.style.touchAction = interactiveCamera ? 'none' : 'pan-y';

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    42,
    container.clientWidth / Math.max(container.clientHeight, 1),
    0.05,
    500
  );

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, interactiveCamera ? 2 : 1.5));
  renderer.setSize(container.clientWidth, Math.max(container.clientHeight, 1));
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.touchAction = interactiveCamera ? 'none' : 'pan-y';
  container.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enableZoom = interactiveCamera; // Wheel / pinch zooms camera while gears run at Input RPM
  controls.enablePan = false;
  controls.enabled = interactiveCamera;

  const isLightTheme = () => document.documentElement.getAttribute('data-theme') === 'light';

  const solidMaterial = new THREE.MeshBasicMaterial({
    color: isLightTheme() ? 0xffffff : 0x000000,
    polygonOffset: true,
    polygonOffsetFactor: 1.5,
    polygonOffsetUnits: 1.5
  });

  const edgeMaterial = new THREE.LineBasicMaterial({
    color: isLightTheme() ? 0x000000 : 0xffffff,
    transparent: true,
    opacity: 0.95
  });

  const accentEdgeMaterial = new THREE.LineBasicMaterial({
    color: isLightTheme() ? 0x8b0000 : 0xc41818,
    transparent: true,
    opacity: 0.98
  });

  const labelEntries = [];

  function paintLabelCanvas(canvas, text, accent) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const light = isLightTheme();

    ctx.clearRect(0, 0, w, h);

    // Compact rounded pill badge behind centered gear name
    const rx = 20;
    const py = 16;
    const bw = w - rx * 2;
    const bh = h - py * 2;
    const rad = bh * 0.45;

    ctx.beginPath();
    ctx.moveTo(rx + rad, py);
    ctx.lineTo(rx + bw - rad, py);
    ctx.quadraticCurveTo(rx + bw, py, rx + bw, py + rad);
    ctx.lineTo(rx + bw, py + bh - rad);
    ctx.quadraticCurveTo(rx + bw, py + bh, rx + bw - rad, py + bh);
    ctx.lineTo(rx + rad, py + bh);
    ctx.quadraticCurveTo(rx, py + bh, rx, py + bh - rad);
    ctx.lineTo(rx, py + rad);
    ctx.quadraticCurveTo(rx, py, rx + rad, py);
    ctx.closePath();

    ctx.fillStyle = light ? 'rgba(244, 244, 244, 0.9)' : 'rgba(0, 0, 0, 0.84)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = accent ? (light ? '#8b0000' : '#c41818') : (light ? '#140808' : '#ffffff');
    ctx.stroke();

    ctx.font = '700 54px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = accent ? (light ? '#8b0000' : '#e02424') : (light ? '#140808' : '#ffffff');
    ctx.fillText(text, w * 0.5, h * 0.52);
  }

  function createGearLabelSprite(text, scaleH, accent = false) {
    const canvas = document.createElement('canvas');
    canvas.width = 192;
    canvas.height = 112;
    paintLabelCanvas(canvas, text, accent);

    const texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;

    const mat = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: true,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(scaleH * (canvas.width / canvas.height), scaleH, 1);
    sprite.renderOrder = 3;
    labelEntries.push({ canvas, texture, text, accent });
    return sprite;
  }

  function syncThemeMaterials() {
    const light = isLightTheme();
    solidMaterial.color.setHex(light ? 0xffffff : 0x000000);
    edgeMaterial.color.setHex(light ? 0x000000 : 0xffffff);
    accentEdgeMaterial.color.setHex(light ? 0x8b0000 : 0xc41818);
    for (const entry of labelEntries) {
      paintLabelCanvas(entry.canvas, entry.text, entry.accent);
      entry.texture.needsUpdate = true;
    }
  }

  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(syncThemeMaterials).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    });
  }

  function buildCadPart(geom, edgeMat = edgeMaterial, edgeThreshold = 20) {
    const mesh = new THREE.Mesh(geom, solidMaterial);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geom, edgeThreshold), edgeMat);
    mesh.add(edges);
    return mesh;
  }

  const stageGroup = new THREE.Group();
  scene.add(stageGroup);

  let rootGroup = null;
  let carrierPivot = null;
  let planetClusterPivots = [];
  let s2Pivot = null;
  let kin = {
    r1: 30,
    r2: 30.5,
    r3: 30,
    r4: 30.5,
    centerDist: 60.5,
    planetRelFactor: 60 / 61,
    outputFactor: 1 - (60 * 60) / (61 * 61),
    reductionRatio: (61 * 61) / (61 * 61 - 60 * 60),
    fracNum: 3721,
    fracDen: 121,
    isLocked: false,
    fullCycleCarrierRad: Math.PI * 2 * ((61 * 61) / (61 * 61 - 60 * 60)),
    m2: 1,
    planetsOverlap: false,
    maxFitPlanets: 5,
    boreSun: 4.8
  };

  function disposeGroup(group) {
    if (!group) return;
    group.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.isSprite && obj.material) {
        if (obj.material.map) obj.material.map.dispose();
        obj.material.dispose();
      }
    });
    labelEntries.length = 0;
    stageGroup.remove(group);
  }

  function formatRatioEq(k = kin) {
    if (k.isLocked || !Number.isFinite(k.reductionRatio)) {
      return '1/0 = ∞ : 1 (Locked)';
    }
    const dec = Math.abs(k.reductionRatio).toFixed(4);
    const sign = k.reductionRatio < 0 ? '-' : '';
    const fracStr = `${sign}${k.fracNum}/${k.fracDen}`;
    const revTag = k.reductionRatio < 0 ? ' [Rev]' : '';
    return `${fracStr} = ${sign}${dec} : 1${revTag}`;
  }

  function rebuildAssembly() {
    disposeGroup(rootGroup);

    const z1 = Math.max(10, Math.min(180, Math.round(state.z1)));
    const z2 = Math.max(10, Math.min(180, Math.round(state.z2)));
    const z3 = Math.max(10, Math.min(180, Math.round(state.z3)));
    const z4 = Math.max(10, Math.min(180, Math.round(state.z4)));
    const m1 = Math.max(0.25, Math.min(8, Number(state.module) || 1));
    const nPlanets = Math.max(1, Math.min(8, Math.round(state.planets) || 1));

    state.z1 = z1;
    state.z2 = z2;
    state.z3 = z3;
    state.z4 = z4;
    state.module = m1;
    state.planets = nPlanets;

    const r1 = (m1 * z1) / 2;
    const r2 = (m1 * z2) / 2;
    const centerDist = r1 + r2;
    const m2 = (2 * centerDist) / (z3 + z4);
    const r3 = (m2 * z3) / 2;
    const r4 = (m2 * z4) / 2;

    const minSunRootR = Math.min(r1 - m1 * 1.18, r4 - m2 * 1.18);
    const maxSafeIdMm = Math.max(4, 2 * (minSunRootR - Math.max(m1, m2) * 1.5));
    const idMm = Math.max(2, Math.min(maxSafeIdMm, Number(state.idMm) || 9.6));
    state.idMm = idMm;

    const odMm = computeOuterDiameterMm();
    state.odMm = odMm;

    const planetRelFactor = r1 / r2;
    const outputFactor = 1 - (r1 * r3) / (r2 * r4);

    const rawNum = z2 * z4;
    const rawDen = z2 * z4 - z1 * z3;
    const isLocked = rawDen === 0;
    const g = isLocked ? 1 : gcd(rawNum, rawDen);
    const fracNum = isLocked ? 1 : Math.abs(rawNum) / g;
    const fracDen = isLocked ? 0 : Math.abs(rawDen) / g;
    const reductionRatio = isLocked ? Infinity : rawNum / rawDen;
    const fullCycleCarrierRad = isLocked ? Math.PI * 2 : Math.PI * 2 * Math.abs(reductionRatio);

    const maxOuterR = Math.max(r2 + m1 * 0.92, r3 + m2 * 0.92);
    const maxFitPlanets = Math.max(1, Math.floor(Math.PI / Math.asin(Math.min(0.999, maxOuterR / centerDist))));
    const planetsOverlap = nPlanets > 1 && maxOuterR * 2 >= 2 * centerDist * Math.sin(Math.PI / nPlanets);

    const boreSun = idMm * 0.5;
    const borePlanet = Math.max(Math.min(r2, r3) * 0.16, m1 * 1.6, 2.0);

    kin = {
      r1,
      r2,
      r3,
      r4,
      centerDist,
      planetRelFactor,
      outputFactor,
      reductionRatio,
      fracNum,
      fracDen,
      isLocked,
      fullCycleCarrierRad,
      m2,
      planetsOverlap,
      maxFitPlanets,
      boreSun
    };

    rootGroup = new THREE.Group();
    planetClusterPivots = [];

    const gearDepth = Math.max(centerDist * 0.13, m1 * 5.5, 4.5);
    const armThickness = Math.max(gearDepth * 0.54, 2.8);
    const middleGap = armThickness * 1.55;
    const layerY = gearDepth + middleGap;
    const labelScale = Math.min(Math.max(Math.min(r1, r2, r3, r4) * 0.42, 3.2), 18);
    const topLabelOffset = gearDepth * 0.5 + labelScale * 0.45 + 1.5;
    const bottomLabelOffset = -(gearDepth * 0.5 + labelScale * 0.45 + 1.8);

    // ------------------------------------------------------------------
    // BOTTOM LAYER (Level 1): Sun I (below carrier, labeled "I" at bottom center)
    // ------------------------------------------------------------------
    const s1Pivot = new THREE.Group();
    s1Pivot.position.y = -layerY * 0.5;
    const s1Geom = createSpurGearGeometry({
      teeth: z1,
      module: m1,
      depth: gearDepth,
      boreRadius: boreSun
    });
    const s1Mesh = buildCadPart(s1Geom);
    s1Mesh.rotation.x = -Math.PI / 2;
    s1Pivot.add(s1Mesh);

    const baseHeight = gearDepth * 0.42;
    const baseGeom = new THREE.CylinderGeometry(boreSun * 1.5, boreSun * 1.8, baseHeight, 24);
    const baseMesh = buildCadPart(baseGeom, edgeMaterial, 28);
    baseMesh.position.y = -gearDepth * 0.5 - baseHeight * 0.5;
    s1Pivot.add(baseMesh);

    const iLabel = createGearLabelSprite('I', labelScale, true);
    iLabel.position.set(0, bottomLabelOffset - baseHeight, 0);
    s1Pivot.add(iLabel);
    rootGroup.add(s1Pivot);

    // Central shaft connecting coaxial I and O through sandwiched carrier hub
    const centerShaftGeom = new THREE.CylinderGeometry(boreSun * 0.78, boreSun * 0.78, layerY + gearDepth * 1.08, 20);
    const centerShaft = buildCadPart(centerShaftGeom, edgeMaterial, 28);
    rootGroup.add(centerShaft);

    // ------------------------------------------------------------------
    // TOP LAYER (Level 2): Output Sun O (above carrier, labeled "O" at top center)
    // ------------------------------------------------------------------
    s2Pivot = new THREE.Group();
    s2Pivot.position.y = layerY * 0.5;
    const s2Geom = createSpurGearGeometry({
      teeth: z4,
      module: m2,
      depth: gearDepth,
      boreRadius: boreSun
    });
    const s2Mesh = buildCadPart(s2Geom);
    s2Mesh.rotation.x = -Math.PI / 2;
    s2Pivot.add(s2Mesh);

    const oLabel = createGearLabelSprite('O', labelScale, true);
    oLabel.position.set(0, topLabelOffset, 0);
    s2Pivot.add(oLabel);
    rootGroup.add(s2Pivot);

    // ------------------------------------------------------------------
    // SANDWICHED MIDDLE CARRIER SPIDER (between bottom & top gears at y = 0)
    // ------------------------------------------------------------------
    carrierPivot = new THREE.Group();

    const hubR = Math.max(boreSun * 1.45, 5.5);
    const pinR = Math.max(borePlanet * 1.8, 5.0);
    const spiderGeom = createCarrierSpiderGeometry({
      centerDist,
      planets: nPlanets,
      rHub: hubR,
      rPin: pinR,
      thickness: armThickness,
      hubBore: boreSun * 0.86,
      pinBore: borePlanet * 0.82
    });
    const middleCarrierSpider = buildCadPart(spiderGeom, accentEdgeMaterial, 22);
    middleCarrierSpider.rotation.x = -Math.PI / 2;
    middleCarrierSpider.position.y = 0;
    carrierPivot.add(middleCarrierSpider);

    const p1Geom = createSpurGearGeometry({
      teeth: z2,
      module: m1,
      depth: gearDepth,
      boreRadius: borePlanet
    });
    const p2Geom = createSpurGearGeometry({
      teeth: z3,
      module: m2,
      depth: gearDepth,
      boreRadius: borePlanet
    });
    const planetShaftGeom = new THREE.CylinderGeometry(borePlanet * 0.76, borePlanet * 0.76, layerY + gearDepth * 1.04, 20);

    for (let k = 0; k < nPlanets; k++) {
      const phiK = (2 * Math.PI * k) / nPlanets;

      const stationGroup = new THREE.Group();
      stationGroup.rotation.y = phiK;

      const clusterPivot = new THREE.Group();
      clusterPivot.position.set(centerDist, 0, 0);

      const planetShaft = buildCadPart(planetShaftGeom, accentEdgeMaterial, 28);
      clusterPivot.add(planetShaft);

      // Bottom Planet p1 (labeled "p1" underneath bottom face)
      const phaseP1 = (z2 % 2 === 0 ? Math.PI / z2 : 0) + (z1 / z2) * phiK;
      const p1Mesh = buildCadPart(p1Geom);
      p1Mesh.rotation.x = -Math.PI / 2;
      p1Mesh.rotation.z = phaseP1;
      p1Mesh.position.y = -layerY * 0.5;
      clusterPivot.add(p1Mesh);

      const p1Label = createGearLabelSprite('p1', labelScale * 0.9, false);
      p1Label.position.set(0, -layerY * 0.5 + bottomLabelOffset, 0);
      clusterPivot.add(p1Label);

      // Top Planet p0 (labeled "p0" above top face)
      const phaseP2 = (z3 % 2 === 0 ? Math.PI / z3 : 0) + (z4 / z3) * phiK;
      const p2Mesh = buildCadPart(p2Geom);
      p2Mesh.rotation.x = -Math.PI / 2;
      p2Mesh.rotation.z = phaseP2;
      p2Mesh.position.y = layerY * 0.5;
      clusterPivot.add(p2Mesh);

      const p0Label = createGearLabelSprite('p0', labelScale * 0.9, false);
      p0Label.position.set(0, layerY * 0.5 + topLabelOffset, 0);
      clusterPivot.add(p0Label);

      stationGroup.add(clusterPivot);
      carrierPivot.add(stationGroup);
      planetClusterPivots.push({ pivot: clusterPivot, phaseShift: (z1 / z2) * phiK });
    }

    rootGroup.add(carrierPivot);
    stageGroup.add(rootGroup);

    const refScale = 2.6 / 184;
    const clampedSpan = Math.max(1.0, Math.min(4.0, odMm * refScale));
    const normScale = clampedSpan / Math.max(odMm, 1);
    stageGroup.scale.setScalar(normScale);
    stageGroup.position.set(0, 0, 0);
  }

  rebuildAssembly();

  const camDir = new THREE.Vector3(1.5, 2.35, 2.25).normalize();
  const baseCamDist = Math.hypot(1.5, 2.35, 2.25);
  const defaultCamPos = new THREE.Vector3().copy(camDir).multiplyScalar(baseCamDist);
  let lastAspect = 0;

  function computeCameraDistance(aspect) {
    const fovDeg = aspect < 1 ? 46 : 42;
    const tanHalfV = Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
    const tanHalfH = tanHalfV * Math.max(aspect, 0.25);
    return Math.max(baseCamDist, 1.37 / tanHalfV, 1.72 / tanHalfH);
  }

  function updateCameraForAspect(w, h, adjustDist = false) {
    if (w <= 0 || h <= 0) return;
    const aspect = w / h;
    const fovDeg = aspect < 1 ? 46 : 42;
    const neededDist = computeCameraDistance(aspect);
    defaultCamPos.copy(camDir).multiplyScalar(neededDist);

    if (!adjustDist || lastAspect <= 0) {
      camera.position.copy(defaultCamPos);
    } else {
      const prevDist = computeCameraDistance(lastAspect);
      const curOffset = camera.position.clone().sub(controls.target);
      const curDist = curOffset.length();
      if (curDist > 0.001) {
        camera.position.copy(controls.target).add(curOffset.multiplyScalar(neededDist / prevDist));
      }
    }
    lastAspect = aspect;
    camera.aspect = aspect;
    camera.fov = fovDeg;
    camera.updateProjectionMatrix();
    controls.update();
  }

  controls.target.set(0, 0, 0);
  if (container.clientWidth > 0 && container.clientHeight > 0) {
    updateCameraForAspect(container.clientWidth, container.clientHeight, false);
  } else {
    camera.position.copy(defaultCamPos);
    controls.update();
  }

  let theta = 0;
  let targetTheta = 0;
  let isPlaying = autoPlay;
  let lastHudKey = '';

  let rpmInputEl = null;
  let outRpmInputEl = null;
  let rpmSliderEl = null;
  let panelInRpmEl = null;
  let panelOutRpmEl = null;
  let playBtnEl = null;
  let dirBtnEl = null;
  let telemetryEl = null;
  let ratioPanelEl = null;

  function getOutputRpm() {
    return kin.isLocked ? 0 : state.inputRpm * kin.outputFactor;
  }

  function formatRpm(rpm) {
    if (!Number.isFinite(rpm)) return '0';
    const abs = Math.abs(rpm);
    if (abs === 0) return '0.00';
    if (abs >= 100) return rpm.toFixed(1);
    if (abs >= 10) return rpm.toFixed(2);
    return rpm.toFixed(3);
  }

  if (showHud) {
    const hud = document.createElement('div');
    hud.style.cssText = [
      'position:absolute', 'left:12px', 'bottom:12px',
      'display:inline-flex', 'flex-wrap:wrap', 'align-items:center', 'gap:6px',
      'padding:6px 10px', 'border-radius:14px',
      'background:var(--bg-glass)', 'backdrop-filter:blur(10px)',
      '-webkit-backdrop-filter:blur(10px)',
      'border:1px solid var(--border-subtle)',
      'font-family:var(--font-mono)', 'font-size:0.72rem', 'color:var(--text-muted)',
      'z-index:20', 'max-width:calc(100% - 24px)',
      'user-select:text', '-webkit-user-select:text', 'touch-action:auto'
    ].join(';');
    for (const ev of ['pointerdown', 'touchstart', 'wheel']) {
      hud.addEventListener(ev, (e) => e.stopPropagation());
    }

    playBtnEl = document.createElement('button');
    playBtnEl.type = 'button';
    playBtnEl.className = 'btn-ctrl';
    playBtnEl.style.cssText = 'padding:4px 8px; font-size:0.7rem; border-radius:999px; line-height:1.1;';
    playBtnEl.textContent = isPlaying ? 'Pause' : 'Play';
    playBtnEl.addEventListener('click', () => {
      isPlaying = !isPlaying;
      playBtnEl.textContent = isPlaying ? 'Pause' : 'Play';
    });

    dirBtnEl = document.createElement('button');
    dirBtnEl.type = 'button';
    dirBtnEl.className = 'btn-ctrl';
    dirBtnEl.title = 'Toggle output direction relative to input by swapping gear train';
    dirBtnEl.ariaLabel = 'Toggle input to output direction';
    dirBtnEl.style.cssText = 'padding:4px 8px; font-size:0.68rem; border-radius:999px; line-height:1.1;';

    const numInputCss = [
      'width:64px', 'padding:3px 6px', 'border-radius:6px',
      'border:1px solid var(--border-subtle)',
      'background:var(--bg-surface-elevated)', 'color:var(--text-main)',
      'font-family:var(--font-mono)', 'font-size:0.74rem', 'text-align:right',
      'user-select:text', '-webkit-user-select:text', 'touch-action:auto'
    ].join(';');

    const rpmLabel = document.createElement('label');
    rpmLabel.style.cssText = 'display:inline-flex; align-items:center; gap:4px; color:var(--text-main); font-size:0.7rem;';
    rpmLabel.textContent = 'In';

    rpmInputEl = document.createElement('input');
    rpmInputEl.type = 'number';
    rpmInputEl.min = '-5000';
    rpmInputEl.max = '5000';
    rpmInputEl.step = 'any';
    rpmInputEl.value = String(state.inputRpm);
    rpmInputEl.ariaLabel = 'Input motor RPM';
    rpmInputEl.style.cssText = numInputCss;
    rpmLabel.appendChild(rpmInputEl);

    rpmSliderEl = document.createElement('input');
    rpmSliderEl.type = 'range';
    rpmSliderEl.min = '-120';
    rpmSliderEl.max = '120';
    rpmSliderEl.step = '1';
    rpmSliderEl.value = String(Math.max(-120, Math.min(120, state.inputRpm)));
    rpmSliderEl.ariaLabel = 'Motor input RPM slider';
    rpmSliderEl.style.cssText = 'width:clamp(54px, 14vw, 86px); accent-color:var(--accent-red); cursor:pointer; margin:0; touch-action:pan-x;';

    const outRpmLabel = document.createElement('label');
    outRpmLabel.style.cssText = 'display:inline-flex; align-items:center; gap:4px; color:var(--text-main); font-size:0.7rem;';
    outRpmLabel.textContent = 'Out';

    outRpmInputEl = document.createElement('input');
    outRpmInputEl.type = 'number';
    outRpmInputEl.min = '-5000';
    outRpmInputEl.max = '5000';
    outRpmInputEl.step = 'any';
    outRpmInputEl.value = formatRpm(getOutputRpm());
    outRpmInputEl.ariaLabel = 'Target output RPM';
    outRpmInputEl.style.cssText = numInputCss + ';color:var(--accent-red);font-weight:600;';
    outRpmLabel.appendChild(outRpmInputEl);

    const rpmUnitSpan = document.createElement('span');
    rpmUnitSpan.style.cssText = 'font-size:0.66rem; color:var(--text-dim);';
    rpmUnitSpan.textContent = 'RPM';

    let panelReverseBtnEl = null;

    function syncRpmUI() {
      const inValStr = String(Number(state.inputRpm.toFixed(3)));
      const outRpm = getOutputRpm();
      const outValStr = kin.isLocked ? '0' : String(Number(outRpm.toFixed(3)));
      const isRevOut = !kin.isLocked && kin.outputFactor < 0;

      if (rpmInputEl && document.activeElement !== rpmInputEl) {
        rpmInputEl.value = inValStr;
      }
      if (panelInRpmEl && document.activeElement !== panelInRpmEl) {
        panelInRpmEl.value = inValStr;
      }
      if (rpmSliderEl && document.activeElement !== rpmSliderEl) {
        rpmSliderEl.value = String(Math.max(-120, Math.min(120, state.inputRpm)));
      }
      if (dirBtnEl) {
        dirBtnEl.textContent = kin.isLocked ? 'Lock' : 'Reverse';
        dirBtnEl.style.borderColor = isRevOut ? 'var(--accent-red)' : '';
        dirBtnEl.style.color = isRevOut ? 'var(--accent-red)' : '';
        dirBtnEl.setAttribute('aria-pressed', String(isRevOut));
      }
      if (panelReverseBtnEl) {
        panelReverseBtnEl.textContent = kin.isLocked ? 'Lock' : 'Reverse';
        panelReverseBtnEl.style.borderColor = isRevOut ? 'var(--accent-red)' : '';
        panelReverseBtnEl.style.color = isRevOut ? 'var(--accent-red)' : '';
        panelReverseBtnEl.setAttribute('aria-pressed', String(isRevOut));
      }
      if (outRpmInputEl) {
        outRpmInputEl.disabled = kin.isLocked;
        if (document.activeElement !== outRpmInputEl) {
          outRpmInputEl.value = outValStr;
        }
      }
      if (panelOutRpmEl) {
        panelOutRpmEl.disabled = kin.isLocked;
        if (document.activeElement !== panelOutRpmEl) {
          panelOutRpmEl.value = outValStr;
        }
      }
    }

    function applyInputRpmChange(nextRpm) {
      state.inputRpm = Math.max(-5000, Math.min(5000, nextRpm));
      if (state.inputRpm !== 0 && !isPlaying) {
        isPlaying = true;
        if (playBtnEl) playBtnEl.textContent = 'Pause';
      }
      syncRpmUI();
      lastHudKey = '';
      updateHud(theta);
    }

    function toggleIoDirectionByGears() {
      if (kin.isLocked) {
        // Nudge coaxial Layer 2 pair out of exact lock to invert ratio cleanly
        if (state.z3 + 1 <= 180 && state.z4 - 1 >= 10) {
          state.z3 += 1;
          state.z4 -= 1;
        } else if (state.z4 + 1 <= 180 && state.z3 - 1 >= 10) {
          state.z3 -= 1;
          state.z4 += 1;
        }
      } else {
        // Swap Level 1 (I <-> p1) and Level 2 (p0 <-> O): preserves r1+r2 = r3+r4 = C and negates Z2*Z4 - Z1*Z3
        const oldZ1 = state.z1;
        const oldZ2 = state.z2;
        const oldZ3 = state.z3;
        const oldZ4 = state.z4;
        state.z1 = oldZ2;
        state.z2 = oldZ1;
        state.z3 = oldZ4;
        state.z4 = oldZ3;
      }
      rebuildAssembly();
      syncParamInputs();
      updateParamInfo();
      applyKinematics(theta);
      lastHudKey = '';
      updateHud(theta);
    }

    dirBtnEl.addEventListener('click', toggleIoDirectionByGears);

    for (const evt of ['input', 'change']) {
      rpmInputEl.addEventListener(evt, () => {
        const val = parseFloat(rpmInputEl.value);
        if (Number.isNaN(val)) return;
        applyInputRpmChange(val);
      });

      outRpmInputEl.addEventListener(evt, () => {
        if (kin.isLocked) return;
        const targetOut = parseFloat(outRpmInputEl.value);
        if (Number.isNaN(targetOut)) return;
        applyInputRpmChange(targetOut * kin.reductionRatio);
      });
    }

    rpmSliderEl.addEventListener('input', () => {
      const val = parseFloat(rpmSliderEl.value);
      if (Number.isNaN(val)) return;
      applyInputRpmChange(val);
    });

    const zeroBtn = document.createElement('button');
    zeroBtn.type = 'button';
    zeroBtn.className = 'btn-ctrl';
    zeroBtn.title = 'Zero angle & reset camera';
    zeroBtn.ariaLabel = 'Zero angle and reset camera';
    zeroBtn.style.cssText = 'padding:4px 7px; font-size:0.72rem; border-radius:999px; line-height:1.1;';
    zeroBtn.textContent = '↺';
    zeroBtn.addEventListener('click', () => {
      theta = 0;
      targetTheta = 0;
      applyKinematics(0);
      lastHudKey = '';
      updateHud(0);
      camera.position.copy(defaultCamPos);
      controls.target.set(0, 0, 0);
      controls.update();
    });

    const paramsToggleBtn = document.createElement('button');
    paramsToggleBtn.type = 'button';
    paramsToggleBtn.className = 'btn-ctrl';
    paramsToggleBtn.title = 'Configure teeth, module, ID, OD & planets';
    paramsToggleBtn.ariaLabel = 'Configure gear parameters';
    paramsToggleBtn.style.cssText = 'padding:4px 8px; font-size:0.7rem; border-radius:999px; line-height:1.1;';
    paramsToggleBtn.textContent = 'Gears';

    hud.appendChild(playBtnEl);
    hud.appendChild(dirBtnEl);
    hud.appendChild(rpmLabel);
    hud.appendChild(rpmSliderEl);
    hud.appendChild(outRpmLabel);
    hud.appendChild(rpmUnitSpan);
    hud.appendChild(zeroBtn);
    hud.appendChild(paramsToggleBtn);
    container.appendChild(hud);

    const paramsPanel = document.createElement('div');
    const startExpanded = (container.clientWidth || window.innerWidth) >= 720;
    paramsPanel.hidden = !startExpanded;
    paramsPanel.style.cssText = [
      'position:absolute', 'right:12px', 'top:64px',
      'display:grid', 'grid-template-columns:repeat(2, minmax(0, 1fr))', 'gap:7px 10px',
      'padding:10px 12px', 'border-radius:10px',
      'background:var(--bg-glass)', 'backdrop-filter:blur(12px)',
      '-webkit-backdrop-filter:blur(12px)',
      'border:1px solid var(--border-subtle)',
      'font-family:var(--font-mono)', 'font-size:0.71rem', 'color:var(--text-muted)',
      'z-index:21', 'width:264px', 'max-width:calc(100% - 24px)',
      'max-height:calc(100% - 150px)', 'overflow-y:auto',
      'user-select:text', '-webkit-user-select:text', 'touch-action:auto'
    ].join(';');
    if (paramsPanel.hidden) paramsPanel.style.display = 'none';
    for (const ev of ['pointerdown', 'touchstart', 'wheel']) {
      paramsPanel.addEventListener(ev, (e) => e.stopPropagation());
    }

    const inputStyle = [
      'width:100%', 'padding:4px 6px', 'border-radius:6px',
      'border:1px solid var(--border-subtle)',
      'background:var(--bg-surface-elevated)', 'color:var(--text-main)',
      'font-family:var(--font-mono)', 'font-size:0.75rem', 'margin-top:3px',
      'user-select:text', '-webkit-user-select:text', 'touch-action:auto'
    ].join(';');

    paramsPanel.innerHTML = `
      <div style="grid-column:1/-1; display:flex; align-items:center; justify-content:space-between; gap:4px;">
        <strong style="color:var(--text-main); font-size:0.74rem;">Gear Params</strong>
        <div style="display:inline-flex; gap:4px;">
          <button type="button" data-action="toggle-reverse" class="btn-ctrl" title="Reverse output direction by swapping gears" style="padding:2px 7px; font-size:0.64rem; border-radius:999px;">Reverse</button>
          <button type="button" data-action="reset-default" class="btn-ctrl" style="padding:2px 7px; font-size:0.64rem; border-radius:999px;">Reset</button>
        </div>
      </div>
      <label style="display:block;">Input RPM
        <input type="number" data-param="panelInRpm" min="-5000" max="5000" step="any" value="${state.inputRpm}" style="${inputStyle}">
      </label>
      <label style="display:block;">Output RPM
        <input type="number" data-param="panelOutRpm" min="-5000" max="5000" step="any" value="${formatRpm(getOutputRpm())}" style="${inputStyle}; color:var(--accent-red); font-weight:600;">
      </label>
      <label style="display:block;">Module (m)
        <input type="number" data-param="module" min="0.25" max="8" step="0.05" value="${state.module.toFixed(2)}" style="${inputStyle}">
      </label>
      <label style="display:block;">Planets (N)
        <input type="number" data-param="planets" min="1" max="8" step="1" value="${state.planets}" style="${inputStyle}">
      </label>
      <label style="display:block;">Teeth ID (mm)
        <input type="number" data-param="idMm" min="2" max="140" step="0.5" value="${state.idMm.toFixed(1)}" style="${inputStyle}">
      </label>
      <label style="display:block;">Teeth OD (mm)
        <input type="number" data-param="odMm" min="30" max="600" step="1" value="${state.odMm.toFixed(1)}" style="${inputStyle}">
      </label>
      <label style="display:block;">I Teeth (Btm)
        <input type="number" data-param="z1" min="10" max="180" step="1" value="${state.z1}" style="${inputStyle}">
      </label>
      <label style="display:block;">p1 Teeth (Btm)
        <input type="number" data-param="z2" min="10" max="180" step="1" value="${state.z2}" style="${inputStyle}">
      </label>
      <label style="display:block;">p0 Teeth (Top)
        <input type="number" data-param="z3" min="10" max="180" step="1" value="${state.z3}" style="${inputStyle}">
      </label>
      <label style="display:block;">O Teeth (Top)
        <input type="number" data-param="z4" min="10" max="180" step="1" value="${state.z4}" style="${inputStyle}">
      </label>
      <label style="grid-column:1/-1; display:flex; align-items:center; gap:6px; font-size:0.68rem; color:var(--text-main); cursor:pointer;">
        <input type="checkbox" data-param="lockCoaxial" checked style="accent-color:var(--accent-red); margin:0;">
        <span>Lock r₁+r₂ = r₃+r₄ = C</span>
      </label>
      <div data-ratio-box style="grid-column:1/-1; padding:6px 8px; border-radius:6px; background:var(--bg-surface-elevated); border:1px solid var(--border-subtle); color:var(--text-main); font-size:0.7rem; line-height:1.45;">
        <div style="display:flex; justify-content:space-between; gap:6px;">
          <span>I:O Ratio</span>
          <strong data-ratio-val style="color:var(--accent-red);"></strong>
        </div>
        <div data-eq-line style="color:var(--text-muted); font-size:0.65rem; margin-top:2px;"></div>
      </div>
      <div data-param-note style="grid-column:1/-1; font-size:0.64rem; color:var(--text-dim); line-height:1.35;"></div>
    `;
    container.appendChild(paramsPanel);

    const paramNoteEl = paramsPanel.querySelector('[data-param-note]');
    const eqLineEl = paramsPanel.querySelector('[data-eq-line]');
    ratioPanelEl = paramsPanel.querySelector('[data-ratio-val]');
    panelInRpmEl = paramsPanel.querySelector('[data-param="panelInRpm"]');
    panelOutRpmEl = paramsPanel.querySelector('[data-param="panelOutRpm"]');
    panelReverseBtnEl = paramsPanel.querySelector('[data-action="toggle-reverse"]');
    panelReverseBtnEl.addEventListener('click', toggleIoDirectionByGears);

    for (const evt of ['input', 'change']) {
      panelInRpmEl.addEventListener(evt, () => {
        const val = parseFloat(panelInRpmEl.value);
        if (!Number.isNaN(val)) applyInputRpmChange(val);
      });
      panelOutRpmEl.addEventListener(evt, () => {
        if (kin.isLocked) return;
        const val = parseFloat(panelOutRpmEl.value);
        if (!Number.isNaN(val)) applyInputRpmChange(val * kin.reductionRatio);
      });
    }

    function updateParamInfo() {
      if (ratioPanelEl) {
        ratioPanelEl.textContent = formatRatioEq(kin);
      }
      if (eqLineEl) {
        eqLineEl.textContent = `r₁+r₂ = ${kin.r1.toFixed(1)}+${kin.r2.toFixed(1)} = ${kin.r3.toFixed(1)}+${kin.r4.toFixed(1)} = ${kin.centerDist.toFixed(1)} mm`;
      }
      if (!paramNoteEl) return;
      const tipI = 2 * (kin.r1 + state.module * 0.92);
      const rootI = 2 * Math.max(kin.r1 - state.module * 1.18, 0);
      const notes = [`I Tip=${tipI.toFixed(1)} / Root=${rootI.toFixed(1)} mm`];
      if (state.z1 + state.z2 !== state.z3 + state.z4) {
        notes.push(`L2 m₂=${kin.m2.toFixed(2)}`);
      }
      if (kin.planetsOverlap) {
        notes.push(`⚠ Planets overlap (max: ${kin.maxFitPlanets})`);
      }
      paramNoteEl.textContent = notes.join(' · ');
      paramNoteEl.style.color = kin.planetsOverlap ? 'var(--accent-red)' : 'var(--text-dim)';
      syncRpmUI();
    }
    updateParamInfo();

    function syncParamInputs(skipEl = null) {
      const bindings = [
        ['module', Number(state.module.toFixed(3))],
        ['planets', state.planets],
        ['idMm', Number(state.idMm.toFixed(1))],
        ['odMm', Number(state.odMm.toFixed(1))],
        ['z1', state.z1],
        ['z2', state.z2],
        ['z3', state.z3],
        ['z4', state.z4]
      ];
      for (const [param, val] of bindings) {
        const el = paramsPanel.querySelector(`[data-param="${param}"]`);
        if (el && el !== skipEl) el.value = val;
      }
      const lockEl = paramsPanel.querySelector('[data-param="lockCoaxial"]');
      if (lockEl) lockEl.checked = state.lockCoaxial;
    }

    paramsToggleBtn.addEventListener('click', () => {
      const nextHidden = !paramsPanel.hidden;
      paramsPanel.hidden = nextHidden;
      paramsPanel.style.display = nextHidden ? 'none' : 'grid';
    });

    function applyParamInput(input, isLiveInput) {
      const key = input.getAttribute('data-param');
      if (!key || key === 'panelInRpm' || key === 'panelOutRpm') return;

      if (key === 'lockCoaxial') {
        state.lockCoaxial = input.checked;
        if (state.lockCoaxial) {
          const sum = state.z1 + state.z2;
          state.z3 = Math.max(10, Math.min(sum - 10, state.z3));
          state.z4 = sum - state.z3;
        }
      } else {
        const val = parseFloat(input.value);
        if (Number.isNaN(val)) return;

        if (isLiveInput) {
          if (key === 'planets' && (val < 1 || val > 8)) return;
          if ((key === 'z1' || key === 'z2' || key === 'z3' || key === 'z4') && (val < 10 || val > 180)) return;
          if (key === 'module' && (val < 0.25 || val > 8)) return;
          if (key === 'odMm' && (val < 30 || val > 600)) return;
          if (key === 'idMm' && (val < 2 || val > 300)) return;
        }

        if (key === 'odMm') {
          const z1 = state.z1;
          const z2 = state.z2;
          const z3 = state.z3;
          const z4 = state.z4;
          const factorL1 = z1 + z2 + z2 + 1.84;
          const factorL2 = z1 + z2 + ((z1 + z2) / (z3 + z4)) * (z3 + 1.84);
          const denom = Math.max(factorL1, factorL2);
          state.module = Math.max(0.25, Math.min(8, val / denom));
        } else if (key === 'idMm') {
          const reqId = Math.max(2, Math.min(300, val));
          state.idMm = reqId;
          const minZ = Math.min(state.z1, state.z4);
          const neededMinM = (reqId * 0.5) / Math.max((minZ * 0.5 - 2.68), 1.5);
          if (neededMinM > state.module) {
            state.module = Math.min(8, neededMinM);
          }
        } else if (key === 'module') {
          state.module = Math.max(0.25, Math.min(8, val));
        } else if (key === 'planets') {
          state.planets = Math.max(1, Math.min(8, Math.round(val)));
        } else {
          const intVal = Math.max(10, Math.min(180, Math.round(val)));
          state[key] = intVal;
          if (state.lockCoaxial) {
            if (key === 'z1' || key === 'z2' || key === 'z3') {
              const sum = state.z1 + state.z2;
              if (key === 'z3') {
                state.z3 = Math.max(10, Math.min(sum - 10, state.z3));
              } else if (sum < 20) {
                state.z2 = 20 - state.z1;
              }
              const finalSum = state.z1 + state.z2;
              if (state.z3 > finalSum - 10) {
                state.z3 = finalSum - 10;
              }
              state.z4 = finalSum - state.z3;
            } else if (key === 'z4') {
              const sum = state.z1 + state.z2;
              state.z4 = Math.max(10, Math.min(sum - 10, state.z4));
              state.z3 = sum - state.z4;
            }
          }
        }
      }

      rebuildAssembly();
      syncParamInputs(isLiveInput ? input : null);
      updateParamInfo();
      applyKinematics(theta);
      lastHudKey = '';
      updateHud(theta);
    }

    paramsPanel.addEventListener('input', (e) => {
      const input = e.target.closest('input[data-param]');
      if (!input || input.type === 'checkbox') return;
      applyParamInput(input, true);
    });

    paramsPanel.addEventListener('change', (e) => {
      const input = e.target.closest('input[data-param]');
      if (!input) return;
      applyParamInput(input, false);
    });

    paramsPanel.querySelector('[data-action="reset-default"]').addEventListener('click', () => {
      state.module = 1;
      state.planets = 3;
      state.inputRpm = 10;
      state.z1 = 60;
      state.z2 = 61;
      state.z3 = 60;
      state.z4 = 61;
      state.idMm = 9.6;
      state.lockCoaxial = true;
      rebuildAssembly();
      syncParamInputs();
      updateParamInfo();
      applyKinematics(theta);
      updateHud(theta);
    });

    // Live Input -> Output Ratio & Kinematics Telemetry Bar (top-left)
    telemetryEl = document.createElement('div');
    telemetryEl.style.cssText = [
      'position:absolute', 'left:12px', 'top:10px',
      'display:inline-flex', 'flex-wrap:wrap', 'align-items:center', 'gap:6px 12px',
      'padding:6px 11px', 'border-radius:8px',
      'background:var(--bg-glass)', 'backdrop-filter:blur(8px)',
      '-webkit-backdrop-filter:blur(8px)',
      'border:1px solid var(--border-subtle)',
      'font-family:var(--font-mono)', 'font-size:0.71rem', 'color:var(--text-muted)',
      'pointer-events:none', 'z-index:10', 'max-width:calc(100% - 24px)'
    ].join(';');
    container.appendChild(telemetryEl);
  }

  function applyKinematics(carrierAngle) {
    if (!carrierPivot || !s2Pivot) return;
    carrierPivot.rotation.y = carrierAngle;
    const pSpin = kin.planetRelFactor * carrierAngle;
    for (let i = 0; i < planetClusterPivots.length; i++) {
      planetClusterPivots[i].pivot.rotation.y = pSpin;
    }
    s2Pivot.rotation.y = kin.outputFactor * carrierAngle;
  }

  function updateHud(carrierAngle) {
    const hudKey = `${Math.round(carrierAngle * 5000)}|${state.inputRpm}|${state.z1}|${state.z2}|${state.z3}|${state.z4}|${state.module.toFixed(3)}|${state.planets}|${state.idMm.toFixed(1)}`;
    if (hudKey === lastHudKey) return;
    lastHudKey = hudKey;

    const revIn = carrierAngle / (Math.PI * 2);
    const revOut = (carrierAngle * kin.outputFactor) / (Math.PI * 2);
    const outRpm = getOutputRpm();

    if (telemetryEl) {
      const outDeg = revOut * 360;
      const ratioStr = formatRatioEq(kin);
      telemetryEl.innerHTML =
        `<span style="color:var(--text-main); font-weight:600;">In:Out = <strong style="color:var(--accent-red);">${ratioStr}</strong></span>` +
        `<span>In: <strong style="color:var(--text-main)">${formatRpm(state.inputRpm)} RPM</strong> (${revIn.toFixed(2)} rev)</span>` +
        `<span>Out (O): <strong style="color:var(--accent-red)">${formatRpm(outRpm)} RPM</strong> (${outDeg.toFixed(1)}°)</span>` +
        `<span>I:${state.z1} · p1:${state.z2} · p0:${state.z3} · O:${state.z4} · m=${state.module.toFixed(2)}</span>`;
    }
  }

  if (interactiveCamera) {
    renderer.domElement.addEventListener('dblclick', () => {
      isPlaying = !isPlaying;
      if (playBtnEl) playBtnEl.textContent = isPlaying ? 'Pause' : 'Play';
    });
  }

  const onResize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w <= 0 || h <= 0) return;
    updateCameraForAspect(w, h, true);
    renderer.setSize(w, h);
  };
  window.addEventListener('resize', onResize);
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(onResize).observe(container);
  }

  let lastTime = performance.now();
  function animate(now) {
    requestAnimationFrame(animate);
    const dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;

    if (isPlaying && state.inputRpm !== 0) {
      const omegaIn = (state.inputRpm * Math.PI * 2) / 60; // rad/s
      targetTheta += dt * omegaIn;
      theta = targetTheta;
    } else if (!interactiveCamera) {
      theta += (targetTheta - theta) * 0.16;
    }

    applyKinematics(theta);
    updateHud(theta);
    controls.update();
    renderer.render(scene, camera);
  }
  requestAnimationFrame(animate);

  return {
    step(count = 5) {
      targetTheta += count * 0.55;
    },
    setT(frac) {
      isPlaying = false;
      if (playBtnEl) playBtnEl.textContent = 'Play';
      targetTheta = frac * Math.PI * 2;
    },
    getT() {
      return targetTheta / (Math.PI * 2);
    }
  };
}
