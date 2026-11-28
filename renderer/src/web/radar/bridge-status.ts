// 雷达版：浏览器里的市集插件连着没有（主程序的本机连接报过来的，见 main/src/radar/bridge.ts）。
// 设置页「雷达和 AI」里显示一行，插件看不到对话时先看这里。
import { shallowRef } from "vue";
import { createGlobalState } from "@vueuse/core";
import { Host } from "@/web/background/IPC";
import type { BridgeStatus } from "@ipc/radar";

/** 最新的连接状态（第一次用时问主程序一次，之后主程序有变化就报） */
export const useBridgeStatus = createGlobalState(() => {
  const status = shallowRef<BridgeStatus | null>(null);
  Host.onEvent("MAIN->CLIENT::bridge-status", (s) => {
    status.value = s;
  });
  Host.sendEvent({ name: "CLIENT->MAIN::bridge-status", payload: undefined });
  return status;
});

function ago(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} 小时前`;
  return `${Math.floor(h / 24)} 天前`;
}

export interface BridgeLine {
  tone: "ok" | "warn" | "bad" | "idle";
  text: string;
}

/** 设置页上的那一行字 */
export function bridgeStatusLine(
  s: BridgeStatus | null,
  now = Date.now(),
): BridgeLine {
  if (!s) return { tone: "idle", text: "还不知道（查价器刚启动，等一下）" };
  if (!s.listening) {
    return {
      tone: "bad",
      text: s.error
        ? `本机连接没开起来：${s.error}。插件连不上，重启查价器试试`
        : "本机连接还没开起来",
    };
  }
  if (s.oldPlugin) {
    return {
      tone: "warn",
      text: "连上来的是老版插件（0.3.x 及以前），它读不到对话：换成新版插件（0.4.0 以上）",
    };
  }
  if (s.connected) {
    return {
      tone: "ok",
      text: `连着${s.plugin ? `（插件 ${s.plugin}）` : ""}：浏览器里的聊天窗口和这里是同一段对话`,
    };
  }
  if (s.lastSeen != null) {
    return {
      tone: "idle",
      text: `现在没连着（上次连着是${ago(now - s.lastSeen)}）。打开交易站、雷达网站或者插件的侧边栏就会连上`,
    };
  }
  return {
    tone: "idle",
    text: "还没连过。装好市集插件以后，打开交易站、雷达网站或者插件的侧边栏就会连上",
  };
}
