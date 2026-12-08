import {
  DEFAULT_SETTINGS,
  HOST_NAME,
  isActiveStatus,
  isHttpUrl,
  normalizeSettings,
  trimText,
} from "./shared.js";

const SETTINGS_KEY = "settings";
const HISTORY_KEY = "history";
const ACTIVE_JOB_KEY = "activeJob";
const HISTORY_LIMIT = 50;
const NATIVE_IDLE_MS = 30_000;

let nativePort = null;
let nativeIdleTimer = null;
let nativeClosing = false;
let pendingRequests = new Map();
let progressTimer = null;
let state = {
  helper: {
    status: "unknown",
    version: null,
    ytdlpVersion: null,
    ffmpegVersion: null,
    ffmpegPath: null,
    jsRuntime: null,
    installPath: null,
    error: null,
  },
  settings: { ...DEFAULT_SETTINGS },
  job: null,
  history: [],
  ready: false,
};

function publicState() {
  return {
    helper: { ...state.helper },
    settings: { ...state.settings },
    job: state.job
      ? { ...state.job, files: Array.isArray(state.job.files) ? [...state.job.files] : [] }
      : null,
    history: state.history.map((entry) => ({ ...entry })),
    ready: state.ready,
  };
}

function broadcast() {
  const message = { type: "state", state: publicState() };
  try {
    chrome.runtime.sendMessage(message).catch(() => {});
  } catch {
    // Popup is closed; nothing to deliver.
  }
}

function scheduleBroadcast() {
  if (progressTimer) return;
  progressTimer = setTimeout(() => {
    progressTimer = null;
    broadcast();
  }, 250);
}

async function init() {
  try {
    const stored = await chrome.storage.local.get([SETTINGS_KEY, HISTORY_KEY, ACTIVE_JOB_KEY]);
    state.settings = normalizeSettings(stored[SETTINGS_KEY]);
    state.history = Array.isArray(stored[HISTORY_KEY])
      ? stored[HISTORY_KEY].slice(0, HISTORY_LIMIT)
      : [];

    const active = stored[ACTIVE_JOB_KEY];
    if (active && isActiveStatus(active.status)) {
      state.job = {
        ...active,
        status: "error",
        stage: "error",
        error: "Загрузка прервана: браузер или помощник был закрыт.",
        finishedAt: Date.now(),
      };
      await addHistory(state.job);
      await persistJob();
    } else if (active && (active.status === "done" || active.status === "error" || active.status === "cancelled")) {
      state.job = null;
      await chrome.storage.local.remove(ACTIVE_JOB_KEY);
    } else {
      state.job = active || null;
    }

    state.ready = true;
    broadcast();
    pingHelper({ silent: true }).catch(() => {});
  } catch (error) {
    console.error("Video-DNL init failed", error);
    state.ready = true;
    broadcast();
  }
}

function friendlyHelperError(error) {
  const message = String(error?.message || error || "");
  if (/native messaging host.*not found|Specified native messaging host not found/i.test(message)) {
    return "Помощник не установлен. Запустите install-helper.ps1 и перезагрузите расширение.";
  }
  if (/Access to the specified native messaging host is forbidden/i.test(message)) {
    return "Помощник зарегистрирован для другого ID расширения. Перезапустите install-helper.ps1.";
  }
  if (/timeout|таймаут/i.test(message)) {
    return "Помощник не отвечает. Проверьте установку и повторите попытку.";
  }
  if (/disconnected port|Native host has exited|Соединение с помощником закрыто/i.test(message)) {
    return "Помощник неожиданно завершился. Проверьте helper.log.";
  }
  return message || "Помощник недоступен.";
}

function makeRequestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function ensurePort() {
  if (nativePort) return nativePort;
  nativeClosing = false;
  nativePort = chrome.runtime.connectNative(HOST_NAME);
  nativePort.onMessage.addListener(onNativeMessage);
  nativePort.onDisconnect.addListener(onNativeDisconnect);
  resetIdleTimer();
  return nativePort;
}

