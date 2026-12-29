export function symbolSvg(symbol, className) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 48 48");
  svg.setAttribute("aria-hidden", "true");
  if (className) svg.setAttribute("class", className);
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "#3f3b36");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `/icons.svg#${symbol.icon}`);
  svg.appendChild(use);
  return svg;
}

export function standardLabel(symbol) {
  if (!symbol?.standard) return "";
  if (symbol.standard.kind === "convention") return "convention";
  return symbol.standard.ref;
}

export function heightLabel(symbol) {
  const place = symbol?.placement || {};
  if (place.heightMm == null) return place.heightNote || "As scheduled";
  return `${place.heightMm} mm AFFL`;
}

export async function loadLibrary() {
  const response = await fetch("/symbol-library.json");
  if (!response.ok) throw new Error(`symbol library ${response.status}`);
  return response.json();
}

export function symbolMap(library) {
  return new Map((library.symbols || []).map((symbol) => [symbol.id, symbol]));
}
