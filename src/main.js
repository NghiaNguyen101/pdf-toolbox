import { h } from './lib/dom.js';
import { icon, TOOL_ICONS } from './lib/icons.js';
import { CATEGORIES, TOOLS, loadTool } from './tools/index.js';

const app = document.getElementById('app');
let activeCat = 'all';
let query = '';

function renderHome() {
  document.title = 'PDF Toolbox';
  const grid = h('div', { class: 'grid' });
  const search = h('input', { class: 'search', type: 'search', placeholder: 'Search tools…', value: query });
  const chips = h('div', { class: 'filters' });

  const draw = () => {
    chips.replaceChildren(
      ...[{ id: 'all', name: 'All' }, ...CATEGORIES].map((c) =>
        h('button', { class: `chip${activeCat === c.id ? ' active' : ''}`, onclick: () => { activeCat = c.id; draw(); } }, c.name)),
    );
    const q = query.trim().toLowerCase();
    const shown = TOOLS.filter((t) =>
      (activeCat === 'all' || t.cat === activeCat) &&
      (!q || `${t.title} ${t.desc} ${t.keywords ?? ''}`.toLowerCase().includes(q)));
    grid.replaceChildren(...shown.map(card));
    if (!shown.length) grid.append(h('p', { class: 'muted' }, 'No tool matches that search.'));
  };
  search.addEventListener('input', () => { query = search.value; draw(); });
  draw();

  app.replaceChildren(
    h('section', { class: 'hero' },
      h('h1', {}, 'Every PDF tool you need, right in your browser'),
      h('p', {}, 'Merge, split, compress, convert, sign and edit PDFs. Everything runs on your device — no uploads, no server, no account.'),
      search,
    ),
    chips,
    grid,
  );
}

function card(t) {
  const cat = CATEGORIES.find((c) => c.id === t.cat);
  // Start downloading the tool's code as soon as the pointer or focus lands on its card,
  // so it usually opens instantly.
  const warm = () => { import('./ui/toolPage.js'); t.load().catch(() => {}); };
  return h('a', { class: 'card', href: `#/${t.id}`, style: { '--cat': cat.color }, onpointerenter: warm, onfocus: warm, ontouchstart: warm },
    h('div', { class: 'badge-row' },
      h('div', { class: 'icon' }, icon(TOOL_ICONS[t.id] ?? 'file', { fallback: t.icon })),
      t.size ? h('span', { class: 'weight', title: `This tool downloads about ${t.size.replace('~', '')} of extra library code the first time you use it (then it's cached).` }, `↓ ${t.size.replace('~', '')}`) : null,
    ),
    h('h3', {}, t.title),
    h('p', {}, t.desc),
  );
}

let routeSeq = 0;
async function route() {
  const id = location.hash.replace(/^#\/?/, '');
  const entry = TOOLS.find((t) => t.id === id);
  window.scrollTo(0, 0);
  if (!entry) return renderHome();
  document.title = `${entry.title} · PDF Toolbox`;
  // The tool's code (and the shared tool page) download only now, on first open.
  const seq = ++routeSeq;
  app.replaceChildren(h('p', { class: 'muted' }, `Loading ${entry.title}…`));
  try {
    const [{ renderToolPage }, tool] = await Promise.all([import('./ui/toolPage.js'), loadTool(entry)]);
    if (seq !== routeSeq) return; // the user navigated away meanwhile
    renderToolPage(app, tool, CATEGORIES.find((c) => c.id === tool.cat));
  } catch (e) {
    if (seq !== routeSeq) return;
    app.replaceChildren(h('div', { class: 'error' }, `Couldn't load this tool. Check your connection and reload.\n(${e.message})`),
      h('p', {}, h('a', { href: '#/' }, '← All tools')));
  }
}

window.addEventListener('hashchange', route);
route();
