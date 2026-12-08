const DEBUG_PORT = process.argv[2] || "9231";
const VIDEO_URL = process.argv[3] || "https://www.youtube.com/watch?v=iSWktyygXDQ";
const EXTENSION_ID = "mbpgngcedlmeedobnkgeonndhelbjknp";
const EXTENSION_PATH = "D:\\dev\\Video-dnl\\extension";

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
    throw new Error(result.exceptionDetails.exception?.description || "evaluation failed");
  }
  return result.result.value;
}

async function main() {
  const version = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`).then((response) => response.json());
  const browser = await new CDP(version.webSocketDebuggerUrl).connect();
  try {
    const loaded = await browser.send("Extensions.loadUnpacked", { path: EXTENSION_PATH });
    console.log("LOADED", JSON.stringify(loaded));
  } catch (error) {
    console.log("LOAD_SKIPPED", error.message);
  }
  browser.close();

  const createResponse = await fetch(
    `http://127.0.0.1:${DEBUG_PORT}/json/new?${encodeURIComponent(VIDEO_URL)}`,
    { method: "PUT" },
  );
  if (!createResponse.ok) throw new Error(`Could not open video tab: ${createResponse.status}`);
  const videoTab = await createResponse.json();
  console.log("VIDEO_TAB", videoTab.id, videoTab.url);

  const browser2 = await new CDP(version.webSocketDebuggerUrl).connect();
  try {
    await browser2.send("Target.activateTarget", { targetId: videoTab.id });
    await sleep(2000);
    const targetList = await browser2.send("Target.getTargets");
    const tabOnly = await browser2.send("Target.getTargets", { filter: [{ type: "tab" }] });
    console.log("TAB_ONLY", JSON.stringify(tabOnly));
    const candidates = targetList.targetInfos.filter(
      (target) => target.type === "tab" || target.type === "page",
    );
    console.log(
      "TARGETS",
      JSON.stringify(
        candidates.map((target) => ({ type: target.type, id: target.targetId, url: target.url })),
        null,
        2,
      ),
    );
    const tabTarget =
      tabOnly.targetInfos.find(
        (target) =>
          target.type === "tab" &&
          target.url.includes("youtube.com/watch") &&
          target.embedderData?.tabActive === true,
      ) ||
      tabOnly.targetInfos.find(
        (target) => target.type === "tab" && target.url.includes("youtube.com/watch"),
      );
    if (!tabTarget) throw new Error("Tab target not found");
    await browser2.send("Extensions.triggerAction", {
      id: EXTENSION_ID,
      targetId: tabTarget.targetId,
    });
    console.log("TRIGGERED", tabTarget.targetId);
  } finally {
    browser2.close();
  }

  let popup = null;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    await sleep(500);
    const current = await getTargets();
    popup = current.find(
      (target) =>
        target.type === "page" &&
        target.url.includes(`${EXTENSION_ID}/popup/popup.html`) &&
        !target.url.includes("url="),
    );
    if (popup) break;
  }
  if (!popup) throw new Error("Action popup did not appear");
  console.log("POPUP", popup.url);

  const cdp = await new CDP(popup.webSocketDebuggerUrl).connect();
  try {
    await cdp.send("Runtime.enable");
    let title = "";
    let error = "";
    for (let attempt = 0; attempt < 60; attempt += 1) {
      title = await evaluate(cdp, "document.getElementById('videoTitle')?.textContent || ''");
      error = await evaluate(cdp, "document.getElementById('errorText')?.textContent || ''");
      const loading = await evaluate(cdp, "!document.getElementById('loadingCard')?.hidden");
      if (title || (error && !loading)) break;
      await sleep(1000);
    }
    console.log("HELPER", await evaluate(cdp, "document.getElementById('helperStatus')?.textContent || ''"));
    console.log("TITLE", title);
    console.log("ERROR", error);
    console.log("DOWNLOAD_DISABLED", await evaluate(cdp, "document.getElementById('downloadButton')?.disabled"));
    console.log("BODY", await evaluate(cdp, "document.body.innerText"));
    const ok = Boolean(title) && !error;
    return ok ? 0 : 1;
  } finally {
    cdp.close();
    try {
      await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/close/${popup.id}`);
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
