// 「问 AI」：把这件物品的原文、雷达数据、查价器已经查到的挂单交给 DeepSeek，让它用中文说值多少、该怎么办。
// 只在玩家点按钮时才发请求，用的是玩家自己在设置里填的 key，请求直接从这台电脑发到 DeepSeek。
import type { GearEntry } from "./radar-data";
import { ageText, fmtPct, listingChange } from "./radar-data";
import type { TradeSnapshot } from "./trade-share";
import {
  describeConditions,
  type SearchBase,
} from "@/web/assistant/trade-search";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AskContext {
  league: string;
  /** 游戏里复制出来的物品原文 */
  itemText: string;
  isUnique: boolean;
  gear: GearEntry | null;
  gearLatestTs: number | null;
  /** 查价器窗口上方显示的 poe.ninja 参考价，比如「120 崇高石」 */
  ninjaPrice: string | null;
  trade: TradeSnapshot | null;
  /** 1 神圣石 = 多少崇高石 */
  exPerDiv: number | null;
}

// 交易站的通货代号 → 简体中文名（和雷达网站用的名字一样，来自官方繁体客户端）
const CURRENCY_ZH: Record<string, string> = {
  exalted: "崇高石",
  divine: "神圣石",
  chaos: "混沌石",
  regal: "富豪石",
  aug: "增幅石",
  transmute: "蜕变石",
  vaal: "瓦尔宝珠",
  annul: "无效石",
  alch: "点金石",
};

export const SYSTEM_PROMPT = `你是《流放之路2》（Path of Exile 2）国际服的交易助手，帮玩家判断手上这件物品值多少、该怎么卖或买。
玩家已经在查价窗口里看到了价格、挂单和雷达状态。不要复述这些数字，要给出他自己一眼看不出来的判断。
规则：
- 只根据下面给的数据判断：物品原文（含词缀等级和数值范围）、雷达市场数据、poe.ninja 参考价、交易站挂单（含对方装备的词缀）。数据里没有的不要编；拿不准就直说。
- 重点比较玩家这件和挂单里的装备：哪条词缀更好、差在哪、数值在范围里算高还是低，据此判断它该排在第几便宜的位置。
- 挂单价是卖家的要价，不一定能成交；最便宜的几条里可能有压价、标错价或者离线的卖家，挂了好几天还没卖掉的价格多半卖不动。
- 雷达的涨跌已经扣掉了崇高石和神圣石之间的汇率变化。
- 用简体中文回答，物品名和词缀照原文写。不超过 150 字，分三行：
估价：……（能卖出去的价，和想快点出手的价）
建议：……（比如现在适合卖、先别买、可以收）
理由：……（说你看出来的东西）`;

function money(amount: number, currency: string): string {
  const n = Number.isInteger(amount)
    ? String(amount)
    : amount.toFixed(2).replace(/\.?0+$/, "");
  return `${n} ${CURRENCY_ZH[currency] ?? currency}`;
}

function round(x: number): string {
  if (x >= 100) return String(Math.round(x));
  if (x >= 10) return x.toFixed(1).replace(/\.0$/, "");
  return x.toFixed(2).replace(/\.?0+$/, "");
}

function gearLines(gear: GearEntry, latestTs: number | null): string[] {
  const age = ageText(latestTs);
  const lines = [`雷达市场数据${age ? `（${age}采集）` : ""}：`];
  if (gear.state) {
    lines.push(`- 状态：${gear.state.label}——${gear.state.why}`);
  } else {
    lines.push("- 状态：没有明显信号");
  }
  const prices: string[] = [];
  if (gear.value_div != null) prices.push(`${round(gear.value_div)} 神圣石`);
  if (gear.value_ex != null) prices.push(`${round(gear.value_ex)} 崇高石`);
  if (prices.length)
    lines.push(`- 参考价（poe.ninja 汇总）：${prices.join(" ≈ ")}`);
  if (gear.listings != null) {
    const l = listingChange(gear);
    lines.push(
      `- 在售：${gear.listings} 件${l ? `，${l.window} ${fmtPct(l.change)}` : ""}`,
    );
  }
  lines.push(
    `- 价格变化：24 小时 ${fmtPct(gear.c24)}，3 天 ${fmtPct(gear.c72)}`,
  );
  if (gear.trend) lines.push(`- 走势：${gear.trend}`);
  return lines;
}

function tradeLines(trade: TradeSnapshot): string[] {
  if (!trade.listings.length) {
    return [`交易站：按当前条件搜到 ${trade.total} 条挂单，没有价格可看。`];
  }
  const lines = [
    `交易站挂单（按当前条件共 ${trade.total}${trade.inexact ? "+" : ""} 条，下面是最便宜的 ${trade.listings.length} 条）：`,
  ];
  trade.listings.forEach((r, i) => {
    const extra = [
      r.times > 1 ? `同价 ${r.times} 件` : "",
      r.age,
      r.instant ? "可直接买" : r.online === "offline" ? "卖家离线" : "",
    ].filter(Boolean);
    lines.push(
      `${i + 1}. ${money(r.amount, r.currency)}${extra.length ? `（${extra.join("，")}）` : ""}`,
    );
    if (r.props?.length) lines.push(`   属性：${r.props.join("；")}`);
    if (r.mods?.length) lines.push(`   词缀：${r.mods.join("；")}`);
    if (r.tags?.length) lines.push(`   标记：${r.tags.join("；")}`);
  });
  return lines;
}

