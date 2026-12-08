<p align="center">
  <img src="extension/icons/icon128.png" width="96" height="96" alt="Video-DNL">
</p>

<h1 align="center">Video-DNL</h1>

<p align="center">Download video and audio from YouTube and other sites with a local yt-dlp helper.</p>

<p align="center">
  <a href="README.md">Русский</a> ·
  <a href="DEVELOPER.md">Development</a> ·
  <a href="https://github.com/Frommer-droid/Video-DNL/releases/latest">Download</a>
</p>

## What it is

Video-DNL is an extension for Google Chrome and Yandex Browser with a local helper. The helper downloads with `yt-dlp`, and `ffmpeg` merges video and audio into a normal MP4. The installer already contains Python, `yt-dlp`, `ffmpeg` and Node.js, so users do not need to install any of them separately.

## Features

- YouTube and other sites supported by `yt-dlp`.
- Video up to 4K/8K when the source provides it.
- Audio as MP3 or M4A.
- Quality selection, progress, speed, ETA and cancellation.
- Playlists with a configurable item limit.
- Download history and an "Open folder" action.
- Settings for the output folder, format, quality, container and notifications.
- `yt-dlp` update from the extension settings.

## Requirements

For the normal installer:

- Windows 10/11 x64.
- Google Chrome 105+ or Yandex Browser.
- Nothing else: Python, Node.js, `yt-dlp` and `ffmpeg` are bundled.

For running from source:

- Python 3.10+.
- Node.js 22+.
- `ffmpeg` in `PATH` or configured in the extension.

## Installation

1. Download the installer from the [latest release](https://github.com/Frommer-droid/Video-DNL/releases/latest) and run it.
2. Choose an install folder, for example `D:\Apps\Video-DNL`, and wait for helper registration.
3. Load the extension:
   - Chrome: `chrome://extensions` → Developer mode → "Load unpacked" → `<install folder>\extension`.
   - Yandex Browser: `chrome://extensions` and the same steps.
4. Open a video page, click the Video-DNL icon, choose a quality and click "Download".

The installer registers the native messaging host in HKCU for Chrome and Yandex Browser. The extension does not know the helper path: the browser finds it by the name `com.videodnl.host`.

The installer cannot silently install the extension — Chrome requires the manual "Load unpacked" step.

### Installing from source

```powershell
pwsh -ExecutionPolicy Bypass -File .\install-helper.ps1
```

The script creates `helper\.venv`, installs `yt-dlp`, registers the host and runs a self-test. This path requires system Python, Node.js and `ffmpeg`.

Installer build details: [BUILD.md](BUILD.md).

## Output location

By default, files are saved to the system Downloads folder under `Video-DNL`. Change the path in the extension settings. An empty value means the default folder.

File names use the pattern `Title [ID].mp4`; audio uses `.mp3` or `.m4a`.

## Settings

Click the gear icon in the popup or open the extension options.

- Download folder.
- `ffmpeg` path (empty means bundled or auto-detect).
- Default mode: video or audio.
- Default quality.
- Audio format: MP3 or M4A.
- Video container: MP4 or MKV.
- Playlist item limit.
- Completion notifications.
- Helper status check and `yt-dlp` update.

## Updating yt-dlp

YouTube changes its output regularly, so `yt-dlp` must be updated. Click "Update yt-dlp" in the extension settings. The update goes to `%LOCALAPPDATA%\Video-DNL\vendor` and does not require system Python. The helper restarts automatically after the update.

If the in-app update fails, install a newer `Video-DNL-Setup` or run the dev command:

```powershell
.\helper\.venv\Scripts\python.exe -m pip install --upgrade "yt-dlp[default]"
```

## Limitations

- DRM services (Netflix, Kinopoisk, Ivi and similar) are not supported.
- Videos that require signing in or age confirmation may fail: the helper does not pass browser cookies.
- Downloading from YouTube may violate its Terms of Service. Download only content you have the rights to.
- The extension is not published in the Chrome Web Store: its policy does not allow YouTube downloading. Install it via "Load unpacked".
- Chrome 159 and newer ignore the `--load-extension` flag; load the extension manually through `chrome://extensions`.
- The installer targets Windows x64. macOS/Linux require a separate native messaging host installation.
- YouTube may temporarily break individual formats; update `yt-dlp` or install a newer setup.

## Troubleshooting

- **"Helper is not installed"** — run the Video-DNL installer and reload the extension on `chrome://extensions`.
- **"Helper is registered for a different extension ID"** — remove the extension, verify `extension/extension-id.txt`, and run the installer again.
- **The install folder was moved** — run the installer again from the new location; it rewrites the registry path.
- **No audio or no merged video** — check that the `ffmpeg` path in the settings is not invalid; an empty value uses the bundled binary.
- **Download stopped with HTTP 403** — YouTube tied the URL to an IP, and the proxy/VPN switched nodes. Pin one node for `youtube.com` and `googlevideo.com`, or route them directly, then click "Download" again.
- **Low speed or a stalled download** — check the proxy/VPN: `googlevideo.com` may go through a slow node. The helper makes up to three attempts; a saved `.part` resumes on retry.
- **YouTube error** — update `yt-dlp` in the settings.
- **Details** — helper log: `%LOCALAPPDATA%\Video-DNL\helper.log`.

## Development

Architecture, the native messaging protocol, tests and browser debugging scenarios are described in [DEVELOPER.md](DEVELOPER.md).

Release history: [RELEASE_NOTES.md](RELEASE_NOTES.md). Build and checks: [BUILD.md](BUILD.md). Disaster recovery: [RECOVERY.md](RECOVERY.md).

## License

MIT. See [LICENSE](LICENSE).



