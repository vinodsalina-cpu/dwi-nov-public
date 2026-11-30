# Dwi Nov

A minimal VS Code extension that adds a Dwi Nov Activity Bar item and sidebar view.

## Install

Use the pnpm version pinned in `package.json`. On Node installations with Corepack, run `corepack enable pnpm` once. Each checkout uses the machine’s shared pnpm store and keeps its own `node_modules` directory.

```sh
pnpm install --frozen-lockfile
pnpm run package
code --install-extension dwi-nov.vsix
```

After installation, select the Dwi Nov icon in the Activity Bar. The view is also available with **Dwi Nov: Open** from the Command Palette.

The **Project Context** view uses native VS Code navigation. Initialize a project to this local checkout, then create and reopen project prompts from the active, completed and archived groups. Project data is stored in the extension's private global storage. Excerpt context is added only after you select files and approve the exact displayed text.

See [Project Context architecture](docs/project-context-architecture.md) for ownership and persistence boundaries, and the [verification handoff](docs/project-context-verification.md) for reproducible Linux container checks and recovery steps.

## Develop

Run `pnpm install --frozen-lockfile`, then press `F5` in VS Code to launch an Extension Development Host with the TypeScript watcher running. The **Dwi Nov: Open** command opens the custom sidebar view.

Run `pnpm run compile` for a one-time build, `pnpm run watch` for file watching, or `pnpm run package` to create the installable VSIX.

## Test

### GitLab Windows Intel runner

Use **Build → Pipelines → New pipeline** in the private GitLab project and select the ref that points to the revision under test. API-triggered pipelines also work. The Windows pilot installs checksum-pinned Node.js 22 x64 and the locked dependencies, then runs the Project Context and review suites. It records the commit, CPU model, RAM, and five-second VM resource samples under `reports/win32-x64/`. The job trace contains the test output.

For a Windows VSIX build, upload `modernbert-v13.zip` to the same project's generic package registry as package `dwi-modernbert`, version `v13`, file `modernbert-v13.zip`. The expected archive SHA-256 is `8788876e7dde50f4ea054f8e1a50d40da4e07fc01ee2f9348238d277f6cd0178`. Select `DWI_WINDOWS_PACKAGE=true` when starting the pipeline. The job checks the individual model files, packages the VSIX, then unpacks it and runs a native rewrite from its contents. Download the VSIX, its checksum, cold inference timing and resource reports from the job artifacts.

### Local Linux test suites

Stage the target Git worktree with the shared runner helper as described in [AGENTS.md](AGENTS.md). Install the locked dependencies in the guest and run `pnpm run test:review` and `pnpm run test:project-context` there. For extension-host coverage, use the [sandboxed VS Code 1.109.0 command](docs/project-context-verification.md#reproduce-the-direct-sandboxed-extension-host-run) after packaging the staged worktree. For the prompt lifecycle regressions, run the same sandboxed extension host with a fresh profile, a disposable workspace containing two local folders, and `/home/coder/workspace/test/prompt-lifecycle.e2e.cjs` in the runner's files list.

## Review a request

1. Write at least five words and 15 characters in step **1**. Harper and Markov check the input after a short pause. Select **Next** to see suggested edits in the same editor.
2. Step **2** shows each original word struck through beside its replacement. Hover over a suggestion or an unresolved word to review it. When all unresolved words are handled, select **Rewrite**.
3. Step **3** shows the model’s wording in the editor. You can edit it there. Click any reached number to revisit that step, including the original input or the marked-up suggestions.
4. To start a different version, edit step **1** and select **Next**. **Archive and continue** keeps the earlier draft and all its completed steps in History. **Keep editing** leaves the current draft active.

Rewrite uses the local Ollama model `qwen3.5:0.8b` at `http://127.0.0.1:11434` on the extension host. The formal rewrite is required after spelling and grammar review, including for already-clean prompts. Start Ollama on the extension host before continuing to Step 3. If the model is missing, install it with `ollama pull qwen3.5:0.8b`.

The extension host holds the sidebar draft and approvals in memory. Term approvals are case-sensitive and scoped to the current request. Occurrence approvals follow unambiguous edits outside the approved word.

The detector uses the gibb 1.0.3 model and scorer with a word threshold of `0.018782003473122023`, at least two suspicious words of at least four ASCII letters, 2–4-word windows and a window-score multiplier of `0.35`. Callers can override these defaults through `MarkovOptions`. The detector returns scored windows. The sidebar shows each distinct suspicious occurrence from those windows. The baseline evidence is in `/Users/vi/Documents/DWI/Experiments/markov-eligibility-review-2026-11-18/REPORT.txt`. Single-word settings were evaluated there and remain outside the default. The model license is in `vendor/gibb-LICENSE`.

### Review validation

Run `pnpm run test:review` for the headless batch. It exercises whole-text review, the worker phase matrix, the actual sidebar script, the extension's worker API, concurrent edits, history, cancellations and retries. The batch uses real Harper and a controlled Qwen transport. The review records the findings, acceptance decisions, full transition table and validation scope. [Combined workflow review](REVIEW-WORKFLOW.md)
