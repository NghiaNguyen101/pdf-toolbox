// Conversions to and from PDF.
import { lib } from '../lib/cdn.js';
import {
  getPdfLib, getPdfjs, openPdfjs, readBytes, renderPage, canvasToBlob, pdfBlob, rename, parsePages,
  fileToImage, h, tick,
} from '../lib/utils.js';

const PDF = { accept: '.pdf,application/pdf', acceptLabel: 'PDF' };
const PAGE_SIZES = { a4: [595.28, 841.89], letter: [612, 792], legal: [612, 1008] };

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

/**
 * Groups a page's text into visual lines (top to bottom) with cells/words.
 * Coordinates are in PDF points, origin top-left of the page as displayed.
 */
export async function extractLines(page, { fonts = false } = {}) {
  const pdfjs = await getPdfjs();
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  // Real font names (for bold detection) are only known after the page's fonts load,
  // which means parsing the whole page; only PDF -> Word needs it.
  let fontNames = {};
  if (fonts) try {
    await page.getOperatorList();
    for (const it of content.items) {
      if (it.fontName && !(it.fontName in fontNames)) {
        try { fontNames[it.fontName] = page.commonObjs.get(it.fontName)?.name ?? ''; } catch { fontNames[it.fontName] = ''; }
      }
    }
  } catch { fontNames = {}; }

  const items = [];
  for (const it of content.items) {
    if (!('str' in it) || !it.str.trim()) continue;
    const t = pdfjs.Util.transform(viewport.transform, it.transform);
    const size = Math.hypot(t[2], t[3]) || Math.abs(it.height) || 10;
    const fname = fontNames[it.fontName] ?? '';
    items.push({
      str: it.str, x: t[4], y: t[5], w: it.width * (viewport.scale ?? 1), size,
      bold: /bold|black|heavy|semibold/i.test(fname), italic: /italic|oblique/i.test(fname),
    });
  }
  items.sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const it of items) {
    const line = lines.find((l) => Math.abs(l.y - it.y) < Math.max(2, Math.min(l.size, it.size) * 0.45));
    if (line) { line.items.push(it); line.size = Math.max(line.size, it.size); }
    else lines.push({ y: it.y, size: it.size, items: [it] });
  }
  for (const l of lines) {
    l.items.sort((a, b) => a.x - b.x);
    l.x = l.items[0].x;
    // Join pieces into words/cells; a big horizontal gap starts a new cell.
    l.cells = [];
    let cur = null;
    for (const it of l.items) {
      const gap = cur ? it.x - (cur.x + cur.w) : 0;
      if (cur && gap < it.size * 1.2) {
        const space = gap > it.size * 0.15 && !/\s$/.test(cur.str) && !/^\s/.test(it.str) ? ' ' : '';
        cur.str += space + it.str;
        cur.w = it.x + it.w - cur.x;
        cur.bold = cur.bold && it.bold;
      } else {
        cur = { ...it };
        l.cells.push(cur);
      }
    }
    l.text = l.cells.map((c) => c.str).join('    ');
  }
  lines.sort((a, b) => a.y - b.y);
  return { lines, width: viewport.width, height: viewport.height };
}

/** Slices a tall canvas into pages of a new PDF (used for Word/HTML/slides rendering). */
async function addCanvasAsPages(pdfDoc, canvas, { pageW, pageH, margin = 0, quality = 0.85 }) {
  const innerW = pageW - margin * 2;
  const innerH = pageH - margin * 2;
  const pxPerPt = canvas.width / innerW;
  const sliceH = Math.floor(innerH * pxPerPt);
  for (let y = 0; y < canvas.height; y += sliceH) {
    const h2 = Math.min(sliceH, canvas.height - y);
    if (h2 < 4 && y > 0) break; // ignore a sliver at the end
    const c = document.createElement('canvas');
    c.width = canvas.width; c.height = h2;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(canvas, 0, y, canvas.width, h2, 0, 0, canvas.width, h2);
    const img = await pdfDoc.embedJpg(await (await canvasToBlob(c, 'image/jpeg', quality)).arrayBuffer());
    const page = pdfDoc.addPage([pageW, pageH]);
    page.drawImage(img, { x: margin, y: pageH - margin - h2 / pxPerPt, width: innerW, height: h2 / pxPerPt });
  }
}

