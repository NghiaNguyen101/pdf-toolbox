// Sign, Edit, Redact and Crop: tools built on the shared page editor.
import { lib } from '../lib/cdn.js';
import { h, pdfBlob, rename, getPdfjs, parsePages } from '../lib/utils.js';
import { createPageEditor, applyOverlays } from '../ui/pageEditor.js';
import { makeProgress, buildField } from '../ui/toolPage.js';

const PDF = { accept: '.pdf,application/pdf', acceptLabel: 'PDF' };

/* ---------------- shared bits ---------------- */

function editorShell(el) {
  const left = h('div');
  const side = h('div', { class: 'editor-side' });
  el.append(h('div', { class: 'editor' }, left, side));
  return { left, side };
}

/** Side-panel controls for the selected text item. */
function textProps(editor, it) {
  if (!it || it.type !== 'text') return null;
  const vals = { text: it.text, size: Math.round(it.size), color: it.color, bold: !!it.bold };
  const apply = () => editor.update(it, { ...vals });
  return h('div', { class: 'panel options' },
    h('h2', {}, 'Selected text'),
    buildField({ id: 'text', label: 'Text', type: 'textarea' }, vals, apply),
    buildField({ id: 'size', label: 'Size', type: 'range', min: 6, max: 72 }, vals, apply),
    buildField({ id: 'color', label: 'Colour', type: 'color' }, vals, apply),
    buildField({ id: 'bold', label: 'Bold', type: 'checkbox' }, vals, apply),
  );
}

function rectProps(editor, it) {
  if (!it || it.type !== 'rect') return null;
  const vals = { color: it.color ?? '#dc2626', stroke: it.stroke ?? 2, filled: !!it.fill, fill: it.fill ?? '#fde68a' };
  const apply = () => editor.update(it, { color: vals.color, stroke: vals.stroke, fill: vals.filled ? vals.fill : null });
  return h('div', { class: 'panel options' },
    h('h2', {}, 'Selected shape'),
    buildField({ id: 'color', label: 'Border colour', type: 'color' }, vals, apply),
    buildField({ id: 'stroke', label: 'Border width', type: 'range', min: 0, max: 12 }, vals, apply),
    buildField({ id: 'filled', label: 'Fill', type: 'checkbox' }, vals, apply),
    buildField({ id: 'fill', label: 'Fill colour', type: 'color' }, vals, apply),
  );
}

async function finishWith(editor, file, suffix, ctx, btn, progressBox, opts) {
  btn.disabled = true;
  const prog = makeProgress();
  progressBox.replaceChildren(prog.el);
  try {
    await prog.set('Saving your PDF…');
    const out = await applyOverlays(editor.bytes, editor, { progress: prog.set, ...opts });
    const blob = pdfBlob(await out.save());
    editor.destroy();
    ctx.finish([{ name: rename(file.name, suffix, 'pdf'), blob }]);
  } catch (e) {
    console.error(e);
    progressBox.replaceChildren(h('div', { class: 'error' }, e.message));
    btn.disabled = false;
  }
}

const today = () => new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

/* ---------------- signature creator ---------------- */

const SIG_FONTS = ['Dancing Script', 'Great Vibes', 'Caveat', 'Homemade Apple', 'Satisfy'];
let fontsLoaded = false;
function loadSigFonts() {
  if (fontsLoaded) return;
  fontsLoaded = true;
  const fam = SIG_FONTS.map((f) => `family=${f.replace(/ /g, '+')}`).join('&');
  document.head.append(h('link', { rel: 'stylesheet', href: `https://fonts.googleapis.com/css2?${fam}&display=swap` }));
}

