import { lib } from '../lib/cdn.js';
import { icon, TOOL_ICONS } from '../lib/icons.js';
import { h, formatBytes, download, zipOutputs, openPdfjs, renderPage, readBytes, tick } from '../lib/utils.js';

/**
 * Renders a tool page: file picking -> options (or a custom workspace) -> run -> results.
 *
 * Tool definition fields used here:
 *   title, desc, icon, cat, accept, acceptLabel, multiple, minFiles, maxFiles, noFiles
 *   options: [{ id, label, type, default, choices, hint, showIf, min, max, step }]
 *   prepare(files) -> { defaults?, note? }     (optional, fills options from the files)
 *   run(files, opts, ctx) -> [{ name, blob }]   (for option-based tools)
 *   workspace(el, ctx)                          (for interactive tools; calls ctx.finish(outputs))
 */
export function renderToolPage(root, tool, category) {
  let files = [];
  const head = h('div', {},
    h('a', { href: '#/', class: 'back' }, '← All tools'),
    h('div', { class: 'tool-head' },
      h('div', { class: 'icon', style: { '--cat': category.color, width: '52px', height: '52px', fontSize: '14px' } }, icon(TOOL_ICONS[tool.id] ?? 'file', { size: 28, fallback: tool.icon })),
      h('div', {}, h('h1', {}, tool.title), h('p', {}, tool.desc)),
    ),
  );
  const body = h('div');
  root.replaceChildren(head, body);

  const ctx = {
    get files() { return files; },
    progress: null,
    finish: (outputs, summary) => showResults(outputs, summary),
    reset: () => start(),
  };

  function start() {
    files = [];
    if (tool.noFiles) return showMain();
    body.replaceChildren(makeDropzone(false));
  }

  function makeDropzone(small) {
    const input = h('input', { type: 'file', accept: tool.accept, multiple: !!tool.multiple, hidden: true });
    const dz = h('div', { class: `dropzone${small ? ' small' : ''}`, tabindex: 0, role: 'button' },
      small
        ? [h('strong', {}, '+ Add more files'), h('span', {}, ' or drop them here')]
        : [h('strong', {}, `Select ${tool.multiple ? 'files' : 'a file'}`), h('span', {}, `or drop ${tool.acceptLabel ?? 'PDF'} ${tool.multiple ? 'files' : 'file'} here`)],
      input,
    );
    dz.addEventListener('click', () => input.click());
    dz.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && input.click());
    input.addEventListener('change', () => addFiles([...input.files]));
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drag'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
    dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('drag'); addFiles([...e.dataTransfer.files]); });
    return dz;
  }

  function addFiles(list) {
    const ok = list.filter((f) => matchesAccept(f, tool.accept));
    const rejected = list.length - ok.length;
    if (!ok.length) {
      alert(`Please choose ${tool.acceptLabel ?? 'PDF'} files.`);
      return;
    }
    files = tool.multiple ? [...files, ...ok] : [ok[0]];
    if (tool.maxFiles) files = files.slice(0, tool.maxFiles);
    if (rejected) console.warn(`${rejected} file(s) skipped: wrong type`);
    showMain();
  }

  async function showMain() {
    if (tool.workspace) {
      const el = h('div');
      body.replaceChildren(el);
      try {
        await tool.workspace(el, ctx);
      } catch (e) {
        console.error(e);
        el.append(h('div', { class: 'error' }, e.message || String(e)), h('p', {}, h('button', { class: 'btn', onclick: start }, 'Start over')));
      }
      return;
    }
    const listPanel = h('div', { class: 'panel' });
    const optsPanel = h('div', { class: 'panel options' });
    body.replaceChildren(h('div', { class: 'layout' }, listPanel, optsPanel));

    // ---- file list ----
    if (!tool.noFiles) {
      const ul = h('ul', { class: 'file-list' });
      files.forEach((f, i) => ul.append(fileRow(f, i)));
      listPanel.append(
        h('div', { class: 'row', style: { justifyContent: 'space-between' } },
          h('strong', {}, `${files.length} file${files.length === 1 ? '' : 's'}`),
          tool.multiple && files.length > 1 ? h('span', { class: 'muted', style: { fontSize: '13px' } }, 'Drag ☰ to change the order') : null,
        ),
        ul,
      );
      if (tool.multiple) listPanel.append(h('div', { style: { marginTop: '12px' } }, makeDropzone(true)));
      if (tool.multiple) {
        (await lib.sortable()).create(ul, {
          handle: '.handle', animation: 150,
          onEnd: (e) => { const [m] = files.splice(e.oldIndex, 1); files.splice(e.newIndex, 0, m); },
        });
      }
    }
    if (tool.intro) listPanel.prepend(tool.intro());

    // ---- options ----
    let prepared = {};
    if (tool.prepare) {
      try { prepared = (await tool.prepare(files)) ?? {}; } catch (e) { prepared = { note: e.message }; }
    }
    const values = {};
    for (const o of tool.options ?? []) values[o.id] = prepared.defaults?.[o.id] ?? (typeof o.default === 'function' ? o.default(files) : o.default);

    optsPanel.append(h('h2', {}, 'Options'));
    if (prepared.note) optsPanel.append(h('div', { class: 'note' }, prepared.note));
    const fieldEls = [];
    for (const o of tool.options ?? []) {
      const el = buildField(o, values, () => refresh());
      fieldEls.push([o, el]);
      optsPanel.append(el);
    }
    const refresh = () => fieldEls.forEach(([o, el]) => { el.style.display = !o.showIf || o.showIf(values) ? '' : 'none'; });
    refresh();
    if (!(tool.options ?? []).length) optsPanel.append(h('p', { class: 'muted', style: { margin: 0 } }, 'No options needed.'));
    if (tool.footnote) optsPanel.append(h('div', { class: 'note' }, tool.footnote));

    const runBtn = h('button', { class: 'btn primary big' }, tool.action ?? tool.title);
    const progressEl = h('div');
    optsPanel.append(runBtn, progressEl);

    const minFiles = tool.minFiles ?? 1;
    if (!tool.noFiles && files.length < minFiles) {
      runBtn.disabled = true;
      progressEl.append(h('div', { class: 'note' }, `Add at least ${minFiles} files.`));
    }

    runBtn.addEventListener('click', async () => {
      runBtn.disabled = true;
      progressEl.replaceChildren();
      const prog = makeProgress();
      progressEl.append(prog.el);
      ctx.progress = prog.set;
      try {
        const r = await tool.run(files, { ...values }, ctx);
        if (Array.isArray(r)) showResults(r); else showResults(r.outputs, r.summary);
      } catch (e) {
        console.error(e);
        prog.el.remove();
        progressEl.append(h('div', { class: 'error' }, e.message || String(e)));
        runBtn.disabled = false;
      }
    });
  }

  function fileRow(f, i) {
    const thumb = h('img', { class: 'thumb', alt: '' });
    const sub = h('div', { class: 'sub' }, formatBytes(f.size));
    const li = h('li', { class: 'file-item' },
      tool.multiple ? h('span', { class: 'handle', title: 'Drag to reorder' }, '☰') : null,
      thumb,
      h('div', { class: 'meta' }, h('div', { class: 'name', title: f.name }, f.name), sub),
      h('button', { class: 'icon-btn', title: 'Remove', onclick: () => { files = files.filter((x) => x !== f); files.length ? showMain() : start(); } }, '✕'),
    );
    makeThumb(f).then((r) => {
      if (r.url) thumb.src = r.url; else thumb.style.visibility = 'hidden';
      if (r.info) sub.textContent = `${formatBytes(f.size)} · ${r.info}`;
    });
    return li;
  }

  function showResults(outputs, summary) {
    outputs = (outputs ?? []).filter(Boolean);
    const list = h('ul', { class: 'out-list' });
    const previews = h('div', { class: 'previews' });
    for (const o of outputs) {
      list.append(h('li', { class: 'file-item' },
        h('div', { class: 'meta' }, h('div', { class: 'name' }, o.name), h('div', { class: 'sub' }, formatBytes(o.blob.size))),
        h('button', { class: 'btn small', onclick: () => download(o) }, 'Download'),
      ));
      if (o.blob.type.startsWith('image/') && previews.childElementCount < 6) previews.append(h('img', { src: URL.createObjectURL(o.blob), alt: o.name }));
    }
    const actions = h('div', { class: 'actions' });
    if (outputs.length === 1) {
      actions.append(h('button', { class: 'btn primary', onclick: () => download(outputs[0]) }, `Download ${ext(outputs[0].name)}`));
      if (outputs[0].blob.type === 'application/pdf') {
        actions.append(h('button', { class: 'btn', onclick: () => window.open(URL.createObjectURL(outputs[0].blob), '_blank') }, 'Open preview'));
      }
    } else if (outputs.length > 1) {
      actions.append(h('button', { class: 'btn primary', onclick: async (e) => {
        e.target.disabled = true; e.target.textContent = 'Zipping…';
        download(await zipOutputs(outputs, `${tool.id}-files.zip`));
        e.target.disabled = false; e.target.textContent = 'Download all (.zip)';
      } }, 'Download all (.zip)'));
    }
    actions.append(h('button', { class: 'btn', onclick: start }, 'Start over'), h('a', { class: 'btn', href: '#/' }, 'Other tools'));
    body.replaceChildren(h('div', { class: 'panel results' },
      h('div', { style: { color: 'var(--ok)' } }, icon('circle-check', { size: 48, fallback: '✅' })),
      h('h2', {}, outputs.length ? 'Done!' : 'Finished'),
      h('div', { class: 'sub' }, summary ?? (outputs.length === 1 ? 'Your file is ready.' : `${outputs.length} files are ready.`)),
      previews.childElementCount ? previews : null,
      actions,
      outputs.length > 1 ? list : null,
    ));
    // Auto-download a single result, like most online tools.
    if (outputs.length === 1 && !tool.noAutoDownload) download(outputs[0]);
  }

  start();
}

