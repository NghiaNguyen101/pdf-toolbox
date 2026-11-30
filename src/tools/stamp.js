// Watermark, page numbers, metadata, flatten, protect, unlock.
import {
  getPdfLib, openPdfLib, readBytes, pdfBlob, rename, parsePages, drawTextSmart, measureText, visualSpace, runQpdf, fileToImage, canvasToBlob,
} from '../lib/utils.js';
import { stripMetadata } from './optimize.js';

const PDF = { accept: '.pdf,application/pdf', acceptLabel: 'PDF' };

/** Converts a visual-space anchor + rotation into page drawing coordinates. */
function place(vs, vx, vy, angle) {
  const p = vs.toPage(vx, vy);
  return { x: p.x, y: p.y, rotate: (angle + vs.rotation) % 360 };
}

export const watermark = {
  id: 'watermark', cat: 'edit', icon: 'WMK', title: 'Add watermark',
  desc: 'Stamp text or an image over your pages.', keywords: 'stamp confidential draft logo', ...PDF, multiple: true,
  action: 'Add watermark',
  options: [
    { id: 'kind', label: 'Watermark type', type: 'seg', default: 'text', choices: [{ value: 'text', label: 'Text' }, { value: 'image', label: 'Image' }] },
    { id: 'text', label: 'Text', type: 'text', default: 'CONFIDENTIAL', showIf: (o) => o.kind === 'text' },
    { id: 'size', label: 'Font size', type: 'range', default: 60, min: 10, max: 160, showIf: (o) => o.kind === 'text' },
    { id: 'color', label: 'Colour', type: 'color', default: '#dc2626', showIf: (o) => o.kind === 'text' },
    { id: 'bold', label: 'Bold', type: 'checkbox', default: true, showIf: (o) => o.kind === 'text' },
    { id: 'image', label: 'Image (PNG or JPG)', type: 'file', accept: 'image/png,image/jpeg', default: null, showIf: (o) => o.kind === 'image' },
    { id: 'imgScale', label: 'Image width (% of page)', type: 'range', default: 40, min: 5, max: 100, format: (v) => `${v}%`, showIf: (o) => o.kind === 'image' },
    { id: 'position', label: 'Position', type: 'select', default: 'center', choices: [
      { value: 'center', label: 'Centre' }, { value: 'tile', label: 'Tiled (repeat across page)' },
      { value: 'top-left', label: 'Top left' }, { value: 'top-right', label: 'Top right' },
      { value: 'bottom-left', label: 'Bottom left' }, { value: 'bottom-right', label: 'Bottom right' }] },
    { id: 'angle', label: 'Rotation', type: 'range', default: 45, min: -90, max: 90, step: 5, format: (v) => `${v}°` },
    { id: 'opacity', label: 'Transparency', type: 'range', default: 0.3, min: 0.05, max: 1, step: 0.05, format: (v) => `${Math.round(v * 100)}% visible` },
    { id: 'pages', label: 'Pages', type: 'text', default: 'all' },
  ],
  async run(files, o, { progress }) {
    if (o.kind === 'text' && !o.text.trim()) throw new Error('Enter the watermark text.');
    if (o.kind === 'image' && !o.image) throw new Error('Choose an image for the watermark.');
    const outputs = [];
    for (const [fi, f] of files.entries()) {
      await progress(`Watermarking ${f.name}…`, fi / files.length);
      const doc = await openPdfLib(await readBytes(f));
      const fonts = {};
      let img, iw = 0, ih = 0;
      if (o.kind === 'image') {
        const isPng = o.image.type === 'image/png';
        let bytes = await o.image.arrayBuffer();
        if (!isPng && o.image.type !== 'image/jpeg') { // e.g. webp: convert via canvas
          const el = await fileToImage(o.image);
          const c = Object.assign(document.createElement('canvas'), { width: el.naturalWidth, height: el.naturalHeight });
          c.getContext('2d').drawImage(el, 0, 0);
          bytes = await (await canvasToBlob(c)).arrayBuffer();
          img = await doc.embedPng(bytes);
        } else img = isPng ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
        iw = img.width; ih = img.height;
      }
      const textW = o.kind === 'text' ? await measureText(doc, o.text, o.size, o.bold) : 0;
      const pages = doc.getPages();
      for (const i of parsePages(o.pages, pages.length)) {
        const page = pages[i];
        const vs = visualSpace(page);
        // size of the stamp box in visual space
        let bw, bh;
        if (o.kind === 'text') { bw = textW; bh = o.size * 0.72; }
        else { bw = vs.width * (o.imgScale / 100); bh = bw * (ih / iw); }
        const th = (o.angle * Math.PI) / 180;
        const centers = [];
        const m = 36 + Math.max(bw, bh) * 0.1;
        // half extents of the rotated box, so corner stamps stay on the page
        const ex = (Math.abs(bw * Math.cos(th)) + Math.abs(bh * Math.sin(th))) / 2;
        const ey = (Math.abs(bw * Math.sin(th)) + Math.abs(bh * Math.cos(th))) / 2;
        switch (o.position) {
          case 'tile': {
            const stepX = ex * 2 + 80, stepY = ey * 2 + 80;
            for (let y = stepY / 2; y < vs.height + stepY; y += stepY)
              for (let x = stepX / 2 + ((Math.round(y / stepY) % 2) * stepX) / 2; x < vs.width + stepX; x += stepX) centers.push([x, y]);
            break;
          }
          case 'top-left': centers.push([m + ex, vs.height - m - ey]); break;
          case 'top-right': centers.push([vs.width - m - ex, vs.height - m - ey]); break;
          case 'bottom-left': centers.push([m + ex, m + ey]); break;
          case 'bottom-right': centers.push([vs.width - m - ex, m + ey]); break;
          default: centers.push([vs.width / 2, vs.height / 2]);
        }
        for (const [cx, cy] of centers) {
          // bottom-left origin of the box so that its centre lands on (cx, cy) after rotating by th
          const ox = cx - (bw / 2) * Math.cos(th) + (bh / 2) * Math.sin(th);
          const oy = cy - (bw / 2) * Math.sin(th) - (bh / 2) * Math.cos(th);
          const p = place(vs, ox, oy, o.angle);
          if (o.kind === 'text') {
            await drawTextSmart(doc, page, o.text, { x: p.x, y: p.y, size: o.size, color: o.color, opacity: o.opacity, rotate: p.rotate, bold: o.bold, font: fonts, baseline: true });
          } else {
            const { degrees } = await getPdfLib();
            page.drawImage(img, { x: p.x, y: p.y, width: bw, height: bh, opacity: o.opacity, rotate: degrees(p.rotate) });
          }
        }
      }
      outputs.push({ name: rename(f.name, '-watermarked', 'pdf'), blob: pdfBlob(await doc.save()) });
    }
    return outputs;
  },
};

