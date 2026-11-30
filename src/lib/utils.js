// Shared helpers used by every tool. Libraries come from the CDN (see cdn.js) and are
// loaded lazily, so each one downloads only when a tool needs it.
import { lib, PDFJS_BASE, QPDF_WASM } from './cdn.js';

/** pdf.js (rendering, text extraction). */
export const getPdfjs = lib.pdfjs;
/** pdf-lib (creating and editing PDFs). */
export const getPdfLib = lib.pdfLib;

/** Opens a PDF with pdf.js. Throws an error with code 'PASSWORD' when one is needed. */
export async function openPdfjs(bytes, password) {
  const pdfjs = await getPdfjs();
  const task = pdfjs.getDocument({
    data: bytes.slice(0), // pdf.js takes ownership of the buffer, so give it a copy
    password,
    cMapUrl: `${PDFJS_BASE}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${PDFJS_BASE}/standard_fonts/`,
    wasmUrl: `${PDFJS_BASE}/wasm/`,
    iccUrl: `${PDFJS_BASE}/iccs/`,
    isEvalSupported: false,
  });
  try {
    const doc = await task.promise;
    // newer pdf.js versions only have destroy() on the loading task
    if (typeof doc.destroy !== 'function') doc.destroy = () => task.destroy();
    return doc;
  } catch (e) {
    if (e?.name === 'PasswordException') {
      const err = new Error(e.code === 2 ? 'Incorrect password.' : 'This PDF is password protected.');
      err.code = 'PASSWORD';
      throw err;
    }
    throw e;
  }
}

/** Loads a PDF with pdf-lib, with a clear message for encrypted files. */
export async function openPdfLib(bytes, opts = {}) {
  const { PDFDocument } = await getPdfLib();
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false, ...opts });
  } catch (e) {
    if (/encrypted/i.test(e.message)) {
      throw new Error('This PDF is encrypted. Remove the password first with the "Unlock PDF" tool.');
    }
    throw e;
  }
}

/** Renders a pdf.js page into a new canvas at the given scale (1 = 72 dpi). */
export async function renderPage(page, scale = 1, { background = 'white' } = {}) {
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  return { canvas, viewport };
}

export const readBytes = async (file) => new Uint8Array(await file.arrayBuffer());

export function canvasToBlob(canvas, type = 'image/png', quality) {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode image (it may be too large).'))), type, quality),
  );
}

export const pdfBlob = (bytes) => new Blob([bytes], { type: 'application/pdf' });

/** "report.pdf" -> "report-merged.pdf" */
export function rename(name, suffix, ext) {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const e = ext ?? (dot > 0 ? name.slice(dot + 1) : '');
  return `${stem}${suffix}${e ? '.' + e : ''}`;
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 ** 2).toFixed(2)} MB`;
}

/**
 * Parses "1-3, 5, 8-" into groups of 0-based page indexes.
 * Returns an array of ranges (each an array of indexes) so callers can either
 * flatten it or treat each range separately (for splitting).
 */
export function parseRanges(text, pageCount) {
  const src = String(text ?? '').trim();
  if (!src || /^all$/i.test(src)) return [Array.from({ length: pageCount }, (_, i) => i)];
  const groups = [];
  for (const part of src.split(/[,;\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d*)\s*-\s*(\d*)$/);
    let a, b;
    if (m) {
      a = m[1] ? +m[1] : 1;
      b = m[2] ? +m[2] : pageCount;
    } else if (/^\d+$/.test(part)) {
      a = b = +part;
    } else {
      throw new Error(`"${part}" is not a valid page or range. Use something like 1-3, 5, 8-`);
    }
    if (a < 1 || b < 1 || a > pageCount || b > pageCount) {
      throw new Error(`Page ${Math.max(a, b)} doesn't exist — this PDF has ${pageCount} page${pageCount === 1 ? '' : 's'}.`);
    }
    const g = [];
    if (a <= b) for (let i = a; i <= b; i++) g.push(i - 1);
    else for (let i = a; i >= b; i--) g.push(i - 1);
    groups.push(g);
  }
  return groups;
}
export const parsePages = (text, n) => [...new Set(parseRanges(text, n).flat())];

/** Zips several output files into one. */
export async function zipOutputs(outputs, name = 'files.zip') {
  const JSZip = await lib.jszip();
  const zip = new JSZip();
  const used = new Set();
  for (const o of outputs) {
    let n = o.name, i = 2;
    while (used.has(n)) n = rename(o.name, `-${i++}`);
    used.add(n);
    zip.file(n, o.blob);
  }
  return { name, blob: await zip.generateAsync({ type: 'blob' }) };
}

export function download({ name, blob }) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export { h } from './dom.js';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Lets the browser repaint between heavy steps so progress updates show. */
export const tick = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

export function fileToImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Can't read image "${file.name}". Supported: JPG, PNG, WEBP, GIF, BMP.`));
    img.src = url;
  });
}

