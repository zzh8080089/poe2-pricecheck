// 把查价窗口已经查到的交易站挂单交给「问 AI」用。
// 只用查价器本来就查到的结果，不会为了问 AI 额外请求交易站。
import { shallowRef, watch, type Ref } from "vue";
import type { ParsedItem } from "@/parser";
import type {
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
      })),
    };
  });
}
