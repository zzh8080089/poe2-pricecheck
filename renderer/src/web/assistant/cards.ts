// 助手窗口里的数据卡片：工具查到的数字（价格、涨跌、在售、走势）直接画给玩家看，
// AI 的回答里只说判断，不用再把数字抄一遍（又省 token，又不会抄错）。
// 这里只把雷达的数据文件整理成卡片要的样子（纯函数，方便测试），画卡片在 ToolCard.vue。
import { ageText, isStale, stateTone } from "@/web/radar/radar-data";
import {
  bjTime,
  rowName,
  selectGear,
  selectSuggest,
  thin,
  type GearFileFull,
  type GearQuery,
  type ItemDetailFile,
  type MarketFile,
  type MarketRow,
  type SuggestFile,
} from "./shape";

export type Unit = "div" | "ex";

export interface Money {
  amount: number;
  unit: Unit;
}

/** 1 神圣石以上用神圣石，否则用崇高石（和雷达网站一样）。 */
export function moneyOf(
  div: number | null | undefined,
  ex: number | null | undefined,
): Money | null {
  if (div != null && Number.isFinite(div) && div >= 1)
    return { amount: div, unit: "div" };
  if (ex != null && Number.isFinite(ex)) return { amount: ex, unit: "ex" };
  return null;
}

export interface CardTime {
  /** 「11-24 19:12 · 31 小时前」 */
  text: string;
  /** 超过 6 小时：卡片上标成金色提醒 */
  stale: boolean;
}

function cardTime(ts: number | null | undefined, nowMs: number): CardTime {
  if (!ts) return { text: "不知道采集时间", stale: false };
  return {
    text: `${bjTime(ts)} · ${ageText(ts, nowMs)}`,
    stale: isStale(ts, nowMs),
  };
}

export interface CardRow {
  /** 雷达里的 key，用来打开雷达网站上的页面 */
  key?: string;
  name: string;
  price: Money | null;
  /** 涨跌（0.12 就是 +12%） */
  pct?: number | null;
  /** 状态、评级 */
  badge?: string;
  /** 徽章颜色：scarce 金、rise 红、hot 蓝、glut 绿、none 灰 */
  tone?: string;
}

export interface MarketCard {
  kind: "market";
  time: CardTime;
  exPerDiv: number | null;
  /** 神圣石对崇高石 24 小时的变化 */
  rate24: number | null;
  breadth: { up: number; down: number; flat: number } | null;
  rising: CardRow[];
  falling: CardRow[];
  buy: CardRow[];
}

export interface ItemCard {
  kind: "item";
  time: CardTime;
  key: string;
  name: string;
  en: string;
  type?: string;
  price: Money | null;
  listings: number | null;
  c24: number | null;
  c3d: number | null;
  c7d: number | null;
  /** 价格记录（最多 30 个点，单位见 sparkUnit） */
  spark: number[];
  sparkUnit: Unit;
  rating?: string;
  trend?: string;
  tradeUrl?: string;
}

export interface ListCard {
  kind: "list";
  title: string;
  time: CardTime;
  /** 涨跌那一列是哪个时间段 */
  pctLabel: string;
  rows: CardRow[];
  /** 一共有几件符合（卡片上只列前几件） */
  total: number;
}

export interface TradeCard {
  kind: "trade";
  title: string;
  /** 搜索条件，一行一条 */
  lines: string[];
  url: string;
}

/** 盯货：实时搜索页面上来的一件值得看的新货。 */
export interface WatchCard {
  kind: "watch";
  /** 哪个搜索（玩家起的名字） */
  rule: string;
  ruleId: string;
  listingId: string;
  /** 物品名和底子 */
  title: string;
  /** 价格（交易站页面上的文字） */
  price: string;
  /** 为什么值得看（大肥鱼说的一句话） */
  why: string;
  /** 挂了多久（页面上的文字） */
  listed: string;
}

export type Card = MarketCard | ItemCard | ListCard | TradeCard | WatchCard;

