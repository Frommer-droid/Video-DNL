#!/usr/bin/env python3
"""Native messaging host for the Video-DNL Chrome extension.

The host speaks the Chrome native messaging protocol over stdin/stdout:
a 4-byte little-endian length followed by a UTF-8 JSON payload.
"""

from __future__ import annotations

import argparse
import ctypes
import json
import logging
import os
import re
import shutil
import struct
import subprocess
import sys
import threading
import time
import traceback
import uuid
from logging.handlers import RotatingFileHandler
from typing import Any
from urllib.parse import urlparse

HELPER_VERSION = "0.2.4"
HOST_NAME = "com.videodnl.host"
HELPER_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(HELPER_DIR)
APP_DATA_DIR = os.path.join(
    os.environ.get("LOCALAPPDATA") or os.path.expanduser("~"),
    "Video-DNL",
)
LOG_PATH = os.path.join(APP_DATA_DIR, "helper.log")
BUNDLED_BIN_DIR = os.path.join(HELPER_DIR, "bin")
VENDOR_DIR = os.path.join(APP_DATA_DIR, "vendor")
if os.path.isdir(VENDOR_DIR) and VENDOR_DIR not in sys.path:
    sys.path.insert(0, VENDOR_DIR)

CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0
_LOGGER = logging.getLogger("video-dnl")
_REAL_STDOUT = sys.stdout.buffer
_WRITE_LOCK = threading.Lock()
_YT_DLP = None
_JOBS: dict[str, "DownloadJob"] = {}
_JOBS_LOCK = threading.Lock()


class HelperError(Exception):
    """An expected error that is shown to the user."""


class DownloadCancelled(Exception):
    """Raised from a yt-dlp hook when the user cancels a job."""


class QuietLogger:
    """Route yt-dlp messages to the log file, never to stdout."""

    def debug(self, message: str) -> None:
        if message.startswith("[debug] "):
            _LOGGER.debug(message)
        else:
            _LOGGER.info(message)

    def info(self, message: str) -> None:
        _LOGGER.info(message)

    def warning(self, message: str) -> None:
        _LOGGER.warning(message)

    def error(self, message: str) -> None:
        _LOGGER.error(message)


def setup_logging() -> None:
    os.makedirs(APP_DATA_DIR, exist_ok=True)
    handler = RotatingFileHandler(
        LOG_PATH,
        maxBytes=1_500_000,
        backupCount=2,
        encoding="utf-8",
    )
    handler.setFormatter(
        logging.Formatter("%(asctime)s %(levelname)s %(threadName)s %(message)s")
    )
    _LOGGER.setLevel(logging.INFO)
    _LOGGER.addHandler(handler)
    _LOGGER.propagate = False


def encode_message(message: dict[str, Any]) -> bytes:
    payload = json.dumps(
        message, ensure_ascii=False, separators=(",", ":")
    ).encode("utf-8")
    return struct.pack("<I", len(payload)) + payload


def decode_json_payload(payload: bytes) -> dict[str, Any]:
    return json.loads(payload.decode("utf-8"))


def read_message() -> dict[str, Any] | None:
    header = sys.stdin.buffer.read(4)
    if len(header) < 4:
        return None
    length = struct.unpack("<I", header)[0]
    if length == 0:
        return None
    if length > 16 * 1024 * 1024:
        raise HelperError("Слишком большое сообщение от расширения.")
    payload = sys.stdin.buffer.read(length)
    if len(payload) < length:
        return None
    try:
        message = decode_json_payload(payload)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HelperError(f"Некорректное сообщение: {exc}") from exc
    if not isinstance(message, dict):
        raise HelperError("Сообщение должно быть JSON-объектом.")
    return message


def write_message(message: dict[str, Any]) -> None:
    data = encode_message(message)
    if len(data) - 4 > 900_000:
        _LOGGER.warning("Outgoing message is too large (%s bytes), truncating", len(data))
        data = encode_message(
            {
                "type": "error",
                "requestId": message.get("requestId"),
                "id": message.get("id"),
                "message": "Ответ помощника слишком большой.",
            }
        )
    with _WRITE_LOCK:
        try:
            _REAL_STDOUT.write(data)
            _REAL_STDOUT.flush()
        except (BrokenPipeError, OSError):
            pass


def yt_module():
    global _YT_DLP
    if _YT_DLP is None:
        import yt_dlp  # noqa: PLC0415

        _YT_DLP = yt_dlp
    return _YT_DLP


def ytdlp_version() -> str | None:
    try:
        return str(yt_module().version.__version__)
    except Exception:
        return None


