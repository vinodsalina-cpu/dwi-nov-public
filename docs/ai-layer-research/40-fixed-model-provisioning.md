# 40. How does one extension installation deliver the fixed runtime and weights?

Research group 6. Can the candidate live comfortably inside the extension?

**Research phase** Before first release

Compare bundling with mandatory automatic provisioning on installation. Verify integrity, interrupted setup, and offline use after provisioning.

## Repository answer

**Coverage** 3/10

Today the VSIX installs the extension. The README tells the user to start Ollama and pull the fixed Qwen tag separately. The clean-profile helper checks the VSIX hash and installed extension ID. That gives a tested installation pattern for the extension itself. [VSIX install](../../README.md#L5) · [Manual model setup](../../README.md#L32) · [Headless test helper](../../scripts/headless-vscode.sh#L162)

## Evidence and next steps

**Next work.** Choose a fixed-asset packaging or mandatory provisioning flow and implement identity checks, recovery and offline reuse.

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q40-d1"></a>

#### Q40-D1 — Provision one fixed application asset set

**Decision.** Package the platform-native runtime with the extension and automatically provision its fixed model asset set from a versioned release manifest. The user installs the extension, not Ollama or a selected model. Download to staging, verify the manifest's digest, atomically promote the complete version and reuse it offline. Coordinate concurrent setup with an asset-install lock. A later external provider can disable local inference while the required local assets remain installed.

**Grounding.** Platform-specific VSIXs carry native dependencies, and the existing clean-install helper demonstrates digest-bound extension installation. Extending that pattern to mandatory fixed assets matches the product requirement. [VS Code platform packages](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#platform-specific-extensions) · [Existing package verification](../../scripts/headless-vscode.sh#L162)

[Follow-up — Implement interrupted setup/retry, digest mismatch and offline reuse checks; choose the actual hosting/packaging size from the built artifact.]
