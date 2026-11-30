// Organize, Fill form, Compare, Scan to PDF.
import { lib } from '../lib/cdn.js';
import {
  h, getPdfLib, openPdfjs, openPdfLib, readBytes, renderPage, pdfBlob, rename, canvasToBlob,
} from '../lib/utils.js';
import { makeProgress, buildField } from '../ui/toolPage.js';
import { extractLines } from './convert.js';

const PDF = { accept: '.pdf,application/pdf', acceptLabel: 'PDF' };

async function busy(btn, box, fn) {
  btn.disabled = true;
  const prog = makeProgress();
  box.replaceChildren(prog.el);
  try { await fn(prog.set); } catch (e) { console.error(e); box.replaceChildren(h('div', { class: 'error' }, e.message)); btn.disabled = false; }
}

/* ---------------- Organize ---------------- */

export const organize = {
  id: 'organize', cat: 'organize', icon: '▦', title: 'Organize PDF',
  desc: 'Reorder, rotate, delete, duplicate and add pages visually.', keywords: 'sort reorder arrange move pages thumbnails', ...PDF,
  multiple: true,
  async workspace(el, ctx) {
    const sources = []; // { file, bytes, pdfjs }
    let tiles = []; // { id, src, page, rot, blank }
    let nextId = 1;
    const selected = new Set();
    const grid = h('div', { class: 'pages-grid' });
    const status = h('span', { class: 'muted' });
    const progressBox = h('div');
    const thumbs = new Map();

    async function addSource(file) {
      const bytes = await readBytes(file);
      const pdfjs = await openPdfjs(bytes);
      const src = sources.push({ file, bytes, pdfjs }) - 1;
      for (let i = 0; i < pdfjs.numPages; i++) tiles.push({ id: nextId++, src, page: i, rot: 0 });
    }
    for (const f of ctx.files) await addSource(f);

    function thumb(t) {
      const key = `${t.src}:${t.page}`;
      if (!thumbs.has(key)) {
        thumbs.set(key, (async () => {
          const page = await sources[t.src].pdfjs.getPage(t.page + 1);
          const vp = page.getViewport({ scale: 1 });
          const { canvas } = await renderPage(page, 150 / Math.max(vp.width, vp.height) * 1.5);
          return canvas.toDataURL('image/jpeg', 0.8);
        })());
      }
      return thumbs.get(key);
    }

    const io = new IntersectionObserver((entries) => entries.forEach((e) => {
      if (!e.isIntersecting) return;
      const img = e.target.querySelector('img[data-key]');
      if (img && !img.src) {
        const t = tiles.find((x) => x.id === +e.target.dataset.id);
        if (t) thumb(t).then((u) => { img.src = u; });
      }
    }), { rootMargin: '300px' });

    function draw() {
      io.disconnect();
      grid.replaceChildren(...tiles.map((t, i) => {
        const frame = h('div', { class: 'frame' },
          t.blank ? h('div', { class: 'blank', style: { transform: `rotate(${t.rot}deg)` } }, 'Blank')
            : h('img', { 'data-key': `${t.src}:${t.page}`, alt: '', style: { transform: `rotate(${t.rot}deg)` } }));
        const tile = h('div', { class: `page-tile${selected.has(t.id) ? ' selected' : ''}`, 'data-id': t.id,
          onclick: (e) => { if (e.target.closest('.tools')) return; selected.has(t.id) ? selected.delete(t.id) : selected.add(t.id); draw(); } },
          h('div', { class: 'tools' },
            h('button', { class: 'icon-btn', title: 'Rotate left', onclick: () => { t.rot = (t.rot + 270) % 360; draw(); } }, '↺'),
            h('button', { class: 'icon-btn', title: 'Rotate right', onclick: () => { t.rot = (t.rot + 90) % 360; draw(); } }, '↻'),
            h('button', { class: 'icon-btn', title: 'Duplicate', onclick: () => { tiles.splice(i + 1, 0, { ...t, id: nextId++ }); draw(); } }, '⧉'),
            h('button', { class: 'icon-btn', title: 'Add blank page after', onclick: () => { tiles.splice(i + 1, 0, { id: nextId++, blank: true, rot: 0, sizeOf: t }); draw(); } }, '＋'),
            h('button', { class: 'icon-btn', title: 'Delete', onclick: () => { tiles = tiles.filter((x) => x !== t); selected.delete(t.id); draw(); } }, '🗑'),
          ),
          frame,
          h('div', { class: 'label' }, t.blank ? `${i + 1} · blank` : `${i + 1} · ${sources.length > 1 ? `${sources[t.src].file.name} p${t.page + 1}` : `page ${t.page + 1}`}`),
        );
        io.observe(tile);
        return tile;
      }));
      status.textContent = `${tiles.length} page${tiles.length === 1 ? '' : 's'}${selected.size ? ` · ${selected.size} selected` : ''}`;
    }

    const Sortable = await lib.sortable();
    Sortable.create(grid, {
      animation: 150, filter: '.tools',
      onEnd: () => {
        const order = [...grid.children].map((c) => +c.dataset.id);
        tiles.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
        draw();
      },
    });

    const sel = () => tiles.filter((t) => selected.has(t.id));
    const addInput = h('input', { type: 'file', accept: '.pdf,application/pdf', multiple: true, hidden: true, onchange: async (e) => {
      for (const f of e.target.files) { try { await addSource(f); } catch (err) { alert(`${f.name}: ${err.message}`); } }
      addInput.value = ''; draw();
    } });
    const saveBtn = h('button', { class: 'btn primary', onclick: () => busy(saveBtn, progressBox, async (progress) => {
      if (!tiles.length) throw new Error('There are no pages left.');
      const P = await getPdfLib();
      const out = await P.PDFDocument.create();
      const libDocs = [];
      for (const [k, t] of tiles.entries()) {
        await progress(`Building page ${k + 1} of ${tiles.length}…`, k / tiles.length);
        if (t.blank) {
          const ref = t.sizeOf && !t.sizeOf.blank ? (await sources[t.sizeOf.src].pdfjs.getPage(t.sizeOf.page + 1)).getViewport({ scale: 1 }) : { width: 595.28, height: 841.89 };
          out.addPage([ref.width, ref.height]).setRotation(P.degrees(t.rot));
          continue;
        }
        libDocs[t.src] ??= await openPdfLib(sources[t.src].bytes);
        const [p] = await out.copyPages(libDocs[t.src], [t.page]);
        p.setRotation(P.degrees((p.getRotation().angle + t.rot) % 360));
        out.addPage(p);
      }
      const blob = pdfBlob(await out.save({ useObjectStreams: true }));
      io.disconnect();
      sources.forEach((s) => s.pdfjs.destroy());
      ctx.finish([{ name: rename(sources[0].file.name, '-organized', 'pdf'), blob }]);
    }) }, 'Save PDF');

    el.append(h('div', { class: 'panel' },
      h('div', { class: 'row', style: { justifyContent: 'space-between' } },
        h('div', { class: 'row' },
          h('button', { class: 'btn small', onclick: () => addInput.click() }, '+ Add PDF'), addInput,
          h('button', { class: 'btn small', onclick: () => { tiles.push({ id: nextId++, blank: true, rot: 0, sizeOf: tiles[tiles.length - 1] }); draw(); } }, '+ Blank page'),
          h('button', { class: 'btn small', onclick: () => { (selected.size ? sel() : tiles).forEach((t) => { t.rot = (t.rot + 270) % 360; }); draw(); } }, '↺ Rotate'),
          h('button', { class: 'btn small', onclick: () => { (selected.size ? sel() : tiles).forEach((t) => { t.rot = (t.rot + 90) % 360; }); draw(); } }, '↻ Rotate'),
          h('button', { class: 'btn small danger', onclick: () => { if (!selected.size) return alert('Click pages to select them first.'); tiles = tiles.filter((t) => !selected.has(t.id)); selected.clear(); draw(); } }, 'Delete selected'),
          h('button', { class: 'btn small', onclick: () => { tiles.reverse(); draw(); } }, 'Reverse order'),
          h('button', { class: 'btn small', onclick: () => { if (selected.size === tiles.length) selected.clear(); else tiles.forEach((t) => selected.add(t.id)); draw(); } }, 'Select all'),
        ),
        status,
      ),
      h('p', { class: 'muted', style: { fontSize: '13px', margin: '10px 0 0' } }, 'Drag pages to reorder. Click to select. Hover a page for more actions. Rotate buttons apply to the selected pages, or all pages if none are selected.'),
      grid,
      h('div', { class: 'row end', style: { marginTop: '18px' } }, progressBox, saveBtn),
    ));
    draw();
  },
};

