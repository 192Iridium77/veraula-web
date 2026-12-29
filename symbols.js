import { heightLabel, loadLibrary, standardLabel, symbolSvg } from "./symbol-render.js";

const body = document.getElementById("sheet-body");
const count = document.getElementById("symbol-count");

document.getElementById("print-sheet").addEventListener("click", () => window.print());

loadLibrary()
  .then(render)
  .catch((err) => {
    body.textContent = String(err);
  });

function render(library) {
  const symbols = library.symbols || [];
  count.textContent = `${symbols.length} marks`;
  body.replaceChildren();

  for (const category of library.categories || []) {
    const section = document.createElement("section");
    section.className = "category";
    section.id = category.id;

    const head = document.createElement("div");
    head.className = "category-head";
    const index = document.createElement("span");
    index.className = "category-index";
    index.textContent = category.index;
    const title = document.createElement("h2");
    title.textContent = category.name;
    head.append(index, title);

    const grid = document.createElement("div");
    grid.className = "symbol-grid";
    for (const symbol of symbols.filter((item) => item.category === category.id)) {
      grid.appendChild(card(symbol));
    }

    section.append(head, grid);
    body.appendChild(section);
  }
}

function card(symbol) {
  const article = document.createElement("article");
  article.className = "symbol-card";
  article.id = symbol.id;

  const preview = document.createElement("div");
  preview.className = "symbol-preview";
  preview.appendChild(symbolSvg(symbol));

  const copy = document.createElement("div");
  const name = document.createElement("h3");
  name.textContent = symbol.name;
  const id = document.createElement("p");
  id.className = "symbol-id";
  id.textContent = symbol.id;

  const ref = document.createElement("p");
  ref.className = "symbol-ref";
  if (symbol.standard?.kind === "convention") {
    ref.classList.add("is-convention");
    ref.textContent = "convention";
  } else {
    ref.textContent = standardLabel(symbol);
  }

  const designation = document.createElement("p");
  designation.className = "symbol-copy";
  designation.textContent = symbol.standard?.designation || "";

  const place = document.createElement("p");
  place.className = "symbol-place";
  place.textContent = symbol.placement?.circuit || heightLabel(symbol);

  const note = document.createElement("p");
  note.className = "symbol-copy";
  note.textContent = symbol.placement?.heightNote || heightLabel(symbol);

  copy.append(name, id, ref, designation, place, note);
  article.append(preview, copy);
  return article;
}