def get_known_folder(folder_id: str) -> str | None:
    if sys.platform != "win32":
        return None
    try:
        from ctypes import wintypes

        class GUID(ctypes.Structure):
            _fields_ = [
                ("Data1", wintypes.DWORD),
                ("Data2", wintypes.WORD),
                ("Data3", wintypes.WORD),
                ("Data4", ctypes.c_ubyte * 8),
            ]

        values = uuid.UUID(folder_id)
        guid = GUID(
            values.time_low,
            values.time_mid,
            values.time_hi_version,
            (ctypes.c_ubyte * 8)(*values.bytes[8:]),
        )
        path_ptr = ctypes.c_wchar_p()
        result = ctypes.windll.shell32.SHGetKnownFolderPath(
            ctypes.byref(guid), 0, None, ctypes.byref(path_ptr)
        )
        if result != 0 or not path_ptr.value:
            return None
        path = str(path_ptr.value)
        ctypes.windll.ole32.CoTaskMemFree(path_ptr)
        return path
    except Exception:
        return None


def default_output_dir() -> str:
    downloads = get_known_folder("374DE290-123F-4565-9164-39C4925E467B")
    base = downloads or os.path.join(os.path.expanduser("~"), "Downloads")
    return os.path.join(base, "Video-DNL")


def resolve_ffmpeg(raw: Any) -> str:
    candidates: list[str] = []
    if isinstance(raw, str) and raw.strip():
        candidates.append(raw.strip())
    candidates.extend(
        [
            os.path.join(BUNDLED_BIN_DIR, "ffmpeg.exe"),
            os.path.join(BUNDLED_BIN_DIR, "ffmpeg"),
        ]
    )
    env_value = os.environ.get("VIDEO_DNL_FFMPEG")
    if env_value:
        candidates.append(env_value)
    found = shutil.which("ffmpeg")
    if found:
        candidates.append(found)
    candidates.extend(
        [
            r"C:\ffmpeg\bin\ffmpeg.exe",
            os.path.join(
                os.environ.get("LOCALAPPDATA", ""),
                "Microsoft",
                "WinGet",
                "Links",
                "ffmpeg.exe",
            ),
            r"C:\Program Files\ffmpeg\bin\ffmpeg.exe",
            os.path.expanduser("~/.local/bin/ffmpeg"),
            "/usr/bin/ffmpeg",
            "/usr/local/bin/ffmpeg",
            "/opt/homebrew/bin/ffmpeg",
        ]
    )
    for candidate in candidates:
        if not candidate:
            continue
        expanded = os.path.abspath(os.path.expandvars(os.path.expanduser(candidate)))
        if os.path.isfile(expanded):
            return expanded
    return ""


def resolve_js_runtime() -> tuple[str | None, str | None]:
    for name, executable in (
        ("node", "node"),
        ("deno", "deno"),
        ("bun", "bun"),
        ("quickjs", "quickjs"),
    ):
        bundled_name = executable + (".exe" if sys.platform == "win32" else "")
        bundled = os.path.join(BUNDLED_BIN_DIR, bundled_name)
        if os.path.isfile(bundled):
            return name, os.path.abspath(bundled)
        found = shutil.which(executable)
        if found:
            return name, os.path.abspath(found)
    return None, None


def js_runtime_options() -> dict[str, Any]:
    name, path = resolve_js_runtime()
    if not name or not path:
        return {}
    return {"js_runtimes": {name: {"path": path}}}


def ffmpeg_version(path: str) -> str | None:
    if not path:
        return None
    try:
        result = subprocess.run(
            [path, "-version"],
            capture_output=True,
            text=True,
            timeout=5,
            creationflags=CREATE_NO_WINDOW,
        )
        first_line = (result.stdout or "").splitlines()
        return first_line[0].strip() if first_line else None
    except Exception:
        return None


def resolve_output_dir(raw: Any) -> str:
    value = raw.strip() if isinstance(raw, str) else ""
    if value:
        path = os.path.abspath(
            os.path.expandvars(os.path.expanduser(value))
        )
        if not os.path.isabs(path):
            raise HelperError("Папка загрузок должна быть абсолютным путём.")
    else:
        path = default_output_dir()

    try:
        os.makedirs(path, exist_ok=True)
    except OSError as exc:
        raise HelperError(f"Не удалось создать папку загрузок: {exc}") from exc

    test_path = os.path.join(path, f".video-dnl-test-{uuid.uuid4().hex}")
    try:
        with open(test_path, "w", encoding="utf-8") as test_file:
            test_file.write("ok")
        os.remove(test_path)
    except OSError as exc:
        raise HelperError(f"Нет доступа к папке загрузок: {exc}") from exc

    return path


def validate_url(raw: Any) -> str:
    if not isinstance(raw, str):
        raise HelperError("Некорректная ссылка.")
    value = raw.strip()
    if not value or len(value) > 4096:
        raise HelperError("Некорректная ссылка.")
    parsed = urlparse(value)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise HelperError("Поддерживаются только ссылки http и https.")
    return value


