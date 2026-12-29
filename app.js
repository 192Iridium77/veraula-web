import * as THREE from "three";
import { OrbitControls } from "./vendor/OrbitControls.js";
import { heightLabel, loadLibrary, symbolMap, symbolSvg } from "./symbol-render.js";
import {
  circuitMetres,
  emptyWiring,
  expandRoute,
  formatMetres,
  newId,
  pathLength,
  typeSpec,
} from "./wiring.js";
import {
  isStaticDemo,
  loadScene,
  loadSymbols,
  loadWiringDoc,
  saveSymbols,
  saveWiringDoc,
} from "./demo-store.js";

const PAPER = 0xf7f3eb;
const IVORY = 0xf3efe8;
const EDGE = 0x6e6a63;
const SELECT_FILL = 0xeed4c2;
const SELECT_EDGE = 0xc86d51;
const CLICK_SLOP = 5;

const canvas = document.getElementById("view");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(PAPER, 1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(PAPER);

const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 240);
camera.up.set(0, 0, 1);
camera.position.set(10, -14, 9);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.screenSpacePanning = true;
controls.target.set(0, -4, 2);

scene.add(new THREE.HemisphereLight(0xfffaf4, 0xe7dfd2, 2.55));
const key = new THREE.DirectionalLight(0xfff6ea, 1.75);
key.position.set(10, -12, 18);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.bias = -0.0002;
key.shadow.normalBias = 0.035;
key.shadow.radius = 4;
scene.add(key);
const keyTarget = new THREE.Object3D();
scene.add(keyTarget);
key.target = keyTarget;

const fill = new THREE.DirectionalLight(0xf7f1e6, 0.82);
fill.position.set(-12, 8, 10);
scene.add(fill);
const rim = new THREE.DirectionalLight(0xffffff, 0.34);
rim.position.set(-2, 14, 8);
scene.add(rim);

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

function isTypingTarget(el) {
  if (!el || el === document.body || el === document.documentElement) return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(el.isContentEditable);
}

function isTypingEvent(event) {
  return isTypingTarget(event?.target) || isTypingTarget(document.activeElement);
}

function clearHeldKeys() {
  state.keys.clear();
}

canvas.veraulaCameraState = () => ({
  position: camera.position.toArray(),
  target: controls.target.toArray(),
});
canvas.veraulaViewerState = () => ({
  tool: state.tool,
  placed: state.placed.length,
  runs: state.wiring.runs.length,
  circuits: state.wiring.circuits.length,
  routingArmed: state.routingArmed,
  draftPoints: state.draftPoints.length,
  draftStartSymbolId: state.draftStartSymbolId,
  draftEndSymbolId: state.draftEndSymbolId,
});
canvas.veraulaPlacedPoints = () =>
  state.placed.map((marker) => ({
    id: marker.id,
    kind: marker.kind,
    position: marker.position,
  }));
canvas.veraulaProjectPoint = (position) => {
  camera.updateMatrixWorld();
  const projected = new THREE.Vector3(position[0], position[1], position[2]).project(camera);
  const rect = canvas.getBoundingClientRect();
  return {
    x: rect.left + ((projected.x + 1) / 2) * rect.width,
    y: rect.top + ((-projected.y + 1) / 2) * rect.height,
  };
};
canvas.veraulaHitMarker = (clientX, clientY) => {
  setRayFromEvent({ clientX, clientY });
  const markerHits = raycaster.intersectObjects(state.markerGroup.children, true);
  return {
    hits: markerHits.length,
    id: firstMarkerHit(markerHits)?.record?.id || null,
    visible: state.placed.map((marker) => ({
      id: marker.id,
      visible: marker.object.visible,
      storey: marker.storey,
    })),
  };
};

const state = {
  sceneInfo: null,
  parts: [],
  ground: null,
  showCeilings: false,
  floorFilter: "all",
  keys: new Set(),
  home: null,
  selected: null,
  undo: [],
  pointerDown: null,
  library: null,
  symbolsById: new Map(),
  paletteOpen: false,
  paletteCategory: "power",
  paletteQuery: "",
  inspectId: null,
  placingId: null,
  markersVisible: true,
  placed: [],
  reserved: [],
  selectedMarker: null,
  markerGroup: new THREE.Group(),
  wiringOpen: false,
  wiresVisible: true,
  wiring: emptyWiring(),
  hiddenCircuits: new Set(),
  routingMode: "manhattan",
  routingArmed: false,
  draftPoints: [],
  draftStartSymbolId: null,
  draftEndSymbolId: null,
  selectedRunId: null,
  wireUndo: [],
  wireGroup: new THREE.Group(),
  draftGroup: new THREE.Group(),
  tool: "select",
  spacePan: false,
  symbolDrag: null,
  wireDrag: null,
};

scene.add(state.markerGroup);
scene.add(state.wireGroup);
scene.add(state.draftGroup);

initUi();
loadAll().catch((err) => {
  console.error(err);
  showStatus(String(err));
});

function initUi() {
  for (const btn of document.querySelectorAll("#floor-filter .dock-btn[data-floor]")) {
    btn.addEventListener("click", () => {
      state.floorFilter = btn.dataset.floor;
      for (const other of document.querySelectorAll("#floor-filter .dock-btn[data-floor]")) {
        other.classList.toggle("on", other === btn);
      }
      applyVisibility();
      syncSelection();
    });
  }

  const cutaway = document.getElementById("cutaway");
  cutaway.addEventListener("click", () => {
    state.showCeilings = !state.showCeilings;
    const on = !state.showCeilings;
    cutaway.classList.toggle("on", on);
    cutaway.setAttribute("aria-pressed", on ? "true" : "false");
    applyVisibility();
    syncSelection();
  });

  document.getElementById("reset-view").addEventListener("click", resetView);
  document.getElementById("undo-delete").addEventListener("click", undoDelete);
  initTools();
  initPalette();
  initWiring();
  initAi();

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    state.pointerDown = { x: e.clientX, y: e.clientY };
    if (state.tool === "wire" && !state.spacePan) beginWireDrag(e);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (state.wireDrag) updateWireDrag(e);
    if (state.symbolDrag) updateSymbolDrag(e);
  });
  canvas.addEventListener("pointerup", (e) => {
    if (e.button !== 0) return;
    if (state.wireDrag) {
      finishWireDrag(e);
      state.pointerDown = null;
      return;
    }
    if (!state.pointerDown) return;
    const dx = e.clientX - state.pointerDown.x;
    const dy = e.clientY - state.pointerDown.y;
    state.pointerDown = null;
    if (Math.hypot(dx, dy) >= CLICK_SLOP) return;
    pickScene(e);
  });
  canvas.addEventListener("pointercancel", () => {
    state.pointerDown = null;
    cancelWireDrag();
  });
  window.addEventListener("pointermove", (e) => {
    if (state.symbolDrag) updateSymbolDrag(e);
  });
  window.addEventListener("pointerup", (e) => {
    if (state.symbolDrag) finishSymbolDrag(e);
  });

  window.addEventListener("keydown", (e) => {
    if (isTypingEvent(e)) {
      if (e.code === "Escape") {
        const field = isTypingTarget(e.target) ? e.target : document.activeElement;
        if (field && typeof field.blur === "function") field.blur();
      }
      return;
    }
    if (e.code === "Space") {
      state.spacePan = true;
      controls.enabled = true;
      canvas.style.cursor = "grab";
    }
    state.keys.add(e.code);
    if (e.code === "Escape") {
      state.placingId = null;
      cancelDraft();
      cancelWireDrag();
      cancelSymbolDrag();
      setTool("select");
      clearSelection();
      updatePaletteStatus();
      return;
    }
    if (e.code === "Enter" && (state.routingArmed || state.tool === "wire")) {
      e.preventDefault();
      finishDraft();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.code === "KeyZ" && !e.shiftKey) {
      e.preventDefault();
      if (state.tool === "wire" || state.wiringOpen) undoWire();
      else undoDelete();
      return;
    }
    if ((e.code === "Delete" || e.code === "Backspace") && state.selectedRunId && (state.tool === "wire" || state.wiringOpen)) {
      e.preventDefault();
      deleteSelectedRun();
      return;
    }
    if ((e.code === "Delete" || e.code === "Backspace") && state.selected) {
      e.preventDefault();
      deleteSelected();
      return;
    }
    if ((e.code === "Delete" || e.code === "Backspace") && state.selectedMarker) {
      e.preventDefault();
      removeSelectedMarker();
      return;
    }
    const shortcut = { KeyV: "select", KeyH: "pan", KeyP: "points", KeyR: "wire", KeyM: "inspect" }[e.code];
    if (shortcut && !e.ctrlKey && !e.metaKey && !e.altKey) setTool(shortcut);
  });
  window.addEventListener("keyup", (e) => {
    if (e.code === "Space") {
      state.spacePan = false;
      syncControlsForTool();
    }
    if (isTypingEvent(e)) return;
    state.keys.delete(e.code);
  });
  window.addEventListener("keypress", (e) => {
    if (isTypingEvent(e)) return;
  });
  document.addEventListener("focusin", (e) => {
    if (isTypingTarget(e.target)) clearHeldKeys();
  });
  document.addEventListener("focusout", () => {
    clearHeldKeys();
  });
  window.addEventListener("blur", clearHeldKeys);
  window.addEventListener("resize", resize);
  resize();
}

