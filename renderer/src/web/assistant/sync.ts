// 雷达版：把助手的对话同步给浏览器里的市集插件。
// 对话只有一段，在这里（游戏里的助手窗口）；有变化就把显示用的样子报给主进程，
// 主程序的本机连接（main/src/radar/bridge.ts）再交给浏览器里的聊天窗口。
// 在浏览器里打的字、点的「停止」会从主程序发回来（见 assistant-host.ts）。
import { toRaw, watch } from "vue";
import type {
  BrowserCommand,
  ChatSnapshot,
  ChatTurnView,
  WatchView,
} from "@ipc/radar";
import type { Turn } from "./session";

/** 浏览器里最多显示最近几条消息。 */
export const SYNC_TURNS = 40;
/** 一条消息最多同步多少字。 */
const MAX_TEXT = 8000;
/** 对话在变（AI 正在说）时，最多多久报一次（毫秒）。 */
const SYNC_EVERY_MS = 200;

export function turnView(t: Turn): ChatTurnView {
  const v: ChatTurnView = {
    id: t.id,
    role: t.role,
    text: t.text.length > MAX_TEXT ? `${t.text.slice(0, MAX_TEXT)}…` : t.text,
  };
  if (t.handoff) {
    v.handoff = t.handoff;
    v.handoffFrom = t.handoffFrom;
  }
  if (t.images?.length) v.images = t.images.length;
  if (t.via) v.via = t.via;
  if (t.watch) v.watch = true;
  if (t.tools?.length) {
    v.tools = t.tools.map((c) => ({
      label: c.label,
      state: c.state,
      ...(c.errorText ? { error: c.errorText } : {}),
    }));
  }
  const cards = [
    ...(t.tools ?? []).map((c) => c.card).filter((c) => c != null),
    ...(t.cards ?? []),
  ].map((c) => toRaw(c));
  if (cards.length) v.cards = cards;
  if (t.streaming) v.streaming = true;
  if (t.stopped) v.stopped = true;
  return v;
}

export interface SyncSource {
  turns: Turn[];
  busy: boolean;
  error: string | null;
  spentYuan: number;
  watches: WatchView[];
  command: BrowserCommand | null;
  radarSite: string;
  /** 大肥鱼现在的心情（浏览器里的大肥鱼跟着换表情） */
  mood: string;
}

export function buildSnapshot(s: SyncSource): ChatSnapshot {
  return {
    busy: s.busy,
    error: s.error,
    spentYuan: Math.round(s.spentYuan * 10000) / 10000,
    turns: s.turns.slice(-SYNC_TURNS).map(turnView),
    watches: s.watches,
    command: s.command,
    radarSite: s.radarSite,
    mood: s.mood,
  };
}

/**
 * 对话一有变化就（最多每 200 毫秒）报一次。
 * read 每次都重新读当前的样子；send 把它交给主进程。返回停止同步的函数。
 */
export function startSync(
  read: () => SyncSource,
  send: (s: ChatSnapshot) => void,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last = 0;
  const flush = () => {
    timer = null;
    last = Date.now();
    send(buildSnapshot(read()));
  };
  const stop = watch(
    read,
    () => {
      if (timer) return;
      timer = setTimeout(
        flush,
        Math.max(0, SYNC_EVERY_MS - (Date.now() - last)),
      );
    },
    { deep: true },
  );
  flush();
  return () => {
    stop();
    if (timer) clearTimeout(timer);
  };
}
