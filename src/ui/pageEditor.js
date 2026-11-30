// A scrolling page view with movable/resizable overlay items (signatures, text, boxes…).
// Used by Sign, Edit, Redact and Crop. Item positions are stored in "scale 1" units
// (PDF points in upright page space), so they don't depend on the zoom level.
import { h, openPdfjs, readBytes } from '../lib/utils.js';

let nextId = 1;

export async function createPageEditor(container, file, { maxWidth = 820, onSelect, onChange, onPageClick, onPageDrag } = {}) {
  const bytes = await readBytes(file);
  const doc = await openPdfjs(bytes);
  const pagesEl = h('div', { class: 'editor-pages' });
  container.append(pagesEl);

  const avail = Math.min(maxWidth, Math.max(320, pagesEl.clientWidth - 40));
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const scale = avail / base.width;
    const viewport = page.getViewport({ scale });
    // The canvas gets its pixel buffer only when the page is drawn (see below), so long
    // documents don't reserve memory for pages nobody has scrolled to.
    const canvas = h('canvas', { width: 0, height: 0, style: { width: `${viewport.width}px`, height: `${viewport.height}px` } });
    const wrap = h('div', { class: 'page-wrap', style: { width: `${viewport.width}px`, height: `${viewport.height}px` } },
      h('span', { class: 'page-no' }, `Page ${i}`), canvas);
    pagesEl.append(wrap);
    pages.push({ index: i - 1, page, base, viewport, scale, wrap, canvas, rendered: false, task: null });
  }

  // Draw pages as they come near the screen, and free pages far away (keeps phones from
  // running out of memory on long documents). Sharpness is capped at 2x pixel density.
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const p = pages.find((x) => x.wrap === e.target);
      if (!p) continue;
      if (e.isIntersecting && !p.rendered) {
        p.rendered = true;
        const vp = p.page.getViewport({ scale: p.scale * dpr });
        p.canvas.width = Math.floor(vp.width);
        p.canvas.height = Math.floor(vp.height);
        p.task = p.page.render({ canvas: p.canvas, canvasContext: p.canvas.getContext('2d'), viewport: vp });
        p.task.promise.catch(() => {}); // cancelled when scrolled away
      } else if (!e.isIntersecting && p.rendered) {
        p.task?.cancel();
        p.rendered = false;
        p.canvas.width = p.canvas.height = 0;
      }
    }
  // Desktop: pages scroll inside their own box. Phones: they scroll with the page.
  }, { root: getComputedStyle(pagesEl).overflowY === 'visible' ? null : pagesEl, rootMargin: '1200px' });
  pages.forEach((p) => io.observe(p.wrap));

  const items = [];
  let selected = null;
  let armed = null; // { type, ...defaults } waiting for a click on a page

  function select(item) {
    selected = item;
    items.forEach((it) => it.el.classList.toggle('sel', it === item));
    onSelect?.(item);
  }

  function layout(it) {
    const p = pages[it.page];
    Object.assign(it.el.style, {
      left: `${it.x * p.scale}px`, top: `${it.y * p.scale}px`, width: `${it.w * p.scale}px`, height: `${it.h * p.scale}px`,
    });
    if (it.type === 'text') {
      const t = it.el.querySelector('.txt');
      t.textContent = it.text;
      Object.assign(t.style, { fontSize: `${it.size * p.scale}px`, color: it.color, fontWeight: it.bold ? '700' : '400' });
    }
    if (it.type === 'image') it.el.querySelector('img').src = it.src;
    if (['rect', 'highlight', 'whiteout', 'redact'].includes(it.type)) {
      const s = it.el.style;
      s.background = it.type === 'redact' ? '#000' : it.type === 'whiteout' ? '#fff' : it.type === 'highlight' ? 'rgb(255 230 0 / 45%)' : (it.fill ?? 'transparent');
      s.outline = it.type === 'rect' ? `${Math.max(1, (it.stroke ?? 2) * p.scale)}px solid ${it.color ?? '#dc2626'}` : it.type === 'whiteout' ? '1px solid #ddd' : 'none';
      s.outlineOffset = '0';
    }
  }

  function add(spec) {
    const it = { id: nextId++, ...spec };
    const resize = h('div', { class: 'resize' });
    const del = h('button', { class: 'del', title: 'Delete', onclick: (e) => { e.stopPropagation(); remove(it); } }, '✕');
    it.el = h('div', { class: `overlay-item${it.type === 'crop' ? ' crop-box' : ''}` },
      it.type === 'image' ? h('img', { alt: '', draggable: false }) : null,
      it.type === 'text' ? h('div', { class: 'txt' }) : null,
      it.type === 'crop' ? null : del, resize);
    pages[it.page].wrap.append(it.el);
    layout(it);
    enableDrag(it, resize);
    items.push(it);
    select(it);
    onChange?.(items);
    return it;
  }

  function remove(it) {
    it.el.remove();
    items.splice(items.indexOf(it), 1);
    if (selected === it) select(null);
    onChange?.(items);
  }

  function update(it, patch) {
    Object.assign(it, patch);
    if (it.type === 'text' && ('text' in patch || 'size' in patch || 'bold' in patch)) autoSizeText(it);
    layout(it);
    onChange?.(items);
  }

  function autoSizeText(it) {
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = `${it.bold ? 'bold ' : ''}${it.size}px Helvetica, Arial, sans-serif`;
    const lines = String(it.text).split('\n');
    it.w = Math.max(...lines.map((l) => ctx.measureText(l).width), 10) + 2;
    it.h = lines.length * it.size * 1.15 + 2;
  }

  function enableDrag(it, handle) {
    let start = null;
    const onDown = (e, mode) => {
      e.preventDefault(); e.stopPropagation();
      select(it);
      const p = pages[it.page];
      start = { mode, sx: e.clientX, sy: e.clientY, x: it.x, y: it.y, w: it.w, h: it.h, scale: p.scale };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp, { once: true });
    };
    const onMove = (e) => {
      const p = pages[it.page];
      const dx = (e.clientX - start.sx) / start.scale, dy = (e.clientY - start.sy) / start.scale;
      if (start.mode === 'move') {
        it.x = clamp(start.x + dx, -it.w * 0.5, p.base.width - it.w * 0.5);
        it.y = clamp(start.y + dy, -it.h * 0.5, p.base.height - it.h * 0.5);
      } else {
        let w = Math.max(8, start.w + dx), hh = Math.max(6, start.h + dy);
        if (it.keepRatio) hh = w * (start.h / start.w);
        if (it.type === 'text') { // resizing text scales the font
          const k = w / start.w; it.size = Math.max(4, (start.size ??= it.size) * k); autoSizeText(it);
        } else { it.w = w; it.h = hh; }
      }
      layout(it);
    };
    const onUp = () => { window.removeEventListener('pointermove', onMove); start = null; onChange?.(items); onSelect?.(it); };
    it.el.addEventListener('pointerdown', (e) => onDown(e, 'move'));
    handle.addEventListener('pointerdown', (e) => onDown(e, 'resize'));
  }

  // Clicks / drags on a page: place an armed item, or start drawing a box.
  for (const p of pages) {
    p.wrap.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.overlay-item')) return;
      const r = p.wrap.getBoundingClientRect();
      const x = (e.clientX - r.left) / p.scale, y = (e.clientY - r.top) / p.scale;
      if (armed?.drawBox) {
        e.preventDefault();
        const spec = armed;
        const it = add({ ...spec, page: p.index, x, y, w: 1, h: 1 });
        const move = (ev) => {
          const cx = (ev.clientX - r.left) / p.scale, cy = (ev.clientY - r.top) / p.scale;
          it.x = Math.min(x, cx); it.y = Math.min(y, cy); it.w = Math.abs(cx - x); it.h = Math.abs(cy - y);
          layout(it);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', () => {
          window.removeEventListener('pointermove', move);
          if (it.w < 4 && it.h < 4) { it.w = spec.defaultW ?? 120; it.h = spec.defaultH ?? 24; layout(it); }
          onChange?.(items); onSelect?.(it);
        }, { once: true });
        return;
      }
      if (armed) {
        const spec = { ...armed };
        delete spec.once;
        const w = spec.w ?? 150, hh = spec.h ?? 50;
        const it = add({ ...spec, page: p.index, x: x - w / 2, y: y - hh / 2, w, h: hh });
        if (it.type === 'text') { autoSizeText(it); it.x = x; it.y = y - it.h / 2; layout(it); }
        if (armed.once !== false) setArmed(null);
        return;
      }
      if (onPageDrag) return onPageDrag(p, x, y, e);
      select(null);
      onPageClick?.(p, x, y);
    });
  }

  function setArmed(spec) {
    armed = spec;
    pages.forEach((p) => p.wrap.classList.toggle('armed', !!spec));
  }

  const onKey = (e) => {
    if (!selected || selected.type === 'crop') return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && !/input|textarea|select/i.test(document.activeElement?.tagName)) {
      e.preventDefault(); remove(selected);
    }
  };
  window.addEventListener('keydown', onKey);

  return {
    doc, bytes, pages, items, add, remove, update, select, layout, setArmed,
    get selected() { return selected; },
    get armed() { return armed; },
    /** Which page is mostly in view (for "add to current page" buttons). */
    currentPage() {
      const top = pagesEl.getBoundingClientRect().top;
      let best = pages[0];
      for (const p of pages) if (p.wrap.getBoundingClientRect().top - top < 200) best = p;
      return best;
    },
    destroy() { io.disconnect(); window.removeEventListener('keydown', onKey); doc.destroy(); },
  };
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/**
 * Writes overlay items into the PDF with pdf-lib. Pages with redaction boxes are first
 * replaced by a flat image with the boxes burned in, so the covered text is truly gone.
 */
