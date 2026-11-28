// 助手准备市集（交易站）搜索：生成一个带搜索条件的链接，玩家点卡片上的「打开市集」才在浏览器里打开。
// 和查价器自己的「交易站」按钮一样：条件写在链接里，交易站网页打开时自己搜一次；
// 查价器不会为这个在后台请求交易站，也不替玩家点搜索。
import { toRaw } from "vue";
import { setProperty as propSet } from "dot-prop";
import type { ParsedItem } from "@/parser";
import type {
  ItemFilters,
  StatFilter,
} from "@/web/price-check/filters/interfaces";
import { createTradeRequest } from "@/web/price-check/trade/pathofexile-trade";

/** 「发给助手」时记下的查价条件：助手可以在这个基础上改几条再搜。 */
export interface SearchBase {
  /** 交易站的网址（国际服是 www.pathofexile.com），和查价器的「交易站」按钮一样 */
  host: string;
  league: string;
  item: ParsedItem;
  filters: ItemFilters;
  stats: StatFilter[];
}

function clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(toRaw(x))) as T;
}

/** 复制一份查价窗口当前的条件（之后玩家在窗口里改条件，不影响这份）。 */
export function snapshotSearch(
  host: string,
  league: string,
  item: ParsedItem,
  filters: ItemFilters,
  stats: StatFilter[],
): SearchBase {
  return { host, league, item, filters: clone(filters), stats: clone(stats) };
}

export const TRADE_CURRENCY = {
  divine: "神圣石",
  exalted: "崇高石",
  chaos: "混沌石",
} as const;
export type TradeCurrency = keyof typeof TRADE_CURRENCY;

export interface TradeSearchInput {
  /** 用哪几条词缀（查价条件的编号，从 1 开始）；不填就照查价器现在勾选的 */
  stats?: Array<{ id: number; min?: number | null; max?: number | null }>;
  /** 最高价 */
  price_max?: number | null;
  currency?: TradeCurrency;
}

// 交易站内部的几种条件（护甲、DPS 这些），查价器里显示的是翻译，这里给 AI 和卡片用中文名
const INTERNAL_ZH: Record<string, string> = {
  "item.armour": "护甲",
  "item.evasion_rating": "闪避值",
  "item.energy_shield": "能量护盾",
  "item.block": "格挡率",
  "item.total_dps": "总 DPS",
  "item.physical_dps": "物理 DPS",
  "item.elemental_dps": "元素 DPS",
  "item.crit": "暴击率",
  "item.aps": "每秒攻击次数",
  "item.spirit": "精魂",
  "item.base_percentile": "底材数值百分位",
  "item.has_empty_modifier": "空词缀",
};

export function statLabel(s: StatFilter): string {
  const id = s.tradeId[0] ?? "";
  if (id.startsWith("item.")) return INTERNAL_ZH[id] ?? id;
  return s.text;
}

function n(x: number): string {
  return Number.isInteger(x) ? String(x) : String(Math.round(x * 100) / 100);
}

function isSet(x: number | "" | null | undefined): x is number {
  return typeof x === "number" && Number.isFinite(x);
}

function rangeText(
  min: number | "" | null | undefined,
  max: number | "" | null | undefined,
): string {
  if (isSet(min) && isSet(max)) return `${n(min)}～${n(max)}`;
  if (isSet(min)) return `≥ ${n(min)}`;
  if (isSet(max)) return `≤ ${n(max)}`;
  return "";
}

/** 交给 AI 的查价条件清单（编号给 trade_search 用）。 */
export function describeConditions(base: SearchBase): string[] {
  const lines: string[] = [];
  base.stats.forEach((s, i) => {
    if (s.hidden) return;
    const r = s.roll;
    const value = r ? `，这件 ${n(r.value)}` : "";
    const range = !s.disabled && r ? rangeText(r.min, r.max) : "";
    lines.push(
      `${i + 1}. [${s.disabled ? "没勾" : "勾选"}] ${statLabel(s)}${value}${range ? `，搜的是 ${range}` : ""}`,
    );
  });
  return lines;
}