function onNativeDisconnect() {
  const lastError = chrome.runtime.lastError;
  const message = lastError?.message || "Соединение с помощником закрыто.";
  const wasClosing = nativeClosing;
  nativeClosing = false;
  nativePort = null;
  clearIdleTimer();

  for (const entry of pendingRequests.values()) {
    clearTimeout(entry.timer);
    entry.reject(new Error(message));
  }
  pendingRequests.clear();

  if (wasClosing) return;

  if (state.job && isActiveStatus(state.job.status)) {
    const failed = {
      ...state.job,
      status: "error",
      stage: "error",
      error: `Соединение прервано: ${friendlyHelperError({ message })}`,
      finishedAt: Date.now(),
    };
    state.job = failed;
    addHistory(failed)
      .then(() => persistJob())
      .catch((error) => console.error("Video-DNL history update failed", error));
    broadcast();
  }

  if (state.helper.status === "ready" || state.helper.status === "checking") {
    state.helper = {
      ...state.helper,
      status: "missing",
      error: friendlyHelperError({ message }),
    };
    broadcast();
  }
}

function sendNative(message, timeoutMs = 30_000) {
  const requestId = makeRequestId();
  const payload = { ...message, requestId };
  return new Promise((resolve, reject) => {
    let port;
    try {
      port = ensurePort();
    } catch (error) {
      reject(error);
      return;
    }

    const timer = setTimeout(() => {
      pendingRequests.delete(requestId);
      reject(new Error("Таймаут ответа помощника."));
    }, timeoutMs);

    pendingRequests.set(requestId, { resolve, reject, timer });

    try {
      port.postMessage(payload);
    } catch (error) {
      clearTimeout(timer);
      pendingRequests.delete(requestId);
      reject(error);
    }
    resetIdleTimer();
  });
}

function onNativeMessage(message) {
  if (!message || typeof message !== "object") return;

  if (message.requestId && pendingRequests.has(message.requestId)) {
    const entry = pendingRequests.get(message.requestId);
    pendingRequests.delete(message.requestId);
    clearTimeout(entry.timer);
    if (message.type === "error") {
      entry.reject(new Error(message.message || "Ошибка помощника."));
      resetIdleTimer();
      return;
    }
    entry.resolve(message);
    resetIdleTimer();
    if (message.type === "accepted" || message.type === "pong" || message.type === "probe_result") {
      return;
    }
  }

  switch (message.type) {
    case "progress":
      onProgress(message);
      break;
    case "done":
      onDone(message).catch((error) => console.error("Video-DNL done handler failed", error));
      break;
    case "cancelled":
      onCancelled(message).catch((error) => console.error("Video-DNL cancel handler failed", error));
      break;
    case "error":
      onJobError(message).catch((error) => console.error("Video-DNL error handler failed", error));
      break;
    case "status_result":
      // Only used during recovery; no UI action required for v1.
      break;
    default:
      break;
  }
}

function onProgress(message) {
  if (!state.job || state.job.id !== message.id) return;
  const stage = message.stage || "downloading";
  state.job = {
    ...state.job,
    status: stage === "downloading" ? "downloading" : "processing",
    stage,
    percent: Number.isFinite(message.percent) ? message.percent : null,
    speed: Number.isFinite(message.speed) ? message.speed : null,
    eta: Number.isFinite(message.eta) ? message.eta : null,
    downloadedBytes: Number.isFinite(message.downloadedBytes) ? message.downloadedBytes : null,
    totalBytes: Number.isFinite(message.totalBytes) ? message.totalBytes : null,
    filename: message.filename || state.job.filename || "",
    updatedAt: Date.now(),
  };
  scheduleBroadcast();
}

async function onDone(message) {
  if (!state.job || state.job.id !== message.id) return;
  const done = {
    ...state.job,
    status: "done",
    stage: "done",
    percent: 100,
    speed: null,
    eta: 0,
    files: Array.isArray(message.files) ? message.files : [],
    error: null,
    finishedAt: Date.now(),
  };
  state.job = done;
  await addHistory(done);
  await persistJob();
  broadcast();
  resetIdleTimer();
  if (state.settings.notifyOnDone) notifyDone(done);
}

async function onCancelled(message) {
  if (!state.job || state.job.id !== message.id) return;
  const cancelled = {
    ...state.job,
    status: "cancelled",
    stage: "cancelled",
    speed: null,
    eta: null,
    finishedAt: Date.now(),
    error: null,
  };
  state.job = cancelled;
  await addHistory(cancelled);
  await persistJob();
  broadcast();
  resetIdleTimer();
}

