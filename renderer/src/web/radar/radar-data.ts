// 雷达数据的格式和纯函数（不依赖 Vue，方便测试）。
// 数据来自雷达网站导出的静态文件：
//   <网站>/data/status.json          每个赛季的文件夹名（slug）和数据版本
//   <网站>/data/<slug>/gear.json     全部传奇装备：价格、在售、24 小时 / 3 天涨跌（已扣掉崇高石和神圣石之间的汇率变化）、市场状态
// 字段的含义和 radar/signals.py 里的 _gear 一致。
import { ItemRarity, type ParsedItem } from "@/parser";

export interface GearState {
  /** 供不应求 / 正在涨价 / 在售堆积 / 热门 */
  label: string;
  /** 一句话原因，比如「只有 15 件在售，3 天里又少了 21%，价格没跌」 */
  why: string;
  /** 按哪个时间段判断的：「24 小时」或「3 天」 */
  window?: string;
}

export interface GearEntry {
  key: string;
  /** 英文名，和查价器数据里的 refName 一样 */
  name: string;
  name_zh?: string;
  name_tw?: string;
  /** 英文底材名，和查价器数据里的 unique.base 一样（同名传奇有普通底材和「符炼」底材两种） */
  base_type: string;
  base_zh?: string;
  base_tw?: string;
  category?: string;
  type?: string;
  corrupted?: boolean;
  value_div: number | null;
  value_ex: number | null;
  listings: number | null;
  /** 24 小时 / 3 天的价格变化（0.1 = 涨 10%），已扣掉汇率 */
  c24: number | null;
  c72: number | null;
  /** 24 小时 / 3 天的在售数量变化（负数 = 变少） */
  l24: number | null;
  l72: number | null;
  state: GearState | null;
  /** 走势：走高 / 走低 / 横盘 …… */
  trend?: string | null;
}

export interface GearFile {
  league: string;
  /** 最新一次采集的时间（秒） */
  latest_ts: number | null;
  states?: string[];
  items: GearEntry[];
}

export interface StatusFile {
  generated_at?: number;
  leagues: Array<{ league: string; slug: string; latest_ts?: number | null }>;
}

/** 按英文名分组：同一个名字可能有好几种底材。 */
export type GearIndex = Map<string, GearEntry[]>;

export function indexGear(items: readonly GearEntry[]): GearIndex {
  const index: GearIndex = new Map();
  for (const entry of items) {
    const list = index.get(entry.name);
    if (list) list.push(entry);
    else index.set(entry.name, [entry]);
  }
  return index;
}

/**
 * 找这件传奇在雷达里对应的那一行：英文名和底材都要对上。
 * 只按名字找会出错：同名传奇的「符炼」底材和普通底材价格能差好几倍。
 * 底材对不上（比如查价器的数据还没更新到新传奇）就不给结论。
 */
export function matchGear(
  index: GearIndex | null | undefined,
  item: ParsedItem,
): GearEntry | null {
  if (!index || item.rarity !== ItemRarity.Unique || !item.info.unique) {
    return null;
  }
  const list = index.get(item.info.refName);
  if (!list) return null;
  const sameBase = list.filter((e) => e.base_type === item.info.unique!.base);
  if (sameBase.length <= 1) return sameBase[0] ?? null;
  return (
    sameBase.find((e) => Boolean(e.corrupted) === item.isCorrupted) ??
    sameBase[0]
  );
}

const MINUS = "−";

/** 涨跌百分比，写法和雷达网站一样：+1.6% / −2.7% / 0.0% / —。 */
export function fmtPct(x: number | null | undefined): string {
  if (x == null || !Number.isFinite(x)) return "—";
  const p = x * 100;
  const a = Math.abs(p);
  const s =
    a >= 1000
      ? Math.round(a).toLocaleString("en-US")
      : a.toFixed(a >= 100 ? 0 : 1);
  return `${p >= 0.05 ? "+" : p <= -0.05 ? MINUS : ""}${s}%`;
}

/** 涨跌的颜色：和雷达网站一样，涨是红色、跌是绿色。 */
export function changeTone(
  x: number | null | undefined,
): "up" | "down" | "flat" {
  if (x == null || !Number.isFinite(x)) return "flat";
  return x >= 0.0005 ? "up" : x <= -0.0005 ? "down" : "flat";
}

/** 在售数量的变化：优先用状态判断时用的那个时间段。 */
export function listingChange(
  e: GearEntry,
): { window: string; change: number } | null {
  const prefer3d = e.state?.window === "3 天";
  const order: Array<[string, number | null]> = prefer3d
    ? [
        ["3 天", e.l72],
        ["24 小时", e.l24],
      ]
    : [
        ["24 小时", e.l24],
        ["3 天", e.l72],
      ];
  for (const [window, change] of order) {
    if (change != null && Number.isFinite(change)) return { window, change };
  }
  return null;
}

/** 「2 小时前」这样的写法；不知道时间就返回空字符串。 */
export function ageText(
  latestTs: number | null | undefined,
  nowMs = Date.now(),
): string {
  if (!latestTs) return "";
  const minutes = Math.max(0, Math.round((nowMs / 1000 - latestTs) / 60));
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} 小时前`;
  return `${Math.round(hours / 24)} 天前`;
}

/** 数据超过 6 小时没更新，就提醒一下（雷达平时 1～2 小时更新一次）。 */
export function isStale(
  latestTs: number | null | undefined,
  nowMs = Date.now(),
): boolean {
  return !!latestTs && nowMs / 1000 - latestTs > 6 * 3600;
}

/** 雷达网站上这件装备的页面。 */
export function itemUrl(site: string, key: string): string {
  return `${site}/item/${key.split("/").map(encodeURIComponent).join("/")}`;
}

/** 四种状态各自的颜色（和雷达网站的卡片一样）。 */
export function stateTone(label: string | undefined): string {
  switch (label) {
    case "供不应求":
      return "scarce";
    case "正在涨价":
      return "rise";
    case "热门":
      return "hot";
    case "在售堆积":
      return "glut";
    default:
      return "none";
  }
}