export function tradeSearchUrl(
  host: string,
  league: string,
  body: unknown,
): string {
  return `https://${host}/trade2/search/poe2/${encodeURIComponent(league)}?q=${encodeURIComponent(JSON.stringify(body))}`;
}

export class SearchError extends Error {}

/**
 * 在查价条件的基础上改几条，生成交易站链接和卡片上的条件说明。
 * stats 给了就只用这几条（其余不勾），没给就照查价器现在勾选的。
 */
export function searchFromBase(
  base: SearchBase,
  input: TradeSearchInput,
): { url: string; lines: string[] } {
  const filters = clone(base.filters);
  const stats = clone(base.stats);

  if (input.stats?.length) {
    const want = new Map(input.stats.map((s) => [s.id, s]));
    const bad = [...want.keys()].filter(
      (id) => !Number.isInteger(id) || id < 1 || id > stats.length,
    );
    if (bad.length) {
      throw new SearchError(
        `没有编号 ${bad.join("、")} 的条件（只有 1～${stats.length}）`,
      );
    }
    stats.forEach((s, i) => {
      const w = want.get(i + 1);
      s.disabled = !w;
      if (w && s.roll) {
        if (w.min !== undefined) s.roll.min = w.min ?? "";
        if (w.max !== undefined) s.roll.max = w.max ?? "";
      }
    });
  }

  const body = createTradeRequest(filters, stats, base.item);
  const lines: string[] = [];
  const nameLine = [base.item.info.name, base.item.info.refName]
    .filter((x, i, a) => x && a.indexOf(x) === i)
    .join(" ");
  if (nameLine) lines.push(nameLine);
  stats.forEach((s) => {
    if (s.disabled || s.hidden) return;
    const range = s.roll ? rangeText(s.roll.min, s.roll.max) : "";
    lines.push(`${statLabel(s)}${range ? `：${range}` : ""}`);
  });

  if (input.price_max != null && input.price_max > 0) {
    const cur = input.currency ?? "divine";
    propSet(
      body.query.filters,
      "trade_filters.filters.price.max",
      input.price_max,
    );
    propSet(body.query.filters, "trade_filters.filters.price.option", cur);
    lines.push(
      `价格 ≤ ${n(input.price_max)} ${TRADE_CURRENCY[cur]}（只看用${TRADE_CURRENCY[cur]}标价的）`,
    );
  }
  return { url: tradeSearchUrl(base.host, base.league, body), lines };
}

/**
 * 没有查价器发来的装备时，按物品名搜（雷达里的物品）：
 * 传奇按英文名加底材（分不分腐化），别的物品（符文、精华、宝石……）按物品名当底材搜。
 */
export function searchByName(
  host: string,
  league: string,
  item: { name?: string | null; type?: string | null; corrupted?: boolean },
  input: TradeSearchInput,
): { url: string; lines: string[] } {
  const unique = Boolean(item.name);
  const filters: Record<string, unknown> = {};
  if (unique) {
    propSet(
      filters,
      "misc_filters.filters.corrupted.option",
      item.corrupted ? "true" : "false",
    );
  }
  const lines = [[item.name, item.type].filter(Boolean).join(" · ")];
  if (unique) lines.push(item.corrupted ? "只看已腐化的" : "只看没腐化的");
  if (input.price_max != null && input.price_max > 0) {
    const cur = input.currency ?? "divine";
    propSet(filters, "trade_filters.filters.price", {
      max: input.price_max,
      option: cur,
    });
    lines.push(
      `价格 ≤ ${n(input.price_max)} ${TRADE_CURRENCY[cur]}（只看用${TRADE_CURRENCY[cur]}标价的）`,
    );
  }
  const query = {
    status: { option: "securable" },
    ...(item.name ? { name: item.name } : {}),
    ...(item.type ? { type: item.type } : {}),
    stats: [{ type: "and", filters: [] }],
    filters,
  };
  return {
    url: tradeSearchUrl(host, league, { query, sort: { price: "asc" } }),
    lines,
  };
}