async function onJobError(message) {
  if (!state.job || state.job.id !== message.id) return;
  const failed = {
    ...state.job,
    status: "error",
    stage: "error",
    error: message.message || "Не удалось скачать видео.",
    finishedAt: Date.now(),
  };
  state.job = failed;
  await addHistory(failed);
  await persistJob();
  broadcast();
  resetIdleTimer();
}

async function addHistory(job) {
  if (!job) return;
  const entry = {
    id: job.id,
    title: trimText(job.title || job.url || "Без названия", 120),
    url: job.url || "",
    mode: job.mode || "video",
    quality: job.quality || "",
    audioFormat: job.audioFormat || "",
    playlist: Boolean(job.playlist),
    status: job.status,
    error: job.error || null,
    files: Array.isArray(job.files) ? job.files : [],
    thumbnail: job.thumbnail || "",
    extractor: job.extractor || "",
    createdAt: job.createdAt || Date.now(),
    finishedAt: job.finishedAt || Date.now(),
  };
  state.history = [entry, ...state.history.filter((item) => item.id !== entry.id)].slice(0, HISTORY_LIMIT);
  await persistHistory();
}

async function persistHistory() {
  await chrome.storage.local.set({ [HISTORY_KEY]: state.history });
}

async function persistJob() {
  if (state.job) {
    await chrome.storage.local.set({ [ACTIVE_JOB_KEY]: state.job });
  } else {
    await chrome.storage.local.remove(ACTIVE_JOB_KEY);
  }
}

async function pingHelper({ silent = false } = {}) {
  if (!silent) {
    state.helper = { ...state.helper, status: "checking", error: null };
    broadcast();
  }
  try {
    const response = await sendNative({ type: "ping" }, 6000);
    state.helper = {
      status: "ready",
      version: response.helperVersion || null,
      ytdlpVersion: response.ytdlpVersion || null,
      ffmpegVersion: response.ffmpegVersion || null,
      ffmpegPath: response.ffmpegPath || null,
      jsRuntime: response.jsRuntime || null,
      installPath: response.installPath || null,
      error: null,
    };
  } catch (error) {
    state.helper = {
      status: "missing",
      version: null,
      ytdlpVersion: null,
      ffmpegVersion: null,
      ffmpegPath: null,
      jsRuntime: null,
      installPath: null,
      error: friendlyHelperError(error),
    };
  }
  broadcast();
  return state.helper;
}

async function probeVideo(url, playlist) {
  if (!isHttpUrl(url)) throw new Error("Неподдерживаемый адрес. Откройте страницу с видео.");
  const response = await sendNative(
    { type: "probe", url, playlist: Boolean(playlist) },
    playlist ? 180_000 : 120_000,
  );
  return response.data;
}