/** A hidden, real-size area in the page where documents are laid out before capture. */
function makeStage(widthPx) {
  const stage = h('div', { class: 'render-stage', style: { width: widthPx ? `${widthPx}px` : 'auto' } });
  document.body.append(stage);
  return stage;
}

async function capture(el, scale = 2) {
  const html2canvas = await lib.html2canvas();
  return html2canvas(el, { scale, backgroundColor: '#ffffff', useCORS: true, logging: false });
}

/* ------------------------------------------------------------------ */
/* Images <-> PDF                                                      */
/* ------------------------------------------------------------------ */

/** EXIF orientation of a JPEG (1 = upright, 0 = none found). */
function jpegOrientation(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 0;
  let i = 2;
  while (i + 4 < b.length) {
    if (b[i] !== 0xff) return 0;
    const marker = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
    if (marker === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66) { // "Exif"
      const t = i + 10, le = b[t] === 0x49;
      const u16 = (o) => (le ? b[t + o] | (b[t + o + 1] << 8) : (b[t + o] << 8) | b[t + o + 1]);
      const u32 = (o) => (le ? u16(o) | (u16(o + 2) << 16) : (u16(o) << 16) | u16(o + 2));
      const ifd = u32(4), n = u16(ifd);
      for (let k = 0; k < n; k++) {
        const e = ifd + 2 + k * 12;
        if (u16(e) === 0x0112) return u16(e + 8);
      }
      return 0;
    }
    if (marker === 0xda) return 0; // image data starts: no EXIF
    i += 2 + len;
  }
  return 0;
}

export const imagesToPdf = {
  id: 'jpg-to-pdf', cat: 'convert-to', icon: 'JPG→\nPDF', title: 'JPG to PDF',
  desc: 'Turn JPG, PNG, WEBP or GIF images into a PDF.', keywords: 'image png photo picture convert',
  accept: 'image/*,.jpg,.jpeg,.png,.webp,.gif,.bmp', acceptLabel: 'image', multiple: true, action: 'Convert to PDF',
  options: [
    { id: 'size', label: 'Page size', type: 'seg', default: 'fit', choices: [
      { value: 'fit', label: 'Same as image' }, { value: 'a4', label: 'A4' }, { value: 'letter', label: 'Letter' }] },
    { id: 'orient', label: 'Orientation', type: 'seg', default: 'auto', showIf: (o) => o.size !== 'fit', choices: [
      { value: 'auto', label: 'Auto' }, { value: 'portrait', label: 'Portrait' }, { value: 'landscape', label: 'Landscape' }] },
    { id: 'margin', label: 'Margin', type: 'seg', default: 0, choices: [
      { value: 0, label: 'None' }, { value: 18, label: 'Small' }, { value: 40, label: 'Big' }] },
    { id: 'separate', label: 'One PDF per image', type: 'checkbox', default: false },
  ],
  async run(files, o, { progress }) {
    const { PDFDocument } = await getPdfLib();
    const outputs = [];
    let doc = await PDFDocument.create();
    for (const [i, f] of files.entries()) {
      await progress(`Adding ${f.name}…`, i / files.length);
      const img = await fileToImage(f); // browser applies EXIF rotation for us
      URL.revokeObjectURL(img.src);
      // Embed the original file untouched when we can (no quality loss, much faster);
      // re-encode only rotated phone photos and formats PDF can't hold (WEBP, GIF, BMP).
      const raw = await readBytes(f);
      let emb = null;
      try {
        if (f.type === 'image/jpeg' && jpegOrientation(raw) <= 1) emb = await doc.embedJpg(raw);
        else if (f.type === 'image/png') emb = await doc.embedPng(raw);
      } catch { emb = null; }
      if (!emb) {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const cx = c.getContext('2d');
        const isPng = /png|gif|webp/i.test(f.type);
        if (!isPng) { cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height); }
        cx.drawImage(img, 0, 0);
        const bytes = await (await canvasToBlob(c, isPng ? 'image/png' : 'image/jpeg', 0.92)).arrayBuffer();
        emb = isPng ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
        c.width = c.height = 0;
      }
      const iw = img.naturalWidth * 0.75, ih = img.naturalHeight * 0.75; // px at 96dpi -> pt
      const m = +o.margin;
      let pw, ph;
      if (o.size === 'fit') { pw = iw + m * 2; ph = ih + m * 2; }
      else {
        [pw, ph] = PAGE_SIZES[o.size];
        const landscape = o.orient === 'landscape' || (o.orient === 'auto' && iw > ih);
        if (landscape) [pw, ph] = [ph, pw];
      }
      const s = Math.min((pw - m * 2) / iw, (ph - m * 2) / ih, o.size === 'fit' ? 1 : Infinity);
      const page = doc.addPage([pw, ph]);
      page.drawImage(emb, { x: (pw - iw * s) / 2, y: (ph - ih * s) / 2, width: iw * s, height: ih * s });
      if (o.separate) {
        outputs.push({ name: rename(f.name, '', 'pdf'), blob: pdfBlob(await doc.save()) });
        doc = await PDFDocument.create();
      }
    }
    if (!o.separate) outputs.push({ name: files.length === 1 ? rename(files[0].name, '', 'pdf') : 'images.pdf', blob: pdfBlob(await doc.save()) });
    return outputs;
  },
};

