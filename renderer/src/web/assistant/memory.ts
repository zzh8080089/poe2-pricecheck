// 雷达版：大肥鱼的记事本和对话摘要（都很小，但一定要有）。
// - 记事本：只记《流放之路2》相关、以后还用得上的关于玩家的事。大肥鱼自己记、改、删（tools.ts 的 memory_save /
//   memory_delete），设置页也能看和删。每次跟 AI 说话时整本附在人设后面（persona.ts 的 systemPrompt）。
// - 对话摘要：聊得多了，前面的对话压成一小段（session.ts 在回答完以后顺手做），重启查价器也还在。
// 都存在查价器的设置文件里（只在这台电脑上）。
import { AppConfig, saveConfig, type Config } from "@/web/Config";
import {
  ensureRadarConfig,
  radarConfig,
  type MemoryNote,
} from "@/web/radar/config";
import { LIVE_RADAR_KEYS } from "@/web/radar/defaults";
import { MAX_SUMMARY_CHARS } from "./history";

/** 记事本最多几条（满了要先删或者合并） */
export const MAX_NOTES = 30;
/** 每条最多几个字 */
export const MAX_NOTE_CHARS = 60;
export { MAX_SUMMARY_CHARS } from "./history";

export type { MemoryNote };

export function memoryNotes(): MemoryNote[] {
  return radarConfig().memory ?? [];
}

export type SaveResult =
  | { ok: true; note: MemoryNote; replaced: boolean; count: number }
  | { ok: false; error: string };

/**
 * 记一条（或者改一条：给 replaceId）。数组每次都换新的，不在原数组上改
 * （默认值里的空数组是共用的，改了会把默认值也改掉）。
 */
export function saveMemory(
  text: string,
  replaceId?: number | null,
  now = Date.now(),
): SaveResult {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return { ok: false, error: "要记的内容是空的" };
  if (t.length > MAX_NOTE_CHARS) {
    return {
      ok: false,
      error: `太长了（${t.length} 个字），一条最多 ${MAX_NOTE_CHARS} 个字，精简一下再记`,
    };
  }
  const radar = ensureRadarConfig(AppConfig());
  const notes = radar.memory ?? [];
  if (replaceId != null) {
    if (!notes.some((n) => n.id === replaceId)) {
      return { ok: false, error: `没有编号 ${replaceId} 的记录` };
    }
    const note = { id: replaceId, text: t, at: now };
    radar.memory = notes.map((n) => (n.id === replaceId ? note : n));
    saveConfig();
    return { ok: true, note, replaced: true, count: radar.memory.length };
  }
  const same = notes.find((n) => n.text === t);
  if (same)
    return { ok: true, note: same, replaced: false, count: notes.length };
  if (notes.length >= MAX_NOTES) {
    return {
      ok: false,
      error: `记事本满了（${MAX_NOTES} 条），先删掉过时的或者把相近的合并（用 replace_id 改）`,
    };
  }
  const note = {
    id: Math.max(0, ...notes.map((n) => n.id)) + 1,
    text: t,
    at: now,
  };
  radar.memory = [...notes, note];
  saveConfig();
  return { ok: true, note, replaced: false, count: radar.memory.length };
}

export function deleteMemory(id: number): boolean {
  const radar = ensureRadarConfig(AppConfig());
  const notes = radar.memory ?? [];
  if (!notes.some((n) => n.id === id)) return false;
  radar.memory = notes.filter((n) => n.id !== id);
  saveConfig();
  return true;
}

export function clearMemory() {
  ensureRadarConfig(AppConfig()).memory = [];
  saveConfig();
}

/** 记下的日期，给 AI 看「这是什么时候的事」 */
function day(at: number): string {
  const d = new Date(at + 8 * 3600 * 1000);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
}

/** 附在人设后面的一段：记事本和前面聊过的摘要（都没有就是空串） */
export function memoryBlock(
  notes: readonly MemoryNote[],
  summary: string,
): string {
  const parts: string[] = [];
  parts.push(
    notes.length
      ? `【你的记事本（关于这个玩家，${notes.length}/${MAX_NOTES} 条）】\n${notes
          .map((n) => `#${n.id} ${n.text}（${day(n.at)}）`)
          .join("\n")}`
      : `【你的记事本】还是空的（0/${MAX_NOTES} 条）。`,
  );
  if (summary.trim()) {
    parts.push(`【前面聊过的（摘要）】\n${summary.trim()}`);
  }
  return parts.join("\n\n");
}

export function chatSummary(): string {
  return radarConfig().chatSummary ?? "";
}

export function setChatSummary(text: string) {
  const t = text.trim().slice(0, MAX_SUMMARY_CHARS);
  const radar = ensureRadarConfig(AppConfig());
  if (radar.chatSummary === t) return;
  radar.chatSummary = t;
  saveConfig();
}

/**
 * 设置页保存时：记事本、对话摘要和定时任务用现在的（不用设置页打开那一刻的副本）。
 * 这几样在设置页上是直接改、马上生效的，大肥鱼聊天时也会改（见 defaults.ts 的 LIVE_RADAR_KEYS）。
 */
export function keepLiveState(clone: Config) {
  const live = AppConfig()?.radar;
  if (!live || !clone.radar) return;
  const target = clone.radar as unknown as Record<string, unknown>;
  const from = live as unknown as Record<string, unknown>;
  for (const key of LIVE_RADAR_KEYS) {
    if (from[key] !== undefined) target[key] = from[key];
  }
}
