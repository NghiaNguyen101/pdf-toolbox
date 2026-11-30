# PDF Toolbox

32 PDF tools that run entirely in the browser. There's no backend, and files never leave
the user's device. Libraries load from the jsDelivr CDN the first time a tool needs them,
then the browser caches them.

## Use it

Double-click `index.html`. It holds the whole app, so it opens straight from disk with no
web server (it needs internet for the CDN libraries). To put it online, upload `index.html`
to any static host (GitHub Pages, Netlify, S3, nginx…); it's the only file the site needs.

## Change it

`index.html` is **generated**. Don't edit the code inside it: the page's security policy
only allows that exact code to run (by its fingerprint), so any hand edit makes the page go
blank. Instead:

1. Edit the files in `src/` (`src/page.html` is the page around the app).
2. Rebuild:
   ```bash
   node build.mjs
   ```
   This needs Node.js. It fetches the `esbuild` bundler with `npx`, packs `src/` into
   `index.html` and updates the fingerprint.
3. Commit and push the new `index.html` together with your `src/` changes.

To check a change, rebuild and refresh `index.html` in the browser.

## Publish on GitHub Pages

1. Push this folder to a GitHub repository (it must be public on a free plan).
2. In the repository, open **Settings → Pages**, choose **Deploy from a branch**, branch `main`,
   folder `/ (root)`, and save. The site appears at `https://<user>.github.io/<repo>/` within a
   couple of minutes.

Notes:
- `.nojekyll` tells GitHub to serve the files as they are, without its Jekyll site builder.
- The site is just `index.html`, so it works under the `/<repo>/` sub-path or a custom domain.
  The `src/` folder is served too, harmlessly; it's there for editing.
- GitHub Pages caches files for about 10 minutes, so updates can take that long to show.
- The security policy lives in a `<meta>` tag in `index.html`, because GitHub Pages can't set
  custom headers.
- Third-party licences are listed in `NOTICE.md`. The “Privacy & terms” section at the bottom of every page tells
  visitors which outside services the page contacts.

## Tools

| Category | Tools |
|---|---|
| Organize | Merge, Split, Organize (visual drag & drop), Rotate, Remove pages, Extract pages, Scan to PDF (camera/photos) |
| Optimize | Compress, Repair, OCR (searchable PDF or text) |
| Convert to PDF | JPG/images, Word (.docx), Excel (.xlsx/.xls/.csv), PowerPoint (.pptx), HTML |
| Convert from PDF | JPG/PNG, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), Text |
| Edit & sign | Sign, Edit (text/shapes/highlight/white-out/images), Watermark, Page numbers, Crop, Fill form, Flatten, Metadata, Compare |
| Security | Protect (AES-256 password), Unlock, Redact (true redaction) |

Not included, because they need a server: PDF/A conversion (Ghostscript, AGPL), website URL → PDF (CORS), AI summarize/translate (API key).

## Layout

- `build.mjs`: packs `src/` into `index.html`
- `src/page.html`: the page template (header, footer, security policy)
- `src/main.js`: home page and hash router
- `src/ui/toolPage.js`: shared upload → options → run → download flow
- `src/ui/pageEditor.js`: page view with movable overlays (Sign, Edit, Redact, Crop)
- `src/tools/*.js`: the tools, grouped by kind. `src/tools/index.js` is the list the home page shows; each tool's code
  loads only when that tool is opened
- `src/lib/cdn.js`: pinned library versions and CDN loaders
- `src/lib/icons.js`: Lucide icons, also from the CDN

Adding a tool means adding an object with `id`, `title`, `options` and `run(files, options)`
(or `workspace(el, ctx)` for interactive ones) to one of the `src/tools` files, plus a line in
`src/tools/index.js` pointing to it.

## Security and privacy

PDFs are processed in the browser and never uploaded. The libraries, though, come from the
public jsDelivr CDN and run with access to those files, so the page protects itself:

- **Content-Security-Policy** (in `index.html`): the page may only load code from itself and
  jsDelivr, and only send requests to those and Google Fonts. Tampered library code still
  couldn't upload files to another server. If you add a library from elsewhere, add its host
  there too.
- **Integrity fingerprints** on the two libraries loaded as classic scripts (qpdf,
  pptx-preview). ES modules can't carry these.
- Pasted HTML in “HTML to PDF” can't load images from other websites (the policy blocks them).

For company or customer documents, the stronger option is to host the library files
yourself: download them, serve them next to the app and point `CDN` in `src/lib/cdn.js` at
them, then tighten the policy to `'self'`.

## Known limits

- Needs internet the first time each library is used (CDN). OCR language data is 2–15 MB.
- Word/PowerPoint → PDF: the browser lays out the document itself, so complex layouts can shift, and pages are stored as images.
  Some .pptx files made by tools other than PowerPoint, Keynote or Google Slides can't be read.
- PDF → Word keeps text, sizes and bold, but not tables or images (the "Exact look" mode keeps everything as pictures).
- Excel → PDF uses the standard PDF fonts, so non-Latin text (e.g. Vietnamese accents) may not display.
- Redacted pages become images (that's what makes the redaction permanent).

## Licence

MIT; see `LICENSE`. Third-party licences are listed in `NOTICE.md`.
