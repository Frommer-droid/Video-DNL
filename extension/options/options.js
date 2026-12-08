import { DEFAULT_SETTINGS, normalizeSettings } from "../shared.js";

const $ = (id) => document.getElementById(id);

const fields = {
  outputDir: $("outputDir"),
  ffmpegPath: $("ffmpegPath"),
  defaultMode: $("defaultMode"),
  defaultQuality: $("defaultQuality"),
  audioFormat: $("audioFormat"),
  mergeFormat: $("mergeFormat"),
  playlistLimit: $("playlistLimit"),
  notifyOnDone: $("notifyOnDone"),
};

const ui = {
  version: $("version"),
  helperDot: $("helperDot"),
  helperStatusText: $("helperStatusText"),
  helperVersion: $("helperVersion"),
  ytdlpVersion: $("ytdlpVersion"),
  ffmpegVersion: $("ffmpegVersion"),
  jsRuntime: $("jsRuntime"),
  checkHelper: $("checkHelper"),
  updateYtdlp: $("updateYtdlp"),
  updateStatus: $("updateStatus"),
  installBox: $("installBox"),
  installText: $("installText"),
  installCommand: $("installCommand"),
  copyCommand: $("copyCommand"),
  save: $("save"),
  reset: $("reset"),
  saveStatus: $("saveStatus"),
  clearHistory: $("clearHistory"),
  historyCount: $("historyCount"),
  openFolder: $("openFolder"),
};

let appState = null;
let savedStatusTimer = null;

async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response || response.ok !== true) {
    throw new Error(response?.error || "Расширение не ответило.");
  }
  return response;
}

function fillForm(settings) {
  fields.outputDir.value = settings.outputDir || "";
  fields.ffmpegPath.value = settings.ffmpegPath || "";
  fields.defaultMode.value = settings.defaultMode;
  fields.defaultQuality.value = settings.defaultQuality;
  fields.audioFormat.value = settings.audioFormat;
  fields.mergeFormat.value = settings.mergeFormat;
  fields.playlistLimit.value = String(settings.playlistLimit);
  fields.notifyOnDone.checked = settings.notifyOnDone;
}

function readForm() {
  return normalizeSettings({
    outputDir: fields.outputDir.value,
    ffmpegPath: fields.ffmpegPath.value,
    defaultMode: fields.defaultMode.value,
    defaultQuality: fields.defaultQuality.value,
    audioFormat: fields.audioFormat.value,
    mergeFormat: fields.mergeFormat.value,
    playlistLimit: fields.playlistLimit.value,
    notifyOnDone: fields.notifyOnDone.checked,
  });
}

function buildInstallCommand(helper) {
  if (helper?.installerPath) {
    return `pwsh -ExecutionPolicy Bypass -File "${helper.installerPath}"`;
  }
  return 'pwsh -ExecutionPolicy Bypass -File "<папка проекта>\\install-helper.ps1"';
}

function renderHelper() {
  const helper = appState?.helper || {};
  const status = helper.status || "unknown";

  ui.helperDot.classList.remove("is-ready", "is-missing");
  if (status === "ready") {
    ui.helperDot.classList.add("is-ready");
    ui.helperStatusText.textContent = "Помощник готов";
  } else if (status === "checking") {
    ui.helperStatusText.textContent = "Проверка…";
  } else if (status === "missing") {
    ui.helperDot.classList.add("is-missing");
    ui.helperStatusText.textContent = "Помощник не установлен";
  } else {
    ui.helperStatusText.textContent = "Не проверен";
  }

  ui.helperVersion.textContent = helper.version || "—";
  ui.ytdlpVersion.textContent = helper.ytdlpVersion || "—";
  ui.ffmpegVersion.textContent = helper.ffmpegVersion || "не найден";
  ui.ffmpegVersion.title = helper.ffmpegPath || "";
  const jsRuntime = helper.jsRuntime;
  ui.jsRuntime.textContent = jsRuntime?.name
    ? `${jsRuntime.name}${jsRuntime.path ? ` · ${jsRuntime.path}` : ""}`
    : "не найден";
  ui.jsRuntime.title = jsRuntime?.path || "";

  const ready = status === "ready";
  ui.updateYtdlp.disabled = !ready;
  ui.openFolder.disabled = !ready;
  ui.installBox.hidden = ready;
  if (!ready) {
    ui.installText.textContent = helper.error || "Помощник не установлен.";
    ui.installCommand.textContent = buildInstallCommand(helper);
  }
}

