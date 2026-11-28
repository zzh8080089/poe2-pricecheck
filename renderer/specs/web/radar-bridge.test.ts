// 雷达版：查价器和浏览器里的市集插件之间的本机连接（main/src/radar/bridge.ts）。
// 真的开一个本机端口，按真插件的样子发请求：Chrome / Edge 的插件有这个地址的访问权限时，GET 请求不带 Origin，
// POST 才带（2026-11-27 在真 Chrome 158 里量出来的），所以插件 0.4.0 起全用 POST。
import http from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BRIDGE_PROTOCOL,
  checkRequest,
  createBridge,
  listenErrorText,
  parseAsk,
  PLUGIN_HEADER,
  pluginVersionOf,
} from "../../../main/src/radar/bridge";
import { handoffFromPlugin } from "@/web/assistant/assistant-host";
import { bridgeStatusLine, useBridgeStatus } from "@/web/radar/bridge-status";
import { Host } from "@/web/background/IPC";
import type { BridgeStatus, ChatSnapshot } from "@ipc/radar";

vi.mock("electron", () => ({ app: { getVersion: () => "test" } }));

const EXT = "chrome-extension://hipkibmlokpbhmbcekaelnagfbhbjbld";
/** 真插件（0.4.0）发的 POST 带的头 */
const PLUGIN = {
  "origin": EXT,
  [PLUGIN_HEADER]: "0.4.0",
  "sec-fetch-site": "none",
  "sec-fetch-mode": "cors",
};
/** 老插件（0.3.x）读对话用的 GET：没有 Origin，也没有版本号 */
const OLD_GET = { "sec-fetch-site": "none", "sec-fetch-mode": "cors" };

type Sent = { name: string; payload: unknown };

