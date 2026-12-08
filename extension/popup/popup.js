import {
  QUALITY_PRESETS,
  buildQualityChoices,
  chooseDefaultQuality,
  formatBytes,
  formatDateTime,
  formatDuration,
  formatEta,
  formatPercent,
  formatSpeed,
  isActiveStatus,
  isHttpUrl,
  isPlaylistUrl,
  jobStatusLabel,
  trimText,
} from "../shared.js";

const $ = (id) => document.getElementById(id);

const ui = {
  helperBanner: $("helperBanner"),
  helperBannerText: $("helperBannerText"),
  helperButton: $("helperButton"),
  loadingCard: $("loadingCard"),
  loadingTitle: $("loadingTitle"),
  loadingSub: $("loadingSub"),
  videoCard: $("videoCard"),
  thumbnail: $("thumbnail"),
  duration: $("duration"),
  videoTitle: $("videoTitle"),
  videoMeta: $("videoMeta"),
  errorCard: $("errorCard"),
  errorText: $("errorText"),
  retryButton: $("retryButton"),
  controls: $("controls"),
  modeVideo: $("modeVideo"),
  modeAudio: $("modeAudio"),
  qualityField: $("qualityField"),
  qualitySelect: $("qualitySelect"),
  audioFormatField: $("audioFormatField"),
  audioFormatSelect: $("audioFormatSelect"),
  playlistField: $("playlistField"),
  playlistCheckbox: $("playlistCheckbox"),
  playlistCount: $("playlistCount"),
  playlistError: $("playlistError"),
  downloadButton: $("downloadButton"),
  actionError: $("actionError"),
  jobCard: $("jobCard"),
  jobTitle: $("jobTitle"),
  jobStatus: $("jobStatus"),
  jobProgress: $("jobProgress"),
  jobPercent: $("jobPercent"),
  jobDetails: $("jobDetails"),
  cancelButton: $("cancelButton"),
  openFolderButton: $("openFolderButton"),
  jobError: $("jobError"),
  historySection: $("historySection"),
  historyList: $("historyList"),
  clearHistoryButton: $("clearHistoryButton"),
  helperStatus: $("helperStatus"),
  versionLabel: $("versionLabel"),
  settingsButton: $("settingsButton"),
};

let appState = null;
let currentTab = null;
let videoProbe = null;
let playlistProbe = null;
let playlistEnabled = false;
let playlistLoading = false;
let probeLoading = false;
let probeError = "";
let actionError = "";
let playlistError = "";
let mode = "video";
let quality = "best";
let audioFormat = "mp3";
let lastQualityKey = "";

async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response || response.ok !== true) {
    throw new Error(response?.error || "Расширение не ответило.");
  }
  return response;
}

async function getActiveTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab || null;
  } catch {
    return null;
  }
}

function getQualityChoices(probe) {
  const choices = buildQualityChoices(probe);
  if (choices.length > 1) return choices;
  return QUALITY_PRESETS.map((item) => ({ ...item }));
}

function isPlaylistProbe(probe) {
  return probe?.kind === "playlist";
}

async function init() {
  ui.versionLabel.textContent = `v${chrome.runtime.getManifest().version}`;
  bindEvents();

  const [tab, stateResponse] = await Promise.all([
    getActiveTab(),
    send({ type: "getState" }).catch(() => null),
  ]);
  currentTab = tab;

  const params = new URLSearchParams(location.search);
  const forcedUrl = params.get("url");
  if (forcedUrl && isHttpUrl(forcedUrl)) {
    currentTab = {
      url: forcedUrl,
      title: params.get("title") || "Видео",
    };
  }

  if (stateResponse?.state) {
    appState = stateResponse.state;
  } else {
    appState = {
      helper: { status: "unknown", error: null },
      settings: {},
      job: null,
      history: [],
    };
  }

  render();
  await ensureHelperAndProbe();
}

