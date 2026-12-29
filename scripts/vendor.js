import {cpSync} from 'node:fs';
import {basename} from 'node:path';

// Only ship browser assets and their licenses, including PDF.js resources loaded on demand.
function vendor(directory, dependency, files) {
  for (const file of files) {
    const source = new URL(`./node_modules/${dependency}/${file}`, import.meta.url);
    const target = new URL(`../web/vendor/${directory}/${basename(file)}`, import.meta.url);
    cpSync(source, target, {recursive: true});
  }
}

vendor('pdfjs', 'pdfjs-dist', [
  'legacy/build/pdf.min.mjs', 'legacy/build/pdf.worker.min.mjs',
  'cmaps', 'iccs', 'standard_fonts', 'wasm', 'LICENSE'
]);
vendor('pdflib', 'pdf-lib', ['dist/pdf-lib.min.js', 'LICENSE.md']);
vendor('qpdf', '@soulehshaikh99/qpdf-wasm', ['dist/qpdf.js', 'dist/qpdf.wasm', 'LICENSE']);
vendor('fflate', 'fflate', ['esm/browser.js', 'LICENSE']);
vendor('inter', '@fontsource-variable/inter', ['files/inter-latin-wght-normal.woff2', 'LICENSE']);