def friendly_error(exc: BaseException) -> str:
    if isinstance(exc, HelperError):
        return str(exc)
    text = str(exc).strip()
    text = re.sub(r"^ERROR:\s*", "", text)
    if not text:
        text = exc.__class__.__name__
    lowered = text.lower()
    if "drm" in lowered:
        return "Видео защищено DRM и не может быть скачано."
    if "private video" in lowered or "sign in" in lowered and "confirm" in lowered:
        return "Видео недоступно без входа в аккаунт."
    if "unsupported url" in lowered:
        return "Этот сайт не поддерживается."
    if "403" in lowered or "forbidden" in lowered:
        return (
            "Сервер отклонил загрузку (HTTP 403). Обычно это смена IP или прокси "
            "во время загрузки; повторите попытку."
        )
    if "video unavailable" in lowered:
        return "Видео недоступно."
    if len(text) > 1200:
        text = text[:1197] + "…"
    return text


def pick_thumbnail(info: dict[str, Any]) -> str:
    thumbnail = info.get("thumbnail")
    if isinstance(thumbnail, str) and thumbnail:
        return thumbnail
    for item in reversed(info.get("thumbnails") or []):
        url = item.get("url") if isinstance(item, dict) else None
        if isinstance(url, str) and url:
            return url
    return ""


def filesize(value: Any) -> int | None:
    if isinstance(value, (int, float)) and value > 0:
        return int(value)
    return None


def collect_video_qualities(formats: list[dict[str, Any]]) -> list[dict[str, Any]]:
    best: dict[int, tuple[tuple[float, float, int], dict[str, Any]]] = {}
    for fmt in formats:
        if not isinstance(fmt, dict):
            continue
        if fmt.get("vcodec") in (None, "none"):
            continue
        height = fmt.get("height")
        if not isinstance(height, int) or height <= 0:
            continue
        tbr = float(fmt.get("tbr") or 0)
        size = filesize(fmt.get("filesize")) or filesize(fmt.get("filesize_approx")) or 0
        vcodec = str(fmt.get("vcodec") or "")
        score = (tbr, float(size), 1 if vcodec.startswith("avc1") else 0)
        entry = {
            "height": height,
            "fps": fmt.get("fps"),
            "ext": fmt.get("ext"),
            "formatId": str(fmt.get("format_id") or ""),
            "filesize": size or None,
            "tbr": round(tbr, 1) if tbr else None,
            "vcodec": vcodec or None,
            "dynamicRange": fmt.get("dynamic_range"),
            "muxed": fmt.get("acodec") not in (None, "none"),
        }
        current = best.get(height)
        if current is None or score > current[0]:
            best[height] = (score, entry)
    return [item[1] for item in sorted(best.values(), key=lambda pair: pair[1]["height"], reverse=True)]


def collect_audio(formats: list[dict[str, Any]]) -> list[dict[str, Any]]:
    best: dict[str, dict[str, Any]] = {}
    for fmt in formats:
        if not isinstance(fmt, dict):
            continue
        if fmt.get("acodec") in (None, "none") or fmt.get("vcodec") not in (None, "none"):
            continue
        abr = float(fmt.get("abr") or 0)
        ext = str(fmt.get("ext") or "")
        entry = {
            "ext": ext or None,
            "abr": round(abr, 1) if abr else None,
            "formatId": str(fmt.get("format_id") or ""),
            "filesize": filesize(fmt.get("filesize"))
            or filesize(fmt.get("filesize_approx")),
        }
        current = best.get(ext)
        if current is None or (entry["abr"] or 0) > (current.get("abr") or 0):
            best[ext] = entry
    return sorted(
        best.values(),
        key=lambda item: (item.get("abr") or 0, item.get("filesize") or 0),
        reverse=True,
    )


def build_video_probe(info: dict[str, Any]) -> dict[str, Any]:
    formats = info.get("formats") or []
    qualities = collect_video_qualities(formats)
    audio = collect_audio(formats)

    if not qualities and isinstance(info.get("height"), int):
        qualities = [
            {
                "height": info["height"],
                "fps": info.get("fps"),
                "ext": info.get("ext"),
                "formatId": str(info.get("format_id") or ""),
                "filesize": filesize(info.get("filesize"))
                or filesize(info.get("filesize_approx")),
                "tbr": None,
                "vcodec": info.get("vcodec"),
                "dynamicRange": None,
                "muxed": info.get("acodec") not in (None, "none"),
            }
        ]

    heights = [item["height"] for item in qualities]
    default_quality = "best"
    preferred = sorted((height for height in heights if height <= 1080), reverse=True)
    if preferred:
        default_quality = str(preferred[0])

    return {
        "kind": "video",
        "id": info.get("id"),
        "title": info.get("title") or "Видео",
        "uploader": info.get("uploader") or info.get("channel") or "",
        "duration": info.get("duration"),
        "thumbnail": pick_thumbnail(info),
        "webpage_url": info.get("webpage_url") or info.get("original_url") or "",
        "extractor": info.get("extractor_key") or info.get("extractor") or "",
        "isLive": bool(info.get("is_live")),
        "qualities": qualities,
        "audio": audio,
        "subtitles": sorted((info.get("subtitles") or {}).keys()),
        "defaultQuality": default_quality,
    }


