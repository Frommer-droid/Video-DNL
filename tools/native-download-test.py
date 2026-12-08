import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import time

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOST = os.path.join(ROOT, "helper", "run-helper.cmd")
OUTPUT = os.path.join(tempfile.gettempdir(), "opencode", "video-dnl-download-test")
URL = sys.argv[1] if len(sys.argv) > 1 else "https://www.youtube.com/watch?v=iSWktyygXDQ"
QUALITY = sys.argv[2] if len(sys.argv) > 2 else "1080"


def send(proc, message):
    payload = json.dumps(message, ensure_ascii=False).encode("utf-8")
    proc.stdin.write(struct.pack("<I", len(payload)))
    proc.stdin.write(payload)
    proc.stdin.flush()


def read(proc, timeout=300):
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
    shutil.rmtree(OUTPUT, ignore_errors=True)
    os.makedirs(OUTPUT, exist_ok=True)
    print("OUTPUT", OUTPUT)

    proc = subprocess.Popen(
        ["cmd.exe", "/c", HOST],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        cwd=ROOT,
    )
    try:
        send(proc, {"type": "ping", "requestId": "ping-1"})
        read(proc, timeout=15)

        send(
            proc,
            {
                "type": "download",
                "requestId": "download-1",
                "id": "test-job-1",
                "url": URL,
                "mode": "video",
                "quality": QUALITY,
                "audioFormat": "m4a",
                "playlist": False,
                "playlistLimit": 0,
                "outputDir": OUTPUT,
                "ffmpegPath": "",
                "mergeFormat": "mp4",
            },
        )

        files = []
        last_bucket = -1
        while True:
            message = read(proc, timeout=600)
            message_type = message.get("type")
            if message_type == "accepted":
                print("ACCEPTED", message.get("id"))
                continue
            if message_type == "progress":
                percent = message.get("percent")
                if percent is None:
                    print("STAGE", message.get("stage"))
                    continue
                bucket = int(percent // 10) * 10
                if bucket != last_bucket:
                    last_bucket = bucket
                    print(
                        "PROGRESS",
                        f"{percent:.1f}%",
                        "speed=", message.get("speed"),
                        "eta=", message.get("eta"),
                    )
                continue
            if message_type == "done":
                files = message.get("files") or []
                print("DONE", json.dumps(files, ensure_ascii=False, indent=2))
                break
            if message_type in ("error", "cancelled"):
                print(message_type.upper(), message.get("message"))
                return 1

        if not files:
            print("No output files reported")
            return 1

        ffprobe = shutil.which("ffprobe") or shutil.which("ffprobe.exe")
        if not ffprobe:
            print("ffprobe not found; skipping stream check")
            return 1

        for path in files:
            print("FILE", path, os.path.getsize(path), "bytes")
            result = subprocess.run(
                [
                    ffprobe,
                    "-v",
                    "error",
                    "-show_entries",
                    "stream=codec_type,codec_name,width,height",
                    "-of",
                    "json",
                    path,
                ],
                capture_output=True,
                text=True,
                timeout=30,
            )
            print(result.stdout.strip())
            streams = json.loads(result.stdout).get("streams", [])
            kinds = {stream.get("codec_type") for stream in streams}
            if "video" not in kinds or "audio" not in kinds:
                print("STREAM CHECK FAILED: expected video and audio", kinds)
                return 1
        print("STREAM CHECK OK")
        return 0
    finally:
        subprocess.run(
            ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
            capture_output=True,
        )


if __name__ == "__main__":
    raise SystemExit(main())
