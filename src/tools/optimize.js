// Compress, repair, OCR.
import { lib } from '../lib/cdn.js';
import {
  getPdfLib, openPdfLib, openPdfjs, readBytes, renderPage, pdfBlob, rename, formatBytes, runQpdf, viewRectToPdf, parsePages,
} from '../lib/utils.js';

const PDF = { accept: '.pdf,application/pdf', acceptLabel: 'PDF' };

const LEVELS = {
  low: { quality: 0.85, maxDim: 3000, label: 'Light' },
  medium: { quality: 0.7, maxDim: 2000, label: 'Recommended' },
  high: { quality: 0.5, maxDim: 1300, label: 'Extreme' },
};

/**
 * Re-encodes the photos inside the PDF at lower quality / resolution.
 * Text and vector graphics are untouched, so text stays sharp and selectable.
 */
export const compress = {
  id: 'compress', cat: 'optimize', icon: 'ZIP', title: 'Compress PDF',
  desc: 'Make a PDF smaller while keeping text sharp.', keywords: 'reduce size shrink optimize', ...PDF, multiple: true,
  action: 'Compress PDF',
  options: [
    { id: 'level', label: 'Compression', type: 'seg', default: 'medium', choices: Object.entries(LEVELS).map(([value, l]) => ({ value, label: l.label })) },
    { id: 'gray', label: 'Convert images to grayscale', type: 'checkbox', default: false },
    { id: 'strip', label: 'Remove metadata', type: 'checkbox', default: false },
  ],
  footnote: 'Shrinks the images inside the PDF. PDFs that are mostly text are usually already small.',
  async run(files, o, { progress }) {
    const P = await getPdfLib();
    const { PDFName, PDFRawStream, PDFArray, PDFNumber, PDFDict, PDFRef } = P;
    const lvl = LEVELS[o.level];
    const outputs = [];
    const notes = [];
    for (const f of files) {
      const original = await readBytes(f);
      const doc = await openPdfLib(original);
      const ctx = doc.context;
      const lookup = (v) => (v instanceof PDFRef ? ctx.lookup(v) : v);
      const name = (v) => (lookup(v) instanceof PDFName ? lookup(v).asString() : null);

      const images = ctx.enumerateIndirectObjects().filter(([, obj]) =>
        obj instanceof PDFRawStream && name(obj.dict.get(PDFName.of('Subtype'))) === '/Image');
      let done = 0;
      for (const [ref, img] of images) {
        await progress(`${f.name}: image ${++done} of ${images.length}…`, done / images.length);
        try {
          const d = img.dict;
          if (lookup(d.get(PDFName.of('ImageMask')))?.asBoolean?.()) continue;
          if (d.get(PDFName.of('Mask')) || d.get(PDFName.of('Decode'))) continue;
          const w = lookup(d.get(PDFName.of('Width')))?.asNumber();
          const hgt = lookup(d.get(PDFName.of('Height')))?.asNumber();
          const bpc = lookup(d.get(PDFName.of('BitsPerComponent')))?.asNumber();
          if (!w || !hgt || w * hgt < 40_000) continue; // tiny images: not worth it
          const comps = colorComponents(lookup(d.get(PDFName.of('ColorSpace'))), lookup);
          if (comps !== 1 && comps !== 3) continue; // CMYK, indexed, etc.: leave alone
          let filters = lookup(d.get(PDFName.of('Filter')));
          filters = filters instanceof PDFArray ? filters.asArray().map(name) : filters ? [name(filters)] : [];

          let bitmap;
          if (filters.length === 1 && filters[0] === '/DCTDecode') {
            bitmap = await createImageBitmap(new Blob([img.contents], { type: 'image/jpeg' }));
          } else if (filters.length === 1 && filters[0] === '/FlateDecode' && bpc === 8 && !d.get(PDFName.of('DecodeParms'))) {
            const raw = P.decodePDFRawStream(img).decode();
            if (raw.length < w * hgt * comps) continue;
            const id = new ImageData(w, hgt);
            for (let i = 0, j = 0; i < w * hgt; i++, j += comps) {
              id.data[i * 4] = raw[j];
              id.data[i * 4 + 1] = raw[comps === 3 ? j + 1 : j];
              id.data[i * 4 + 2] = raw[comps === 3 ? j + 2 : j];
              id.data[i * 4 + 3] = 255;
            }
            bitmap = await createImageBitmap(id);
          } else continue;

          const s = Math.min(1, lvl.maxDim / Math.max(w, hgt));
          const nw = Math.max(1, Math.round(w * s)), nh = Math.max(1, Math.round(hgt * s));
          const c = new OffscreenCanvas(nw, nh);
          const cx = c.getContext('2d');
          if (o.gray || comps === 1) cx.filter = 'grayscale(1)';
          cx.drawImage(bitmap, 0, 0, nw, nh);
          bitmap.close();
          const jpg = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: lvl.quality })).arrayBuffer());
          if (jpg.length >= img.contents.length * 0.95) continue; // no real gain

          const nd = PDFDict.withContext(ctx);
          for (const [k, v] of d.entries()) nd.set(k, v);
          nd.set(PDFName.of('Width'), PDFNumber.of(nw));
          nd.set(PDFName.of('Height'), PDFNumber.of(nh));
          nd.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
          nd.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
          nd.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
          nd.delete(PDFName.of('DecodeParms'));
          nd.set(PDFName.of('Length'), PDFNumber.of(jpg.length));
          ctx.assign(ref, PDFRawStream.of(nd, jpg));
        } catch (e) {
          console.warn('skipped image', e);
        }
      }
      if (o.strip) stripMetadata(doc, P);
      await progress(`Saving ${f.name}…`);
      const bytes = await doc.save({ useObjectStreams: true });
      const better = bytes.length < original.length;
      const result = better ? bytes : original;
      notes.push(`${f.name}: ${formatBytes(original.length)} → ${formatBytes(result.length)}${better ? ` (−${Math.round((1 - result.length / original.length) * 100)}%)` : ' (already optimized)'}`);
      outputs.push({ name: rename(f.name, '-compressed', 'pdf'), blob: pdfBlob(result) });
    }
    return { outputs, summary: notes.join(' · ') };
  },
};