def build_playlist_probe(info: dict[str, Any]) -> dict[str, Any]:
    entries: list[dict[str, Any]] = []
    for entry in info.get("entries") or []:
        if not isinstance(entry, dict):
            continue
        entries.append(
            {
                "id": entry.get("id"),
                "title": entry.get("title") or "",
                "duration": entry.get("duration"),
                "url": entry.get("url") or entry.get("webpage_url") or "",
                "thumbnail": pick_thumbnail(entry),
            }
        )

    return {
        "kind": "playlist",
        "id": info.get("id"),
        "title": info.get("title") or "Плейлист",
        "uploader": info.get("uploader") or info.get("channel") or "",
        "duration": None,
        "thumbnail": pick_thumbnail(info),
        "webpage_url": info.get("webpage_url") or info.get("original_url") or "",
        "extractor": info.get("extractor_key") or info.get("extractor") or "",
        "isLive": False,
        "qualities": [],
        "audio": [],
        "subtitles": [],
        "defaultQuality": "best",
        "playlist": {
            "count": info.get("playlist_count") or len(entries),
            "returned": len(entries),
            "entries": entries[:100],
        },
    }


def probe_video(message: dict[str, Any]) -> dict[str, Any]:
    url = validate_url(message.get("url"))
    playlist = bool(message.get("playlist"))
    options: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "noprogress": True,
        "noplaylist": not playlist,
        "extract_flat": "in_playlist" if playlist else False,
        "logger": QuietLogger(),
        "socket_timeout": 25,
        "retries": 3,
        "extractor_retries": 3,
        "cachedir": os.path.join(APP_DATA_DIR, "cache"),
    }
    if playlist:
        options["playlistend"] = 100
    options.update(js_runtime_options())

    yt = yt_module()
    with yt.YoutubeDL(options) as ydl:
        info = ydl.extract_info(url, download=False)
        if not info:
            raise HelperError("Не удалось получить информацию о видео.")
        info = ydl.sanitize_info(info)

    if info.get("_type") == "playlist" or playlist:
        return build_playlist_probe(info)
    return build_video_probe(info)


def build_format_selector(quality: Any, format_id: Any) -> str:
    if isinstance(format_id, str) and format_id.strip():
        safe = format_id.strip()
        if re.fullmatch(r"[A-Za-z0-9_.+\-]{1,100}", safe):
            return f"{safe}+bestaudio/best"

    height = None
    if quality not in (None, "", "best"):
        try:
            height = int(str(quality))
        except (TypeError, ValueError):
            height = None

    if height and height > 0:
        exact = f"[height={height}]"
        within = f"[height<={height}]"
        return (
            f"bestvideo{exact}[vcodec^=avc1]+bestaudio[ext=m4a]/"
            f"bestvideo{exact}[ext=mp4]+bestaudio[ext=m4a]/"
            f"bestvideo{exact}+bestaudio[ext=m4a]/"
            f"bestvideo{exact}+bestaudio/"
            f"bestvideo{within}[vcodec^=avc1]+bestaudio[ext=m4a]/"
            f"bestvideo{within}[ext=mp4]+bestaudio[ext=m4a]/"
            f"bestvideo{within}+bestaudio[ext=m4a]/"
            f"bestvideo{within}+bestaudio/"
            f"best{within}/best"
        )
    return "bestvideo+bestaudio[ext=m4a]/bestvideo+bestaudio/best"


def collect_output_files(info: dict[str, Any]) -> list[str]:
    files: list[str] = []

    def walk(node: Any) -> None:
        if not isinstance(node, dict):
            return
        if node.get("_type") == "playlist":
            for entry in node.get("entries") or []:
                walk(entry)
            return
        for download in node.get("requested_downloads") or []:
            if not isinstance(download, dict):
                continue
            path = download.get("filepath")
            if isinstance(path, str) and os.path.isfile(path):
                files.append(os.path.abspath(path))
        path = node.get("filepath")
        if isinstance(path, str) and os.path.isfile(path):
            files.append(os.path.abspath(path))

    walk(info)
    return list(dict.fromkeys(files))