function setInlineStatus(element, text, kind = "") {
  if (!element) return;
  element.textContent = text;
  element.classList.toggle("is-error", kind === "error");
  element.classList.toggle("is-success", kind === "success");
}

async function load() {
  ui.version.textContent = `v${chrome.runtime.getManifest().version}`;
  const stored = await chrome.storage.local.get("settings");
  fillForm(normalizeSettings(stored.settings));

  try {
    const response = await send({ type: "getState" });
    appState = response.state;
    updateHistoryCount();
    renderHelper();
    if (appState.helper.status === "unknown" || appState.helper.status === "checking") {
      await checkHelper();
    }
  } catch (error) {
    appState = { helper: { status: "missing", error: error.message }, history: [] };
    renderHelper();
  }
}

function updateHistoryCount() {
  const count = appState?.history?.length || 0;
  ui.historyCount.textContent = count
    ? `Загрузок в истории: ${count}`
    : "История пуста.";
}

async function checkHelper() {
  ui.checkHelper.disabled = true;
  ui.checkHelper.textContent = "Проверка…";
  try {
    const response = await send({ type: "checkHelper" });
    appState = { ...appState, helper: response.helper };
    renderHelper();
  } catch (error) {
    appState = {
      ...appState,
      helper: { ...appState?.helper, status: "missing", error: error?.message || "Помощник недоступен." },
    };
    renderHelper();
  } finally {
    ui.checkHelper.disabled = false;
    ui.checkHelper.textContent = "Проверить";
  }
}

async function saveSettings() {
  ui.save.disabled = true;
  try {
    const settings = readForm();
    await chrome.storage.local.set({ settings });
    fillForm(settings);
    setInlineStatus(ui.saveStatus, "Сохранено", "success");
    clearTimeout(savedStatusTimer);
    savedStatusTimer = setTimeout(() => setInlineStatus(ui.saveStatus, ""), 2500);
  } catch (error) {
    setInlineStatus(ui.saveStatus, error?.message || "Не удалось сохранить настройки.", "error");
  } finally {
    ui.save.disabled = false;
  }
}

async function resetSettings() {
  fillForm({ ...DEFAULT_SETTINGS });
  await saveSettings();
}

async function updateYtdlp() {
  ui.updateYtdlp.disabled = true;
  const initial = ui.updateYtdlp.textContent;
  ui.updateYtdlp.textContent = "Обновление…";
  setInlineStatus(ui.updateStatus, "Обновляем yt-dlp…");
  try {
    const response = await send({ type: "updateYtdlp" });
    const version = response?.result?.version ? ` ${response.result.version}` : "";
    setInlineStatus(ui.updateStatus, `yt-dlp обновлён${version}`, "success");
    await checkHelper();
  } catch (error) {
    setInlineStatus(ui.updateStatus, error?.message || "Не удалось обновить yt-dlp.", "error");
  } finally {
    ui.updateYtdlp.disabled = false;
    ui.updateYtdlp.textContent = initial;
  }
}

async function clearHistory() {
  ui.clearHistory.disabled = true;
  try {
    await send({ type: "clearHistory" });
    if (appState) appState.history = [];
    updateHistoryCount();
  } catch (error) {
    setInlineStatus(ui.updateStatus, error?.message || "Не удалось очистить историю.", "error");
  } finally {
    ui.clearHistory.disabled = false;
  }
}

async function openFolder() {
  try {
    await send({ type: "openFolder" });
  } catch (error) {
    setInlineStatus(ui.updateStatus, error?.message || "Не удалось открыть папку.", "error");
  }
}

async function copyInstallCommand() {
  const text = ui.installCommand.textContent || "";
  try {
    await navigator.clipboard.writeText(text);
    ui.copyCommand.textContent = "Скопировано";
    setTimeout(() => {
      ui.copyCommand.textContent = "Копировать";
    }, 1500);
  } catch {
    ui.copyCommand.textContent = "Не удалось";
  }
}

ui.save.addEventListener("click", saveSettings);
ui.reset.addEventListener("click", resetSettings);
ui.checkHelper.addEventListener("click", checkHelper);
ui.updateYtdlp.addEventListener("click", updateYtdlp);
ui.clearHistory.addEventListener("click", clearHistory);
ui.openFolder.addEventListener("click", openFolder);
ui.copyCommand.addEventListener("click", copyInstallCommand);

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "state" && message.state) {
    appState = message.state;
    updateHistoryCount();
    renderHelper();
  }
});

load().catch((error) => {
  setInlineStatus(ui.saveStatus, error?.message || "Не удалось загрузить настройки.", "error");
});
