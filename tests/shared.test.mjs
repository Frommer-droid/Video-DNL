import test from "node:test";
import assert from "node:assert/strict";

import {
  buildQualityChoices,
  clampInteger,
  formatBytes,
  formatDuration,
  formatEta,
  isPlaylistUrl,
  normalizeSettings,
  trimText,
} from "../extension/shared.js";

test("normalizeSettings applies defaults", () => {
  const settings = normalizeSettings({});
  assert.equal(settings.defaultQuality, "1080");
  assert.equal(settings.defaultMode, "video");
  assert.equal(settings.audioFormat, "mp3");
  assert.equal(settings.mergeFormat, "mp4");
  assert.equal(settings.playlistLimit, 100);
  assert.equal(settings.notifyOnDone, true);
});

test("normalizeSettings rejects unknown values", () => {
  const settings = normalizeSettings({
    defaultMode: "gif",
    defaultQuality: "9999",
    audioFormat: "flac",
    mergeFormat: "avi",
    playlistLimit: "10000",
    notifyOnDone: "yes",
  });
  assert.equal(settings.defaultMode, "video");
  assert.equal(settings.defaultQuality, "1080");
  assert.equal(settings.audioFormat, "mp3");
  assert.equal(settings.mergeFormat, "mp4");
  assert.equal(settings.playlistLimit, 500);
  assert.equal(settings.notifyOnDone, true);
});

test("formatDuration", () => {
  assert.equal(formatDuration(0), "0:00");
  assert.equal(formatDuration(65), "1:05");
  assert.equal(formatDuration(3661), "1:01:01");
  assert.equal(formatDuration(Number.NaN), "");
});

test("formatBytes", () => {
  assert.equal(formatBytes(512), "512 Б");
  assert.equal(formatBytes(1024), "1,00 КБ");
  assert.equal(formatBytes(5 * 1024 * 1024), "5,00 МБ");
  assert.equal(formatBytes(-1), "");
});

test("formatEta", () => {
  assert.equal(formatEta(30), "30 с");
  assert.equal(formatEta(90), "1 мин 30 с");
  assert.equal(formatEta(3660), "1 ч 1 мин");
});

test("isPlaylistUrl", () => {
  assert.equal(isPlaylistUrl("https://www.youtube.com/watch?v=abc&list=PL123"), true);
  assert.equal(isPlaylistUrl("https://www.youtube.com/playlist?list=PL123"), true);
  assert.equal(isPlaylistUrl("https://www.youtube.com/watch?v=abc"), false);
  assert.equal(isPlaylistUrl("chrome://extensions"), false);
});

test("buildQualityChoices sorts heights descending and adds best", () => {
  const choices = buildQualityChoices({
    qualities: [{ height: 720 }, { height: 1080 }, { height: 720 }],
  });
  assert.deepEqual(
    choices.map((item) => item.value),
    ["best", "1080", "720"],
  );
});

test("clampInteger", () => {
  assert.equal(clampInteger("42", 1, 100, 10), 42);
  assert.equal(clampInteger("500", 1, 100, 10), 100);
  assert.equal(clampInteger("bad", 1, 100, 10), 10);
});

test("trimText", () => {
  assert.equal(trimText("  hello   world  "), "hello world");
  assert.equal(trimText("abcdef", 4), "abc…");
});