export const pdfToImages = {
  id: 'pdf-to-jpg', cat: 'convert-from', icon: 'PDF→\nJPG', title: 'PDF to JPG',
  desc: 'Save each page as a JPG or PNG image.', keywords: 'image png picture export', ...PDF, action: 'Convert to images',
  options: [
    { id: 'format', label: 'Format', type: 'seg', default: 'jpg', choices: [{ value: 'jpg', label: 'JPG' }, { value: 'png', label: 'PNG' }] },
    { id: 'dpi', label: 'Resolution', type: 'seg', default: 150, choices: [
      { value: 72, label: '72 dpi' }, { value: 150, label: '150 dpi' }, { value: 300, label: '300 dpi' }] },
    { id: 'quality', label: 'JPG quality', type: 'range', default: 0.9, min: 0.5, max: 1, step: 0.05, format: (v) => `${Math.round(v * 100)}%`, showIf: (o) => o.format === 'jpg' },
    { id: 'pages', label: 'Pages', type: 'text', default: 'all' },
  ],
  async run([file], o, { progress }) {
    const doc = await openPdfjs(await readBytes(file));
    const idx = parsePages(o.pages, doc.numPages);
    const outputs = [];
    for (const [k, i] of idx.entries()) {
      await progress(`Rendering page ${i + 1}…`, k / idx.length);
      const { canvas } = await renderPage(await doc.getPage(i + 1), o.dpi / 72);
      const type = o.format === 'png' ? 'image/png' : 'image/jpeg';
      outputs.push({ name: rename(file.name, `-page-${String(i + 1).padStart(3, '0')}`, o.format), blob: await canvasToBlob(canvas, type, o.quality) });
      canvas.width = canvas.height = 0; // free memory
    }
    doc.destroy();
    return outputs;
  },
};

/* ------------------------------------------------------------------ */
/* PDF -> Office / text                                                */
/* ------------------------------------------------------------------ */

export const pdfToText = {
  id: 'pdf-to-text', cat: 'convert-from', icon: 'PDF→\nTXT', title: 'PDF to Text',
  desc: 'Pull all the text out of a PDF into a .txt file.', keywords: 'extract copy', ...PDF, action: 'Extract text',
  footnote: 'Scanned PDFs have no text layer — run "OCR PDF" first.',
  options: [{ id: 'markers', label: 'Add "Page N" markers', type: 'checkbox', default: true }],
  async run([file], o, { progress }) {
    const doc = await openPdfjs(await readBytes(file));
    let out = '';
    for (let i = 1; i <= doc.numPages; i++) {
      await progress(`Reading page ${i} of ${doc.numPages}…`, i / doc.numPages);
      const { lines } = await extractLines(await doc.getPage(i));
      if (o.markers) out += `${i > 1 ? '\n' : ''}--- Page ${i} ---\n`;
      out += lines.map((l) => l.text).join('\n') + '\n';
    }
    doc.destroy();
    if (!out.replace(/--- Page \d+ ---/g, '').trim()) throw new Error('No text found. This looks like a scanned PDF — try "OCR PDF" first.');
    return [{ name: rename(file.name, '', 'txt'), blob: new Blob([out], { type: 'text/plain;charset=utf-8' }) }];
  },
};