async function ensureHelperAndProbe() {
  if (!appState) return;

  if (appState.helper.status === "unknown" || appState.helper.status === "checking") {
    appState.helper = { ...appState.helper, status: "checking" };
    render();
    try {
      const response = await send({ type: "checkHelper" });
      appState.helper = response.helper;
    } catch (error) {
      appState.helper = {
        ...appState.helper,
        status: "missing",
        error: error?.message || "Помощник недоступен.",
      };
    }
    render();
  }

  if (!currentTab || !isHttpUrl(currentTab.url)) {
    probeError = "Откройте страницу с видео и нажмите на иконку расширения.";
    render();
    return;
  }

  if (appState.helper.status !== "ready") {
    probeError = appState.helper.error || "Помощник не установлен.";
    render();
    return;
  }

  await runProbe(false);
}

async function runProbe(playlist) {
  if (!currentTab || !isHttpUrl(currentTab.url)) {
    probeError = "Откройте страницу с видео.";
    render();
    return;
  }

  if (playlist) {
    playlistLoading = true;
    playlistError = "";
    render();
    try {
      const response = await send({ type: "probe", url: currentTab.url, playlist: true });
      playlistProbe = response.data;
      playlistEnabled = true;
    } catch (error) {
      playlistEnabled = false;
      playlistError = error?.message || "Не удалось получить плейлист.";
    } finally {
      playlistLoading = false;
      render();
    }
    return;
  }

  probeLoading = true;
  probeError = "";
  actionError = "";
  playlistError = "";
  render();

  try {
    const response = await send({ type: "probe", url: currentTab.url, playlist: false });
    videoProbe = response.data;
    if (isPlaylistProbe(videoProbe)) {
      playlistProbe = videoProbe;
      playlistEnabled = true;
    } else {
      playlistEnabled = false;
    }

    mode = appState.settings.defaultMode === "audio" ? "audio" : "video";
    audioFormat = appState.settings.audioFormat === "m4a" ? "m4a" : "mp3";
    const choices = getQualityChoices(videoProbe);
    const preferred = appState.settings.defaultQuality || "1080";
    quality = choices.some((item) => item.value === preferred)
      ? preferred
      : chooseDefaultQuality(videoProbe);
  } catch (error) {
    probeError = error?.message || "Не удалось получить информацию о видео.";
    videoProbe = null;
  } finally {
    probeLoading = false;
    render();
  }
}

function bindEvents() {
  ui.settingsButton.addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
  });

  ui.helperButton.addEventListener("click", () => {
    chrome.tabs.create({ url: chrome.runtime.getURL("options/options.html#helper") });
  });

  ui.retryButton.addEventListener("click", () => {
    if (appState?.helper.status === "ready") {
      runProbe(false);
    } else {
      ensureHelperAndProbe();
    }
  });

  ui.modeVideo.addEventListener("click", () => {
    mode = "video";
    render();
  });

  ui.modeAudio.addEventListener("click", () => {
    mode = "audio";
    render();
  });

  ui.qualitySelect.addEventListener("change", () => {
    quality = ui.qualitySelect.value;
  });

  ui.audioFormatSelect.addEventListener("change", () => {
    audioFormat = ui.audioFormatSelect.value === "m4a" ? "m4a" : "mp3";
  });

  ui.playlistCheckbox.addEventListener("change", () => {
    const checked = ui.playlistCheckbox.checked;
    playlistEnabled = checked;
    if (checked && !playlistProbe) {
      runProbe(true);
    } else {
      render();
    }
  });

  ui.downloadButton.addEventListener("click", startDownload);
  ui.cancelButton.addEventListener("click", cancelJob);
  ui.openFolderButton.addEventListener("click", openFolder);

  ui.clearHistoryButton.addEventListener("click", async () => {
    try {
      await send({ type: "clearHistory" });
      await refreshState();
    } catch (error) {
      actionError = error?.message || "Не удалось очистить историю.";
      render();
    }
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === "state" && message.state) {
      appState = message.state;
      render();
    }
  });
}

