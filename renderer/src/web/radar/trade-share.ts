// 把查价窗口已经查到的交易站挂单交给「问 AI」用。
// 只用查价器本来就查到的结果，不会为了问 AI 额外请求交易站。
import { shallowRef, watch, type Ref } from "vue";
import type { ParsedItem } from "@/parser";
import type {
  DisplayItem,
  DisplayItemLine,
  PricingResult,
  SearchResult,
} from "@/web/price-check/trade/pathofexile-trade";

export interface TradeListingBrief {
  amount: number;
  currency: string;
  /** 同一个卖家同价挂了几件 */
  times: number;
  /** 挂了多久，比如「3 小时前」（交易站原文） */
  age: string;
  online: "offline" | "online" | "afk";
  instant: boolean;
  /** 对方这件装备的属性（比如护甲、能量护盾），交易站原文（英文） */
  props?: string[];
  /** 对方这件装备的词缀，交易站原文（英文），带词缀等级 */
  mods?: string[];
  /** 已腐化、已复制这类标记 */
  tags?: string[];
}

const MAX_MODS = 10;
const MAX_PROPS = 4;

function lineText(l: DisplayItemLine): string {
  const text = String(l.text ?? "").trim();
  return l.tier ? `${text} [${l.tier}]` : text;
}

/** 从交易站返回的装备里挑出给 AI 比较用的属性和词缀。 */
export function itemSummary(d: DisplayItem | undefined): {
  props?: string[];
  mods?: string[];
  tags?: string[];
} {
  if (!d) return {};
  const mods = [
    ...(d.enchantMods ?? []),
    ...(d.runeMods ?? []),
    ...(d.implicitMods ?? []),
    ...(d.fracturedMods ?? []),
    ...(d.explicitMods ?? []),
    ...(d.desecratedMods ?? []),
    ...(d.mutatedMods ?? []),
    ...(d.veiledMods ?? []),
  ]
    .map(lineText)
    .filter(Boolean)
    .slice(0, MAX_MODS);
  const props = (d.nameBlock ?? [])
    .map(lineText)
    .filter(Boolean)
    .slice(0, MAX_PROPS);
  const tags = (d.itemTags ?? []).map(lineText).filter(Boolean);
  return {
    props: props.length ? props : undefined,
    mods: mods.length ? mods : undefined,
    tags: tags.length ? tags : undefined,
  };
}

export interface TradeSnapshot {
  item: ParsedItem;
  total: number;
  inexact: boolean;
  listings: TradeListingBrief[];
}

/** 最近一次查到的挂单（属于哪件物品见 item）。 */
export const lastTrade = shallowRef<TradeSnapshot | null>(null);

const KEEP = 10;

export function shareTradeResults(
  getItem: () => ParsedItem,
  searchResult: Ref<SearchResult | null>,
  groupedResults: Ref<Array<PricingResult & { listedTimes: number }>>,
) {
  watch([searchResult, groupedResults], ([result, grouped]) => {
    if (!result) {
      // 开始了新的搜索：同一件物品的旧结果作废（条件可能改了）
      if (lastTrade.value?.item === getItem()) lastTrade.value = null;
      return;
    }
    lastTrade.value = {
      item: getItem(),
      total: result.total,
      inexact: Boolean(result.inexact),
      listings: grouped.slice(0, KEEP).map((r) => ({
        amount: r.priceAmount,
        currency: r.priceCurrency,
        times: r.listedTimes,
        age: r.relativeDate,
        online: r.accountStatus,
        instant: r.isInstantBuyout,
        ...itemSummary(r.displayItem),
      })),
    };
  });
}
