// Apply probes to a disposable unpacked installation. Leave the release VSIX and native executable intact.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(process.argv[2], 'out');
const modules = {
  'core/runtime/client':'client', 'core/runtime/coordinator':'coordinator',
  'core/modernbert/runtime':'runtime', 'core/modernbert/candle-client':'candle',
  'core/prompt-mapping':'mapping', 'project-context/vscode-views':'views', 'project-context/file-store':'store'
};
for (const [relative, kind] of Object.entries(modules)) {
  const file = path.join(root, relative + '.js');
  let source = fs.readFileSync(file, 'utf8');
  if (source.includes('dwiTiming')) throw Error('Expected a fresh profiling installation');
  function insert(needle, extra, after = false) {
    if (source.split(needle).length !== 2) throw Error('Missing or ambiguous boundary: ' + needle);
    source = source.replace(needle, () => after ? needle + extra : extra + needle);
  }
  insert('"use strict";', '\nconst dwiTiming = require(process.env.DWI_PROFILE_PROBES);\n', true);
  if (kind === 'client') insert('this.child = child;', "dwiTiming.event('spawn','coordinator',undefined,undefined,{worker:child.pid});\n");
  if (kind === 'coordinator') insert("const replies = (0, node_readline_1.createInterface)", "dwiTiming.event('spawn','harper',undefined,undefined,{worker:child.pid});\n");
  if (kind === 'candle') {
    insert('let stage = 0', 'let submitted = 0, first = 0;\n');
    insert('socket.write(tag(', 'submitted = dwiTiming.now();\n');
    insert('size += chunk.length;', 'if (submitted && !first) first = dwiTiming.now();\n');
    insert('const result = JSON.parse(line);', "if (submitted && first) dwiTiming.event('service', request.op, submitted, first, {worker:endpoint.pid, tokens:request.ids?.length});\n");
    insert("child.on('error',", "dwiTiming.event('spawn','candle',undefined,undefined,{worker:child.pid});\n");
  }
  source += '\ndwiTiming.attach(' + JSON.stringify(kind) + ', exports);\n';
  fs.writeFileSync(file, source);
}