async function startDownload() {
  if (!videoProbe || !currentTab) return;
  actionError = "";
  playlistError = "";
  ui.downloadButton.disabled = true;

  try {
    await send({
      type: "start",
      url: currentTab.url,
      title: videoProbe.title,
      thumbnail: videoProbe.thumbnail,
      extractor: videoProbe.extractor,
      mode,
      quality: mode === "audio" ? "best" : quality,
      audioFormat,
      playlist: isPlaylistProbe(videoProbe) ? true : playlistEnabled,
      formatId: null,
    });
    await refreshState();
  } catch (error) {
    actionError = error?.message || "Не удалось начать загрузку.";
    await refreshState();
    render();
  }
}

async function cancelJob() {
  if (!appState?.job?.id) return;
  try {
    await send({ type: "cancel", id: appState.job.id });
  } catch (error) {
    actionError = error?.message || "Не удалось отменить загрузку.";
    await refreshState();
    render();
  }
}

async function openFolder() {
  try {
    await send({ type: "openFolder" });
  } catch (error) {
    actionError = error?.message || "Не удалось открыть папку.";
    render();
  }
}

async function refreshState() {
  try {
    const response = await send({ type: "getState" });
    if (response?.state) {
      appState = response.state;
      render();
    }
  } catch {
    // Ignore refresh errors; the next broadcast will update the popup.
  }
}

function render() {
  if (!appState) return;
  renderHelper();
  renderVideo();
  renderControls();
  renderJob();
  renderHistory();
}

function renderHelper() {
  const helper = appState.helper || {};
  const ready = helper.status === "ready";
  ui.helperBanner.hidden = ready;
  if (!ready) {
    ui.helperBannerText.textContent = helper.error || "Без него скачивание недоступно.";
  }

  ui.helperStatus.classList.remove("is-ready", "is-missing");
  if (ready) {
    ui.helperStatus.classList.add("is-ready");
    const version = helper.ytdlpVersion ? ` · yt-dlp ${helper.ytdlpVersion}` : "";
    ui.helperStatus.textContent = `Помощник готов${version}`;
    ui.helperStatus.title = helper.ffmpegVersion ? `ffmpeg: ${helper.ffmpegVersion}` : "";
  } else if (helper.status === "checking") {
    ui.helperStatus.textContent = "Проверка помощника…";
    ui.helperStatus.title = "";
  } else {
    ui.helperStatus.classList.add("is-missing");
    ui.helperStatus.textContent = "Помощник не установлен";
    ui.helperStatus.title = helper.error || "";
  }
}

function renderVideo() {
  const showLoading = probeLoading;
  const showVideo = !probeLoading && Boolean(videoProbe);
  const showError = !probeLoading && !videoProbe && Boolean(probeError);

  ui.loadingCard.hidden = !showLoading;
  ui.videoCard.hidden = !showVideo;
  ui.errorCard.hidden = !showError;

  if (showLoading) {
    ui.loadingTitle.textContent = "Получаем информацию о видео…";
    ui.loadingSub.textContent = "Обычно это занимает несколько секунд";
  }

  if (showError) {
    ui.errorText.textContent = probeError;
  }

  if (!showVideo || !videoProbe) return;

  const probe = videoProbe;
  const playlist = isPlaylistProbe(probe);
  const title = probe.title || currentTab?.title || "Без названия";
  ui.videoTitle.textContent = title;
  ui.videoTitle.title = title;
  ui.duration.hidden = true;

  const metaParts = [];
  if (playlist) {
    const count = probe.playlist?.count || probe.playlist?.returned || 0;
    metaParts.unshift(count ? `Плейлист · ${count} видео` : "Плейлист");
  } else if (Number.isFinite(probe.duration) && probe.duration > 0) {
    ui.duration.textContent = formatDuration(probe.duration);
    ui.duration.hidden = false;
  }
  if (probe.uploader) metaParts.push(probe.uploader);
  if (!playlist && probe.extractor) metaParts.push(probe.extractor);
  if (probe.isLive) metaParts.push("Прямой эфир");
  ui.videoMeta.textContent = metaParts.join(" · ");
  ui.videoMeta.title = metaParts.join(" · ");

  const thumbnail = typeof probe.thumbnail === "string" ? probe.thumbnail : "";
  if (thumbnail) {
    ui.thumbnail.src = thumbnail;
    ui.thumbnail.classList.remove("is-placeholder");
  } else {
    ui.thumbnail.src = "../icons/icon128.png";
    ui.thumbnail.classList.add("is-placeholder");
  }
}