async function loadAll() {
  const sceneInfo = await loadScene();
  state.sceneInfo = sceneInfo;
  fillMeta(sceneInfo);

  const parts = await loadGlb(sceneInfo.mesh || "mesh.glb");
  state.parts = parts;
  for (const part of parts) scene.add(part.group);
  applyVisibility();

  try {
    state.library = await loadLibrary();
    state.symbolsById = symbolMap(state.library);
    renderPalette();
    await loadPlacedSymbols();
    await loadWiring();
  } catch (err) {
    console.error(err);
  }

  const min = sceneInfo.bounds_min;
  const max = sceneInfo.bounds_max;
  frameStudio(min, max);
}

function fillMeta(info) {
  const source = String(info.source || "");
  const scan = source.split("/").pop()?.replace(/\.zip$/i, "") || "LiDAR scan";
  const min = info.bounds_min || [0, 0, 0];
  const max = info.bounds_max || [0, 0, 0];
  const dx = max[0] - min[0];
  const dy = max[1] - min[1];
  const dz = max[2] - min[2];
  const storeys = (info.storeys || []).length;

  document.getElementById("meta-name").textContent = scan;
  document.getElementById("meta-place").textContent = storeys
    ? `${storeys} storeys · true to scale`
    : "True to scale";
  document.getElementById("meta-scan").textContent = `LiDAR scan · ${info.frames ?? "—"} frames`;
  document.getElementById("meta-dims").textContent =
    `${dx.toFixed(1)} × ${dy.toFixed(1)} × ${dz.toFixed(1)} m`;
  document.getElementById("meta-mesh").textContent =
    `${info.wall_segments ?? "—"} panels · ${info.mesh_triangles ?? "—"} triangles`;
}

function frameStudio(min, max) {
  const cx = (min[0] + max[0]) / 2;
  const cy = (min[1] + max[1]) / 2;
  const dx = max[0] - min[0];
  const dy = max[1] - min[1];
  const dz = max[2] - min[2];
  const span = Math.max(dx, dy, dz, 8);
  const radius = 0.5 * Math.hypot(dx, dy, dz);
  const dist = (radius / Math.sin((camera.fov * Math.PI) / 360)) * 1.22;

  controls.target.set(cx, cy, min[2] + dz * 0.36);
  camera.position.set(cx + dist * 0.58, cy - dist * 0.74, controls.target.z + dist * 0.34);
  state.home = {
    position: camera.position.clone(),
    target: controls.target.clone(),
  };

  keyTarget.position.set(cx, cy, min[2]);
  key.position.set(cx + span * 0.7, cy - span * 0.85, min[2] + span * 1.25);
  const shadowSpan = span * 1.05;
  key.shadow.camera.left = -shadowSpan;
  key.shadow.camera.right = shadowSpan;
  key.shadow.camera.top = shadowSpan;
  key.shadow.camera.bottom = -shadowSpan;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = span * 5;
  key.shadow.camera.updateProjectionMatrix();

  if (state.ground) {
    scene.remove(state.ground);
    state.ground.geometry.dispose();
    state.ground.material.dispose();
  }
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(span * 10, span * 10),
    new THREE.ShadowMaterial({
      color: 0x6e6a63,
      opacity: 0.26,
    })
  );
  ground.position.set(cx, cy, min[2] - 0.025);
  ground.receiveShadow = true;
  state.ground = ground;
  scene.add(ground);
}

function resetView() {
  if (!state.home) return;
  camera.position.copy(state.home.position);
  controls.target.copy(state.home.target);
  controls.update();
}

function applyVisibility() {
  for (const part of state.parts) {
    const floorOk =
      state.floorFilter === "all" ||
      part.storey === 0 ||
      String(part.storey) === state.floorFilter;
    const ceilOk = part.kind !== "ceiling" || state.showCeilings;
    part.group.visible = !part.deleted && floorOk && ceilOk;
  }
  for (const marker of state.placed) {
    const floorOk =
      state.floorFilter === "all" || String(marker.storey) === state.floorFilter;
    marker.object.visible = state.markersVisible && floorOk;
  }
  applyWireVisibility();
  updateMetaCounts();
}

function isWall(part) {
  return part.kind === "wall" || part.kind === "walls";
}

function visibleWallMeshes() {
  return state.parts
    .filter((part) => isWall(part) && part.group.visible)
    .map((part) => part.mesh);
}

function pickScene(event) {
  if (!state.parts.length) return;
  if (state.tool === "pan" || state.spacePan) return;
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);

  if (state.tool === "points" && state.placingId) {
    placeArmedSymbol();
    return;
  }

  if (state.tool === "wire" || state.routingArmed) {
    pickWiring(event);
    return;
  }

  if (state.tool === "inspect") {
    inspectAtPointer();
    return;
  }

  const markerHits = raycaster.intersectObjects(state.markerGroup.children, true);
  if (markerHits.length && state.markersVisible) {
    const marker = firstMarkerHit(markerHits);
    if (marker) {
      selectMarker(marker);
      return;
    }
  }

  pickWall(event);
}

function pickWall(event) {
  if (!state.parts.length) return;
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(visibleWallMeshes(), false);
  if (!hits.length) {
    clearSelection();
    clearMarkerSelection();
    return;
  }
  const part = hits[0].object.userData.part;
  if (!part || !isWall(part)) {
    clearSelection();
    return;
  }
  clearMarkerSelection();
  selectWall(part);
}

