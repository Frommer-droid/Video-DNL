#!/usr/bin/env python3
"""Create release-manifest.json for the Video-DNL recovery release."""

from __future__ import annotations

import argparse
import hashlib
import json
import platform
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0


def run(command: list[str]) -> str | None:
    try:
        result = subprocess.run(
            command,
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=60,
            creationflags=CREATE_NO_WINDOW,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    if result.returncode != 0:
        return None
    output = (result.stdout or result.stderr or "").strip()
    return output.splitlines()[0] if output else None


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_path(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def tracked_files(commit: str) -> list[str]:
    result = subprocess.run(
        ["git", "-C", str(ROOT), "ls-tree", "-r", "--name-only", commit],
        capture_output=True,
        text=True,
        check=True,
    )
    return [line for line in result.stdout.splitlines() if line]


def git_blob(commit: str, relative: str) -> bytes:
    result = subprocess.run(
        ["git", "-C", str(ROOT), "cat-file", "blob", f"{commit}:{relative}"],
        capture_output=True,
        check=True,
    )
    return result.stdout


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True)
    parser.add_argument("--tag", required=True)
    parser.add_argument("--commit", default="")
    parser.add_argument("--mode", default="public + private")
    parser.add_argument("--repository", default="https://github.com/Frommer-droid/Video-DNL-recovery")
    parser.add_argument("--public-repository", default="https://github.com/Frommer-droid/Video-DNL")
    parser.add_argument("--pytest", default="not recorded")
    parser.add_argument("--node", default="not recorded")
    parser.add_argument("--clean-clone", default="not recorded")
    parser.add_argument("--installer", default="")
    parser.add_argument("--secret-sha", default="")
    parser.add_argument("--output", default="release-manifest.json")
    args = parser.parse_args()

    commit = args.commit or "HEAD"
    commit = run(["git", "-C", str(ROOT), "rev-parse", commit]) or commit

    files = []
    total_bytes = 0
    for relative in tracked_files(commit):
        blob = git_blob(commit, relative)
        total_bytes += len(blob)
        files.append(
            {
                "path": relative,
                "size": len(blob),
                "sha256": sha256_bytes(blob),
            }
        )

    toolchain = {
        "python": sys.version.split()[0],
        "node": run(["node", "--version"]),
        "ytdlp": run(
            [
                sys.executable,
                "-c",
                "import yt_dlp; print(yt_dlp.version.__version__)",
            ]
        ),
        "ffmpeg": run(["ffmpeg", "-version"]),
        "platform": platform.platform(),
    }

    installer = None
    if args.installer:
        installer_path = Path(args.installer)
        if not installer_path.is_absolute():
            installer_path = ROOT / installer_path
        if not installer_path.is_file():
            print(f"Installer not found: {installer_path}", file=sys.stderr)
            return 2
        installer = {
            "name": installer_path.name,
            "size": installer_path.stat().st_size,
            "sha256": sha256_path(installer_path),
        }

    manifest = {
        "manifestVersion": 1,
        "application": "Video-DNL",
        "version": args.version,
        "mode": args.mode,
        "releaseTag": args.tag,
        "releaseCommit": commit,
        "repository": args.repository,
        "publicRepository": args.public_repository,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "hashScope": "git-blob",
        "cleanCloneBuild": args.clean_clone,
        "tests": {
            "pytest": args.pytest,
            "node": args.node,
        },
        "installer": installer,
        "toolchain": toolchain,
        "trackedFileCount": len(files),
        "trackedBytes": total_bytes,
        "trackedFiles": files,
        "excluded": [
            {
                "path": "helper/.venv/",
                "reason": "recreatable virtual environment",
            },
            {
                "path": ".pytest_cache/",
                "reason": "test cache",
            },
            {
                "path": "**/__pycache__/",
                "reason": "Python bytecode cache",
            },
            {
                "path": "node_modules/",
                "reason": "not used; Node tests use node:test",
            },
            {
                "path": "helper/native-manifest.json",
                "reason": "generated by install-helper.ps1 with local absolute paths",
            },
            {
                "path": "browser profile settings",
                "reason": "stored in Chrome/Yandex profile, not in the project",
            },
        ],
        "secretBackup": {
            "path": "D:\\dev\\private-backup\\Video-DNL\\extension-key.pem",
            "inGit": False,
            "sha256": args.secret_sha or None,
        },
    }

    output = Path(args.output)
    if not output.is_absolute():
        output = ROOT / output
    output.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Wrote {output}")
    print(f"Tracked files: {len(files)}, bytes: {total_bytes}")
    print(f"Release tag: {args.tag}, commit: {commit}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