/** Opens a modal to draw / type / upload a signature. Resolves to a trimmed PNG data URL (or null). */
export function signatureModal(title = 'Create your signature') {
  loadSigFonts();
  return new Promise((resolve) => {
    let tab = 'draw', color = '#111111', pad = null, typedFont = SIG_FONTS[0], uploadCanvas = null;
    const close = (v) => { pad?.off(); back.remove(); resolve(v); };
    const body = h('div');
    const tabs = h('div', { class: 'tabs' });
    const swatches = h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Colour'),
      ...['#111111', '#1d4ed8', '#b91c1c'].map((c) => h('button', { class: `swatch${c === color ? ' on' : ''}`, style: { background: c }, title: c,
        onclick: (e) => { color = c; swatches.querySelectorAll('.swatch').forEach((s) => s.classList.remove('on')); e.currentTarget.classList.add('on'); if (pad) { pad.penColor = c; recolorPad(); } drawTab(); } })));
    const recolorPad = () => {
      const data = pad.toData();
      data.forEach((g) => { g.penColor = color; });
      pad.fromData(data);
    };
    const back = h('div', { class: 'modal-back', onclick: (e) => e.target === back && close(null) },
      h('div', { class: 'modal' }, h('h2', {}, title), tabs, body, swatches,
        h('div', { class: 'row end' },
          h('button', { class: 'btn', onclick: () => close(null) }, 'Cancel'),
          h('button', { class: 'btn primary', onclick: async () => close(await result()) }, 'Use this'))));
    document.body.append(back);

    let typed = '';
    const drawTab = async () => {
      tabs.replaceChildren(...[['draw', 'Draw'], ['type', 'Type'], ['upload', 'Upload image']].map(([k, l]) =>
        h('button', { class: tab === k ? 'on' : '', onclick: () => { tab = k; pad?.off(); pad = null; drawTab(); } }, l)));
      if (tab === 'draw') {
        if (pad) return;
        const c = h('canvas', { class: 'sig-pad' });
        body.replaceChildren(c, h('div', { class: 'row', style: { marginTop: '6px' } },
          h('span', { class: 'muted', style: { fontSize: '13px' } }, 'Sign with your mouse, finger or stylus.'),
          h('button', { class: 'btn small', onclick: () => pad.clear() }, 'Clear')));
        const SignaturePad = await lib.signaturePad();
        const r = c.getBoundingClientRect();
        c.width = r.width * devicePixelRatio; c.height = r.height * devicePixelRatio;
        c.getContext('2d').scale(devicePixelRatio, devicePixelRatio);
        pad = new SignaturePad(c, { penColor: color, minWidth: 1, maxWidth: 3 });
      } else if (tab === 'type') {
        const prev = h('div', { class: 'sig-type-preview', style: { fontFamily: `'${typedFont}', cursive`, color } }, typed || 'Your Name');
        const input = h('input', { type: 'text', value: typed, placeholder: 'Type your name', oninput: (e) => { typed = e.target.value; prev.textContent = typed || 'Your Name'; } });
        const fonts = h('div', { class: 'seg' }, SIG_FONTS.map((f) => h('button', { type: 'button', class: f === typedFont ? 'on' : '', style: { fontFamily: `'${f}', cursive`, fontSize: '18px' },
          onclick: () => { typedFont = f; drawTab(); } }, 'Signature')));
        body.replaceChildren(h('div', { class: 'field' }, input), h('div', { style: { height: '10px' } }), prev, h('div', { style: { height: '10px' } }), fonts);
        setTimeout(() => input.focus(), 0);
      } else {
        const preview = h('div', { class: 'sig-type-preview', style: { height: '150px' } }, h('span', { class: 'muted', style: { fontSize: '14px' } }, 'No image yet'));
        const removeBg = { removeBg: true };
        const process = () => {
          if (!uploadCanvas) return;
          const c = cloneCanvas(uploadCanvas);
          if (removeBg.removeBg) knockOutWhite(c);
          preview.replaceChildren(Object.assign(c, { style: 'max-height:140px;max-width:100%' }));
          preview.dataset.ready = '1';
          preview._canvas = c;
        };
        const input = h('input', { type: 'file', accept: 'image/*', onchange: async (e) => {
          const f = e.target.files[0]; if (!f) return;
          const img = await createImageBitmap(f);
          const s = Math.min(1, 1200 / img.width);
          uploadCanvas = Object.assign(document.createElement('canvas'), { width: img.width * s, height: img.height * s });
          uploadCanvas.getContext('2d').drawImage(img, 0, 0, uploadCanvas.width, uploadCanvas.height);
          process();
        } });
        body.replaceChildren(h('div', { class: 'field' }, input), h('div', { style: { height: '10px' } }), preview,
          buildField({ id: 'removeBg', label: 'Remove white background', type: 'checkbox' }, removeBg, process));
        body._preview = preview;
      }
    };
    drawTab();

    async function result() {
      if (tab === 'draw') {
        if (!pad || pad.isEmpty()) return null;
        return trimCanvas(pad.canvas);
      }
      if (tab === 'type') {
        if (!typed.trim()) return null;
        await document.fonts.load(`80px '${typedFont}'`);
        const c = document.createElement('canvas');
        const cx = c.getContext('2d');
        cx.font = `80px '${typedFont}', cursive`;
        c.width = Math.ceil(cx.measureText(typed).width + 60); c.height = 160;
        cx.font = `80px '${typedFont}', cursive`;
        cx.fillStyle = color; cx.textBaseline = 'middle';
        cx.fillText(typed, 30, 80);
        return trimCanvas(c);
      }
      const c = body._preview?._canvas;
      return c ? trimCanvas(c) : null;
    }
  });
}

