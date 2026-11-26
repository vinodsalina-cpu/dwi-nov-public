#!/bin/bash
# Local, single-owner Linux VS Code test instance. Invoke with bash.
set -euo pipefail
id=codex-vscode-linux
lock="$HOME/.codex/dwi-headless-vscode.lock"
watcher="$HOME/.codex/dwi-headless-memory-watch"
watcher_log="$HOME/.codex/dwi-headless-memory-watch.log"
watcher_plist="$HOME/.codex/dwi-headless-memory-watch.plist"
watcher_service="gui/$(id -u)/local.dwi.headless-memory-watch"
share_label=local.dwi.vscode-sharing
share_service="gui/$(id -u)/$share_label"
share_pass="$HOME/.codex/dwi-vnc-password"
script_dir=$(cd "$(dirname "$0")" && pwd)
queue="$script_dir/dwi-instance-queue.py"
monitor_label=local.dwi.instance-monitor
owner=${2:-}

case "${1:-}" in
  start|stop|export-checkpoint|stage|prepare|prepare-workspace|run|screenshot|click|key|share-start|share-stop|release)
    if [[ ${DWI_QUEUE_GUARDED:-} != 1 ]]; then exec python3 "$queue" guard "$0" "$@"; fi
    ;;
esac

ensure_monitor() {
  if ! launchctl print "gui/$(id -u)/$monitor_label" >/dev/null 2>&1; then
    mkdir -p "$HOME/Library/LaunchAgents"
    MONITOR_PATH="$script_dir/dwi-instance-monitor.py" MONITOR_DIR="$HOME/.codex" MONITOR_PLIST="$HOME/Library/LaunchAgents/$monitor_label.plist" python3 -c 'import os,plistlib; d=os.environ["MONITOR_DIR"]; p={"Label":"local.dwi.instance-monitor","ProgramArguments":["/usr/bin/python3",os.environ["MONITOR_PATH"]],"RunAtLoad":True,"KeepAlive":True,"StandardOutPath":d+"/dwi-instance-monitor.log","StandardErrorPath":d+"/dwi-instance-monitor.log"}; plistlib.dump(p,open(os.environ["MONITOR_PLIST"],"wb"))'
    launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/$monitor_label.plist"
  fi
}

watcher_running() {
  launchctl print "$watcher_service" 2>/dev/null | grep -q 'state = running'
}
start_watcher() {
  watcher_running && return 0
  if [[ ! -x "$watcher" || "$script_dir/dwi-memory-watch.swift" -nt "$watcher" ]]; then
    swiftc "$script_dir/dwi-memory-watch.swift" -o "$watcher.new.$$"
    mv "$watcher.new.$$" "$watcher"
  fi
  launchctl bootout "$watcher_service" 2>/dev/null || true
  WATCHER="$watcher" WATCHER_LOG="$watcher_log" WATCHER_PLIST="$watcher_plist" python3 -c 'import os, plistlib; p={"Label":"local.dwi.headless-memory-watch","ProgramArguments":[os.environ["WATCHER"]],"RunAtLoad":True,"KeepAlive":True,"StandardOutPath":os.environ["WATCHER_LOG"],"StandardErrorPath":os.environ["WATCHER_LOG"]}; plistlib.dump(p,open(os.environ["WATCHER_PLIST"],"wb"))'
  launchctl bootstrap "gui/$(id -u)" "$watcher_plist"
  for _ in {1..10}; do watcher_running && break; sleep 1; done
  watcher_running || { echo 'Memory watcher failed to start' >&2; exit 1; }
}

