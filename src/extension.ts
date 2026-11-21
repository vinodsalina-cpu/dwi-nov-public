import * as vscode from 'vscode';
import { ReviewWorkflow, type ReviewCommand } from './core/review-workflow';
import { ReviewLogs } from './core/review-logs';
import { ReviewEditor, type PanelPage } from './review-editor';
import { readPanelSettings, searchableSettings, settingsGroups, settingsSections, type SettingKey } from './review-settings';

let archive: ReviewLogs | undefined;

export function activate(context: vscode.ExtensionContext) {
	const configuration = () => vscode.workspace.getConfiguration('dwiNov');
	let prefs = readPanelSettings(configuration());
	const logs = new ReviewLogs(context.globalStorageUri.fsPath, () => prefs.source === 'markov',
		message => { void vscode.window.showWarningMessage(message); });
	archive = logs;
	const workflow = new ReviewWorkflow(undefined, logs.capture);
	const editor = new ReviewEditor(context.extensionUri, workflow, {
		logs, settings: () => prefs,
		async update(key, value) {
			await configuration().update(key, value, vscode.ConfigurationTarget.Global);
		},
		openSettings: async () => {
			await vscode.commands.executeCommand('setContext', 'dwiNov.settingsTree', true);
			await vscode.commands.executeCommand('dwiNov.settings.focus');
		}
	});
	const openPage = async (page: PanelPage, key?: SettingKey) => {
		editor.showPage(page, {key});
		await vscode.commands.executeCommand('setContext', 'dwiNov.settingsTree', false);
		await vscode.commands.executeCommand('dwiNov.home.focus');
		editor.resumePanel();
	};
	context.subscriptions.push(
		editor,
		{ dispose: () => workflow.cancel() },
		vscode.workspace.onDidChangeConfiguration(event => {
			if (event.affectsConfiguration('dwiNov')) {
				prefs = readPanelSettings(configuration());
				editor.refreshSettings();
			}
		}),
		vscode.window.registerWebviewViewProvider('dwiNov.home', editor, {webviewOptions: {retainContextWhenHidden: true}}),
		vscode.window.registerTreeDataProvider('dwiNov.settings', {
			getChildren: (node?: string) => node ? settingsSections.filter(section => section.group === node).map(section => section.name) : settingsGroups,
			getTreeItem(node: string) {
				const parent = settingsGroups.some(group => group === node);
				const item = new vscode.TreeItem(node, parent ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
				item.id = 'settings.' + node;
				if (!parent) item.command = {command: 'dwiNov.settingPage', title: node, arguments: [node]};
				return item;
			}
		}),
		vscode.commands.registerCommand('dwiNov.settingPage', async (node: unknown) => {
			const section = settingsSections.find(item => item.name === node);
			if (section) await openPage(section.page);
		}),
		vscode.commands.registerCommand('dwiNov.returnToDraft', () => openPage('draft')),
		vscode.commands.registerCommand('dwiNov.searchSettings', async () => {
			const selection = await vscode.window.showQuickPick(searchableSettings, {placeHolder: 'Filter settings by key or path', matchOnDescription: true});
			if (selection) await openPage(selection.page, selection.key);
		}),
		vscode.commands.registerCommand('dwiNov.open', () => openPage('draft')),
	);
	return {
		getSnapshot: () => workflow.snapshot,
		subscribe: (listener: () => void) => workflow.subscribe(listener),
		dispatch: (command: ReviewCommand) => workflow.dispatch(command),
		readWorkerInput: (version: number) => workflow.readWorkerInput(version),
		readReplacementAttempts: () => workflow.readReplacementAttempts(),
	};
}

export async function deactivate() { await archive?.close(); }
