#!/usr/bin/env python3
"""Relay a loopback VNC connection through container exec, without a guest port."""
import socket
import subprocess
import threading

listener = socket.socket()
listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
listener.bind(("127.0.0.1", 5999))
listener.listen(2)

def serve(client):
    proc = subprocess.Popen(
        ["/usr/local/bin/container", "exec", "-i", "codex-vscode-linux", "bash", "-c",
         "exec 3<>/dev/tcp/127.0.0.1/5908; cat <&3 & reader=$!; cat >&3; kill $reader 2>/dev/null; wait $reader 2>/dev/null || true"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        bufsize=0)
    def upload():
        try:
            while data := client.recv(65536):
                proc.stdin.write(data)
        except (OSError, BrokenPipeError):
            pass
        finally:
            try: proc.stdin.close()
            except OSError: pass
    threading.Thread(target=upload, daemon=True).start()
    try:
        while data := proc.stdout.read(65536):
            client.sendall(data)
    except OSError:
        pass
    finally:
        client.close()
        proc.terminate()
        proc.wait()

while True:
    connection, _ = listener.accept()
    threading.Thread(target=serve, args=(connection,), daemon=True).start()
