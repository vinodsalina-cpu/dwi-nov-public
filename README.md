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

## Review a request

1. Open the **Dwi Nov** sidebar, enter a request and select **Review**. You can also press **⌘ Enter** on macOS or **Ctrl+Enter** on Windows and Linux.
2. The first flagged word is selected. Choose a highlighted word or use the arrows to move between flags. Edit its replacement and select **Replace**, or choose **Keep once** or **Keep all matches**. Open **Kept words** to undo an approval.
3. Select **Check with Harper**. Choose a suggestion to apply it to the draft. The extension rechecks the edited draft with Markov.
4. Select **Rewrite with local Qwen**. Review the source draft and proposed wording. Edit the proposal if needed, then select **Confirm wording** or **Keep original draft**.

Qwen uses the installed Ollama model `qwen3.5:0.8b` via `http://127.0.0.1:11434` on the extension host. Start Ollama locally before requesting a rewrite. If the model is missing, install it with `ollama pull qwen3.5:0.8b`. The confirmed wording is held in the sidebar session. Editing the source invalidates its proposal and confirmation.

The extension host holds the sidebar draft and approvals in memory. Term approvals match exact ASCII words, including case. Occurrence approvals follow unambiguous edits outside the approved word.

The detector uses the gibb 1.0.3 model and scorer with a word threshold of `0.018782003473122023`, at least two suspicious words of at least four ASCII letters, 2–4-word windows and a window-score multiplier of `0.35`. Callers can override these defaults through `MarkovOptions`. The detector returns scored windows. The sidebar shows each distinct suspicious occurrence from those windows. The baseline evidence is in `/Users/vi/Documents/DWI/Experiments/markov-eligibility-review-2026-11-18/REPORT.txt`. Single-word settings were evaluated there and remain outside the default. The model license is in `vendor/gibb-LICENSE`.

### Review validation

Run `npm run test:review` for the headless batch. It follows the workflow's guarded transitions under [ISTQB CTFL §4.2.4](https://istqb.org/wp-content/uploads/2024/11/ISTQB_CTFL_Syllabus_v4.0.1.pdf#page=41).

| State | Event | Next state |
| --- | --- | --- |
| Editor | Edit | Editor |
| Editor, review, ready | Submit | Check |
| Review | Correct text, keep occurrence or term, or revoke | Check |
| Ready | Revoke | Check |
| Check | Blank input | Editor |
| Check | Unresolved flags | Review |
| Check | Nonempty text with every flag resolved | Ready |
| Ready | Edit | Editor |
| Ready | Advance | Ready, returning the exact reviewed text |

The batch also asserts that advance is blocked with unresolved flags and after edits to cleared text. Synthetic detector checks cover offsets, score cutoffs and configuration. Corpus accuracy is tracked by the baseline experiment.