function cloneCanvas(src) {
  const c = Object.assign(document.createElement('canvas'), { width: src.width, height: src.height });
  c.getContext('2d').drawImage(src, 0, 0);
  return c;
}
function knockOutWhite(c) {
  const cx = c.getContext('2d');
  const d = cx.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < d.data.length; i += 4) {
    const l = (d.data[i] + d.data[i + 1] + d.data[i + 2]) / 3;
    if (l > 200) d.data[i + 3] = Math.max(0, 255 - (l - 200) * 4.6);
  }
  cx.putImageData(d, 0, 0);
}
/** Crops transparent margins away and returns a PNG data URL with its size. */
function trimCanvas(c) {
  const cx = c.getContext('2d');
  const { data, width, height } = cx.getImageData(0, 0, c.width, c.height);
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  const pad = 6;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(width - 1, x1 + pad); y1 = Math.min(height - 1, y1 + pad);
  const out = Object.assign(document.createElement('canvas'), { width: x1 - x0 + 1, height: y1 - y0 + 1 });
  out.getContext('2d').drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return { src: out.toDataURL('image/png'), w: out.width, h: out.height };
}

/* ---------------- Sign ---------------- */

export const sign = {
  id: 'sign', cat: 'edit', icon: 'SIGN', title: 'Sign PDF',
  desc: 'Draw, type or upload your signature and place it on the page.', keywords: 'signature initials esign', ...PDF, size: '~20 KB',
  async workspace(el, ctx) {
    const [file] = ctx.files;
    const { left, side } = editorShell(el);
    const sigs = [];
    const sigList = h('div', { class: 'row' });
    const props = h('div');
    const progressBox = h('div');
    const editor = await createPageEditor(left, file, {
      onSelect: (it) => props.replaceChildren(textProps(editor, it) ?? ''),
    });

    const tap = matchMedia('(pointer: coarse)').matches ? 'tap' : 'click';
    const hint = h('div', { class: 'note' }, `Create a signature, then ${tap} where it should go on the page. Drag to move it; use the blue corner to resize.`);
    const arm = (spec) => { editor.setArmed(spec); hint.textContent = `Now ${tap} on the page where it should go.`; };
    const addSig = async (kind) => {
      const s = await signatureModal(kind === 'initials' ? 'Create your initials' : 'Create your signature');
      if (!s) return;
      sigs.push(s);
      drawSigs();
      arm(sigSpec(s, kind === 'initials' ? 70 : 160));
    };
    const sigSpec = (s, width) => ({ type: 'image', src: s.src, w: width, h: width * (s.h / s.w), keepRatio: true });
    const drawSigs = () => sigList.replaceChildren(...sigs.map((s) =>
      h('button', { class: 'btn', style: { padding: '4px', background: '#fff' }, title: 'Click, then click on the page', onclick: () => arm(sigSpec(s, 160)) },
        h('img', { src: s.src, style: { height: '36px', maxWidth: '120px' } }))));

    const saveBtn = h('button', { class: 'btn primary big', onclick: () => {
      if (!editor.items.length) { hint.textContent = 'Add at least one signature or field first.'; return; }
      finishWith(editor, file, '-signed', ctx, saveBtn, progressBox);
    } }, 'Sign & download');

    side.append(
      h('div', { class: 'panel options' },
        h('h2', {}, 'Signing'),
        hint,
        h('div', { class: 'tool-row' },
          h('button', { class: 'btn', onclick: () => addSig('signature') }, '✍️ Signature'),
          h('button', { class: 'btn', onclick: () => addSig('initials') }, 'Initials'),
          h('button', { class: 'btn', onclick: () => arm({ type: 'text', text: today(), size: 12, color: '#111111' }) }, '📅 Date'),
          h('button', { class: 'btn', onclick: () => arm({ type: 'text', text: 'Your text', size: 12, color: '#111111' }) }, 'T  Text'),
        ),
        sigList,
      ),
      props,
      h('div', {}, saveBtn, progressBox),
    );
  },
};