def recent_outputs(directory: str, since: float) -> list[str]:
    result: list[str] = []
    try:
        for name in os.listdir(directory):
            path = os.path.join(directory, name)
            if not os.path.isfile(path):
                continue
            if name.endswith((".part", ".ytdl", ".temp", ".tmp")):
                continue
            try:
                if os.path.getmtime(path) >= since - 5:
                    result.append(os.path.abspath(path))
            except OSError:
                continue
    except OSError:
        return []
    return sorted(result)


class DownloadJob:
    def __init__(self, message: dict[str, Any]) -> None:
        self.id = str(message.get("id") or f"job-{uuid.uuid4()}")
        self.url = validate_url(message.get("url"))
        self.mode = "audio" if message.get("mode") == "audio" else "video"
        self.quality = str(message.get("quality") or "best")
        self.format_id = message.get("formatId")
        self.audio_format = (
            message.get("audioFormat")
            if message.get("audioFormat") in ("mp3", "m4a")
            else "mp3"
        )
        self.playlist = bool(message.get("playlist"))
        self.playlist_limit = self._clamp_limit(message.get("playlistLimit"))
        self.output_dir = resolve_output_dir(message.get("outputDir"))
        self.ffmpeg_path = resolve_ffmpeg(message.get("ffmpegPath"))
        self.merge_format = (
            message.get("mergeFormat")
            if message.get("mergeFormat") in ("mp4", "mkv")
            else "mp4"
        )
        self.cancel_event = threading.Event()
        self.thread: threading.Thread | None = None
        self.started_at = time.time()
        self.last_progress = 0.0
        self.stage = ""
        self.partial_files: set[str] = set()
        self.last_filename = ""
        self.last_percent = 0.0

    @staticmethod
    def _clamp_limit(value: Any) -> int:
        try:
            limit = int(value)
        except (TypeError, ValueError):
            return 0
        if limit <= 0:
            return 0
        return min(limit, 500)

    def start(self) -> None:
        self.thread = threading.Thread(
            target=self.run,
            name=f"download-{self.id}",
            daemon=True,
        )
        self.thread.start()

    def is_alive(self) -> bool:
        return bool(self.thread and self.thread.is_alive())

    def build_options(self) -> dict[str, Any]:
        options: dict[str, Any] = {
            "quiet": True,
            "no_warnings": True,
            "noprogress": True,
            "logger": QuietLogger(),
            "progress_hooks": [self.progress_hook],
            "postprocessor_hooks": [self.postprocessor_hook],
            "outtmpl": os.path.join(
                self.output_dir, "%(title).180B [%(id)s].%(ext)s"
            ),
            "windowsfilenames": True,
            "continuedl": True,
            "nopart": False,
            "retries": 10,
            "fragment_retries": 10,
            "concurrent_fragment_downloads": 4,
            "socket_timeout": 30,
            "http_chunk_size": 10 * 1024 * 1024,
            "throttledratelimit": 100 * 1024,
            "ignoreerrors": False,
            "noplaylist": not self.playlist,
            "overwrites": False,
            "no_color": True,
            "cachedir": os.path.join(APP_DATA_DIR, "cache"),
            "merge_output_format": self.merge_format,
        }
        if self.ffmpeg_path:
            options["ffmpeg_location"] = self.ffmpeg_path
        if self.playlist and self.playlist_limit:
            options["playlistend"] = self.playlist_limit

        if self.mode == "audio":
            options["format"] = "bestaudio/best"
            options["postprocessors"] = [
                {
                    "key": "FFmpegExtractAudio",
                    "preferredcodec": self.audio_format,
                    "preferredquality": "0",
                }
            ]
        else:
            options["format"] = build_format_selector(self.quality, self.format_id)
        options.update(js_runtime_options())
        return options

    def send_stage(self, stage: str, percent: Any = None, **extra: Any) -> None:
        if self.stage == stage and percent is None:
            return
        self.stage = stage
        payload = {
            "type": "progress",
            "id": self.id,
            "stage": stage,
            "percent": percent,
        }
        payload.update(extra)
        write_message(payload)

    def progress_hook(self, data: dict[str, Any]) -> None:
        if self.cancel_event.is_set():
            raise DownloadCancelled()
        status = data.get("status")
        tmpfilename = data.get("tmpfilename")
        if isinstance(tmpfilename, str):
            self.partial_files.add(tmpfilename)
        filename = data.get("filename")
        if isinstance(filename, str):
            self.last_filename = filename

        if status == "downloading":
            downloaded = data.get("downloaded_bytes")
            total = data.get("total_bytes") or data.get("total_bytes_estimate")
            percent = None
            if isinstance(downloaded, (int, float)) and isinstance(total, (int, float)) and total > 0:
                fraction = min(1.0, max(0.0, downloaded / total))
                info = data.get("info_dict") or {}
                requested = [
                    item for item in (info.get("requested_formats") or []) if isinstance(item, dict)
                ]
                stream_count = max(1, len(requested))
                stream_index = 0
                if requested:
                    current_id = str(info.get("format_id") or "")
                    for index, item in enumerate(requested):
                        if str(item.get("format_id") or "") == current_id:
                            stream_index = index
                            break
                overall = (stream_index + fraction) / stream_count

                index = info.get("playlist_index")
                count = info.get("playlist_count")
                if isinstance(index, int) and isinstance(count, int) and count > 0:
                    overall = ((index - 1) + overall) / count

                percent = overall * 100
                percent = max(self.last_percent, percent)
                self.last_percent = percent

            now = time.monotonic()
            if now - self.last_progress < 0.25 and percent not in (None, 100):
                return
            self.last_progress = now
            self.stage = "downloading"
            write_message(
                {
                    "type": "progress",
                    "id": self.id,
                    "stage": "downloading",
                    "percent": percent,
                    "speed": data.get("speed"),
                    "eta": data.get("eta"),
                    "downloadedBytes": downloaded,
                    "totalBytes": total,
                    "filename": os.path.basename(filename) if isinstance(filename, str) else "",
                }
            )

    def postprocessor_hook(self, data: dict[str, Any]) -> None:
        if self.cancel_event.is_set():
            raise DownloadCancelled()
        if data.get("status") != "started":
            return
        name = str(data.get("postprocessor") or "")
        percent = self.last_percent if self.last_percent > 0 else None
        if "Merger" in name:
            self.send_stage("merging", percent)
        elif "ExtractAudio" in name:
            self.send_stage("extracting", percent)
        elif "Remuxer" in name or "Convertor" in name:
            self.send_stage("processing", percent)

    def _cleanup_once(self) -> int:
        removed = 0
        for path in list(self.partial_files):
            try:
                if path and path.endswith(".part") and os.path.isfile(path):
                    os.remove(path)
                    removed += 1
            except OSError:
                pass

        # yt-dlp may use its own temporary names (for example
        # "video.f299.mp4.part") that never reach the progress hook before a
        # cancel. Since the helper runs one job at a time, remove fresh
        # temporary files from this job's output directory as well.
        try:
            for name in os.listdir(self.output_dir):
                is_temporary = (
                    name.endswith(".part")
                    or ".part." in name
                    or name.endswith(".ytdl")
                    or name.endswith(".temp")
                    or name.endswith(".tmp")
                )
                if not is_temporary:
                    continue
                path = os.path.join(self.output_dir, name)
                try:
                    if os.path.getmtime(path) >= self.started_at - 5:
                        os.remove(path)
                        removed += 1
                except OSError:
                    continue
        except OSError:
            pass
        return removed

    def has_temporary_files(self) -> bool:
        try:
            for name in os.listdir(self.output_dir):
                if (
                    name.endswith(".part")
                    or ".part." in name
                    or name.endswith(".ytdl")
                    or name.endswith(".temp")
                    or name.endswith(".tmp")
                ):
                    path = os.path.join(self.output_dir, name)
                    try:
                        if os.path.getmtime(path) >= self.started_at - 5:
                            return True
                    except OSError:
                        continue
        except OSError:
            return False
        return False

    def cleanup_partials(self, attempts: int = 8, delay: float = 0.5) -> None:
        for attempt in range(max(1, attempts)):
            self._cleanup_once()
            if not self.has_temporary_files():
                return
            if attempt < attempts - 1:
                time.sleep(delay)

    @staticmethod
    def is_retryable_error(exc: BaseException) -> bool:
        text = str(exc).lower()
        markers = (
            "403",
            "forbidden",
            "timed out",
            "timeout",
            "connection",
            "temporary failure",
            "temporarily unavailable",
            "incomplete",
            "unable to download video data",
            "http error 5",
            "429",
        )
        return any(marker in text for marker in markers)

    def run(self) -> None:
        try:
            last_error: BaseException | None = None
            max_attempts = 3
            for attempt in range(1, max_attempts + 1):
                try:
                    yt = yt_module()
                    with yt.YoutubeDL(self.build_options()) as ydl:
                        info = ydl.extract_info(self.url, download=True)
                        if not info:
                            raise HelperError("Не удалось скачать видео.")
                        info = ydl.sanitize_info(info)
                    files = collect_output_files(info)
                    if not files:
                        files = recent_outputs(self.output_dir, self.started_at)
                    title = info.get("title") if isinstance(info, dict) else ""
                    write_message(
                        {
                            "type": "done",
                            "id": self.id,
                            "files": files,
                            "title": title or "",
                        }
                    )
                    return
                except DownloadCancelled:
                    self.cancel_event.set()
                    time.sleep(0.5)
                    self.cleanup_partials()
                    write_message({"type": "cancelled", "id": self.id})
                    return
                except Exception as exc:
                    last_error = exc
                    _LOGGER.warning(
                        "Download attempt %s/%s failed: %s",
                        attempt,
                        max_attempts,
                        exc,
                    )
                    if (
                        attempt < max_attempts
                        and not self.cancel_event.is_set()
                        and self.is_retryable_error(exc)
                    ):
                        self.send_stage(
                            "retrying",
                            self.last_percent if self.last_percent > 0 else None,
                            message="Повтор подключения…",
                        )
                        time.sleep(2)
                        if self.cancel_event.is_set():
                            self.cleanup_partials()
                            write_message({"type": "cancelled", "id": self.id})
                            return
                        continue
                    break

            if last_error is not None:
                _LOGGER.error(
                    "Download failed: %s",
                    self.id,
                    exc_info=(
                        type(last_error),
                        last_error,
                        last_error.__traceback__,
                    ),
                )
            message = (
                friendly_error(last_error)
                if last_error is not None
                else "Не удалось скачать видео."
            )
            if self.has_temporary_files():
                message = (
                    f"{message} Частично скачанный файл сохранён — "
                    "при повторе загрузка продолжится."
                )
            write_message(
                {
                    "type": "error",
                    "id": self.id,
                    "message": message,
                }
            )
        finally:
            with _JOBS_LOCK:
                _JOBS.pop(self.id, None)


