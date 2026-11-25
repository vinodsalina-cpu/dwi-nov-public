const { build } = require('esbuild');
const { resolve } = require('node:path');
const { execFileSync } = require('node:child_process');

const root = resolve(__dirname, '..');
const output = resolve(root, 'out/project-context');
const options = {
	absWorkingDir: root,
	bundle: true,
	logLevel: 'warning',
	tsconfig: 'project-context/tsconfig.json',
};
const source = name => 'project-context/' + name;

async function run() {
	execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '--project', source('tsconfig.json')],
		{ cwd: root, stdio: 'inherit' });
	if (process.argv.includes('--tests')) {
		await build({ ...options, platform: 'node', format: 'esm', target: 'node22',
			entryPoints: ['host-message.contract', 'project-context-migration', 'project-context.integration', 'recommendation.contract']
				.map(name => source('tests/' + name + '.test.ts')),
			outdir: resolve(output, 'test'), outExtension: { '.js': '.mjs' },
		});
		return;
	}
	await Promise.all([
		build({ ...options, entryPoints: [source('apps/vscode/src/extension.ts')], platform: 'node',
			format: 'cjs', target: 'node22', external: ['vscode'], outfile: resolve(output, 'provider.cjs') }),
		build({ ...options, entryPoints: [source('apps/bff/src/service.ts')], platform: 'node',
			format: 'esm', target: 'node22', outfile: resolve(output, 'service.mjs') }),
		build({ ...options, entryPoints: [source('apps/web/src/main.tsx')], platform: 'browser',
			format: 'esm', target: 'chrome130', minify: true, define: { 'process.env.NODE_ENV': '"production"' },
			outfile: resolve(output, 'webview/app.js') }),
	]);
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
