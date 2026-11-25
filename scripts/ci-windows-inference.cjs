const assert = require('node:assert/strict');
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');

async function main() {
    const [extension, report] = process.argv.slice(2);
    const core = join(extension, 'out', 'core');
    const { createSourceSnapshot, createEditRequest, applyEditResult } = require(join(core, 'edit-contract.js'));
    const { ModernBertWorker } = require(join(core, 'modernbert-rewrite.js'));
    const worker = new ModernBertWorker({
        node: process.execPath,
        script: join(core, 'modernbert', 'worker.js'),
        workingDirectory: join(extension, 'out', 'modernbert'),
    });
    try {
        const source = createSourceSnapshot({ id: 'windows-smoke', revision: 1, text: 'Updatethe formatter.' });
        const request = createEditRequest(source, 'windows-packaged-rewrite');
        const started = performance.now();
        const raw = await worker.rewrite(request, new AbortController().signal);
        const elapsedMs = Math.round(performance.now() - started);
        const result = applyEditResult(request, raw);
        assert.ok(result.ok, JSON.stringify(result));
        assert.equal(result.value.kind, 'proposal');
        assert.equal(result.value.text, 'Update the formatter.');
        const evidence = { platform: process.platform, arch: process.arch, coldRewriteMs: elapsedMs,
            input: source.text, output: result.value.text };
        writeFileSync(join(report, 'inference.json'), JSON.stringify(evidence, null, 2) + '\n');
        console.log('Packaged ModernBERT rewrite passed.', evidence);
    } finally {
        await worker.dispose();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
