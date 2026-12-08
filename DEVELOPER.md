# Video-DNL — разработка

## Состав проекта

```text
extension/                 MV3-расширение
  manifest.json            манифест с фиксированным ключом
  background.js            service worker: состояние, native messaging, история
  shared.js                общие константы и чистые функции
  popup/                   popup с выбором качества, прогрессом и историей
  options/                 страница настроек
  icons/                   PNG-иконки и video-dnl.ico
helper/
  native_host.py           native messaging host на Python
  run-helper.cmd           запуск встроенного Python или helper/.venv
  requirements.txt         yt-dlp[default]
  tests/                   pytest-тесты helper
install-helper.ps1         dev-установка venv, зависимостей и регистрация host
Video-DNL-run.cmd          запуск самопроверки, chrome://extensions и папки расширения
Build_Tools/
  recovery.json            machine-readable карта recovery
  payload.json             версия/URL/SHA-256 Python и состав payload
  build_payload.ps1        сборка автономного helper
  build_installer.ps1      сборка Inno Setup установщика
  installer/               Inno script, регистрация host, запуск браузера
  make_release_manifest.py генератор release-manifest.json
VERSION                    текущая версия
RELEASE_NOTES.md           история версий
BUILD.md                   сборка, payload, установщик и clean-clone проверка
RECOVERY.md                восстановление после потери диска
HANDOFF.md                 состояние релиза и следующие шаги
tools/                     генератор иконок и smoke-тесты
tests/shared.test.mjs      Node-тесты общих функций расширения
```

## Как работает загрузка

1. Popup получает URL активной вкладки, отправляет `probe` в service worker и показывает найденные качества.
2. Service worker подключается к native messaging host `com.videodnl.host` и передаёт команду `probe` или `download`.
3. `helper/native_host.py` запускает `yt-dlp` как библиотеку. В установленной версии используется встроенный Python и bundled `yt-dlp`/`ffmpeg`/Node.js; в dev-режиме — `helper/.venv` и системные зависимости.
4. Видео и аудио скачиваются отдельно, `ffmpeg` склеивает их в MP4 (или MKV), аудио извлекается в MP3/M4A.
5. Host отправляет события `progress`, `done`, `cancelled` или `error`; service worker обновляет состояние и историю.

При сетевой ошибке helper делает до трёх попыток с повторным извлечением ссылки. Частично скачанный `.part` при ошибке сохраняется, поэтому повторная загрузка продолжается с того же места; при отмене `.part` удаляется. Для снижения троттлинга включены `http_chunk_size` 10 МБ и `throttledratelimit` 100 КБ/с.

YouTube привязывает URL `googlevideo.com` к IP. Если используется Clash/VPN и узел меняется во время загрузки, сервер отвечает `403 Forbidden`; для стабильной загрузки нужен закреплённый узел или прямое правило для `youtube.com`/`googlevideo.com`.

Native messaging host запускается браузером по требованию и живёт, пока открыт порт. Открытый порт удерживает MV3 service worker от завершения (Chrome 105+). При закрытии браузера активная загрузка прерывается.

## Фиксированный ID расширения

ID `mbpgngcedlmeedobnkgeonndhelbjknp` задаётся полем `key` в `extension/manifest.json` и продублирован в `extension/extension-id.txt`. Установщик читает файл ID и записывает его в `allowed_origins` native-манифеста.

Если ключ меняется:

1. Сгенерируйте новую пару `node tools/gen-extension-key.mjs` (приватный ключ сохраняется вне репозитория, в закрытом локальном backup владельца).
2. Обновите `key` в `manifest.json` и ID в `extension/extension-id.txt`.
3. Повторно запустите `install-helper.ps1`.
4. Перезагрузите расширение в браузере.

## Протокол native messaging

Каждое сообщение — 4 байта длины little-endian и UTF-8 JSON. Ответы на запросы содержат `requestId`.

Запросы расширения:

