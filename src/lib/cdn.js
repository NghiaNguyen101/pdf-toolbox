// Every third-party library is loaded from the jsDelivr CDN the first time a tool
// needs it (and then cached by the browser). Versions are pinned so the app never
// changes underneath you. Your PDFs are never sent anywhere — only library code is
// downloaded.
//
// Trust: this code runs with access to the user's PDFs. Classic scripts carry an
// integrity fingerprint; ES modules can't, so the Content-Security-Policy in index.html
// limits the page to talking to jsDelivr and Google Fonts only. For sensitive
// documents, host these files yourself instead (same paths, change CDN below).

export const CDN = 'https://cdn.jsdelivr.net/npm';

export const V = {
  pdfjs: 'pdfjs-dist@6.5.438',
  pdfLib: 'pdf-lib@1.17.1',
  jszip: 'jszip@3.10.2',
  sortable: 'sortablejs@1.15.7',
  signaturePad: 'signature_pad@5.1.8',
  tesseract: 'tesseract.js@7.0.0',
  docxPreview: 'docx-preview@0.4.1',
  docx: 'docx@9.16.2',
  xlsx: 'xlsx@0.18.5',
  jspdf: 'jspdf@4.2.1',
  autotable: 'jspdf-autotable@5.0.9',
  html2canvas: 'html2canvas@1.4.1',
  pptxgen: 'pptxgenjs@4.0.1',
  pptxPreview: 'pptx-preview@1.0.7',
  diff: 'diff@9.0.0',
  qpdf: '@neslinesli93/qpdf-wasm@0.3.1',
};

/** jsDelivr's "+esm" endpoint turns any npm package into a browser ES module. */
const esm = (pkg) => import(/* @vite-ignore */ `${CDN}/${pkg}/+esm`);

const cache = new Map();
const once = (key, fn) => {
  if (!cache.has(key)) cache.set(key, fn().catch((e) => { cache.delete(key); throw cdnError(key, e); }));
  return cache.get(key);
};
function cdnError(key, e) {
  return new Error(`Couldn't load the "${key}" library from the CDN. Check your internet connection and try again.\n(${e.message})`);
}

/**
 * Loads a classic (non-module) script once. `integrity` is the file's SHA-384 fingerprint:
 * the browser refuses to run it if the CDN ever serves different bytes.
 */
function script(src, integrity) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.crossOrigin = 'anonymous';
    if (integrity) s.integrity = integrity;
    s.onload = resolve;
    s.onerror = () => reject(new Error('script failed to load'));
    document.head.append(s);
  });
}

export const PDFJS_BASE = `${CDN}/${V.pdfjs}`;

export const lib = {
  pdfjs: () => once('pdf.js', async () => {
    const pdfjs = await import(/* @vite-ignore */ `${PDFJS_BASE}/build/pdf.min.mjs`);
    if (location.protocol === 'file:' || location.origin === 'null') {
      // Opened straight from disk (file://): browsers won't start the background worker
      // there, so run pdf.js's worker code on the page instead (pdf.js picks it up from
      // this global). Same results, just less smooth on very large files.
      globalThis.pdfjsWorker = await import(/* @vite-ignore */ `${PDFJS_BASE}/build/pdf.worker.min.mjs`);
      return pdfjs;
    }
    // Browsers refuse to start a Worker straight from another origin, so start it
    // from a tiny same-origin blob that imports the CDN worker.
    const shim = `import "${PDFJS_BASE}/build/pdf.worker.min.mjs";`;
    pdfjs.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([shim], { type: 'text/javascript' }));
    return pdfjs;
  }),
  pdfLib: () => once('pdf-lib', () => esm(V.pdfLib)),
  jszip: () => once('jszip', () => esm(V.jszip).then((m) => m.default)),
  sortable: () => once('sortablejs', () => esm(V.sortable).then((m) => m.default)),
  signaturePad: () => once('signature_pad', () => esm(V.signaturePad).then((m) => m.default)),
  tesseract: () => once('tesseract.js', () => import(/* @vite-ignore */ `${CDN}/${V.tesseract}/dist/tesseract.esm.min.js`).then((m) => m.default ?? m)),
  docxPreview: () => once('docx-preview', () => esm(V.docxPreview)),
  docx: () => once('docx', () => esm(V.docx)),
  xlsx: () => once('xlsx', () => esm(V.xlsx)),
  jspdf: () => once('jspdf', () => esm(V.jspdf)),
  autotable: () => once('jspdf-autotable', () => esm(V.autotable)),
  html2canvas: () => once('html2canvas', () => esm(V.html2canvas).then((m) => m.default)),
  pptxgen: () => once('pptxgenjs', () => esm(V.pptxgen).then((m) => m.default)),
  // Its ES build doesn't resolve cleanly on jsDelivr, but the self-contained UMD build does.
  pptxPreview: () => once('pptx-preview', () => script(`${CDN}/${V.pptxPreview}/dist/pptx-preview.umd.js`, 'sha384-CwntHHT2FbwZXuCmbf6K93YaEB9xRVVLaqFJ7pdMykeQABb/3MA0sbt2lGbgi1Mr').then(() => window.pptxPreview)),
  diff: () => once('diff', () => esm(V.diff)),
  /** qpdf ships as a classic (non-module) Emscripten script that defines a global `Module` factory. */
  qpdf: () => once('qpdf', () => script(`${CDN}/${V.qpdf}/dist/qpdf.js`, 'sha384-viHHfnvZlwDzjAQCrTUX3UR1zDr3OW9ItyLOqwH2wTHYHXWK8NdKi5LFp++BT8NL').then(() => {
    if (typeof window.Module !== 'function') throw new Error('qpdf factory not found');
    return window.Module;
  })),
};

export const QPDF_WASM = `${CDN}/${V.qpdf}/dist/qpdf.wasm`;
