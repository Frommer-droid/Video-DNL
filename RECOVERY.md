# Восстановление Video-DNL

Проект публикуется в публичном GitHub-репозитории, а полная recovery-копия без
секретов хранится в отдельном закрытом репозитории владельца.

- Публичный репозиторий: `https://github.com/Frommer-droid/Video-DNL`
- Релизный тег: `v0.2.4`
- Версия: `0.2.4`
- ID расширения: `mbpgngcedlmeedobnkgeonndhelbjknp`
- Установщик: `Video-DNL-Setup-0.2.4.exe`

## Что восстанавливается из Git

- исходники расширения `extension/`;
- Python-помощник `helper/`;
- установщик: `Build_Tools/payload.json`, `Build_Tools/build_payload.ps1`, `Build_Tools/build_installer.ps1`, `Build_Tools/installer/`;
- тесты `helper/tests/`, `tests/`;
- отладочные инструменты `tools/`;
- документация `README.md`, `README.en.md`, `DEVELOPER.md`, `BUILD.md`, `RELEASE_NOTES.md`.

## Что не входит в Git

- `Build_Tools/payload` — пересоздаётся из Python embeddable, `yt-dlp`, `ffmpeg` и Node.js;
- `helper/.venv` — только для dev-режима;
- `helper/native-manifest.json` — генерируется установщиком;
- `__pycache__`, `.pytest_cache`, `node_modules` — пересоздаваемые кеши;
- настройки расширения — хранятся в профиле Chrome/Яндекс Браузера;
- приватный ключ расширения — хранится только локально у владельца вне Git. Он
  нужен для упаковки `.crx` с тем же ID; для установщика и распакованного
  расширения не требуется;
- `release-manifest.json` — служебный recovery-манифест, не входит в публичный export.

Секретов в репозитории нет.

## Быстрое восстановление через установщик

1. Скачать `Video-DNL-Setup-0.2.4.exe` из раздела Releases публичного репозитория
   или из согласованной папки распространения.
2. Запустить установщик и выбрать папку, например `D:\Apps\Video-DNL`.
3. Установщик поставит автономный helper со встроенным Python, `yt-dlp`, `ffmpeg`
   и Node.js и зарегистрирует native messaging host. При обновлении он сохраняет
   прежний зарегистрированный путь установки.
4. Открыть `chrome://extensions` → «Режим разработчика» → «Загрузить распакованное»
   → `<папка установки>\extension`.

Системные Python, Node.js и `ffmpeg` для этого не нужны.

## Восстановление из исходников

1. Установить Python 3.12, Node.js 24 и `ffmpeg` на машине сборки.
2. Клонировать репозиторий и перейти на тег:

   ```powershell
   git clone https://github.com/Frommer-droid/Video-DNL.git Video-DNL
   Set-Location Video-DNL
   git checkout v0.2.4
   ```

3. Собрать установщик:

   ```powershell
   pwsh -NoProfile -ExecutionPolicy Bypass -File .\Build_Tools\build_payload.ps1 -Force
   pwsh -NoProfile -ExecutionPolicy Bypass -File .\Build_Tools\build_installer.ps1 -Version 0.2.4 -SkipPayload
   ```

4. Проверить `dist\Video-DNL-Setup-0.2.4.exe` и установить его.

Либо dev-режим без установщика:

```powershell
python -m venv helper\.venv
.\helper\.venv\Scripts\python.exe -m pip install -r helper\requirements.txt
.\helper\.venv\Scripts\python.exe -m pip install -r helper\requirements-dev.txt
.\helper\.venv\Scripts\python.exe -m pytest -q
npm test
.\helper\.venv\Scripts\python.exe helper\native_host.py --selftest
pwsh -NoProfile -ExecutionPolicy Bypass -File .\install-helper.ps1
```

## Проверка целостности

Размер и SHA-256 установщика публикуются в описании GitHub Release. Для
tracked-файлов служебный `release-manifest.json` в закрытой recovery-копии
хранит хеши по Git blob, поэтому они не зависят от CRLF/LF.

Проверить файл из тега:

```powershell
git cat-file blob v0.2.4:extension/manifest.json | .\helper\.venv\Scripts\python.exe -c "import sys,hashlib; print(hashlib.sha256(sys.stdin.buffer.read()).hexdigest())"
```

Проверить установщик:

```powershell
Get-FileHash .\dist\Video-DNL-Setup-0.2.4.exe -Algorithm SHA256
```

## Если потерян доступ к GitHub

Публичная копия исходников остаётся в GitHub Releases и любых локальных клонах.
Полная recovery-копия хранится в закрытом репозитории владельца. Независимую
копию приватного ключа нужно хранить отдельно от рабочего диска: при потере
обоих источников восстановить тот же ID расширения и подписанный `.crx`
невозможно.

## Ограничения

- Установщик рассчитан на Windows x64.
- Chrome и Яндекс Браузер требуют ручную загрузку unpacked-расширения.
- Связанного сайта нет.
- `ffmpeg`/Node.js входят в установщик, но системный `ffmpeg` можно указать в настройках расширения.
- `yt-dlp` обновляется в `%LOCALAPPDATA%\Video-DNL\vendor`; это не требует системного Python.