function renderControls() {
  const helperReady = appState.helper?.status === "ready";
  const hasProbe = Boolean(videoProbe);
  ui.controls.hidden = !hasProbe || !helperReady || probeLoading;

  ui.modeVideo.classList.toggle("is-active", mode === "video");
  ui.modeAudio.classList.toggle("is-active", mode === "audio");
  ui.qualityField.hidden = mode === "audio";
  ui.audioFormatField.hidden = mode !== "audio";
  ui.audioFormatSelect.value = audioFormat;

  const choices = getQualityChoices(videoProbe);
  const qualityKey = choices.map((item) => item.value).join(",");
  if (qualityKey !== lastQualityKey) {
    lastQualityKey = qualityKey;
    ui.qualitySelect.replaceChildren(
      ...choices.map((item) => {
        const option = document.createElement("option");
        option.value = item.value;
        option.textContent = item.label;
        return option;
      }),
    );
  }
  if (!choices.some((item) => item.value === quality)) {
    quality = choices[0]?.value || "best";
  }
  ui.qualitySelect.value = quality;

  const playlistUrl = isPlaylistUrl(currentTab?.url);
  const playlistProbeMode = isPlaylistProbe(videoProbe);
  ui.playlistField.hidden = !playlistUrl || playlistProbeMode;
  ui.playlistCheckbox.checked = playlistProbeMode ? true : playlistEnabled;
  ui.playlistCheckbox.disabled = playlistLoading;

  if (playlistLoading) {
    ui.playlistCount.textContent = "· загружаем…";
  } else if (playlistProbe?.playlist?.count) {
    ui.playlistCount.textContent = `· ${playlistProbe.playlist.count} видео`;
  } else {
    ui.playlistCount.textContent = "";
  }

  ui.playlistError.hidden = !playlistError;
  ui.playlistError.textContent = playlistError;
  ui.actionError.hidden = !actionError;
  ui.actionError.textContent = actionError;

  const busy = Boolean(appState.job && isActiveStatus(appState.job.status));
  const canDownload = Boolean(
    hasProbe && helperReady && !probeLoading && !playlistLoading && !busy,
  );
  ui.downloadButton.disabled = !canDownload;
  ui.downloadButton.textContent = busy ? "Загрузка идёт…" : "Скачать";
}

