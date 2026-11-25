import concurrent.futures
import fcntl
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
import uuid

SCRIPT = Path(__file__).with_name('dwi-instance-queue.py')

class QueueTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.env = dict(os.environ, DWI_QUEUE_HOME=str(self.root), DWI_QUEUE_TEST_MODE='1')
        fake = self.root / 'codex'
        fake.write_text('#!/bin/sh\nexit 0\n')
        fake.chmod(0o755)
        self.env['PATH'] = str(self.root) + ':' + self.env['PATH']

    def tearDown(self):
        self.temp.cleanup()

    def call(self, *args, ok=True):
        result = subprocess.run([sys.executable, str(SCRIPT), *args], env=self.env, text=True, capture_output=True)
        if ok:
            self.assertEqual(result.returncode, 0, result.stderr)
        return result

    def claim(self):
        return json.loads(self.call('claim', str(uuid.uuid4())).stdout)

    def test_fifo_release_and_stale_heartbeat(self):
        first, second, third = self.claim(), self.claim(), self.claim()
        self.assertEqual([first['state'], second['state'], third['state']], ['active','waiting','waiting'])
        self.call('release', first['token'])
        self.call('check', second['token'])
        self.assertNotEqual(self.call('check', first['token'], ok=False).returncode, 0)
        db = sqlite3.connect(self.root / 'dwi-instance-queue.sqlite3')
        db.execute('UPDATE requests SET heartbeat=0 WHERE token=?', (second['token'],))
        db.commit()
        db.close()
        self.call('tick')
        self.call('check', second['token'])
        self.assertNotEqual(self.call('check', third['token'], ok=False).returncode, 0)
        self.call('release', second['token'])
        self.call('check', third['token'])

    def test_concurrent_claims_and_cancel(self):
        ids = [str(uuid.uuid4()) for _ in range(8)]
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            claims = list(pool.map(lambda identity: json.loads(self.call('claim', identity).stdout), ids))
        self.assertEqual(sum(x['state'] == 'active' for x in claims), 1)
        waiter = next(x for x in claims if x['state'] == 'waiting')
        self.call('cancel', waiter['token'])
        self.assertNotEqual(self.call('check', waiter['token'], ok=False).returncode, 0)

    def test_legacy_owner_is_not_expired(self):
        directory = self.root / 'dwi-headless-vscode.lock'
        directory.mkdir()
        (directory / 'owner').write_text('legacy-session\n')
        waiting = self.claim()
        self.assertEqual(waiting['owner_label'], 'legacy-session')
        self.call('tick')
        self.assertNotEqual(self.call('check', waiting['token'], ok=False).returncode, 0)
        self.call('release', 'legacy-session')
        self.call('check', waiting['token'])

    def test_recovery_refuses_inflight_operation(self):
        first, second = self.claim(), self.claim()
        db = sqlite3.connect(self.root / 'dwi-instance-queue.sqlite3')
        db.execute('UPDATE requests SET heartbeat=0 WHERE token=?', (first['token'],))
        db.commit()
        db.close()
        with open(self.root / 'dwi-instance-ops.lock', 'w') as lock:
            fcntl.flock(lock, fcntl.LOCK_SH)
            self.call('tick')
            self.assertNotEqual(self.call('check', second['token'], ok=False).returncode, 0)
            self.assertNotEqual(self.call('recover', '--confirm-inactive', ok=False).returncode, 0)
        self.call('recover', '--confirm-inactive')
        self.call('check', second['token'])

    def test_blocking_acquire_handoff_and_cancel(self):
        first = self.claim()
        identity = str(uuid.uuid4())
        p = subprocess.Popen([sys.executable, str(SCRIPT), 'acquire', identity], env=self.env, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        for _ in range(100):
            rows = json.loads(self.call('status').stdout)
            if any(x['thread'] == identity and x['state'] == 'waiting' for x in rows):
                break
            time.sleep(.02)
        else:
            self.fail('acquire did not enter the queue')
        self.assertIsNone(p.poll())
        self.call('release', first['token'])
        output, _ = p.communicate(timeout=5)
        self.assertEqual(p.returncode, 0)
        second = json.loads(output)
        self.call('check', second['token'])
        other = str(uuid.uuid4())
        p = subprocess.Popen([sys.executable, str(SCRIPT), 'acquire', other], env=self.env, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        for _ in range(100):
            if any(x['thread'] == other for x in json.loads(self.call('status').stdout)):
                break
            time.sleep(.02)
        p.terminate()
        p.communicate(timeout=5)
        self.assertFalse(any(x['thread'] == other for x in json.loads(self.call('status').stdout)))

if __name__ == '__main__':
    unittest.main()
