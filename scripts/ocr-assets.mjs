// Copies the OCR engine and English model into public/ocr so OCR runs offline inside the extension
// (SPEC §12: no network calls). Runs on install; the copies are not committed.
import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const out = join(root, 'public/ocr');
await mkdir(out, { recursive: true });

const tesseract = dirname(require.resolve('tesseract.js/package.json'));
const core = dirname(createRequire(join(tesseract, 'package.json')).resolve('tesseract.js-core/package.json'));
const eng = dirname(require.resolve('@tesseract.js-data/eng/package.json'));

// Chrome has had WASM SIMD since v91, so only the SIMD LSTM build ships.
await copyFile(join(tesseract, 'dist/worker.min.js'), join(out, 'worker.min.js'));
await copyFile(join(core, 'tesseract-core-simd-lstm.wasm.js'), join(out, 'tesseract-core-simd-lstm.wasm.js'));
await copyFile(join(eng, '4.0.0_best_int/eng.traineddata.gz'), join(out, 'eng.traineddata.gz'));
console.log('OCR assets → public/ocr');
