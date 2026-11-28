// 雷达版：大肥鱼的语音，主程序这边。
// - 说话键：一直开着的 uiohook 监听（不走原版的快捷键，因为要知道什么时候松开）。
//   只在游戏或者浮窗在前面时才算，报给浮窗；不往游戏里按任何键。这个键游戏里也会收到，所以要选游戏里没用的键。
// - 语音进程（voice-worker.ts）：浮窗要听写或者要念一句时才启动，优先级调低（游戏先用 CPU），
//   空闲 IDLE_MS 就关掉，加载的模型和内存全部还回去。
// - 麦克风权限：只给我们自己的浮窗页面开声音（不给摄像头）；别的权限照原版。
import { app, session, utilityProcess } from "electron";
import type { UtilityProcess } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { uIOhook, UiohookKey } from "uiohook-napi";
import type { UiohookKeyboardEvent, UiohookMouseEvent } from "uiohook-napi";
import type { ServerEvents } from "../server";
import type { Logger } from "../RemoteLogger";
import type { GameWindow } from "../windowing/GameWindow";
import type { OverlayWindow } from "../windowing/OverlayWindow";

/** 多久没用就关掉语音进程 */
const IDLE_MS = 3 * 60_000;
/** 一次听写最多等多久 */
const ASR_TIMEOUT_MS = 30_000;
/** 念一句最多等多久：第一次要先加载模型，慢一点的电脑、游戏占着 CPU 时会久一些 */
const TTS_TIMEOUT_MS = 60_000;
/** 语音包没找到时回给浮窗的话（浮窗看到这句就不提示，免得免安装版没放语音包的人一直被提醒） */
export const VOICE_NOT_INSTALLED = "没装大肥鱼语音包";

type WorkerRequest =
  | { type: "asr"; id: number; pcm: string }
  | { type: "tts"; id: number; text: string }
  | { type: "warm"; id: number };
interface WorkerReply {
  id?: number;
  ready?: boolean;
  /** 语音进程要写进「調試」的一行 */
  log?: string;
  text?: string;
  pcm?: string;
  sampleRate?: number;
  error?: string;
}

/** 找语音包的地方：装好的程序在 resources 里，免安装版可以放在 exe 旁边，开发时在 main/vendor。 */
export function voiceRoots(): string[] {
  return [
    process.env.RADAR_VOICE_ROOT,
    app.isPackaged ? process.resourcesPath : path.join(__dirname, "../vendor"),
    process.env.PORTABLE_EXECUTABLE_DIR &&
      path.join(process.env.PORTABLE_EXECUTABLE_DIR, "大肥鱼语音包"),
    path.join(app.getPath("userData"), "大肥鱼语音包"),
  ].filter((r): r is string => Boolean(r));
}

/** 语音包和 sherpa-onnx 在哪（voiceRoots 里第一个文件齐全的） */
export function findVoiceFiles(): {
  root: string;
  voiceDir: string;
  sherpaDir: string;
} | null {
  const plat = `${process.platform === "win32" ? "win" : process.platform}-${process.arch}`;
  for (const root of voiceRoots()) {
    const voiceDir = path.join(root, "voice");
    const sherpaDir = path.join(root, "sherpa");
    const addon = path.join(
      sherpaDir,
      `sherpa-onnx-${plat}`,
      "sherpa-onnx.node",
    );
    if (
      fs.existsSync(path.join(voiceDir, "voice.json")) &&
      fs.existsSync(addon)
    ) {
      return { root, voiceDir, sherpaDir };
    }
  }
  return null;
}

// ------------------------------------------------------------------ 说话键

/** 退出码：Windows 上崩溃是很大的数（比如 3221225477 = 0xC0000005，内存访问出错），写成十六进制好查 */
export function exitCodeText(code: number): string {
  return code > 255 || code < 0
    ? `0x${(code >>> 0).toString(16).toUpperCase()}`
    : String(code);
}

/** 设置里的键名 → uiohook 认的键码；鼠标侧键是 Mouse4 / Mouse5 */
export function parseTalkKey(
  name: string | null | undefined,
): { kind: "key"; code: number } | { kind: "mouse"; button: number } | null {
  if (!name) return null;
  const m = /^Mouse([3-5])$/.exec(name);
  if (m) return { kind: "mouse", button: Number(m[1]) };
  const code = (UiohookKey as Record<string, number>)[name];
  return typeof code === "number" ? { kind: "key", code } : null;
}

export class RadarVoice {
  private child: UtilityProcess | null = null;
  private ready: Promise<void> | null = null;
  private idle: ReturnType<typeof setTimeout> | null = null;
  private waiting = new Map<
    number,
    { resolve: (r: WorkerReply) => void; timer: ReturnType<typeof setTimeout> }
  >();

