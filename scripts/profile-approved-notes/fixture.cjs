const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const trace = require('./probes.cjs');
const phase = name => trace.event('phase', name);
let current = 0, subscription, holder, pid, previousHash;
const runs = Number(process.env.DWI_PROFILE_RUNS || 4);
exports.profile = {
  runs, phase,
  async beforeCase(extension) {
    current++;
    if (current === 2) {
      const installed = extension.extensionPath;
      const {CandleClient} = require(path.join(installed, 'out/core/modernbert/candle-client.js'));
      holder = new CandleClient(path.join(installed, 'out/modernbert'));
      // Keep the native model resident while the normal editor releases and reopens its own leases.
      const signal = AbortSignal.timeout(30000);
      await holder.call({op:'tokenize', text:'warm', special:false}, signal);
      pid = JSON.parse(fs.readFileSync(path.join(holder.state, 'endpoint.json'))).pid;
      trace.event('control', 'warm-lease', undefined, undefined, {worker:pid});
    }
    if (holder) { process.kill(pid, 0); assert.ok(holder.lease && !holder.lease.destroyed); }
    trace.event('case', 'setup-' + current);
  },
  start(api) {
    let observed = false;
    subscription = api.subscribe(() => {
      const s = api.getSnapshot(), p = s.finalPreview;
      if (!observed && s.clarification?.status === 'ready' && p?.text && !p.pending &&
          p.frame?.bindings?.some(b => b.field === 'Client next action' && b.value === 'Confirm the pilot review date.')) {
        observed = true;
        trace.event('phase', 'usable-preview', undefined, undefined, {hash:createHash('sha256').update(p.text).digest('hex')});
      }
    });
    phase('edit-' + current);
  },
  async afterCase(record) {
    subscription?.();
    assert.equal(record.failure, undefined, record.failure);
    assert.equal(record.release, 'approved copy');
    const hash = createHash('sha256').update(record.final).digest('hex');
    if (previousHash) assert.equal(hash, previousHash);
    previousHash = hash;
    trace.event('case', 'verified-' + current, undefined, undefined, {hash, worker:pid});
    trace.flush();
    if (current === runs) holder?.dispose();
  }
};