/* ---------------- Fill form ---------------- */

export const fillForm = {
  id: 'fill-form', cat: 'edit', icon: 'FORM', title: 'Fill PDF form',
  desc: 'Fill in the fields of a fillable PDF form.', keywords: 'acroform fields fillable', ...PDF,
  async workspace(el, ctx) {
    const [file] = ctx.files;
    const P = await getPdfLib();
    const doc = await openPdfLib(await readBytes(file));
    const form = doc.getForm();
    const fields = form.getFields();
    if (!fields.length) {
      el.append(h('div', { class: 'panel' }, h('p', {}, 'This PDF has no fillable form fields.'),
        h('p', { class: 'muted' }, 'To write on a non-fillable PDF, use “Edit PDF” to add text anywhere on the page.'),
        h('div', { class: 'row' }, h('a', { class: 'btn primary', href: '#/edit' }, 'Open Edit PDF'), h('button', { class: 'btn', onclick: ctx.reset }, 'Choose another file'))));
      return;
    }
    const list = h('div', { class: 'form-fields' });
    const setters = [];
    for (const f of fields) {
      const name = f.getName();
      const label = h('label', {}, name.replace(/[._]/g, ' '));
      let control;
      try {
        if (f instanceof P.PDFTextField) {
          const multi = f.isMultiline();
          control = h(multi ? 'textarea' : 'input', { type: 'text', maxlength: f.getMaxLength() ?? undefined, disabled: f.isReadOnly() });
          control.value = f.getText() ?? '';
          if (multi) control.style.minHeight = '70px';
          setters.push(() => f.setText(control.value));
        } else if (f instanceof P.PDFCheckBox) {
          control = h('input', { type: 'checkbox', checked: f.isChecked(), disabled: f.isReadOnly() });
          setters.push(() => (control.checked ? f.check() : f.uncheck()));
          list.append(h('div', { class: 'field check' }, control, label));
          continue;
        } else if (f instanceof P.PDFDropdown || f instanceof P.PDFOptionList) {
          const cur = f.getSelected();
          control = h('select', { disabled: f.isReadOnly() }, h('option', { value: '' }, '—'), f.getOptions().map((o) => h('option', { value: o, selected: cur.includes(o) }, o)));
          setters.push(() => (control.value ? f.select(control.value) : f.clear()));
        } else if (f instanceof P.PDFRadioGroup) {
          const cur = f.getSelected();
          const group = `rg-${name}`;
          control = h('div', { class: 'seg' }, f.getOptions().map((o) => h('label', { class: 'row', style: { gap: '4px' } },
            h('input', { type: 'radio', name: group, value: o, checked: cur === o }), o)));
          setters.push(() => { const v = control.querySelector('input:checked')?.value; if (v) f.select(v); });
        } else continue; // buttons, signatures
      } catch (e) { console.warn('field skipped', name, e); continue; }
      list.append(h('div', { class: 'field' }, label, control));
    }
    const opts = { flatten: false };
    const progressBox = h('div');
    const saveBtn = h('button', { class: 'btn primary big', onclick: () => busy(saveBtn, progressBox, async () => {
      setters.forEach((s) => { try { s(); } catch (e) { console.warn(e); } });
      if (opts.flatten) form.flatten();
      ctx.finish([{ name: rename(file.name, '-filled', 'pdf'), blob: pdfBlob(await doc.save()) }]);
    }) }, 'Save filled PDF');
    el.append(h('div', { class: 'layout' },
      h('div', { class: 'panel options' }, h('h2', {}, `${fields.length} form field${fields.length === 1 ? '' : 's'}`), list),
      h('div', { class: 'panel options' },
        buildField({ id: 'flatten', label: 'Flatten after filling (no more editing)', type: 'checkbox' }, opts),
        h('div', { class: 'note' }, 'Fields are listed in the order the PDF stores them. Characters outside Western European languages may not display in some viewers.'),
        saveBtn, progressBox)));
  },
};

