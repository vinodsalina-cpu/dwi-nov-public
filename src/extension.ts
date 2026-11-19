import * as vscode from 'vscode';
import { ReviewEditor } from './review-editor';

export function activate(context: vscode.ExtensionContext): void {
	context.subscriptions.push(
		vscode.window.registerWebviewViewProvider('dwiNov.home', new ReviewEditor(context.extensionUri)),
		vscode.commands.registerCommand('dwiNov.open', () =>
			vscode.commands.executeCommand('workbench.view.extension.dwiNov'),
		),
	);
}
