import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';

suite('Dwi Nov extension', () => {
	test('activates, contributes the view, and opens it', async () => {
		const extension = vscode.extensions.getExtension('dwi-nov.dwi-nov');
		assert.ok(extension, 'Dwi Nov extension should be discoverable');

		await extension.activate();
		assert.strictEqual(extension.isActive, true);

		assert.deepStrictEqual(
			extension.packageJSON.contributes.viewsContainers.activitybar.map(
				(container: { id: string }) => container.id,
			),
			['dwiNov'],
		);

		const commands = await vscode.commands.getCommands(true);
		assert.ok(commands.includes('dwiNov.open'), 'Open command should be registered');

		await vscode.commands.executeCommand('dwiNov.open');
		await vscode.commands.executeCommand('workbench.view.extension.dwiNov');
	});
});