function colorComponents(cs, lookup) {
  if (!cs) return 0;
  const n = cs.asString?.();
  if (n === '/DeviceRGB' || n === '/CalRGB') return 3;
  if (n === '/DeviceGray' || n === '/CalGray') return 1;
  if (typeof cs.asArray === 'function') {
    const arr = cs.asArray();
    const kind = lookup(arr[0])?.asString?.();
    if (kind === '/ICCBased') return iccN(lookup(arr[1]), lookup);
    if (kind === '/CalRGB') return 3;
    if (kind === '/CalGray') return 1;
  }
  return 0;
}
function iccN(stream, lookup) {
  try {
    const dict = stream.dict;
    for (const [k, v] of dict.entries()) if (k.asString() === '/N') return lookup(v).asNumber();
  } catch { /* ignore */ }
  return 0;
}

export function stripMetadata(doc, P) {
  doc.setTitle(''); doc.setAuthor(''); doc.setSubject(''); doc.setKeywords([]); doc.setCreator(''); doc.setProducer('');
  doc.catalog.delete(P.PDFName.of('Metadata'));
}

export const repair = {
  id: 'repair', cat: 'optimize', icon: 'FIX', title: 'Repair PDF',
  desc: 'Try to fix a damaged PDF that won’t open.', keywords: 'broken corrupt recover', ...PDF, size: '~2 MB', action: 'Repair PDF',
  options: [],
  footnote: 'Uses qpdf to rebuild the file structure. Badly damaged files may lose some content.',
  async run([file], _o, { progress }) {
    const input = await readBytes(file);
    await progress('Rebuilding the PDF structure…');
    try {
      const { bytes, warnings } = await runQpdf(input, (i, out) => ['--object-streams=generate', i, out]);
      return { outputs: [{ name: rename(file.name, '-repaired', 'pdf'), blob: pdfBlob(bytes) }],
        summary: warnings.length ? `Repaired — qpdf fixed ${warnings.length} problem${warnings.length === 1 ? '' : 's'}.` : 'No problems found; the file was rebuilt cleanly.' };
    } catch (e) {
      if (e.code === 'PASSWORD') throw new Error('This PDF is password protected. Unlock it first.');
      // Second attempt: pdf-lib is lenient about broken cross-reference tables.
      await progress('Trying a second method…');
      const { PDFDocument } = await getPdfLib();
      const doc = await PDFDocument.load(input, { ignoreEncryption: true, throwOnInvalidObject: false });
      return { outputs: [{ name: rename(file.name, '-repaired', 'pdf'), blob: pdfBlob(await doc.save()) }], summary: 'Recovered what could be read.' };
    }
  },
};

const OCR_LANGS = [
  ['eng', 'English'], ['vie', 'Vietnamese'], ['spa', 'Spanish'], ['fra', 'French'], ['deu', 'German'], ['por', 'Portuguese'],
  ['ita', 'Italian'], ['nld', 'Dutch'], ['pol', 'Polish'], ['rus', 'Russian'], ['ukr', 'Ukrainian'], ['tur', 'Turkish'],
  ['ara', 'Arabic'], ['hin', 'Hindi'], ['tha', 'Thai'], ['ind', 'Indonesian'], ['chi_sim', 'Chinese (Simplified)'],
  ['chi_tra', 'Chinese (Traditional)'], ['jpn', 'Japanese'], ['kor', 'Korean'],
];

