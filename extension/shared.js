export const HOST_NAME = "com.videodnl.host";

export const DEFAULT_SETTINGS = Object.freeze({
  outputDir: "",
  ffmpegPath: "",
  mergeFormat: "mp4",
  defaultMode: "video",
  defaultQuality: "1080",
  audioFormat: "mp3",
  playlistLimit: 100,
  notifyOnDone: true,
});

export const QUALITY_PRESETS = Object.freeze([
  { value: "best", label: "Лучшее" },
  { value: "2160", label: "2160p · 4K" },
  { value: "1440", label: "1440p · 2K" },
  { value: "1080", label: "1080p" },
  { value: "720", label: "720p" },
  { value: "480", label: "480p" },
  { value: "360", label: "360p" },
]);

const MODES = new Set(["video", "audio"]);
const MERGE_FORMATS = new Set(["mp4", "mkv"]);
const AUDIO_FORMATS = new Set(["mp3", "m4a"]);
const QUALITY_VALUES = new Set(QUALITY_PRESETS.map((item) => item.value));

export function normalizeSettings(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const outputDir = typeof source.outputDir === "string" ? source.outputDir.trim() : DEFAULT_SETTINGS.outputDir;
  const ffmpegPath = typeof source.ffmpegPath === "string" ? source.ffmpegPath.trim() : DEFAULT_SETTINGS.ffmpegPath;
  return {
    outputDir,
    ffmpegPath,
    mergeFormat: MERGE_FORMATS.has(source.mergeFormat) ? source.mergeFormat : DEFAULT_SETTINGS.mergeFormat,
    defaultMode: MODES.has(source.defaultMode) ? source.defaultMode : DEFAULT_SETTINGS.defaultMode,
    defaultQuality: QUALITY_VALUES.has(source.defaultQuality)
      ? source.defaultQuality
      : DEFAULT_SETTINGS.defaultQuality,
    audioFormat: AUDIO_FORMATS.has(source.audioFormat) ? source.audioFormat : DEFAULT_SETTINGS.audioFormat,
    playlistLimit: clampInteger(source.playlistLimit, 1, 500, DEFAULT_SETTINGS.playlistLimit),
    notifyOnDone: typeof source.notifyOnDone === "boolean" ? source.notifyOnDone : DEFAULT_SETTINGS.notifyOnDone,
  };
}

export function clampInteger(value, min, max, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

export function formatDuration(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "";
  const seconds = Math.round(totalSeconds);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
  }
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${Math.round(bytes)} Б`;
  const units = ["КБ", "МБ", "ГБ", "ТБ"];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits).replace(".", ",")} ${units[index]}`;
}

export function formatSpeed(bytesPerSecond) {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return "";
  return `${formatBytes(bytesPerSecond)}/с`;
}

export function formatEta(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "";
  const seconds = Math.round(totalSeconds);
  if (seconds < 60) return `${seconds} с`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) return rest ? `${minutes} мин ${rest} с` : `${minutes} мин`;
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return `${hours} ч ${restMinutes} мин`;
}

export function formatPercent(value) {
  if (!Number.isFinite(value)) return "";
  return `${Math.max(0, Math.min(100, Math.round(value)))}%`;
}

export function isHttpUrl(value) {
  if (typeof value !== "string" || value.length > 4096) return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function isPlaylistUrl(value) {
  if (!isHttpUrl(value)) return false;
  try {
    const url = new URL(value);
    if (url.searchParams.has("list")) return true;
    return /\/playlist(\/|$)/.test(url.pathname) || /\/sets\//.test(url.pathname);
  } catch {
    return false;
  }
}

export function heightLabel(height) {
  if (!Number.isFinite(height)) return "";
  if (height >= 2160) return `${height}p · 4K`;
  if (height >= 1440) return `${height}p · 2K`;
  return `${height}p`;
}

export function buildQualityChoices(probe) {
  const heights = new Set();
  for (const item of probe?.qualities || []) {
    if (Number.isFinite(item?.height) && item.height > 0) heights.add(item.height);
  }
  const choices = [{ value: "best", label: "Лучшее" }];
  for (const height of [...heights].sort((a, b) => b - a)) {
    choices.push({ value: String(height), label: heightLabel(height) });
  }
  return choices;
}

export function chooseDefaultQuality(probe) {
  const heights = (probe?.qualities || [])
    .map((item) => item.height)
    .filter((height) => Number.isFinite(height) && height > 0);
  if (!heights.length) return "best";
  const preferred = heights.filter((height) => height <= 1080).sort((a, b) => b - a);
  return preferred.length ? String(preferred[0]) : "best";
}

export function trimText(value, limit = 90) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}

export function formatDateTime(timestamp) {
  if (!Number.isFinite(timestamp)) return "";
  try {
    return new Date(timestamp).toLocaleString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function jobStatusLabel(status) {
  switch (status) {
    case "starting":
      return "Подготовка";
    case "downloading":
      return "Скачивание";
    case "processing":
      return "Обработка";
    case "cancelling":
      return "Отмена";
    case "done":
      return "Готово";
    case "cancelled":
      return "Отменено";
    case "error":
      return "Ошибка";
    default:
      return "";
  }
}

export function isActiveStatus(status) {
  return status === "starting" || status === "downloading" || status === "processing" || status === "cancelling";
}
