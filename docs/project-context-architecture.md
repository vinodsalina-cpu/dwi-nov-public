# Project Context architecture

## Boundary and ownership

`ReviewWorkflow` remains the existing interactive reviewer and owns its live, in-memory editing state. Project Context adds a host-independent core in `src/project-context/` for project and prompt records, lifecycle operations, candidate resolution, and storage contracts. It stores review checkpoints as opaque JSON-safe values through `ReviewWorkflow.exportCheckpoint()` / `restoreCheckpoint()`; it does not replace or embed the reviewer. The VS Code adapter in `src/project-context/vscode-*.ts` supplies workspace discovery, consent UI, and private profile storage. The core has no VS Code or model-provider dependency.

The current adapter supports local `file:` workspace folders in the desktop extension host. Remote and virtual URI schemes are unsupported for project persistence; ordinary scratch review remains available. Each workspace folder is resolved independently. An explicit project selection takes precedence; otherwise the active resource is matched to the unique deepest containing project, then a sole candidate can be selected. Ambiguity remains unresolved rather than depending on folder order.

Checkout identity combines platform, filesystem device and inode, and canonical real path. The path is also checked against the registered checkout when reopening or mutating. This distinguishes separate checkouts while allowing the same local checkout opened in another workspace arrangement to retain its project records. It is a local identity, not a cross-machine or Git identity. Branch changes do not create a new project. Optional Git state may describe a checkout, but Git and any model provider are not required for record access or restoration.

## Records, views, and scopes

The core owns one project record per checkout identity and prompt records keyed by project and prompt ID. Prompt checkpoints and their summaries are authoritative. Active, completed, archived, recent, and search views are projections of those records; recency updates access metadata, and archive/restore changes prompt metadata without creating a second prompt collection. Revisions use compare-and-write so concurrent or stale edits surface a conflict.

| Scope | Responsibility |
|---|---|
| Global profile | Versioned project and prompt records under `ExtensionContext.globalStorageUri/project-context`; bounded project recents and hidden-recent UI state in extension `globalState`. Records are private to the VS Code profile and local machine. |
| Workspace | Selected project/navigation state in `workspaceState`; it does not own prompt content or project identity. |
| Repository | `.dwi/project.yaml` remains repository-owned and versionable. This adapter does not write it or use it as a replacement for private records. |
| Configuration | User preferences and resource-scoped settings belong in VS Code configuration if introduced; not in project records. |
| Secrets | Credentials belong in `SecretStorage`; the context records must not become a secret store. Selected context files with secret-like names or obvious secret content are rejected. |
| Cache | Derived indexes and optimization caches are rebuildable and are not currently implemented by this foundation. |
| Runtime | Live `ReviewWorkflow`, active operations, cancellation, and subscriptions remain in memory. |

The profile location is the supported persistence boundary today. There is no synchronization or cross-profile portability contract. Opening a project or restoring a prompt does not invoke an inference provider.

## Selection, consent, provenance, and invalidation

Project and prompt selection is explicit or deterministically resolved as described above. A project prompt is bound to its owning project ID. Before opening it, the adapter validates the stored checkpoint and verifies the owning checkout; only then does it replace the live reviewer state. Serialized, debounced autosaves flush before transitions. A save carries the opened revision, and storage errors or conflicts leave the live review available rather than silently replacing it.

Context is opt-in and file-by-file. The user selects files, the adapter resolves symlinks and checks canonical containment within the project, bounds reads, rejects sensitive paths/content, then presents the exact excerpts and source names for approval. Approval records consent time, source references, captured excerpts, SHA-256 fingerprints, and a checkout basis fingerprint. Before committing approval, the adapter rechecks the checkout basis and rereads each source; changed, moved, outside, or newly sensitive sources are refused. Context is supplied from approved records only. No background scan infers project context, and Git branch or provider state does not silently grant consent.

## Atomic revisions and recovery

`FileRecordStore` writes immutable numbered revisions. It serializes the JSON payload and metadata into a private staging directory, syncs the files, then renames that directory to the next revision directory; the rename is the commit point. A failed pre-commit write leaves the prior revision readable and removes its staging directory where possible. Concurrent revision claims are retried or reported as conflicts. A post-commit directory-sync failure does not report the committed write as failed.

Reads scan newest to oldest for a valid committed revision. If a newer slot is incomplete or corrupt but an earlier revision is valid, that earlier record is returned with `recovered: true`. Recovered records are readable but rejected for mutation, preserving evidence for explicit recovery instead of overwriting it. If slots exist but none is valid, reads report corruption; list operations isolate malformed items. Recovery means retaining and inspecting the on-disk record history; this foundation provides no automatic repair or importer.

## Rollout and deferred work

The former tracked SQLite service/web prototype is out of the extension implementation. Its source remains in repository history, but this rollout does not open, copy, migrate, or import its database. Legacy SQLite contents remain untouched and outside the new adapter. There is no compatibility promise between that prototype and the new record format.

Future hosts can implement `RecordStore` and `ProjectContextHost` adapters without moving domain rules into VS Code. Possible hosts include other extension environments or a future standalone client. Shared project declarations, remote URI support, Git-aware identity, synchronization, migration/import tooling, indexes, caches, provider routing, and preference learning are deferred. They require separate ownership, trust, and compatibility decisions.

## Baselines

Requested base: `fdeea2630192b467af5af36067a51b12bf225089`. Isolated implementation baseline: `fa96d7f474cd5f4c58c9f5f2643432f1782a2e89`. Branch: `codex/project-context-foundation`.