function selectWall(part) {
  if (state.selected === part) {
    updateHint();
    return;
  }
  clearSelectionHighlight();
  state.selected = part;
  part.mesh.material.color.setHex(SELECT_FILL);
  part.mesh.material.emissive.setHex(SELECT_EDGE);
  part.mesh.material.emissiveIntensity = 0.18;
  part.edges.material.color.setHex(SELECT_EDGE);
  part.edges.material.opacity = 0.9;
  updateHint();
}

function clearSelectionHighlight() {
  const part = state.selected;
  if (!part) return;
  part.mesh.material.color.setHex(IVORY);
  part.mesh.material.emissive.setHex(0x000000);
  part.mesh.material.emissiveIntensity = 1;
  part.edges.material.color.setHex(EDGE);
  part.edges.material.opacity = 0.38;
}

function clearSelection() {
  clearSelectionHighlight();
  state.selected = null;
  updateHint();
}

function syncSelection() {
  if (state.selected && !state.selected.group.visible) clearSelection();
  else updateHint();
}

function deleteSelected() {
  const part = state.selected;
  if (!part || part.deleted) return;
  clearSelectionHighlight();
  part.deleted = true;
  state.undo.push(part);
  state.selected = null;
  applyVisibility();
  updateHint();
}

function undoDelete() {
  const part = state.undo.pop();
  if (!part) return;
  part.deleted = false;
  applyVisibility();
  if (part.group.visible) selectWall(part);
  else updateHint();
}

function updateHint() {
  const hint = document.getElementById("wall-hint");
  const text = document.getElementById("wall-hint-text");
  const undo = document.getElementById("undo-delete");
  const canUndo = state.undo.length > 0;
  if (!state.selected && !canUndo) {
    hint.hidden = true;
    return;
  }
  hint.hidden = false;
  text.textContent = state.selected
    ? "Wall selected · Press Delete to remove"
    : "Wall removed";
  undo.hidden = !canUndo;
}

function updateMetaCounts() {
  if (!state.sceneInfo) return;
  const walls = state.parts.filter((part) => isWall(part) && !part.deleted).length;
  const triangles = state.parts
    .filter((part) => !part.deleted)
    .reduce((sum, part) => sum + (part.mesh.geometry.index?.count || 0) / 3, 0);
  document.getElementById("meta-mesh").textContent =
    `${walls} panels · ${Math.round(triangles)} triangles`;
}

function makeMaterial() {
  return new THREE.MeshLambertMaterial({
    color: IVORY,
    emissive: 0x000000,
    side: THREE.DoubleSide,
  });
}

async function loadGlb(name) {
  const buf = await fetchBuf(`/data/${name}`);
  const view = new DataView(buf);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error("mesh.glb is not glTF");
  const jsonLen = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
  const binStart = 20 + jsonLen + 8;
  const bin = buf.slice(binStart);

  const parts = [];
  for (const node of json.nodes || []) {
    if (node.mesh == null) continue;
    const meshDef = json.meshes[node.mesh];
    const prim = meshDef.primitives[0];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", accessorAttr(json, bin, prim.attributes.POSITION, 3));
    geo.setAttribute("normal", accessorAttr(json, bin, prim.attributes.NORMAL, 3));
    const idx = accessorIndex(json, bin, prim.indices);
    geo.setIndex(idx);
    geo.computeBoundingSphere();

    const kind = node.extras?.kind || "wall";
    const storey = node.extras?.storey ?? 0;
    const mesh = new THREE.Mesh(geo, makeMaterial());
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo, 36),
      new THREE.LineBasicMaterial({
        color: EDGE,
        transparent: true,
        opacity: 0.38,
      })
    );
    const group = new THREE.Group();
    group.add(mesh);
    group.add(edges);
    const part = {
      group,
      mesh,
      edges,
      kind,
      storey,
      deleted: false,
      name: node.name || meshDef.name,
    };
    mesh.userData.part = part;
    parts.push(part);
  }
  if (!parts.length) throw new Error("mesh.glb has no meshes");
  return parts;
}

function accessorAttr(json, bin, index, itemSize) {
  const acc = json.accessors[index];
  const view = json.bufferViews[acc.bufferView];
  const start = (view.byteOffset || 0) + (acc.byteOffset || 0);
  const arr = new Float32Array(bin, start, acc.count * itemSize);
  return new THREE.BufferAttribute(arr.slice(), itemSize);
}

function accessorIndex(json, bin, index) {
  const acc = json.accessors[index];
  const view = json.bufferViews[acc.bufferView];
  const start = (view.byteOffset || 0) + (acc.byteOffset || 0);
  const arr = new Uint32Array(bin, start, acc.count);
  return new THREE.BufferAttribute(arr.slice(), 1);
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return res.json();
}

async function fetchBuf(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return res.arrayBuffer();
}

function showStatus(message) {
  const el = document.getElementById("status");
  el.hidden = false;
  el.textContent = message;
}

function resize() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
}

const clock = new THREE.Clock();
function tick() {
  const dt = Math.min(0.05, clock.getDelta());
  fly(dt);
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}
tick();

function fly(dt) {
  if (isTypingTarget(document.activeElement)) return;
  const speed = (state.keys.has("ShiftLeft") || state.keys.has("ShiftRight") ? 8 : 3.2) * dt;
  const forward = new THREE.Vector3();
  camera.getWorldDirection(forward);
  const flat = forward.clone();
  flat.z = 0;
  if (flat.lengthSq() < 1e-6) flat.set(1, 0, 0);
  flat.normalize();
  const right = new THREE.Vector3().crossVectors(flat, camera.up).normalize();
  const move = new THREE.Vector3();
  if (state.keys.has("KeyW")) move.add(flat);
  if (state.keys.has("KeyS")) move.sub(flat);
  if (state.keys.has("KeyD")) move.add(right);
  if (state.keys.has("KeyA")) move.sub(right);
  if (state.keys.has("KeyE")) move.z += 1;
  if (state.keys.has("KeyQ")) move.z -= 1;
  if (move.lengthSq() === 0) return;
  move.normalize().multiplyScalar(speed);
  camera.position.add(move);
  controls.target.add(move);
}

function initPalette() {
  document.getElementById("toggle-markers").addEventListener("click", () => {
    state.markersVisible = !state.markersVisible;
    const btn = document.getElementById("toggle-markers");
    btn.setAttribute("aria-pressed", state.markersVisible ? "true" : "false");
    btn.textContent = state.markersVisible ? "Markers on" : "Markers off";
    applyVisibility();
  });
  document.getElementById("save-symbols").addEventListener("click", () => {
    savePlacedSymbols().catch((err) => setPaletteStatus(String(err)));
  });
  document.getElementById("load-symbols").addEventListener("click", () => {
    loadPlacedSymbols().catch((err) => setPaletteStatus(String(err)));
  });
  document.getElementById("arm-place").addEventListener("click", () => {
    if (!state.inspectId) return;
    state.placingId = state.inspectId;
    setTool("points");
    updatePaletteStatus();
  });
  document.getElementById("palette-search").addEventListener("input", (event) => {
    state.paletteQuery = event.target.value.trim().toLowerCase();
    renderPalette();
  });
}

function setPaletteOpen(open) {
  state.paletteOpen = open;
  const panel = document.getElementById("sparky-palette");
  panel.hidden = !open;
  document.body.classList.toggle("palette-open", open);
  if (!open) {
    state.placingId = null;
    updatePaletteStatus();
  }
}