const ext = (n) => (n.split('.').pop() || '').toUpperCase();

function matchesAccept(file, accept) {
  if (!accept) return true;
  const name = file.name.toLowerCase();
  return accept.split(',').map((s) => s.trim().toLowerCase()).some((a) =>
    a.startsWith('.') ? name.endsWith(a) : a.endsWith('/*') ? file.type.startsWith(a.slice(0, -1)) : file.type === a,
  );
}

const thumbCache = new WeakMap();
async function makeThumb(f) {
  if (thumbCache.has(f)) return thumbCache.get(f);
  const p = (async () => {
    if (f.type.startsWith('image/')) return { url: URL.createObjectURL(f) };
    if (f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')) {
      try {
        const doc = await openPdfjs(await readBytes(f));
        const page = await doc.getPage(1);
        const vp = page.getViewport({ scale: 1 });
        const { canvas } = await renderPage(page, 80 / Math.max(vp.width, vp.height));
        const n = doc.numPages;
        doc.destroy();
        return { url: canvas.toDataURL(), info: `${n} page${n === 1 ? '' : 's'}` };
      } catch (e) {
        return { info: e.code === 'PASSWORD' ? '🔒 password protected' : '⚠️ could not read' };
      }
    }
    return {};
  })();
  thumbCache.set(f, p);
  return p;
}

