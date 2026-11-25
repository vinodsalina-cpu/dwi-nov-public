#!/usr/bin/env python3
"""On-demand queue and local screen-sharing lifecycle monitor."""
import os
from pathlib import Path
import re
import subprocess
import sys
import time

base = Path.home() / '.codex'
queue = Path(__file__).with_name('dwi-instance-queue.py')
domain = 'gui/' + str(os.getuid()) + '/local.dwi.vscode-sharing'
zero_since = None
last_tick = 0.0
while True:
    now = time.monotonic()
    if now - last_tick >= 30:
        subprocess.run([sys.executable, str(queue), 'tick'], check=False)
        last_tick = now
    sharing = subprocess.run(['launchctl', 'print', domain], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
    if sharing:
        try:
            result = subprocess.run(['/usr/local/bin/container', 'exec', '-e', 'DISPLAY=:99', 'codex-vscode-linux', 'x11vnc', '-query', 'client_count'], capture_output=True, text=True, timeout=10)
            match = re.search(r'client_count:(\d+)', result.stdout) if result.returncode == 0 else None
        except (OSError, subprocess.TimeoutExpired) as exc:
            print('Unable to check viewer count:', exc, file=sys.stderr, flush=True)
            match = None
        if match and int(match.group(1)) == 0:
            if zero_since is None:
                zero_since = now
            elif now - zero_since >= 60:
                subprocess.run(['launchctl', 'remove', 'local.dwi.vscode-sharing'], capture_output=True)
                subprocess.run(['/usr/local/bin/container', 'exec', 'codex-vscode-linux', 'pkill', '-x', 'x11vnc'], capture_output=True)
                subprocess.run(['/usr/local/bin/container', 'exec', 'codex-vscode-linux', 'rm', '-f', '/tmp/dwi-vnc-password'], capture_output=True)
                (base / 'dwi-vnc-password').unlink(missing_ok=True)
                print('Screen sharing stopped after 60 seconds without a connected viewer.', flush=True)
                zero_since = None
        elif match:
            zero_since = None
        else:
            # Do not interpret a failed query as an empty session.
            zero_since = None
    else:
        zero_since = None
    time.sleep(10)
