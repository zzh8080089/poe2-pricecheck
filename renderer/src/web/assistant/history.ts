// 每次发给 AI 之前整理一下聊天记录，省 token：
// - 最多只发最近 10 轮；聊到 8 轮就把前面的压成摘要（session.ts 的 compact），剩最近 4 轮原样发；
// - 以前发过的截图换成一句话：AI 当时已经看过，没必要每句都再发一遍图。
import type { ModelMessage } from "ai";

export const KEEP_USER_TURNS = 10;
/** 聊到这么多轮就压一次摘要 */
export const SUMMARY_AFTER_TURNS = 8;
/** 压完以后原样留下最近几轮 */
export const KEEP_AFTER_SUMMARY = 4;
/** 对话摘要最多几个字 */
export const MAX_SUMMARY_CHARS = 400;

/**
 * 要不要压摘要：要的话返回前面要压掉的条数（压到最近 KEEP_AFTER_SUMMARY 轮玩家的话之前），不要就是 0。
 */
export function splitForSummary(
  history: readonly ModelMessage[],
  after = SUMMARY_AFTER_TURNS,
  keep = KEEP_AFTER_SUMMARY,
): number {
  const userAt: number[] = [];
  history.forEach((m, i) => {
    if (m.role === "user") userAt.push(i);
  });
  if (userAt.length < after) return 0;
  return userAt[userAt.length - keep];
}

/** 聊天记录里的字（压摘要用）：只要玩家说的和大肥鱼说的，工具的数据不要；每条太长就截断 */
export function historyText(
  history: readonly ModelMessage[],
  maxPerMessage = 400,
): string {
  const lines: string[] = [];
  for (const m of history) {
    if (m.role !== "user" && m.role !== "assistant") continue;
    const text =
      typeof m.content === "string"
        ? m.content
        : m.content
            .map((p) =>
              p.type === "text" ? p.text : isImagePart(p) ? "[截图]" : "",
            )
            .filter(Boolean)
            .join(" ");
    const t = text.replace(/\s+/g, " ").trim();
    if (!t) continue;
    const cut = t.length > maxPerMessage ? `${t.slice(0, maxPerMessage)}…` : t;
    lines.push(`${m.role === "user" ? "玩家" : "大肥鱼"}：${cut}`);
  }
  return lines.join("\n");
}
export const OLD_IMAGE_NOTE = "[这里原来有一张截图，你当时已经看过了]";

function isImagePart(p: { type: string; mediaType?: string }): boolean {
  return (
    p.type === "image" ||
    (p.type === "file" && !!p.mediaType?.startsWith("image/"))
  );
}

export function prepareHistory(
  history: readonly ModelMessage[],
  keepTurns = KEEP_USER_TURNS,
): ModelMessage[] {
  const userAt: number[] = [];
  history.forEach((m, i) => {
    if (m.role === "user") userAt.push(i);
  });
  const start =
    userAt.length > keepTurns ? userAt[userAt.length - keepTurns] : 0;
  const kept = history.slice(start);
  const lastUser = kept.map((m) => m.role).lastIndexOf("user");

  return kept.map((m, i) => {
    if (m.role !== "user" || i === lastUser || typeof m.content === "string") {
      return m;
    }
    if (!m.content.some(isImagePart)) return m;
    return {
      ...m,
      content: m.content.map((p) =>
        isImagePart(p) ? { type: "text" as const, text: OLD_IMAGE_NOTE } : p,
      ),
    };
  });
}
