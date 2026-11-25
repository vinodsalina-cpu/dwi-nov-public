#!/usr/bin/env python3
"""Local FIFO coordinator for the shared VS Code instance."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import secrets
import signal
import sqlite3
import subprocess
import sys
import time
import uuid

BASE = Path(os.environ.get("DWI_QUEUE_HOME", str(Path.home() / ".codex")))
DB = BASE / "dwi-instance-queue.sqlite3"
LEGACY = BASE / "dwi-headless-vscode.lock" / "owner"
BASE.mkdir(mode=0o700, parents=True, exist_ok=True)

def ops_lock():
    fd = os.open(BASE / 'dwi-instance-ops.lock', os.O_CREAT | os.O_RDWR, 0o600)
    os.set_inheritable(fd, True)
    return fd

def connect():
    db = sqlite3.connect(DB, timeout=20, isolation_level=None)
    os.chmod(DB, 0o600)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("CREATE TABLE IF NOT EXISTS requests (seq INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL, token TEXT NOT NULL UNIQUE, state TEXT NOT NULL, heartbeat REAL NOT NULL, created REAL NOT NULL, notified TEXT NOT NULL DEFAULT '')")
    db.execute("CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    db.execute("BEGIN IMMEDIATE")
    if db.execute("SELECT value FROM metadata WHERE key='initialized'").fetchone() is None:
        if LEGACY.is_file():
            owner = LEGACY.read_text().strip()
            if owner:
                db.execute("INSERT INTO requests(thread,token,state,heartbeat,created) VALUES(?,?,?,?,?)", ("", owner, "legacy", time.time(), time.time()))
        db.execute("INSERT INTO metadata VALUES('initialized','1')")
    db.execute("COMMIT")
    return db

def row(db, token):
    return db.execute("SELECT * FROM requests WHERE token=?", (token,)).fetchone()

def promote(db):
    if db.execute("SELECT 1 FROM requests WHERE state IN ('active','legacy','recovering')").fetchone():
        return None
    nextrow = db.execute("SELECT * FROM requests WHERE state='waiting' ORDER BY seq LIMIT 1").fetchone()
    if nextrow:
        db.execute("UPDATE requests SET state='active', heartbeat=? WHERE seq=?", (time.time(), nextrow['seq']))
        return nextrow['thread']
    return None

def register(db, identity, reuse=True):
    thread = str(uuid.UUID(identity))
    db.execute('BEGIN IMMEDIATE')
    try:
        item = db.execute("SELECT * FROM requests WHERE thread=? AND state IN ('waiting','active')", (thread,)).fetchone()
        if item is not None and not reuse:
            raise ValueError('This thread already has an active or waiting request')
        created = item is None
        if created:
            token = secrets.token_urlsafe(24)
            db.execute('INSERT INTO requests(thread,token,state,heartbeat,created) VALUES(?,?,?,?,?)', (thread, token, 'waiting', time.time(), time.time()))
            promote(db)
            item = row(db, token)
        owner = db.execute("SELECT thread,state,token FROM requests WHERE state IN ('active','legacy','recovering')").fetchone()
        result = {'state':item['state'], 'token':item['token'], 'owner_thread':owner['thread'] if owner else '', 'owner_label':owner['token'] if owner and owner['state']=='legacy' else ''}
        db.execute('COMMIT')
        return result, created
    except Exception:
        db.execute('ROLLBACK')
        raise

def acquire(db, identity):
    request, created = register(db, identity, reuse=False)
    token = request['token']
    delivered = False
    def interrupted(_signum, _frame):
        raise KeyboardInterrupt()
    signal.signal(signal.SIGTERM, interrupted)
    try:
        if request['state'] == 'waiting':
            print('Waiting for shared instance; current owner: ' + (request['owner_thread'] or request['owner_label'] or 'unknown'), file=sys.stderr, flush=True)
        while True:
            item = row(db, token)
            if not item or item['state'] not in ('waiting', 'active'):
                raise ValueError('Queue request was cancelled or reset')
            if item['state'] == 'active':
                print(json.dumps({'state': 'active', 'token': token}), flush=True)
                delivered = True
                return
            time.sleep(1)
    finally:
        if created and not delivered:
            db.execute('BEGIN IMMEDIATE')
            item = row(db, token)
            if item and item['state'] in ('waiting', 'active'):
                db.execute("UPDATE requests SET state='cancelled' WHERE token=?", (token,))
                promote(db)
            db.execute('COMMIT')

def active_or_fail(db, token, refresh=True):
    item = row(db, token)
    if not item or item['state'] not in ('active', 'legacy'):
        raise ValueError('Instance is not assigned to this owner')
    if refresh and item['state'] == 'active':
        db.execute('UPDATE requests SET heartbeat=? WHERE token=?', (time.time(), token))
    return item

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('command', choices=['claim','acquire','check','heartbeat','release','cancel','cancel-thread','status','wait','reset','recover','tick'])
    parser.add_argument('value', nargs='?')
    parser.add_argument('--confirm', action='store_true')
    parser.add_argument('--confirm-inactive', action='store_true')
    args = parser.parse_args()
    db = connect()
    if args.command == 'status':
        rows = db.execute("SELECT seq,thread,state,heartbeat,created, CASE WHEN state='legacy' THEN token ELSE '' END AS legacy_label FROM requests WHERE state IN ('active','legacy','recovering','waiting') ORDER BY CASE WHEN state='waiting' THEN 1 ELSE 0 END,seq").fetchall()
        print(json.dumps([dict(x) for x in rows], indent=2))
        return
    if args.command == 'wait':
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            item = row(db, args.value)
            if not item or item['state'] != 'waiting':
                print(item['state'] if item else 'missing')
                return
            time.sleep(min(1, deadline-time.monotonic()))
        print('waiting')
        return
    if args.command == 'tick':
        tick(db)
        return
    if args.command == 'acquire':
        acquire(db, args.value)
        return
    if args.command == 'claim':
        result, _ = register(db, args.value)
        print(json.dumps(result))
        return
    if args.command == 'recover':
        if not args.confirm_inactive:
            raise ValueError('Recovery requires the user to verify the owner is inactive and supply --confirm-inactive')
        if not manual_recover(db):
            raise ValueError('Recovery did not complete; check status')
        return
    if args.command == 'reset' and not args.confirm:
        raise ValueError('Reset requires --confirm; run status first')
    db.execute('BEGIN IMMEDIATE')
    next_thread = None
    try:
        if args.command in ('check', 'heartbeat'):
            active_or_fail(db, args.value)
        elif args.command == 'release':
            item = active_or_fail(db, args.value)
            db.execute("UPDATE requests SET state='released' WHERE token=?", (args.value,))
            next_thread = promote(db)
            if item['state'] == 'legacy' and LEGACY.is_file() and LEGACY.read_text().strip() == args.value:
                LEGACY.unlink()
                LEGACY.parent.rmdir()
        elif args.command == 'cancel':
            item = row(db,args.value)
            if not item or item['state'] != 'waiting':
                raise ValueError('Only a waiting request can be cancelled')
            db.execute("UPDATE requests SET state='cancelled' WHERE token=?", (args.value,))
        elif args.command == 'cancel-thread':
            identity = str(uuid.UUID(args.value))
            if not db.execute("SELECT 1 FROM requests WHERE thread=? AND state='waiting'", (identity,)).fetchone():
                raise ValueError('No waiting request for this thread')
            db.execute("UPDATE requests SET state='cancelled' WHERE thread=? AND state='waiting'", (identity,))
        elif args.command == 'reset':
            if db.execute("SELECT 1 FROM requests WHERE state IN ('active','legacy','recovering')").fetchone():
                raise ValueError('Owner exists; do not reset. After verifying it is inactive, use recover --confirm-inactive')
            db.execute("UPDATE requests SET state='cancelled' WHERE state='waiting'")
        db.execute('COMMIT')
    except Exception:
        db.execute('ROLLBACK')
        raise

def manual_recover(db):
    # A human must verify the owner is inactive; a live helper blocks recovery.
    fd = ops_lock()
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        os.close(fd)
        print('A helper operation is still active; recovery refused', file=sys.stderr)
        return False
    try:
        db.execute('BEGIN IMMEDIATE')
        owner = db.execute("SELECT * FROM requests WHERE state IN ('active','legacy','recovering')").fetchone()
        if owner is None:
            db.execute('ROLLBACK')
            raise ValueError('No owner to recover')
        db.execute("UPDATE requests SET state='recovering' WHERE seq=?", (owner['seq'],))
        db.execute('COMMIT')
        return recover(db)
    finally:
        os.close(fd)

def recover(db):
    # Do not grant another lease unless all old container processes are stopped.
    recovery_fd = os.open(BASE / 'dwi-instance-recovery.lock', os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(recovery_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        os.close(recovery_fd)
        print('Another recovery is already in progress', file=sys.stderr)
        return False
    recovering = db.execute("SELECT token,thread FROM requests WHERE state='recovering'").fetchone()
    if not recovering:
        os.close(recovery_fd)
        return True
    if os.environ.get('DWI_QUEUE_TEST_MODE') == '1':
        success = True
    else:
        subprocess.run(['launchctl','remove','local.dwi.vscode-sharing'], capture_output=True, timeout=10)
        subprocess.run(['/usr/local/bin/container','exec','codex-vscode-linux','pkill','-x','x11vnc'], capture_output=True, timeout=10)
        subprocess.run(['/usr/local/bin/container','exec','codex-vscode-linux','rm','-f','/tmp/dwi-vnc-password'], capture_output=True, timeout=10)
        (BASE / 'dwi-vnc-password').unlink(missing_ok=True)
        stopped = subprocess.run(['/usr/local/bin/container','stop','codex-vscode-linux'], capture_output=True, text=True, timeout=30)
        if stopped.returncode:
            inspect = subprocess.run(['/usr/local/bin/container','inspect','codex-vscode-linux'], capture_output=True, text=True, timeout=10)
            try:
                success = inspect.returncode == 0 and json.loads(inspect.stdout)[0]['status']['state'] == 'stopped'
            except (ValueError, KeyError, IndexError):
                success = False
        else:
            success = True
    if not success:
        print('Recovery failed: container could not be confirmed stopped; no handoff', file=sys.stderr)
        os.close(recovery_fd)
        return False
    db.execute('BEGIN IMMEDIATE')
    db.execute("UPDATE requests SET state='expired' WHERE state='recovering'")
    if not recovering['thread'] and LEGACY.is_file() and LEGACY.read_text().strip() == recovering['token']:
        LEGACY.unlink()
        LEGACY.parent.rmdir()
    promote(db)
    db.execute('COMMIT')
    os.close(recovery_fd)
    return True

def tick(db):
    # A stale heartbeat is not evidence that the owner has stopped.
    return

if __name__ == '__main__':
    try:
        if len(sys.argv) > 2 and sys.argv[1] == 'guard':
            descriptor = ops_lock()
            fcntl.flock(descriptor, fcntl.LOCK_SH)
            os.environ['DWI_QUEUE_GUARDED'] = '1'
            os.execv('/bin/bash', ['/bin/bash', *sys.argv[2:]])
        main()
    except (ValueError, sqlite3.Error, OSError, subprocess.TimeoutExpired) as exc:
        print('Queue error:', exc, file=sys.stderr)
        sys.exit(1)
    except KeyboardInterrupt:
        print('Queue wait cancelled', file=sys.stderr)
        sys.exit(130)
