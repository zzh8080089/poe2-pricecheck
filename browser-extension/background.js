// 流放2雷达助手（市集插件）的后台：替交易站、雷达网站页面上的聊天窗口和侧边栏跟本机的查价器（雷达版）说话。
// 只连本机 127.0.0.1:41427，不连别的地方；查价器只认这个插件（插件编号固定）。
// - 聊天：查价器里的对话一有变化，就推给所有开着的聊天窗口（交易站、雷达网站页面上的，侧边栏里的）；
// - 盯货：「让大肥鱼盯着」的实时搜索页面上来了新货，交给查价器；每分钟报一次正在盯哪些。
// 所有请求都用 POST：Chrome / Edge 的插件发 GET 请求时不带来源（Origin），查价器认不出是这个插件，会拒绝
// （0.3.x 就是这样读不到对话的）。每个请求都带上插件的版本号，查价器的设置页上能看到连着没有。
// 后台不请求交易站，也不替玩家搜索、刷新或者点任何按钮。
const BRIDGE = "http://127.0.0.1:41427";
const WAIT_MS = 20_000;
const STATUS_EVERY_MS = 55_000;
const VERSION = chrome.runtime.getManifest().version;
/** 本机连接的版本：查价器 radar.10 起是 2，比这个旧的读不到对话 */
const NEED_PROTOCOL = 2;

// 点工具栏上的插件图标：打开侧边栏里的聊天
try {
  chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
} catch {
  // 老版本的浏览器没有侧边栏
}

/** 跟查价器说一句（都用 POST，见文件开头）。返回 { ok, ... } 或者 { ok: false, error, hint }。 */
async function call(path, body = {}, timeoutMs = 10_000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(BRIDGE + path, {
      method: "POST",
      headers: { "content-type": "application/json", "x-radar-plugin": VERSION },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
  } catch {
    clearTimeout(timer);
    return {
      ok: false,
      error: "连不上查价器",
      hint: "先打开查价器（雷达版）。已经开着的话，重启一下查价器；还不行就看查价器设置里「雷达和 AI」的「市集插件」那一行。",
    };
  }
  clearTimeout(timer);
  let data = null;
  try {
    data = await res.json();
  } catch {
    // 没有内容
  }
  if (!res.ok) {
    if (res.status === 404 && (path === "/v1/state" || path === "/v1/hello")) {
      return { ok: false, error: "查价器版本太旧", hint: "这个插件要配 radar.10 以上的查价器（雷达版），换成新版查价器就好。" };
    }
    if (res.status === 403) {
      return {
        ok: false,
        error: data?.error || "查价器不认这个插件",
        hint: "要用发给你的这个插件文件夹（解压安装），别装商店里同名的。",
      };
    }
    return { ok: false, error: data?.error || `查价器返回 ${res.status}` };
  }
  return { ok: true, ...data };
}

const post = (path, body) => call(path, body);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ 对话同步

const chatPorts = new Set();
/** port → { rule, since, hits, tabId, windowId } */
const watchPorts = new Map();
let instance = "";
let version = -1;
let state = null;
let status = { ok: null, text: "正在连查价器…", hint: "" };
let appVersion = "";
let looping = false;
// 最后做过的那条浏览器指令是什么时候发的（后台被浏览器关掉又打开时，别把做过的再做一遍）
let lastCommandAt = 0;

chrome.storage.session
  ?.get("lastCommandAt")
  .then((v) => {
    if (v?.lastCommandAt > lastCommandAt) lastCommandAt = v.lastCommandAt;
  })
  .catch(() => {});

function broadcast(msg) {
  for (const p of chatPorts) {
    try {
      p.postMessage(msg);
    } catch {
      chatPorts.delete(p);
    }
  }
}

function setStatus(s) {
  const next = { ok: s.ok, text: s.text, hint: s.hint || "" };
  if (next.ok === status.ok && next.text === status.text && next.hint === status.hint) return;
  status = next;
  broadcast({ type: "status", ...status });
}

async function loop() {
  if (looping) return;
  looping = true;
  try {
    while (chatPorts.size || watchPorts.size) {
      const known = version >= 0;
      const r = await call(
        "/v1/state",
        known ? { instance, since: version, wait: WAIT_MS } : {},
        WAIT_MS + 10_000,
      );
      if (!r.ok) {
        version = -1;
        appVersion = "";
        setStatus({ ok: false, text: r.error, hint: r.hint });
        await sleep(3000);
        continue;
      }
      if (!appVersion) {
        const h = await call("/v1/hello");
        if (h.ok && (h.protocol || 0) < NEED_PROTOCOL) {
          setStatus({ ok: false, text: "查价器版本太旧", hint: "这个插件要配 radar.10 以上的查价器（雷达版），换成新版查价器就好。" });
          await sleep(10_000);
          continue;
        }
        appVersion = h.ok ? h.version || "?" : "?";
      }
      setStatus({ ok: true, text: `已连上查价器 ${appVersion}`.trim() });
      if (r.unchanged) continue;
      instance = r.instance;
      version = r.version;
      state = r.state;
      if (state) {
        broadcast({ type: "state", state });
        runCommand(state.command);
      }
    }
  } finally {
    looping = false;
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === "chat") {
    chatPorts.add(port);
    port.postMessage({ type: "status", ...status });
    if (state) port.postMessage({ type: "state", state });
    port.onDisconnect.addListener(() => chatPorts.delete(port));
    port.onMessage.addListener(() => {}); // ping：让后台别睡着
    loop();
  } else if (port.name === "watch") {
    const tab = port.sender?.tab;
    const w = { rule: null, since: Date.now(), hits: 0, tabId: tab?.id, windowId: tab?.windowId };
    watchPorts.set(port, w);
    port.onDisconnect.addListener(() => {
      watchPorts.delete(port);
      reportWatches();
    });
    port.onMessage.addListener((m) => onWatchMessage(port, w, m));
    loop();
  }
});

