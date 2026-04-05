import * as pdfjsLib from "./libs/pdfjs/pdf.mjs";


const STORE_KEY = "side_reader_state";
const $ = (id) => document.getElementById(id);

const statusEl = $("status");
const viewer = $("viewer");

// Click/tap: izquierda = prev, derecha = next
viewer.addEventListener("click", async (e) => {
  // evita que click en controles/inputs dispare navegación
  if (e.target.closest("header")) return;

  const rect = viewer.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const isRight = x > rect.width / 2;

  await goByDirection(isRight ? "next" : "prev");
});

// Swipe: detecta horizontal
let touchStartX = 0;
let touchStartY = 0;

viewer.addEventListener("touchstart", (e) => {
  const t = e.touches?.[0];
  if (!t) return;
  touchStartX = t.clientX;
  touchStartY = t.clientY;
}, { passive: true });

viewer.addEventListener("touchend", async (e) => {
  const t = e.changedTouches?.[0];
  if (!t) return;

  const dx = t.clientX - touchStartX;
  const dy = t.clientY - touchStartY;

  // ignora si fue más vertical que horizontal
  if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy)) return;

  await goByDirection(dx < 0 ? "next" : "prev");
}, { passive: true });

async function goByDirection(dir) {
  if (currentMode === "pdf" && pdfDoc) {
    pdfPage = clampPdfPage(pdfPage + (dir === "next" ? 1 : -1));
    return renderPdfPage();
  }
  if (currentMode === "epub" && epubRendition) {
    return dir === "next" ? epubRendition.next() : epubRendition.prev();
  }
}

const btnTheme = $("btnTheme");

async function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  await saveState({ theme });
  btnTheme.textContent = theme === "dark" ? "☀️" : "🌙";

  if (currentMode === "epub" && epubRendition?.themes) {
    epubRendition.themes.select(theme);
  }
}

btnTheme.addEventListener("click", async () => {
  const cur = document.documentElement.dataset.theme || "light";
  await applyTheme(cur === "dark" ? "light" : "dark");
});

// Al iniciar
(async () => {
  const state = await loadState();
  const saved = state?.theme;
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)")?.matches;
  await applyTheme(saved || (prefersDark ? "dark" : "light"));
})();

const btnOpen = $("btnOpen");
const fileAny = $("fileAny");

const pdfControls = $("pdfControls");
const pdfPrev = $("pdfPrev");
const pdfNext = $("pdfNext");
const pdfPageInput = $("pdfPageInput");
const pdfPageTotal = $("pdfPageTotal");
const pdfZoomOut = $("pdfZoomOut");
const pdfZoomIn = $("pdfZoomIn");
const pdfFitWidth = $("pdfFitWidth");
const pdfZoomLabel = $("pdfZoomLabel");

const epubControls = $("epubControls");
const epubPrev = $("epubPrev");
const epubNext = $("epubNext");
const epubToc = $("epubToc");

function setStatus(msg) {
  statusEl.textContent = msg || "";
}

function showMode(mode) {
  // mode: "pdf" | "epub" | null
  pdfControls.hidden = mode !== "pdf";
  epubControls.hidden = mode !== "epub";
}


// -------------------- Estado --------------------
let currentMode = null;

// PDF state
let pdfDoc = null;
let pdfPage = 1;
let pdfScale = 1.2;
let pdfLastViewportWidth = null;

// EPUB state
let epubBook = null;
let epubRendition = null;
let epubCurrentCfi = null;


// -------------------- Persistencia --------------------
async function loadState() {
  const { [STORE_KEY]: state } = await chrome.storage.local.get(STORE_KEY);
  return state || null;
}

async function saveState(partial) {
  const state = (await loadState()) || {};
  const next = { ...state, ...partial };
  await chrome.storage.local.set({ [STORE_KEY]: next });
}

async function clearViewer() {
  viewer.innerHTML = "";
  pdfDoc = null;
  epubBook = null;
  epubRendition = null;
  epubCurrentCfi = null;
}

