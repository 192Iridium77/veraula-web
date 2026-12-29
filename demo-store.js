const SYMBOLS_KEY = "veraula.demo.symbols";
const WIRING_KEY = "veraula.demo.wiring";

let modePromise;

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return res.json();
}

function readLocal(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeLocal(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

export function backendMode() {
  if (!modePromise) {
    if (globalThis.VERAULA_STATIC_DEMO) {
      modePromise = Promise.resolve("static");
    } else {
      modePromise = fetch("/api/scene")
        .then((res) => (res.ok ? "server" : "static"))
        .catch(() => "static");
    }
  }
  return modePromise;
}

export async function isStaticDemo() {
  return (await backendMode()) === "static";
}

export async function loadScene() {
  if ((await backendMode()) === "server") return fetchJson("/api/scene");
  return fetchJson("/data/scene.json");
}

export async function loadSymbols() {
  if ((await backendMode()) === "server") return fetchJson("/api/symbols");
  const local = readLocal(SYMBOLS_KEY);
  if (local) return local;
  return fetchJson("/data/symbols.json");
}

export async function saveSymbols(payload) {
  if ((await backendMode()) === "server") {
    const response = await fetch("/api/symbols", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error(`save symbols ${response.status}`);
    return;
  }
  writeLocal(SYMBOLS_KEY, payload);
}

export async function loadWiringDoc() {
  if ((await backendMode()) === "server") return fetchJson("/api/wiring");
  const local = readLocal(WIRING_KEY);
  if (local) return local;
  return fetchJson("/data/wiring.json");
}

export async function saveWiringDoc(doc) {
  if ((await backendMode()) === "server") {
    const response = await fetch("/api/wiring", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(doc),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `save wiring ${response.status}`);
    return body;
  }
  writeLocal(WIRING_KEY, doc);
  return doc;
}