function renderPalette() {
  const cats = document.getElementById("palette-cats");
  const list = document.getElementById("palette-list");
  if (!state.library || !cats || !list) return;
  cats.replaceChildren();
  for (const category of state.library.categories || []) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = category.name;
    btn.classList.toggle("is-active", category.id === state.paletteCategory);
    btn.addEventListener("click", () => {
      state.paletteCategory = category.id;
      renderPalette();
    });
    cats.appendChild(btn);
  }
  list.replaceChildren();
  const query = state.paletteQuery;
  const symbols = (state.library.symbols || []).filter((symbol) => {
    if (query) {
      const hay = `${symbol.name} ${symbol.id} ${symbol.standard?.ref || ""}`.toLowerCase();
      return hay.includes(query);
    }
    return symbol.category === state.paletteCategory;
  });
  let lastCategory = null;
  for (const symbol of symbols) {
    if (query && symbol.category !== lastCategory) {
      const heading = document.createElement("p");
      heading.className = "palette-group";
      heading.textContent = (state.library.categories || []).find((item) => item.id === symbol.category)?.name || symbol.category;
      list.appendChild(heading);
      lastCategory = symbol.category;
    }
    const item = document.createElement("button");
    item.type = "button";
    item.className = "palette-item";
    item.draggable = false;
    item.dataset.symbolId = symbol.id;
    item.classList.toggle("is-active", symbol.id === state.inspectId);
    item.append(symbolSvg(symbol), Object.assign(document.createElement("span"), { textContent: symbol.name }));
    item.addEventListener("click", () => {
      inspectSymbol(symbol.id);
      state.placingId = symbol.id;
      updatePaletteStatus();
    });
    item.addEventListener("pointerdown", (event) => beginSymbolDrag(event, symbol));
    list.appendChild(item);
  }
  if (state.inspectId) inspectSymbol(state.inspectId, false);
}

function inspectSymbol(id, refreshList = true) {
  const symbol = state.symbolsById.get(id);
  if (!symbol) return;
  state.inspectId = id;
  document.getElementById("palette-empty").hidden = true;
  document.getElementById("palette-detail").hidden = false;
  const preview = document.getElementById("palette-preview");
  preview.replaceChildren(symbolSvg(symbol));
  document.getElementById("palette-name").textContent = symbol.name;
  document.getElementById("palette-id").textContent = symbol.id;
  const ref = document.getElementById("palette-ref");
  ref.classList.toggle("is-convention", symbol.standard?.kind === "convention");
  ref.textContent = symbol.standard?.kind === "convention" ? "convention" : symbol.standard?.ref || "";
  document.getElementById("palette-designation").textContent = symbol.standard?.designation || "";
  document.getElementById("palette-place").textContent =
    symbol.placement?.heightNote || heightLabel(symbol);
  if (refreshList) renderPalette();
  updatePaletteStatus();
}

function updatePaletteStatus() {
  if (state.placingId) {
    const symbol = state.symbolsById.get(state.placingId);
    setPaletteStatus(`Click the model to place ${symbol?.name || "symbol"}. Esc cancels.`);
    return;
  }
  if (state.selectedMarker) {
    setPaletteStatus(`${state.selectedMarker.def.name} selected · Delete to remove`);
    return;
  }
  setPaletteStatus(state.placed.length ? `${state.placed.length} markers placed` : "");
}

function setPaletteStatus(message) {
  const el = document.getElementById("palette-status");
  if (!el) return;
  el.hidden = !message;
  el.textContent = message || "";
}

function visiblePlaceMeshes() {
  return state.parts.filter((part) => part.group.visible).map((part) => part.mesh);
}

function placeArmedSymbol() {
  placeSymbolAtRay(state.placingId);
}

function markerFromObject(object) {
  let current = object;
  while (current) {
    if (current.userData?.marker) return current.userData.marker;
    current = current.parent;
  }
  return null;
}

function firstMarkerHit(hits) {
  for (const hit of hits) {
    const marker = markerFromObject(hit.object);
    if (marker) return marker;
  }
  return null;
}

function setRayFromEvent(event) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
}

function placeSymbolAtRay(symbolId) {
  const symbol = state.symbolsById.get(symbolId);
  if (!symbol) return false;
  const hits = raycaster.intersectObjects(visiblePlaceMeshes(), false);
  if (!hits.length) {
    setPaletteStatus("Drop or click a wall, floor, or ceiling to place the marker.");
    return false;
  }
  const hit = hits[0];
  const part = hit.object.userData.part;
  const normal = hit.face
    ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize()
    : new THREE.Vector3(0, 0, 1);
  const storey = storeyForPoint(hit.point.z, part?.storey);
  const position = snapPlacement(hit.point, normal, symbol, storey);
  addPlacedMarker({
    id: crypto.randomUUID(),
    discipline: "electrician",
    kind: symbol.id,
    symbolId: symbol.id,
    position: [position.x, position.y, position.z],
    normal: [normal.x, normal.y, normal.z],
    heightMm: symbol.placement?.heightMm ?? null,
    mount: symbol.placement?.mount || "wall",
    storey: storey?.index ?? part?.storey ?? 1,
  });
  savePlacedSymbols().catch((err) => setPaletteStatus(String(err)));
  return true;
}

function storeyForPoint(z, fallbackStorey) {
  const storeys = state.sceneInfo?.storeys || [];
  if (fallbackStorey) {
    const match = storeys.find((storey) => storey.index === fallbackStorey);
    if (match) return match;
  }
  let best = storeys[0] || null;
  let bestDist = Infinity;
  for (const storey of storeys) {
    const mid = (storey.floor_z + storey.ceiling_z) / 2;
    const dist = Math.abs(z - mid);
    if (dist < bestDist) {
      best = storey;
      bestDist = dist;
    }
  }
  return best;
}

function snapPlacement(point, normal, symbol, storey) {
  const next = point.clone();
  const mount = symbol.placement?.mount;
  if (mount === "wall" && storey && symbol.placement?.heightMm != null) {
    next.z = storey.floor_z + symbol.placement.heightMm / 1000;
  }
  if (mount === "ceiling" && storey) next.z = storey.ceiling_z - 0.02;
  next.add(normal.clone().multiplyScalar(0.03));
  return next;
}

function addPlacedMarker(record) {
  const def = state.symbolsById.get(record.symbolId || record.kind);
  if (!def) return;
  const object = makeMarker(record, def);
  state.markerGroup.add(object);
  state.placed.push({ ...record, def, object });
  applyVisibility();
  updatePaletteStatus();
}

function makeMarker(record, def) {
  const group = new THREE.Group();
  const size = def.marker3d?.size || [0.1, 0.1, 0.02];
  const shape = def.marker3d?.shape || "plate";
  let mesh;
  if (shape === "disc" || shape === "fan") {
    mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(size[0] / 2, size[0] / 2, size[2], 24),
      markerMaterial()
    );
    mesh.rotation.x = Math.PI / 2;
  } else if (shape === "pendant") {
    mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, size[2], 10), markerMaterial());
    mesh.rotation.x = Math.PI / 2;
  } else if (shape === "bar") {
    mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), markerMaterial());
  } else {
    mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[2], size[1]), markerMaterial());
  }
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(mesh.geometry),
    new THREE.LineBasicMaterial({ color: 0x3f3b36 })
  );
  mesh.add(edges);
  group.add(mesh);

  const sprite = makeSymbolSprite(def);
  sprite.position.z = (size[2] || 0.02) * 0.7 + 0.01;
  group.add(sprite);

  const hit = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 10, 10),
    new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    })
  );
  group.add(hit);

  const position = record.position || [0, 0, 0];
  const normal = new THREE.Vector3(...(record.normal || [0, 0, 1])).normalize();
  group.position.set(position[0], position[1], position[2]);
  group.up.set(0, 0, 1);
  group.lookAt(group.position.clone().add(normal));
  group.userData.marker = { record, def, object: group };
  mesh.userData.marker = group.userData.marker;
  sprite.userData.marker = group.userData.marker;
  hit.userData.marker = group.userData.marker;
  return group;
}

