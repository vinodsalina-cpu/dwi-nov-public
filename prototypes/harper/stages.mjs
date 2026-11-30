// Diagnostic sampling only. Pass a compiled extension or workspace directory.
import fs from 'node:fs';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { pathToFileURL } from 'node:url';
const dist = path.resolve(process.argv[2], 'node_modules/harper.js/dist');
let memory, binaryReads = 0;
const readFile = fs.readFile;
fs.readFile = function(file, ...args) {
	if (String(file).endsWith('harper_wasm_slim_bg.wasm')) binaryReads++;
	return readFile.call(this, file, ...args);
};
syncBuiltinESMExports();
const instantiate = WebAssembly.instantiate;
WebAssembly.instantiate = async (...args) => {
	const result = await instantiate(...args);
	memory = (result.instance ?? result).exports.memory;
	return result;
};
WebAssembly.Instance = new Proxy(WebAssembly.Instance, {
	construct(target, args) {
		const instance = Reflect.construct(target, args);
		memory = instance.exports.memory;
		return instance;
	}
});
let last = performance.now();
function sample(stage) {
	const now = performance.now();
	const {rss, heapUsed} = process.memoryUsage();
	console.log(JSON.stringify({stage, ms:Math.round(now-last), rss, heapUsed, binaryReads, wasmCapacity:memory?.buffer.byteLength ?? 0}));
	last = performance.now();
}
sample('process');
const {LocalLinter, Dialect} = await import(pathToFileURL(path.join(dist,'index.js')));
const {slimBinary} = await import(pathToFileURL(path.join(dist,'slimBinary.js')));
sample('imports');
await slimBinary.setup();
sample('WASM setup');
const linter = new LocalLinter({binary:slimBinary, dialect:Dialect.British});
await linter.getLintConfig(); // Force the otherwise lazy inner Rust linter.
sample('linter construction');
for (const text of ['Hello world.', 'Please fix the eror in the configuration.', 'Please fix the eror in the configuration.']) {
	const findings = await linter.lint(text,{language:'markdown'});
	for (const finding of findings) finding.free();
	sample(text);
}
await linter.dispose();