/* ---------------- Compare ---------------- */

export const compare = {
  id: 'compare', cat: 'edit', icon: 'A≠B', title: 'Compare PDF',
  desc: 'Spot the differences between two versions of a PDF.', keywords: 'diff difference version changes', ...PDF, size: '~30 KB',
  multiple: true, minFiles: 2, maxFiles: 2, noAutoDownload: true,
  async workspace(el, ctx) {
    if (ctx.files.length < 2) {
      el.append(h('div', { class: 'panel' }, h('p', {}, 'Choose two PDFs to compare (the old version first).'), h('button', { class: 'btn primary', onclick: ctx.reset }, 'Choose files')));
      return;
    }
    const [fa, fb] = ctx.files;
    const [A, B] = await Promise.all([openPdfjs(await readBytes(fa)), openPdfjs(await readBytes(fb))]);
    const pages = Math.max(A.numPages, B.numPages);
    const state = { mode: 'visual', page: 1 };
    const view = h('div');
    const textCache = new Map();
    const pageText = async (doc, i) => {
      const key = `${doc === A ? 'A' : 'B'}${i}`;
      if (!textCache.has(key)) textCache.set(key, i <= doc.numPages ? extractLines(await doc.getPage(i)).then((r) => r.lines.map((l) => l.text).join('\n')) : Promise.resolve(''));
      return textCache.get(key);
    };

    async function render() {
      view.replaceChildren(h('div', { class: 'muted' }, 'Comparing…'));
      if (state.mode === 'text') {
        const Diff = await lib.diff();
        const out = h('div', { class: 'diff-text' });
        let changes = 0;
        for (let i = 1; i <= pages; i++) {
          const parts = Diff.diffWordsWithSpace(await pageText(A, i), await pageText(B, i));
          if (!parts.some((p) => p.added || p.removed)) continue;
          changes++;
          out.append(h('div', { style: { fontWeight: 700, margin: '10px 0 4px', fontFamily: 'system-ui' } }, `Page ${i}`));
          for (const p of parts) out.append(p.added ? h('ins', {}, p.value) : p.removed ? h('del', {}, p.value) : collapse(p.value));
        }
        view.replaceChildren(
          h('div', { class: 'legend' }, h('span', {}, h('i', { style: { background: '#fecaca' } }), `Only in ${fa.name}`), h('span', {}, h('i', { style: { background: '#bbf7d0' } }), `Only in ${fb.name}`)),
          changes ? out : h('p', {}, '✅ No text differences found.'),
        );
        return;
      }
      const i = state.page;
      const draw = async (doc) => (i <= doc.numPages ? (await renderPage(await doc.getPage(i), 1.4)).canvas : null);
      const [ca, cb] = await Promise.all([draw(A), draw(B)]);
      const w = Math.max(ca?.width ?? 0, cb?.width ?? 0), hh = Math.max(ca?.height ?? 0, cb?.height ?? 0);
      const get = (c) => { const t = Object.assign(document.createElement('canvas'), { width: w, height: hh }); const x = t.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, hh); if (c) x.drawImage(c, 0, 0); return x.getImageData(0, 0, w, hh); };
      const da = get(ca), db = get(cb);
      const out = new ImageData(w, hh);
      let diff = 0;
      for (let k = 0; k < da.data.length; k += 4) {
        const la = (da.data[k] + da.data[k + 1] + da.data[k + 2]) / 3, lb = (db.data[k] + db.data[k + 1] + db.data[k + 2]) / 3;
        let r, g, b;
        if (Math.abs(la - lb) > 48) {
          diff++;
          if (la < lb) { r = 220; g = 38; b = 38; } else { r = 22; g = 163; b = 74; }
        } else { const v = 255 - (255 - Math.min(la, lb)) * 0.35; r = g = b = v; }
        out.data[k] = r; out.data[k + 1] = g; out.data[k + 2] = b; out.data[k + 3] = 255;
      }
      const c = Object.assign(document.createElement('canvas'), { width: w, height: hh, class: 'compare-canvas' });
      c.className = 'compare-canvas';
      c.getContext('2d').putImageData(out, 0, 0);
      const pct = (diff / (w * hh)) * 100;
      view.replaceChildren(
        h('div', { class: 'row', style: { justifyContent: 'space-between', marginBottom: '8px' } },
          h('div', { class: 'legend' }, h('span', {}, h('i', { style: { background: '#dc2626' } }), `Only in ${fa.name}`), h('span', {}, h('i', { style: { background: '#16a34a' } }), `Only in ${fb.name}`)),
          h('strong', {}, !ca || !cb ? `Page ${i} only exists in ${ca ? fa.name : fb.name}` : diff ? `${pct < 0.01 ? '<0.01' : pct.toFixed(2)}% of the page differs` : '✅ Pages look identical'),
        ),
        c,
      );
    }
    const collapse = (s) => (s.length > 400 ? `${s.slice(0, 180)} … ${s.slice(-180)}` : s);

    const pageSel = h('select', { onchange: (e) => { state.page = +e.target.value; render(); } },
      Array.from({ length: pages }, (_, i) => h('option', { value: i + 1 }, `Page ${i + 1}`)));
    const pageField = h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: () => { if (state.page > 1) { pageSel.value = --state.page; render(); } } }, '‹'), pageSel,
      h('button', { class: 'btn small', onclick: () => { if (state.page < pages) { pageSel.value = ++state.page; render(); } } }, '›'));
    const modeField = buildField({ id: 'mode', label: 'Compare', type: 'seg', choices: [{ value: 'visual', label: 'Visual (overlay)' }, { value: 'text', label: 'Text changes' }] }, state,
      () => { pageField.style.visibility = state.mode === 'visual' ? 'visible' : 'hidden'; render(); });
    el.append(h('div', { class: 'panel' },
      h('div', { class: 'row', style: { justifyContent: 'space-between', alignItems: 'end', marginBottom: '14px' } },
        modeField, pageField,
        h('div', { class: 'muted', style: { fontSize: '13px' } }, `Old: ${fa.name} (${A.numPages} p) · New: ${fb.name} (${B.numPages} p)`),
        h('button', { class: 'btn small', onclick: () => { A.destroy(); B.destroy(); ctx.reset(); } }, 'Compare other files'),
      ),
      view));
    render();
  },
};

