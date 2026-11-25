# Harper.js documentation

Guide summaries and API reference index for the public Harper.js documentation, collected 20 November 2026. The linked pages provide the full official text and signatures.

## Guides

### Introduction

Harper.js provides a JavaScript and TypeScript interface to the Harper engine compiled to WebAssembly. Install the ESM package with npm or use browser module imports. [Official guide](https://writewithharper.com/docs/harperjs/introduction)

### Linting

Both implementations expose the asynchronous Linter interface. Use LocalLinter for processing on the current JavaScript thread and WorkerLinter to move processing to a Web Worker. Construct the linter with a binary module and optionally an English dialect. Use lint() to get findings and applySuggestion() to apply a selected fix to its source text. The interface also covers dictionaries, ignored findings, configuration, and custom Weirpacks. [Official guide](https://writewithharper.com/docs/harperjs/linting)

### Spans

A lint span locates the reported text and gives the range used by its suggestions. The WebAssembly-backed span is retrieved through lint.span(). Check the index convention against the package version before mapping ranges around emoji or other supplementary Unicode characters. [Official guide](https://writewithharper.com/docs/harperjs/spans)

### Configure rules

Get the current rule settings with getLintConfig() and write settings with setLintConfig(). In the flat configuration, true enables a rule, false disables it, and null selects the default. Allow for rule names and defaults to evolve across releases. [Official guide](https://writewithharper.com/docs/harperjs/configurerules)

### Node.js

Import the ESM package and the WebAssembly binary module, instantiate LocalLinter, then await lint(). Read the returned spans, messages, and suggestions. Dispose the linter after use. The browser WorkerLinter relies on Web APIs. [Official guide](https://writewithharper.com/docs/harperjs/node)

### CDN

Load Harper.js through browser ESM imports. The official example uses a CDN-hosted inlined binary and WorkerLinter to lint textarea input off the browser main thread. Keep binary and package imports on a matching version. [Official guide](https://writewithharper.com/docs/harperjs/CDN)

## API reference

[Reference home](https://writewithharper.com/docs/harperjs/ref/index.html) · [Package exports](https://writewithharper.com/docs/harperjs/ref/harper.js.html)

### `binarymodule`

- [`binarymodule.getdefaultlintconfig`](https://writewithharper.com/docs/harperjs/ref/harper.js.binarymodule.getdefaultlintconfig.html)
- [`binarymodule.getdefaultlintconfigasjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.binarymodule.getdefaultlintconfigasjson.html)
- [`binarymodule.glueflavor`](https://writewithharper.com/docs/harperjs/ref/harper.js.binarymodule.glueflavor.html)
- [`binarymodule`](https://writewithharper.com/docs/harperjs/ref/harper.js.binarymodule.html)
- [`binarymodule.setup`](https://writewithharper.com/docs/harperjs/ref/harper.js.binarymodule.setup.html)
- [`binarymodule.totitlecase`](https://writewithharper.com/docs/harperjs/ref/harper.js.binarymodule.totitlecase.html)
- [`binarymodule.url`](https://writewithharper.com/docs/harperjs/ref/harper.js.binarymodule.url.html)

### `createbinarymodulefromurl`

- [`createbinarymodulefromurl`](https://writewithharper.com/docs/harperjs/ref/harper.js.createbinarymodulefromurl.html)

### `dialect`

- [`dialect`](https://writewithharper.com/docs/harperjs/ref/harper.js.dialect.html)

### `html`

- [`html`](https://writewithharper.com/docs/harperjs/ref/harper.js.html)

### `lint`

- [`lint._symbol.dispose_`](https://writewithharper.com/docs/harperjs/ref/harper.js.lint._symbol.dispose_.html)
- [`lint.free`](https://writewithharper.com/docs/harperjs/ref/harper.js.lint.free.html)
- [`lint.from_json`](https://writewithharper.com/docs/harperjs/ref/harper.js.lint.from_json.html)
- [`lint.get_problem_text`](https://writewithharper.com/docs/harperjs/ref/harper.js.lint.get_problem_text.html)
- [`lint`](https://writewithharper.com/docs/harperjs/ref/harper.js.lint.html)
- [`lint.lint_kind`](https://writewithharper.com/docs/harperjs/ref/harper.js.lint.lint_kind.html)
- [`lint.lint_kind_pretty`](https://writewithharper.com/docs/harperjs/ref/harper.js.lint.lint_kind_pretty.html)
- [`lint.message`](https://writewithharper.com/docs/harperjs/ref/harper.js.lint.message.html)
- [`lint.message_html`](https://writewithharper.com/docs/harperjs/ref/harper.js.lint.message_html.html)
- [`lint.span`](https://writewithharper.com/docs/harperjs/ref/harper.js.lint.span.html)
- [`lint.suggestion_count`](https://writewithharper.com/docs/harperjs/ref/harper.js.lint.suggestion_count.html)
- [`lint.suggestions`](https://writewithharper.com/docs/harperjs/ref/harper.js.lint.suggestions.html)
- [`lint.to_json`](https://writewithharper.com/docs/harperjs/ref/harper.js.lint.to_json.html)

### `lintconfig`

- [`lintconfig`](https://writewithharper.com/docs/harperjs/ref/harper.js.lintconfig.html)

### `linter`

- [`linter.applysuggestion`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.applysuggestion.html)
- [`linter.clearignoredlints`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.clearignoredlints.html)
- [`linter.clearwords`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.clearwords.html)
- [`linter.contexthash`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.contexthash.html)
- [`linter.dispose`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.dispose.html)
- [`linter.exportignoredlints`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.exportignoredlints.html)
- [`linter.exportwords`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.exportwords.html)
- [`linter.generatestatsfile`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.generatestatsfile.html)
- [`linter.getdefaultlintconfig`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.getdefaultlintconfig.html)
- [`linter.getdefaultlintconfigasjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.getdefaultlintconfigasjson.html)
- [`linter.getdialect`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.getdialect.html)
- [`linter.getlintconfig`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.getlintconfig.html)
- [`linter.getlintconfigasjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.getlintconfigasjson.html)
- [`linter.getlintdescriptions`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.getlintdescriptions.html)
- [`linter.getlintdescriptionsasjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.getlintdescriptionsasjson.html)
- [`linter.getlintdescriptionshtml`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.getlintdescriptionshtml.html)
- [`linter.getlintdescriptionshtmlasjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.getlintdescriptionshtmlasjson.html)
- [`linter.getstructuredlintconfig`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.getstructuredlintconfig.html)
- [`linter.getstructuredlintconfigjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.getstructuredlintconfigjson.html)
- [`linter`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.html)
- [`linter.ignorelint`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.ignorelint.html)
- [`linter.ignorelinthash`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.ignorelinthash.html)
- [`linter.ignorelints`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.ignorelints.html)
- [`linter.importignoredlints`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.importignoredlints.html)
- [`linter.importstatsfile`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.importstatsfile.html)
- [`linter.importwords`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.importwords.html)
- [`linter.islikelyenglish`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.islikelyenglish.html)
- [`linter.isolateenglish`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.isolateenglish.html)
- [`linter.lint`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.lint.html)
- [`linter.loadweirpackfromblob`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.loadweirpackfromblob.html)
- [`linter.loadweirpackfrombytes`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.loadweirpackfrombytes.html)
- [`linter.organizedlints`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.organizedlints.html)
- [`linter.setdialect`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.setdialect.html)
- [`linter.setlintconfig`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.setlintconfig.html)
- [`linter.setlintconfigwithjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.setlintconfigwithjson.html)
- [`linter.setup`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.setup.html)
- [`linter.summarizestats`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.summarizestats.html)
- [`linter.totitlecase`](https://writewithharper.com/docs/harperjs/ref/harper.js.linter.totitlecase.html)

### `linterinit`

- [`linterinit.binary`](https://writewithharper.com/docs/harperjs/ref/harper.js.linterinit.binary.html)
- [`linterinit.dialect`](https://writewithharper.com/docs/harperjs/ref/harper.js.linterinit.dialect.html)
- [`linterinit`](https://writewithharper.com/docs/harperjs/ref/harper.js.linterinit.html)

### `lintkind`

- [`lintkind`](https://writewithharper.com/docs/harperjs/ref/harper.js.lintkind.html)

### `lintoptions`

- [`lintoptions.dedup`](https://writewithharper.com/docs/harperjs/ref/harper.js.lintoptions.dedup.html)
- [`lintoptions.forceallheadings`](https://writewithharper.com/docs/harperjs/ref/harper.js.lintoptions.forceallheadings.html)
- [`lintoptions`](https://writewithharper.com/docs/harperjs/ref/harper.js.lintoptions.html)
- [`lintoptions.isolateenglish`](https://writewithharper.com/docs/harperjs/ref/harper.js.lintoptions.isolateenglish.html)
- [`lintoptions.language`](https://writewithharper.com/docs/harperjs/ref/harper.js.lintoptions.language.html)
- [`lintoptions.regex_mask`](https://writewithharper.com/docs/harperjs/ref/harper.js.lintoptions.regex_mask.html)

### `locallinter`

- [`locallinter._constructor_`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter._constructor_.html)
- [`locallinter.applysuggestion`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.applysuggestion.html)
- [`locallinter.binary`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.binary.html)
- [`locallinter.clearignoredlints`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.clearignoredlints.html)
- [`locallinter.clearwords`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.clearwords.html)
- [`locallinter.contexthash`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.contexthash.html)
- [`locallinter.dispose`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.dispose.html)
- [`locallinter.exportignoredlints`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.exportignoredlints.html)
- [`locallinter.exportwords`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.exportwords.html)
- [`locallinter.generatestatsfile`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.generatestatsfile.html)
- [`locallinter.getdefaultlintconfig`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.getdefaultlintconfig.html)
- [`locallinter.getdefaultlintconfigasjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.getdefaultlintconfigasjson.html)
- [`locallinter.getdialect`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.getdialect.html)
- [`locallinter.getlintconfig`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.getlintconfig.html)
- [`locallinter.getlintconfigasjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.getlintconfigasjson.html)
- [`locallinter.getlintdescriptions`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.getlintdescriptions.html)
- [`locallinter.getlintdescriptionsasjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.getlintdescriptionsasjson.html)
- [`locallinter.getlintdescriptionshtml`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.getlintdescriptionshtml.html)
- [`locallinter.getlintdescriptionshtmlasjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.getlintdescriptionshtmlasjson.html)
- [`locallinter.getstructuredlintconfig`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.getstructuredlintconfig.html)
- [`locallinter.getstructuredlintconfigjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.getstructuredlintconfigjson.html)
- [`locallinter`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.html)
- [`locallinter.ignorelint`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.ignorelint.html)
- [`locallinter.ignorelinthash`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.ignorelinthash.html)
- [`locallinter.ignorelints`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.ignorelints.html)
- [`locallinter.importignoredlints`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.importignoredlints.html)
- [`locallinter.importstatsfile`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.importstatsfile.html)
- [`locallinter.importwords`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.importwords.html)
- [`locallinter.islikelyenglish`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.islikelyenglish.html)
- [`locallinter.isolateenglish`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.isolateenglish.html)
- [`locallinter.lint`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.lint.html)
- [`locallinter.loadweirpackfromblob`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.loadweirpackfromblob.html)
- [`locallinter.loadweirpackfrombytes`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.loadweirpackfrombytes.html)
- [`locallinter.organizedlints`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.organizedlints.html)
- [`locallinter.setdialect`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.setdialect.html)
- [`locallinter.setlintconfig`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.setlintconfig.html)
- [`locallinter.setlintconfigwithjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.setlintconfigwithjson.html)
- [`locallinter.setup`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.setup.html)
- [`locallinter.summarizestats`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.summarizestats.html)
- [`locallinter.totitlecase`](https://writewithharper.com/docs/harperjs/ref/harper.js.locallinter.totitlecase.html)

### `packweirpackfiles`

- [`packweirpackfiles`](https://writewithharper.com/docs/harperjs/ref/harper.js.packweirpackfiles.html)

### `span`

- [`span._symbol.dispose_`](https://writewithharper.com/docs/harperjs/ref/harper.js.span._symbol.dispose_.html)
- [`span.end`](https://writewithharper.com/docs/harperjs/ref/harper.js.span.end.html)
- [`span.free`](https://writewithharper.com/docs/harperjs/ref/harper.js.span.free.html)
- [`span.from_json`](https://writewithharper.com/docs/harperjs/ref/harper.js.span.from_json.html)
- [`span`](https://writewithharper.com/docs/harperjs/ref/harper.js.span.html)
- [`span.is_empty`](https://writewithharper.com/docs/harperjs/ref/harper.js.span.is_empty.html)
- [`span.len`](https://writewithharper.com/docs/harperjs/ref/harper.js.span.len.html)
- [`span.new`](https://writewithharper.com/docs/harperjs/ref/harper.js.span.new.html)
- [`span.start`](https://writewithharper.com/docs/harperjs/ref/harper.js.span.start.html)
- [`span.to_json`](https://writewithharper.com/docs/harperjs/ref/harper.js.span.to_json.html)

### `structuredlintboolsetting`

- [`structuredlintboolsetting.bool`](https://writewithharper.com/docs/harperjs/ref/harper.js.structuredlintboolsetting.bool.html)
- [`structuredlintboolsetting`](https://writewithharper.com/docs/harperjs/ref/harper.js.structuredlintboolsetting.html)

### `structuredlintconfig`

- [`structuredlintconfig`](https://writewithharper.com/docs/harperjs/ref/harper.js.structuredlintconfig.html)
- [`structuredlintconfig.settings`](https://writewithharper.com/docs/harperjs/ref/harper.js.structuredlintconfig.settings.html)

### `structuredlintgroupsetting`

- [`structuredlintgroupsetting.group`](https://writewithharper.com/docs/harperjs/ref/harper.js.structuredlintgroupsetting.group.html)
- [`structuredlintgroupsetting`](https://writewithharper.com/docs/harperjs/ref/harper.js.structuredlintgroupsetting.html)

### `structuredlintoneofmanysetting`

- [`structuredlintoneofmanysetting`](https://writewithharper.com/docs/harperjs/ref/harper.js.structuredlintoneofmanysetting.html)
- [`structuredlintoneofmanysetting.oneofmany`](https://writewithharper.com/docs/harperjs/ref/harper.js.structuredlintoneofmanysetting.oneofmany.html)

### `structuredlintsetting`

- [`structuredlintsetting`](https://writewithharper.com/docs/harperjs/ref/harper.js.structuredlintsetting.html)

### `suggestion`

- [`suggestion._symbol.dispose_`](https://writewithharper.com/docs/harperjs/ref/harper.js.suggestion._symbol.dispose_.html)
- [`suggestion.free`](https://writewithharper.com/docs/harperjs/ref/harper.js.suggestion.free.html)
- [`suggestion.from_json`](https://writewithharper.com/docs/harperjs/ref/harper.js.suggestion.from_json.html)
- [`suggestion.get_replacement_text`](https://writewithharper.com/docs/harperjs/ref/harper.js.suggestion.get_replacement_text.html)
- [`suggestion`](https://writewithharper.com/docs/harperjs/ref/harper.js.suggestion.html)
- [`suggestion.kind`](https://writewithharper.com/docs/harperjs/ref/harper.js.suggestion.kind.html)
- [`suggestion.to_json`](https://writewithharper.com/docs/harperjs/ref/harper.js.suggestion.to_json.html)

### `suggestionkind`

- [`suggestionkind`](https://writewithharper.com/docs/harperjs/ref/harper.js.suggestionkind.html)

### `summary`

- [`summary`](https://writewithharper.com/docs/harperjs/ref/harper.js.summary.html)
- [`summary.lint_counts`](https://writewithharper.com/docs/harperjs/ref/harper.js.summary.lint_counts.html)
- [`summary.misspelled`](https://writewithharper.com/docs/harperjs/ref/harper.js.summary.misspelled.html)
- [`summary.total_applied`](https://writewithharper.com/docs/harperjs/ref/harper.js.summary.total_applied.html)

### `unpackweirpackbytes`

- [`unpackweirpackbytes`](https://writewithharper.com/docs/harperjs/ref/harper.js.unpackweirpackbytes.html)

### `weirpackarchive`

- [`weirpackarchive`](https://writewithharper.com/docs/harperjs/ref/harper.js.weirpackarchive.html)

### `weirpacktestfailure`

- [`weirpacktestfailure.expected`](https://writewithharper.com/docs/harperjs/ref/harper.js.weirpacktestfailure.expected.html)
- [`weirpacktestfailure.got`](https://writewithharper.com/docs/harperjs/ref/harper.js.weirpacktestfailure.got.html)
- [`weirpacktestfailure`](https://writewithharper.com/docs/harperjs/ref/harper.js.weirpacktestfailure.html)

### `weirpacktestfailures`

- [`weirpacktestfailures`](https://writewithharper.com/docs/harperjs/ref/harper.js.weirpacktestfailures.html)

### `workerlinter`

- [`workerlinter._constructor_`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter._constructor_.html)
- [`workerlinter.applysuggestion`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.applysuggestion.html)
- [`workerlinter.clearignoredlints`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.clearignoredlints.html)
- [`workerlinter.clearwords`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.clearwords.html)
- [`workerlinter.contexthash`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.contexthash.html)
- [`workerlinter.dispose`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.dispose.html)
- [`workerlinter.exportignoredlints`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.exportignoredlints.html)
- [`workerlinter.exportwords`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.exportwords.html)
- [`workerlinter.generatestatsfile`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.generatestatsfile.html)
- [`workerlinter.getdefaultlintconfig`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.getdefaultlintconfig.html)
- [`workerlinter.getdefaultlintconfigasjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.getdefaultlintconfigasjson.html)
- [`workerlinter.getdialect`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.getdialect.html)
- [`workerlinter.getlintconfig`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.getlintconfig.html)
- [`workerlinter.getlintconfigasjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.getlintconfigasjson.html)
- [`workerlinter.getlintdescriptions`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.getlintdescriptions.html)
- [`workerlinter.getlintdescriptionsasjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.getlintdescriptionsasjson.html)
- [`workerlinter.getlintdescriptionshtml`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.getlintdescriptionshtml.html)
- [`workerlinter.getlintdescriptionshtmlasjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.getlintdescriptionshtmlasjson.html)
- [`workerlinter.getstructuredlintconfig`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.getstructuredlintconfig.html)
- [`workerlinter.getstructuredlintconfigjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.getstructuredlintconfigjson.html)
- [`workerlinter`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.html)
- [`workerlinter.ignorelint`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.ignorelint.html)
- [`workerlinter.ignorelinthash`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.ignorelinthash.html)
- [`workerlinter.ignorelints`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.ignorelints.html)
- [`workerlinter.importignoredlints`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.importignoredlints.html)
- [`workerlinter.importstatsfile`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.importstatsfile.html)
- [`workerlinter.importwords`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.importwords.html)
- [`workerlinter.islikelyenglish`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.islikelyenglish.html)
- [`workerlinter.isolateenglish`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.isolateenglish.html)
- [`workerlinter.lint`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.lint.html)
- [`workerlinter.loadweirpackfromblob`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.loadweirpackfromblob.html)
- [`workerlinter.loadweirpackfrombytes`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.loadweirpackfrombytes.html)
- [`workerlinter.organizedlints`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.organizedlints.html)
- [`workerlinter.setdialect`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.setdialect.html)
- [`workerlinter.setlintconfig`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.setlintconfig.html)
- [`workerlinter.setlintconfigwithjson`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.setlintconfigwithjson.html)
- [`workerlinter.setup`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.setup.html)
- [`workerlinter.summarizestats`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.summarizestats.html)
- [`workerlinter.totitlecase`](https://writewithharper.com/docs/harperjs/ref/harper.js.workerlinter.totitlecase.html)