function markerMaterial() {
  return new THREE.MeshLambertMaterial({
    color: 0xf3efe8,
    emissive: 0x000000,
  });
}

function makeSymbolSprite(def) {
  const canvasEl = document.createElement("canvas");
  canvasEl.width = 128;
  canvasEl.height = 128;
  const ctx = canvasEl.getContext("2d");
  ctx.fillStyle = "#f7f3eb";
  ctx.fillRect(16, 16, 96, 96);
  ctx.strokeStyle = "#3f3b36";
  ctx.lineWidth = 3;
  ctx.strokeRect(16, 16, 96, 96);
  ctx.fillStyle = "#3f3b36";
  ctx.font = "600 22px Inter, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(def.marker3d?.label || def.name.slice(0, 3), 64, 64);
  const texture = new THREE.CanvasTexture(canvasEl);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, transparent: true })
  );
  sprite.scale.set(0.16, 0.16, 1);
  return sprite;
}

function selectMarker(marker) {
  clearSelection();
  clearMarkerSelection();
  state.selectedMarker = marker;
  marker.object.traverse((child) => {
    if (child.material && child.material.emissive) {
      child.material.emissive.setHex(0xc86d51);
      child.material.emissiveIntensity = 0.22;
    }
  });
  inspectSymbol(marker.def.id);
  if (state.tool === "inspect") showInspectMarker(marker);
  else if (state.tool !== "points") setTool("select");
  updatePaletteStatus();
}

function clearMarkerSelection() {
  const marker = state.selectedMarker;
  if (!marker) return;
  marker.object.traverse((child) => {
    if (child.material && child.material.emissive) {
      child.material.emissive.setHex(0x000000);
      child.material.emissiveIntensity = 1;
    }
  });
  state.selectedMarker = null;
}

function removeSelectedMarker() {
  const marker = state.selectedMarker;
  if (!marker) return;
  state.markerGroup.remove(marker.object);
  state.placed = state.placed.filter((item) => item.id !== marker.record.id);
  state.selectedMarker = null;
  applyVisibility();
  savePlacedSymbols().catch((err) => setPaletteStatus(String(err)));
}

async function loadPlacedSymbols() {
  const data = await loadSymbols();
  const rows = Array.isArray(data) ? data : data.placed || [];
  state.reserved = rows.filter((row) => row.discipline && row.discipline !== "electrician");
  for (const marker of state.placed) state.markerGroup.remove(marker.object);
  state.placed = [];
  state.selectedMarker = null;
  for (const row of rows) {
    if (row.discipline && row.discipline !== "electrician") continue;
    if (!state.symbolsById.has(row.symbolId || row.kind)) continue;
    addPlacedMarker(row);
  }
  updatePaletteStatus();
}

async function savePlacedSymbols() {
  const electrician = state.placed.map((marker) => ({
    id: marker.id,
    discipline: "electrician",
    kind: marker.kind,
    symbolId: marker.symbolId,
    position: marker.position,
    normal: marker.normal,
    heightMm: marker.heightMm,
    mount: marker.mount,
    storey: marker.storey,
  }));
  const payload = [...state.reserved, ...electrician];
  await saveSymbols(payload);
  const demo = await isStaticDemo();
  setPaletteStatus(
    demo
      ? `Saved ${electrician.length} sparky markers in this browser`
      : `Saved ${electrician.length} sparky markers`,
  );
}

function initWiring() {
  document.getElementById("toggle-wires").addEventListener("click", () => {
    state.wiresVisible = !state.wiresVisible;
    const btn = document.getElementById("toggle-wires");
    btn.setAttribute("aria-pressed", state.wiresVisible ? "true" : "false");
    btn.textContent = state.wiresVisible ? "Wires on" : "Wires off";
    applyWireVisibility();
  });
  document.getElementById("save-wiring").addEventListener("click", () => {
    saveWiring().catch((err) => setWiringStatus(String(err)));
  });
  document.getElementById("load-wiring").addEventListener("click", () => {
    loadWiring().catch((err) => setWiringStatus(String(err)));
  });
  document.getElementById("create-circuit").addEventListener("click", createCircuit);
  document.getElementById("circuit-select").addEventListener("change", (event) => {
    state.selectedRunId = null;
    renderWiringPanel();
    setWiringStatus(event.target.value ? "Circuit selected" : "Create a circuit to route wires");
  });
  document.getElementById("circuit-type").addEventListener("change", (event) => {
    const spec = typeSpec(event.target.value);
    document.getElementById("circuit-breaker").value = spec.breaker;
  });
  for (const btn of document.querySelectorAll("#routing-mode [data-routing]")) {
    btn.addEventListener("click", () => {
      state.routingMode = btn.dataset.routing;
      for (const other of document.querySelectorAll("#routing-mode [data-routing]")) {
        other.classList.toggle("is-active", other === btn);
      }
      document.getElementById("routing-note").textContent =
        state.routingMode === "manhattan"
          ? "Wall drop to the ceiling void, ceiling run, then drop to the fitting."
          : "Straight run between the clicked points.";
      redrawDraft();
    });
  }
  document.getElementById("arm-route").addEventListener("click", () => {
    if (!selectedCircuit()) {
      setWiringStatus("Create or select a circuit first.");
      return;
    }
    setTool("wire");
    state.routingArmed = true;
    state.draftPoints = [];
    state.draftStartSymbolId = null;
    state.draftEndSymbolId = null;
    clearDraftGroup();
    setWiringStatus("Click or drag from one electrical point to another. Enter finishes.");
    updateLiveLength();
  });
  document.getElementById("finish-route").addEventListener("click", finishDraft);
  document.getElementById("undo-run").addEventListener("click", undoWire);
  document.getElementById("delete-run").addEventListener("click", deleteSelectedRun);
}

function setWiringOpen(open) {
  state.wiringOpen = open;
  const panel = document.getElementById("wiring-panel");
  panel.hidden = !open;
  document.body.classList.toggle("wiring-open", open);
  if (!open) cancelDraft();
  else renderWiringPanel();
}

function selectedCircuit() {
  const id = document.getElementById("circuit-select")?.value;
  return state.wiring.circuits.find((circuit) => circuit.id === id) || null;
}

function createCircuit() {
  const label = document.getElementById("circuit-label").value.trim();
  const type = document.getElementById("circuit-type").value;
  const breaker = document.getElementById("circuit-breaker").value;
  if (!label) {
    setWiringStatus("Enter a circuit label.");
    return;
  }
  const spec = typeSpec(type);
  const circuit = {
    id: newId("ckt"),
    label,
    type,
    cable: spec.cable,
    breaker,
    colour: spec.colour,
  };
  pushWireUndo();
  state.wiring.circuits.push(circuit);
  document.getElementById("circuit-label").value = "";
  renderWiringPanel();
  document.getElementById("circuit-select").value = circuit.id;
  setWiringStatus(`Created ${circuit.label}`);
}