function renderJob() {
  const job = appState.job;
  ui.jobCard.hidden = !job;
  if (!job) return;

  ui.jobTitle.textContent = trimText(job.title || job.url, 70);
  ui.jobTitle.title = job.title || job.url || "";
  ui.jobStatus.textContent = jobStatusLabel(job.status);
  ui.jobStatus.classList.toggle("is-done", job.status === "done");
  ui.jobStatus.classList.toggle("is-error", job.status === "error");

  const active = isActiveStatus(job.status);
  const percent = Number.isFinite(job.percent) ? Math.max(0, Math.min(100, job.percent)) : null;

  if (job.status === "done") {
    ui.jobProgress.value = 100;
  } else if (percent !== null) {
    ui.jobProgress.value = percent;
  } else if (active) {
    ui.jobProgress.removeAttribute("value");
  } else {
    ui.jobProgress.value = 0;
  }

  ui.jobPercent.textContent = job.status === "done"
    ? "100%"
    : percent !== null && active
      ? formatPercent(percent)
      : "";

  const details = [];
  if (active) {
    if (job.stage === "retrying") details.push("Повтор подключения…");
    else if (job.stage === "merging") details.push("Склейка видео и звука…");
    else if (job.stage === "extracting") details.push("Извлечение аудио…");
    if (Number.isFinite(job.speed) && job.speed > 0) details.push(formatSpeed(job.speed));
    if (Number.isFinite(job.eta) && job.eta > 0) details.push(`осталось ${formatEta(job.eta)}`);
    if (Number.isFinite(job.totalBytes) && job.totalBytes > 0) {
      details.push(
        `${formatBytes(Number.isFinite(job.downloadedBytes) ? job.downloadedBytes : 0)} / ${formatBytes(job.totalBytes)}`,
      );
    } else if (Number.isFinite(job.downloadedBytes) && job.downloadedBytes > 0) {
      details.push(formatBytes(job.downloadedBytes));
    }
  }
  ui.jobDetails.textContent = details.join(" · ");

  const canCancel = active && job.status !== "cancelling";
  ui.cancelButton.hidden = !canCancel;
  ui.cancelButton.disabled = job.status === "cancelling";
  ui.cancelButton.textContent = job.status === "cancelling" ? "Отмена…" : "Отмена";
  ui.openFolderButton.hidden = job.status !== "done";
  ui.jobError.hidden = !job.error;
  ui.jobError.textContent = job.error || "";
}

function renderHistory() {
  const history = Array.isArray(appState.history) ? appState.history.slice(0, 8) : [];
  ui.historySection.hidden = history.length === 0;
  if (!history.length) return;

  ui.historyList.replaceChildren(
    ...history.map((entry) => {
      const item = document.createElement("li");
      item.className = "history-item";

      const main = document.createElement("div");
      main.className = "history-main";

      const title = document.createElement("button");
      title.type = "button";
      title.className = "history-title";
      title.textContent = trimText(entry.title || entry.url || "Без названия", 80);
      title.title = entry.error || entry.title || entry.url || "";
      if (isHttpUrl(entry.url)) {
        title.addEventListener("click", () => {
          chrome.tabs.create({ url: entry.url });
        });
      } else {
        title.disabled = true;
      }

      const meta = document.createElement("span");
      meta.className = "history-meta";
      const modeLabel = entry.mode === "audio"
        ? `Аудио ${String(entry.audioFormat || "").toUpperCase()}`.trim()
        : entry.quality === "best"
          ? "Видео · лучшее"
          : entry.quality
            ? `Видео ${entry.quality}p`
            : "Видео";
      meta.textContent = [modeLabel, formatDateTime(entry.finishedAt)].filter(Boolean).join(" · ");
      meta.title = entry.error || meta.textContent;

      main.append(title, meta);

      const status = document.createElement("span");
      status.className = "history-status";
      status.classList.toggle("is-done", entry.status === "done");
      status.classList.toggle("is-error", entry.status === "error");
      status.textContent = jobStatusLabel(entry.status);

      item.append(main, status);

      if (entry.status === "done") {
        const folder = document.createElement("button");
        folder.type = "button";
        folder.className = "history-folder";
        folder.title = "Открыть папку";
        folder.setAttribute("aria-label", "Открыть папку");
        folder.innerHTML =
          '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2Z"/></svg>';
        folder.addEventListener("click", async () => {
          try {
            await send({ type: "openFolder", path: entry.files?.[0] || "" });
          } catch (error) {
            actionError = error?.message || "Не удалось открыть папку.";
            render();
          }
        });
        item.append(folder);
      }

      return item;
    }),
  );
}

ui.thumbnail.addEventListener("error", () => {
  ui.thumbnail.src = "../icons/icon128.png";
  ui.thumbnail.classList.add("is-placeholder");
});

init().catch((error) => {
  probeError = error?.message || "Не удалось запустить расширение.";
  probeLoading = false;
  render();
});