function marketRow(r: MarketRow): CardRow {
  return {
    key: r.key,
    name: rowName(r, true),
    price: moneyOf(r.value_div, r.value_ex),
    pct: r.change ?? null,
  };
}

export function marketCard(m: MarketFile, nowMs = Date.now()): MarketCard {
  return {
    kind: "market",
    time: cardTime(m.latest_ts, nowMs),
    exPerDiv: m.rate?.ex_per_div ?? null,
    rate24: m.rate?.changes?.["24h"]?.change ?? null,
    breadth: m.breadth
      ? { up: m.breadth.up, down: m.breadth.down, flat: m.breadth.flat }
      : null,
    rising: (m.movers?.up ?? []).slice(0, 3).map(marketRow),
    falling: (m.movers?.down ?? []).slice(0, 3).map(marketRow),
    buy: (m.focus?.buy ?? []).slice(0, 3).map(marketRow),
  };
}

export function itemCard(
  d: ItemDetailFile,
  key: string,
  nowMs = Date.now(),
): ItemCard {
  const it = d.item;
  const latest = d.latest;
  const price = latest ? moneyOf(latest.value_div, latest.value_ex) : null;
  const unit: Unit = price?.unit ?? "ex";
  const series = (d.history ?? [])
    .map((h) => (unit === "div" ? h.value_div : h.value_ex))
    .filter((x): x is number => x != null && Number.isFinite(x));
  const ch = (w: string) => d.changes?.[w]?.real ?? null;
  return {
    kind: "item",
    time: cardTime(latest?.ts ?? null, nowMs),
    key,
    name: rowName(it, true),
    en: it.name,
    type: d.type_zh ?? it.category_zh ?? undefined,
    price,
    listings: latest?.listings ?? null,
    c24: ch("24h"),
    c3d: ch("3d"),
    c7d: ch("7d"),
    spark: thin(series, 30),
    sparkUnit: unit,
    rating: d.signals?.rating ?? undefined,
    trend: d.signals?.trend ?? undefined,
    tradeUrl: d.trade_url || undefined,
  };
}

export function gearCard(
  g: GearFileFull,
  opts: GearQuery,
  nowMs = Date.now(),
): ListCard {
  const { rows, limit } = selectGear(g, opts);
  const title = [opts.category, opts.state].filter(Boolean).join(" · ");
  return {
    kind: "list",
    title: title ? `传奇装备 · ${title}` : "传奇装备的市场状态",
    time: cardTime(g.latest_ts, nowMs),
    pctLabel: "24 小时",
    total: rows.length,
    rows: rows.slice(0, limit).map((e) => ({
      key: e.key,
      name: rowName(e, true),
      price: moneyOf(e.value_div, e.value_ex),
      pct: e.c24,
      badge: e.state?.label,
      tone: stateTone(e.state?.label),
    })),
  };
}

export function suggestCard(
  s: SuggestFile,
  limit = 6,
  nowMs = Date.now(),
): ListCard {
  const rows = selectSuggest(s);
  const n = Math.min(Math.max(limit, 1), 12);
  return {
    kind: "list",
    title: "雷达推荐买的",
    time: cardTime(s.latest_ts, nowMs),
    pctLabel: "3 天",
    total: rows.length,
    rows: rows.slice(0, n).map((r) => ({
      key: r.key,
      name: rowName(r, true),
      price: moneyOf(r.value_div, r.value_ex),
      pct: r.sig?.changes?.["3d"] ?? null,
      badge: r.sig?.rating ?? undefined,
      tone: r.sig?.rating === "强烈建议" ? "scarce" : "hot",
    })),
  };
}

/** 价格的显示文字：「6440」「12.5」「0.85」。 */
export function fmtAmount(x: number): string {
  const a = Math.abs(x);
  if (a >= 100) return Math.round(x).toLocaleString("en-US");
  if (a >= 10) return x.toFixed(1).replace(/\.0$/, "");
  return x.toFixed(2).replace(/\.?0+$/, "");
}
