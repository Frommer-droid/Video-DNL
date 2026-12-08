const DEBUG_PORT = process.argv[2] || "9230";
const EXTENSION_ID = "mbpgngcedlmeedobnkgeonndhelbjknp";
const TEST_DIR = "D:/TEMP/opencode/video-dnl-options-test";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
    throw new Error(result.exceptionDetails.exception?.description || "evaluation failed");
  }
  return result.result.value;
}

async function main() {
  const optionsUrl = `chrome-extension://${EXTENSION_ID}/options/options.html`;
  const response = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/new?${encodeURIComponent(optionsUrl)}`, {
    method: "PUT",
  });
  if (!response.ok) throw new Error(`Could not open options tab: ${response.status}`);
  const target = await response.json();
  console.log("TAB", target.id);

  const cdp = await new CDP(target.webSocketDebuggerUrl).connect();
  try {
    await cdp.send("Runtime.enable");
    let helper = "";
    for (let attempt = 0; attempt < 40; attempt += 1) {
      helper = await evaluate(cdp, "document.getElementById('helperStatusText')?.textContent || ''");
      if (helper && helper !== "Проверка…") break;
      await sleep(500);
    }
    console.log("HELPER", helper);
    console.log("HELPER_VERSION", await evaluate(cdp, "document.getElementById('helperVersion')?.textContent"));
    console.log("YTDLP_VERSION", await evaluate(cdp, "document.getElementById('ytdlpVersion')?.textContent"));
    console.log("FFMPEG", await evaluate(cdp, "document.getElementById('ffmpegVersion')?.textContent"));
    console.log("JS_RUNTIME", await evaluate(cdp, "document.getElementById('jsRuntime')?.textContent"));
    console.log("INSTALL_BOX_HIDDEN", await evaluate(cdp, "document.getElementById('installBox')?.hidden"));
    console.log("UPDATE_DISABLED", await evaluate(cdp, "document.getElementById('updateYtdlp')?.disabled"));

    const original = await evaluate(cdp, "chrome.storage.local.get('settings').then((r) => r.settings || null)");
    await evaluate(cdp, `document.getElementById('outputDir').value = ${JSON.stringify(TEST_DIR)}; true`);
    await evaluate(cdp, "document.getElementById('save').click(); true");
    await sleep(700);
    console.log("SAVE_STATUS", await evaluate(cdp, "document.getElementById('saveStatus')?.textContent"));
    console.log(
      "STORED_OUTPUT_DIR",
      await evaluate(cdp, "chrome.storage.local.get('settings').then((r) => r.settings?.outputDir || '')"),
    );

    if (original !== null) {
      await evaluate(cdp, `chrome.storage.local.set({ settings: ${JSON.stringify(original)} })`);
    }
    return helper === "Помощник готов" ? 0 : 1;
  } finally {
    cdp.close();
    try {
      await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/close/${target.id}`);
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
