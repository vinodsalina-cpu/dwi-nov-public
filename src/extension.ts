import * as vscode from 'vscode';

const viewId = 'dwiNov.home';

class DwiNovViewProvider implements vscode.WebviewViewProvider {
	resolveWebviewView(webviewView: vscode.WebviewView): void {
		webviewView.webview.options = {
			enableScripts: false,
			localResourceRoots: [],
		};
		webviewView.webview.html = this.getHtml();
	}

	private getHtml(): string {
		return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
	<title>Dwi Nov</title>
	<style>
		:root {
			font-family: var(--vscode-font-family);
			font-size: var(--vscode-font-size);
			color: var(--vscode-foreground);
			background: var(--vscode-sideBar-background);
		}
		* { box-sizing: border-box; }
		body {
			min-height: 100vh;
			margin: 0;
			display: grid;
			place-items: center;
			padding: 24px;
		}
		main { width: min(100%, 280px); text-align: center; }
		.mark {
			width: 42px;
			height: 42px;
			margin: 0 auto 18px;
			display: grid;
			place-items: center;
			border: 1px solid var(--vscode-widget-border, var(--vscode-contrastBorder));
			border-radius: 12px;
			color: var(--vscode-textLink-foreground);
			font-size: 19px;
			font-weight: 600;
		}
		h1 { margin: 0; font-size: 16px; font-weight: 600; }
		p { margin: 8px 0 0; color: var(--vscode-descriptionForeground); line-height: 1.5; }
	</style>
</head>
<body>
	<main aria-label="Dwi Nov">
		<div class="mark" aria-hidden="true">N</div>
		<h1>Dwi Nov</h1>
		<p>A new space for your work.</p>
	</main>
</body>
</html>`;
	}
}

export function activate(context: vscode.ExtensionContext): void {
	context.subscriptions.push(
		vscode.window.registerWebviewViewProvider(viewId, new DwiNovViewProvider()),
		vscode.commands.registerCommand('dwiNov.open', () =>
			vscode.commands.executeCommand('workbench.view.extension.dwiNov'),
		),
	);
}