export const pdfToWord = {
  id: 'pdf-to-word', cat: 'convert-from', icon: 'PDF→\nDOC', title: 'PDF to Word',
  desc: 'Convert a PDF into an editable Word (.docx) document.', keywords: 'docx doc microsoft office editable', ...PDF, size: '~1 MB',
  action: 'Convert to Word',
  options: [
    { id: 'mode', label: 'Conversion', type: 'seg', default: 'text', choices: [
      { value: 'text', label: 'Editable text' }, { value: 'image', label: 'Exact look (images)' }] },
  ],
  footnote: 'Editable mode keeps text, paragraphs, font sizes and bold, but not complex layouts, tables or images. “Exact look” keeps everything but the pages are pictures.',
  async run([file], o, { progress }) {
    const docx = await lib.docx();
    const doc = await openPdfjs(await readBytes(file));
    const sections = [];
    for (let i = 1; i <= doc.numPages; i++) {
      await progress(`Converting page ${i} of ${doc.numPages}…`, i / doc.numPages);
      const page = await doc.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      const pageSize = { width: Math.round(vp.width * 20), height: Math.round(vp.height * 20) }; // twips
      if (o.mode === 'image') {
        const { canvas } = await renderPage(page, 2);
        const data = new Uint8Array(await (await canvasToBlob(canvas, 'image/png')).arrayBuffer());
        sections.push({
          properties: { page: { size: pageSize, margin: { top: 0, bottom: 0, left: 0, right: 0, header: 0, footer: 0 } } },
          children: [new docx.Paragraph({ children: [new docx.ImageRun({ type: 'png', data, transformation: { width: vp.width * 96 / 72, height: vp.height * 96 / 72 - 2 } })] })],
        });
        continue;
      }
      const { lines } = await extractLines(page, { fonts: true });
      const left = lines.length ? Math.min(...lines.map((l) => l.x)) : 72;
      const top = lines.length ? lines[0].y - lines[0].size : 72;
      const margin = { left: Math.round(Math.max(20, left) * 20), right: Math.round(Math.max(20, left) * 20), top: Math.round(Math.max(20, top) * 20), bottom: 720 };
      // Merge lines into paragraphs: same size and normal line spacing.
      const paras = [];
      let prev = null;
      for (const l of lines) {
        const gap = prev ? l.y - prev.y : 0;
        const sameBlock = prev && Math.abs(l.size - prev.size) < 1 && gap < l.size * 1.75 && Math.abs(l.x - prev.x) < l.size * 3;
        if (sameBlock) paras[paras.length - 1].lines.push(l);
        else paras.push({ lines: [l], before: prev ? Math.max(0, gap - l.size * 1.2) : 0 });
        prev = l;
      }
      const children = paras.map((p) => {
        const runs = [];
        p.lines.forEach((l, li) => {
          l.cells.forEach((c, ci) => {
            const sep = li > 0 && ci === 0 ? ' ' : ci > 0 ? '\t' : '';
            runs.push(new docx.TextRun({ text: sep + c.str, size: Math.round(c.size * 2), bold: c.bold, italics: c.italic, font: 'Calibri' }));
          });
        });
        const indent = Math.max(0, p.lines[0].x - left);
        return new docx.Paragraph({
          children: runs,
          spacing: { before: Math.round(Math.min(p.before, 60) * 20), after: 0, line: 276 },
          indent: indent > 4 ? { left: Math.round(indent * 20) } : undefined,
        });
      });
      if (!children.length) children.push(new docx.Paragraph({ children: [] }));
      sections.push({ properties: { page: { size: pageSize, margin } }, children });
    }
    doc.destroy();
    await progress('Building Word file…');
    const blob = await docx.Packer.toBlob(new docx.Document({ sections }));
    return [{ name: rename(file.name, '', 'docx'), blob }];
  },
};