| Тип | Назначение |
| --- | --- |
| `ping` | версии helper, yt-dlp, ffmpeg, Node.js, пути |
| `probe` | метаданные видео/плейлиста и доступные качества |
| `download` | начать загрузку; сразу возвращает `accepted` |
| `cancel` | отменить задание по `id` |
| `status` | список активных заданий |
| `open_folder` | открыть папку загрузок |
| `update_ytdlp` | обновить `yt-dlp` через pip в `%LOCALAPPDATA%\Video-DNL\vendor` |

События host:

- `progress` — `stage` (`downloading`, `merging`, `extracting`, `processing`), процент, скорость, ETA, байты, имя файла;
- `done` — список итоговых файлов;
- `cancelled` — задание отменено, временные `.part` удалены;
- `error` — понятное сообщение об ошибке.

Ограничение Chrome на сообщение от host — 1 МБ. Helper обрезает слишком большие ответы и не отправляет в stdout ничего, кроме протокола: логи идут в `%LOCALAPPDATA%\Video-DNL\helper.log`, а `sys.stdout` перенаправляется в stderr.

Одновременно helper выполняет одно задание. Это упрощает очистку `.part` и не перегружает диск/сеть.

## Хранение состояния

`chrome.storage.local`:

- `settings` — нормализованные настройки;
- `history` — последние 50 записей;
- `activeJob` — текущее или последнее задание (при старте service worker незавершённое помечается ошибкой).

Пути helper:

- лог: `%LOCALAPPDATA%\Video-DNL\helper.log` (ротация 1,5 МБ × 3);
- кэш yt-dlp: `%LOCALAPPDATA%\Video-DNL\cache`;
- загрузки по умолчанию: системная папка Downloads + `Video-DNL` (через Known Folder API, а не жёстко `%USERPROFILE%\Downloads`).

## GUI-установщик и автономный helper

Обычная поставка — Inno Setup установщик с автономным helper. Системные Python, Node.js и `ffmpeg` не требуются.

- `Build_Tools/payload.json` фиксирует версию/URL/SHA-256 Python embeddable, пакеты и предпочтительные пути `ffmpeg`/`node`.
- `Build_Tools/build_payload.ps1` скачивает Python 3.12.10 embeddable, проверяет SHA-256, ставит в него `pip` и `yt-dlp[default]`, копирует `ffmpeg.exe` и `node.exe`, расширение, helper и документацию в `Build_Tools/payload`.
- `Build_Tools/build_installer.ps1` запускает `ISCC.exe` из Inno Setup 6 (путь задаётся параметром `-ISCC` или переменной `INNO_SETUP_ISCC`, иначе берётся стандартный путь установки) и создаёт `dist\Video-DNL-Setup-<version>.exe`.
- `Build_Tools/installer/Video-DNL.iss` — русский мастер, выбор папки, `D:\Apps`/`C:\Apps` по умолчанию, регистрация host, uninstaller, открытие `chrome://extensions` и папки расширения.
- `register-host.ps1` пишет `native-manifest.json` с абсолютным путём к `helper\run-helper.cmd` и ключи HKCU для Chrome/Яндекс Браузера. При удалении проверяет, что ключ указывает на этот manifest, и не трогает чужую установку.
- `stop-helper.ps1` перед обновлением останавливает только процессы, чей executable находится внутри папки установки.
- `run-helper.cmd` сначала запускает `helper\python\python.exe`, затем dev-окружение `helper\.venv`.
- `resolve_ffmpeg` и `resolve_js_runtime` сначала ищут `helper\bin\ffmpeg.exe` и `helper\bin\node.exe`, затем систему.
- `update_ytdlp` ставит обновление в `%LOCALAPPDATA%\Video-DNL\vendor` через встроенный pip; при старте helper добавляет эту папку в `sys.path`. Системный Python не нужен.