  private nextId = 1;
  private talk: ReturnType<typeof parseTalkKey> = null;
  private talkDown = false;
  /** 「没找到语音包」已经写进「調試」了（每次打开查价器只写一次） */
  private warnedMissing = false;
  /** 上次写进「調試」的语音包位置 */
  private loggedRoot = "";

  constructor(
    private server: ServerEvents,
    private logger: Logger,
    private poeWindow: GameWindow,
    private overlay: OverlayWindow,
  ) {
    server.onEventAnyClient("CLIENT->MAIN::voice-asr", (e) => {
      const t0 = Date.now();
      void this.ask({ type: "asr", id: 0, pcm: e.pcm }).then((r) => {
        this.logResult("听写", Date.now() - t0, r.error);
        server.sendEventTo("broadcast", {
          name: "MAIN->CLIENT::voice-asr",
          payload: { id: e.id, text: r.text, error: r.error },
        });
      });
    });
    server.onEventAnyClient("CLIENT->MAIN::voice-tts", (e) => {
      const t0 = Date.now();
      void this.ask({ type: "tts", id: 0, text: e.text }).then((r) => {
        this.logResult("念一句", Date.now() - t0, r.error);
        server.sendEventTo("broadcast", {
          name: "MAIN->CLIENT::voice-tts",
          payload: {
            id: e.id,
            pcm: r.pcm,
            sampleRate: r.sampleRate,
            error: r.error,
          },
        });
      });
    });

    // 玩家刚发问：先把念的模型加载好，回答出来时马上能念（加载要零点几秒到一两秒）
    server.onEventAnyClient("CLIENT->MAIN::voice-warm", () => {
      void this.ask({ type: "warm", id: 0 }).then((r) => {
        if (r.error && r.error !== VOICE_NOT_INSTALLED)
          this.logger.write(`warn [voice] 提前加载念的模型失败：${r.error}`);
      });
    });

    uIOhook.on("keydown", (e) => {
      this.onKey(e, true);
    });
    uIOhook.on("keyup", (e) => {
      this.onKey(e, false);
    });
    uIOhook.on("mousedown", (e) => {
      this.onMouse(e, true);
    });
    uIOhook.on("mouseup", (e) => {
      this.onMouse(e, false);
    });
    // 退出查价器时把语音进程一起关掉：不然语音包里的 .dll 还被占着，文件夹删不掉
    app.on("will-quit", () => {
      this.stop();
    });
  }

  /** 每次听写 / 念一句的结果写进「調試」：玩家说没声音时，看这里就知道卡在哪一步 */
  private logResult(what: string, ms: number, error?: string) {
    const s = (ms / 1000).toFixed(1);
    if (!error) this.logger.write(`info [voice] ${what}：${s} 秒`);
    // 没找到语音包在 start() 里只写一次，不每句都写
    else if (error !== VOICE_NOT_INSTALLED)
      this.logger.write(`error [voice] ${what}失败（${s} 秒）：${error}`);
  }

  updateTalkKey(name: string | null | undefined) {
    this.talk = parseTalkKey(name);
    if (this.talkDown) this.press(false);
  }

  /** 游戏或者浮窗在前面（在别的程序里打字时按到这个键不算） */
  private inGame() {
    return this.poeWindow.isActive || this.overlay.isInteractable;
  }

  private onKey(e: UiohookKeyboardEvent, down: boolean) {
    const t = this.talk;
    if (t?.kind !== "key" || e.keycode !== t.code) return;
    // 和 Ctrl / Alt / Win 一起按的是别的快捷键
    if (down && (e.ctrlKey || e.altKey || e.metaKey)) return;
    this.press(down);
  }

  private onMouse(e: UiohookMouseEvent, down: boolean) {
    const t = this.talk;
    if (t?.kind !== "mouse" || e.button !== t.button) return;
    this.press(down);
  }

  private press(down: boolean) {
    // 按住不放时系统会一直重复「按下」：只报第一次
    if (down === this.talkDown) return;
    if (down && !this.inGame()) return;
    this.talkDown = down;
    this.server.sendEventTo("broadcast", {
      name: "MAIN->CLIENT::voice-key",
      payload: { down },
    });
  }

  // ---------------- 语音进程