export async function applyOverlays(bytes, editor, { rasterDpi = 200, progress } = {}) {
  const P = await import('../lib/cdn.js').then((m) => m.lib.pdfLib());
  const { openPdfLib, drawTextSmart, viewRectToPdf, renderPage, canvasToBlob, hexToRgb } = await import('../lib/utils.js');
  const out = await openPdfLib(bytes);
  const fonts = {};
  const imgCache = new Map();
  const items = editor.items.filter((it) => it.type !== 'crop');

  // 1. True redaction: flatten affected pages to images with black boxes burned in.
  const redactPages = [...new Set(items.filter((it) => it.type === 'redact').map((it) => it.page))];
  for (const [k, pi] of redactPages.entries()) {
    await progress?.(`Redacting page ${pi + 1}…`, k / redactPages.length);
    const p = editor.pages[pi];
    const { canvas, viewport } = await renderPage(p.page, rasterDpi / 72);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#000';
    for (const it of items) {
      if (it.page === pi && it.type === 'redact') ctx.fillRect(it.x * viewport.scale, it.y * viewport.scale, it.w * viewport.scale, it.h * viewport.scale);
    }
    const jpg = await out.embedJpg(await (await canvasToBlob(canvas, 'image/jpeg', 0.9)).arrayBuffer());
    canvas.width = canvas.height = 0;
    const vp1 = p.page.getViewport({ scale: 1 });
    const fresh = out.insertPage(pi, [vp1.width, vp1.height]);
    fresh.drawImage(jpg, { x: 0, y: 0, width: vp1.width, height: vp1.height });
    out.removePage(pi + 1);
  }

  // 2. Everything else is drawn on top as real PDF content.
  for (const it of items) {
    if (it.type === 'redact') continue;
    const vp1 = editor.pages[it.page].page.getViewport({ scale: 1 });
    // a flattened page is upright with no offset
    const vp = redactPages.includes(it.page) ? { scale: 1, rotation: 0, convertToPdfPoint: (x, y) => [x, vp1.height - y] } : vp1;
    const page = out.getPage(it.page);
    const r = viewRectToPdf(vp, it.x, it.y, it.w, it.h);
    const rotate = P.degrees(r.rotate);
    if (it.type === 'image') {
      let img = imgCache.get(it.src);
      if (!img) {
        const data = await (await fetch(it.src)).arrayBuffer();
        img = it.src.startsWith('data:image/jpeg') ? await out.embedJpg(data) : await out.embedPng(data);
        imgCache.set(it.src, img);
      }
      page.drawImage(img, { x: r.x, y: r.y, width: r.width, height: r.height, rotate });
    } else if (it.type === 'text') {
      await drawTextSmart(out, page, it.text, { x: r.x, y: r.y, size: it.size, color: it.color, bold: it.bold, rotate: r.rotate, font: fonts });
    } else {
      const opts = { x: r.x, y: r.y, width: r.width, height: r.height, rotate };
      if (it.type === 'whiteout') Object.assign(opts, { color: P.rgb(1, 1, 1) });
      else if (it.type === 'highlight') Object.assign(opts, { color: P.rgb(1, 0.9, 0), opacity: 0.4, blendMode: P.BlendMode.Multiply });
      else Object.assign(opts, { borderColor: await hexToRgb(it.color ?? '#dc2626'), borderWidth: it.stroke ?? 2, ...(it.fill ? { color: await hexToRgb(it.fill) } : {}) });
      page.drawRectangle(opts);
    }
  }
  return redactPages.length ? cleanCopy(out, P) : out;
}