export const pdfToExcel = {
  id: 'pdf-to-excel', cat: 'convert-from', icon: 'PDF→\nXLS', title: 'PDF to Excel',
  desc: 'Pull tables out of a PDF into an Excel spreadsheet.', keywords: 'xlsx spreadsheet table csv', ...PDF, size: '~400 KB',
  action: 'Convert to Excel',
  options: [
    { id: 'layout', label: 'Sheets', type: 'seg', default: 'perPage', choices: [
      { value: 'perPage', label: 'One sheet per page' }, { value: 'single', label: 'All in one sheet' }] },
    { id: 'numbers', label: 'Turn numbers into real numbers', type: 'checkbox', default: true },
  ],
  footnote: 'Works best on PDFs with clearly spaced columns. Scanned PDFs need OCR first.',
  async run([file], o, { progress }) {
    const XLSX = await lib.xlsx();
    const doc = await openPdfjs(await readBytes(file));
    const wb = XLSX.utils.book_new();
    const all = [];
    for (let i = 1; i <= doc.numPages; i++) {
      await progress(`Reading page ${i} of ${doc.numPages}…`, i / doc.numPages);
      const { lines } = await extractLines(await doc.getPage(i));
      // Find column start positions shared by many rows.
      const starts = lines.flatMap((l) => l.cells.map((c) => c.x)).sort((a, b) => a - b);
      const cols = [];
      for (const x of starts) if (!cols.length || x - cols[cols.length - 1] > 8) cols.push(x);
      const rows = lines.map((l) => {
        const row = [];
        for (const c of l.cells) {
          let ci = 0;
          for (let k = 0; k < cols.length; k++) if (c.x >= cols[k] - 4) ci = k;
          while (row[ci] != null && ci < cols.length) ci++;
          row[ci] = o.numbers ? toNumber(c.str) : c.str;
        }
        return Array.from(row, (v) => v ?? '');
      });
      if (o.layout === 'perPage') XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows.length ? rows : [['(no text on this page)']]), `Page ${i}`);
      else all.push(...rows, []);
    }
    doc.destroy();
    if (o.layout === 'single') XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(all), 'Sheet1');
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    return [{ name: rename(file.name, '', 'xlsx'), blob: new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) }];
  },
};
function toNumber(s) {
  const t = s.trim();
  if (/^[-+(]?[$€£¥]?\s?\d{1,3}(,\d{3})*(\.\d+)?\)?%?$|^[-+]?\d+(\.\d+)?%?$/.test(t)) {
    const neg = /^\(.*\)$/.test(t) || t.startsWith('-');
    const n = parseFloat(t.replace(/[^\d.]/g, ''));
    if (!Number.isNaN(n)) return (neg ? -n : n) / (t.endsWith('%') ? 100 : 1);
  }
  return s;
}

export const pdfToPpt = {
  id: 'pdf-to-ppt', cat: 'convert-from', icon: 'PDF→\nPPT', title: 'PDF to PowerPoint',
  desc: 'Turn each page into a PowerPoint slide.', keywords: 'pptx slides presentation', ...PDF, size: '~500 KB',
  action: 'Convert to PowerPoint',
  footnote: 'Each slide shows the page as a high-resolution picture, so it looks exactly like the PDF.',
  options: [{ id: 'dpi', label: 'Quality', type: 'seg', default: 150, choices: [{ value: 110, label: 'Normal' }, { value: 150, label: 'High' }, { value: 220, label: 'Very high' }] }],
  async run([file], o, { progress }) {
    const PptxGenJS = await lib.pptxgen();
    const doc = await openPdfjs(await readBytes(file));
    const pres = new PptxGenJS();
    const first = (await doc.getPage(1)).getViewport({ scale: 1 });
    const W = 10, H = (10 * first.height) / first.width; // inches
    pres.defineLayout({ name: 'PDF', width: W, height: H });
    pres.layout = 'PDF';
    for (let i = 1; i <= doc.numPages; i++) {
      await progress(`Converting page ${i} of ${doc.numPages}…`, i / doc.numPages);
      const page = await doc.getPage(i);
      const { canvas, viewport } = await renderPage(page, o.dpi / 72);
      const data = canvas.toDataURL('image/jpeg', 0.9);
      // keep the page's aspect ratio inside the slide
      const s = Math.min(W / viewport.width, H / viewport.height);
      const w = viewport.width * s, hh = viewport.height * s;
      pres.addSlide().addImage({ data, x: (W - w) / 2, y: (H - hh) / 2, w, h: hh });
    }
    doc.destroy();
    await progress('Building PowerPoint file…');
    const blob = await pres.write({ outputType: 'blob' });
    return [{ name: rename(file.name, '', 'pptx'), blob }];
  },
};

