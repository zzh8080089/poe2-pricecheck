// 雷达版：给浏览器里的「市集插件」用的本机连接。
// - 只听本机 127.0.0.1 的固定端口，局域网和外网都连不上；
// - 只认我们自己插件的来源（Origin: chrome-extension://<插件编号>），网页和别的插件发来的请求一律拒绝。
//   Chrome / Edge 的插件对这个地址有访问权限时，GET 请求根本不带 Origin（POST 才带），
//   所以插件 0.4.0 起所有请求都用 POST；0.3.x 及以前用 GET 读对话，一直被拒，插件里就看不到对话（2026-11-27 修）。
// - 插件能做的事：把交易站页面上的挂单或一句话交给助手、在浏览器里看同一段对话（/v1/state）、
//   让助手停下；把玩家「让大肥鱼盯着」的实时搜索页面上新来的挂单交给助手判断（/v1/watch/*）。
//   查价器不会通过它去请求交易站，插件也不会替玩家搜索、翻页。
import http from "node:http";
import { randomUUID } from "node:crypto";
import { app } from "electron";
import type { AssistantAsk } from "../../../ipc/types";
import type {
  BridgeStatus,
  ChatSnapshot,
  WatchHits,
  WatchListing,
  WatchRule,
  WatchStatusReport,
} from "../../../ipc/radar";
import type { ServerEvents } from "../server";
import type { Logger } from "../RemoteLogger";

export const BRIDGE_PORT = 41427;
/** 本机连接的版本：插件靠它判断查价器是不是太旧（没有这个字段的是 radar.9 及以前） */
export const BRIDGE_PROTOCOL = 2;
/** 插件在每个请求里带上自己的版本号 */
export const PLUGIN_HEADER = "x-radar-plugin";
/** 多久没收到插件的请求就当它没连着（毫秒）：插件开着聊天窗口时最多 25 秒问一次 */
const CONNECTED_MS = 40_000;
/** 我们插件的编号（由插件 manifest.json 里的 key 决定，解压安装时也不变） */
export const EXTENSION_IDS = ["hipkibmlokpbhmbcekaelnagfbhbjbld"];

const MAX_BODY = 96 * 1024;
const LIMITS = { title: 200, text: 60_000, question: 2000 };
const KEEP_REPLIES = 20;
/** 浏览器等新消息最多等多久（毫秒），到时候回一句「没变」再重新等 */
const MAX_WAIT_MS = 25_000;
/** 一次最多交几条新货、最多报几个正在盯的搜索 */
const MAX_LISTINGS = 30;
const MAX_WATCHES = 12;

export interface ReplyState {
  text: string;
  done: boolean;
  error?: string;
}

/** 请求是不是我们插件发来的（Edge 和 Chrome 的插件来源都是 chrome-extension://编号）。 */
export function isAllowedOrigin(
  origin: string | undefined,
  ids: readonly string[] = EXTENSION_IDS,
): boolean {
  if (!origin) return false;
  const m = /^(?:chrome-extension|extension):\/\/([a-p]{32})$/.exec(origin);
  return !!m && ids.includes(m[1]);
}

/** Host 只能是本机地址（防止别的网站把域名解析到 127.0.0.1 来访问）。 */
export function isLocalHost(host: string | undefined, port: number): boolean {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

/**
 * 这个请求接不接：ok 接；old-plugin 是老版插件（GET 请求不带 Origin，接不了，告诉它该换新版了）；forbidden 拒绝。
 * Sec-Fetch-* 是浏览器自己加的，网页改不了：site 是 none、mode 是 cors 只会是插件发的（地址栏打开是 navigate）。
 */
export function checkRequest(
  headers: http.IncomingHttpHeaders,
  port: number,
  allowOrigin: (origin: string | undefined) => boolean,
): "ok" | "old-plugin" | "forbidden" {
  if (!isLocalHost(headers.host, port)) return "forbidden";
  if (allowOrigin(headers.origin)) return "ok";
  if (
    !headers.origin &&
    headers["sec-fetch-site"] === "none" &&
    headers["sec-fetch-mode"] === "cors"
  ) {
    return "old-plugin";
  }
  return "forbidden";
}

/** 插件报的版本号（只留数字和点，太长的不要） */
export function pluginVersionOf(
  v: string | string[] | undefined,
): string | null {
  const s = Array.isArray(v) ? v[0] : v;
  return s && /^[0-9][0-9.]{0,15}$/.test(s) ? s : null;
}

const str = (v: unknown, max: number) =>
  typeof v === "string" ? v.slice(0, max).trim() : "";

/** 检查插件发来的提问，不对就返回原因。 */
export function parseAsk(
  body: unknown,
): Omit<AssistantAsk, "askId"> | { error: string } {
  if (!body || typeof body !== "object") return { error: "格式不对" };
  const b = body as Record<string, unknown>;
  const kind = b.kind;
  if (
    kind !== "listing" &&
    kind !== "page" &&
    kind !== "text" &&
    kind !== "radar-item" &&
    kind !== "radar-page"
  ) {
    return { error: "格式不对：kind" };
  }
  const question = str(b.question, LIMITS.question);
  const text = str(b.text, LIMITS.text);
  if (!question && !text) return { error: "没有内容" };
  return { kind, title: str(b.title, LIMITS.title), text, question };
}

function parseRule(v: unknown): WatchRule | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const rule: WatchRule = {
    ruleId: str(r.ruleId, 80),
    name: str(r.name, 80),
    note: str(r.note, 500),
    league: str(r.league, 80),
    searchId: str(r.searchId, 80),
    url: str(r.url, 500),
  };
  return rule.ruleId && rule.searchId ? rule : null;
}

