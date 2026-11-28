// 游戏画面上大肥鱼旁边的气泡：几句很短的对话，过一会儿自己消失。
// 大肥鱼说的是每次回答里最关键的那一句（见 persona.ts 的格式），玩家用语音说的话也在这里显示一下。
// 聊天窗口关了、回到游戏里也一直看得到。气泡只显示文字，不挡鼠标：打游戏时浮窗不接收点击。
import { computed, shallowRef } from "vue";
import { createGlobalState } from "@vueuse/core";

export interface BubbleLine {
  id: number;
  /** fish = 大肥鱼说的，me = 玩家用语音说的 */
  who: "fish" | "me";
  /** 一句话（Markdown，只用到加粗和通货图标） */
  text: string;
  at: number;
}

/** 气泡里最多同时留几句（玩家说的一句 + 大肥鱼回的一句） */
const MAX_LINES = 2;

/** 一句话至少显示多久：短句按设置的秒数，长句按字数多留一会儿（大约一秒五个字）。 */
export function lineSeconds(text: string, seconds: number): number {
  if (seconds <= 0) return 0;
  return Math.max(seconds, 3 + text.length / 5);
}

export const useBubble = createGlobalState(() => {
  const lines = shallowRef<BubbleLine[]>([]);
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  let nextId = 1;

  function drop(id: number) {
    const t = timers.get(id);
    if (t) clearTimeout(t);
    timers.delete(id);
    lines.value = lines.value.filter((l) => l.id !== id);
  }

  function add(who: BubbleLine["who"], text: string, seconds: number) {
    const t = text.trim();
    if (!t) return;
    const line: BubbleLine = { id: nextId++, who, text: t, at: Date.now() };
    let next = [...lines.value];
    // 大肥鱼的新一句顶掉它上一句；玩家的新一句顶掉之前的整段对话
    next = who === "me" ? [] : next.filter((l) => l.who === "me");
    for (const old of lines.value) {
      if (!next.includes(old)) drop(old.id);
    }
    next.push(line);
    while (next.length > MAX_LINES) drop(next.shift()!.id);
    lines.value = next;
    const s = lineSeconds(t, seconds);
    if (s > 0) {
      timers.set(
        line.id,
        setTimeout(() => drop(line.id), s * 1000),
      );
    }
  }

  /** 大肥鱼说一句。seconds 大于 0 时，过这么久（长句多一点）自动消失。 */
  function say(text: string, seconds = 0) {
    add("fish", text, seconds);
  }

  /** 玩家用语音说了一句（显示「你：……」） */
  function heard(text: string, seconds = 0) {
    add("me", text, seconds);
  }

  function dismiss() {
    for (const l of lines.value) drop(l.id);
    lines.value = [];
  }

  /** 大肥鱼最近说的一句（没有就是 null） */
  const message = computed(
    () => [...lines.value].reverse().find((l) => l.who === "fish") ?? null,
  );

  return { lines, message, say, heard, dismiss };
});
