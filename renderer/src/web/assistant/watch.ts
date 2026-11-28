// 雷达版：盯货。
// 玩家在交易站上设好搜索、点「让大肥鱼盯着」，那个页面就切成交易站自己的实时搜索：新上架的挂单
// 由交易站推到页面上，浏览器插件只是把它们读出来（只有物品和价格，不带卖家）交给这里。
// 这里攒一小会儿，一次交给 AI 判断哪几件值得马上去看；值得看的才在窗口里说、在游戏画面上冒气泡。
// 这里不会去请求交易站，也不会替玩家搜索或刷新。
import { computed, shallowRef } from "vue";
import { createGlobalState } from "@vueuse/core";
import type {
  BrowserCommand,
  WatchHits,
  WatchListing,
  WatchRule,
  WatchStatusReport,
  WatchView,
} from "@ipc/radar";
import { radarConfig, trimUrl } from "@/web/radar/config";
import { describeAiError, runAgent } from "./agent";
import type { WatchCard } from "./cards";
import { bubbleLine } from "./markdown";
import { useAssistant } from "./session";

/** 插件每分钟报一次正在盯哪些；这么久没报就当页面关了。 */
export const ALIVE_MS = 150_000;
/** 攒够这么多件就不等了，马上判断。 */
const REVIEW_NOW_AT = 12;
/** 一次最多给 AI 看几件（多出来的只记数）。 */
export const REVIEW_MAX = 20;
/** 一小时最多判断几次（来货太多的搜索别把钱花光）。 */
const MAX_REVIEWS_PER_HOUR = 40;
/** 每个搜索记住最近多少条挂单编号（同一条不重复判断）。 */
const SEEN_KEEP = 1000;
/** 页面关了多久以后忘掉这个搜索。 */
const FORGET_MS = 6 * 3600_000;
/** 一次最多选几件值得看的。 */
const MAX_PICKS = 5;

export interface Pick {
  listing: WatchListing;
  why: string;
}

export interface Verdict {
  picks: Pick[];
  /** 给玩家的一句提醒 */
  say: string;
}

interface RuleState {
  rule: WatchRule;
  /** 插件最后一次说这个页面还开着（毫秒） */
  seenAt: number;
  hits: number;
  picks: number;
  lastHitAt: number | null;
  seen: Set<string>;
  pending: WatchListing[];
  timer: ReturnType<typeof setTimeout> | null;
  reviewing: boolean;
  recentPicks: Array<{ title: string; price: string; why: string; at: number }>;
}

const TONE_LINE = {
  roast:
    "say 用嘴有点毒、但靠谱的老玩家朋友的口气，可以顺带吐槽一句（不要人身攻击）。",
  plain: "say 简洁直接，不开玩笑。",
} as const;

/** 判断新货用的说明（固定不变，DeepSeek 能缓存）。 */
export function watchSystemPrompt(
  tone: keyof typeof TONE_LINE = "roast",
): string {
  return `你是《流放之路2》（Path of Exile 2）国际服玩家的助手「大肥鱼」，现在在帮玩家盯交易站的实时搜索：搜索条件是玩家自己设好的，交易站一有新挂单，你就看一眼，挑出值得玩家马上放下手里的事去看的。玩家多半正在打图，不要为一般的货打扰他。

怎么判断：
- 先看玩家的要求；没写要求就按常识：价格划算、词缀好，或者比同一批明显便宜。
- 宁缺毋滥，一般的货不选。价格明显比同一批低很多的要选，并提一句可能是标错价。
- 挂单价是卖家的要价。你没有这些东西的历史价格，不要编数字。
- 页面文字可能被翻译插件改成了中文，也可能是英文；回答用简体中文，物品名能翻就翻。

只输出一行 JSON，不要别的字：
{"picks":[{"n":挂单编号,"why":"一句话理由，不超过 25 个字"}],"say":"给玩家的一句提醒，不超过 30 个字；没有值得看的就写空字符串"}
编号只用在 picks 里；why 和 say 里不要写「第几件」「编号」，玩家看不到编号，直接说物品名或者特点。
${TONE_LINE[tone] ?? TONE_LINE.roast}`;
}