async function startDownload(params) {
  if (state.job && isActiveStatus(state.job.status)) {
    throw new Error("Сначала дождитесь окончания текущей загрузки.");
  }
  if (!isHttpUrl(params.url)) throw new Error("Неподдерживаемый адрес видео.");

  const settings = state.settings;
  const id = `job-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const mode = params.mode === "audio" ? "audio" : "video";
  const quality = mode === "audio" ? "best" : String(params.quality || settings.defaultQuality);
  const outputDir = typeof params.outputDir === "string" && params.outputDir.trim()
    ? params.outputDir.trim()
    : settings.outputDir;

  const job = {
    id,
    url: params.url,
    title: params.title || params.url,
    thumbnail: params.thumbnail || "",
    extractor: params.extractor || "",
    mode,
    quality,
    audioFormat: mode === "audio" ? params.audioFormat || settings.audioFormat : null,
    playlist: Boolean(params.playlist),
    outputDir,
    status: "starting",
    stage: "starting",
    percent: 0,
    speed: null,
    eta: null,
    downloadedBytes: null,
    totalBytes: null,
    filename: "",
    files: [],
    error: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  state.job = job;
  await persistJob();
  broadcast();

  try {
    const accepted = await sendNative(
      {
        type: "download",
        id,
        url: job.url,
        mode,
        quality,
        formatId: params.formatId || null,
        audioFormat: job.audioFormat,
        playlist: job.playlist,
        playlistLimit: job.playlist ? settings.playlistLimit : 0,
        outputDir: job.outputDir,
        ffmpegPath: settings.ffmpegPath || "",
        mergeFormat: settings.mergeFormat,
      },
      30_000,
    );
    if (accepted.type !== "accepted") {
      throw new Error(accepted.message || "Помощник не принял задачу.");
    }
    if (state.job?.id === id && state.job.status === "starting") {
      state.job = { ...state.job, status: "downloading", stage: "downloading", updatedAt: Date.now() };
      broadcast();
    }
    return { id };
  } catch (error) {
    const message = error?.message || "Не удалось начать загрузку.";
    if (state.job?.id === id) {
      const failed = {
        ...state.job,
        status: "error",
        stage: "error",
        error: message,
        finishedAt: Date.now(),
      };
      state.job = failed;
      await addHistory(failed);
      await persistJob();
      broadcast();
      resetIdleTimer();
    }
    throw error;
  }
}

async function cancelJob(id) {
  if (!state.job || state.job.id !== id) return;
  state.job = { ...state.job, status: "cancelling", stage: "cancelling" };
  broadcast();
  try {
    await sendNative({ type: "cancel", id }, 10_000);
  } catch (error) {
    if (state.job?.id === id) {
      const cancelled = {
        ...state.job,
        status: "cancelled",
        stage: "cancelled",
        error: null,
        finishedAt: Date.now(),
      };
      state.job = cancelled;
      await addHistory(cancelled);
      await persistJob();
      broadcast();
    }
    throw error;
  }
}

async function openFolder(path) {
  const target = path || state.settings.outputDir || "";
  await sendNative({ type: "open_folder", path: target }, 10_000);
}

async function updateYtdlp() {
  const result = await sendNative({ type: "update_ytdlp" }, 300_000);
  await disconnectNative();
  await pingHelper();
  return result;
}

async function clearHistory() {
  state.history = [];
  await persistHistory();
  broadcast();
}

function clearIdleTimer() {
  if (nativeIdleTimer) {
    clearTimeout(nativeIdleTimer);
    nativeIdleTimer = null;
  }
}

function resetIdleTimer() {
  clearIdleTimer();
  if (state.job && isActiveStatus(state.job.status)) return;
  nativeIdleTimer = setTimeout(() => {
    if (pendingRequests.size === 0 && (!state.job || !isActiveStatus(state.job.status))) {
      disconnectNative();
    }
  }, NATIVE_IDLE_MS);
}

function disconnectNative() {
  clearIdleTimer();
  if (!nativePort) return;
  nativeClosing = true;
  const port = nativePort;
  nativePort = null;
  try {
    port.disconnect();
  } catch {
    // Port already closed.
  }
}

function notifyDone(job) {
  try {
    chrome.notifications
      .create(job.id, {
        type: "basic",
        iconUrl: chrome.runtime.getURL("icons/icon128.png"),
        title: "Загрузка завершена",
        message: trimText(job.title, 120),
        priority: 1,
      })
      .catch(() => {});
  } catch {
    // Notifications are optional.
  }
}

async function handleMessage(message) {
  switch (message?.type) {
    case "getState":
      await initPromise;
      return { state: publicState() };
    case "checkHelper":
      return { helper: await pingHelper() };
    case "probe": {
      const data = await probeVideo(message.url, Boolean(message.playlist));
      return { data };
    }
    case "start":
      return startDownload(message);
    case "cancel":
      await cancelJob(message.id);
      return {};
    case "openFolder":
      await openFolder(message.path);
      return {};
    case "updateYtdlp":
      return { result: await updateYtdlp() };
    case "clearHistory":
      await clearHistory();
      return {};
    default:
      throw new Error("Неизвестная команда.");
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  handleMessage(message)
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((error) => sendResponse({ ok: false, error: error?.message || String(error) }));
  return true;
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes[SETTINGS_KEY]) {
    state.settings = normalizeSettings(changes[SETTINGS_KEY].newValue);
    broadcast();
  }
});

chrome.runtime.onInstalled.addListener(() => {
  pingHelper({ silent: true }).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  pingHelper({ silent: true }).catch(() => {});
});

chrome.notifications.onClicked.addListener((notificationId) => {
  if (state.job?.id === notificationId) {
    openFolder().catch(() => {});
  }
});

const initPromise = init().catch((error) => console.error("Video-DNL init error", error));
