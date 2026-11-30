// Run under VS Code's Electron with ELECTRON_RUN_AS_NODE=1 on the target Windows machine.
const assert = require('node:assert/strict');
const {execFileSync, fork} = require('node:child_process');
const {once} = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const usage = require('./windows-usage.cjs');
const root = path.resolve(process.argv[2]);
const bundle = path.join(root, 'out/modernbert');
const {RuntimeClient} = require(path.join(root, 'out/core/runtime/client'));
const {createEditRequest, createSourceSnapshot} = require(path.join(root,'out/core/edit-contract'));
const signal = new AbortController().signal;
const draft = {revision:1, text:'Please fix the eror in the configuration.'};
const parse = (client, text) => client.parse(createEditRequest(createSourceSnapshot({id:'windows', revision:1, text}), 'windows'), signal);
function alive(pid) {
	try { process.kill(pid, 0); return true; } catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}
async function waitGone(pid, start, limit) {
	while (alive(pid) && performance.now() - start < limit) await delay(15);
	assert.ok(!alive(pid), 'Process still alive at deadline ' + pid);
	return Math.round(performance.now() - start);
}
function candlePid() {
	const id = fs.readFileSync(path.join(bundle, 'runtime-id'),'utf8').trim();
	return JSON.parse(fs.readFileSync(path.join(os.homedir(), '.dwi', 'inference', 'candle-v13-'+id, 'endpoint.json'))).pid;
}
function workingSets(pids) {
	const script = path.join(__dirname,'windows-working-set.ps1');
	const rows = JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',script,pids.join(',')],{encoding:'utf8'}));
	assert.deepEqual(rows.map(row=>Number(row.IDProcess)).sort(), [...pids].sort());
	return rows;
}
// WMI can take longer than the idle timeout. Keep lint active only during PID discovery.
async function locate(client) {
	let pending = true;
	const lookup = usage(bundle, true).finally(() => { pending = false; });
	lookup.catch(() => {});
	while (pending) {
		await client.harper(draft, signal);
		await delay(100);
	}
	return lookup;
}
async function peer() {
	const client = new RuntimeClient(bundle);
	client.setFocused(true);
	process.on('disconnect', () => client.dispose());
	try {
		const response = await client.harper(draft,signal);
		const hp = (await locate(client)).pid;
		await parse(client, draft.text);
		assert.ok(!alive(hp), 'Harper remained after the peer handed off to Candle');
		// Keep this lease active while the other client discovers its PIDs.
		let reviewing = true;
		const reviews = (async () => {
			while (reviewing && process.connected) {
				await parse(client, draft.text);
				await delay(150);
			}
		})();
		reviews.catch(() => {});
		process.send({ready:true, hp, candle:candlePid()});
		let inference, finished;
		process.on('message', async command => {
			try {
				if (command === 'overlap') {
					reviewing = false; await reviews;
					finished = false;
					inference = parse(client, Array(96).fill('x').join(' ')).finally(() => { finished = true; });
					inference.catch(() => {});
					process.send({started:true});
				} else if (command === 'verify') {
					assert.equal(finished,false,'peer inference must still be in progress after focus release');
					assert.deepEqual(await client.harper(draft,signal),response);
					await inference;
					process.send({done:true, candle:candlePid()});
				} else if (command === 'release') {
					await client.dispose(); process.disconnect();
				}
			} catch(error) { if(process.connected) process.send({error:String(error)},()=>{}); }
		});
	} catch(error) { if(process.connected) process.send({error:String(error)},()=>{}); }
}
async function main() {
	const client = new RuntimeClient(bundle);
	client.setFocused(true);
	let other;
	try {
		let expected, last;
		for (let cycle=0;cycle<3;cycle++) {
			const t=performance.now();
			const result=await client.harper(draft,signal);
			const coldMs=performance.now()-t;
			expected ??= result; assert.deepEqual(result,expected);
			const hp=await locate(client); assert.notEqual(hp.pid,last); last=hp.pid;
			await client.harper(draft,signal);
			const start=performance.now();
			const idleMs=await waitGone(hp.pid,start,4500);
			assert.ok(idleMs>=2900);
			await waitGone(hp.coordinatorPid,start,4800);
			console.log(JSON.stringify({cycle,coldMs,idleMs,workerGone:true,coordinatorGone:true}));
		}
		await client.harper(draft,signal);
		const old=(await locate(client)).pid;
		const abort=new AbortController();
		const pending=client.harper({revision:2,text:draft.text.repeat(500)},abort.signal);
		await delay(20); abort.abort(); await assert.rejects(pending,/cancel/i);
		await waitGone(old,performance.now(),1500);
		assert.deepEqual(await client.harper(draft,signal),expected);
		console.log('Cancellation and restart passed');
		const hp=await locate(client);
		await parse(client,draft.text);
		const cp=candlePid();
		assert.ok(!alive(hp.pid), 'Harper remained after handoff');
		console.log(JSON.stringify({afterHandoff:{coordinator:hp.coordinatorPid,candle:cp,rows:workingSets([hp.coordinatorPid,cp])}}));
		await parse(client,draft.text);
		const candleStart=performance.now();
		const candleIdleMs=await waitGone(candlePid(),candleStart,6500);
		assert.ok(candleIdleMs>=4900);
		console.log(JSON.stringify({candleIdleMs}));
		other=fork(__filename,[root,'--peer'],{stdio:['ignore','inherit','inherit','ipc']});
		const [ready]=await once(other,'message',{signal:AbortSignal.timeout(30000)});assert.equal(ready.ready,true,ready.error);
		await parse(client,draft.text);
		assert.equal(candlePid(),ready.candle);
		await client.harper(draft,signal);
		const first=await locate(client);
		assert.notEqual(first.pid,ready.hp);
		const started=once(other,'message',{signal:AbortSignal.timeout(30000)});
		other.send('overlap'); assert.equal((await started)[0].started,true);
		const done=once(other,'message',{signal:AbortSignal.timeout(120000)});
		const blur=performance.now(); client.setFocused(false);
		const releaseMs=await waitGone(first.pid,blur,1500);
		await waitGone(first.coordinatorPid,blur,2000);
		other.send('verify');
		const [completion]=await done;
		assert.equal(completion.done,true,completion.error); assert.equal(completion.candle,ready.candle);
		const closed=once(other,'exit',{signal:AbortSignal.timeout(10000)});
		other.send('release'); await closed;
		await waitGone(ready.candle,performance.now(),2000);
		console.log(JSON.stringify({focusReleaseMs:releaseMs,peerLintSucceeded:true,peerCandleRequestCompleted:true,lastLeaseReleased:true}));
	} finally { await client.dispose(); if(other?.connected) other.disconnect(); }
}
(process.argv[3]==='--peer'?peer():main()).catch(error=>{console.error(error);process.exitCode=1;});