require_owner() {
  [[ -n "$owner" ]] && python3 "$queue" check "$owner" || {
    printf 'Instance is not claimed by %s. Run: bash scripts/headless-vscode.sh status\n' "${owner:-<missing owner>}" >&2
    exit 1
  }
}
case "${1:-}" in
  status)
    echo 'Queue and owner:'
    python3 "$queue" status
    container list --all | awk 'NR == 1 || $1 == "codex-vscode-linux"'
    if container exec "$id" pgrep -u coder -f '^/usr/share/code/code .*--user-data-dir=/home/coder/.dwi-test-profile' >/dev/null 2>&1 && container exec -e DISPLAY=:99 "$id" xdotool search --onlyvisible --name . >/dev/null 2>&1; then
      echo 'Display: responsive; VS Code process and visible window found'
    else echo 'Display: unavailable or no visible window'; fi
    if watcher_running; then echo 'Memory watcher: running (warning only)'; else echo 'Memory watcher: NOT RUNNING'; fi
    if launchctl print "$share_service" >/dev/null 2>&1; then echo 'Screen sharing: enabled on 127.0.0.1:5999'; else echo 'Screen sharing: off'; fi
    container stats "$id" --no-stream 2>/dev/null || true
    container exec "$id" cat /sys/fs/cgroup/memory.events 2>/dev/null || true
    echo "Memory alert log: $watcher_log"
    [[ ! -s "$watcher_log" ]] || tail -n 10 "$watcher_log"
    ;;
  claim|acquire)
    [[ -n "$owner" ]] || { echo "Usage: $1 CODEX_THREAD_UUID" >&2; exit 2; }
    ensure_monitor
    exec python3 "$queue" "$1" "$owner"
    ;;
  release)
    require_owner
    if launchctl print "$share_service" >/dev/null 2>&1; then echo 'Stop screen sharing before releasing the instance.' >&2; exit 1; fi
    python3 "$queue" release "$owner"
    echo 'Released'
    ;;
  queue-status)
    python3 "$queue" status
    ;;
  wait|heartbeat|cancel)
    [[ -n "$owner" ]] || { echo "Usage: $1 OWNER_TOKEN" >&2; exit 2; }
    python3 "$queue" "$1" "$owner"
    ;;
  cancel-thread)
    [[ -n "$owner" ]] || { echo 'Usage: cancel-thread CODEX_THREAD_UUID' >&2; exit 2; }
    python3 "$queue" cancel-thread "$owner"
    ;;
  queue-reset)
    [[ "${2:-}" == --confirm ]] || { echo 'Review queue-status, then use queue-reset --confirm' >&2; exit 2; }
    python3 "$queue" reset --confirm
    ;;
  queue-recover)
    [[ "${2:-}" == --confirm-inactive ]] || { echo 'Verify the owner is inactive, then use queue-recover --confirm-inactive' >&2; exit 2; }
    python3 "$queue" recover --confirm-inactive
    ;;
  start)
    require_owner
    state=$(container inspect "$id" | python3 -c 'import json,sys; print(json.load(sys.stdin)[0]["status"]["state"])')
    if [[ "$state" != running ]]; then container start "$id" >/dev/null; fi
    limit=$(container exec "$id" cat /sys/fs/cgroup/memory.max)
    [[ "$limit" == 3221225472 ]] || { echo "Unexpected container memory limit: $limit; expected 3 GiB" >&2; exit 1; }
    container exec "$id" sh -c 'command -v earlyoom >/dev/null' || { echo 'earlyoom monitor is missing' >&2; exit 1; }
    if ! container exec "$id" pgrep -x Xvfb >/dev/null 2>&1; then
      # A stopped container can retain the prior display's lock and socket.
      container exec "$id" rm -f /tmp/.X99-lock /tmp/.X11-unix/X99
      container exec -d "$id" Xvfb :99 -screen 0 1280x800x24 -nolisten tcp >/dev/null
    fi
    ready=0
    for _ in {1..20}; do
      if container exec -e DISPLAY=:99 "$id" xdotool getmouselocation >/dev/null 2>&1; then ready=1; break; fi
      sleep 0.5
    done
    [[ "$ready" == 1 ]] || { echo 'Display did not become ready' >&2; exit 1; }
    if ! container exec "$id" pgrep -u coder -f '^/usr/share/code/code .*--user-data-dir=/home/coder/.dwi-test-profile' >/dev/null 2>&1; then
      container exec -d -u coder -e HOME=/home/coder -e DISPLAY=:99 "$id" /usr/share/code/code --disable-gpu --disable-updates --user-data-dir=/home/coder/.dwi-test-profile --extensions-dir=/home/coder/.dwi-test-extensions --new-window /home/coder/workspace >/dev/null
    fi
    for _ in {1..30}; do
      if container exec -e DISPLAY=:99 "$id" xdotool search --onlyvisible --name . >/dev/null 2>&1; then start_watcher; echo 'Display, VS Code, and memory watcher ready'; exit 0; fi
      sleep 0.5
    done
    echo 'VS Code window did not become ready' >&2; exit 1
    ;;
  share-start)
    require_owner
    ensure_monitor
    watcher_running || { echo 'Start the instance and memory watcher first.' >&2; exit 1; }
    if launchctl print "$share_service" >/dev/null 2>&1; then echo 'Screen sharing is already enabled.' >&2; exit 1; fi
    container exec "$id" sh -c 'command -v x11vnc >/dev/null' || { echo 'x11vnc is missing from the container' >&2; exit 1; }
    umask 077
    python3 -c 'import secrets,sys; open(sys.argv[1],"w").write(secrets.token_hex(4)+"\n")' "$share_pass"
    container cp "$share_pass" "$id":/tmp/dwi-vnc-password >/dev/null
    container exec "$id" chmod 600 /tmp/dwi-vnc-password
    container exec -d "$id" x11vnc -display :99 -localhost -rfbport 5908 -forever -shared -passwdfile /tmp/dwi-vnc-password -o /tmp/dwi-x11vnc.log >/dev/null
    if ! launchctl submit -l "$share_label" -o "$HOME/.codex/dwi-vnc-relay.log" -e "$HOME/.codex/dwi-vnc-relay.log" -- /usr/bin/python3 "$script_dir/dwi-vnc-relay.py"; then
      container exec "$id" pkill -x x11vnc || true
      container exec "$id" rm -f /tmp/dwi-vnc-password || true
      rm -f "$share_pass"
      exit 1
    fi
    sleep 2
    if ! launchctl print "$share_service" 2>/dev/null | grep -q 'state = running'; then
      launchctl remove "$share_label" 2>/dev/null || true
      container exec "$id" pkill -x x11vnc || true
      container exec "$id" rm -f /tmp/dwi-vnc-password || true
      rm -f "$share_pass"
      echo 'Screen-sharing relay failed to start; check ~/.codex/dwi-vnc-relay.log' >&2; exit 1
    fi
    printf 'Connect to vnc://127.0.0.1:5999 with password: '; cat "$share_pass"
    open 'vnc://127.0.0.1:5999'
    ;;
  share-stop)
    require_owner
    launchctl remove "$share_label" 2>/dev/null || true
    container exec "$id" pkill -x x11vnc 2>/dev/null || true
    container exec "$id" rm -f /tmp/dwi-vnc-password 2>/dev/null || true
    rm -f "$share_pass"
    echo 'Screen sharing stopped; return to screenshot-based testing.'
    ;;
  prepare|prepare-workspace)
    require_owner
    if [[ "$1" == prepare ]]; then
      vsix=${3:-}
      [[ -f "$vsix" && "$vsix" == /* ]] || { echo 'Usage: prepare OWNER /absolute/path/to/extension.vsix' >&2; exit 2; }
      host_hash=$(shasum -a 256 "$vsix" | awk '{print $1}')
      container cp "$vsix" "$id":/tmp/dwi-test.vsix >/dev/null
    else
      host_hash=$(container exec "$id" sha256sum /home/coder/workspace/dwi-nov.vsix | awk '{print $1}')
      container exec "$id" cp /home/coder/workspace/dwi-nov.vsix /tmp/dwi-test.vsix
    fi
    container exec "$id" sh -c 'pkill -u coder -f /usr/share/code/ || true'
    container exec "$id" sh -c 'rm -rf /home/coder/.dwi-test-profile /home/coder/.dwi-test-extensions; mkdir -p /home/coder/.dwi-test-profile /home/coder/.dwi-test-extensions; chown -R coder:coder /home/coder/.dwi-test-profile /home/coder/.dwi-test-extensions'
    guest_hash=$(container exec "$id" sha256sum /tmp/dwi-test.vsix | awk '{print $1}')
    [[ "$host_hash" == "$guest_hash" ]] || { echo 'VSIX hash mismatch' >&2; exit 1; }
    container exec -u coder -e HOME=/home/coder "$id" /usr/share/code/bin/code --user-data-dir=/home/coder/.dwi-test-profile --extensions-dir=/home/coder/.dwi-test-extensions --install-extension /tmp/dwi-test.vsix --force
    installed=$(container exec -u coder -e HOME=/home/coder "$id" /usr/share/code/bin/code --user-data-dir=/home/coder/.dwi-test-profile --extensions-dir=/home/coder/.dwi-test-extensions --list-extensions --show-versions)
    [[ "$installed" == dwi-nov.dwi-nov@* && "$installed" != *$'\n'* ]] || { echo "Unexpected extension list: $installed" >&2; exit 1; }
    container exec -d -u coder -e HOME=/home/coder -e DISPLAY=:99 "$id" /usr/share/code/code --disable-gpu --disable-updates --user-data-dir=/home/coder/.dwi-test-profile --extensions-dir=/home/coder/.dwi-test-extensions --new-window /home/coder/workspace >/dev/null
    container exec "$id" rm -f /tmp/dwi-test.vsix
    echo "Installed VSIX SHA-256: $guest_hash"
    echo "Installed extension: $installed"
    ;;
  export-checkpoint)
    require_owner
    dest=${3:?Provide an empty checkpoint output directory}
    [[ "$dest" == /* && -d "$dest" && -z "$(ls -A "$dest")" ]] || exit 2
    # export reads the stopped filesystem without launching the QA environment.
    container export "$id" | python3 "$script_dir/export-checkpoint.py" "$dest"
    ;;
  stage)
    require_owner
    source_dir=${3:-}
    [[ "$source_dir" == /* && -f "$source_dir/package.json" ]] || { echo 'Usage: stage OWNER /absolute/path/to/worktree' >&2; exit 2; }
    archive=$(mktemp "${TMPDIR:-/tmp}/dwi-test-source.XXXXXXXX")
    trap 'rm -f "$archive"' EXIT
    COPYFILE_DISABLE=1 tar -C "$source_dir" --exclude='./.git' --exclude='./node_modules' --exclude='./out' --exclude='./.env' --exclude='./.env.*' --exclude='*.vsix' -cf "$archive" .
    container cp "$archive" "$id":/tmp/dwi-test-source.tar >/dev/null
    container exec "$id" sh -c 'rm -rf /home/coder/workspace; mkdir -p /home/coder/workspace; tar -xf /tmp/dwi-test-source.tar -C /home/coder/workspace; chown -R coder:coder /home/coder/workspace; rm /tmp/dwi-test-source.tar'
    printf 'Staged worktree: %s\nSource archive SHA-256: ' "$source_dir"
    shasum -a 256 "$archive" | awk '{print $1}'
    ;;
  run)
    require_owner
    watcher_running || { echo 'Memory watcher unavailable; run start and check status before testing' >&2; exit 1; }
    shift 2
    [[ $# -gt 0 ]] || { echo 'Usage: run OWNER COMMAND [ARGS...]' >&2; exit 2; }
    result=0
    container exec -u coder -w /home/coder/workspace -e HOME=/home/coder -e DISPLAY=:99 "$id" "$@" || result=$?
    if ! watcher_running; then echo 'WARNING: memory watcher stopped during the command' >&2; fi
    container exec "$id" cat /sys/fs/cgroup/memory.events 2>/dev/null || true
    [[ ! -s "$watcher_log" ]] || tail -n 10 "$watcher_log"
    exit "$result"
    ;;
  screenshot)
    require_owner
    output=${3:-/tmp/dwi-headless-vscode.png}
    container exec -e DISPLAY=:99 "$id" scrot --overwrite /tmp/dwi-headless-vscode.png
    container cp "$id":/tmp/dwi-headless-vscode.png "$output" >/dev/null
    echo "$output"
    ;;
  click)
    require_owner
    [[ ${3:-} =~ ^[0-9]+$ && ${4:-} =~ ^[0-9]+$ ]] || { echo 'Usage: click OWNER X Y' >&2; exit 2; }
    container exec -e DISPLAY=:99 "$id" xdotool mousemove "$3" "$4" click 1
    ;;
  key)
    require_owner
    [[ -n ${3:-} ]] || { echo 'Usage: key OWNER KEY' >&2; exit 2; }
    container exec -e DISPLAY=:99 "$id" xdotool key "$3"
    ;;
  stop)
    require_owner
    if launchctl print "$share_service" >/dev/null 2>&1; then echo 'Stop screen sharing before stopping the container.' >&2; exit 1; fi
    container stop "$id"
    launchctl bootout "$watcher_service" 2>/dev/null || true
    ;;
  *) echo 'Usage: bash scripts/headless-vscode.sh {acquire|claim|release|wait|heartbeat|cancel|cancel-thread|start|stop|share-start|share-stop|stage|prepare|prepare-workspace|run|screenshot|click|key} OWNER [ARGUMENTS...] | {status|queue-status|queue-reset --confirm|queue-recover --confirm-inactive}' >&2; exit 2 ;;
esac