function pickWiring() {
  const markerHits = raycaster.intersectObjects(state.markerGroup.children, true);
  if (markerHits.length && state.markersVisible) {
    const marker = firstMarkerHit(markerHits);
    if (marker?.record?.position) {
      addDraftPoint(marker.record.position, marker.record.id);
      if (
        state.draftPoints.length >= 2 &&
        state.draftStartSymbolId &&
        state.draftEndSymbolId &&
        state.draftStartSymbolId !== state.draftEndSymbolId
      ) {
        if (state.tool === "wire") state.routingArmed = true;
        finishDraft();
      }
      return;
    }
  }
  const hits = raycaster.intersectObjects(visiblePlaceMeshes(), false);
  if (!hits.length) {
    setWiringStatus("Click a marker, wall, floor, or ceiling to add a waypoint.");
    return;
  }
  const point = hits[0].point;
  addDraftPoint([point.x, point.y, point.z], null);
}

function addDraftPoint(position, symbolId) {
  const point = [position[0], position[1], position[2]];
  if (state.draftPoints.length && pathLength([state.draftPoints[state.draftPoints.length - 1], point]) < 0.02) {
    return;
  }
  state.draftPoints.push(point);
  if (!state.draftStartSymbolId && symbolId) state.draftStartSymbolId = symbolId;
  else if (symbolId) state.draftEndSymbolId = symbolId;
  redrawDraft();
  updateLiveLength();
}

function draftWaypoints() {
  return expandRoute(state.draftPoints, state.routingMode, state.sceneInfo?.storeys || []);
}

function finishDraft() {
  if (state.tool === "wire") state.routingArmed = true;
  if (!state.routingArmed) return;
  if (state.draftPoints.length < 2) {
    setWiringStatus("A run needs at least two points.");
    return;
  }
  const circuit = selectedCircuit();
  if (!circuit) {
    setWiringStatus("Create or select a circuit first.");
    return;
  }
  const waypoints = draftWaypoints();
  pushWireUndo();
  const run = {
    id: newId("run"),
    circuitId: circuit.id,
    waypoints,
    routing: state.routingMode,
  };
  if (state.draftStartSymbolId) run.startSymbolId = state.draftStartSymbolId;
  if (state.draftEndSymbolId) run.endSymbolId = state.draftEndSymbolId;
  state.wiring.runs.push(run);
  state.selectedRunId = run.id;
  cancelDraft();
  rebuildWires();
  renderWiringPanel();
  setWiringStatus(`Run saved · ${formatMetres(pathLength(waypoints))}`);
}

function cancelDraft() {
  const wasArmed = state.routingArmed || state.draftPoints.length > 0;
  state.routingArmed = false;
  state.draftPoints = [];
  state.draftStartSymbolId = null;
  state.draftEndSymbolId = null;
  clearDraftGroup();
  updateLiveLength();
  if (wasArmed) setWiringStatus("Run cancelled.");
}

function pushWireUndo() {
  state.wireUndo.push(JSON.stringify(state.wiring));
  if (state.wireUndo.length > 40) state.wireUndo.shift();
}

function undoWire() {
  if (state.draftPoints.length) {
    state.draftPoints.pop();
    if (!state.draftPoints.length) {
      state.draftStartSymbolId = null;
      state.draftEndSymbolId = null;
    }
    redrawDraft();
    updateLiveLength();
    return;
  }
  const previous = state.wireUndo.pop();
  if (!previous) {
    setWiringStatus("Nothing to undo.");
    return;
  }
  state.wiring = JSON.parse(previous);
  state.selectedRunId = null;
  rebuildWires();
  renderWiringPanel();
  setWiringStatus("Undid last wiring change.");
}

function deleteSelectedRun() {
  if (!state.selectedRunId) {
    setWiringStatus("Select a run to delete.");
    return;
  }
  pushWireUndo();
  state.wiring.runs = state.wiring.runs.filter((run) => run.id !== state.selectedRunId);
  state.selectedRunId = null;
  rebuildWires();
  renderWiringPanel();
  setWiringStatus("Run deleted.");
}

function rebuildWires() {
  for (const child of [...state.wireGroup.children]) {
    state.wireGroup.remove(child);
    disposeObject(child);
  }
  for (const run of state.wiring.runs) {
    const circuit = state.wiring.circuits.find((item) => item.id === run.circuitId);
    const colour = circuit?.colour || "#8a6d4f";
    const group = makeWireObject(run.waypoints || [], colour, run.id === state.selectedRunId);
    group.userData.runId = run.id;
    group.userData.circuitId = run.circuitId;
    group.userData.storey = storeyIndexForZ(run.waypoints?.[0]?.[2]);
    state.wireGroup.add(group);
  }
  applyWireVisibility();
}

function redrawDraft() {
  clearDraftGroup();
  const points = draftWaypoints();
  if (points.length < 2) {
    for (const point of points) state.draftGroup.add(makeWaypointMark(point, 0xc86d51));
    return;
  }
  const group = makeWireObject(points, "#c86d51", true);
  state.draftGroup.add(group);
}

function clearDraftGroup() {
  for (const child of [...state.draftGroup.children]) {
    state.draftGroup.remove(child);
    disposeObject(child);
  }
}

function makeWireObject(points, colour, selected) {
  const group = new THREE.Group();
  const hex = colourHex(colour);
  for (let i = 1; i < points.length; i += 1) {
    const segment = makeWireSegment(points[i - 1], points[i], hex, selected);
    if (segment) group.add(segment);
  }
  for (const point of points) group.add(makeWaypointMark(point, hex));
  return group;
}

function makeWireSegment(a, b, colour, selected) {
  const start = new THREE.Vector3(a[0], a[1], a[2]);
  const end = new THREE.Vector3(b[0], b[1], b[2]);
  const dir = end.clone().sub(start);
  const length = dir.length();
  if (length < 1e-4) return null;
  const radius = selected ? 0.042 : 0.032;
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, length, 8),
    new THREE.MeshLambertMaterial({ color: colour })
  );
  mesh.position.copy(start).add(end).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  mesh.castShadow = false;
  return mesh;
}

function makeWaypointMark(point, colour) {
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.05, 10, 10),
    new THREE.MeshLambertMaterial({ color: colour })
  );
  mesh.position.set(point[0], point[1], point[2]);
  return mesh;
}

function colourHex(value) {
  const text = String(value || "#8a6d4f").replace("#", "");
  const parsed = Number.parseInt(text, 16);
  return Number.isFinite(parsed) ? parsed : 0x8a6d4f;
}

function disposeObject(object) {
  object.traverse((child) => {
    if (child.geometry) child.geometry.dispose();
    if (child.material) child.material.dispose();
  });
}

function storeyIndexForZ(z) {
  const storey = storeyForPoint(z ?? 0, null);
  return storey?.index ?? 1;
}

function applyWireVisibility() {
  const layerOn = state.wiresVisible;
  for (const group of state.wireGroup.children) {
    const floorOk =
      state.floorFilter === "all" || String(group.userData.storey) === state.floorFilter;
    const circuitOk = !state.hiddenCircuits.has(group.userData.circuitId);
    group.visible = layerOn && floorOk && circuitOk;
  }
  state.draftGroup.visible = layerOn;
}

