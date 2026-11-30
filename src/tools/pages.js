// Page-level tools: merge, split, remove, extract, rotate.
import { getPdfLib, openPdfLib, readBytes, pdfBlob, rename, parseRanges, parsePages } from '../lib/utils.js';

const PDF = { accept: '.pdf,application/pdf', acceptLabel: 'PDF' };

async function save(doc) {
  return pdfBlob(await doc.save({ useObjectStreams: true }));
}

export const merge = {
  id: 'merge', cat: 'organize', icon: 'MERGE', title: 'Merge PDF',
  desc: 'Combine several PDFs into one, in the order you choose.',
  keywords: 'combine join', ...PDF, multiple: true, minFiles: 2, action: 'Merge PDFs',
  options: [],
  async run(files, _o, { progress }) {
    const { PDFDocument } = await getPdfLib();
    const out = await PDFDocument.create();
    for (const [i, f] of files.entries()) {
      await progress(`Adding ${f.name}…`, i / files.length);
      const src = await openPdfLib(await readBytes(f));
      const pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach((p) => out.addPage(p));
    }
    await progress('Saving…', 1);
    return [{ name: 'merged.pdf', blob: await save(out) }];
  },
};

export const split = {
  id: 'split', cat: 'organize', icon: 'SPLIT', title: 'Split PDF',
  desc: 'Split by page ranges, into every page, or every N pages.',
  keywords: 'separate divide', ...PDF, action: 'Split PDF',
  options: [
    { id: 'mode', label: 'Split mode', type: 'seg', default: 'ranges', choices: [
      { value: 'ranges', label: 'By ranges' }, { value: 'each', label: 'Every page' }, { value: 'chunk', label: 'Every N pages' }] },
    { id: 'ranges', label: 'Ranges (one file per range)', type: 'text', default: '1-2, 3-', placeholder: '1-3, 4-6, 7-',
      hint: 'Example: "1-3, 4-6, 7-" makes three files. "7-" means page 7 to the end.', showIf: (o) => o.mode === 'ranges' },
    { id: 'n', label: 'Pages per file', type: 'number', default: 2, min: 1, showIf: (o) => o.mode === 'chunk' },
    { id: 'merge', label: 'Combine the ranges into one PDF instead', type: 'checkbox', default: false, showIf: (o) => o.mode === 'ranges' },
  ],
  async run([file], o, { progress }) {
    const { PDFDocument } = await getPdfLib();
    const src = await openPdfLib(await readBytes(file));
    const n = src.getPageCount();
    let groups;
    if (o.mode === 'each') groups = Array.from({ length: n }, (_, i) => [i]);
    else if (o.mode === 'chunk') {
      const size = Math.max(1, Math.floor(+o.n || 1));
      groups = [];
      for (let i = 0; i < n; i += size) groups.push(Array.from({ length: Math.min(size, n - i) }, (_, k) => i + k));
    } else groups = parseRanges(o.ranges, n);
    if (o.mode === 'ranges' && o.merge) groups = [groups.flat()];

    const outputs = [];
    for (const [i, g] of groups.entries()) {
      await progress(`Creating file ${i + 1} of ${groups.length}…`, i / groups.length);
      const doc = await PDFDocument.create();
      (await doc.copyPages(src, g)).forEach((p) => doc.addPage(p));
      const label = g.length === 1 ? `${g[0] + 1}` : `${g[0] + 1}-${g[g.length - 1] + 1}`;
      outputs.push({ name: rename(file.name, `-p${label}`, 'pdf'), blob: await save(doc) });
    }
    return outputs;
  },
};

export const removePages = {
  id: 'remove-pages', cat: 'organize', icon: 'DEL', title: 'Remove pages',
  desc: 'Delete the pages you don’t need.', keywords: 'delete', ...PDF, action: 'Remove pages',
  options: [{ id: 'pages', label: 'Pages to remove', type: 'text', default: '', placeholder: '2, 5-7', hint: 'Tip: use "Organize PDF" to pick pages visually.' }],
  async run([file], o) {
    const doc = await openPdfLib(await readBytes(file));
    const n = doc.getPageCount();
    if (!o.pages.trim()) throw new Error('Enter the pages to remove, e.g. 2, 5-7');
    const del = parsePages(o.pages, n).sort((a, b) => b - a);
    if (del.length >= n) throw new Error('You can’t remove every page.');
    del.forEach((i) => doc.removePage(i));
    return [{ name: rename(file.name, '-edited', 'pdf'), blob: await save(doc) }];
  },
};

export const extractPages = {
  id: 'extract-pages', cat: 'organize', icon: 'EXTR', title: 'Extract pages',
  desc: 'Copy selected pages into a new PDF.', keywords: 'select pick', ...PDF, action: 'Extract pages',
  options: [{ id: 'pages', label: 'Pages to keep', type: 'text', default: '1', placeholder: '1, 3-5', hint: 'Pages are kept in the order you type them.' }],
  async run([file], o) {
    const { PDFDocument } = await getPdfLib();
    const src = await openPdfLib(await readBytes(file));
    const idx = parseRanges(o.pages, src.getPageCount()).flat();
    const doc = await PDFDocument.create();
    (await doc.copyPages(src, idx)).forEach((p) => doc.addPage(p));
    return [{ name: rename(file.name, '-extract', 'pdf'), blob: await save(doc) }];
  },
};

export const rotate = {
  id: 'rotate', cat: 'organize', icon: '↻', title: 'Rotate PDF',
  desc: 'Rotate all pages or just some of them.', keywords: 'turn orientation', ...PDF, multiple: true, action: 'Rotate',
  options: [
    { id: 'angle', label: 'Rotate by', type: 'seg', default: 90, choices: [
      { value: 90, label: '90° right' }, { value: 180, label: '180°' }, { value: 270, label: '90° left' }] },
    { id: 'pages', label: 'Pages', type: 'text', default: 'all', hint: '"all", or e.g. 1, 3-4' },
  ],
  async run(files, o, { progress }) {
    const { degrees } = await getPdfLib();
    const out = [];
    for (const [i, f] of files.entries()) {
      await progress(`Rotating ${f.name}…`, i / files.length);
      const doc = await openPdfLib(await readBytes(f));
      const pages = doc.getPages();
      for (const idx of parsePages(o.pages, pages.length)) {
        const p = pages[idx];
        p.setRotation(degrees((p.getRotation().angle + o.angle) % 360));
      }
      out.push({ name: rename(f.name, '-rotated', 'pdf'), blob: await save(doc) });
    }
    return out;
  },
};

export default [merge, split, removePages, extractPages, rotate];