export const ocr = {
  id: 'ocr', cat: 'optimize', icon: 'OCR', title: 'OCR PDF',
  desc: 'Make scanned PDFs searchable and copyable.', keywords: 'scan text recognize searchable', ...PDF, size: '~4 MB + language',
  action: 'Run OCR',
  options: [
    { id: 'lang', label: 'Document language', type: 'select', default: 'eng', choices: OCR_LANGS.map(([value, label]) => ({ value, label })) },
    { id: 'plusEng', label: 'Also recognise English', type: 'checkbox', default: false, showIf: (o) => o.lang !== 'eng' },
    { id: 'output', label: 'Output', type: 'seg', default: 'pdf', choices: [{ value: 'pdf', label: 'Searchable PDF' }, { value: 'txt', label: 'Text file' }] },
    { id: 'skip', label: 'Skip pages that already have text', type: 'checkbox', default: true },
    { id: 'pages', label: 'Pages', type: 'text', default: 'all' },
  ],
  footnote: 'OCR is slow in the browser: roughly 3–10 seconds per page. The language data (2–15 MB) downloads once, the first time.',
  async run([file], o, { progress }) {
    const Tesseract = await lib.tesseract();
    const P = await getPdfLib();
    const bytes = await readBytes(file);
    const pdfjsDoc = await openPdfjs(bytes);
    const out = o.output === 'pdf' ? await openPdfLib(bytes) : null;
    const idx = parsePages(o.pages, pdfjsDoc.numPages);
    const langs = o.lang === 'eng' || !o.plusEng ? o.lang : `${o.lang}+eng`;

    await progress('Downloading the OCR engine and language data…');
    let current = 0;
    const worker = await Tesseract.createWorker(langs, 1, {
      logger: (m) => {
        if (m.status === 'recognizing text') progress(`Reading page ${idx[current] + 1} (${current + 1} of ${idx.length})…`, (current + m.progress) / idx.length);
        else if (/loading|initializ/.test(m.status) && typeof m.progress === 'number') progress(`${m.status[0].toUpperCase()}${m.status.slice(1)}…`, m.progress);
      },
    });
    let text = '';
    let skipped = 0;
    try {
      for (const [k, i] of idx.entries()) {
        current = k;
        const page = await pdfjsDoc.getPage(i + 1);
        if (o.skip) {
          const tc = await page.getTextContent();
          if (tc.items.some((t) => t.str?.trim())) {
            skipped++;
            if (o.output === 'txt') text += `--- Page ${i + 1} ---\n${tc.items.map((t) => t.str + (t.hasEOL ? '\n' : '')).join('')}\n`;
            continue;
          }
        }
        await progress(`Reading page ${i + 1} (${k + 1} of ${idx.length})…`, k / idx.length);
        const { canvas } = await renderPage(page, 300 / 72);
        const { data } = await worker.recognize(canvas, { pdfTitle: file.name, pdfTextOnly: true }, { text: true, pdf: o.output === 'pdf' });
        canvas.width = canvas.height = 0;
        if (o.output === 'txt') { text += `--- Page ${i + 1} ---\n${data.text}\n`; continue; }
        // Lay the invisible text layer on top of the original page.
        const layerDoc = await P.PDFDocument.load(new Uint8Array(data.pdf));
        const [layer] = await out.embedPdf(layerDoc, [0]);
        const v1 = page.getViewport({ scale: 1 });
        const r = viewRectToPdf(v1, 0, 0, v1.width, v1.height);
        out.getPage(i).drawPage(layer, { x: r.x, y: r.y, width: r.width, height: r.height, rotate: P.degrees(r.rotate) });
      }
    } finally {
      await worker.terminate();
      pdfjsDoc.destroy();
    }
    const note = skipped ? ` ${skipped} page${skipped === 1 ? '' : 's'} already had text and ${skipped === 1 ? 'was' : 'were'} kept as is.` : '';
    if (o.output === 'txt') {
      return { outputs: [{ name: rename(file.name, '-ocr', 'txt'), blob: new Blob([text], { type: 'text/plain;charset=utf-8' }) }], summary: `Text extracted.${note}` };
    }
    await progress('Saving…');
    return { outputs: [{ name: rename(file.name, '-ocr', 'pdf'), blob: pdfBlob(await out.save()) }], summary: `Your PDF is now searchable.${note}` };
  },
};

export default [compress, repair, ocr];
