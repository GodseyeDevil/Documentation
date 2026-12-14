/**
 * FORGE Interactive Scroll-Driven Kinematic Viewer (Three.js)
 * Loads Fusion 360 STL meshes + motion.json and drives exact joint transforms
 * via mouse wheel / pinch / double-click / HUD slider while orbiting in 3D.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

export async function mountKinematicViewer(container, options = {}) {
  const {
    motionUrl = './motion.json',
    basePath = './',
    initialT = 0.0,
    sensitivity = 0.0001,
    playSpeed = 0.05,
    loop = false,
    edgeThreshold = 16,
    upAxis = 'auto',
    showHud = true,
    autoPlay = false,
    interactiveCamera = true
  } = options;

  container.style.position = 'relative';
  container.style.overflow = 'hidden';
  container.style.userSelect = 'none';

  // Loading indicator
  const loaderEl = document.createElement('div');
  loaderEl.style.cssText = [
    'position:absolute', 'inset:0', 'display:flex', 'flex-direction:column',
    'align-items:center', 'justify-content:center', 'gap:8px',
    'font-family:var(--font-mono)', 'font-size:0.85rem',
    'color:var(--text-muted)', 'pointer-events:none', 'z-index:5'
  ].join(';');
  loaderEl.textContent = 'Loading Fusion 360 kinematic assembly...';
  container.appendChild(loaderEl);

  let data;
  try {
    const res = await fetch(motionUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json();
  } catch (err) {
    loaderEl.textContent = window.location.protocol === 'file:'
      ? 'Open via Live Server (HTTP) to load interactive 3D CAD assets.'
      : `Failed to load ${motionUrl}`;
    throw err;
  }

  // Scene, Camera, Renderer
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
  container.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enableZoom = false; // Wheel drives mechanism actuation instead of camera zoom
  controls.enabled = interactiveCamera;

  const rootGroup = new THREE.Group();
  const stlScale = data.stlToCmScale || 1.0;
  const isLocalMeshSpace = data.meshSpace === 'local' || !data.meshSpace;
  const stlLoader = new STLLoader();
  const animatedParts = [];

  const totalMeshes = data.occurrences.reduce((acc, occ) => acc + occ.meshes.length, 0);
  let loadedMeshes = 0;

  // Pure unlit black solids + crisp white CAD edges
  const solidMaterial = new THREE.MeshBasicMaterial({
    color: 0x000000,
    polygonOffset: true,
    polygonOffsetFactor: 1.5,
    polygonOffsetUnits: 1.5
  });

  const edgeMaterial = new THREE.LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.95
  });

  function loadStlMesh(m, partGroup) {
    return new Promise((resolve, reject) => {
      const url = basePath.replace(/\/?$/, '/') + m.file;
      stlLoader.load(
        url,
        (geom) => {
          if (stlScale !== 1.0) {
            geom.scale(stlScale, stlScale, stlScale);
          }
          const mesh = new THREE.Mesh(geom, solidMaterial);

          // Crisp sharp white CAD crease edges
          const edgesGeom = new THREE.EdgesGeometry(geom, edgeThreshold);
          const edges = new THREE.LineSegments(edgesGeom, edgeMaterial);
          mesh.add(edges);

          partGroup.add(mesh);
          loadedMeshes += 1;
          loaderEl.textContent = `Loading 3D assembly (${loadedMeshes}/${totalMeshes})...`;
          resolve();
        },
        undefined,
        reject
      );
    });
  }

  // Prepare groups and load STL meshes in bounded concurrent batches
  const meshTasks = [];
  for (const occ of data.occurrences) {
    const partGroup = new THREE.Group();
    partGroup.name = occ.name || occ.id;
    partGroup.matrixAutoUpdate = false;
    rootGroup.add(partGroup);

    for (const m of occ.meshes) {
      meshTasks.push(() => loadStlMesh(m, partGroup));
    }

    if (!occ.isStatic && occ.frames && occ.frames.length > 0) {
      const restMat = new THREE.Matrix4().fromArray(occ.restMatrix);
      const invRestMat = restMat.clone().invert();

      const frames = occ.frames.map((arr) => {
        const frameMat = new THREE.Matrix4().fromArray(arr);
        const targetMat = isLocalMeshSpace
          ? frameMat
          : new THREE.Matrix4().multiplyMatrices(frameMat, invRestMat);
        const pos = new THREE.Vector3();
        const quat = new THREE.Quaternion();
        const scale = new THREE.Vector3();
        targetMat.decompose(pos, quat, scale);
        return { pos, quat, scale };
      });
      animatedParts.push({ group: partGroup, frames });
    }
  }

  const concurrency = 10;
  let taskIndex = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, meshTasks.length) }, async () => {
      while (taskIndex < meshTasks.length) {
        const idx = taskIndex++;
        await meshTasks[idx]();
      }
    })
  );

  loaderEl.remove();

  // Apply pose helper
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();

  function applyPose(normT) {
    for (const part of animatedParts) {
      const count = part.frames.length;
      if (count === 1) {
        part.group.matrix.compose(part.frames[0].pos, part.frames[0].quat, part.frames[0].scale);
        continue;
      }
      const scaled = normT * (count - 1);
      const i0 = Math.floor(scaled);
      const i1 = Math.min(i0 + 1, count - 1);
      const alpha = scaled - i0;

      const f0 = part.frames[i0];
      const f1 = part.frames[i1];
      tmpPos.lerpVectors(f0.pos, f1.pos, alpha);
      tmpQuat.slerpQuaternions(f0.quat, f1.quat, alpha);
      tmpScale.lerpVectors(f0.scale, f1.scale, alpha);
      part.group.matrix.compose(tmpPos, tmpQuat, tmpScale);
    }
  }

  // Evaluate pose bounds across t=0, 0.5, 1 to orient & center the entire motion envelope
  applyPose(0);
  const envBox = new THREE.Box3().setFromObject(rootGroup);
  applyPose(0.5);
  envBox.union(new THREE.Box3().setFromObject(rootGroup));
  applyPose(1);
  envBox.union(new THREE.Box3().setFromObject(rootGroup));
  applyPose(initialT);

  const envSize = envBox.getSize(new THREE.Vector3());
  let resolvedUp = upAxis;
  if (resolvedUp === 'auto') {
    // If Z is thinner than Y, CAD was Z-up; otherwise already Y-up
    resolvedUp = envSize.z < envSize.y * 0.7 ? 'z' : 'y';
  }
  if (resolvedUp === 'z') {
    rootGroup.rotation.x = -Math.PI / 2;
  }

  const stageGroup = new THREE.Group();
  stageGroup.add(rootGroup);
  scene.add(stageGroup);

  // Re-compute oriented bounds and normalize to a clean 2.6-unit stage
  applyPose(0);
  const orientedBox = new THREE.Box3().setFromObject(stageGroup);
  applyPose(0.5);
  orientedBox.union(new THREE.Box3().setFromObject(stageGroup));
  applyPose(1);
  orientedBox.union(new THREE.Box3().setFromObject(stageGroup));
  applyPose(initialT);

  const center = orientedBox.getCenter(new THREE.Vector3());
  const size = orientedBox.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const normScale = 2.6 / maxDim;

  stageGroup.scale.setScalar(normScale);
  stageGroup.position.copy(center).multiplyScalar(-normScale);

  const defaultCamPos = new THREE.Vector3(1.5, 2.35, 2.25);
  camera.position.copy(defaultCamPos);
  controls.target.set(0, 0, 0);
  controls.update();

  // Check whether frame 0 and final frame actually match (seamless loop vs open/close span)
  const hasSeamlessLoop =
    Math.abs((data.endValue ?? 0) - (data.startValue ?? 0) - 360) < 0.01 &&
    animatedParts.every((p) => {
      const f0 = p.frames[0];
      const fn = p.frames[p.frames.length - 1];
      return f0.pos.distanceToSquared(fn.pos) < 1e-4 && Math.abs(f0.quat.dot(fn.quat)) > 0.999;
    });

  // Actuation state
  let t = initialT;
  let targetT = initialT;
  let isPlaying = autoPlay;
  let playDir = 1;
  const isFullCircle = loop || hasSeamlessLoop;

  // Compact left-hand corner HUD overlay (percentage readout)
  let sliderEl = null;
  let valueLabelEl = null;
  let playBtnEl = null;

  if (showHud) {
    const hud = document.createElement('div');
    hud.style.cssText = [
      'position:absolute', 'left:12px', 'bottom:12px',
      'display:inline-flex', 'align-items:center', 'gap:8px',
      'padding:6px 10px', 'border-radius:999px',
      'background:var(--bg-glass)', 'backdrop-filter:blur(10px)',
      '-webkit-backdrop-filter:blur(10px)',
      'border:1px solid var(--border-subtle)',
      'font-family:var(--font-mono)', 'font-size:0.72rem', 'color:var(--text-muted)',
      'z-index:10', 'max-width:calc(100% - 24px)'
    ].join(';');

    playBtnEl = document.createElement('button');
    playBtnEl.type = 'button';
    playBtnEl.className = 'btn-ctrl';
    playBtnEl.style.cssText = 'padding:4px 8px; font-size:0.7rem; border-radius:999px; line-height:1.1;';
    playBtnEl.textContent = isPlaying ? 'Pause' : 'Play';
    playBtnEl.addEventListener('click', () => {
      isPlaying = !isPlaying;
      playBtnEl.textContent = isPlaying ? 'Pause' : 'Play';
    });

    sliderEl = document.createElement('input');
    sliderEl.type = 'range';
    sliderEl.min = '0';
    sliderEl.max = '1';
    sliderEl.step = '0.002';
    sliderEl.value = String(initialT);
    sliderEl.ariaLabel = 'Mechanism actuation percentage';
    sliderEl.style.cssText = 'width:96px; accent-color:var(--accent-red); cursor:pointer; margin:0;';
    sliderEl.addEventListener('input', () => {
      isPlaying = false;
      if (playBtnEl) playBtnEl.textContent = 'Play';
      targetT = parseFloat(sliderEl.value);
    });

    valueLabelEl = document.createElement('span');
    valueLabelEl.style.cssText = 'min-width:36px; text-align:right; color:var(--text-main); font-weight:600;';

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn-ctrl';
    resetBtn.title = 'Reset camera view';
    resetBtn.ariaLabel = 'Reset camera view';
    resetBtn.style.cssText = 'padding:4px 7px; font-size:0.72rem; border-radius:999px; line-height:1.1;';
    resetBtn.textContent = '↺';
    resetBtn.addEventListener('click', () => {
      camera.position.copy(defaultCamPos);
      controls.target.set(0, 0, 0);
      controls.update();
    });

    hud.appendChild(playBtnEl);
    hud.appendChild(sliderEl);
    hud.appendChild(valueLabelEl);
    hud.appendChild(resetBtn);
    container.appendChild(hud);
  }

  function updateHud(normT) {
    if (sliderEl && document.activeElement !== sliderEl) {
      sliderEl.value = normT.toFixed(3);
    }
    if (valueLabelEl) {
      valueLabelEl.textContent = `${Math.round(normT * 100)}%`;
    }
  }
  updateHud(t);

  function advanceSteps(stepCount) {
    isPlaying = false;
    if (playBtnEl) playBtnEl.textContent = 'Play';
    const deltaT = stepCount * (sensitivity * 100);
    const next = targetT + deltaT;
    if (isFullCircle) {
      targetT = ((next % 1) + 1) % 1;
      if (Math.abs(targetT - t) > 0.5) {
        t = targetT;
      }
    } else {
      targetT = Math.min(1, Math.max(0, next));
    }
  }

  if (interactiveCamera) {
    // Wheel / Scroll drives linkage actuation (sensitivity * 100 per standard scroll notch)
    renderer.domElement.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        isPlaying = false;
        if (playBtnEl) playBtnEl.textContent = 'Play';
        const rawDelta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
        const step = Math.abs(rawDelta) >= 80
          ? Math.sign(rawDelta) * (sensitivity * 100)
          : rawDelta * sensitivity;
        const next = targetT + step;
        if (isFullCircle) {
          targetT = ((next % 1) + 1) % 1;
          if (Math.abs(targetT - t) > 0.5) {
            t = targetT;
          }
        } else {
          targetT = Math.min(1, Math.max(0, next));
        }
      },
      { passive: false }
    );

    // Single-click (without drag) advances 5 steps; double-click toggles open/closed
    let downPos = null;
    let clickTimer = null;
    renderer.domElement.addEventListener('pointerdown', (e) => {
      downPos = { x: e.clientX, y: e.clientY };
    });
    renderer.domElement.addEventListener('pointerup', (e) => {
      if (!downPos || e.button !== 0) return;
      const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      downPos = null;
      if (dist > 5) return; // Ignore orbit drags
      clearTimeout(clickTimer);
      clickTimer = setTimeout(() => {
        advanceSteps(5);
      }, 210);
    });

    renderer.domElement.addEventListener('dblclick', () => {
      clearTimeout(clickTimer);
      isPlaying = false;
      if (playBtnEl) playBtnEl.textContent = 'Play';
      const peak = isFullCircle ? 0.5 : 1.0;
      targetT = targetT > peak * 0.5 ? 0 : peak;
    });
  }

  // Resize handling (supports hidden-to-visible tab switches via ResizeObserver)
  const onResize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w <= 0 || h <= 0) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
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

    if (isPlaying) {
      if (isFullCircle) {
        targetT = (targetT + dt * playSpeed) % 1;
        t = targetT;
      } else {
        targetT += dt * playSpeed * playDir;
        if (targetT >= 1) {
          targetT = 1;
          playDir = -1;
        } else if (targetT <= 0) {
          targetT = 0;
          playDir = 1;
        }
        t += (targetT - t) * 0.12;
      }
    } else {
      t += (targetT - t) * 0.14;
    }

    applyPose(t);
    updateHud(t);
    controls.update();
    renderer.render(scene, camera);
  }
  requestAnimationFrame(animate);

  return {
    step(count = 5) {
      advanceSteps(count);
    },
    setT(val) {
      isPlaying = false;
      if (playBtnEl) playBtnEl.textContent = 'Play';
      targetT = Math.min(1, Math.max(0, val));
    },
    getT() {
      return targetT;
    }
  };
}