/** 这件物品的全部数据（「问 AI」和「发给助手」共用），不含提问。 */
export function buildItemBrief(ctx: AskContext): string {
  const parts: string[] = [
    `赛季：${ctx.league || "不知道"}`,
    "物品原文（游戏里按 Ctrl+C 复制的）：",
    '"""',
    ctx.itemText.trim(),
    '"""',
  ];
  if (ctx.gear) {
    parts.push(...gearLines(ctx.gear, ctx.gearLatestTs));
  } else if (ctx.isUnique) {
    parts.push(
      "雷达市场数据：雷达里没有这件传奇（在售太少，或者这个赛季没有统计）。",
    );
  } else {
    parts.push("雷达市场数据：只有传奇装备才有，这件没有。");
  }
  if (ctx.ninjaPrice) parts.push(`poe.ninja 参考价：${ctx.ninjaPrice}`);
  if (ctx.trade) {
    parts.push(...tradeLines(ctx.trade));
  } else {
    parts.push("交易站：还没有搜索，没有挂单数据。");
  }
  if (ctx.exPerDiv)
    parts.push(`汇率：1 神圣石 ≈ ${round(ctx.exPerDiv)} 崇高石。`);
  return parts.join("\n");
}

/** 组装「问 AI」快捷操作发给模型的对话。 */
export function buildMessages(ctx: AskContext): ChatMessage[] {
  return [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: `${buildItemBrief(ctx)}\n请判断这件物品大概值多少、现在该怎么办。`,
    },
  ];
}

/**
 * 「发给助手」：同一份数据，交给助手窗口接着聊。
 * 带上查价窗口当时的搜索条件（编号给助手的 trade_search 用），助手可以在上面改几条再去市集搜。
 */
export function buildHandoff(
  ctx: AskContext,
  title: string,
  search: SearchBase | null = null,
): { title: string; text: string; search: SearchBase | null } {
  const parts = [`【查价器发来的装备】`, buildItemBrief(ctx)];
  const conditions = search ? describeConditions(search) : [];
  if (conditions.length) {
    parts.push(
      "查价条件（要准备市集搜索时，trade_search 用这里的编号）：",
      ...conditions,
    );
  }
  parts.push(
    "（以上是查价器自动整理的数据。玩家在查价窗口里已经看到了价格和挂单，不用复述。）",
  );
  return { title, text: parts.join("\n"), search };
}

export interface AskOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  signal?: AbortSignal;
  onDelta: (text: string) => void;
}

/** 调用 OpenAI 格式的对话接口（DeepSeek），一边收一边把文字交给 onDelta。 */
export async function askChat(opts: AskOptions): Promise<void> {
  const base = opts.baseUrl.trim().replace(/\/+$/, "");
  const body: Record<string, unknown> = {
    model: opts.model.trim(),
    messages: opts.messages,
    stream: true,
    max_tokens: 600,
  };
  if (isDeepSeek(base)) {
    // DeepSeek 默认开「思考模式」，要等很久才出字；查价只要快速的结论，所以关掉。
    body.thinking = { type: "disabled" };
  }
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "authorization": `Bearer ${opts.apiKey.trim()}`,
    },
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  if (!res.ok) {
    throw new Error(await describeHttpError(res));
  }
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("text/event-stream") || !res.body) {
    // 不是流式返回，就一次读完
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = json.choices?.[0]?.message?.content;
    if (text) opts.onDelta(text);
    return;
  }
  await readSSE(res.body, (chunk) => {
    const delta = (
      chunk as { choices?: Array<{ delta?: { content?: string | null } }> }
    ).choices?.[0]?.delta?.content;
    if (delta) opts.onDelta(delta);
  });
}

function isDeepSeek(base: string): boolean {
  try {
    return new URL(base).hostname.endsWith("deepseek.com");
  } catch {
    return false;
  }
}

/** 读 SSE：一行一个「data: {...}」，最后是「data: [DONE]」。 */
export async function readSSE(
  stream: ReadableStream<Uint8Array>,
  onData: (json: unknown) => void,
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const handle = (line: string): boolean => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return false;
    const payload = trimmed.slice(5).trim();
    if (payload === "[DONE]") return true;
    try {
      onData(JSON.parse(payload));
    } catch {
      // 不完整或者不是 JSON 的行（比如保活注释）跳过
    }
    return false;
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        if (handle(line)) return;
      }
    }
    buffer += decoder.decode();
    if (buffer) handle(buffer);
  } finally {
    reader.releaseLock();
  }
}

async function describeHttpError(res: Response): Promise<string> {
  let detail = "";
  try {
    const json = (await res.json()) as { error?: { message?: string } };
    detail = json.error?.message ?? "";
  } catch {
    // 没有可读的错误信息
  }
  const reason =
    {
      400: "请求不对（模型名写错了？）",
      401: "key 不对或者已经失效",
      402: "账户余额不足",
      422: "参数不对",
      429: "问得太快了，等一会儿再问",
      500: "AI 服务器出错了，等一会儿再问",
      503: "AI 服务器太忙，等一会儿再问",
    }[res.status] ?? `AI 接口返回 ${res.status}`;
  return detail ? `${reason}：${detail}` : reason;
}