/* ---------------- Scan to PDF ---------------- */

export const scan = {
  id: 'scan', cat: 'organize', icon: 'SCAN', title: 'Scan to PDF',
  desc: 'Use your camera or photos to make a clean PDF scan.', keywords: 'camera photo phone document', noFiles: true,
  async workspace(el, ctx) {
    const shots = []; // { canvas, filter, rot }
    const list = h('div', { class: 'pages-grid' });
    const video = h('video', { class: 'camera', autoplay: true, playsinline: true, muted: true });
    let stream = null;
    const camBox = h('div');
    const progressBox = h('div');
    const opts = { filter: 'doc', size: 'a4' };
    const FILTERS = { color: 'none', gray: 'grayscale(1)', doc: 'grayscale(1) contrast(1.8) brightness(1.15)' };

    const processed = (s) => {
      const rot = s.rot % 180 !== 0;
      const c = Object.assign(document.createElement('canvas'), { width: rot ? s.canvas.height : s.canvas.width, height: rot ? s.canvas.width : s.canvas.height });
      const x = c.getContext('2d');
      x.filter = FILTERS[s.filter ?? opts.filter];
      x.translate(c.width / 2, c.height / 2); x.rotate((s.rot * Math.PI) / 180);
      x.drawImage(s.canvas, -s.canvas.width / 2, -s.canvas.height / 2);
      return c;
    };
    const draw = () => {
      list.replaceChildren(...shots.map((s, i) => {
        const prev = processed(s);
        const small = Object.assign(document.createElement('canvas'), { width: 160, height: Math.round(160 * prev.height / prev.width) });
        small.getContext('2d').drawImage(prev, 0, 0, small.width, small.height);
        return h('div', { class: 'page-tile', 'data-i': i },
          h('div', { class: 'tools' },
            h('button', { class: 'icon-btn', title: 'Rotate', onclick: () => { s.rot = (s.rot + 90) % 360; draw(); } }, '↻'),
            h('button', { class: 'icon-btn', title: 'Delete', onclick: () => { shots.splice(i, 1); draw(); } }, '🗑')),
          h('div', { class: 'frame' }, small), h('div', { class: 'label' }, `Page ${i + 1}`));
      }));
      saveBtn.disabled = !shots.length;
    };
    const addCanvas = (c) => { shots.push({ canvas: c, rot: 0 }); draw(); };

    const startCam = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 2480 }, height: { ideal: 3508 } } });
        video.srcObject = stream;
        camBox.replaceChildren(video, h('div', { class: 'row', style: { marginTop: '10px' } },
          h('button', { class: 'btn primary', onclick: () => {
            const c = Object.assign(document.createElement('canvas'), { width: video.videoWidth, height: video.videoHeight });
            c.getContext('2d').drawImage(video, 0, 0);
            addCanvas(c);
          } }, '📸 Capture page'),
          h('button', { class: 'btn', onclick: stopCam }, 'Stop camera')));
      } catch (e) {
        camBox.replaceChildren(h('div', { class: 'error' }, `Camera not available: ${e.message}. You can add photos instead.`));
      }
    };
    const stopCam = () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; camBox.replaceChildren(); };
    const photoInput = h('input', { type: 'file', accept: 'image/*', capture: 'environment', multiple: true, hidden: true, onchange: async (e) => {
      for (const f of e.target.files) {
        const bmp = await createImageBitmap(f);
        const s = Math.min(1, 3000 / Math.max(bmp.width, bmp.height));
        const c = Object.assign(document.createElement('canvas'), { width: bmp.width * s, height: bmp.height * s });
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        addCanvas(c);
      }
      photoInput.value = '';
    } });

    const saveBtn = h('button', { class: 'btn primary big', disabled: true, onclick: () => busy(saveBtn, progressBox, async (progress) => {
      stopCam();
      const P = await getPdfLib();
      const doc = await P.PDFDocument.create();
      for (const [i, s] of shots.entries()) {
        await progress(`Adding page ${i + 1}…`, i / shots.length);
        const c = processed(s);
        const jpg = await doc.embedJpg(await (await canvasToBlob(c, 'image/jpeg', opts.filter === 'color' ? 0.85 : 0.8)).arrayBuffer());
        let pw, ph;
        if (opts.size === 'fit') { pw = c.width * 72 / 200; ph = c.height * 72 / 200; } // assume ~200 dpi
        else { [pw, ph] = opts.size === 'letter' ? [612, 792] : [595.28, 841.89]; if (c.width > c.height) [pw, ph] = [ph, pw]; }
        const k = Math.min(pw / c.width, ph / c.height);
        doc.addPage([pw, ph]).drawImage(jpg, { x: (pw - c.width * k) / 2, y: (ph - c.height * k) / 2, width: c.width * k, height: c.height * k });
      }
      ctx.finish([{ name: `scan-${new Date().toISOString().slice(0, 10)}.pdf`, blob: pdfBlob(await doc.save()) }]);
    }) }, 'Create PDF');

    el.append(h('div', { class: 'layout' },
      h('div', { class: 'panel' },
        h('div', { class: 'row' },
          h('button', { class: 'btn primary', onclick: startCam }, '📷 Use camera'),
          h('button', { class: 'btn', onclick: () => photoInput.click() }, '🖼 Add photos'), photoInput),
        h('div', { style: { marginTop: '12px' } }, camBox),
        list),
      h('div', { class: 'panel options' },
        h('h2', {}, 'Options'),
        buildField({ id: 'filter', label: 'Look', type: 'seg', choices: [{ value: 'doc', label: 'Black & white document' }, { value: 'gray', label: 'Grayscale' }, { value: 'color', label: 'Original colour' }] }, opts, draw),
        buildField({ id: 'size', label: 'Page size', type: 'seg', choices: [{ value: 'a4', label: 'A4' }, { value: 'letter', label: 'Letter' }, { value: 'fit', label: 'Same as photo' }] }, opts),
        h('div', { class: 'note' }, 'Tip: photograph on a dark, plain surface with good light. Hover a page to rotate or delete it.'),
        saveBtn, progressBox)));
    draw();
  },
};

export default [organize, fillForm, compare, scan];