export function makeProgress() {
  const fill = h('div');
  const bar = h('div', { class: 'bar indeterminate' }, fill);
  const label = h('div', { class: 'label', role: 'status', 'aria-live': 'polite' }, 'Working…');
  const el = h('div', { class: 'progress' }, bar, label);
  return {
    el,
    set: async (text, frac) => {
      if (text) label.textContent = text;
      if (typeof frac === 'number') {
        bar.classList.remove('indeterminate');
        fill.style.width = `${Math.round(Math.min(1, Math.max(0, frac)) * 100)}%`;
      } else {
        bar.classList.add('indeterminate');
      }
      await tick();
    },
  };
}

/** Builds one option control and keeps `values[o.id]` in sync. */
export function buildField(o, values, onChange) {
  const set = (v) => { values[o.id] = v; onChange?.(); };
  const label = h('label', {}, o.label);
  const hint = o.hint ? h('div', { class: 'hint' }, o.hint) : null;
  let control;
  switch (o.type) {
    case 'seg': {
      control = h('div', { class: 'seg' });
      for (const c of o.choices) {
        const b = h('button', { type: 'button', class: values[o.id] === c.value ? 'on' : '' }, c.label);
        b.addEventListener('click', () => { [...control.children].forEach((x) => x.classList.remove('on')); b.classList.add('on'); set(c.value); });
        control.append(b);
      }
      break;
    }
    case 'select':
      control = h('select', { onchange: (e) => set(e.target.value) },
        o.choices.map((c) => h('option', { value: c.value, selected: values[o.id] === c.value }, c.label)));
      break;
    case 'checkbox': {
      const id = `opt-${o.id}`;
      control = h('input', { type: 'checkbox', id, checked: !!values[o.id], onchange: (e) => set(e.target.checked) });
      return h('div', { class: 'field check' }, control, h('label', { for: id }, o.label), hint);
    }
    case 'range': {
      const out = h('span', { style: { minWidth: '3ch', textAlign: 'right' } }, fmt(values[o.id], o));
      const input = h('input', { type: 'range', min: o.min, max: o.max, step: o.step ?? 1, value: values[o.id],
        oninput: (e) => { out.textContent = fmt(+e.target.value, o); set(+e.target.value); } });
      control = h('div', { class: 'range-row' }, input, out);
      break;
    }
    case 'color':
      control = h('input', { type: 'color', value: values[o.id], oninput: (e) => set(e.target.value) });
      break;
    case 'textarea':
      control = h('textarea', { placeholder: o.placeholder ?? '', oninput: (e) => set(e.target.value) });
      control.value = values[o.id] ?? '';
      break;
    case 'file':
      control = h('input', { type: 'file', accept: o.accept, onchange: (e) => set(e.target.files[0] ?? null) });
      break;
    case 'number':
      control = h('input', { type: 'number', min: o.min, max: o.max, step: o.step ?? 1, value: values[o.id], oninput: (e) => set(e.target.value === '' ? '' : +e.target.value) });
      break;
    default: // text / password
      control = h('input', { type: o.type ?? 'text', placeholder: o.placeholder ?? '', value: values[o.id] ?? '', autocomplete: o.type === 'password' ? 'new-password' : 'off', oninput: (e) => set(e.target.value) });
  }
  return h('div', { class: 'field' }, label, control, hint);
}
const fmt = (v, o) => (o.format ? o.format(v) : String(v));