function renderWiringPanel() {
  const select = document.getElementById("circuit-select");
  const current = select.value;
  select.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = state.wiring.circuits.length ? "Select a circuit" : "No circuits yet";
  select.appendChild(placeholder);
  for (const circuit of state.wiring.circuits) {
    const option = document.createElement("option");
    option.value = circuit.id;
    option.textContent = `${circuit.label} · ${circuit.breaker}`;
    select.appendChild(option);
  }
  if (current && [...select.options].some((option) => option.value === current)) select.value = current;
  else if (state.wiring.circuits[0]) select.value = state.wiring.circuits[0].id;

  const filters = document.getElementById("circuit-filters");
  filters.replaceChildren();
  for (const circuit of state.wiring.circuits) {
    const row = document.createElement("label");
    row.className = "wiring-filter";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = !state.hiddenCircuits.has(circuit.id);
    box.addEventListener("change", () => {
      if (box.checked) state.hiddenCircuits.delete(circuit.id);
      else state.hiddenCircuits.add(circuit.id);
      applyWireVisibility();
    });
    const swatch = document.createElement("span");
    swatch.className = "wiring-swatch";
    swatch.style.background = circuit.colour;
    const text = document.createElement("span");
    text.textContent = circuit.label;
    row.append(box, swatch, text);
    filters.appendChild(row);
  }

  const list = document.getElementById("wiring-runs");
  list.replaceChildren();
  const circuit = selectedCircuit();
  const runs = state.wiring.runs.filter((run) => !circuit || run.circuitId === circuit.id);
  for (const run of runs) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "wiring-run";
    btn.classList.toggle("is-active", run.id === state.selectedRunId);
    const name = document.createElement("span");
    const owner = state.wiring.circuits.find((item) => item.id === run.circuitId);
    name.textContent = `${owner?.label || "Circuit"} · ${run.routing}`;
    const length = document.createElement("strong");
    length.textContent = formatMetres(pathLength(run.waypoints || []));
    btn.append(name, length);
    btn.addEventListener("click", () => {
      state.selectedRunId = run.id;
      rebuildWires();
      renderWiringPanel();
    });
    list.appendChild(btn);
  }

  const body = document.querySelector("#wiring-schedule tbody");
  body.replaceChildren();
  for (const item of state.wiring.circuits) {
    const row = document.createElement("tr");
    for (const value of [
      item.label,
      item.cable,
      item.breaker,
      formatMetres(circuitMetres(state.wiring, item.id)),
    ]) {
      const cell = document.createElement("td");
      cell.textContent = value;
      row.appendChild(cell);
    }
    body.appendChild(row);
  }
  updateLiveLength();
}

function updateLiveLength() {
  const el = document.getElementById("wiring-live");
  if (!el) return;
  if (state.draftPoints.length) {
    const metres = pathLength(draftWaypoints());
    el.textContent = `This run · ${formatMetres(metres)} · ${state.draftPoints.length} points`;
    return;
  }
  const circuit = selectedCircuit();
  if (circuit) {
    el.textContent = `${circuit.label} · ${formatMetres(circuitMetres(state.wiring, circuit.id))} total`;
    return;
  }
  el.textContent = "No run in progress";
}

function setWiringStatus(message) {
  const el = document.getElementById("wiring-status");
  if (!el) return;
  el.hidden = !message;
  el.textContent = message || "";
}

async function loadWiring() {
  const data = await loadWiringDoc();
  state.wiring = {
    circuits: Array.isArray(data.circuits) ? data.circuits : [],
    runs: Array.isArray(data.runs) ? data.runs : [],
  };
  state.selectedRunId = null;
  state.wireUndo = [];
  rebuildWires();
  renderWiringPanel();
}

async function saveWiring() {
  const body = await saveWiringDoc(state.wiring);
  state.wiring = {
    circuits: body.circuits || state.wiring.circuits,
    runs: body.runs || state.wiring.runs,
  };
  renderWiringPanel();
  const demo = await isStaticDemo();
  setWiringStatus(
    demo
      ? `Saved ${state.wiring.circuits.length} circuits · ${state.wiring.runs.length} runs in this browser`
      : `Saved ${state.wiring.circuits.length} circuits · ${state.wiring.runs.length} runs`,
  );
}

function initTools() {
  for (const btn of document.querySelectorAll("#tool-rail [data-tool]")) {
    btn.addEventListener("click", () => setTool(btn.dataset.tool));
  }
  setTool("select");
}