/**
 * Builds a brand-new PDF holding only the visible pages. pdf-lib otherwise keeps every
 * object of the original file, so the text of a redacted page would still be inside the
 * saved file, along with the title/author, bookmarks, attachments, hidden form values,
 * document scripts and accessibility tags. The new file has none of those.
 */
async function cleanCopy(src, P) {
  const { PDFName, PDFArray, PDFDict, PDFRef } = P;
  // Form fields: draw their current values into the page, then drop the form itself
  // (field objects link across pages and could pull removed pages back in).
  try { src.getForm().flatten(); } catch { /* no form */ }
  // Annotations may point back at pages (/P, internal links): cut those links so that
  // copying a page never drags along the original, un-redacted pages.
  for (const page of src.getPages()) {
    const annots = page.node.lookup(PDFName.of('Annots'));
    if (!(annots instanceof PDFArray)) continue;
    for (const ref of annots.asArray()) {
      const a = ref instanceof PDFRef ? src.context.lookup(ref) : ref;
      if (!(a instanceof PDFDict)) continue;
      a.delete(PDFName.of('P'));
      a.delete(PDFName.of('Dest'));
      a.delete(PDFName.of('Parent'));
      const action = a.lookup(PDFName.of('A'));
      if (action instanceof PDFDict && action.lookup(PDFName.of('S'))?.asString?.() !== '/URI') a.delete(PDFName.of('A'));
    }
  }
  const clean = await P.PDFDocument.create({ updateMetadata: false });
  const pages = await clean.copyPages(src, src.getPageIndices());
  pages.forEach((p) => clean.addPage(p));
  return clean;
}