// -------------------- PDF --------------------
async function renderPdfPage() {
  if (!pdfDoc) return;

  setStatus(`Renderizando página ${pdfPage}...`);
  viewer.innerHTML = "";

  const pageObj = await pdfDoc.getPage(pdfPage);

  // Si usamos Fit Width, pdfScale ya se recalculó
  const viewport = pageObj.getViewport({ scale: pdfScale });

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");

  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);

  viewer.appendChild(canvas);

  await pageObj.render({ canvasContext: ctx, viewport }).promise;

  pdfPageInput.value = String(pdfPage);
  pdfPageTotal.textContent = `/ ${pdfDoc.numPages}`;
  pdfZoomLabel.textContent = `${Math.round(pdfScale * 100)}%`;

  setStatus(`PDF listo · página ${pdfPage}/${pdfDoc.numPages}`);

  await saveState({
    mode: "pdf",
    pdf: { page: pdfPage, scale: pdfScale }
  });
}

function clampPdfPage(p) {
  if (!pdfDoc) return 1;
  return Math.max(1, Math.min(pdfDoc.numPages, p));
}

function fitPdfWidth() {
  // Ajusta scale para que el ancho del PDF quepa en el panel
  // Aproximación: viewport con scale=1 y calculamos.
  // Luego: scale = availableWidth / pageWidthAtScale1
  if (!pdfDoc) return;

  // Queremos el width interno del viewer (menos padding)
  const availableWidth = viewer.clientWidth - 20; // padding aprox
  pdfDoc.getPage(pdfPage).then((pageObj) => {
    const vp1 = pageObj.getViewport({ scale: 1 });
    const nextScale = availableWidth / vp1.width;
    pdfScale = Math.max(0.5, Math.min(3.0, nextScale));
    renderPdfPage();
  });
}

async function openPdfFromFile(file) {
  await clearViewer();
  showMode("pdf");
  currentMode = "pdf";

  setStatus(`Cargando PDF: ${file.name}`);

  // Worker en extensión
  pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("libs/pdfjs/pdf.worker.mjs");

  const bytes = await file.arrayBuffer();
  pdfDoc = await pdfjsLib.getDocument({ data: bytes }).promise;

  // Restaura estado si existe
  const state = await loadState();
  if (state?.mode === "pdf" && state?.pdf) {
    pdfPage = clampPdfPage(Number(state.pdf.page || 1));
    pdfScale = Number(state.pdf.scale || 1.2);
  } else {
    pdfPage = 1;
    pdfScale = 1.2;
  }

  await renderPdfPage();
}

// -------------------- EPUB --------------------
async function openEpubFromFile(file) {
  await clearViewer();
  showMode("epub");
  currentMode = "epub";

  setStatus(`Cargando EPUB: ${file.name}`);

  // Host
  const host = document.createElement("div");
  host.className = "epubHost";
  viewer.innerHTML = "";
  viewer.appendChild(host);

  // ✅ Abrir como binary desde ArrayBuffer (robusto en extensiones)
  const bytes = await file.arrayBuffer();

  epubBook = ePub();
  await epubBook.open(bytes, "binary"); // <-- clave

  epubRendition = epubBook.renderTo(host, {
    width: "100%",
    height: "100%",
    spread: "none"
  });
  
  if (epubRendition?.themes) {
  epubRendition.themes.register("dark", { body: { background: "#0b0f14", color: "#e5e7eb" } });
  epubRendition.themes.register("light", { body: { background: "#ffffff", color: "#111827" } });

  const theme = document.documentElement.dataset.theme || "light";
  epubRendition.themes.select(theme);
}

  epubRendition.on("relocated", async (location) => {
    const startCfi = location?.start?.cfi || null;
    await saveState({ mode: "epub", epub: { cfi: startCfi } });

    // 🔥 Sync TOC: intenta mapear el href actual a un item del TOC
    const href = location?.start?.href || null; // depende versión, pero suele estar
    if (href) syncTocByHref(href);
});

  // TOC
  epubToc.innerHTML = `<option value="">Tabla de contenidos…</option>`;
  epubBook.loaded.navigation.then((nav) => {
    for (const item of nav.toc) {
      const opt = document.createElement("option");
      opt.value = item.href;
      opt.textContent = item.label;
      epubToc.appendChild(opt);
    }
  });

  // Restore CFI
  const state = await loadState();
  const cfi = state?.mode === "epub" ? state?.epub?.cfi : null;

  await epubRendition.display(cfi || undefined);

  epubRendition.on("relocated", async (location) => {
    const startCfi = location?.start?.cfi || null;
    await saveState({ mode: "epub", epub: { cfi: startCfi } });
  });

  setStatus("EPUB listo");
}