export const pageNumbers = {
  id: 'page-numbers', cat: 'edit', icon: '1 2 3', title: 'Add page numbers',
  desc: 'Number your pages, with the position and style you want.', keywords: 'numbering footer bates', ...PDF, multiple: true,
  action: 'Add page numbers',
  options: [
    { id: 'position', label: 'Position', type: 'select', default: 'bottom-center', choices: [
      { value: 'bottom-center', label: 'Bottom centre' }, { value: 'bottom-right', label: 'Bottom right' }, { value: 'bottom-left', label: 'Bottom left' },
      { value: 'top-center', label: 'Top centre' }, { value: 'top-right', label: 'Top right' }, { value: 'top-left', label: 'Top left' }] },
    { id: 'format', label: 'Format', type: 'select', default: '{n}', choices: [
      { value: '{n}', label: '1' }, { value: 'Page {n}', label: 'Page 1' }, { value: 'Page {n} of {total}', label: 'Page 1 of 10' },
      { value: '{n} / {total}', label: '1 / 10' }, { value: '- {n} -', label: '- 1 -' }, { value: 'custom', label: 'Custom…' }] },
    { id: 'custom', label: 'Custom format', type: 'text', default: 'DOC-{n:000000}', hint: '{n} = number, {total} = page count, {n:0000} = zero-padded (Bates style)', showIf: (o) => o.format === 'custom' },
    { id: 'start', label: 'First number', type: 'number', default: 1 },
    { id: 'pages', label: 'Pages to number', type: 'text', default: 'all', hint: 'e.g. "2-" to skip a cover page' },
    { id: 'size', label: 'Font size', type: 'range', default: 11, min: 6, max: 36 },
    { id: 'color', label: 'Colour', type: 'color', default: '#000000' },
    { id: 'margin', label: 'Distance from edge', type: 'range', default: 28, min: 8, max: 80, format: (v) => `${v} pt` },
  ],
  async run(files, o, { progress }) {
    const outputs = [];
    for (const [fi, f] of files.entries()) {
      await progress(`Numbering ${f.name}…`, fi / files.length);
      const doc = await openPdfLib(await readBytes(f));
      const pages = doc.getPages();
      const which = parsePages(o.pages, pages.length).sort((a, b) => a - b);
      const fmt = o.format === 'custom' ? o.custom : o.format;
      const total = which.length + (+o.start || 1) - 1;
      const fonts = {};
      for (const [k, i] of which.entries()) {
        const n = (+o.start || 1) + k;
        const text = fmt
          .replace(/\{n:(0+)\}/g, (_, z) => String(n).padStart(z.length, '0'))
          .replace(/\{n\}/g, n).replace(/\{total\}/g, total);
        const page = pages[i];
        const vs = visualSpace(page);
        const w = await measureText(doc, text, o.size);
        const [v, hz] = o.position.split('-');
        const vx = hz === 'left' ? o.margin : hz === 'right' ? vs.width - o.margin - w : (vs.width - w) / 2;
        const vy = v === 'top' ? vs.height - o.margin - o.size * 0.75 : o.margin;
        const p = place(vs, vx, vy, 0);
        await drawTextSmart(doc, page, text, { x: p.x, y: p.y, size: o.size, color: o.color, rotate: p.rotate, font: fonts, baseline: true });
      }
      outputs.push({ name: rename(f.name, '-numbered', 'pdf'), blob: pdfBlob(await doc.save()) });
    }
    return outputs;
  },
};

