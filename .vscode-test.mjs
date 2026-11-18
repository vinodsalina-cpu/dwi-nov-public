import { defineConfig } from '@vscode/test-cli';

export default defineConfig({
	files: 'out/test/**/*.test.js',
	version: '1.109.0',
	workspaceFolder: './test/fixtures/workspace',
	mocha: {
		ui: 'tdd',
		timeout: 20000,
	},
});