function normalizeHref(href) {
  // elimina fragmentos (#...) y normaliza
  return (href || "").split("#")[0];
}

function syncTocByHref(currentHref) {
  const cur = normalizeHref(currentHref);
  if (!cur) return;

  // Busca el match más cercano (exacto por archivo)
  const opts = Array.from(epubToc.options);
  const found = opts.find(o => normalizeHref(o.value) === cur);

  if (found && epubToc.value !== found.value) {
    epubToc.value = found.value;
  }
}

async function epubGo(href) {
  if (!epubRendition || !href) return;
  await epubRendition.display(href);
}

// -------------------- Eventos UI --------------------
btnOpen.addEventListener("click", () => fileAny.click());

fileAny.addEventListener("change", async () => {
  const f = fileAny.files?.[0];
  if (!f) return;

  const kind = await detectKind(f);
  if (kind === "pdf") return openPdfFromFile(f);
  if (kind === "epub") return openEpubFromFile(f);

  setStatus("Archivo no soportado. Usa PDF o EPUB.");
});

async function detectKind(file) {
  const name = (file.name || "").toLowerCase();
  const type = (file.type || "").toLowerCase();

  // 1) Por MIME / extensión
  if (type.includes("pdf") || name.endsWith(".pdf")) return "pdf";
  if (type.includes("epub") || name.endsWith(".epub")) return "epub";

  // 2) Por firma (magic bytes)
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());

  // PDF: "%PDF"
  if (head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46) return "pdf";

  // ZIP (EPUB es ZIP): "PK"
  if (head[0] === 0x50 && head[1] === 0x4b) return "epub";

  return null;
}

// PDF controls
pdfPrev.addEventListener("click", () => {
  if (!pdfDoc) return;
  pdfPage = clampPdfPage(pdfPage - 1);
  renderPdfPage();
});
pdfNext.addEventListener("click", () => {
  if (!pdfDoc) return;
  pdfPage = clampPdfPage(pdfPage + 1);
  renderPdfPage();
});

pdfPageInput.addEventListener("change", () => {
  if (!pdfDoc) return;
  const p = Number(pdfPageInput.value || "1");
  pdfPage = clampPdfPage(p);
  renderPdfPage();
});

pdfZoomOut.addEventListener("click", () => {
  if (!pdfDoc) return;
  pdfScale = Math.max(0.5, pdfScale - 0.1);
  renderPdfPage();
});
pdfZoomIn.addEventListener("click", () => {
  if (!pdfDoc) return;
  pdfScale = Math.min(3.0, pdfScale + 0.1);
  renderPdfPage();
});
pdfFitWidth.addEventListener("click", () => {
  if (!pdfDoc) return;
  fitPdfWidth();
});

// EPUB controls
epubPrev.addEventListener("click", async () => {
  if (!epubRendition) return;
  await epubRendition.prev();
});
epubNext.addEventListener("click", async () => {
  if (!epubRendition) return;
  await epubRendition.next();
});
epubToc.addEventListener("change", async () => {
  await epubGo(epubToc.value);
});

// Re-ajustar Fit si cambia el tamaño del panel (opcional simple)
window.addEventListener("resize", () => {
  if (currentMode === "pdf" && pdfDoc && pdfLastViewportWidth !== viewer.clientWidth) {
    pdfLastViewportWidth = viewer.clientWidth;
    // no auto-fit por defecto; si quieres auto-fit, descomenta:
    // fitPdfWidth();
  }
});

// Arranque: mostrar UI vacía
showMode(null);
setStatus("Elige PDF o EPUB");
