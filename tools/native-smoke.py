import json
import os
import struct
import subprocess
import sys
import time

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOST = os.environ.get("VIDEO_DNL_NATIVE_HOST") or os.path.join(
    ROOT, "helper", "run-helper.cmd"
)


def send(proc, message):
    payload = json.dumps(message, ensure_ascii=False).encode("utf-8")
    proc.stdin.write(struct.pack("<I", len(payload)))
    proc.stdin.write(payload)
    proc.stdin.flush()


def read(proc, timeout=120):
    deadline = time.time() + timeout
    while time.time() < deadline:
        header = proc.stdout.read(4)
        if len(header) < 4:
            stderr = proc.stderr.read().decode("utf-8", "replace")
            raise RuntimeError(f"host closed the stream. stderr={stderr!r}")
        length = struct.unpack("<I", header)[0]
        payload = proc.stdout.read(length)
        return json.loads(payload.decode("utf-8"))
    raise TimeoutError("no message from host")


def main():
    url = sys.argv[1] if len(sys.argv) > 1 else "https://www.youtube.com/watch?v=BaW_jenozKc"
    proc = subprocess.Popen(
        ["cmd.exe", "/c", HOST],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        cwd=ROOT,
    )
    try:
        send(proc, {"type": "ping", "requestId": "ping-1"})
        ping = read(proc, timeout=15)
        print("PING", json.dumps(ping, ensure_ascii=False, indent=2))

        send(proc, {"type": "probe", "requestId": "probe-1", "url": url, "playlist": False})
        probe = read(proc, timeout=180)
        data = probe.get("data", {})
        summary = {
            "type": probe.get("type"),
            "kind": data.get("kind"),
            "title": data.get("title"),
            "uploader": data.get("uploader"),
            "duration": data.get("duration"),
            "qualities": [q.get("height") for q in data.get("qualities", [])],
            "defaultQuality": data.get("defaultQuality"),
            "error": probe.get("message"),
        }
        print("PROBE", json.dumps(summary, ensure_ascii=False, indent=2))
    finally:
        try:
            proc.terminate()
        except Exception:
            pass
        try:
            proc.wait(timeout=10)
        except Exception:
            proc.kill()


if __name__ == "__main__":
    main()
