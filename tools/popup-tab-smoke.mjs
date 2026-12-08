import { readdirSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const DEBUG_PORT = process.argv[2] || "9229";
const VIDEO_URL = process.argv[3] || "https://www.youtube.com/watch?v=iSWktyygXDQ";
const MODE = process.argv[4] || "video";
const AUDIO_FORMAT = process.argv[5] || "mp3";
const EXTENSION_ID = "mbpgngcedlmeedobnkgeonndhelbjknp";
const OUTPUT_DIR = "D:/TEMP/opencode/video-dnl-ui-test";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getTargets() {
  const response = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
  return response.json();
}

class CDP {
  constructor(webSocketDebuggerUrl) {
    this.ws = new WebSocket(webSocketDebuggerUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(JSON.stringify(message.error)));
        else resolve(message.result);
      }
    };
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
    });
    return this;
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // Ignore.
    }
  }
}

async function evaluate(cdp, expression) {
  const result = await cdp.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (result.exceptionDetails) {
    throw new Error(
      result.exceptionDetails.exception?.description || result.exceptionDetails.text || "evaluation failed",
    );
  }
  return result.result.value;
}

async function waitForWorker() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const targets = await getTargets();
    const worker = targets.find(
      (target) => target.type === "service_worker" && target.url.includes(`${EXTENSION_ID}/background.js`),
    );
    if (worker) return worker;
    await sleep(500);
  }
  throw new Error("Extension service worker not found");
}

async function main() {
  rmSync(OUTPUT_DIR, { recursive: true, force: true });
  mkdirSync(OUTPUT_DIR, { recursive: true });

  const worker = await waitForWorker();
  const sw = await new CDP(worker.webSocketDebuggerUrl).connect();
  try {
    await sw.send("Runtime.enable");
    const settings = await evaluate(
      sw,
      `(async () => {
        const stored = await chrome.storage.local.get("settings");
        const settings = Object.assign({}, stored.settings || {}, {
          outputDir: "${OUTPUT_DIR}",
          notifyOnDone: false
        });
        await chrome.storage.local.set({ settings });
        return settings;
      })()`,
    );
    console.log("SETTINGS", JSON.stringify(settings));
  } finally {
    sw.close();
  }

  const popupUrl = `chrome-extension://${EXTENSION_ID}/popup/popup.html?url=${encodeURIComponent(
    VIDEO_URL,
  )}&title=${encodeURIComponent("UI smoke test")}`;
  const createResponse = await fetch(
    `http://127.0.0.1:${DEBUG_PORT}/json/new?${encodeURIComponent(popupUrl)}`,
    { method: "PUT" },
  );
  if (!createResponse.ok) throw new Error(`Could not open popup tab: ${createResponse.status}`);
  const created = await createResponse.json();
  console.log("TAB", created.id, created.url);

  const cdp = await new CDP(created.webSocketDebuggerUrl).connect();
  try {
    await cdp.send("Runtime.enable");

    let title = "";
    let error = "";
    for (let attempt = 0; attempt < 120; attempt += 1) {
      title = await evaluate(cdp, "document.getElementById('videoTitle')?.textContent || ''");
      error = await evaluate(cdp, "document.getElementById('errorText')?.textContent || ''");
      const loading = await evaluate(cdp, "!document.getElementById('loadingCard')?.hidden");
      if (title || (error && !loading)) {
        console.log("PROBE_STATE", JSON.stringify({ title, error, loading }));
        break;
      }
      await sleep(1000);
    }

    console.log("HELPER", await evaluate(cdp, "document.getElementById('helperStatus')?.textContent || ''"));
    console.log("TITLE", title);
    console.log("META", await evaluate(cdp, "document.getElementById('videoMeta')?.textContent || ''"));
    console.log(
      "QUALITIES",
      await evaluate(
        cdp,
        "[...document.querySelectorAll('#qualitySelect option')].map((option) => option.value + ':' + option.textContent).join(' | ')",
      ),
    );
    console.log("DOWNLOAD_DISABLED", await evaluate(cdp, "document.getElementById('downloadButton')?.disabled"));
    if (error || !title) {
      console.log("BODY", await evaluate(cdp, "document.body.innerText"));
      return 1;
    }

    if (MODE === "audio") {
      await evaluate(cdp, "document.getElementById('modeAudio').click(); true");
      await sleep(300);
      await evaluate(
        cdp,
        `const select = document.getElementById('audioFormatSelect'); select.value = ${JSON.stringify(AUDIO_FORMAT)}; select.dispatchEvent(new Event('change')); true`,
      );
      console.log("MODE", `audio/${AUDIO_FORMAT}`);
    } else if (MODE === "cancel") {
      console.log("MODE", "video/cancel");
    } else {
      console.log("MODE", "video");
    }

    await evaluate(cdp, "document.getElementById('downloadButton').click(); true");
    console.log("CLICKED_DOWNLOAD");

    if (MODE === "cancel") {
      let cancelStatus = "";
      for (let attempt = 0; attempt < 60; attempt += 1) {
        await sleep(500);
        cancelStatus = await evaluate(cdp, "document.getElementById('jobStatus')?.textContent || ''");
        if (cancelStatus === "Скачивание") break;
      }
      await sleep(1500);
      await evaluate(cdp, "document.getElementById('cancelButton').click(); true");
      console.log("CLICKED_CANCEL", cancelStatus);
    }

    let finalStatus = "";
    for (let attempt = 0; attempt < 240; attempt += 1) {
      await sleep(1000);
      finalStatus = await evaluate(cdp, "document.getElementById('jobStatus')?.textContent || ''");
      const percent = await evaluate(cdp, "document.getElementById('jobPercent')?.textContent || ''");
      const details = await evaluate(cdp, "document.getElementById('jobDetails')?.textContent || ''");
      const jobError = await evaluate(cdp, "document.getElementById('jobError')?.textContent || ''");
      if (attempt % 5 === 0 || ["Готово", "Ошибка", "Отменено"].includes(finalStatus)) {
        console.log("JOB", JSON.stringify({ finalStatus, percent, details, jobError }));
      }
      if (["Готово", "Ошибка", "Отменено"].includes(finalStatus)) break;
    }

    console.log("FINAL_STATUS", finalStatus);
    console.log("BODY", await evaluate(cdp, "document.body.innerText"));
    try {
      const files = readdirSync(OUTPUT_DIR);
      console.log("FILES", JSON.stringify(files));
      if (MODE === "audio" && !files.some((file) => file.endsWith(`.${AUDIO_FORMAT}`))) {
        console.log(`AUDIO CHECK FAILED: no .${AUDIO_FORMAT} file`);
        return 1;
      }
      if (MODE === "cancel") {
        const finished = files.filter((file) => /\.(mp4|mkv|webm|mp3|m4a)$/i.test(file));
        const partials = files.filter((file) => file.endsWith(".part"));
        if (finished.length || partials.length) {
          console.log("CANCEL CHECK FAILED", JSON.stringify({ finished, partials }));
          return 1;
        }
        console.log("CANCEL CHECK OK: no final or partial files");
      }
    } catch (filesError) {
      console.log("FILES_ERROR", filesError.message);
    }
    if (MODE === "cancel") return finalStatus === "Отменено" ? 0 : 1;
    return finalStatus === "Готово" ? 0 : 1;
  } finally {
    cdp.close();
    try {
      await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/close/${created.id}`);
    } catch {
      // Ignore.
    }
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