def start_download(message: dict[str, Any]) -> dict[str, Any]:
    with _JOBS_LOCK:
        if any(job.is_alive() for job in _JOBS.values()):
            raise HelperError("Уже выполняется загрузка. Дождитесь её окончания.")
        job = DownloadJob(message)
        _JOBS[job.id] = job
    job.start()
    return {"type": "accepted", "id": job.id}


def cancel_download(message: dict[str, Any]) -> dict[str, Any]:
    job_id = str(message.get("id") or "")
    with _JOBS_LOCK:
        job = _JOBS.get(job_id)
    if not job:
        return {"type": "ok", "id": job_id, "cancelled": False}
    job.cancel_event.set()
    return {"type": "ok", "id": job_id, "cancelled": True}


def status_response(message: dict[str, Any]) -> dict[str, Any]:
    jobs = []
    with _JOBS_LOCK:
        for job in _JOBS.values():
            jobs.append(
                {
                    "id": job.id,
                    "url": job.url,
                    "mode": job.mode,
                    "stage": job.stage,
                    "alive": job.is_alive(),
                }
            )
    return {"type": "status_result", "jobs": jobs}


def open_folder(message: dict[str, Any]) -> dict[str, Any]:
    raw = message.get("path")
    path = ""
    if isinstance(raw, str) and raw.strip():
        path = os.path.abspath(os.path.expandvars(os.path.expanduser(raw.strip())))
    if not path or not os.path.exists(path):
        path = default_output_dir()
    if os.path.isfile(path):
        path = os.path.dirname(path)
    if not os.path.isdir(path):
        raise HelperError("Папка не найдена.")
    try:
        if sys.platform == "win32":
            os.startfile(path)  # type: ignore[attr-defined]
        elif sys.platform == "darwin":
            subprocess.Popen(["open", path])
        else:
            subprocess.Popen(["xdg-open", path])
    except OSError as exc:
        raise HelperError(f"Не удалось открыть папку: {exc}") from exc
    return {"type": "ok", "path": path}


