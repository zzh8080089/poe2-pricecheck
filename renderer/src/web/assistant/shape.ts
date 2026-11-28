// 把雷达网站的数据文件整理成给 AI 看的小摘要（纯函数，方便测试）。
// 原始文件很大（全部物品 80 多万字节），整个塞给 AI 又贵又慢，所以每个工具只挑和问题有关的几行，
// 键名用中文，AI 回答时能直接照着说。
import { ageText, fmtPct } from "@/web/radar/radar-data";

// ---------- 雷达文件的格式（只列用得到的字段） ----------

export interface RadarRow {
  key: string;
  name: string;
  name_zh?: string | null;
  name_tw?: string | null;
  base_type?: string | null;
  base_zh?: string | null;
  base_tw?: string | null;
  category?: string | null;
  category_zh?: string | null;
  /** 雷达的分类，比如 UniqueArmours、Runes */
  type?: string | null;
  type_zh?: string | null;
  value_div: number | null;
  value_ex: number | null;
  listings?: number | null;
  corrupted?: boolean;
}

export interface MarketRow extends RadarRow {
  change?: number | null;
  listings_change?: number | null;
  volume_change?: number | null;
  tags?: string[];
}

export interface MarketFile {
  league: string;
  latest_ts: number | null;
  window?: string;
  rate?: {
    ex_per_div: number | null;
    changes?: Record<string, { change: number | null } | null>;
  };
  breadth?: {
    n: number;
    up: number;
    down: number;
    flat: number;
    median: number | null;
  };
  focus?: { buy?: MarketRow[]; pump?: MarketRow[]; sweep?: MarketRow[] };
  movers?: { up?: MarketRow[]; down?: MarketRow[] };
  heat?: Array<{
    zh: string;
    cells?: Record<
      string,
      { n: number; median: number | null; up: number; down: number } | null
    >;
  }>;
  new?: MarketRow[];
}

export interface GearRow extends RadarRow {
  c24: number | null;
  c72: number | null;
  l24: number | null;
  l72: number | null;
  state: { label: string; why: string; window?: string } | null;
  trend?: string | null;
}

export interface GearFileFull {
  league: string;
  latest_ts: number | null;
  items: GearRow[];
}

export interface IndexFile {
  league: string;
  latest_ts: number | null;
  items: RadarRow[];
}

export interface SuggestRow extends RadarRow {
  sig?: {
    trend?: string | null;
    rating?: string | null;
    reasons?: string[];
    risks?: string[];
    changes?: Record<string, number | null>;
    b?: number | null;
    rec?: boolean;
  };
}

export interface SuggestFile {
  league: string;
  latest_ts: number | null;
  ex_per_div?: number | null;
  items: SuggestRow[];
}

type EffectLine = {
  zh?: string | null;
  tw?: string | null;
  en?: string | null;
};

export interface ItemDetailFile {
  item: RadarRow & { level_required?: number | null };
  type_zh?: string | null;
  effects?: {
    properties?: EffectLine[];
    implicit?: EffectLine[];
    explicit?: EffectLine[];
    granted?: EffectLine[];
  };
  signals?: {
    trend?: string | null;
    rating?: string | null;
    reasons?: string[];
    risks?: string[];
    changes?: Record<string, number | null>;
  };
  latest?: {
    ts: number | null;
    value_div: number | null;
    value_ex: number | null;
    listings: number | null;
    spark?: Array<number | null>;
  };
  history?: Array<{
    ts: number;
    value_div: number | null;
    value_ex: number | null;
    listings: number | null;
  }>;
  changes?: Record<string, { real?: number | null; listings?: number | null }>;
  trade_url?: string;
}

// ---------- 小工具 ----------

export function num(x: number): string {
  const a = Math.abs(x);
  if (a >= 100) return String(Math.round(x));
  if (a >= 10) return x.toFixed(1).replace(/\.0$/, "");
  return x.toFixed(2).replace(/\.?0+$/, "");
}

