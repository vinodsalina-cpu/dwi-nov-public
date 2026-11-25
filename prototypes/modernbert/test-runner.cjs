// Run via the owned headless-vscode helper, never on the macOS host.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dwi-modernbert-'));
const python = process.env.DWI_PYTHON ?? '/home/coder/.dwi-modernbert-venv/bin/python';
const env = { ...process.env, DWI_PYTHON: python, PYTHONPATH: __dirname, TOKENIZERS_PARALLELISM: 'false',
  DWI_EXAMPLES: path.join(temp, 'examples.jsonl'), DWI_DECODED: path.join(temp, 'decoded.jsonl'),
  DWI_CHECKPOINT: path.join(temp, 'tiny-checkpoint') };
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited ${result.status ?? result.signal}`);
}
try {
  run(process.execPath, [path.join(__dirname, 'export-examples.cjs'), env.DWI_EXAMPLES]);
  run(python, [path.join(__dirname, 'test_prototype.py')]);
  run(python, ['-m', 'dwi_modernbert.train', '--tiny', '--examples', env.DWI_EXAMPLES,
    '--output', env.DWI_CHECKPOINT, '--steps', '60', '--structured-spans']);
  const initial = env.DWI_CHECKPOINT;
  env.DWI_CHECKPOINT = path.join(temp, 'tiny-refined');
  run(python, ['-m', 'dwi_modernbert.train', '--initialize-from', initial, '--refine-rewrites',
    '--examples', env.DWI_EXAMPLES, '--output', env.DWI_CHECKPOINT, '--steps', '60']);
  const refined = env.DWI_CHECKPOINT;
  env.DWI_CHECKPOINT = path.join(temp, 'tiny-gates');
  run(python, ['-m', 'dwi_modernbert.train', '--initialize-from', refined, '--refine-gates',
    '--examples', env.DWI_EXAMPLES, '--output', env.DWI_CHECKPOINT, '--steps', '60']);
  const gates = env.DWI_CHECKPOINT;
  env.DWI_CHECKPOINT = path.join(temp, 'tiny-task-heads');
  run(python, ['-m', 'dwi_modernbert.train', '--initialize-from', gates, '--refine-task-heads',
    '--examples', env.DWI_EXAMPLES, '--output', env.DWI_CHECKPOINT, '--steps', '60']);
  const taskHeads = env.DWI_CHECKPOINT;
  env.DWI_CHECKPOINT = path.join(temp, 'tiny-evidence');
  run(python, ['-m', 'dwi_modernbert.train', '--initialize-from', taskHeads, '--refine-task-heads', '--evidence-only',
    '--examples', env.DWI_EXAMPLES, '--output', env.DWI_CHECKPOINT, '--steps', '60']);
  run(process.execPath, ['--test', '--test-concurrency=1', 'test/modernbert-contract.cjs']);
} finally { fs.rmSync(temp, { recursive: true, force: true }); }