def update_ytdlp() -> dict[str, Any]:
    with _JOBS_LOCK:
        if any(job.is_alive() for job in _JOBS.values()):
            raise HelperError("Сначала дождитесь окончания загрузки.")
    os.makedirs(VENDOR_DIR, exist_ok=True)
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "pip",
            "install",
            "--upgrade",
            "--upgrade-strategy",
            "eager",
            "--disable-pip-version-check",
            "--target",
            VENDOR_DIR,
            "yt-dlp[default]",
        ],
        capture_output=True,
        text=True,
        timeout=300,
        creationflags=CREATE_NO_WINDOW,
    )
    if result.returncode != 0:
        details = (result.stderr or result.stdout or "").strip().splitlines()
        tail = " ".join(details[-3:]) if details else "неизвестная ошибка"
        raise HelperError(f"Не удалось обновить yt-dlp: {tail}")

    probe = (
        "import sys; "
        f"sys.path.insert(0, {VENDOR_DIR!r}); "
        "import yt_dlp; print(yt_dlp.version.__version__)"
    )
    version_result = subprocess.run(
        [sys.executable, "-c", probe],
        capture_output=True,
        text=True,
        timeout=30,
        creationflags=CREATE_NO_WINDOW,
    )
    version = (version_result.stdout or "").strip() if version_result.returncode == 0 else ""
    return {"type": "ok", "version": version or None, "restartRequired": True}


