// The tool list shown on the home page. Each tool's code lives in its own module and
// is only downloaded when someone opens that tool (see `load`).
// The title/desc here are what the cards show; keep them in sync with the tool files.

export const CATEGORIES = [
  { id: 'organize', name: 'Organize', color: 'var(--cat-organize)' },
  { id: 'optimize', name: 'Optimize', color: 'var(--cat-optimize)' },
  { id: 'convert-to', name: 'Convert to PDF', color: 'var(--cat-convert-to)' },
  { id: 'convert-from', name: 'Convert from PDF', color: 'var(--cat-convert-from)' },
  { id: 'edit', name: 'Edit & sign', color: 'var(--cat-edit)' },
  { id: 'security', name: 'Security', color: 'var(--cat-security)' },
];

export const TOOLS = [
  { id: 'merge', cat: 'organize', title: 'Merge PDF', desc: 'Combine several PDFs into one, in the order you choose.', keywords: 'combine join', icon: 'MERGE', load: () => import('./pages.js').then((m) => m.merge) },
  { id: 'split', cat: 'organize', title: 'Split PDF', desc: 'Split by page ranges, into every page, or every N pages.', keywords: 'separate divide', icon: 'SPLIT', load: () => import('./pages.js').then((m) => m.split) },
  { id: 'compress', cat: 'optimize', title: 'Compress PDF', desc: 'Make a PDF smaller while keeping text sharp.', keywords: 'reduce size shrink optimize', icon: 'ZIP', load: () => import('./optimize.js').then((m) => m.compress) },
  { id: 'organize', cat: 'organize', title: 'Organize PDF', desc: 'Reorder, rotate, delete, duplicate and add pages visually.', keywords: 'sort reorder arrange move pages thumbnails', icon: '▦', load: () => import('./workspace.js').then((m) => m.organize) },
  { id: 'pdf-to-word', cat: 'convert-from', title: 'PDF to Word', desc: 'Convert a PDF into an editable Word (.docx) document.', keywords: 'docx doc microsoft office editable', size: '~1 MB', icon: 'PDF→\nDOC', load: () => import('./convert.js').then((m) => m.pdfToWord) },
  { id: 'word-to-pdf', cat: 'convert-to', title: 'Word to PDF', desc: 'Convert Word (.docx) documents to PDF.', keywords: 'docx microsoft office', size: '~600 KB', icon: 'DOC→\nPDF', load: () => import('./convert.js').then((m) => m.wordToPdf) },
  { id: 'pdf-to-jpg', cat: 'convert-from', title: 'PDF to JPG', desc: 'Save each page as a JPG or PNG image.', keywords: 'image png picture export', icon: 'PDF→\nJPG', load: () => import('./convert.js').then((m) => m.pdfToImages) },
  { id: 'jpg-to-pdf', cat: 'convert-to', title: 'JPG to PDF', desc: 'Turn JPG, PNG, WEBP or GIF images into a PDF.', keywords: 'image png photo picture convert', icon: 'JPG→\nPDF', load: () => import('./convert.js').then((m) => m.imagesToPdf) },
  { id: 'sign', cat: 'edit', title: 'Sign PDF', desc: 'Draw, type or upload your signature and place it on the page.', keywords: 'signature initials esign', size: '~20 KB', icon: 'SIGN', load: () => import('./sign.js').then((m) => m.sign) },
  { id: 'edit', cat: 'edit', title: 'Edit PDF', desc: 'Add text, shapes, highlights, images or white-out to any page.', keywords: 'annotate write add text image highlight whiteout', icon: 'EDIT', load: () => import('./sign.js').then((m) => m.edit) },
  { id: 'pdf-to-excel', cat: 'convert-from', title: 'PDF to Excel', desc: 'Pull tables out of a PDF into an Excel spreadsheet.', keywords: 'xlsx spreadsheet table csv', size: '~400 KB', icon: 'PDF→\nXLS', load: () => import('./convert.js').then((m) => m.pdfToExcel) },
  { id: 'excel-to-pdf', cat: 'convert-to', title: 'Excel to PDF', desc: 'Convert spreadsheets (.xlsx, .xls, .csv) to PDF tables.', keywords: 'xlsx spreadsheet csv table', size: '~800 KB', icon: 'XLS→\nPDF', load: () => import('./convert.js').then((m) => m.excelToPdf) },
  { id: 'pdf-to-ppt', cat: 'convert-from', title: 'PDF to PowerPoint', desc: 'Turn each page into a PowerPoint slide.', keywords: 'pptx slides presentation', size: '~500 KB', icon: 'PDF→\nPPT', load: () => import('./convert.js').then((m) => m.pdfToPpt) },
  { id: 'ppt-to-pdf', cat: 'convert-to', title: 'PowerPoint to PDF', desc: 'Convert PowerPoint (.pptx) slides to PDF.', keywords: 'pptx slides presentation', size: '~1 MB', icon: 'PPT→\nPDF', load: () => import('./convert.js').then((m) => m.pptToPdf) },
  { id: 'watermark', cat: 'edit', title: 'Add watermark', desc: 'Stamp text or an image over your pages.', keywords: 'stamp confidential draft logo', icon: 'WMK', load: () => import('./stamp.js').then((m) => m.watermark) },
  { id: 'page-numbers', cat: 'edit', title: 'Add page numbers', desc: 'Number your pages, with the position and style you want.', keywords: 'numbering footer bates', icon: '1 2 3', load: () => import('./stamp.js').then((m) => m.pageNumbers) },
  { id: 'rotate', cat: 'organize', title: 'Rotate PDF', desc: 'Rotate all pages or just some of them.', keywords: 'turn orientation', icon: '↻', load: () => import('./pages.js').then((m) => m.rotate) },
  { id: 'remove-pages', cat: 'organize', title: 'Remove pages', desc: 'Delete the pages you don’t need.', keywords: 'delete', icon: 'DEL', load: () => import('./pages.js').then((m) => m.removePages) },
  { id: 'extract-pages', cat: 'organize', title: 'Extract pages', desc: 'Copy selected pages into a new PDF.', keywords: 'select pick', icon: 'EXTR', load: () => import('./pages.js').then((m) => m.extractPages) },
  { id: 'crop', cat: 'edit', title: 'Crop PDF', desc: 'Trim the margins or cut pages down to an area.', keywords: 'trim margins cut', icon: 'CROP', load: () => import('./sign.js').then((m) => m.crop) },
  { id: 'redact', cat: 'security', title: 'Redact PDF', desc: 'Permanently black out sensitive text and images.', keywords: 'black out hide censor privacy gdpr', icon: 'REDACT', load: () => import('./sign.js').then((m) => m.redact) },
  { id: 'protect', cat: 'security', title: 'Protect PDF', desc: 'Add a password and choose what others may do.', keywords: 'password encrypt secure', size: '~2 MB', icon: 'LOCK', load: () => import('./stamp.js').then((m) => m.protect) },
  { id: 'unlock', cat: 'security', title: 'Unlock PDF', desc: 'Remove the password and restrictions from a PDF you can open.', keywords: 'password decrypt remove', size: '~2 MB', icon: 'OPEN', load: () => import('./stamp.js').then((m) => m.unlock) },
  { id: 'ocr', cat: 'optimize', title: 'OCR PDF', desc: 'Make scanned PDFs searchable and copyable.', keywords: 'scan text recognize searchable', size: '~4 MB + language', icon: 'OCR', load: () => import('./optimize.js').then((m) => m.ocr) },
  { id: 'scan', cat: 'organize', title: 'Scan to PDF', desc: 'Use your camera or photos to make a clean PDF scan.', keywords: 'camera photo phone document', icon: 'SCAN', load: () => import('./workspace.js').then((m) => m.scan) },
  { id: 'compare', cat: 'edit', title: 'Compare PDF', desc: 'Spot the differences between two versions of a PDF.', keywords: 'diff difference version changes', size: '~30 KB', icon: 'A≠B', load: () => import('./workspace.js').then((m) => m.compare) },
  { id: 'fill-form', cat: 'edit', title: 'Fill PDF form', desc: 'Fill in the fields of a fillable PDF form.', keywords: 'acroform fields fillable', icon: 'FORM', load: () => import('./workspace.js').then((m) => m.fillForm) },
  { id: 'html-to-pdf', cat: 'convert-to', title: 'HTML to PDF', desc: 'Turn an HTML file or pasted HTML into a PDF.', keywords: 'web page', size: '~200 KB', icon: 'HTML\n→PDF', load: () => import('./convert.js').then((m) => m.htmlToPdf) },
  { id: 'pdf-to-text', cat: 'convert-from', title: 'PDF to Text', desc: 'Pull all the text out of a PDF into a .txt file.', keywords: 'extract copy', icon: 'PDF→\nTXT', load: () => import('./convert.js').then((m) => m.pdfToText) },
  { id: 'repair', cat: 'optimize', title: 'Repair PDF', desc: 'Try to fix a damaged PDF that won’t open.', keywords: 'broken corrupt recover', size: '~2 MB', icon: 'FIX', load: () => import('./optimize.js').then((m) => m.repair) },
  { id: 'metadata', cat: 'edit', title: 'Edit metadata', desc: 'Change or remove the title, author and other document info.', keywords: 'properties title author privacy', icon: 'INFO', load: () => import('./stamp.js').then((m) => m.metadata) },
  { id: 'flatten', cat: 'edit', title: 'Flatten PDF', desc: 'Lock form fields so they can no longer be edited.', keywords: 'form fields lock', icon: 'FLAT', load: () => import('./stamp.js').then((m) => m.flatten) },
];

/** Downloads a tool's code and returns the full tool definition. */
export async function loadTool(entry) {
  const tool = await entry.load();
  if (!tool) throw new Error(`Tool "${entry.id}" is missing from its module.`);
  return { ...entry, ...tool };
}
