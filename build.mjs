// Builds the self-contained index.html from the files in src/.
//
//   node build.mjs
//
// All of the app's own code and styles are packed into index.html, so it opens with a
// double-click (no web server) and works the same on GitHub Pages. Third-party libraries
// still load from the jsDelivr CDN at run time. Needs Node.js; esbuild is fetched by npx.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const ESBUILD = 'esbuild@0.28.2';

const esbuild = (...args) => execFileSync('npx', ['--yes', ESBUILD, ...args, '--log-level=error'], {
  cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, shell: process.platform === 'win32',
});

// One ES module with every tool inside (CDN imports are left as they are).
let js = esbuild('src/main.js', '--bundle', '--format=esm', '--minify', '--target=es2022', '--legal-comments=none');
js = js.replace(/<\/script/gi, '<\\/script').trim(); // never end the inline <script> early
const css = esbuild('src/style.css', '--minify').trim();

// The security policy only lets this exact script run (by its fingerprint).
const hash = `'sha256-${createHash('sha256').update(js).digest('base64')}'`;

let html = readFileSync(join(root, 'src/page.html'), 'utf8');
const swap = (from, to) => {
  if (!html.includes(from)) throw new Error(`build: "${from}" not found in src/page.html`);
  html = html.replace(from, () => to);
};
swap(/<!-- Source page\.[\s\S]*?-->\n/.exec(html)?.[0] ?? '<!-- Source page.', '<!-- GENERATED FILE: do not edit. Edit the files in src/, then run: node build.mjs\n     (Hand edits to the code below make the page blank: its security policy only allows\n     the exact code the build produced.) -->\n');
swap('<link rel="stylesheet" href="./style.css" />', `<style>${css}</style>`);
swap('<script type="module" src="./main.js"></script>', `<script type="module">${js}</script>`);
swap("script-src 'self'", `script-src 'self' ${hash}`);

writeFileSync(join(root, 'index.html'), html);
console.log(`index.html written: ${(html.length / 1024).toFixed(0)} KB`);
