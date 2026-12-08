const DEBUG_PORT = process.argv[2] || "9230";
const EXTENSION_PATH = process.argv[3] || "D:\\dev\\Video-dnl\\extension";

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
}

const version = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`).then((response) => response.json());
const cdp = await new CDP(version.webSocketDebuggerUrl).connect();
try {
  const result = await cdp.send("Extensions.loadUnpacked", { path: EXTENSION_PATH });
  console.log("LOADED", JSON.stringify(result));
} catch (error) {
  console.error("LOAD_FAILED", error.message);
  process.exitCode = 1;
} finally {
  cdp.ws.close();
}
