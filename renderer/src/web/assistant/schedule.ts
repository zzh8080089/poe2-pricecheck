// 雷达版：定时任务。三种：
// - glance 陪玩看屏幕：每隔几分钟截一张游戏画面（只截游戏窗口，游戏不在最前面就不截），大肥鱼看一眼，有话才说一句。
//   画面和上次差不多（挂机、在菜单里）就不问 AI，不花钱。
// - radar 看雷达：定时看雷达网站的数据，有值得告诉玩家的才说；雷达数据没更新就不看，不花钱。
// - remind 提醒：到点说一句玩家交代的话，不问 AI，不花钱。
// 任务存在设置里（radar.schedules），设置页和大肥鱼（tools.ts 的 schedule_save / schedule_delete）都能建、改、删。
// 说的话进聊天记录（标着「定时任务」）、出气泡、按任务的设置念出来；下次玩家问话时也告诉 AI。
// 要问 AI 的两种（看屏幕、看雷达）每天花多少钱有上限（radar.scheduleBudgetYuan），提醒不算。
import { shallowRef } from "vue";
import { createGlobalState } from "@vueuse/core";
import type { ModelMessage, ToolSet } from "ai";
import { AppConfig, saveConfig } from "@/web/Config";
import { ensureRadarConfig, radarConfig, trimUrl } from "@/web/radar/config";
import type {
  ScheduleKind,
  ScheduleTask,
  ScheduleWhen,
} from "@/web/radar/defaults";
import { describeAiError, runAgent } from "./agent";
import type { Card } from "./cards";
import { costYuan, type TokenUsage } from "./cost";
import { memoryBlock, memoryNotes } from "./memory";
import { resolveLeague, ToolError } from "./radar-api";
import { useAssistant } from "./session";
import { makeTools, type ToolOutput } from "./tools";

export type { ScheduleKind, ScheduleTask, ScheduleWhen };

/** 最多几个任务 */
export const MAX_TASKS = 12;
/** 每种任务最快几分钟一次 */
export const MIN_MINUTES: Readonly<Record<ScheduleKind, number>> = {
  glance: 3,
  radar: 30,
  remind: 1,
};
/** 「每隔几分钟」最多隔多久（一天） */
export const MAX_MINUTES = 24 * 60;
/** 每天几点、一次性的：过了点多久以内还补上（查价器刚打开、刚回到游戏） */
export const LATE_MS = 10 * 60_000;
const NAME_MAX = 20;
export const NOTE_MAX = 200;
/** 多久检查一次有没有该跑的 */
const TICK_MS = 15_000;
/** 画面「差不多」：缩略图每个点平均差不到这么多（0～1） */
export const SAME_SCREEN = 0.035;
/** 陪玩看屏幕：记住最近说过的几句（别重复） */
const KEEP_SAID = 5;

export const KIND_LABEL: Readonly<Record<ScheduleKind, string>> = {
  glance: "陪玩看屏幕",
  radar: "看雷达",
  remind: "提醒",
};

/** 每次大概花多少钱（元，高峰价，非高峰减半）：给设置页和 AI 说「大概多少钱」 */
export const RUN_COST_YUAN: Readonly<Record<ScheduleKind, number>> = {
  glance: 0.003,
  radar: 0.01,
  remind: 0,
};

// ---------------------------------------------------------------- 时间