/* ---------------- Edit ---------------- */

export const edit = {
  id: 'edit', cat: 'edit', icon: 'EDIT', title: 'Edit PDF',
  desc: 'Add text, shapes, highlights, images or white-out to any page.', keywords: 'annotate write add text image highlight whiteout', ...PDF,
  async workspace(el, ctx) {
    const [file] = ctx.files;
    const { left, side } = editorShell(el);
    const props = h('div');
    const progressBox = h('div');
    const hint = h('div', { class: 'note' }, 'Pick a tool, then click (or drag) on the page.');
    const btns = [];
    const editor = await createPageEditor(left, file, {
      onSelect: (it) => props.replaceChildren(textProps(editor, it) ?? rectProps(editor, it) ?? ''),
      onChange: () => { if (!editor?.armed) btns.forEach((x) => x.classList.remove('active')); },
    });
    const tool = (label, spec) => {
      const b = h('button', { class: 'btn', onclick: () => {
        const on = editor.armed !== spec;
        editor.setArmed(on ? spec : null);
        btns.forEach((x) => x.classList.remove('active'));
        if (on) b.classList.add('active');
        hint.textContent = on ? (spec.drawBox ? 'Drag on the page to draw. Tap the tool again to stop (and scroll again).' : 'Tap on the page to place it.') : 'Pick a tool, then tap (or drag) on the page.';
      } }, label);
      btns.push(b);
      return b;
    };
    const imgInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, onchange: async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const bmp = await createImageBitmap(f);
      const c = Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
      c.getContext('2d').drawImage(bmp, 0, 0);
      const src = c.toDataURL(f.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.92);
      const w = Math.min(200, bmp.width * 0.75);
      editor.setArmed({ type: 'image', src, w, h: w * (bmp.height / bmp.width), keepRatio: true });
      hint.textContent = 'Click on the page to place the image.';
      imgInput.value = '';
    } });
    const saveBtn = h('button', { class: 'btn primary big', onclick: () => {
      if (!editor.items.length) { hint.textContent = 'Nothing added yet.'; return; }
      finishWith(editor, file, '-edited', ctx, saveBtn, progressBox);
    } }, 'Save & download');
    side.append(
      h('div', { class: 'panel options' },
        h('h2', {}, 'Add to page'),
        hint,
        h('div', { class: 'tool-row' },
          tool('T  Text', { type: 'text', text: 'New text', size: 14, color: '#111111', once: true }),
          tool('▭ Rectangle', { type: 'rect', drawBox: true, color: '#dc2626', stroke: 2 }),
          tool('🖍 Highlight', { type: 'highlight', drawBox: true, defaultH: 16 }),
          tool('⬜ White-out', { type: 'whiteout', drawBox: true }),
          h('button', { class: 'btn', onclick: () => imgInput.click() }, '🖼 Image'),
          imgInput,
        ),
        h('div', { class: 'note' }, 'White-out only hides content visually. To truly remove text, use “Redact PDF”.'),
      ),
      props,
      h('div', {}, saveBtn, progressBox),
    );
  },
};

/* ---------------- Redact ---------------- */

