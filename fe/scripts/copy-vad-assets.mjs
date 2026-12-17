// Copies the voice-activity-detection runtime files (Silero VAD model, audio worklet, ONNX Runtime wasm)
// from node_modules to public/vad/, where the AI mock interview loads them. Runs before dev/build,
// so the files always match the installed package versions. public/vad/ is git-ignored.
import { copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'vad');
const files = [
  'node_modules/@ricky0123/vad-web/dist/vad.worklet.bundle.min.js',
  'node_modules/@ricky0123/vad-web/dist/silero_vad_v5.onnx',
  'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs',
  'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm',
];

mkdirSync(out, { recursive: true });
let missing = 0;
for (const rel of files) {
  const src = join(root, rel);
  if (!existsSync(src)) {
    console.warn(`[copy-vad-assets] missing ${rel} (run npm install); voice detection falls back to silence timing`);
    missing += 1;
    continue;
  }
  copyFileSync(src, join(out, rel.split('/').pop()));
}
if (!missing) console.log(`[copy-vad-assets] ${files.length} files -> public/vad/`);