Сборка:

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File .\Build_Tools\build_payload.ps1 -Force
pwsh -NoProfile -ExecutionPolicy Bypass -File .\Build_Tools\build_installer.ps1 -Version 0.2.4 -SkipPayload
```

## Установка и запуск

Обычная установка:

```text
Video-DNL-Setup-0.2.4.exe → выбрать папку → chrome://extensions → Load unpacked
```

Установщик регистрирует helper в HKCU и открывает страницы. Расширение всё равно загружается вручную: Chrome не разрешает молчаливую установку unpacked-расширения.

Dev-режим:

```powershell
pwsh -ExecutionPolicy Bypass -File .\install-helper.ps1
```

`install-helper.ps1` идемпотентен: создаёт `.venv` при отсутствии, обновляет зависимости, пишет `helper/native-manifest.json` и ключи реестра HKCU для Chrome и Яндекс Браузера. Параметр `-Force` пересоздаёт venv, `-Uninstall` удаляет регистрацию.

Запуск расширения в dev-режиме:

```text
Video-DNL-run.cmd          Chrome
Video-DNL-run.cmd yandex   Яндекс Браузер
```

CMD открывает `chrome://extensions` и папку `extension`; расширение загружается через «Загрузить распакованное».

## Тесты

Python:

```powershell
.\helper\.venv\Scripts\python.exe -m pytest -q
```

Покрыты протокол, валидация URL, выбор форматов, группировка качеств и безопасные сообщения об ошибках.

JavaScript:

```powershell
npm test
```

Покрыты нормализация настроек, форматирование, плейлисты и построение списка качеств.

Native messaging без браузера:

```powershell
.\helper\.venv\Scripts\python.exe tools\native-smoke.py "https://www.youtube.com/watch?v=iSWktyygXDQ"
.\helper\.venv\Scripts\python.exe tools\native-download-test.py "https://www.youtube.com/watch?v=iSWktyygXDQ" 1080
```

`native-download-test.py` проверяет наличие видеопотока и аудиопотока через `ffprobe`.

Браузерные smoke-тесты:

1. Запустите Chrome с отдельным профилем и remote debugging:
   `chrome.exe --user-data-dir="%TEMP%\opencode\video-dnl-chrome-profile" --remote-debugging-port=9230`
2. Загрузите расширение через CDP:
   `node tools/cdp-load-extension.mjs 9230 "<repo>\extension"`
3. Проверьте popup и загрузку:
   `node tools/popup-tab-smoke.mjs 9230 "https://www.youtube.com/watch?v=iSWktyygXDQ"`
   Режимы: `audio` — MP3, `cancel` — отмена без `.part`.
4. Проверьте реальный клик по иконке (activeTab):
   `node tools/action-popup-smoke.mjs 9231 "https://www.youtube.com/watch?v=iSWktyygXDQ"`
   Скрипт загружает расширение, открывает вкладку YouTube и вызывает `Extensions.triggerAction`; проверяется, что popup сам определяет активную вкладку.
5. Проверьте настройки:
   `node tools/options-smoke.mjs 9230`

Chrome 159 блокирует `--load-extension` для обычной сборки, поэтому для теста используется CDP-команда `Extensions.loadUnpacked`. В Яндекс Браузере `--load-extension` работает; можно запускать те же проверки на порту 9229.

Smoke-скрипты используют временный профиль и тестовую папку `%TEMP%\opencode`. После проверки браузерные процессы и временные файлы нужно удалить.