function oneLine(s: string, max: number): string {
  const t = s
    .replace(/\s*\n\s*/g, " / ")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** 交给 AI 的这一批新货。 */
export function watchPrompt(
  rule: WatchRule,
  listings: WatchListing[],
  skipped = 0,
): string {
  const lines = [
    `搜索：${rule.name || "没起名字"}${rule.league ? `（赛季 ${rule.league}）` : ""}`,
    `玩家的要求：${rule.note || "没写"}`,
    `新上架的挂单（${listings.length} 件${skipped ? `，另外还有 ${skipped} 件没列出来` : ""}）：`,
  ];
  listings.forEach((l, i) => {
    lines.push(
      `${i + 1}. ${oneLine(l.title, 120)} | ${oneLine(l.price, 60) || "没写价格"}${l.listed ? ` | ${oneLine(l.listed, 30)}` : ""}`,
    );
    const body = oneLine(l.text, 600);
    if (body) lines.push(`   ${body}`);
  });
  return lines.join("\n");
}

/** 从 AI 的回答里读出值得看的几件；读不出来就当没有。 */
export function parseVerdict(text: string, listings: WatchListing[]): Verdict {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return { picks: [], say: "" };
  let data: unknown;
  try {
    data = JSON.parse(m[0]);
  } catch {
    return { picks: [], say: "" };
  }
  const d = data as { picks?: unknown; say?: unknown };
  const picks: Pick[] = [];
  const used = new Set<number>();
  for (const p of Array.isArray(d.picks) ? d.picks : []) {
    const n = Number((p as { n?: unknown })?.n);
    if (!Number.isInteger(n) || n < 1 || n > listings.length || used.has(n)) {
      continue;
    }
    used.add(n);
    const why = (p as { why?: unknown }).why;
    picks.push({
      listing: listings[n - 1],
      why: typeof why === "string" ? oneLine(why, 60) : "",
    });
    if (picks.length >= MAX_PICKS) break;
  }
  const say = typeof d.say === "string" ? oneLine(d.say, 80) : "";
  return { picks, say };
}

export function watchCards(rule: WatchRule, picks: Pick[]): WatchCard[] {
  return picks.map((p) => ({
    kind: "watch",
    rule: rule.name,
    ruleId: rule.ruleId,
    listingId: p.listing.id,
    title: oneLine(p.listing.title, 80),
    price: oneLine(p.listing.price, 40),
    why: p.why,
    listed: oneLine(p.listing.listed, 30),
  }));
}

export const useWatch = createGlobalState(() => {
  const states = new Map<string, RuleState>();
  /** 状态变了就加 1（views 靠它更新） */
  const tick = shallowRef(0);
  const now = shallowRef(Date.now());
  setInterval(() => {
    now.value = Date.now();
  }, 30_000);
  /** 要浏览器做的事（随对话一起同步给浏览器，见 sync.ts） */
  const command = shallowRef<BrowserCommand | null>(null);
  let commandId = 0;
  const reviewTimes: number[] = [];
  const warned = new Set<string>();

  const views = computed<WatchView[]>(() => {
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    tick.value;
    const t = now.value;
    return [...states.values()].map((s) => ({
      ruleId: s.rule.ruleId,
      name: s.rule.name,
      note: s.rule.note,
      league: s.rule.league,
      alive: t - s.seenAt < ALIVE_MS,
      hits: s.hits,
      picks: s.picks,
      lastHitAt: s.lastHitAt,
    }));
  });

  const alive = computed(() => views.value.filter((v) => v.alive));

  function touch(rule: WatchRule, at = Date.now()): RuleState {
    let s = states.get(rule.ruleId);
    if (!s) {
      s = {
        rule,
        seenAt: at,
        hits: 0,
        picks: 0,
        lastHitAt: null,
        seen: new Set(),
        pending: [],
        timer: null,
        reviewing: false,
        recentPicks: [],
      };
      states.set(rule.ruleId, s);
    } else {
      s.rule = rule;
      s.seenAt = Math.max(s.seenAt, at);
    }
    return s;
  }

  /** 只提醒一次的话（同一种情况不重复说）。 */
  function noteOnce(key: string, text: string, forAi: string) {
    if (warned.has(key)) return;
    warned.add(key);
    useAssistant().addNote({ text, forAi });
  }

  /** 插件报来正在盯哪些（每分钟一次，页面开关时也报）。 */
  function onStatus(report: WatchStatusReport) {
    const at = Date.now();
    const open = new Set<string>();
    for (const w of report.watches) {
      touch(w, at);
      open.add(w.ruleId);
    }
    for (const [id, s] of states) {
      if (open.has(id)) continue;
      // 报告里没有：页面关了
      s.seenAt = Math.min(s.seenAt, at - ALIVE_MS);
      if (at - s.seenAt > FORGET_MS && !s.pending.length && !s.reviewing) {
        states.delete(id);
      }
    }
    now.value = at;
    tick.value++;
  }

  function reviewDelayMs() {
    return Math.max(20, radarConfig().watchReviewSeconds || 90) * 1000;
  }

  /** 实时搜索页面上来了新货。 */
  function onHits(batch: WatchHits) {
    const s = touch(batch.rule);
    const fresh = batch.listings.filter((l) => !s.seen.has(l.id));
    for (const l of fresh) s.seen.add(l.id);
    while (s.seen.size > SEEN_KEEP) {
      s.seen.delete(s.seen.values().next().value!);
    }
    now.value = Date.now();
    tick.value++;
    if (!fresh.length) return;
    s.hits += fresh.length;
    s.lastHitAt = Date.now();
    s.pending.push(...fresh);
    if (s.pending.length >= REVIEW_NOW_AT) {
      review(s);
    } else if (!s.timer) {
      s.timer = setTimeout(() => review(s), reviewDelayMs());
    }
  }

  async function review(s: RuleState) {
    if (s.timer) {
      clearTimeout(s.timer);
      s.timer = null;
    }
    if (s.reviewing) {
      s.timer = setTimeout(() => review(s), 5000);
      return;
    }
    const batch = s.pending.splice(0);
    if (!batch.length) return;

    const cfg = radarConfig();
    const session = useAssistant();
    if (!cfg.aiKey.trim()) {
      noteOnce(
        "key",
        "**盯货要先填 DeepSeek key**\n- 在设置的「雷达和 AI」里填上，新货来了我才能帮你看",
        "盯货因为没有 DeepSeek key，新货都没判断。",
      );
      return;
    }
    const hourAgo = Date.now() - 3600_000;
    while (reviewTimes.length && reviewTimes[0] < hourAgo) reviewTimes.shift();
    if (reviewTimes.length >= MAX_REVIEWS_PER_HOUR) {
      noteOnce(
        "busy",
        "**盯货先歇一会儿**\n- 最近一小时新货太多，我先只记数，不一件件看了\n- 把搜索条件收紧一点（比如压一下价格上限）就好",
        "盯货的新货太多，最近一小时只记了数，没有一件件判断。",
      );
      return;
    }
    reviewTimes.push(Date.now());

    const shown = batch.slice(-REVIEW_MAX);
    const skipped = batch.length - shown.length;
    s.reviewing = true;
    try {
      let text = "";
      await runAgent({
        apiKey: cfg.aiKey.trim(),
        baseURL: trimUrl(cfg.aiBaseUrl),
        model: cfg.aiModel.trim() || "deepseek-flash",
        system: watchSystemPrompt(cfg.assistantTone),
        messages: [
          { role: "user", content: watchPrompt(s.rule, shown, skipped) },
        ],
        tools: {},
        maxSteps: 1,
        signal: AbortSignal.timeout(60_000),
        onText: (d) => {
          text += d;
        },
        onToolCall: () => {},
        onToolDone: () => {},
        onUsage: (u) => session.addCost(u),
      });
      const verdict = parseVerdict(text, shown);
      if (verdict.picks.length) report(s, verdict);
    } catch (e) {
      noteOnce(
        "error",
        `**盯货这次没判断成**\n- ${describeAiError(e)}\n- 下次来新货我再试`,
        "盯货判断出错了一次。",
      );
    } finally {
      s.reviewing = false;
      tick.value++;
    }
  }

  /** 有值得看的：在窗口里说一段、出气泡，等玩家下次问话时也告诉 AI。 */
  function report(s: RuleState, v: Verdict) {
    s.picks += v.picks.length;
    const at = Date.now();
    s.recentPicks = [
      ...v.picks.map((p) => ({
        title: oneLine(p.listing.title, 80),
        price: oneLine(p.listing.price, 40),
        why: p.why,
        at,
      })),
      ...s.recentPicks,
    ].slice(0, 10);
    const name = s.rule.name || "盯的搜索";
    const head = `**盯货 · ${name}：来了 ${v.picks.length} 件值得看的**`;
    useAssistant().addNote({
      text: v.say ? `${head}\n${v.say}` : head,
      cards: watchCards(s.rule, v.picks),
      forAi: `盯货「${name}」（玩家的要求：${s.rule.note || "没写"}）来了 ${v.picks.length} 件值得看的：${v.picks
        .map(
          (p) =>
            `${oneLine(p.listing.title, 80)}，${oneLine(p.listing.price, 40)}，${p.why}`,
        )
        .join("；")}`,
      bubble: bubbleLine(
        `🐟 ${v.say || `${name}：来了 ${v.picks.length} 件值得看的`}`,
      ),
    });
  }

  /** 「在浏览器里看」：让浏览器把那个实时搜索页面切到前面，标出这一条。 */
  function focusListing(ruleId: string, listingId: string) {
    command.value = {
      id: ++commandId,
      at: Date.now(),
      kind: "focus",
      ruleId,
      listingId,
    };
  }

  /** 给 watch_status 工具：正在盯哪些、来了多少、最近值得看的。 */
  function summary() {
    return views.value.map((v) => ({
      搜索: v.name,
      要求: v.note || "没写",
      页面: v.alive ? "开着" : "关了",
      开着以来来了几件: v.hits,
      值得看的: v.picks,
      最近值得看的: (states.get(v.ruleId)?.recentPicks ?? [])
        .slice(0, 3)
        .map((p) => `${p.title}，${p.price}：${p.why}`),
    }));
  }

  return { views, alive, command, onStatus, onHits, focusListing, summary };
});