function parseListing(v: unknown): WatchListing | null {
  if (!v || typeof v !== "object") return null;
  const l = v as Record<string, unknown>;
  const listing: WatchListing = {
    id: str(l.id, 120),
    title: str(l.title, 200),
    text: str(l.text, 3000),
    price: str(l.price, 120),
    listed: str(l.listed, 80),
  };
  return listing.id && (listing.title || listing.text) ? listing : null;
}

/** 检查实时搜索页面交来的新货。 */
export function parseWatchHits(body: unknown): WatchHits | { error: string } {
  if (!body || typeof body !== "object") return { error: "格式不对" };
  const b = body as Record<string, unknown>;
  const rule = parseRule(b.rule);
  if (!rule) return { error: "格式不对：rule" };
  const listings = (Array.isArray(b.listings) ? b.listings : [])
    .slice(0, MAX_LISTINGS)
    .map(parseListing)
    .filter((l): l is WatchListing => l != null);
  if (!listings.length) return { error: "没有新货" };
  return { rule, listings };
}

/** 检查插件报来的「正在盯哪些搜索」。 */
export function parseWatchStatus(
  body: unknown,
): WatchStatusReport | { error: string } {
  if (!body || typeof body !== "object") return { error: "格式不对" };
  const list = (body as Record<string, unknown>).watches;
  if (!Array.isArray(list)) return { error: "格式不对：watches" };
  const watches: WatchStatusReport["watches"] = [];
  for (const w of list.slice(0, MAX_WATCHES)) {
    const rule = parseRule(w);
    if (!rule) continue;
    const o = w as Record<string, unknown>;
    const num = (x: unknown) =>
      typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : 0;
    watches.push({ ...rule, since: num(o.since), hits: num(o.hits) });
  }
  return { watches };
}

type Respond = (status: number, data: unknown) => void;