export const redact = {
  id: 'redact', cat: 'security', icon: 'REDACT', title: 'Redact PDF',
  desc: 'Permanently black out sensitive text and images.', keywords: 'black out hide censor privacy gdpr', ...PDF,
  async workspace(el, ctx) {
    const [file] = ctx.files;
    const { left, side } = editorShell(el);
    const progressBox = h('div');
    const count = h('span', { class: 'muted' }, '0 areas marked');
    const editor = await createPageEditor(left, file, {
      onChange: (items) => { count.textContent = `${items.length} area${items.length === 1 ? '' : 's'} marked`; },
    });
    // On touch screens a finger drag must be able to scroll, so drawing is a toggle there.
    const touch = matchMedia('(pointer: coarse)').matches;
    const drawSpec = { type: 'redact', drawBox: true, once: false };
    const drawBtn = h('button', { class: 'btn', onclick: () => setDraw(!editor.armed) });
    const setDraw = (on) => {
      editor.setArmed(on ? drawSpec : null);
      drawBtn.classList.toggle('active', on);
      drawBtn.textContent = on ? '✏️ Drawing boxes — tap to stop' : '✏️ Draw boxes';
    };
    setDraw(!touch);
    const term = { q: '', whole: false };
    const found = h('div', { class: 'muted', style: { fontSize: '13px' } });
    const search = async () => {
      if (!term.q.trim()) return;
      const pdfjs = await getPdfjs();
      let n = 0;
      const needle = term.q.toLowerCase();
      for (const p of editor.pages) {
        const vp = p.page.getViewport({ scale: 1 });
        const tc = await p.page.getTextContent();
        for (const it of tc.items) {
          if (!it.str) continue;
          const hay = it.str.toLowerCase();
          let from = 0, k;
          while ((k = hay.indexOf(needle, from)) !== -1) {
            from = k + needle.length;
            if (term.whole && (/\w/.test(hay[k - 1] ?? '') || /\w/.test(hay[from] ?? ''))) continue;
            const t = pdfjs.Util.transform(vp.transform, it.transform);
            const fh = Math.hypot(t[2], t[3]);
            const cw = it.width / Math.max(1, it.str.length);
            editor.add({ type: 'redact', page: p.index, x: t[4] + k * cw - 1, y: t[5] - fh * 0.9, w: needle.length * cw + 2, h: fh * 1.15 });
            n++;
          }
        }
      }
      editor.select(null);
      found.textContent = n ? `Marked ${n} match${n === 1 ? '' : 'es'}.` : 'No matches (scanned pages have no text — draw boxes instead).';
    };
    const opts = { dpi: 200 };
    const saveBtn = h('button', { class: 'btn primary big', onclick: () => {
      if (!editor.items.length) { found.textContent = 'Mark at least one area first.'; return; }
      finishWith(editor, file, '-redacted', ctx, saveBtn, progressBox, { rasterDpi: opts.dpi });
    } }, 'Redact & download');
    side.append(
      h('div', { class: 'panel options' },
        h('h2', {}, 'Mark areas'),
        h('div', { class: 'note' }, touch
          ? 'Tap “Draw boxes”, then drag a finger over what to hide. Tap a box and its ✕ to remove it.'
          : 'Drag on the page to cover an area. Click a box and press Delete (or ✕) to remove it.'),
        drawBtn,
        count,
        buildField({ id: 'q', label: 'Find text to redact', type: 'text', placeholder: 'e.g. a name or account number' }, term),
        buildField({ id: 'whole', label: 'Whole words only', type: 'checkbox' }, term),
        h('button', { class: 'btn', onclick: search }, 'Find & mark all'),
        found,
      ),
      h('div', { class: 'panel options' },
        buildField({ id: 'dpi', label: 'Quality of redacted pages', type: 'seg', choices: [{ value: 150, label: 'Normal' }, { value: 200, label: 'High' }, { value: 300, label: 'Print' }] }, opts),
        h('div', { class: 'note warn' }, 'Pages with redactions are turned into flat images, so the hidden text can’t be copied or recovered. The saved file is rebuilt from scratch: the document title and author, bookmarks, attachments and fillable form fields are removed too.'),
      ),
      h('div', {}, saveBtn, progressBox),
    );
  },
};

/* ---------------- Crop ---------------- */