/** Hex colour "#ff0000" -> pdf-lib rgb() */
export async function hexToRgb(hex) {
  const { rgb } = await getPdfLib();
  const v = hex.replace('#', '');
  const n = parseInt(v.length === 3 ? v.split('').map((c) => c + c).join('') : v, 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/**
 * Draws text onto a pdf-lib page. Uses real (selectable) Helvetica text when the
 * characters fit the built-in font; otherwise (Vietnamese, Chinese, emoji…) renders
 * the text to an image so any language still works.
 * (x, y) is the bottom-left of the text box in PDF points, before rotation
 * (or the first baseline's start when `baseline` is true).
 */
export async function drawTextSmart(pdfDoc, page, text, { x, y, size, color = '#000000', opacity = 1, rotate = 0, bold = false, font: fontCache, baseline = false }) {
  const { StandardFonts, degrees } = await getPdfLib();
  const fontName = bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica;
  const font = fontCache?.[fontName] ?? (await pdfDoc.embedFont(fontName));
  if (fontCache) fontCache[fontName] = font;
  const lines = String(text).split('\n');
  let encodable = true;
  try { lines.forEach((l) => font.encodeText(l)); } catch { encodable = false; }

  const lineH = size * 1.15;
  if (encodable) {
    const rgbColor = await hexToRgb(color);
    const rad = (rotate * Math.PI) / 180;
    lines.forEach((line, i) => {
      // lines stack downward from the top of the box; offset along the rotated "down" axis
      const fromBottom = (lines.length - 1 - i) * lineH + (baseline ? 0 : size * 0.22);
      page.drawText(line, {
        x: x - Math.sin(rad) * fromBottom,
        y: y + Math.cos(rad) * fromBottom,
        size, font, color: rgbColor, opacity, rotate: degrees(rotate),
      });
    });
    return;
  }
  // Fallback: render with the browser's fonts at 4x for sharpness, embed as PNG
  // (cached, so a tiled watermark embeds the picture only once).
  const scale = 4;
  const key = `img:${bold}:${size}:${color}:${text}`;
  let cached = fontCache?.[key];
  if (!cached) {
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d');
    const fontCss = `${bold ? 'bold ' : ''}${size * scale}px Helvetica, Arial, "Noto Sans", sans-serif`;
    ctx.font = fontCss;
    const w = Math.max(...lines.map((l) => ctx.measureText(l).width), 1);
    c.width = Math.ceil(w + 4);
    c.height = Math.ceil(lines.length * lineH * scale + size * scale * 0.3);
    ctx.font = fontCss;
    ctx.fillStyle = color;
    ctx.textBaseline = 'top';
    lines.forEach((l, i) => ctx.fillText(l, 2, i * lineH * scale + size * scale * 0.05));
    cached = { png: await pdfDoc.embedPng(await (await canvasToBlob(c)).arrayBuffer()), w: c.width / scale, h: c.height / scale };
    if (fontCache) fontCache[key] = cached;
  }
  if (baseline) { // the image box extends below the baseline by roughly the descent
    const rad = (rotate * Math.PI) / 180, d = size * 0.25;
    x += Math.sin(rad) * d; y -= Math.cos(rad) * d;
  }
  page.drawImage(cached.png, { x, y, width: cached.w, height: cached.h, opacity, rotate: degrees(rotate) });
}

/** Width of text in points (approximate for non-Latin text). */
export async function measureText(pdfDoc, text, size, bold = false) {
  const { StandardFonts } = await getPdfLib();
  const font = await pdfDoc.embedFont(bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica);
  const lines = String(text).split('\n');
  try {
    return Math.max(...lines.map((l) => font.widthOfTextAtSize(l, size)));
  } catch {
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = `${bold ? 'bold ' : ''}${size}px Helvetica, Arial, sans-serif`;
    return Math.max(...lines.map((l) => ctx.measureText(l).width));
  }
}

/** Runs qpdf (WebAssembly) with the given args on an input PDF; returns output bytes. */
export async function runQpdf(inputBytes, argsBuilder) {
  const createModule = await lib.qpdf();
  const errors = [];
  // A fresh module per run keeps the virtual file system clean.
  const qpdf = await createModule({
    locateFile: () => QPDF_WASM,
    noInitialRun: true,
    print: () => {},
    printErr: (t) => errors.push(t),
  });
  qpdf.FS.writeFile('/in.pdf', inputBytes);
  let code;
  try {
    code = qpdf.callMain(argsBuilder('/in.pdf', '/out.pdf'));
  } catch (e) {
    code = e?.status ?? 2;
  }
  // qpdf exit codes: 0 ok, 3 = ok with warnings, 2 = error
  let out;
  try { out = qpdf.FS.readFile('/out.pdf'); } catch { out = null; }
  if (!out || code === 2) {
    const msg = errors.join('\n');
    const err = new Error(/invalid password/i.test(msg) ? 'Incorrect password.' : msg || 'qpdf failed to process this file.');
    if (/invalid password/i.test(msg)) err.code = 'PASSWORD';
    throw err;
  }
  return { bytes: out, warnings: errors };
}

/**
 * Maps a box drawn on a pdf.js viewport (CSS px, top-left origin, page shown upright)
 * to pdf-lib drawing params in the page's own coordinates. Handles rotated pages
 * and pages whose crop box doesn't start at 0,0.
 */
export function viewRectToPdf(viewport, x, y, w, hgt) {
  const [px, py] = viewport.convertToPdfPoint(x, y + hgt); // visual bottom-left corner
  return { x: px, y: py, width: w / viewport.scale, height: hgt / viewport.scale, rotate: viewport.rotation % 360 };
}

/**
 * Lets tools work in "visual" page space (what the reader sees: upright, origin at the
 * bottom-left, in points) even when the page has a /Rotate or an offset crop box.
 */
export function visualSpace(page) {
  const box = page.getCropBox();
  const r = ((page.getRotation().angle % 360) + 360) % 360;
  const { x: x0, y: y0, width: W, height: H } = box;
  const swap = r === 90 || r === 270;
  return {
    width: swap ? H : W,
    height: swap ? W : H,
    rotation: r,
    /** visual (vx, vy) -> page coordinates */
    toPage(vx, vy) {
      switch (r) {
        case 90: return { x: x0 + W - vy, y: y0 + vx };
        case 180: return { x: x0 + W - vx, y: y0 + H - vy };
        case 270: return { x: x0 + vy, y: y0 + H - vx };
        default: return { x: x0 + vx, y: y0 + vy };
      }
    },
  };
}
