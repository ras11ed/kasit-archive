import { access, mkdir, readFile, readdir, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';

// Run only on a disposable Netlify build. The embedding pipeline uses native CPU ONNX.
if (process.env.NETLIFY !== 'true' || process.platform !== 'linux' || process.arch !== 'x64') {
  throw new Error('Expected a Netlify Linux x64 build');
}

// The server is compiled into netlify/server/index.mjs, which resolves packages from
// ai/node_modules only. Move processing's separately locked packages there.
async function packages(root) {
  const names = [];
  for (const name of await readdir(root)) {
    if (name.startsWith('.')) continue;
    if (name.startsWith('@')) names.push(...(await readdir(`${root}/${name}`)).map(child => `${name}/${child}`));
    else names.push(name);
  }
  return names;
}
const version = async folder => JSON.parse(await readFile(`${folder}/package.json`, 'utf8')).version;
for (const name of await packages('processing/node_modules')) {
  const from = `processing/node_modules/${name}`;
  const to = `node_modules/${name}`;
  if (await access(to).then(() => true, () => false)) {
    const [wanted, installed] = [await version(from), await version(to)];
    if (wanted.split('.')[0] !== installed.split('.')[0]) {
      throw new Error(`${name}: processing needs ${wanted} but ai has ${installed}`);
    }
    continue;
  }
  await mkdir(dirname(to), { recursive: true });
  await rename(from, to);
}

const native = 'node_modules/onnxruntime-node/bin/napi-v6';
await access(native + '/linux/x64/libonnxruntime.so.1');
for (const path of ['darwin', 'win32', 'linux/arm64']) {
  await rm(native + '/' + path, { recursive: true, force: true });
}
// onnxruntime-node's install script also downloads GPU providers (about 270 MB) that CPU inference never loads.
for (const provider of ['cuda', 'tensorrt', 'shared']) {
  await rm(`${native}/linux/x64/libonnxruntime_providers_${provider}.so`, { force: true });
}
// Browser-only WebAssembly binaries are not needed by the Node CPU backend.
for (const variant of ['', '.jsep', '.asyncify', '.jspi']) {
  await rm('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded' + variant + '.wasm', { force: true });
}
await import('onnxruntime-node');
await import('@huggingface/transformers');