/* ------------------------------------------------------------------ */
/* Office / HTML -> PDF                                                */
/* ------------------------------------------------------------------ */

export const wordToPdf = {
  id: 'word-to-pdf', cat: 'convert-to', icon: 'DOC→\nPDF', title: 'Word to PDF',
  desc: 'Convert Word (.docx) documents to PDF.', keywords: 'docx microsoft office', size: '~600 KB',
  accept: '.docx', acceptLabel: 'Word (.docx)', multiple: true, action: 'Convert to PDF',
  options: [{ id: 'quality', label: 'Quality', type: 'seg', default: 2, choices: [{ value: 1.5, label: 'Smaller file' }, { value: 2, label: 'Sharp' }, { value: 3, label: 'Print' }] }],
  footnote: 'The browser lays out the document itself, so simple documents look right but complex layouts may shift. The old .doc format isn’t supported. Pages are stored as images.',
  async run(files, o, { progress }) {
    const docxPreview = await lib.docxPreview();
    const { PDFDocument } = await getPdfLib();
    const outputs = [];
    for (const f of files) {
      await progress(`Laying out ${f.name}…`);
      const stage = makeStage();
      try {
        await docxPreview.renderAsync(await f.arrayBuffer(), stage, undefined, {
          inWrapper: true, breakPages: true, ignoreLastRenderedPageBreak: false, renderHeaders: true, renderFooters: true,
          renderFootnotes: true, renderEndnotes: true, experimental: true, useBase64URL: true,
        });
        await document.fonts.ready;
        await tick();
        const sections = [...stage.querySelectorAll('section.docx')];
        if (!sections.length) throw new Error(`Couldn't read "${f.name}". Is it a valid .docx file?`);
        const pdf = await PDFDocument.create();
        for (const [i, sec] of sections.entries()) {
          await progress(`${f.name}: page ${i + 1} of ${sections.length}…`, i / sections.length);
          const cs = getComputedStyle(sec);
          const pageW = parseFloat(cs.width) * 0.75;
          const pageH = Math.max(parseFloat(cs.minHeight) || 0, 1) * 0.75 || pageW * 1.294;
          const canvas = await capture(sec, o.quality);
          await addCanvasAsPages(pdf, canvas, { pageW, pageH });
        }
        outputs.push({ name: rename(f.name, '', 'pdf'), blob: pdfBlob(await pdf.save()) });
      } finally {
        stage.remove();
      }
    }
    return outputs;
  },
};