Проверка установщика:

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File .\Build_Tools\build_payload.ps1 -Force
pwsh -NoProfile -ExecutionPolicy Bypass -File .\Build_Tools\build_installer.ps1 -Version 0.2.4 -SkipPayload
$testDir = Join-Path $env:TEMP "Video-DNL-installer-test"
Start-Process -Wait -FilePath ".\dist\Video-DNL-Setup-0.2.4.exe" -ArgumentList "/VERYSILENT","/SUPPRESSMSGBOXES","/NORESTART","/DIR=$testDir"
& "$testDir\helper\python\python.exe" "$testDir\helper\native_host.py" --selftest
Start-Process -Wait -FilePath "$testDir\unins000.exe" -ArgumentList "/VERYSILENT","/SUPPRESSMSGBOXES","/NORESTART"
```

Silent install пишет те же ключи HKCU, что и dev-регистрация. После проверки восстановите dev-регистрацию через `install-helper.ps1`. Установщик и uninstaller не запускают приложение автоматически; проверка запускает только `--selftest`.

## Безопасность и ограничения

- Host принимает только `http/https`; `file://`, `javascript:` и другие схемы отклоняются.
- `allowed_origins` ограничивает доступ к host одним ID расширения.
- Установщик пишет только HKCU (текущий пользователь) и не требует администратора; `stop-helper.ps1` останавливает только процессы внутри папки установки.
- `formatId` проверяется регулярным выражением; shell-команды не используются.
- DRM-сервисы не поддерживаются.
- Cookies браузера не передаются, поэтому видео с обязательным входом в аккаунт или подтверждением возраста могут быть недоступны.
- Логи содержат URL и служебные сообщения yt-dlp; не публикуйте их без проверки.
- YouTube может менять API. Обновление `yt-dlp` — основной способ восстановления.
- Плейлист скачивается целиком до лимита; выбор качества применяется ко всем записям.
- В v1 нет выбора субтитров, обложек и отдельных форматов по `format_id` (поле протокола есть, UI его пока не использует).

## Релиз и восстановление

- Режим: `public + private`; публичный репозиторий — `https://github.com/Frommer-droid/Video-DNL`, полная recovery-копия — отдельный закрытый репозиторий владельца.
- Версия хранится в `VERSION`, `extension/manifest.json`, `package.json` и `helper/native_host.py`.
- Релизный тег — `vX.Y.Z`; на том же commit ставится следующий числовой tag. Числовые tags нужны для локального отката и остаются только в закрытой истории.
- `RELEASE_NOTES.md` содержит историю версий; новые записи добавлять сверху.
- `BUILD.md` описывает payload, установщик, тесты и clean-clone проверку.
- `RECOVERY.md` описывает восстановление после потери диска.
- `Build_Tools/recovery.json` — machine-readable карта recovery-источника; не входит в публичный export.
- `Build_Tools/payload.json` фиксирует Python embeddable URL/SHA-256 и состав payload; `Build_Tools/build_installer.ps1` собирает `Video-DNL-Setup-<version>.exe`.
- После clean-clone проверки `Build_Tools/make_release_manifest.py` создаёт `release-manifest.json` с тегом, commit, версиями инструментов, SHA-256 tracked-файлов и SHA-256 установщика. Манифест коммитится отдельным metadata-commit после релизного тега и не входит в публичный export.
- Приватный ключ расширения хранится только в закрытом локальном backup вне Git; в репозиторий и публичный export он не попадает.
- Установщик — текущий build-артефакт; сайта нет. Финальный шаг полного релиза копирует установщик в согласованную папку распространения и публичный GitHub Release.

## Диагностика

- Проверить регистрацию: `reg query HKCU\Software\Google\Chrome\NativeMessagingHosts\com.videodnl.host /ve` и аналогичный ключ Яндекс Браузера.
- Установленная версия: `<папка установки>\native-manifest.json`; `path` должен указывать на `<папка установки>\helper\run-helper.cmd`.
- Dev-версия: `helper\native-manifest.json`; `path` должен указывать на `helper\run-helper.cmd`.
- Проверить встроенный helper: `<папка установки>\helper\python\python.exe <папка установки>\helper\native_host.py --selftest`.
- Ошибка `Access to the specified native messaging host is forbidden` — не совпал ID в `allowed_origins`.
- Ошибка `Specified native messaging host not found` — не создан ключ реестра или установщик запускался под другим пользователем.
- Нет звука — проверьте bundled `helper\bin\ffmpeg.exe` и путь к `ffmpeg` в настройках.
- YouTube-ошибки — обновите `yt-dlp` и проверьте, что bundled `helper\bin\node.exe` на месте.
