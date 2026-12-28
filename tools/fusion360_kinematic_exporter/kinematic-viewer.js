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
  container.style.touchAction = interactiveCamera ? 'none' : 'pan-y';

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
  controls.enableZoom = false; // Wheel / pinch drives mechanism actuation instead of camera zoom
  controls.enablePan = false;
  controls.enabled = interactiveCamera;
  renderer.domElement.style.touchAction = interactiveCamera ? 'none' : 'pan-y';

  const rootGroup = new THREE.Group();
  const stlScale = data.stlToCmScale || 1.0;
  const isLocalMeshSpace = data.meshSpace === 'local' || !data.meshSpace;
  const animatedParts = [];

  // Theme-aware unlit solids + crisp CAD edges (dark: black/white, light: white/black)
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

  function syncThemeMaterials() {
    const light = isLightTheme();
    solidMaterial.color.setHex(light ? 0xffffff : 0x000000);
    edgeMaterial.color.setHex(light ? 0x000000 : 0xffffff);
  }

  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(syncThemeMaterials).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    });
  }

  function parseGeometryBundle(buffer) {
    const dv = new DataView(buffer);
    const magic = String.fromCharCode(
      dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3)
    );
    if (magic !== 'FRG2') {
      throw new Error(`Unsupported geometry bundle magic: ${magic}`);
    }

    const meshCount = dv.getUint32(4, true);
    let offset = 8;
    const decoder = new TextDecoder();
    const map = new Map();

    for (let i = 0; i < meshCount; i++) {
      const keyLen = dv.getUint32(offset, true);
      offset += 4;
      const key = decoder.decode(new Uint8Array(buffer, offset, keyLen));
      offset += keyLen + ((4 - (keyLen % 4)) % 4);

      const useUint16 = dv.getUint32(offset, true) === 1;
      offset += 4;
      const vCount = dv.getUint32(offset, true);
      offset += 4;
      const solidCount = dv.getUint32(offset, true);
      offset += 4;
      const edgeCount = dv.getUint32(offset, true);
      offset += 4;

      const posFloatCount = vCount * 3;
      const rawPos = new Float32Array(buffer, offset, posFloatCount);
      const positions = new Float32Array(posFloatCount);
      if (stlScale !== 1.0) {
        for (let k = 0; k < posFloatCount; k++) {
          positions[k] = rawPos[k] * stlScale;
        }
      } else {
        positions.set(rawPos);
      }
      offset += posFloatCount * 4;

      let solidIndices;
      let edgeIndices;
      if (useUint16) {
        solidIndices = new Uint16Array(buffer, offset, solidCount);
        offset += solidCount * 2 + ((solidCount & 1) ? 2 : 0);
        edgeIndices = new Uint16Array(buffer, offset, edgeCount);
        offset += edgeCount * 2 + ((edgeCount & 1) ? 2 : 0);
      } else {
        solidIndices = new Uint32Array(buffer, offset, solidCount);
        offset += solidCount * 4;
        edgeIndices = new Uint32Array(buffer, offset, edgeCount);
        offset += edgeCount * 4;
      }

      const posAttr = new THREE.BufferAttribute(positions, 3);
      const solidGeom = new THREE.BufferGeometry();
      solidGeom.setAttribute('position', posAttr);
      solidGeom.setIndex(new THREE.BufferAttribute(solidIndices, 1));
      solidGeom.computeBoundingBox();
      solidGeom.computeBoundingSphere();

      const edgeGeom = new THREE.BufferGeometry();
      edgeGeom.setAttribute('position', posAttr);
      edgeGeom.setIndex(new THREE.BufferAttribute(edgeIndices, 1));
      edgeGeom.computeBoundingBox();
      edgeGeom.computeBoundingSphere();

      map.set(key, { solidGeom, edgeGeom });
    }
    return map;
  }

  let bundleMap = null;
  if (data.geometryBundle) {
    const bundleUrl = basePath.replace(/\/?$/, '/') + data.geometryBundle;
    loaderEl.textContent = 'Loading 3D geometry bundle...';
    const bundleRes = await fetch(bundleUrl);
    if (bundleRes.ok) {
      const buf = await bundleRes.arrayBuffer();
      bundleMap = parseGeometryBundle(buf);
    }
  }

  const stlLoader = bundleMap ? null : new STLLoader();
  const stlCache = new Map();
  const totalMeshes = data.occurrences.reduce((acc, occ) => acc + occ.meshes.length, 0);
  let loadedMeshes = 0;

  function attachPair(partGroup, pair) {
    const mesh = new THREE.Mesh(pair.solidGeom, solidMaterial);
    const edges = new THREE.LineSegments(pair.edgeGeom, edgeMaterial);
    mesh.add(edges);
    partGroup.add(mesh);
  }

  function loadStlCached(fileKey) {
    if (stlCache.has(fileKey)) return stlCache.get(fileKey);
    const url = basePath.replace(/\/?$/, '/') + fileKey;
    const promise = new Promise((resolve, reject) => {
      stlLoader.load(
        url,
        (geom) => {
          if (stlScale !== 1.0) {
            geom.scale(stlScale, stlScale, stlScale);
          }
          const edgesGeom = new THREE.EdgesGeometry(geom, edgeThreshold);
          resolve({ solidGeom: geom, edgeGeom: edgesGeom });
        },
        undefined,
        reject
      );
    });
    stlCache.set(fileKey, promise);
    return promise;
  }

  // Prepare occurrence groups and load/bind geometries
  const meshTasks = [];
  for (const occ of data.occurrences) {
    const partGroup = new THREE.Group();
    partGroup.name = occ.name || occ.id;
    partGroup.matrixAutoUpdate = false;
    rootGroup.add(partGroup);

    if (bundleMap) {
      for (const m of occ.meshes) {
        const pair = bundleMap.get(m.file);
        if (pair) attachPair(partGroup, pair);
      }
    } else {
      for (const m of occ.meshes) {
        meshTasks.push(async () => {
          const pair = await loadStlCached(m.file);
          attachPair(partGroup, pair);
          loadedMeshes += 1;
          loaderEl.textContent = `Loading 3D assembly (${loadedMeshes}/${totalMeshes})...`;
        });
      }
    }

    if (occ.isStatic) {
      if (occ.restMatrix && occ.restMatrix.length === 16) {
        partGroup.matrix.fromArray(occ.restMatrix);
      }
    } else if (occ.frames && occ.frames.length > 0) {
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

  if (meshTasks.length > 0) {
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
  }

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

  const camDir = new THREE.Vector3(1.5, 2.35, 2.25).normalize();
  const baseCamDist = Math.hypot(1.5, 2.35, 2.25);
  const defaultCamPos = new THREE.Vector3().copy(camDir).multiplyScalar(baseCamDist);
  let lastAspect = 0;

  function computeCameraDistance(aspect) {
    const fovDeg = aspect < 1 ? 46 : 42;
    const tanHalfV = Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
    const tanHalfH = tanHalfV * Math.max(aspect, 0.25);
    // Keep both horizontal & vertical spans framed cleanly around the 2.6-unit assembly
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
    sliderEl.style.cssText = 'width:clamp(68px, 22vw, 96px); accent-color:var(--accent-red); cursor:pointer; margin:0; touch-action:pan-x;';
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

  function applyActuationDelta(deltaT) {
    isPlaying = false;
    if (playBtnEl) playBtnEl.textContent = 'Play';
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

  function advanceSteps(stepCount) {
    applyActuationDelta(stepCount * (sensitivity * 100));
  }

  if (interactiveCamera) {
    const el = renderer.domElement;

    // Wheel / Scroll + Trackpad/DevTools Pinch (ctrlKey) drives linkage actuation
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const rawDelta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
        if (e.ctrlKey) {
          applyActuationDelta(-rawDelta * 0.006);
          return;
        }
        const step = Math.abs(rawDelta) >= 80
          ? Math.sign(rawDelta) * (sensitivity * 100)
          : rawDelta * sensitivity;
        applyActuationDelta(step);
      },
      { passive: false }
    );

    // Responsive pinch-to-zoom tracking across mobile PointerEvents, TouchEvents, and iOS gestures
    const activeTouches = new Map();
    let lastPinchDist = null;
    let lastTouchPinchDist = null;
    let isPinching = false;
    let usedPointerPinch = false;
    let pinchResetTimer = null;
    let downPos = null;
    let clickTimer = null;

    function getPinchSensitivity() {
      const minDim = Math.max(Math.min(container.clientWidth || 360, container.clientHeight || 360), 220);
      return 1 / (minDim * 0.55);
    }

    function getPointerDistance() {
      const pts = Array.from(activeTouches.values());
      return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    }

    function getTouchDistance(touches) {
      return Math.hypot(
        touches[1].clientX - touches[0].clientX,
        touches[1].clientY - touches[0].clientY
      );
    }

    function clearPinchSoon() {
      clearTimeout(pinchResetTimer);
      pinchResetTimer = setTimeout(() => {
        isPinching = false;
        usedPointerPinch = false;
      }, 120);
    }

    // Capture-phase PointerEvents intercept 2-finger pinch before OrbitControls captures pointers
    el.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'mouse') return;
        activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (activeTouches.size >= 2) {
          isPinching = true;
          controls.enabled = false;
          downPos = null;
          clearTimeout(clickTimer);
          clearTimeout(pinchResetTimer);
          lastPinchDist = getPointerDistance();
          e.stopImmediatePropagation();
        }
      },
      { capture: true }
    );

    el.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerType === 'mouse' || !activeTouches.has(e.pointerId)) return;
        activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (activeTouches.size === 2) {
          isPinching = true;
          usedPointerPinch = true;
          controls.enabled = false;
          const dist = getPointerDistance();
          if (lastPinchDist !== null) {
            applyActuationDelta((dist - lastPinchDist) * getPinchSensitivity());
          }
          lastPinchDist = dist;
          e.stopImmediatePropagation();
        }
      },
      { capture: true }
    );

    function onTouchPointerEnd(e) {
      if (!activeTouches.has(e.pointerId)) return;
      activeTouches.delete(e.pointerId);
      if (activeTouches.size < 2) {
        lastPinchDist = null;
      }
      if (activeTouches.size === 0) {
        controls.enabled = interactiveCamera;
        if (isPinching) {
          clearPinchSoon();
        }
      } else if (isPinching) {
        e.stopImmediatePropagation();
      }
    }

    el.addEventListener('pointerup', onTouchPointerEnd, { capture: true });
    el.addEventListener('pointercancel', onTouchPointerEnd, { capture: true });

    // Prevent browser page pinch-zoom and provide TouchEvent fallback for WebViews/older iOS
    el.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length >= 2) {
          e.preventDefault();
          isPinching = true;
          controls.enabled = false;
          downPos = null;
          clearTimeout(clickTimer);
          clearTimeout(pinchResetTimer);
          lastTouchPinchDist = getTouchDistance(e.touches);
        }
      },
      { passive: false }
    );

    el.addEventListener(
      'touchmove',
      (e) => {
        if (e.touches.length >= 2) {
          e.preventDefault();
          isPinching = true;
          controls.enabled = false;
          const dist = getTouchDistance(e.touches);
          if (!usedPointerPinch && lastTouchPinchDist !== null) {
            applyActuationDelta((dist - lastTouchPinchDist) * getPinchSensitivity());
          }
          lastTouchPinchDist = dist;
        }
      },
      { passive: false }
    );

    function onTouchEnd(e) {
      if (e.touches.length < 2) {
        lastTouchPinchDist = null;
      }
      if (e.touches.length === 0) {
        controls.enabled = interactiveCamera;
        if (isPinching) {
          clearPinchSoon();
        }
      }
    }

    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });

    // Block iOS Safari native pinch gesture hijack
    for (const evt of ['gesturestart', 'gesturechange', 'gestureend']) {
      el.addEventListener(evt, (e) => e.preventDefault(), { passive: false });
    }

    // Single-click / tap (without drag or pinch) advances 5 steps; double-click/tap toggles
    el.addEventListener('pointerdown', (e) => {
      if (isPinching || activeTouches.size >= 2) return;
      downPos = { x: e.clientX, y: e.clientY };
    });
    el.addEventListener('pointerup', (e) => {
      if (isPinching || !downPos || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      downPos = null;
      if (dist > 6) return; // Ignore orbit drags
      clearTimeout(clickTimer);
      clickTimer = setTimeout(() => {
        advanceSteps(5);
      }, 220);
    });

    el.addEventListener('dblclick', () => {
      clearTimeout(clickTimer);
      isPlaying = false;
      if (playBtnEl) playBtnEl.textContent = 'Play';
      const peak = isFullCircle ? 0.5 : 1.0;
      targetT = targetT > peak * 0.5 ? 0 : peak;
    });
  }

  // Resize handling (supports hidden-to-visible tab switches & mobile rotation)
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
