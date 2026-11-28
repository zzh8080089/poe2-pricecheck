<template>
  <div class="pb-3">
    <!-- 雷达结论：只有传奇装备有 -->
    <div v-if="gear" class="flex flex-col gap-y-0.5">
      <div class="flex items-center gap-x-2 min-w-0">
        <span :class="[$style.pill, $style[tone]]">{{
          gear.state ? gear.state.label : "没有明显信号"
        }}</span>
        <span
          v-if="gear.state"
          class="text-sm text-gray-400 truncate"
          :title="gear.state.why"
          >{{ gear.state.why }}</span
        >
        <span v-else-if="gear.trend" class="text-sm text-gray-500"
          >走势：{{ gear.trend }}</span
        >
      </div>
      <div
        class="flex items-center gap-x-3 text-xs text-gray-500 whitespace-nowrap"
      >
        <span
          >24 小时
          <span :class="$style[changeTone(gear.c24)]">{{
            fmtPct(gear.c24)
          }}</span></span
        >
        <span
          >3 天
          <span :class="$style[changeTone(gear.c72)]">{{
            fmtPct(gear.c72)
          }}</span></span
        >
        <span v-if="gear.listings != null"
          >在售 {{ gear.listings
          }}<template v-if="listing"
            >（{{ listing.window }} {{ fmtPct(listing.change) }}）</template
          ></span
        >
        <span class="flex-1"></span>
        <button
          :class="[$style.link, stale ? $style.stale : '']"
          :title="linkTitle"
          @click="openRadar"
        >
          雷达{{ age ? ` · ${age}` : "" }} ↗
        </button>
      </div>
    </div>
    <div v-else-if="radarNote" class="text-xs text-gray-600">
      {{ radarNote }}
    </div>

    <!-- 问 AI -->
    <div
      class="flex items-center gap-x-2"
      :class="gear || radarNote ? 'mt-1.5' : ''"
    >
      <button class="btn" :disabled="asking" @click="ask">
        {{ answer ? "重新问 AI" : "问 AI" }}
      </button>
      <button v-if="asking" class="btn" @click="stop">停止</button>
      <button
        class="btn"
        title="把这件装备连同挂单一起交给助手，在助手窗口里接着聊"
        @click="toAssistant"
      >
        发给助手
      </button>
      <span v-if="hint" class="text-xs text-gray-500 truncate">{{ hint }}</span>
    </div>
    <div
      v-if="answer || aiError || asking"
      class="mt-1 rounded bg-gray-900 px-2 py-1 text-sm whitespace-pre-wrap overflow-y-auto"
      :class="$style.answer"
    >
      <span v-if="answer">{{ answer }}</span>
      <span v-else-if="asking" class="text-gray-500">正在问……</span>
      <div v-if="aiError" class="text-red-400">{{ aiError }}</div>
    </div>
  </div>
</template>

<script lang="ts">
import {
  computed,
  defineComponent,
  onUnmounted,
  PropType,
  shallowRef,
  watch,
} from "vue";
import { ItemRarity, type ParsedItem } from "@/parser";
import { useLeagues } from "@/web/background/Leagues";
import { usePoeninja } from "@/web/background/Prices";
import { getDetailsId } from "@/web/price-check/trends/getDetailsId";
import { radarConfig } from "./config";
import { useRadar } from "./useRadar";
import {
  ageText,
  changeTone,
  fmtPct,
  isStale,
  itemUrl,
  listingChange,
  matchGear,
  stateTone,
} from "./radar-data";
import { lastTrade } from "./trade-share";
import {
  askChat,
  buildHandoff,
  buildMessages,
  type AskContext,
} from "./ask-ai";
import { sendToAssistant } from "@/web/assistant/assistant-host";
import { snapshotSearch } from "@/web/assistant/trade-search";
import { getTradeEndpoint } from "@/web/price-check/trade/common";
import type {
  ItemFilters,
  StatFilter,
} from "@/web/price-check/filters/interfaces";

const UNIT_ZH: Record<string, string> = {
  exalted: "崇高石",
  chaos: "混沌石",
  div: "神圣石",
};