def ping_response() -> dict[str, Any]:
    ffmpeg_path = resolve_ffmpeg(None)
    js_name, js_path = resolve_js_runtime()
    return {
        "type": "pong",
        "helperVersion": HELPER_VERSION,
        "ytdlpVersion": ytdlp_version(),
        "ffmpegPath": ffmpeg_path or None,
        "ffmpegVersion": ffmpeg_version(ffmpeg_path),
        "jsRuntime": {"name": js_name, "path": js_path} if js_name else None,
        "defaultOutputDir": default_output_dir(),
        "projectPath": PROJECT_DIR,
        "installerPath": os.path.join(PROJECT_DIR, "install-helper.ps1"),
        "logPath": LOG_PATH,
        "pythonVersion": sys.version.split()[0],
    }


def handle_message(message: dict[str, Any]) -> dict[str, Any] | None:
    request_id = message.get("requestId")
    message_type = message.get("type")

    if message_type == "ping":
        response = ping_response()
    elif message_type == "probe":
        response = {
            "type": "probe_result",
            "data": probe_video(message),
        }
    elif message_type == "download":
        response = start_download(message)
    elif message_type == "cancel":
        response = cancel_download(message)
    elif message_type == "status":
        response = status_response(message)
    elif message_type == "open_folder":
        response = open_folder(message)
    elif message_type == "update_ytdlp":
        response = update_ytdlp()
    else:
        raise HelperError("Неизвестная команда помощника.")

    if request_id:
        response["requestId"] = request_id
    return response


def safe_handle(message: dict[str, Any]) -> None:
    try:
        response = handle_message(message)
        if response is not None:
            write_message(response)
    except Exception as exc:
        _LOGGER.exception("Message failed: %s", message.get("type"))
        write_message(
            {
                "type": "error",
                "requestId": message.get("requestId"),
                "id": message.get("id"),
                "message": friendly_error(exc),
            }
        )


def selftest() -> dict[str, Any]:
    result: dict[str, Any] = {
        "ok": False,
        "helperVersion": HELPER_VERSION,
        "hostName": HOST_NAME,
        "pythonVersion": sys.version.split()[0],
        "projectPath": PROJECT_DIR,
        "installerPath": os.path.join(PROJECT_DIR, "install-helper.ps1"),
        "defaultOutputDir": default_output_dir(),
        "logPath": LOG_PATH,
    }
    try:
        result["ytdlpVersion"] = ytdlp_version()
        ffmpeg_path = resolve_ffmpeg(None)
        result["ffmpegPath"] = ffmpeg_path or None
        result["ffmpegVersion"] = ffmpeg_version(ffmpeg_path)
        js_name, js_path = resolve_js_runtime()
        result["jsRuntime"] = {"name": js_name, "path": js_path} if js_name else None
        result["ok"] = bool(result["ytdlpVersion"])
        if not result["ok"]:
            result["error"] = "yt-dlp не установлен в окружении помощника."
        elif not ffmpeg_path:
            result["warning"] = "ffmpeg не найден; видео со звуком может не склеиваться."
        elif not js_name:
            result["warning"] = "Не найден JavaScript runtime (Node.js/Deno); часть форматов YouTube может быть недоступна."
    except Exception as exc:
        result["error"] = str(exc)
    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Video-DNL native messaging host")
    parser.add_argument("--selftest", action="store_true", help="check dependencies and exit")
    args = parser.parse_args(argv)

    if args.selftest:
        if hasattr(sys.stdout, "reconfigure"):
            sys.stdout.reconfigure(encoding="utf-8")
        result = selftest()
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0 if result.get("ok") else 1

    setup_logging()
    # Keep the binary protocol on a dedicated handle. Redirect any stray
    # Python-level stdout writes to stderr so they cannot corrupt the stream.
    sys.stdout = sys.stderr
    _LOGGER.info("Native host started (helper %s)", HELPER_VERSION)

    while True:
        try:
            message = read_message()
        except Exception:
            _LOGGER.exception("Failed to read a native message")
            break
        if message is None:
            break
        threading.Thread(
            target=safe_handle,
            args=(message,),
            name=f"message-{message.get('type')}",
            daemon=True,
        ).start()

    with _JOBS_LOCK:
        active_jobs = list(_JOBS.values())
    for job in active_jobs:
        job.cancel_event.set()
    time.sleep(0.2)
    _LOGGER.info("Native host stopped")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())



