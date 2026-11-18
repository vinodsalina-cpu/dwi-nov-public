# Dwi Nov

A minimal VS Code extension that adds a Dwi Nov Activity Bar item and sidebar view.

## Install

```sh
npm install
npm run package
code --install-extension dwi-nov.vsix
```

After installation, select the Dwi Nov icon in the Activity Bar. The view is also available with **Dwi Nov: Open** from the Command Palette.

## Develop

Run `npm install`, then press `F5` in VS Code to launch an Extension Development Host with the TypeScript watcher running. The **Dwi Nov: Open** command opens the custom sidebar view.

Run `npm run compile` for a one-time build, `npm run watch` for file watching, or `npm run package` to create the installable VSIX.

## Test

Run `npm test` to execute the integration suite in VS Code 1.109.0. The suite activates the extension in an isolated Electron host, verifies the contributed container, and opens it through the registered command.