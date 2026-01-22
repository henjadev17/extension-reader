import * as pdfjsLib from "./libs/pdfjs/pdf.mjs";

const $ = (id) => document.getElementById(id);

const statusEl = $("status");
const viewer = $("viewer");

const btnOpenPdf = $("btnOpenPdf");
const btnOpenEpub = $("btnOpenEpub");
const filePdf = $("filePdf");
const fileEpub = $("fileEpub");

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

const STORE_KEY = "side_reader_state";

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

async function epubGo(href) {
  if (!epubRendition || !href) return;
  await epubRendition.display(href);
}

// -------------------- Eventos UI --------------------
btnOpenPdf.addEventListener("click", () => filePdf.click());
btnOpenEpub.addEventListener("click", () => fileEpub.click());

filePdf.addEventListener("change", async () => {
  const f = filePdf.files?.[0];
  if (!f) return;
  await openPdfFromFile(f);
});

fileEpub.addEventListener("change", async () => {
  const f = fileEpub.files?.[0];
  if (!f) return;
  await openEpubFromFile(f);
});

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