  private async start(): Promise<void> {
    if (this.ready) {
      await this.ready;
      return;
    }
    const files = findVoiceFiles();
    if (!files) {
      if (!this.warnedMissing) {
        this.warnedMissing = true;
        this.logger.write(
          `warn [voice] ${VOICE_NOT_INSTALLED}，找过这些地方：${voiceRoots().join("；")}`,
        );
      }
      await Promise.reject(new Error(VOICE_NOT_INSTALLED));
      return;
    }
    if (files.root !== this.loggedRoot) {
      this.loggedRoot = files.root;
      this.logger.write(`info [voice] 语音包在：${files.root}`);
    }
    const child = utilityProcess.fork(
      path.join(__dirname, "voice-worker.js"),
      [],
      {
        serviceName: "大肥鱼语音",
        stdio: "pipe",
        env: {
          ...process.env,
          RADAR_SHERPA_DIR: files.sherpaDir,
          RADAR_VOICE_DIR: files.voiceDir,
          RADAR_VOICE_THREADS: "2",
        },
      },
    );
    this.child = child;
    // 输出接了管道就要读走，不然积多了会卡住语音进程
    child.stdout?.on("data", () => {});
    child.stderr?.on("data", (d: Buffer) => {
      this.logger.write(`warn [voice] ${d.toString().trim().slice(0, 500)}`);
    });
    let started = false;
    this.ready = new Promise<void>((resolve, reject) => {
      const fail = setTimeout(() => {
        reject(new Error("语音进程启动太慢"));
      }, 15_000);
      child.on("spawn", () => {
        // 游戏先用 CPU：语音慢一点没关系，别让游戏卡
        try {
          if (child.pid)
            os.setPriority(
              child.pid,
              os.constants.priority.PRIORITY_BELOW_NORMAL,
            );
        } catch {
          // 改不了优先级也照样能用
        }
      });
      child.on("message", (m: WorkerReply) => {
        if (m.log) {
          this.logger.write(`info [voice] ${m.log}`);
          return;
        }
        if (m.ready) {
          started = true;
          clearTimeout(fail);
          resolve();
          return;
        }
        if (m.id == null) return;
        const w = this.waiting.get(m.id);
        if (!w) return;
        clearTimeout(w.timer);
        this.waiting.delete(m.id);
        w.resolve(m);
      });
      child.on("exit", (code) => {
        clearTimeout(fail);
        const why = `语音进程退出了（${exitCodeText(code)}）`;
        reject(new Error(why));
        if (this.child === child) {
          // 不是我们关的（关的时候已经把 child 清掉了）：多半是崩了。没起来的情况下面的 catch 会写
          if (started) this.logger.write(`error [voice] ${why}`);
          this.child = null;
          this.ready = null;
        }
        for (const [id, w] of this.waiting) {
          clearTimeout(w.timer);
          w.resolve({ id, error: `${why}，再试一次` });
        }
        this.waiting.clear();
      });
    });
    this.ready.catch((e: Error) => {
      this.logger.write(`error [voice] ${e.message}`);
      this.stop();
    });
    await this.ready;
  }

  private stop() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    this.child?.kill();
    this.child = null;
    this.ready = null;
  }

  private touch() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (!this.waiting.size) this.stop();
      else this.touch();
    }, IDLE_MS);
  }

  private async ask(req: WorkerRequest): Promise<WorkerReply> {
    try {
      await this.start();
    } catch (e) {
      return { error: (e as Error).message };
    }
    const child = this.child;
    if (!child) return { error: "语音进程没起来" };
    const id = this.nextId++;
    this.touch();
    const timeoutMs = req.type === "tts" ? TTS_TIMEOUT_MS : ASR_TIMEOUT_MS;
    return await new Promise<WorkerReply>((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        resolve({
          id,
          error: `语音那边 ${timeoutMs / 1000} 秒都没回话（电脑太忙，或者语音进程卡住了）`,
        });
      }, timeoutMs);
      this.waiting.set(id, { resolve, timer });
      child.postMessage({ ...req, id });
    });
  }
}

// ------------------------------------------------------------------ 麦克风权限

function isOurPage(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return (
      (u.protocol === "http:" || u.protocol === "https:") &&
      (u.hostname === "127.0.0.1" || u.hostname === "localhost")
    );
  } catch {
    return false;
  }
}

/**
 * 只让我们自己的页面（本机地址上的浮窗）用麦克风，不给摄像头。
 * 别的权限照原版（Electron 默认都允许），免得影响原版的功能。
 */
export function setupMicPermission() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, permission, allow, details) => {
    if (permission !== "media") {
      allow(true);
      return;
    }
    const types = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
    allow(
      types.length > 0 &&
        types.every((t) => t === "audio") &&
        isOurPage(details.requestingUrl),
    );
  });
  ses.setPermissionCheckHandler((_wc, permission, origin, details) => {
    if (permission !== "media") return true;
    const type = (details as { mediaType?: string }).mediaType;
    return type !== "video" && isOurPage(origin);
  });
}