export const metadata = {
  id: 'metadata', cat: 'edit', icon: 'INFO', title: 'Edit metadata',
  desc: 'Change or remove the title, author and other document info.', keywords: 'properties title author privacy', ...PDF,
  action: 'Save metadata',
  async prepare([f]) {
    const doc = await openPdfLib(await readBytes(f));
    return { defaults: {
      title: doc.getTitle() ?? '', author: doc.getAuthor() ?? '', subject: doc.getSubject() ?? '',
      keywords: doc.getKeywords() ?? '', creator: doc.getCreator() ?? '', producer: doc.getProducer() ?? '',
    } };
  },
  options: [
    { id: 'strip', label: 'Remove all metadata (for privacy)', type: 'checkbox', default: false },
    ...['title', 'author', 'subject', 'keywords', 'creator', 'producer'].map((id) => ({
      id, label: id[0].toUpperCase() + id.slice(1), type: 'text', default: '', showIf: (o) => !o.strip,
      hint: id === 'keywords' ? 'Separate keywords with commas' : id === 'creator' ? 'The app that created the original document' : undefined,
    })),
  ],
  async run([f], o) {
    const P = await getPdfLib();
    const doc = await openPdfLib(await readBytes(f));
    if (o.strip) stripMetadata(doc, P);
    else {
      doc.setTitle(o.title); doc.setAuthor(o.author); doc.setSubject(o.subject);
      doc.setKeywords(o.keywords.split(',').map((s) => s.trim()).filter(Boolean));
      doc.setCreator(o.creator); doc.setProducer(o.producer); doc.setModificationDate(new Date());
    }
    return [{ name: rename(f.name, '', 'pdf'), blob: pdfBlob(await doc.save({ updateFieldAppearances: false })) }];
  },
};