function setup(port: number, now?: () => number) {
  const sent: Sent[] = [];
  const handlers = new Map<string, (p: unknown) => void>();
  const events = {
    onEventAnyClient: (name: string, cb: (p: unknown) => void) => {
      handlers.set(name, cb);
    },
    sendEventTo: (_t: string, ev: Sent) => {
      sent.push(ev);
    },
  };
  const b = createBridge(events as never, { port, version: "test", now });
  const ready = new Promise<void>((resolve) => {
    b.server.listen(port, "127.0.0.1", () => {
      b.setListening(true, null);
      resolve();
    });
  });
  function req(
    method: string,
    path: string,
    {
      headers = PLUGIN as Record<string, string>,
      body,
    }: { headers?: Record<string, string>; body?: unknown } = {},
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Promise<{ status: number; body: any; headers: http.IncomingHttpHeaders }> {
    return new Promise((resolve, reject) => {
      const r = http.request(
        `http://127.0.0.1:${port}${path}`,
        { method, headers: { ...headers, "content-type": "application/json" } },
        (res) => {
          let d = "";
          res.on("data", (c) => (d += c));
          res.on("end", () =>
            resolve({
              status: res.statusCode!,
              body: d ? JSON.parse(d) : null,
              headers: res.headers,
            }),
          );
        },
      );
      r.on("error", reject);
      if (body !== undefined)
        r.write(typeof body === "string" ? body : JSON.stringify(body));
      r.end();
    });
  }
  const statuses = () =>
    sent
      .filter((e) => e.name === "MAIN->CLIENT::bridge-status")
      .map((e) => e.payload as BridgeStatus);
  open.push(b.server);
  return { b, sent, handlers, ready, req, statuses };
}

const open: http.Server[] = [];
afterEach(async () => {
  await Promise.all(
    open.splice(0).map((s) => new Promise((resolve) => s.close(resolve))),
  );
});

const snap = (n: number): ChatSnapshot => ({
  busy: false,
  error: null,
  spentYuan: 0,
  turns: [{ id: n, role: "user", text: `第${n}句` }],
  watches: [],
  command: null,
  radarSite: "",
  mood: "calm",
});

describe("本机连接：认不认这个请求", () => {
  it("只认本机地址和我们插件；没有来源的 GET 认成老版插件", () => {
    const allow = (o: string | undefined) => o === EXT;
    const h = (x: Record<string, string>) => ({
      host: "127.0.0.1:41427",
      ...x,
    });
    expect(checkRequest(h({ origin: EXT }), 41427, allow)).toBe("ok");
    expect(
      checkRequest({ host: "evil.test:41427", origin: EXT }, 41427, allow),
    ).toBe("forbidden");
    expect(
      checkRequest(h({ origin: "https://www.pathofexile.com" }), 41427, allow),
    ).toBe("forbidden");
    expect(checkRequest(h(OLD_GET), 41427, allow)).toBe("old-plugin");
    // 地址栏里直接打开（navigate）、什么都不带：拒绝
    expect(
      checkRequest(
        h({ "sec-fetch-site": "none", "sec-fetch-mode": "navigate" }),
        41427,
        allow,
      ),
    ).toBe("forbidden");
    expect(checkRequest(h({}), 41427, allow)).toBe("forbidden");
    expect(pluginVersionOf("0.4.0")).toBe("0.4.0");
    expect(pluginVersionOf(["0.4.1"])).toBe("0.4.1");
    expect(pluginVersionOf("<script>")).toBeNull();
    expect(pluginVersionOf(undefined)).toBeNull();
  });

  it("雷达网站上的一件、一页也能交给助手", () => {
    expect(
      parseAsk({
        kind: "radar-item",
        title: "时空之物",
        text: "雷达里的 key：x",
        question: "",
      }),
    ).toMatchObject({ kind: "radar-item" });
    expect(
      parseAsk({ kind: "radar-page", text: "1. a", question: "q" }),
    ).toMatchObject({ kind: "radar-page" });
    expect(parseAsk({ kind: "radar", text: "x" })).toEqual({
      error: "格式不对：kind",
    });
  });

  it("端口开不起来的原因说成人话", () => {
    expect(
      listenErrorText(
        Object.assign(new Error("x"), { code: "EADDRINUSE" }),
        41427,
      ),
    ).toContain("被别的程序占用");
    expect(
      listenErrorText(Object.assign(new Error("x"), { code: "EACCES" }), 41427),
    ).toContain("系统保留");
  });
});

describe("本机连接：插件读对话", () => {
  it("老版插件的 GET 被拒并告诉它换新版；新版插件用 POST 读得到", async () => {
    const { ready, req, statuses } = setup(41491);
    await ready;
    let r = await req("GET", "/v1/state", { headers: OLD_GET });
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ code: "old-plugin" });
    expect(r.body.error).toContain("0.4.0");
    expect(statuses().at(-1)).toMatchObject({
      listening: true,
      oldPlugin: true,
    });

    r = await req("POST", "/v1/hello");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      ok: true,
      version: "test",
      protocol: BRIDGE_PROTOCOL,
    });
    expect(r.headers["access-control-allow-origin"]).toBe(EXT);
    // 新版插件连上来以后就不算「老版」了
    expect(statuses().at(-1)).toMatchObject({
      oldPlugin: false,
      plugin: "0.4.0",
      connected: true,
    });

    r = await req("POST", "/v1/state");
    expect(r.body).toMatchObject({ ok: true, version: 0, state: null });

    // 网页来的 POST 也不行
    r = await req("POST", "/v1/state", {
      headers: { origin: "https://evil.test" },
    });
    expect(r.status).toBe(403);
    // 预检（万一浏览器要）允许带版本号的头
    r = await req("OPTIONS", "/v1/state", { headers: { origin: EXT } });
    expect(r.status).toBe(204);
    expect(String(r.headers["access-control-allow-headers"])).toContain(
      PLUGIN_HEADER,
    );
  });

  it("POST 长轮询：手上是最新的就等，有变化马上回；超时回 unchanged；查价器重启过就回整段", async () => {
    const { ready, req, handlers } = setup(41492);
    await ready;
    const first = await req("POST", "/v1/state", { body: {} });
    const inst = first.body.instance as string;
    const t0 = Date.now();
    const waiting = req("POST", "/v1/state", {
      body: { instance: inst, since: 0, wait: 5000 },
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    handlers.get("CLIENT->MAIN::assistant-state")!(snap(1));
    let r = await waiting;
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(r.body.version).toBe(1);
    expect(r.body.state.turns[0].text).toBe("第1句");

    r = await req("POST", "/v1/state", {
      body: { instance: inst, since: 1, wait: 300 },
    });
    expect(r.body).toMatchObject({ unchanged: true, version: 1 });

    r = await req("POST", "/v1/state", {
      body: { instance: "other", since: 1, wait: 5000 },
    });
    expect(r.body.state.turns[0].id).toBe(1);

    // 带 Origin 的 GET 还认（有的浏览器会带）
    r = await req("GET", `/v1/state?instance=${inst}&since=0&wait=5000`, {
      headers: { origin: EXT },
    });
    expect(r.body.version).toBe(1);
  });

  it("在浏览器里问：POST 提问、POST 取回答", async () => {
    const { ready, req, handlers, sent } = setup(41493);
    await ready;
    let r = await req("POST", "/v1/ask", {
      body: {
        kind: "radar-item",
        title: "时空之物",
        text: "雷达里的 key：unique/x",
        question: "值不值？",
      },
    });
    expect(r.status).toBe(200);
    const id = r.body.askId as string;
    expect(
      sent.find((e) => e.name === "MAIN->CLIENT::assistant-ask")?.payload,
    ).toMatchObject({ askId: id, kind: "radar-item" });
    handlers.get("CLIENT->MAIN::assistant-reply")!({
      askId: id,
      text: "**别买**",
      done: true,
    });
    r = await req("POST", "/v1/reply", { body: { id } });
    expect(r.body).toEqual({ text: "**别买**", done: true });
    r = await req("POST", "/v1/reply", { body: { id: "nope" } });
    expect(r.status).toBe(404);
    r = await req("POST", "/v1/ask", { body: "{bad" });
    expect(r.status).toBe(400);
  });
});

