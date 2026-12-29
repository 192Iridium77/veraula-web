export const CIRCUIT_TYPES = [
  { id: "power", label: "Power", cable: "2.5mm2 TPS", breaker: "16A", colour: "#8a6d4f" },
  { id: "lighting", label: "Lighting", cable: "1.5mm2 TPS", breaker: "10A", colour: "#c86d51" },
  { id: "dedicated", label: "Dedicated", cable: "4mm2 TPS", breaker: "20A", colour: "#6a6258" },
  { id: "safety", label: "Safety", cable: "smoke/comms", breaker: "10A", colour: "#6d7a62" },
];

export const BREAKERS = ["10A", "16A", "20A", "32A"];

export function typeSpec(type) {
  return CIRCUIT_TYPES.find((item) => item.id === type) || CIRCUIT_TYPES[0];
}

export function emptyWiring() {
  return { circuits: [], runs: [] };
}

export function pathLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += distance(points[i - 1], points[i]);
  }
  return total;
}

export function distance(a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  return Math.hypot(dx, dy, dz);
}

export function nearlySame(a, b, eps = 1e-4) {
  return distance(a, b) <= eps;
}

export function ceilingForPoint(z, storeys) {
  if (!storeys?.length) return z + 2.4;
  let best = storeys[0];
  let bestDist = Infinity;
  for (const storey of storeys) {
    const mid = (storey.floor_z + storey.ceiling_z) / 2;
    const dist = Math.abs(z - mid);
    if (dist < bestDist) {
      best = storey;
      bestDist = dist;
    }
  }
  return best.ceiling_z - 0.04;
}

export function manhattanBetween(a, b, ceilingZ) {
  const start = [...a];
  const end = [...b];
  const rise = [start[0], start[1], ceilingZ];
  const alongX = [end[0], start[1], ceilingZ];
  const alongY = [end[0], end[1], ceilingZ];
  const drop = [end[0], end[1], end[2]];
  const path = [start];
  for (const point of [rise, alongX, alongY, drop]) {
    if (!nearlySame(path[path.length - 1], point)) path.push(point);
  }
  return path;
}

export function expandRoute(points, routing, storeys) {
  if (!points.length) return [];
  if (routing !== "manhattan" || points.length === 1) {
    return points.map((point) => [...point]);
  }
  const ceilingZ = ceilingForPoint(points[0][2], storeys);
  const out = [[...points[0]]];
  for (let i = 1; i < points.length; i += 1) {
    const segment = manhattanBetween(out[out.length - 1], points[i], ceilingZ);
    for (let j = 1; j < segment.length; j += 1) out.push(segment[j]);
  }
  return out;
}

export function circuitMetres(doc, circuitId) {
  return (doc.runs || [])
    .filter((run) => run.circuitId === circuitId)
    .reduce((sum, run) => sum + pathLength(run.waypoints || []), 0);
}

export function formatMetres(value) {
  return `${value.toFixed(2)} m`;
}

export function newId(prefix) {
  const raw = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  return `${prefix}-${raw}`;
}
