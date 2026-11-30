// Repack the DWI Harper distribution with its rebuilt slim WASM.
// Usage: node prototypes/harper/repack.cjs INPUT_TGZ REBUILT_WASM OUTPUT_TGZ
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const [source, wasm, destination] = process.argv.slice(2).map(p => path.resolve(p));
const directory = fs.mkdtempSync(path.join(os.tmpdir(),'dwi-harper-repack-'));
try {
	execFileSync('tar',['-xzf',source,'-C',directory]);
	const dist = path.join(directory,'package/dist');
	const file = path.join(dist,'harper_wasm_slim_bg.wasm');
	const before = fs.readFileSync(file), after = fs.readFileSync(wasm);
	const modules = [before,after].map(bytes => new WebAssembly.Module(bytes));
	for (const kind of ['imports','exports']) {
		const signatures = modules.map(module => WebAssembly.Module[kind](module).map(v => JSON.stringify(v)).sort());
		assert.deepEqual(signatures[0],signatures[1], 'WASM interface changed');
	}
	function replaceOnce(file, original, replacement) {
		const text = fs.readFileSync(file,'utf8');
		const i = text.indexOf(original);
		assert.ok(i >= 0 && text.indexOf(original,i+original.length) === -1, path.basename(file));
		fs.writeFileSync(file, text.slice(0,i) + replacement + text.slice(i+original.length));
	}
	replaceOnce(path.join(dist,'slimBinaryInlined.js'),before.toString('base64'),after.toString('base64'));
	fs.writeFileSync(file,after);
	// In slim mode the default glue and requested module use the same file.
	// The old glue evaluated fs.readFile twice even though it instantiated once.
	for (const name of ['BinaryModule-DMhzYB6c.js','index.js']) {
		const line = 'const exports = loadGlue(glueFlavor);';
		const local = [
			line,
			'\tif (glueFlavor === "slim" && typeof process !== "undefined" && binary.startsWith("file://")) {',
			'\t\tconst compiled = await WebAssembly.compile(await getInitInput(binary));',
			'\t\texports.initSync({module: compiled});',
			'\t\treturn exports;',
			'\t}'
		].join('\n');
		// The remote worker source in index.js is embedded inside a JS string.
		replaceOnce(path.join(dist,name),line,name === 'index.js' ? JSON.stringify(local).slice(1,-1) : local);
	}
	execFileSync('tar',['--sort=name','--mtime=@0','--owner=0','--group=0','--numeric-owner',
		'-czf',destination,'-C',directory,'package']);
} finally { fs.rmSync(directory,{recursive:true,force:true}); }