export const crop = {
  id: 'crop', cat: 'edit', icon: 'CROP', title: 'Crop PDF',
  desc: 'Trim the margins or cut pages down to an area.', keywords: 'trim margins cut', ...PDF,
  async workspace(el, ctx) {
    const [file] = ctx.files;
    const { left, side } = editorShell(el);
    const progressBox = h('div');
    const editor = await createPageEditor(left, file, {});
    editor.pages.forEach((p) => { p.wrap.style.overflow = 'hidden'; });
    const p0 = editor.pages[0];
    let box = editor.add({ type: 'crop', page: 0, x: p0.base.width * 0.08, y: p0.base.height * 0.08, w: p0.base.width * 0.84, h: p0.base.height * 0.84 });
    const moveTo = (pageIdx) => {
      const prev = { ...box };
      editor.remove(box);
      const p = editor.pages[pageIdx];
      const fx = prev.x / editor.pages[prev.page].base.width, fy = prev.y / editor.pages[prev.page].base.height;
      const fw = prev.w / editor.pages[prev.page].base.width, fh = prev.h / editor.pages[prev.page].base.height;
      box = editor.add({ type: 'crop', page: pageIdx, x: fx * p.base.width, y: fy * p.base.height, w: fw * p.base.width, h: fh * p.base.height });
      p.wrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    const opts = { scope: 'all', pages: '' };
    const saveBtn = h('button', { class: 'btn primary big', onclick: async () => {
      saveBtn.disabled = true;
      const prog = makeProgress(); progressBox.replaceChildren(prog.el);
      try {
        const { openPdfLib } = await import('../lib/utils.js');
        const out = await openPdfLib(editor.bytes);
        const src = editor.pages[box.page].base;
        const frac = { x: box.x / src.width, y: box.y / src.height, w: box.w / src.width, h: box.h / src.height };
        const targets = opts.scope === 'all' ? editor.pages.map((p) => p.index) : opts.scope === 'this' ? [box.page] : parsePages(opts.pages, editor.pages.length);
        for (const i of targets) {
          const vp = editor.pages[i].page.getViewport({ scale: 1 });
          const [ax, ay] = vp.convertToPdfPoint(frac.x * vp.width, frac.y * vp.height);
          const [bx, by] = vp.convertToPdfPoint((frac.x + frac.w) * vp.width, (frac.y + frac.h) * vp.height);
          const x = Math.min(ax, bx), y = Math.min(ay, by), w = Math.abs(bx - ax), hh = Math.abs(by - ay);
          const page = out.getPage(i);
          page.setCropBox(x, y, w, hh);
          page.setTrimBox(x, y, w, hh);
        }
        const blob = pdfBlob(await out.save());
        editor.destroy();
        ctx.finish([{ name: rename(file.name, '-cropped', 'pdf'), blob }]);
      } catch (e) {
        progressBox.replaceChildren(h('div', { class: 'error' }, e.message)); saveBtn.disabled = false;
      }
    } }, 'Crop & download');
    let pagesField;
    const pageSel = h('select', { onchange: (e) => moveTo(+e.target.value) }, editor.pages.map((p) => h('option', { value: p.index }, `Page ${p.index + 1}`)));
    side.append(
      h('div', { class: 'panel options' },
        h('h2', {}, 'Crop area'),
        h('div', { class: 'note' }, 'Drag the box to move it and the blue corner to resize. Everything outside the box is cut away.'),
        h('div', { class: 'field' }, h('label', {}, 'Show crop box on'), pageSel),
        buildField({ id: 'scope', label: 'Apply to', type: 'seg', choices: [{ value: 'all', label: 'All pages' }, { value: 'this', label: 'This page' }, { value: 'some', label: 'Pages…' }] }, opts,
          () => { pagesField.style.display = opts.scope === 'some' ? '' : 'none'; }),
        (() => { const f = buildField({ id: 'pages', label: 'Pages', type: 'text', placeholder: '1-3, 5' }, opts); f.style.display = 'none'; return (pagesField = f); })(),
        h('button', { class: 'btn', onclick: () => {
          const p = editor.pages[box.page];
          editor.update(box, { x: 0, y: 0, w: p.base.width, h: p.base.height });
        } }, 'Reset to full page'),
      ),
      h('div', {}, saveBtn, progressBox),
    );
  },
};

export default [sign, edit, redact, crop];
