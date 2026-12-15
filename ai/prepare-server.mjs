import { rm, access } from 'node:fs/promises';

// Run only on a disposable Netlify build. The embedding pipeline uses native CPU ONNX.
if (process.env.NETLIFY !== 'true' || process.platform !== 'linux' || process.arch !== 'x64') {
  throw new Error('Expected a Netlify Linux x64 build');
}
const native = 'node_modules/onnxruntime-node/bin/napi-v6';
await access(native + '/linux/x64/libonnxruntime.so.1');
for (const path of ['darwin', 'win32', 'linux/arm64']) {
  await rm(native + '/' + path, { recursive: true, force: true });
}
// Browser-only WebAssembly binaries are not needed by the Node CPU backend.
for (const variant of ['', '.jsep', '.asyncify', '.jspi']) {
  await rm('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded' + variant + '.wasm', { force: true });
}
await import('onnxruntime-node');
await import('@huggingface/transformers');