// ------------------------------------------------------------------ 盯货

let lastReport = 0;

function reportWatches() {
  lastReport = Date.now();
  const watches = [...watchPorts.values()]
    .filter((w) => w.rule)
    .map((w) => ({ ...w.rule, since: w.since, hits: w.hits }));
  post("/v1/watch/status", { watches });
}

async function onWatchMessage(port, w, m) {
  if (m?.type === "rule") {
    w.rule = m.rule;
    w.since = Date.now();
    // 别让浏览器为了省内存把这个页面丢掉（丢掉了实时搜索就断了）
    if (w.tabId != null) chrome.tabs.update(w.tabId, { autoDiscardable: false }).catch(() => {});
    reportWatches();
  } else if (m?.type === "hits" && w.rule) {
    const listings = Array.isArray(m.listings) ? m.listings.slice(0, 30) : [];
    if (!listings.length) return;
    w.hits += listings.length;
    const r = await post("/v1/watch/hits", { rule: w.rule, listings });
    try {
      port.postMessage({ type: "sent", ok: r.ok, error: r.error, hits: w.hits });
    } catch {
      // 页面关了
    }
  } else if (m?.type === "stop") {
    w.rule = null;
    reportWatches();
  }
  if (Date.now() - lastReport > STATUS_EVERY_MS) reportWatches();
}

/** 把盯着某个搜索的页面切到前面，标出一条挂单。找不到页面就返回 false。 */
async function focusListing(ruleId, listingId) {
  for (const [port, w] of watchPorts) {
    if (w.rule?.ruleId !== ruleId) continue;
    try {
      if (w.tabId != null) await chrome.tabs.update(w.tabId, { active: true });
      if (w.windowId != null) await chrome.windows.update(w.windowId, { focused: true });
      port.postMessage({ type: "highlight", listingId });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

/** 游戏里点了「在浏览器里看」：随对话一起传过来，同一条只做一次，30 秒以前的不做。 */
function runCommand(cmd) {
  if (!cmd || cmd.kind !== "focus" || !(cmd.at > lastCommandAt)) return;
  lastCommandAt = cmd.at;
  chrome.storage.session?.set({ lastCommandAt }).catch(() => {});
  if (Date.now() - cmd.at > 30_000) return;
  focusListing(cmd.ruleId, cmd.listingId);
}

// ------------------------------------------------------------------ 一次性的请求

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    if (msg?.type === "hello") return call("/v1/hello");
    if (msg?.type === "ask") return post("/v1/ask", msg.ask);
    if (msg?.type === "reply") return post("/v1/reply", { id: String(msg.id || "") });
    if (msg?.type === "stop") return post("/v1/stop", {});
    if (msg?.type === "focus") {
      const ok = await focusListing(msg.ruleId, msg.listingId);
      return ok ? { ok: true } : { ok: false, error: "那个实时搜索页面已经关了" };
    }
    return { ok: false, error: "不认识的请求" };
  })().then(sendResponse);
  return true; // 异步回复
});