export const excelToPdf = {
  id: 'excel-to-pdf', cat: 'convert-to', icon: 'XLS→\nPDF', title: 'Excel to PDF',
  desc: 'Convert spreadsheets (.xlsx, .xls, .csv) to PDF tables.', keywords: 'xlsx spreadsheet csv table', size: '~800 KB',
  accept: '.xlsx,.xls,.xlsm,.csv,.ods', acceptLabel: 'spreadsheet', multiple: true, action: 'Convert to PDF',
  options: [
    { id: 'orient', label: 'Orientation', type: 'seg', default: 'auto', choices: [
      { value: 'auto', label: 'Auto' }, { value: 'portrait', label: 'Portrait' }, { value: 'landscape', label: 'Landscape' }] },
    { id: 'size', label: 'Paper', type: 'seg', default: 'a4', choices: [{ value: 'a4', label: 'A4' }, { value: 'letter', label: 'Letter' }] },
    { id: 'header', label: 'First row is a header', type: 'checkbox', default: true },
    { id: 'titles', label: 'Print sheet names', type: 'checkbox', default: true },
    { id: 'grid', label: 'Grid lines', type: 'checkbox', default: true },
  ],
  footnote: 'Text stays selectable. Charts, images and cell colours are not included.',
  async run(files, o, { progress }) {
    const XLSX = await lib.xlsx();
    const { jsPDF } = await lib.jspdf();
    const at = await lib.autotable();
    const autoTable = at.autoTable ?? at.default;
    const outputs = [];
    for (const f of files) {
      await progress(`Converting ${f.name}…`);
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
      let pdf = null;
      for (const name of wb.SheetNames) {
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '', blankrows: false });
        const width = Math.max(0, ...rows.map((r) => {
          let n = r.length; while (n > 0 && String(r[n - 1]).trim() === '') n--; return n;
        }));
        const data = rows.map((r) => Array.from({ length: width }, (_, i) => String(r[i] ?? ''))).filter((r) => r.some((c) => c.trim()));
        if (!data.length) continue;
        const landscape = o.orient === 'landscape' || (o.orient === 'auto' && width > 6);
        const orientation = landscape ? 'landscape' : 'portrait';
        if (!pdf) pdf = new jsPDF({ orientation, unit: 'pt', format: o.size });
        else pdf.addPage(o.size, orientation);
        let y = 36;
        if (o.titles && wb.SheetNames.length > 1 || o.titles && name !== 'Sheet1') {
          pdf.setFontSize(13); pdf.setFont('helvetica', 'bold'); pdf.text(name, 36, y + 6); y += 18;
        }
        const head = o.header ? [data[0]] : undefined;
        const body = o.header ? data.slice(1) : data;
        autoTable(pdf, {
          head, body, startY: y, margin: { left: 36, right: 36, top: 36, bottom: 36 },
          theme: o.grid ? 'grid' : 'plain',
          styles: { fontSize: width > 14 ? 6 : width > 9 ? 7 : 8, cellPadding: 3, overflow: 'linebreak' },
          headStyles: { fillColor: [37, 99, 235], textColor: 255 },
        });
      }
      if (!pdf) throw new Error(`"${f.name}" has no data.`);
      outputs.push({ name: rename(f.name, '', 'pdf'), blob: pdf.output('blob') });
    }
    return outputs;
  },
};

export const pptToPdf = {
  id: 'ppt-to-pdf', cat: 'convert-to', icon: 'PPT→\nPDF', title: 'PowerPoint to PDF',
  desc: 'Convert PowerPoint (.pptx) slides to PDF.', keywords: 'pptx slides presentation', size: '~1 MB',
  accept: '.pptx', acceptLabel: 'PowerPoint (.pptx)', multiple: true, action: 'Convert to PDF',
  options: [{ id: 'quality', label: 'Quality', type: 'seg', default: 2, choices: [{ value: 1.5, label: 'Smaller file' }, { value: 2, label: 'Sharp' }, { value: 3, label: 'Print' }] }],
  footnote: 'Slides are drawn by the browser, so most decks look right but some effects, charts or fonts may differ. Animations are dropped. The old .ppt format isn’t supported.',
  async run(files, o, { progress }) {
    const { init } = await lib.pptxPreview();
    const { PDFDocument } = await getPdfLib();
    const outputs = [];
    for (const f of files) {
      await progress(`Drawing slides of ${f.name}…`);
      const stage = makeStage(960);
      try {
        const viewer = init(stage, { width: 960, mode: 'list' });
        await viewer.preview(await f.arrayBuffer());
        await document.fonts.ready;
        await tick();
        const slides = findSlides(stage);
        if (!slides.length) throw new Error(`Couldn't read slides from "${f.name}". The browser converter supports files saved by PowerPoint, Keynote and Google Slides; some files made by other tools aren't supported.`);
        const pdf = await PDFDocument.create();
        for (const [i, s] of slides.entries()) {
          await progress(`${f.name}: slide ${i + 1} of ${slides.length}…`, i / slides.length);
          const canvas = await capture(s, o.quality);
          const w = s.offsetWidth * 0.75, hh = s.offsetHeight * 0.75;
          const img = await pdf.embedJpg(await (await canvasToBlob(canvas, 'image/jpeg', 0.85)).arrayBuffer());
          pdf.addPage([w, hh]).drawImage(img, { x: 0, y: 0, width: w, height: hh });
        }
        outputs.push({ name: rename(f.name, '', 'pdf'), blob: pdfBlob(await pdf.save()) });
      } finally {
        stage.remove();
      }
    }
    return outputs;
  },
};
/** pptx-preview draws each slide as a fixed-size box; find those boxes. */
function findSlides(stage) {
  const known = stage.querySelectorAll('.pptx-preview-slide-wrapper');
  if (known.length) return [...known];
  // Fallback: the repeated children with the most siblings of the same size.
  let best = [];
  stage.querySelectorAll('*').forEach((el) => {
    const kids = [...el.children].filter((k) => k.offsetWidth > 200 && k.offsetHeight > 100);
    if (kids.length > best.length) best = kids;
  });
  return best;
}

