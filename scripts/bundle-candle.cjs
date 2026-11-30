// Package the native worker built from this checkout and the pinned v13 weights.
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const assets = {
  'decoder.json': 'ddb525eaf58072462399946270204af85f4b9ee2e6e85d4acb689ee895236bb7',
  'tokenizer.json': '6c8aaa9a542084f2457eab775d4eeb51f92a70c0fd9de28d5edb0ddec3c08d30',
  'dwi-backbone-q8.gguf': 'a97f28fcdc5d9adc0384ecce6b0a86af8cae758ca666a116045effa9d236881d',
  'heads.safetensors': 'a55b866535ae30233d0791235d0fbc5fa9c12cba170b54885ff30abff26943b1',
};
async function hashFile(file, hash) {
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
async function main() {
  const source = process.env.DWI_CANDLE_BUNDLE;
  if (!source) throw new Error('Set DWI_CANDLE_BUNDLE to the exported Candle v13 weights directory.');
  const out = path.join(root, 'out');
  fs.mkdirSync(out, {recursive: true});
  const temp = fs.mkdtempSync(path.join(out, 'modernbert-staging-'));
  try {
    for (const [name, expected] of Object.entries(assets)) {
      const staged = path.join(temp, name);
      fs.copyFileSync(path.join(source, name), staged);
      if (await hashFile(staged, createHash('sha256')) !== expected) throw new Error('Unexpected digest for ' + name);
    }
    const build = execFileSync('cargo', ['build', '--release', '--locked', '--manifest-path', 'native/candle/Cargo.toml',
      '--message-format=json-render-diagnostics'], {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit']});
    const worker = build.trim().split('\n').map(line => JSON.parse(line))
      .find(message => message.target?.name === 'dwi-candle' && message.executable)?.executable;
    if (!worker) throw new Error('Cargo did not produce dwi-candle.');
    const binary = path.join(temp, process.platform === 'win32' ? 'dwi-candle.exe' : 'dwi-candle');
    fs.copyFileSync(worker, binary);
    fs.chmodSync(binary, 0o755);
    if (process.env.DWI_HARPER_WORKER) {
      const harper = path.join(temp, process.platform === 'win32' ? 'dwi-harper.exe' : 'dwi-harper');
      fs.copyFileSync(process.env.DWI_HARPER_WORKER, harper);
      fs.chmodSync(harper, 0o755);
    }
    const tokenizer = JSON.parse(fs.readFileSync(path.join(temp, 'tokenizer.json'), 'utf8'));
    fs.writeFileSync(path.join(temp, 'special-tokens.json'), JSON.stringify({added_tokens: tokenizer.added_tokens.filter(t => t.special)}));
    const identity = await hashFile(binary, createHash('sha256').update(JSON.stringify(assets)));
    fs.writeFileSync(path.join(temp, 'runtime-id'), identity);
    const dest = path.join(out, 'modernbert');
    fs.rmSync(dest, {recursive: true, force: true});
    fs.renameSync(temp, dest);
    console.log('Packaged Candle v13 for ' + process.platform + '/' + process.arch + ' (' + identity + ')');
  } finally {
    fs.rmSync(temp, {recursive: true, force: true});
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
