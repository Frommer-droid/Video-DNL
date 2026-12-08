# Сборка и проверка Video-DNL

## Тип поставки

Video-DNL — Chromium-расширение Manifest V3 и локальный helper. Для обычного пользователя поставляется GUI-установщик Inno Setup с автономным helper:

- встроенный Python 3.12.10;
- `yt-dlp[default]`;
- `ffmpeg` 8.1 essentials;
- Node.js 24.15;
- расширение и helper.

На компьютере пользователя **не нужны** системные Python, Node.js и `ffmpeg`. Нужны только Windows x64 и браузер Chrome/Яндекс.

Версия хранится в:

- `VERSION`;
- `extension/manifest.json` — `version`;
- `package.json` — `version`;
- `helper/native_host.py` — `HELPER_VERSION`.

## Требования к машине сборки

- Windows 10/11 x64.
- Python 3.12 для сборки payload и тестов.
- Node.js 24 для тестов и вложения `node.exe`.
- `ffmpeg` в `C:\ffmpeg\bin` или в `PATH`.
- Inno Setup 6: `ISCC.exe`. Путь задаётся параметром `-ISCC` или переменной `INNO_SETUP_ISCC`; иначе используется стандартный путь установки.

## Сборка установщика

Payload собирается в `Build_Tools\payload` (не коммитится):

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File .\Build_Tools\build_payload.ps1 -Force
```

Скрипт:

1. Скачивает Python embeddable 3.12.10 и проверяет SHA-256 из `Build_Tools/payload.json`.
2. Устанавливает в него `pip` и `yt-dlp[default]`.
3. Копирует `ffmpeg.exe` и `node.exe` в `helper\bin`.
4. Копирует `extension`, helper, документацию и скрипты регистрации.

Установщик:

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File .\Build_Tools\build_installer.ps1 -Version 0.2.4
```

Результат:

```text
dist\Video-DNL-Setup-0.2.4.exe
```

Установщик копирует helper в выбранную папку, регистрирует native messaging host в HKCU для Chrome и Яндекс Браузера и открывает `chrome://extensions` и папку расширения.

## Установка из установщика

1. Запустить `Video-DNL-Setup-0.2.4.exe`.
2. Выбрать папку, например `D:\Apps\Video-DNL`.
3. Дождаться регистрации помощника.
4. Открыть `chrome://extensions` → «Режим разработчика» → «Загрузить распакованное» → `<папка установки>\extension`.

## Разработка без установщика

```powershell
python -m venv helper\.venv
.\helper\.venv\Scripts\python.exe -m pip install --upgrade pip
.\helper\.venv\Scripts\python.exe -m pip install -r helper\requirements.txt
.\helper\.venv\Scripts\python.exe -m pip install -r helper\requirements-dev.txt
```

Проверки:

```powershell
.\helper\.venv\Scripts\python.exe -m pytest -q
npm test
.\helper\.venv\Scripts\python.exe helper\native_host.py --selftest
```

Проверка манифеста расширения:

```powershell
Get-Content extension\manifest.json -Raw | ConvertFrom-Json | Out-Null
Get-Content extension\extension-id.txt -Raw
```

Проверка скачивания без браузера:

```powershell
.\helper\.venv\Scripts\python.exe tools\native-smoke.py "https://www.youtube.com/watch?v=iSWktyygXDQ"
.\helper\.venv\Scripts\python.exe tools\native-download-test.py "https://www.youtube.com/watch?v=iSWktyygXDQ" 1080
```

Dev-установка помощника:

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File .\install-helper.ps1
```

Скрипт создаёт `helper\.venv`, ставит `yt-dlp[default]`, записывает `helper\native-manifest.json` и регистрирует host в HKCU.

## Структура установки

```text
D:\Apps\Video-DNL\
  extension\
  helper\
    native_host.py
    run-helper.cmd
    python\              ← встроенный Python
    bin\
      ffmpeg.exe
      node.exe
  register-host.ps1
  open-browser.cmd
  VERSION
  README.md
```

`helper\run-helper.cmd` сначала ищет `helper\python\python.exe`, затем dev-окружение `helper\.venv\Scripts\python.exe`.

## Clean-clone проверка восстановления

Релизная проверка выполняется из чистого клона публичного репозитория на теге `v0.2.4`:

```powershell
$workspace = Join-Path $env:TEMP "Video-DNL-release-build-0.2.4"
git clone https://github.com/Frommer-droid/Video-DNL.git $workspace
Set-Location $workspace
git checkout v0.2.4

python -m venv helper\.venv
.\helper\.venv\Scripts\python.exe -m pip install -r helper\requirements.txt
.\helper\.venv\Scripts\python.exe -m pip install -r helper\requirements-dev.txt
.\helper\.venv\Scripts\python.exe -m pytest -q
npm test
.\helper\.venv\Scripts\python.exe helper\native_host.py --selftest

pwsh -NoProfile -ExecutionPolicy Bypass -File .\Build_Tools\build_payload.ps1 -Force
pwsh -NoProfile -ExecutionPolicy Bypass -File .\Build_Tools\build_installer.ps1 -Version 0.2.4 -SkipPayload
```

В clean-clone не запускайте `install-helper.ps1`, если не хотите перерегистрировать помощник на путь клона. Для проверки достаточно `--selftest`, тестов и native smoke.

## Release manifest

`release-manifest.json` создаётся после clean-clone проверки и сборки установщика:

```powershell
.\helper\.venv\Scripts\python.exe Build_Tools\make_release_manifest.py `
  --version 0.2.4 `
  --tag v0.2.4 `
  --commit (git rev-parse v0.2.4) `
  --mode "public + private" `
  --public-repository https://github.com/Frommer-droid/Video-DNL `
  --pytest "32 passed" `
  --node "9 passed" `
  --clean-clone "passed" `
  --installer "dist\Video-DNL-Setup-0.2.4.exe" `
  --output release-manifest.json
```

Манифест содержит хеши всех tracked-файлов, установщик (размер и SHA-256), версии инструментов и результаты проверок. Хеши tracked-файлов считаются по Git blob (`git cat-file blob <commit>:<path>`), поэтому не зависят от CRLF/LF. Сам `release-manifest.json` коммитится metadata-commit после тега `v0.2.4` и не входит в публичный export.

## Ограничения сборки

- Portable-архивы не создаются без отдельной просьбы.
- Установщик не устанавливает расширение молча: Chrome требует ручное «Загрузить распакованное».
- `Build_Tools\payload` — пересоздаваемый build-каталог, в Git не входит.
- `helper\.venv`, `.pytest_cache`, `__pycache__` и `node_modules` пересоздаются.
- `helper\native-manifest.json` генерируется dev-установщиком и не входит в Git.