export default defineComponent({
  props: {
    item: {
      type: Object as PropType<ParsedItem>,
      required: true,
    },
    // 查价窗口的搜索条件：「发给助手」时带上，助手可以在上面改几条再去市集搜
    filters: {
      type: Object as PropType<ItemFilters>,
      default: null,
    },
    stats: {
      type: Array as PropType<StatFilter[]>,
      default: null,
    },
  },
  setup(props) {
    const radar = useRadar();
    const leagues = useLeagues();
    const ninja = usePoeninja();

    const isUnique = computed(() => props.item.rarity === ItemRarity.Unique);

    watch(
      () => props.item,
      () => {
        if (isUnique.value) radar.ensureFresh();
      },
      { immediate: true },
    );

    const snapshot = computed(() => {
      const data = radar.data.value;
      return data && data.league === leagues.selectedId.value ? data : null;
    });

    const gear = computed(() =>
      radarConfig().enabled && isUnique.value
        ? matchGear(snapshot.value?.index, props.item)
        : null,
    );

    const radarNote = computed(() => {
      if (!radarConfig().enabled || !isUnique.value || gear.value) return "";
      if (radar.error.value) return `雷达：${radar.error.value}`;
      if (radar.loading.value && !snapshot.value) return "雷达：正在读取数据……";
      if (snapshot.value?.index && props.item.info.unique) {
        return "雷达：poe.ninja 上没找到这件，没有结论";
      }
      return "";
    });

    const age = computed(() => ageText(snapshot.value?.latestTs));
    const stale = computed(() => isStale(snapshot.value?.latestTs));

    // ---------------------------------------------------------------- 问 AI
    const answer = shallowRef("");
    const aiError = shallowRef("");
    const asking = shallowRef(false);
    let controller: AbortController | null = null;

    function reset() {
      controller?.abort();
      controller = null;
      asking.value = false;
      answer.value = "";
      aiError.value = "";
    }
    watch(() => props.item, reset);
    onUnmounted(() => controller?.abort());

    const tradeForItem = computed(() =>
      lastTrade.value?.item === props.item ? lastTrade.value : null,
    );

    const hint = computed(() => {
      if (asking.value || answer.value || aiError.value) return "";
      if (!radarConfig().aiKey.trim()) {
        return "先在设置的「雷达和 AI」里填上你的 DeepSeek key";
      }
      if (!tradeForItem.value && !props.item.stackSize) {
        return "先搜一下交易站再问，会更准";
      }
      return "让 AI 看看这件值多少";
    });

    function ninjaPriceText(): string | null {
      const query = getDetailsId(props.item);
      const entry = query && ninja.findPriceByQuery(query);
      if (!entry) return null;
      const price = ninja.autoCurrency(entry.primaryValue);
      const n =
        price.min >= 10 ? Math.round(price.min) : Number(price.min.toFixed(2));
      return `${n} ${UNIT_ZH[price.currency] ?? price.currency}`;
    }

    /** 这件装备的全部数据：「问 AI」和「发给助手」共用一份。 */
    function askContext(): AskContext {
      return {
        league: leagues.selectedId.value ?? "",
        itemText: props.item.rawText,
        isUnique: isUnique.value,
        gear: gear.value,
        gearLatestTs: snapshot.value?.latestTs ?? null,
        ninjaPrice: ninjaPriceText(),
        trade: tradeForItem.value,
        exPerDiv:
          ninja.xchgRateCurrency.value?.id === "exalted"
            ? (ninja.xchgRate.value ?? null)
            : null,
      };
    }

    function toAssistant() {
      const ctx = askContext();
      const search =
        props.filters && props.stats
          ? snapshotSearch(
              getTradeEndpoint(),
              props.filters.trade.league || ctx.league,
              props.item,
              props.filters,
              props.stats,
            )
          : null;
      sendToAssistant(buildHandoff(ctx, props.item.info.name, search));
    }

    async function ask() {
      const cfg = radarConfig();
      reset();
      if (!cfg.aiKey.trim()) {
        aiError.value =
          "还没有填 DeepSeek 的 key：打开查价器的设置 →「雷达和 AI」，填好后再点。";
        return;
      }
      const ctl = new AbortController();
      controller = ctl;
      asking.value = true;
      try {
        const messages = buildMessages(askContext());
        await askChat({
          baseUrl: cfg.aiBaseUrl,
          apiKey: cfg.aiKey,
          model: cfg.aiModel,
          messages,
          signal: ctl.signal,
          onDelta(text) {
            if (controller === ctl) answer.value += text;
          },
        });
      } catch (e) {
        if (ctl.signal.aborted) return;
        aiError.value =
          e instanceof TypeError
            ? "连不上 AI 接口（网络不通，或者接口地址写错了）"
            : (e as Error).message || String(e);
      } finally {
        if (controller === ctl) {
          controller = null;
          asking.value = false;
        }
      }
    }

    function stop() {
      controller?.abort();
      controller = null;
      asking.value = false;
    }

    return {
      gear,
      tone: computed(() => stateTone(gear.value?.state?.label)),
      listing: computed(() => (gear.value ? listingChange(gear.value) : null)),
      radarNote,
      age,
      stale,
      linkTitle: computed(() =>
        stale.value
          ? `雷达的数据是 ${age.value}采集的，结论可能过时了。点开雷达网站看这件的走势`
          : "在雷达网站上看这件的价格走势",
      ),
      fmtPct,
      changeTone,
      openRadar() {
        if (gear.value && snapshot.value) {
          window.open(itemUrl(snapshot.value.site, gear.value.key));
        }
      },
      answer,
      aiError,
      asking,
      hint,
      ask,
      stop,
      toAssistant,
    };
  },
});
</script>

<style module>
.pill {
  flex-shrink: 0;
  border-radius: 0.25rem;
  border: 1px solid;
  padding: 0 0.375rem;
  font-size: 0.75rem;
  line-height: 1.25rem;
}
/* 和雷达网站一样：供不应求金色、正在涨价红色、热门蓝色、在售堆积绿色 */
.scarce {
  color: #f0c36a;
  border-color: #d9a03a;
  background: rgba(217, 160, 58, 0.16);
}
.rise {
  color: #ff9c9c;
  border-color: #e66767;
  background: rgba(230, 103, 103, 0.16);
}
.hot {
  color: #9cc4f5;
  border-color: #3987e5;
  background: rgba(57, 135, 229, 0.18);
}
.glut {
  color: #7fdc7f;
  border-color: #0ca30c;
  background: rgba(12, 163, 12, 0.16);
}
.none {
  color: #a0aec0;
  border-color: #4a5568;
}
/* 涨红跌绿 */
.up {
  color: #e66767;
}
.down {
  color: #0ca30c;
}
.flat {
  color: #a0aec0;
}
.link:hover {
  color: #e2e8f0;
}
.stale {
  color: #d9a03a;
}
.answer {
  max-height: 10rem;
}
</style>
