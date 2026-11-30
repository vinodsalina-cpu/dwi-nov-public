// Loaded only in the disposable profiling installation. QPC's epoch is shared across Windows processes.
const fs = require('node:fs');
const path = require('node:path');
const out = path.join(process.env.DWI_PROFILE_DIR, 'events-' + process.pid + '.ndjson');
let pending = [];
const now = () => Number(process.hrtime.bigint() / 1000n);
function flush() {
  if (!pending.length) return;
  fs.appendFileSync(out, pending.map(row => JSON.stringify(row)).join('\n') + '\n');
  pending = [];
}
setInterval(flush, 250).unref();
process.on('exit', flush);
function event(type, name, start = now(), end = start, detail = {}) {
  pending.push({type, name, start, end, pid:process.pid, ...detail});
}
function wrap(obj, key, type, describe = () => key) {
  const original = obj[key];
  if (typeof original !== 'function') throw Error('Missing profile boundary: ' + key);
  obj[key] = function (...args) {
    const start = now(), name = describe(...args);
    const finish = () => event(type, name, start, now());
    try {
      const value = original.apply(this, args);
      if (value && typeof value.then === 'function') return value.finally(finish);
      finish();
      return value;
    } catch (err) { finish(); throw err; }
  };
}
function attach(kind, mod) {
  switch (kind) {
    case 'runtime': {
      const open = mod.openModernBert;
      mod.openModernBert = async function (...args) {
        const runtime = await open(...args);
        wrap(runtime, 'infer', 'inference', (_req, parse) => parse ? 'parse' : 'rewrite');
        wrap(runtime, 'probe', 'inference');
        wrap(runtime, 'formalVerb', 'inference');
        return runtime;
      };
      break;
    }
    case 'mapping': wrap(mod, 'mapWithModernBert', 'mapping'); break;
    case 'views': wrap(mod.ProjectContextViews.prototype, 'savePrompt', 'save'); break;
    case 'store': wrap(mod.FileRecordStore.prototype, 'write', 'diskWrite'); break;
    case 'client':
      wrap(mod.RuntimeClient.prototype, 'call', 'hostJob', op => op);
      break;
    case 'candle': {
      const proto = mod.CandleClient.prototype;
      const exchange = proto.exchange;
      proto.exchange = async function (request, ...args) {
        const start = now();
        const value = await exchange.call(this, request, ...args);
        event('rpc', request.op, start, now(), request.op === 'lease' ? {worker:value.pid} : {});
        return value;
      };
      break;
    }
  }
}
module.exports = {now, event, flush, attach};