describe("本机连接：插件连着没有（设置页上显示）", () => {
  it("等着的时候算连着；没人再来问，过一会儿就算没连着；查价器来问就马上报", async () => {
    let t = 1_000_000;
    const { ready, req, handlers, statuses, b } = setup(41494, () => t);
    await ready;
    expect(b.bridgeStatus()).toMatchObject({
      listening: true,
      connected: false,
      lastSeen: null,
      plugin: null,
    });
    const first = await req("POST", "/v1/state");
    const waiting = req("POST", "/v1/state", {
      body: { instance: first.body.instance, since: 0, wait: 300 },
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    t += 120_000; // 就算很久没新请求，正在等的也算连着
    expect(b.bridgeStatus()).toMatchObject({
      connected: true,
      plugin: "0.4.0",
    });
    await waiting;
    expect(b.bridgeStatus().connected).toBe(false);
    expect(b.bridgeStatus().lastSeen).toBe(1_000_000);

    const before = statuses().length;
    handlers.get("CLIENT->MAIN::bridge-status")!(undefined);
    expect(statuses().length).toBe(before + 1);

    b.setListening(false, "端口 41427 被别的程序占用了");
    expect(statuses().at(-1)).toMatchObject({
      listening: false,
      error: "端口 41427 被别的程序占用了",
    });
  });

  it("设置页上的那一行字", () => {
    const base: BridgeStatus = {
      listening: true,
      error: null,
      port: 41427,
      connected: false,
      lastSeen: null,
      plugin: null,
      oldPlugin: false,
    };
    expect(bridgeStatusLine(null).tone).toBe("idle");
    expect(bridgeStatusLine({ ...base }).text).toContain("还没连过");
    expect(
      bridgeStatusLine({
        ...base,
        connected: true,
        plugin: "0.4.0",
        lastSeen: 1,
      }),
    ).toMatchObject({
      tone: "ok",
      text: expect.stringContaining("插件 0.4.0"),
    });
    expect(
      bridgeStatusLine({ ...base, lastSeen: 0 }, 5 * 60_000).text,
    ).toContain("5 分钟前");
    expect(bridgeStatusLine({ ...base, oldPlugin: true }).tone).toBe("warn");
    expect(
      bridgeStatusLine({ ...base, listening: false, error: "端口被占用" }),
    ).toMatchObject({
      tone: "bad",
      text: expect.stringContaining("端口被占用"),
    });
  });

  it("设置页第一次打开时问主程序一次，之后跟着主程序报的变", () => {
    vi.mocked(Host.onEvent).mockClear();
    vi.mocked(Host.sendEvent).mockClear();
    const status = useBridgeStatus();
    expect(Host.sendEvent).toHaveBeenCalledWith({
      name: "CLIENT->MAIN::bridge-status",
      payload: undefined,
    });
    const call = vi
      .mocked(Host.onEvent)
      .mock.calls.find((c) => c[0] === "MAIN->CLIENT::bridge-status")!;
    (call[1] as (s: BridgeStatus) => void)({
      listening: true,
      error: null,
      port: 41427,
      connected: true,
      lastSeen: 1,
      plugin: "0.4.0",
      oldPlugin: false,
    });
    expect(status.value?.plugin).toBe("0.4.0");
  });
});

describe("雷达网站发来的东西", () => {
  it("一件：带 key，告诉 AI 可以用 item_detail 查；一页：前几行", () => {
    const item = handoffFromPlugin({
      askId: "a",
      kind: "radar-item",
      title: "时空之物",
      text: "雷达里的 key：unique/Temporalis\n现价 6000 神圣石",
      question: "值不值？",
    })!;
    expect(item.from).toBe("雷达网站");
    expect(item.title).toBe("时空之物");
    expect(item.text).toContain("item_detail");
    expect(item.text).toContain("unique/Temporalis");
    const page = handoffFromPlugin({
      askId: "b",
      kind: "radar-page",
      title: "",
      text: "1. 时空之物（key：x）",
      question: "",
    })!;
    expect(page.title).toBe("雷达网站这一页");
    expect(page.text).toContain("1. 时空之物");
  });
});