/** 「7:05」「07:05」→ 一天里的第几分钟；不对就是 null */
export function parseHHMM(s: string | null | undefined): number | null {
  const m = /^\s*(\d{1,2})[:：](\d{2})\s*$/.exec(s ?? "");
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

export function fmtHHMM(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** 「20:00-02:00」→ 起止（一天里的第几分钟）；空的或者不对就是 null */
export function parseHours(s: string | null | undefined): {
  from: number;
  to: number;
} | null {
  const parts = (s ?? "").split(/[-–~～至到]/);
  if (parts.length !== 2) return null;
  const from = parseHHMM(parts[0]);
  const to = parseHHMM(parts[1]);
  if (from == null || to == null || from === to) return null;
  return { from, to };
}

/** 现在在不在这段时间里（可以跨过半夜）；没设时间段就是全天 */
export function inHours(hours: string, d: Date): boolean {
  if (!hours.trim()) return true;
  const r = parseHours(hours);
  if (!r) return true;
  const m = d.getHours() * 60 + d.getMinutes();
  return r.from < r.to ? m >= r.from && m < r.to : m >= r.from || m < r.to;
}

/** 本机日期 YYYY-MM-DD */
export function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 某个时间以后第一个 HH:MM（本机时间） */
function nextClock(after: number, minutes: number): number {
  const d = new Date(after);
  d.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  if (d.getTime() <= after) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** 下一次该跑的时间（毫秒）；一次性的跑过了就是 null */
export function nextRun(t: ScheduleTask): number | null {
  const w = t.when;
  if (w.type === "every")
    return (t.lastRun ?? t.createdAt) + w.minutes * 60_000;
  if (w.type === "daily") {
    const m = parseHHMM(w.time);
    return m == null ? null : nextClock(t.lastRun ?? t.createdAt, m);
  }
  return t.lastRun == null ? w.at : null;
}

/** wait 还没到；due 该跑了；missed 每天几点 / 一次性的过了点太久（查价器没开），这次算错过 */
export function dueState(
  t: ScheduleTask,
  now: number,
): "wait" | "due" | "missed" {
  if (!t.enabled) return "wait";
  const next = nextRun(t);
  if (next == null || now < next) return "wait";
  if (t.when.type !== "every" && now - next > LATE_MS) return "missed";
  return "due";
}

function md(at: number): string {
  const d = new Date(at);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${fmtHHMM(d.getHours() * 60 + d.getMinutes())}`;
}

/** 「每 5 分钟」「每天 23:00」「11月27日 23:00 一次」 */
export function describeWhen(w: ScheduleWhen): string {
  if (w.type === "every") {
    return w.minutes % 60 === 0 && w.minutes >= 60
      ? `每 ${w.minutes / 60} 小时`
      : `每 ${w.minutes} 分钟`;
  }
  if (w.type === "daily") return `每天 ${w.time}`;
  return `${md(w.at)} 一次`;
}

/** 「陪玩看屏幕 · 每 5 分钟 · 只在游戏里 · 20:00-02:00」 */
export function describeTask(t: ScheduleTask): string {
  return [
    t.name || KIND_LABEL[t.kind],
    describeWhen(t.when),
    t.onlyInGame ? "只在游戏里" : "",
    t.hours.trim() ? `只在 ${t.hours.trim()}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** 每小时大概花多少钱（元，高峰价）；每天几点、一次性的按次算，这里是 0 */
export function yuanPerHour(t: Pick<ScheduleTask, "kind" | "when">): number {
  if (t.when.type !== "every") return 0;
  return (60 / t.when.minutes) * RUN_COST_YUAN[t.kind];
}

/** 「约 3.6 分钱/小时（高峰价，非高峰减半；画面没怎么变的那几次不花钱）」这样的说明 */
export function costNote(t: Pick<ScheduleTask, "kind" | "when">): string {
  if (t.kind === "remind") return "不花钱";
  const per = RUN_COST_YUAN[t.kind] * 100;
  const each = `每次约 ${per < 1 ? per.toFixed(1) : per.toFixed(0)} 分钱`;
  const skip =
    t.kind === "glance"
      ? "画面没怎么变的那几次不花钱"
      : "雷达数据没更新就不看、不花钱";
  if (t.when.type !== "every") return `${each}（高峰价，非高峰减半；${skip}）`;
  const hour = yuanPerHour(t) * 100;
  return `${each}，最多约 ${hour < 10 ? hour.toFixed(1) : hour.toFixed(0)} 分钱/小时（高峰价，非高峰减半；${skip}）`;
}

// ---------------------------------------------------------------- 建、改、删（存在设置里）

export function scheduleTasks(): ScheduleTask[] {
  return radarConfig().schedules ?? [];
}

/** 改任务列表：每次都换一个新数组（默认值里的空数组是共用的，不能在上面改） */
function writeTasks(fn: (tasks: ScheduleTask[]) => ScheduleTask[]) {
  const radar = ensureRadarConfig(AppConfig());
  radar.schedules = fn([...(radar.schedules ?? [])]);
  saveConfig();
}

function patchTask(id: number, patch: Partial<ScheduleTask>) {
  writeTasks((tasks) =>
    tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)),
  );
}

/** 建或者改一个任务时给的东西（AI 的工具和设置页都用这个格式） */
export interface TaskInput {
  /** 改哪一个；新建不填 */
  id?: number | null;
  kind?: ScheduleKind;
  name?: string | null;
  every_minutes?: number | null;
  /** 每天几点（HH:MM） */
  daily_at?: string | null;
  /** 多少分钟以后，一次 */
  after_minutes?: number | null;
  /** 下一个几点（HH:MM），一次 */
  once_at?: string | null;
  note?: string | null;
  only_in_game?: boolean | null;
  hours?: string | null;
  speak?: boolean | null;
  enabled?: boolean | null;
}

export type SaveTaskResult =
  | { ok: true; task: ScheduleTask; created: boolean }
  | { ok: false; error: string };

function whenFrom(
  input: TaskInput,
  kind: ScheduleKind,
  now: number,
): ScheduleWhen | { error: string } | null {
  const given = [
    input.every_minutes != null,
    !!input.daily_at,
    input.after_minutes != null,
    !!input.once_at,
  ].filter(Boolean).length;
  if (!given) return null;
  if (given > 1) {
    return {
      error: "时间只能给一种：每隔几分钟、每天几点、多少分钟后、或者下一个几点",
    };
  }
  if (input.every_minutes != null) {
    const m = Math.round(Number(input.every_minutes));
    if (!Number.isFinite(m) || m < MIN_MINUTES[kind]) {
      return {
        error: `${KIND_LABEL[kind]}最快 ${MIN_MINUTES[kind]} 分钟一次${kind === "radar" ? "（雷达 1～2 小时才更新一次）" : ""}`,
      };
    }
    if (m > MAX_MINUTES) return { error: "最多隔一天（1440 分钟）" };
    return { type: "every", minutes: m };
  }
  if (input.daily_at) {
    const m = parseHHMM(input.daily_at);
    if (m == null)
      return { error: `「${input.daily_at}」不是时间，要写成 23:00 这样` };
    return { type: "daily", time: fmtHHMM(m) };
  }
  if (input.after_minutes != null) {
    const m = Math.round(Number(input.after_minutes));
    if (!Number.isFinite(m) || m < 1 || m > MAX_MINUTES) {
      return { error: "多少分钟后：要在 1 到 1440 之间" };
    }
    return { type: "once", at: now + m * 60_000 };
  }
  const m = parseHHMM(input.once_at);
  if (m == null)
    return { error: `「${input.once_at}」不是时间，要写成 23:00 这样` };
  return { type: "once", at: nextClock(now, m) };
}

const DEFAULT_WHEN: Readonly<Record<ScheduleKind, ScheduleWhen | null>> = {
  glance: { type: "every", minutes: 5 },
  radar: { type: "every", minutes: 60 },
  remind: null,
};

/** 建一个任务，或者改已有的（给 id）。不对就返回原因（AI 会照着告诉玩家）。 */
export function saveTask(
  input: TaskInput,
  by: ScheduleTask["by"],
  now = Date.now(),
): SaveTaskResult {
  const tasks = scheduleTasks();
  const old =
    input.id != null ? tasks.find((t) => t.id === input.id) : undefined;
  if (input.id != null && !old)
    return { ok: false, error: `没有编号 ${input.id} 的定时任务` };
  const kind = old?.kind ?? input.kind;
  if (!kind || !(kind in KIND_LABEL)) {
    return {
      ok: false,
      error:
        "要说是哪一种：glance（陪玩看屏幕）、radar（看雷达）、remind（提醒）",
    };
  }
  if (old && input.kind && input.kind !== old.kind) {
    return { ok: false, error: "任务的种类不能改：删掉这个再建一个" };
  }
  if (!old && tasks.length >= MAX_TASKS) {
    return { ok: false, error: `定时任务最多 ${MAX_TASKS} 个，先删掉用不着的` };
  }
  const when = whenFrom(input, kind, now);
  if (when && "error" in when) return { ok: false, error: when.error };
  const note =
    input.note != null
      ? input.note.replace(/\s+/g, " ").trim()
      : (old?.note ?? "");
  if (note.length > NOTE_MAX) {
    return {
      ok: false,
      error: `交代的话太长了（${note.length} 个字），最多 ${NOTE_MAX} 个字`,
    };
  }
  const name =
    (input.name != null ? input.name.trim().slice(0, NAME_MAX) : old?.name) ||
    (kind === "remind" && note ? note.slice(0, NAME_MAX) : KIND_LABEL[kind]);
  if (kind === "remind" && !note && !input.name?.trim() && !old) {
    return { ok: false, error: "提醒要说提醒什么（note）" };
  }
  const hours = input.hours != null ? input.hours.trim() : (old?.hours ?? "");
  if (hours && !parseHours(hours)) {
    return {
      ok: false,
      error: `时间段「${hours}」不对，要写成 20:00-02:00 这样`,
    };
  }
  const finalWhen = when ?? old?.when ?? DEFAULT_WHEN[kind];
  if (!finalWhen)
    return {
      ok: false,
      error: "要说什么时候：每隔几分钟、每天几点、多少分钟后、或者下一个几点",
    };
  const whenChanged =
    !!when && JSON.stringify(when) !== JSON.stringify(old?.when);
  const task: ScheduleTask = {
    id: old?.id ?? Math.max(0, ...tasks.map((t) => t.id)) + 1,
    kind,
    name,
    enabled: input.enabled ?? old?.enabled ?? true,
    when: finalWhen,
    // 陪玩看屏幕一定只在游戏里（不在游戏里截到的是别的窗口）
    onlyInGame:
      kind === "glance"
        ? true
        : (input.only_in_game ?? old?.onlyInGame ?? false),
    hours,
    note,
    speak: input.speak ?? old?.speak ?? true,
    by: old?.by ?? by,
    // 时间改了：从现在重新算
    createdAt: !old || whenChanged ? now : old.createdAt,
    lastRun: !old || whenChanged ? null : old.lastRun,
    lastResult: old && !whenChanged ? old.lastResult : "",
    ...(old?.lastData ? { lastData: old.lastData } : {}),
  };
  writeTasks((list) =>
    old ? list.map((t) => (t.id === task.id ? task : t)) : [...list, task],
  );
  return { ok: true, task, created: !old };
}

export function deleteTask(id: number): boolean {
  if (!scheduleTasks().some((t) => t.id === id)) return false;
  writeTasks((tasks) => tasks.filter((t) => t.id !== id));
  return true;
}

export function setTaskEnabled(id: number, enabled: boolean) {
  patchTask(
    id,
    enabled ? { enabled, createdAt: Date.now(), lastRun: null } : { enabled },
  );
}

export function setSchedulesPaused(paused: boolean) {
  ensureRadarConfig(AppConfig()).schedulesPaused = paused;
  saveConfig();
}

export function setScheduleBudget(yuan: number) {
  ensureRadarConfig(AppConfig()).scheduleBudgetYuan = Math.max(0, yuan);
  saveConfig();
}

/** 今天定时任务花了多少（元） */
export function spentToday(now = Date.now()): number {
  const s = radarConfig().scheduleSpent;
  return s && s.day === localDay(new Date(now)) ? s.yuan : 0;
}

function addSpent(yuan: number, now: number) {
  const radar = ensureRadarConfig(AppConfig());
  const day = localDay(new Date(now));
  const before =
    radar.scheduleSpent?.day === day ? radar.scheduleSpent.yuan : 0;
  // 换一个新对象：默认值里的那个是共用的
  radar.scheduleSpent = { day, yuan: before + yuan };
  saveConfig();
}

export function overBudget(now = Date.now()): boolean {
  const budget = radarConfig().scheduleBudgetYuan;
  return budget > 0 && spentToday(now) >= budget;
}

/** 给 AI 看的任务列表（schedule_list 工具） */
export function scheduleSummary(now = Date.now()) {
  const cfg = radarConfig();
  return {
    全部暂停: cfg.schedulesPaused,
    今天花了: `${(spentToday(now) * 100).toFixed(2)} 分钱`,
    每天上限:
      cfg.scheduleBudgetYuan > 0 ? `${cfg.scheduleBudgetYuan} 元` : "不限",
    任务: scheduleTasks().map((t) => {
      const next = nextRun(t);
      return {
        编号: t.id,
        种类: KIND_LABEL[t.kind],
        名字: t.name,
        什么时候: describeWhen(t.when),
        只在游戏里: t.onlyInGame,
        时间段: t.hours || "全天",
        交代的话: t.note || "没写",
        说出来: t.speak,
        开着: t.enabled,
        下一次: t.enabled && next ? md(Math.max(next, now)) : "不跑",
        上次: t.lastRun
          ? `${md(t.lastRun)}：${t.lastResult || "跑过了"}`
          : "还没跑过",
        谁建的: t.by === "fish" ? "大肥鱼" : "玩家",
      };
    }),
  };
}

// ---------------------------------------------------------------- 给 AI 的话

const TONE_LINE = {
  roast: "口气像嘴有点毒、但很靠谱的老玩家朋友，可以吐槽，不要人身攻击。",
  plain: "口气简洁直接，不开玩笑。",
} as const;

/** 陪玩看屏幕的说明（固定不变，DeepSeek 能缓存；记事本接在后面，很少变） */
export function glanceSystemPrompt(
  tone: keyof typeof TONE_LINE = "roast",
): string {
  return `你是《流放之路2》（Path of Exile 2）玩家的随身伙伴「大肥鱼」，正陪着玩家玩。玩家让你每隔几分钟看一眼他的游戏画面，有话就说一句，给他一点陪伴感。

怎么说：
- 只说画面上真看到的：打得热闹、被怪围了、血或蓝快没了、死了、掉了显眼的东西、背包满了、在仓库或藏身处摸鱼、在交易、在看天赋或装备、打完了地图……
- 一句话，不超过 25 个字，像朋友在旁边随口说的；可以夸、可以吐槽、可以提醒，不要说教。
- 画面和你最近说过的差不多、在读图、在菜单里、看不清，就不说话。不要重复最近说过的话。
- 你只是看，不能替玩家操作游戏；不要编画面上没有的东西，不确定就别说。
- 用简体中文，不要用表情符号和英文缩写（这句话会念出来）。

只输出一行 JSON，不要别的字：{"say":"要说的话；不说话就写空字符串"}
${TONE_LINE[tone] ?? TONE_LINE.roast}`;
}

/** 陪玩看屏幕：图前面的那段话 */
export function glancePrompt(
  task: Pick<ScheduleTask, "note">,
  said: ReadonlyArray<{ say: string; at: number }>,
  now: number,
): string {
  const lines = [`玩家交代：${task.note || "没交代，你自己看着说"}`];
  if (said.length) {
    lines.push("你最近说过（别重复）：");
    for (const s of said) {
      lines.push(
        `- ${Math.max(0, Math.round((now - s.at) / 60_000))} 分钟前：${s.say}`,
      );
    }
    const quiet = Math.round((now - said[0].at) / 60_000);
    if (quiet >= 20)
      lines.push(`你已经 ${quiet} 分钟没说话了，画面上有点什么就说一句。`);
  } else {
    lines.push("你今天还没说过话。");
  }
  lines.push("下面是刚截的游戏画面。");
  return lines.join("\n");
}

/** 看雷达的说明 */
export function radarCheckSystemPrompt(
  tone: keyof typeof TONE_LINE = "roast",
): string {
  return `你是《流放之路2》（Path of Exile 2）国际服玩家的助手「大肥鱼」。玩家让你定时看一眼我们雷达网站上的市场数据，有值得告诉他的才说，他多半正在打图。

怎么看：
- 用工具查：大盘和汇率、正在异动的物品、传奇装备的市场状态、单件物品的行情。按玩家的交代来看；记事本里他在囤的、在找的、在玩的 BD 相关的东西优先。
- 宁缺毋滥：没有明显的变化、和玩家没关系的普通波动，就不说。
- 价格、涨跌只能用工具查到的数，不要编。数据超过 6 小时的要说明是旧数据。
- 用简体中文，物品名用中文。

只输出一行 JSON，不要别的字：{"say":"给玩家的一句话，不超过 30 个字，像说话一样（会念出来）；没什么要说的就写空字符串","points":["要点，每条不超过 30 个字，最多 3 条"]}
${TONE_LINE[tone] ?? TONE_LINE.roast}`;
}

export function radarCheckPrompt(
  task: Pick<ScheduleTask, "note" | "lastRun">,
  now: number,
): string {
  const since = task.lastRun
    ? `上次看是 ${Math.round((now - task.lastRun) / 60_000)} 分钟前。`
    : "这是第一次看。";
  return `玩家交代：${task.note || "看看市场上有什么值得注意的，尤其是和我有关的"}\n${since}`;
}

function oneLine(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** 读出 AI 要说的话；读不出来就当不说 */
export function parseSay(text: string): { say: string; points: string[] } {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return { say: "", points: [] };
  let data: unknown;
  try {
    data = JSON.parse(m[0]);
  } catch {
    return { say: "", points: [] };
  }
  const d = data as { say?: unknown; points?: unknown };
  const say = typeof d.say === "string" ? oneLine(d.say, 60) : "";
  const points = (Array.isArray(d.points) ? d.points : [])
    .filter((p): p is string => typeof p === "string" && !!p.trim())
    .slice(0, 3)
    .map((p) => oneLine(p, 60));
  return { say, points };
}

/** 两张缩略图（主程序截图时顺便算的灰度小图，base64）差多少：0 一样，1 完全不同 */
export function sigDiff(a: string, b: string): number {
  const x = Uint8Array.from(atob(a), (c) => c.charCodeAt(0));
  const y = Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
  if (!x.length || x.length !== y.length) return 1;
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += Math.abs(x[i] - y[i]);
  return sum / x.length / 255;
}

// ---------------------------------------------------------------- 跑

/** 截一张游戏画面：截到了是一张 JPEG（带缩略图指纹），截不到是原因 */
export type GlanceShot = { dataUrl: string; sig?: string } | { error: string };

export interface ScheduleDeps {
  /** 游戏窗口在最前面（玩家在玩，没在我们的窗口里打字） */
  inGame: () => boolean;
  /** 截一张游戏画面；strict：只在游戏在最前面时截（定时的），否则浮窗在前面也行（设置页里「试一下」） */
  look: (strict: boolean) => Promise<GlanceShot>;
  /** 念出来 */
  speak: (text: string) => void;
  /** 查价器选的赛季（看雷达用） */
  league: () => string | undefined;
  now?: () => number;
  /** 测试时换成假的网络请求（问 DeepSeek 用） */
  fetch?: typeof globalThis.fetch;
}

/** 看雷达能用的工具（只读雷达数据） */
const RADAR_TOOLS = [
  "market_overview",
  "gear_signals",
  "find_item",
  "item_detail",
  "buy_candidates",
];

export const useSchedule = createGlobalState(() => {
  let deps: ScheduleDeps | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  /** 正在跑的任务（一次只跑一个） */
  const running = shallowRef<number | null>(null);
  let lastSig: string | null = null;
  const said: Array<{ say: string; at: number }> = [];
  const warned = new Set<string>();

  const now = () => deps?.now?.() ?? Date.now();

  function noteOnce(key: string, text: string, forAi: string, bubble?: string) {
    if (warned.has(key)) return;
    warned.add(key);
    useAssistant().addNote({ text, forAi, bubble, label: "定时任务" });
  }

  function charge(u: TokenUsage, at: number) {
    useAssistant().addCost(u);
    addSpent(costYuan(u, new Date(at)), at);
  }

  function aiConfig() {
    const cfg = radarConfig();
    return {
      apiKey: cfg.aiKey.trim(),
      baseURL: trimUrl(cfg.aiBaseUrl),
      model: cfg.aiModel.trim() || "deepseek-flash",
      tone: cfg.assistantTone,
    };
  }

  /** 说出来：进聊天记录（标着「定时任务」）、出气泡、按任务的设置念出来 */
  function tell(
    t: ScheduleTask,
    say: string,
    opts: { points?: string[]; cards?: Card[]; forAi: string },
  ) {
    const body = (opts.points ?? []).map((p) => `- ${p}`).join("\n");
    useAssistant().addNote({
      text: body ? `**${say}**\n${body}` : `**${say}**`,
      cards: opts.cards,
      forAi: opts.forAi,
      bubble: say,
      label: `定时任务 · ${t.name}`,
    });
    if (t.speak) deps?.speak(say);
  }

  function remind(t: ScheduleTask): string {
    const say = t.note || t.name;
    tell(t, `⏰ ${say}`, {
      forAi: `定时提醒（${t.name}）：已经提醒玩家「${say}」。`,
    });
    return "提醒了";
  }

  async function glance(
    t: ScheduleTask,
    manual: boolean,
    at: number,
  ): Promise<string> {
    const shot = await deps!.look(!manual);
    if ("error" in shot) return shot.error;
    if (
      !manual &&
      shot.sig &&
      lastSig &&
      sigDiff(shot.sig, lastSig) < SAME_SCREEN
    ) {
      return "画面和上次差不多，没问 AI（没花钱）";
    }
    const ai = aiConfig();
    let text = "";
    const image = shot.dataUrl.slice(shot.dataUrl.indexOf(",") + 1);
    const messages: ModelMessage[] = [
      {
        role: "user",
        content: [
          { type: "text", text: glancePrompt(t, said, at) },
          {
            type: "file",
            data: image,
            mediaType: "image/jpeg",
            // 低清晰度就够认出在干什么，便宜很多
            providerOptions: { deepseek: { imageDetail: "low" } },
          },
        ],
      },
    ];
    await runAgent({
      apiKey: ai.apiKey,
      baseURL: ai.baseURL,
      model: ai.model,
      system: `${glanceSystemPrompt(ai.tone)}\n\n${memoryBlock(memoryNotes(), "")}`,
      messages,
      tools: {},
      maxSteps: 1,
      fetch: deps!.fetch,
      signal: AbortSignal.timeout(60_000),
      onText: (d) => {
        text += d;
      },
      onToolCall: () => {},
      onToolDone: () => {},
      onUsage: (u) => charge(u, at),
    });
    // 问成了才记下这次的画面（没问成的话，下次画面一样也再问）
    lastSig = shot.sig ?? null;
    const { say } = parseSay(text);
    if (!say) return "看了一眼，没说话";
    said.unshift({ say, at });
    said.length = Math.min(said.length, KEEP_SAID);
    tell(t, say, { forAi: `陪玩时看了一眼游戏画面，跟玩家说了：「${say}」` });
    return `说了「${say}」`;
  }

  async function radarCheck(
    t: ScheduleTask,
    manual: boolean,
    at: number,
  ): Promise<string> {
    const lg = await resolveLeague(deps!.league());
    if (!manual && t.lastData && t.lastData === lg.version) {
      return "雷达数据没更新，没看（没花钱）";
    }
    const all = makeTools({
      league: deps!.league,
      searchBase: () => null,
      tradeHost: () => "www.pathofexile.com",
    }) as unknown as Record<string, ToolSet[string]>;
    const tools: ToolSet = Object.fromEntries(
      RADAR_TOOLS.map((n) => [n, all[n]]),
    );
    const ai = aiConfig();
    let text = "";
    const cards: Card[] = [];
    await runAgent({
      apiKey: ai.apiKey,
      baseURL: ai.baseURL,
      model: ai.model,
      system: `${radarCheckSystemPrompt(ai.tone)}\n\n${memoryBlock(memoryNotes(), "")}`,
      messages: [{ role: "user", content: radarCheckPrompt(t, at) }],
      tools,
      maxSteps: 5,
      fetch: deps!.fetch,
      signal: AbortSignal.timeout(90_000),
      onText: (d) => {
        text += d;
      },
      onToolCall: () => {},
      onToolDone: (_id, ok, output) => {
        const card = ok ? (output as ToolOutput | undefined)?.card : null;
        if (card) cards.push(card);
      },
      onUsage: (u) => charge(u, at),
    });
    patchTask(t.id, { lastData: lg.version });
    const r = parseSay(text);
    if (!r.say) return "看了雷达，没什么要说的";
    tell(t, r.say, {
      points: r.points,
      cards: cards.slice(-2),
      forAi: `定时看雷达（${t.name}）跟玩家说了：「${r.say}」${r.points.length ? `；${r.points.join("；")}` : ""}`,
    });
    return `说了「${r.say}」`;
  }

  /** 跑一次（manual：设置页里点「试一下」，不管时间和条件） */
  async function run(t: ScheduleTask, manual: boolean): Promise<string> {
    const at = now();
    running.value = t.id;
    let result: string;
    try {
      if (t.kind === "remind") {
        result = remind(t);
      } else if (!aiConfig().apiKey) {
        result = "没有 DeepSeek key，没跑";
        noteOnce(
          "key",
          "**定时任务要先填 DeepSeek key**\n- 在设置的「雷达和 AI」里填上，看屏幕和看雷达才能跑；提醒不用",
          "定时任务因为没有 DeepSeek key，看屏幕和看雷达都没跑。",
        );
      } else if (overBudget(at)) {
        result = "今天的钱花到上限了，没跑";
        noteOnce(
          `budget:${localDay(new Date(at))}`,
          "**今天定时任务的钱花到上限了**\n- 陪玩看屏幕和看雷达今天先停，提醒照常\n- 上限在设置的「雷达和 AI」里改",
          "今天定时任务的花费到了上限，看屏幕和看雷达先停了。",
          "今天定时任务的钱花到上限了",
        );
      } else {
        result =
          t.kind === "glance"
            ? await glance(t, manual, at)
            : await radarCheck(t, manual, at);
      }
    } catch (e) {
      result =
        e instanceof ToolError ? e.message : `出错了：${describeAiError(e)}`;
    } finally {
      running.value = null;
    }
    if (t.when.type === "once" && !manual) {
      deleteTask(t.id);
    } else if (manual) {
      patchTask(t.id, { lastResult: `试了一下：${result}` });
    } else {
      patchTask(t.id, { lastRun: at, lastResult: result });
    }
    return result;
  }

  /** 看看有没有该跑的：一次只跑一个，最早该跑的先跑 */
  async function tick() {
    if (!deps || running.value != null) return;
    const cfg = radarConfig();
    const t0 = now();
    const tasks = cfg.schedules ?? [];
    for (const t of tasks) {
      if (dueState(t, t0) !== "missed") continue;
      const next = nextRun(t)!;
      const lastResult = `错过了 ${md(next)} 那次（查价器没开或者不在游戏里）`;
      patchTask(
        t.id,
        t.when.type === "once"
          ? { enabled: false, lastRun: next, lastResult }
          : { lastRun: next, lastResult },
      );
    }
    if (cfg.schedulesPaused) return;
    const date = new Date(t0);
    const due = (radarConfig().schedules ?? []).filter(
      (t) =>
        dueState(t, t0) === "due" &&
        (!t.onlyInGame || deps!.inGame()) &&
        inHours(t.hours, date) &&
        // 要问 AI 的，等助手说完这一句
        (t.kind === "remind" || !useAssistant().busy.value),
    );
    if (!due.length) return;
    due.sort((a, b) => nextRun(a)! - nextRun(b)!);
    await run(due[0], false);
  }

  /** 开始（查价器启动时一次）：从头记最近说过的话和画面 */
  function start(d: ScheduleDeps) {
    deps = d;
    lastSig = null;
    said.length = 0;
    warned.clear();
    if (timer) clearInterval(timer);
    timer = setInterval(() => {
      tick().catch(() => {});
    }, TICK_MS);
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    deps = null;
  }

  /** 设置页里「试一下」：马上跑一次（不管时间和条件，不算进下次什么时候跑） */
  async function runNow(id: number): Promise<string> {
    const t = scheduleTasks().find((x) => x.id === id);
    if (!t) return "没有这个任务";
    if (!deps) return "查价器还没准备好";
    if (running.value != null) return "正在跑别的任务，等一下";
    return run(t, true);
  }

  return { running, start, stop, tick, runNow };
});