/** 价格：1 神圣石以上用神圣石，否则用崇高石。 */
export function priceText(div: number | null, ex: number | null): string {
  if (div != null && Number.isFinite(div) && div >= 1)
    return `${num(div)} 神圣石`;
  if (ex != null && Number.isFinite(ex)) return `${num(ex)} 崇高石`;
  return "没有价格";
}

/** 物品名：中文名，同名有几种底材时带上底材。 */
export function rowName(r: RadarRow, withBase = false): string {
  const name = r.name_zh || r.name;
  const base = r.base_zh || r.base_type;
  return withBase && base ? `${name}（${base}）` : name;
}

/** 北京时间「11-24 19:12」。 */
export function bjTime(ts: number): string {
  const d = new Date(ts * 1000 + 8 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

function dataTime(latestTs: number | null | undefined, nowMs: number) {
  if (!latestTs) return "不知道";
  return `${bjTime(latestTs)}（${ageText(latestTs, nowMs)}）`;
}

function marketLine(r: MarketRow) {
  return {
    名字: rowName(r, true),
    类别: r.type_zh ?? r.category_zh ?? undefined,
    价格: priceText(r.value_div, r.value_ex),
    涨跌: fmtPct(r.change),
    在售变化: r.listings_change == null ? undefined : fmtPct(r.listings_change),
    成交变化: r.volume_change == null ? undefined : fmtPct(r.volume_change),
    标签: r.tags?.length ? r.tags.join("、") : undefined,
  };
}

// ---------- 各个工具的摘要 ----------

/** 大盘、汇率、正在异动的物品（market-24h.json）。 */
export function shapeMarket(m: MarketFile, nowMs = Date.now(), top = 5) {
  const rate = m.rate;
  const rc = (w: string) => fmtPct(rate?.changes?.[w]?.change ?? null);
  const heat = (m.heat ?? [])
    .map((h) => ({ 分类: h.zh, c: h.cells?.["24h"] }))
    .filter((h) => h.c && h.c.median != null && h.c.n >= 3)
    .sort((a, b) => (b.c!.median ?? 0) - (a.c!.median ?? 0));
  return {
    数据时间: dataTime(m.latest_ts, nowMs),
    说明: "涨跌都已经扣掉神圣石和崇高石之间的汇率变化；统计的是 24 小时。",
    汇率: rate?.ex_per_div
      ? {
          "1 神圣石": `${num(rate.ex_per_div)} 崇高石`,
          "神圣石对崇高石24小时": rc("24h"),
          "3 天": rc("3d"),
          "7 天": rc("7d"),
        }
      : "没有数据",
    大盘: m.breadth
      ? {
          统计件数: m.breadth.n,
          涨: m.breadth.up,
          跌: m.breadth.down,
          持平: m.breadth.flat,
          中位涨跌: fmtPct(m.breadth.median),
        }
      : "没有数据",
    现在值得买: (m.focus?.buy ?? []).slice(0, top).map(marketLine),
    正在被炒: (m.focus?.pump ?? []).slice(0, top).map(marketLine),
    有人在悄悄收货: (m.focus?.sweep ?? []).slice(0, top).map(marketLine),
    涨得最多: (m.movers?.up ?? []).slice(0, top).map(marketLine),
    跌得最多: (m.movers?.down ?? []).slice(0, top).map(marketLine),
    最热的分类: heat.slice(0, top).map((h) => ({
      分类: h.分类,
      中位涨跌: fmtPct(h.c!.median),
      涨的件数: h.c!.up,
      跌的件数: h.c!.down,
    })),
    最冷的分类: heat
      .slice(-3)
      .reverse()
      .map((h) => ({ 分类: h.分类, 中位涨跌: fmtPct(h.c!.median) })),
    新出现的: (m.new ?? []).slice(0, 3).map(marketLine),
  };
}

export const GEAR_STATES = [
  "供不应求",
  "正在涨价",
  "热门",
  "在售堆积",
] as const;

function sameText(a: string | null | undefined, q: string): boolean {
  return !!a && norm(a).includes(q);
}

export interface GearQuery {
  state?: string;
  category?: string;
  limit?: number;
}

/** 按状态和部位挑传奇装备，按价格从高到低排（给 AI 的摘要和窗口里的卡片共用）。 */
export function selectGear(g: GearFileFull, opts: GearQuery) {
  const withState = g.items.filter((e) => e.state);
  const counts: Record<string, number> = {};
  for (const s of GEAR_STATES) counts[s] = 0;
  for (const e of withState)
    counts[e.state!.label] = (counts[e.state!.label] ?? 0) + 1;

  let rows = opts.state
    ? withState.filter((e) => e.state!.label === opts.state)
    : withState;
  const cat = opts.category ? norm(opts.category) : "";
  if (cat) {
    rows = rows.filter(
      (e) =>
        sameText(e.category_zh, cat) ||
        sameText(e.category, cat) ||
        sameText(e.base_zh, cat),
    );
  }
  rows = [...rows].sort((a, b) => (b.value_ex ?? 0) - (a.value_ex ?? 0));
  const limit = Math.min(Math.max(opts.limit ?? 8, 1), 15);
  return { counts, rows, limit };
}

/** 传奇装备的市场状态（gear.json）。 */
export function shapeGear(
  g: GearFileFull,
  opts: GearQuery,
  nowMs = Date.now(),
) {
  const { counts, rows, limit } = selectGear(g, opts);
  return {
    数据时间: dataTime(g.latest_ts, nowMs),
    说明: "只给价格 ≥ 20 崇高石、在售 ≥ 10 件的传奇判断状态；涨跌已扣掉汇率。",
    各状态件数: counts,
    符合条件的件数: rows.length,
    列表: rows.slice(0, limit).map((e) => ({
      "名字": rowName(e, true),
      "部位": e.category_zh ?? e.category ?? undefined,
      "价格": priceText(e.value_div, e.value_ex),
      "在售": e.listings ?? undefined,
      "24小时": fmtPct(e.c24),
      "3天": fmtPct(e.c72),
      "状态": e.state!.label,
      "原因": e.state!.why,
    })),
  };
}

/** 去掉空格和标点、转小写，方便中英文混着搜。 */
export function norm(s: string): string {
  return s.toLowerCase().replace(/[\s'’`"“”·・\-_,，。:：()（）]/g, "");
}

/** 按中文名、繁体名、英文名、底材搜物品（index.json）。 */
export function searchItems(
  rows: readonly RadarRow[],
  query: string,
  limit = 8,
) {
  const q = norm(query);
  if (!q) return [];
  const scored: Array<{ r: RadarRow; score: number }> = [];
  for (const r of rows) {
    let best = 0;
    const fields: Array<[string | null | undefined, number]> = [
      [r.name_zh, 0],
      [r.name_tw, 0],
      [r.name, 0],
      [r.base_zh, 20],
      [r.base_tw, 20],
      [r.base_type, 20],
    ];
    for (const [field, penalty] of fields) {
      if (!field) continue;
      const f = norm(field);
      if (!f) continue;
      let s = 0;
      if (f === q) s = 100;
      else if (f.startsWith(q)) s = 70;
      else if (f.includes(q)) s = 50;
      else if (f.length >= 2 && q.includes(f)) s = 40; // 玩家问「时空之物多少钱」
      if (s) best = Math.max(best, s - penalty);
    }
    if (best > 0) scored.push({ r, score: best });
  }
  scored.sort(
    (a, b) => b.score - a.score || (b.r.value_ex ?? 0) - (a.r.value_ex ?? 0),
  );
  return scored.slice(0, limit).map(({ r }) => ({
    key: r.key,
    名字: rowName(r, true),
    类别: r.type_zh ?? r.category_zh ?? undefined,
    价格: priceText(r.value_div, r.value_ex),
    在售: r.listings ?? undefined,
    已腐化: r.corrupted ? true : undefined,
  }));
}

/** 雷达网站上单件物品数据的文件名（和网站 web/static.js 的 itemFile 一样）。 */
export function itemFile(key: string): string {
  return key
    .split("/")
    .map((s) => s.replace(/[^A-Za-z0-9._-]/gu, "_"))
    .join("/");
}

/** 均匀挑最多 n 个点，最后一个一定保留。 */
export function thin<T>(list: readonly T[], n: number): T[] {
  if (list.length <= n) return [...list];
  const out: T[] = [];
  const step = (list.length - 1) / (n - 1);
  for (let i = 0; i < n; i++) out.push(list[Math.round(i * step)]);
  return out;
}

/** 单件物品的行情、历史和词缀范围（item/<key>.json）。 */
export function shapeDetail(d: ItemDetailFile, nowMs = Date.now()) {
  const it = d.item;
  const latest = d.latest;
  const ch = d.changes ?? {};
  const change = (w: string) => {
    const c = ch[w];
    if (!c || (c.real == null && c.listings == null)) return undefined;
    return {
      价格: fmtPct(c.real ?? null),
      在售: c.listings == null ? undefined : fmtPct(c.listings),
    };
  };
  const effects = [
    ...(d.effects?.implicit ?? []),
    ...(d.effects?.explicit ?? []),
  ]
    .map((e) => e.zh || e.en)
    .filter(Boolean);
  const spark = latest?.spark?.filter((x) => x != null);
  return {
    "名字": rowName(it, true),
    "英文名": it.name,
    "类别": d.type_zh ?? it.category_zh ?? undefined,
    "数据时间": dataTime(latest?.ts ?? null, nowMs),
    "现价": latest ? priceText(latest.value_div, latest.value_ex) : "没有价格",
    "在售": latest?.listings ?? undefined,
    "涨跌": {
      "24小时": change("24h"),
      "3天": change("3d"),
      "7天": change("7d"),
    },
    "走势": d.signals?.trend ?? undefined,
    "雷达评级": d.signals?.rating ?? undefined,
    "理由": d.signals?.reasons?.length ? d.signals.reasons : undefined,
    "风险": d.signals?.risks?.length ? d.signals.risks : undefined,
    "价格记录": thin(d.history ?? [], 10).map((h) => ({
      时间: bjTime(h.ts),
      价格: priceText(h.value_div, h.value_ex),
      在售: h.listings ?? undefined,
    })),
    "poe.ninja 7天走势": spark?.length
      ? `${spark.map((x) => `${num(x!)}%`).join(" → ")}（每天相对 7 天前，按神圣石）`
      : undefined,
    "词缀范围": effects.length ? effects : undefined,
    // 交易站链接不给 AI：窗口里的卡片上有「在市集搜」按钮，AI 不用把长链接抄一遍
  };
}

/** 雷达评为「建议买入」「强烈建议」的物品（suggest.json）。 */
/** 雷达评了级的物品，按雷达的打分从高到低排。 */
export function selectSuggest(s: SuggestFile) {
  return s.items
    .filter((r) => r.sig?.rating)
    .sort((a, b) => (b.sig?.b ?? 0) - (a.sig?.b ?? 0));
}

export function shapeSuggest(s: SuggestFile, limit = 6, nowMs = Date.now()) {
  const rows = selectSuggest(s);
  const n = Math.min(Math.max(limit, 1), 12);
  return {
    数据时间: dataTime(s.latest_ts, nowMs),
    说明: "雷达按「扣掉汇率后稳步在涨、有人在买、还没涨过头」挑的，不保证会涨。",
    共几件: rows.length,
    列表: rows.slice(0, n).map((r) => ({
      "名字": rowName(r, true),
      "类别": r.type_zh ?? r.category_zh ?? undefined,
      "价格": priceText(r.value_div, r.value_ex),
      "评级": r.sig!.rating,
      "走势": r.sig?.trend ?? undefined,
      "24小时": fmtPct(r.sig?.changes?.["24h"] ?? null),
      "3天": fmtPct(r.sig?.changes?.["3d"] ?? null),
      "7天": fmtPct(r.sig?.changes?.["7d"] ?? null),
      "理由": r.sig?.reasons?.slice(0, 2),
      "风险": r.sig?.risks?.length ? r.sig.risks.slice(0, 2) : undefined,
    })),
  };
}