export const flatten = {
  id: 'flatten', cat: 'edit', icon: 'FLAT', title: 'Flatten PDF',
  desc: 'Lock form fields so they can no longer be edited.', keywords: 'form fields lock', ...PDF, multiple: true,
  action: 'Flatten', options: [],
  async run(files) {
    const outputs = [];
    for (const f of files) {
      const doc = await openPdfLib(await readBytes(f));
      const form = doc.getForm();
      if (!form.getFields().length) throw new Error(`"${f.name}" has no form fields to flatten.`);
      form.flatten();
      outputs.push({ name: rename(f.name, '-flat', 'pdf'), blob: pdfBlob(await doc.save()) });
    }
    return outputs;
  },
};

export const protect = {
  id: 'protect', cat: 'security', icon: 'LOCK', title: 'Protect PDF',
  desc: 'Add a password and choose what others may do.', keywords: 'password encrypt secure', ...PDF, size: '~2 MB',
  action: 'Protect PDF',
  options: [
    { id: 'pw', label: 'Password to open', type: 'password', default: '' },
    { id: 'pw2', label: 'Repeat password', type: 'password', default: '' },
    { id: 'print', label: 'Allow printing', type: 'checkbox', default: true },
    { id: 'copy', label: 'Allow copying text', type: 'checkbox', default: true },
    { id: 'modify', label: 'Allow editing', type: 'checkbox', default: false },
  ],
  footnote: 'Uses 256-bit AES encryption (qpdf).',
  async run([f], o, { progress }) {
    if (!o.pw) throw new Error('Enter a password.');
    if (o.pw !== o.pw2) throw new Error('The passwords don’t match.');
    await progress('Encrypting…');
    // A separate random owner password stops anyone with the open password from lifting restrictions.
    const owner = crypto.getRandomValues(new Uint32Array(4)).join('-');
    const restricted = !(o.print && o.copy && o.modify);
    const { bytes } = await runQpdf(await readBytes(f), (i, out) => [
      '--encrypt', o.pw, restricted ? owner : o.pw, '256',
      `--print=${o.print ? 'full' : 'none'}`, `--extract=${o.copy ? 'y' : 'n'}`, `--modify=${o.modify ? 'all' : 'none'}`,
      '--', i, out,
    ]);
    return [{ name: rename(f.name, '-protected', 'pdf'), blob: pdfBlob(bytes) }];
  },
};

export const unlock = {
  id: 'unlock', cat: 'security', icon: 'OPEN', title: 'Unlock PDF',
  desc: 'Remove the password and restrictions from a PDF you can open.', keywords: 'password decrypt remove', ...PDF, size: '~2 MB',
  action: 'Unlock PDF',
  options: [{ id: 'pw', label: 'Current password', type: 'password', default: '', hint: 'Leave empty if the PDF opens without one but blocks printing or copying.' }],
  footnote: 'You need to know the password. This tool doesn’t crack passwords.',
  async run([f], o, { progress }) {
    await progress('Decrypting…');
    let bytes;
    try {
      ({ bytes } = await runQpdf(await readBytes(f), (i, out) => [...(o.pw ? [`--password=${o.pw}`] : []), '--decrypt', i, out]));
    } catch (e) {
      throw new Error(o.pw ? 'Couldn’t unlock the PDF. The password is probably wrong.' : 'This PDF needs a password to open. Enter it above.');
    }
    return [{ name: rename(f.name, '-unlocked', 'pdf'), blob: pdfBlob(bytes) }];
  },
};

export default [watermark, pageNumbers, metadata, flatten, protect, unlock];