function setTool(name) {
  const next = name || "select";
  state.tool = next;
  for (const btn of document.querySelectorAll("#tool-rail [data-tool]")) {
    const on = btn.dataset.tool === next;
    btn.classList.toggle("is-active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  }
  document.body.classList.remove("tool-select", "tool-pan", "tool-points", "tool-wire", "tool-inspect", "tool-ai");
  document.body.classList.add(`tool-${next}`);
  setPaletteOpen(next === "points");
  setWiringOpen(next === "wire");
  document.getElementById("inspect-panel").hidden = next !== "inspect";
  document.getElementById("ai-panel").hidden = next !== "ai";
  if (next === "wire") {
    if (selectedCircuit()) {
      state.routingArmed = true;
      setWiringStatus("Click or drag from one electrical point to another.");
    } else {
      setWiringStatus("Create or select a circuit first.");
    }
  } else {
    cancelDraft();
    cancelWireDrag();
  }
  if (next !== "points") state.placingId = next === "points" ? state.placingId : null;
  if (next === "ai") refreshAiStatus();
  syncControlsForTool();
}

function syncControlsForTool() {
  const panning = state.tool === "pan" || state.spacePan;
  controls.enabled = panning || (!state.wireDrag && !state.symbolDrag);
  if (state.tool === "pan" || state.spacePan) canvas.style.cursor = "grab";
  else if (state.tool === "points" || state.tool === "wire") canvas.style.cursor = "crosshair";
  else if (state.tool === "inspect") canvas.style.cursor = "pointer";
  else canvas.style.cursor = "";
}

function beginSymbolDrag(event, symbol) {
  if (event.button !== 0) return;
  state.symbolDrag = {
    id: symbol.id,
    startX: event.clientX,
    startY: event.clientY,
    active: false,
  };
}

function updateSymbolDrag(event) {
  const drag = state.symbolDrag;
  if (!drag) return;
  const dist = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
  if (!drag.active && dist < CLICK_SLOP) return;
  drag.active = true;
  const symbol = state.symbolsById.get(drag.id);
  const ghost = document.getElementById("drag-ghost");
  ghost.hidden = false;
  ghost.replaceChildren(
    symbolSvg(symbol),
    Object.assign(document.createElement("span"), { textContent: symbol?.name || "Symbol" })
  );
  ghost.style.left = `${event.clientX + 12}px`;
  ghost.style.top = `${event.clientY + 12}px`;
  const over = event.target === canvas || canvas.contains(event.target);
  document.body.classList.toggle("drop-target", over);
  document.body.classList.add("dragging-symbol");
  controls.enabled = false;
}

function finishSymbolDrag(event) {
  const drag = state.symbolDrag;
  if (!drag) return;
  const wasActive = drag.active;
  cancelSymbolDrag();
  if (!wasActive) return;
  const rect = canvas.getBoundingClientRect();
  const over =
    event.clientX >= rect.left &&
    event.clientX <= rect.right &&
    event.clientY >= rect.top &&
    event.clientY <= rect.bottom;
  if (!over) return;
  setTool("points");
  state.placingId = drag.id;
  setRayFromEvent(event);
  placeSymbolAtRay(drag.id);
}

function cancelSymbolDrag() {
  state.symbolDrag = null;
  const ghost = document.getElementById("drag-ghost");
  if (ghost) ghost.hidden = true;
  document.body.classList.remove("drop-target", "dragging-symbol");
  syncControlsForTool();
}

function markerFromEvent(event) {
  setRayFromEvent(event);
  const markerHits = raycaster.intersectObjects(state.markerGroup.children, true);
  if (!markerHits.length || !state.markersVisible) return null;
  return firstMarkerHit(markerHits);
}

function beginWireDrag(event) {
  if (!selectedCircuit()) return;
  if (state.draftPoints.length) return;
  const marker = markerFromEvent(event);
  if (!marker?.record?.position) return;
  state.routingArmed = true;
  state.wireDrag = {
    startId: marker.record.id,
    start: [...marker.record.position],
    moved: false,
  };
  state.draftPoints = [[...marker.record.position]];
  state.draftStartSymbolId = marker.record.id;
  state.draftEndSymbolId = null;
  controls.enabled = false;
  redrawDraft();
}

function updateWireDrag(event) {
  if (!state.wireDrag) return;
  state.wireDrag.moved = true;
  const marker = markerFromEvent(event);
  let point;
  if (marker?.record?.position) point = [...marker.record.position];
  else {
    const hits = raycaster.intersectObjects(visiblePlaceMeshes(), false);
    if (!hits.length) return;
    point = [hits[0].point.x, hits[0].point.y, hits[0].point.z];
  }
  state.draftPoints = [state.wireDrag.start, point];
  state.draftEndSymbolId = marker?.record?.id || null;
  redrawDraft();
  updateLiveLength();
}

function finishWireDrag(event) {
  const drag = state.wireDrag;
  if (!drag) return;
  const marker = markerFromEvent(event);
  state.wireDrag = null;
  syncControlsForTool();
  if (!drag.moved) {
    pickWiring(event);
    return;
  }
  if (marker?.record?.id && marker.record.id !== drag.startId) {
    state.draftPoints = [drag.start, [...marker.record.position]];
    state.draftStartSymbolId = drag.startId;
    state.draftEndSymbolId = marker.record.id;
    finishDraft();
    state.routingArmed = true;
    return;
  }
  cancelDraft();
  state.routingArmed = true;
  setWiringStatus("Drop the run on another electrical point.");
}

function cancelWireDrag() {
  if (!state.wireDrag) return;
  state.wireDrag = null;
  syncControlsForTool();
}

function inspectAtPointer() {
  const markerHits = raycaster.intersectObjects(state.markerGroup.children, true);
  if (markerHits.length && state.markersVisible) {
    const marker = firstMarkerHit(markerHits);
    if (marker) {
      selectMarker(marker);
      showInspectMarker(marker);
      return;
    }
  }
  const wireHits = raycaster.intersectObjects(state.wireGroup.children, true);
  if (wireHits.length) {
    let object = wireHits[0].object;
    while (object && !object.userData.runId) object = object.parent;
    const run = state.wiring.runs.find((item) => item.id === object?.userData.runId);
    if (run) {
      state.selectedRunId = run.id;
      rebuildWires();
      showInspectRun(run);
      return;
    }
  }
  document.getElementById("inspect-empty").hidden = false;
  document.getElementById("inspect-detail").hidden = true;
}

function showInspectMarker(marker) {
  document.getElementById("inspect-panel").hidden = false;
  document.getElementById("inspect-empty").hidden = true;
  document.getElementById("inspect-detail").hidden = false;
  document.getElementById("inspect-kind").textContent = "POINT";
  document.getElementById("inspect-name").textContent = marker.def.name;
  document.getElementById("inspect-id").textContent = marker.record.id;
  document.getElementById("inspect-ref").textContent =
    marker.def.standard?.kind === "convention" ? "convention" : marker.def.standard?.ref || "";
  document.getElementById("inspect-height").textContent =
    marker.def.placement?.heightNote || heightLabel(marker.def);
  const run = state.wiring.runs.find(
    (item) => item.startSymbolId === marker.record.id || item.endSymbolId === marker.record.id
  );
  document.getElementById("inspect-length").textContent = run
    ? `Connected run · ${formatMetres(pathLength(run.waypoints || []))}`
    : "No connected run";
}

function showInspectRun(run) {
  const circuit = state.wiring.circuits.find((item) => item.id === run.circuitId);
  document.getElementById("inspect-empty").hidden = true;
  document.getElementById("inspect-detail").hidden = false;
  document.getElementById("inspect-kind").textContent = "RUN";
  document.getElementById("inspect-name").textContent = circuit?.label || "Wire run";
  document.getElementById("inspect-id").textContent = run.id;
  document.getElementById("inspect-ref").textContent = `${run.routing} · ${circuit?.cable || ""}`;
  document.getElementById("inspect-height").textContent = circuit?.breaker || "";
  document.getElementById("inspect-length").textContent = formatMetres(pathLength(run.waypoints || []));
}

function initAi() {
  document.getElementById("ai-form").addEventListener("submit", (event) => {
    event.preventDefault();
    sendAiCommand().catch((err) => setAiStatus(String(err)));
  });
}

async function refreshAiStatus() {
  if (await isStaticDemo()) {
    setAiStatus("The assistant is not available in this demo.");
    return;
  }
  try {
    const status = await fetchJson("/api/ai/status");
    setAiStatus(status.available ? "Cursor CLI ready · ask mode" : "Cursor CLI is not available.");
  } catch (err) {
    setAiStatus(String(err));
  }
}

async function sendAiCommand() {
  const input = document.getElementById("ai-input");
  const message = input.value.trim();
  if (!message) return;
  if (await isStaticDemo()) {
    appendAiMessage("assistant", "The assistant is not available in this demo.");
    setAiStatus("The assistant is not available in this demo.");
    return;
  }
  appendAiMessage("user", message);
  input.value = "";
  const pending = document.getElementById("ai-pending");
  const send = document.getElementById("ai-send");
  pending.hidden = false;
  send.disabled = true;
  setAiStatus("");
  try {
    const response = await fetch("/api/ai/command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.ok === false) {
      throw new Error(body.error || body.reply || `AI command ${response.status}`);
    }
    appendAiMessage("assistant", body.reply || "Done.");
    renderAiActions(body.applied || body.actions || []);
    input.value = "";
    await loadPlacedSymbols();
    await loadWiring();
    setAiStatus(`Cursor CLI · ${body.durationMs ?? "—"} ms`);
  } catch (err) {
    appendAiMessage("assistant", String(err.message || err));
    setAiStatus(String(err.message || err));
  } finally {
    pending.hidden = true;
    send.disabled = false;
  }
}

function appendAiMessage(role, text) {
  const box = document.getElementById("ai-transcript");
  const item = document.createElement("p");
  item.className = `ai-msg ai-msg--${role}`;
  item.textContent = text;
  box.appendChild(item);
  box.scrollTop = box.scrollHeight;
}

function renderAiActions(actions) {
  const list = document.getElementById("ai-actions");
  list.replaceChildren();
  if (!actions.length) {
    list.hidden = true;
    return;
  }
  list.hidden = false;
  for (const action of actions) {
    const item = document.createElement("li");
    const type = action.type || action.action?.type || "action";
    item.textContent = action.ok === false ? `${type} · ${action.error || "rejected"}` : `${type} · applied`;
    list.appendChild(item);
  }
}

function setAiStatus(message) {
  const el = document.getElementById("ai-status");
  if (!el) return;
  el.hidden = !message;
  el.textContent = message || "";
}