export function createBridge(
  events: ServerEvents,
  opts: {
    port?: number;
    ids?: readonly string[];
    version?: string;
    /** 只给测试用：换一种检查来源的办法（比如认本机的测试网页） */
    allowOrigin?: (origin: string | undefined) => boolean;
    /** 只给测试用：现在几点（毫秒） */
    now?: () => number;
  } = {},
) {
  const port = opts.port ?? BRIDGE_PORT;
  const ids = opts.ids ?? EXTENSION_IDS;
  const allowOrigin = opts.allowOrigin ?? ((o) => isAllowedOrigin(o, ids));
  const now = opts.now ?? Date.now;
  const replies = new Map<string, ReplyState>();

  // 对话的最新样子：每变一次 version 加 1；instance 每次启动都不一样（浏览器借此知道查价器重启了）
  const instance = randomUUID().slice(0, 8);
  let version = 0;
  let snapshot: ChatSnapshot | null = null;
  const waiters = new Set<{ respond: Respond; timer: NodeJS.Timeout }>();

  const stateBody = () => ({ ok: true, instance, version, state: snapshot });

  // ---------------------------------------------------------------- 插件连着没有（设置页上显示）
  let listening = false;
  let listenError: string | null = null;
  let lastSeen: number | null = null;
  let plugin: string | null = null;
  let oldPluginAt: number | null = null;
  let sentKey = "";

  function bridgeStatus(): BridgeStatus {
    const t = now();
    return {
      listening,
      error: listenError,
      port,
      connected:
        waiters.size > 0 || (lastSeen != null && t - lastSeen < CONNECTED_MS),
      lastSeen,
      plugin,
      oldPlugin:
        oldPluginAt != null && (lastSeen == null || oldPluginAt >= lastSeen),
    };
  }

  /** 有变化才报（lastSeen 每个请求都变，只靠它不报）；force：查价器那边来问了 */
  function reportStatus(force = false) {
    const s = bridgeStatus();
    const key = JSON.stringify({ ...s, lastSeen: null });
    if (!force && key === sentKey) return;
    sentKey = key;
    events.sendEventTo("broadcast", {
      name: "MAIN->CLIENT::bridge-status",
      payload: s,
    });
  }
  // 插件不再来问了（聊天窗口都关了）：过一会儿就算没连着
  const statusTimer = setInterval(() => {
    reportStatus();
  }, 5000);
  statusTimer.unref();

  function setListening(ok: boolean, error: string | null) {
    listening = ok;
    listenError = error;
    reportStatus();
  }

  events.onEventAnyClient("CLIENT->MAIN::bridge-status", () => {
    reportStatus(true);
  });

  events.onEventAnyClient("CLIENT->MAIN::assistant-reply", (r) => {
    if (!replies.has(r.askId)) return;
    replies.set(r.askId, { text: r.text, done: r.done, error: r.error });
  });

  events.onEventAnyClient("CLIENT->MAIN::assistant-state", (s) => {
    snapshot = s;
    version++;
    const body = stateBody();
    for (const w of waiters) {
      clearTimeout(w.timer);
      w.respond(200, body);
    }
    waiters.clear();
  });

  function send(
    res: http.ServerResponse,
    status: number,
    data: unknown,
    origin?: string,
  ) {
    if (res.writableEnded) return;
    res.statusCode = status;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.setHeader("cache-control", "no-store");
    if (origin) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("vary", "Origin");
    }
    res.end(JSON.stringify(data));
  }

  /** 读请求里的 JSON（太大就断开；什么都没发就当是 {}）。 */
  function readJson(
    req: http.IncomingMessage,
    respond: Respond,
    then: (body: unknown) => void,
  ) {
    let size = 0;
    const chunks: Buffer[] = [];
    let tooBig = false;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        tooBig = true;
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (tooBig) return;
      const raw = Buffer.concat(chunks).toString("utf-8").trim();
      let body: unknown;
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        respond(400, { error: "格式不对" });
        return;
      }
      then(body);
    });
  }

  const server = http.createServer((req, res) => {
    const origin = req.headers.origin;
    const check = checkRequest(req.headers, port, allowOrigin);
    if (check === "old-plugin") {
      oldPluginAt = now();
      reportStatus();
      send(res, 403, {
        error: "市集插件版本太旧，读不到对话：换成新版插件（0.4.0 以上）",
        code: "old-plugin",
      });
      return;
    }
    if (check !== "ok") {
      send(res, 403, { error: "只接受流放2雷达助手插件的请求" });
      return;
    }
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const respond: Respond = (status, data) => {
      send(res, status, data, origin);
    };

    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.setHeader("access-control-allow-origin", origin!);
      res.setHeader("access-control-allow-methods", "GET, POST");
      res.setHeader(
        "access-control-allow-headers",
        `content-type, ${PLUGIN_HEADER}`,
      );
      res.setHeader("access-control-allow-private-network", "true");
      res.setHeader("vary", "Origin");
      res.end();
      return;
    }

    // 新版插件每个请求都带版本号；不带的是老版（它发的提问还能用，只是读不到对话）
    const v = pluginVersionOf(req.headers[PLUGIN_HEADER]);
    if (v) {
      lastSeen = now();
      plugin = v;
    } else {
      oldPluginAt = now();
    }
    reportStatus();

    /** 读的参数：POST 在 JSON 里（插件 0.4.0 起），GET 在地址里（带 Origin 的浏览器才能用） */
    const withParams = (then: (p: Record<string, unknown>) => void) => {
      if (req.method === "GET") {
        then(Object.fromEntries(url.searchParams));
      } else if (req.method === "POST") {
        readJson(req, respond, (b) => {
          then(
            b && typeof b === "object" ? (b as Record<string, unknown>) : {},
          );
        });
      } else {
        respond(405, { error: "不支持这种请求" });
      }
    };
    const path = url.pathname;

    if (path === "/v1/hello") {
      withParams(() => {
        respond(200, {
          ok: true,
          app: "Exiled Exchange 2 Radar",
          version: opts.version ?? "",
          protocol: BRIDGE_PROTOCOL,
        });
      });
      return;
    }

    if (path === "/v1/state") {
      withParams((p) => {
        // 浏览器手上的就是最新的：等到有变化（最多 wait 毫秒）再回
        const same =
          String(p.instance ?? "") === instance &&
          String(p.since ?? "") === String(version);
        const wait = Math.min(Math.max(Number(p.wait) || 0, 0), MAX_WAIT_MS);
        if (!same || !wait) {
          respond(200, stateBody());
          return;
        }
        const w = {
          respond,
          timer: setTimeout(() => {
            waiters.delete(w);
            respond(200, { ok: true, instance, version, unchanged: true });
          }, wait),
        };
        waiters.add(w);
        reportStatus();
        res.on("close", () => {
          clearTimeout(w.timer);
          waiters.delete(w);
        });
      });
      return;
    }

    if (path === "/v1/reply") {
      withParams((p) => {
        const r = replies.get(typeof p.id === "string" ? p.id : "");
        if (!r) {
          respond(404, { error: "没有这个提问" });
        } else {
          respond(200, r);
        }
      });
      return;
    }

    const route = `${req.method} ${path}`;

    if (route === "POST /v1/ask") {
      readJson(req, respond, (body) => {
        const ask = parseAsk(body);
        if ("error" in ask) {
          respond(400, ask);
          return;
        }
        const askId = randomUUID();
        replies.set(askId, { text: "", done: false });
        while (replies.size > KEEP_REPLIES) {
          replies.delete(replies.keys().next().value!);
        }
        events.sendEventTo("broadcast", {
          name: "MAIN->CLIENT::assistant-ask",
          payload: { askId, ...ask },
        });
        respond(200, { ok: true, askId });
      });
      return;
    }

    if (route === "POST /v1/stop") {
      events.sendEventTo("broadcast", {
        name: "MAIN->CLIENT::assistant-control",
        payload: { action: "stop" },
      });
      respond(200, { ok: true });
      return;
    }

    if (route === "POST /v1/watch/hits") {
      readJson(req, respond, (body) => {
        const hits = parseWatchHits(body);
        if ("error" in hits) {
          respond(400, hits);
          return;
        }
        events.sendEventTo("broadcast", {
          name: "MAIN->CLIENT::watch-hits",
          payload: hits,
        });
        respond(200, { ok: true });
      });
      return;
    }

    if (route === "POST /v1/watch/status") {
      readJson(req, respond, (body) => {
        const report = parseWatchStatus(body);
        if ("error" in report) {
          respond(400, report);
          return;
        }
        events.sendEventTo("broadcast", {
          name: "MAIN->CLIENT::watch-status",
          payload: report,
        });
        respond(200, { ok: true });
      });
      return;
    }

    respond(404, { error: "没有这个地址" });
  });
  server.on("close", () => {
    clearInterval(statusTimer);
  });

  return { server, port, replies, instance, setListening, bridgeStatus };
}

/** 端口开不起来的原因，说成玩家看得懂的话。 */
export function listenErrorText(
  e: NodeJS.ErrnoException,
  port: number,
): string {
  if (e.code === "EADDRINUSE") {
    return `端口 ${port} 被别的程序占用了（可能是另一个查价器还开着）`;
  }
  if (e.code === "EACCES") {
    return `Windows 不让用端口 ${port}（可能被系统保留了）`;
  }
  return e.message;
}

/** 查价器启动时调用一次；端口开不起来就只记一条日志、设置页上说一声，查价器照常用。 */
export function startRadarBridge(events: ServerEvents, logger: Logger) {
  const bridge = createBridge(events, { version: app.getVersion() });
  bridge.server.on("error", (e: NodeJS.ErrnoException) => {
    bridge.setListening(false, listenErrorText(e, bridge.port));
    logger.write(
      `error [雷达版] 市集插件的本机连接没开起来（端口 ${bridge.port}）：${e.message}`,
    );
  });
  bridge.server.listen(bridge.port, "127.0.0.1", () => {
    bridge.setListening(true, null);
    logger.write(`info [雷达版] 市集插件的本机连接：127.0.0.1:${bridge.port}`);
  });
  return bridge;
}