export const htmlToPdf = {
  id: 'html-to-pdf', cat: 'convert-to', icon: 'HTML\n→PDF', title: 'HTML to PDF',
  desc: 'Turn an HTML file or pasted HTML into a PDF.', keywords: 'web page', size: '~200 KB',
  accept: '.html,.htm,text/html', acceptLabel: 'HTML', noFiles: true, action: 'Convert to PDF',
  intro: () => h('div', { class: 'note' }, 'Paste HTML in the box on the right, or choose an .html file. Converting a live website by URL needs a server (browsers block reading other sites), so save the page as HTML first.'),
  options: [
    { id: 'file', label: 'HTML file (optional)', type: 'file', accept: '.html,.htm', default: null },
    { id: 'html', label: '…or paste HTML', type: 'textarea', default: '<h1>Hello</h1>\n<p>Paste your HTML here.</p>' },
    { id: 'size', label: 'Paper', type: 'seg', default: 'a4', choices: [{ value: 'a4', label: 'A4' }, { value: 'letter', label: 'Letter' }] },
    { id: 'orient', label: 'Orientation', type: 'seg', default: 'portrait', choices: [{ value: 'portrait', label: 'Portrait' }, { value: 'landscape', label: 'Landscape' }] },
    { id: 'margin', label: 'Margin', type: 'seg', default: 36, choices: [{ value: 0, label: 'None' }, { value: 20, label: 'Small' }, { value: 36, label: 'Normal' }] },
  ],
  async run(_files, o, { progress }) {
    const html = o.file ? await o.file.text() : o.html;
    if (!html?.trim()) throw new Error('Paste some HTML or choose an .html file.');
    let [pw, ph] = PAGE_SIZES[o.size];
    if (o.orient === 'landscape') [pw, ph] = [ph, pw];
    const widthPx = Math.round((pw - o.margin * 2) / 0.75);
    await progress('Laying out the page…');
    // A sandboxed iframe: the HTML's scripts can't run and its styles can't leak.
    const frame = h('iframe', { sandbox: 'allow-same-origin', style: { width: `${widthPx}px`, height: '1000px', border: '0' } });
    const stage = makeStage(widthPx);
    stage.append(frame);
    try {
      await new Promise((r) => { frame.onload = r; frame.srcdoc = html; });
      const d = frame.contentDocument;
      if (!d.querySelector('style[data-pdf-base]')) {
        const st = d.createElement('style');
        st.setAttribute('data-pdf-base', '');
        st.textContent = 'html,body{background:#fff;margin:0} body{padding:0;font-family:Helvetica,Arial,sans-serif}';
        d.head.append(st);
      }
      await Promise.all([...d.images].map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; }))));
      frame.style.height = `${d.documentElement.scrollHeight}px`;
      await tick();
      await progress('Creating PDF…');
      const html2canvas = await lib.html2canvas();
      const canvas = await html2canvas(d.documentElement, { scale: 2, backgroundColor: '#fff', useCORS: true, logging: false, windowWidth: widthPx });
      const { PDFDocument } = await getPdfLib();
      const pdf = await PDFDocument.create();
      await addCanvasAsPages(pdf, canvas, { pageW: pw, pageH: ph, margin: +o.margin });
      const name = o.file ? rename(o.file.name, '', 'pdf') : 'page.pdf';
      return [{ name, blob: pdfBlob(await pdf.save()) }];
    } finally {
      stage.remove();
    }
  },
};

export default [imagesToPdf, wordToPdf, excelToPdf, pptToPdf, htmlToPdf, pdfToImages, pdfToWord, pdfToExcel, pdfToPpt, pdfToText];
