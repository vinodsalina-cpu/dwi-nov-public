// Query the coordinator and its Harper child in one PowerShell invocation.
// Working set measures resident pages. Private bytes measure committed private memory.
const {execFile, execFileSync} = require('node:child_process');
const exec = require('node:util').promisify(execFile);
const fs = require('node:fs');
const path = require('node:path');

module.exports = function windowsUsage(bundle, asynchronous = false) {
	const native = fs.existsSync(path.join(bundle, 'dwi-harper.exe'));
	const worker = native ? 'dwi-harper.exe' : 'harper-worker.js';
	const script = `
		$ErrorActionPreference = 'Stop'
		$co = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = ${process.pid}" |
			Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*coordinator.js*' })
		if ($co.Count -ne 1) { throw 'Expected one DWI coordinator' }
		$hp = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $($co[0].ProcessId)" |
			Where-Object { ${native ? "$_.Name -eq 'dwi-harper.exe'" : "$_.CommandLine -like '*harper-worker.js*'"} })
		if ($hp.Count -ne 1) { throw 'Expected the selected Harper worker' }
		$c = Get-Process -Id $co[0].ProcessId
		$h = Get-Process -Id $hp[0].ProcessId
		@{ pid=$h.Id; coordinatorPid=$c.Id; rss=$h.WorkingSet64; peak=$h.PeakWorkingSet64;
			privateBytes=$h.PrivateMemorySize64; coordinator=$c.WorkingSet64;
			coordinatorPrivateBytes=$c.PrivateMemorySize64 } | ConvertTo-Json -Compress
	`;
	const args = ['-NoProfile', '-NonInteractive', '-Command', script];
	const options = {encoding:'utf8', windowsHide:true};
	const parse = json => ({worker, ...JSON.parse(json.trim())});
	if (asynchronous) return exec('powershell.exe', args, options).then(({stdout}) => parse(stdout));
	return parse(execFileSync('powershell.exe', args, options));
};
