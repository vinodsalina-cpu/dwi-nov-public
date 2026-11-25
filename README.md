# Dwi Nov

A minimal VS Code extension that adds a Dwi Nov Activity Bar item and sidebar view.

## Install

```sh
npm install
npm run package
code --install-extension dwi-nov.vsix
```

After installation, select the Dwi Nov icon in the Activity Bar. The view is also available with **Dwi Nov: Open** from the Command Palette.

The **Project Context** view uses native VS Code navigation. Initialize a project to this local checkout, then create and reopen project prompts from the active, completed and archived groups. Project data is stored in the extension's private global storage. Excerpt context is added only after you select files and approve the exact displayed text.

See [Project Context architecture](docs/project-context-architecture.md) for ownership and persistence boundaries, and the [verification handoff](docs/project-context-verification.md) for reproducible Linux container checks and recovery steps.

## Develop

Run `npm install`, then press `F5` in VS Code to launch an Extension Development Host with the TypeScript watcher running. The **Dwi Nov: Open** command opens the custom sidebar view.

Run `npm run compile` for a one-time build, `npm run watch` for file watching, or `npm run package` to create the installable VSIX.

## Test

Run `npm test` to execute the integration suite in VS Code 1.109.0. The suite activates the extension in an isolated Electron host, verifies the contributed container, and opens it through the registered command.

## Review a request

1. Write at least five words and 15 characters in step **1**. Harper and Markov check the input after a short pause. Select **Next** to see suggested edits in the same editor.
2. Step **2** shows each original word struck through beside its replacement. Hover over a suggestion or an unresolved word to review it. When all unresolved words are handled, select **Rewrite**.
3. Step **3** shows the model’s wording in the editor. You can edit it there. Click any reached number to revisit that step, including the original input or the marked-up suggestions.
4. To start a different version, edit step **1** and select **Next**. **Archive and continue** keeps the earlier draft and all its completed steps in History. **Keep editing** leaves the current draft active.

Rewrite uses the local Ollama model `qwen3.5:0.8b` at `http://127.0.0.1:11434` on the extension host. Start Ollama before requesting a rewrite. If the model is missing, install it with `ollama pull qwen3.5:0.8b`.

The extension host holds the sidebar draft and approvals in memory. Term approvals are case-sensitive and scoped to the current request. Occurrence approvals follow unambiguous edits outside the approved word.

The detector uses the gibb 1.0.3 model and scorer with a word threshold of `0.018782003473122023`, at least two suspicious words of at least four ASCII letters, 2–4-word windows and a window-score multiplier of `0.35`. Callers can override these defaults through `MarkovOptions`. The detector returns scored windows. The sidebar shows each distinct suspicious occurrence from those windows. The baseline evidence is in `/Users/vi/Documents/DWI/Experiments/markov-eligibility-review-2026-11-18/REPORT.txt`. Single-word settings were evaluated there and remain outside the default. The model license is in `vendor/gibb-LICENSE`.

### Review validation

Run `npm run test:review` for the headless batch. It exercises whole-text review, the worker phase matrix, the actual sidebar script, the extension's worker API, concurrent edits, history, cancellations and retries. The batch uses real Harper and a controlled Qwen transport. The review records the findings, acceptance decisions, full transition table and validation scope. [Combined workflow review](REVIEW-WORKFLOW.md)
