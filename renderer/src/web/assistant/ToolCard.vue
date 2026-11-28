<template>
  <div :class="$style.card">
    <!-- 大盘 -->
    <template v-if="card.kind === 'market'">
      <div :class="$style.head">
        <span :class="$style.title">大盘 · 24 小时</span>
        <span :class="[$style.time, card.time.stale && $style.stale]">{{
          timeText(card.time)
        }}</span>
      </div>
      <div :class="$style.row">
        <span v-if="card.exPerDiv" class="whitespace-nowrap">
          1<img
            :src="ICON.div"
            :class="$style.cur"
            alt="神圣石"
            title="神圣石"
          />
          =
          {{ fmtAmount(card.exPerDiv)
          }}<img
            :src="ICON.ex"
            :class="$style.cur"
            alt="崇高石"
            title="崇高石"
          />
          <span :class="$style[changeTone(card.rate24)]">{{
            fmtPct(card.rate24)
          }}</span>
        </span>
        <span class="flex-1"></span>
        <span v-if="card.breadth" class="text-gray-400 whitespace-nowrap"
          >涨 <span :class="$style.up">{{ card.breadth.up }}</span> · 跌
          <span :class="$style.down">{{ card.breadth.down }}</span> · 平
          {{ card.breadth.flat }}</span
        >
      </div>
      <div :class="$style.cols">
        <div>
          <div :class="$style.sub">涨得最多</div>
          <div v-for="r of card.rising" :key="r.key" :class="$style.line">
            <span :class="$style.name" :title="r.name">{{ r.name }}</span>
            <span :class="$style[changeTone(r.pct)]">{{ fmtPct(r.pct) }}</span>
          </div>
        </div>
        <div>
          <div :class="$style.sub">跌得最多</div>
          <div v-for="r of card.falling" :key="r.key" :class="$style.line">
            <span :class="$style.name" :title="r.name">{{ r.name }}</span>
            <span :class="$style[changeTone(r.pct)]">{{ fmtPct(r.pct) }}</span>
          </div>
        </div>
      </div>
      <div v-if="card.buy.length" :class="$style.foot">
        值得买：{{ card.buy.map((r) => r.name).join("、") }}
      </div>
    </template>

    <!-- 单件行情 -->
    <template v-else-if="card.kind === 'item'">
      <div :class="$style.head">
        <span :class="$style.title" :title="card.en"
          >{{ card.name }} <span :class="$style.en">{{ card.en }}</span></span
        >
        <span v-if="card.rating" :class="[$style.pill, $style.scarce]">{{
          card.rating
        }}</span>
      </div>
      <div :class="$style.row">
        <span v-if="card.price" :class="$style.big">
          {{ fmtAmount(card.price.amount)
          }}<img
            :src="ICON[card.price.unit]"
            :class="$style.curBig"
            :alt="UNIT_ZH[card.price.unit]"
            :title="UNIT_ZH[card.price.unit]"
        /></span>
        <span v-if="card.listings != null" class="text-gray-400"
          >在售 {{ card.listings }}</span
        >
        <span class="flex-1"></span>
        <svg
          v-if="spark"
          :class="$style.spark"
          viewBox="0 0 120 28"
          preserveAspectRatio="none"
        >
          <polyline
            :points="spark.points"
            fill="none"
            :stroke="spark.color"
            stroke-width="2"
            stroke-linejoin="round"
            stroke-linecap="round"
            vector-effect="non-scaling-stroke"
          />
          <circle
            :cx="spark.last[0]"
            :cy="spark.last[1]"
            r="2.5"
            :fill="spark.color"
          />
        </svg>
      </div>
      <div :class="$style.row" class="text-gray-400">
        <span
          >24 小时
          <span :class="$style[changeTone(card.c24)]">{{
            fmtPct(card.c24)
          }}</span></span
        >
        <span
          >3 天
          <span :class="$style[changeTone(card.c3d)]">{{
            fmtPct(card.c3d)
          }}</span></span
        >
        <span
          >7 天
          <span :class="$style[changeTone(card.c7d)]">{{
            fmtPct(card.c7d)
          }}</span></span
        >
        <span v-if="card.trend" class="truncate">走势：{{ card.trend }}</span>
      </div>
      <div :class="$style.actions">
        <button
          v-if="card.tradeUrl"
          :class="$style.btn"
          @click="open(card.tradeUrl)"
        >
          在市集搜 <i class="fas fa-external-link-alt text-xs"></i>
        </button>
        <button
          v-if="radarPage"
          :class="$style.btnGhost"
          @click="open(radarPage)"
        >
          雷达页 <i class="fas fa-external-link-alt text-xs"></i>
        </button>
        <span class="flex-1"></span>
        <span :class="[$style.time, card.time.stale && $style.stale]">{{
          timeText(card.time)
        }}</span>
      </div>
    </template>

    <!-- 列表：传奇装备状态、雷达推荐 -->
    <template v-else-if="card.kind === 'list'">
      <div :class="$style.head">
        <span :class="$style.title">{{ card.title }}</span>
        <span class="text-gray-500 whitespace-nowrap">
          {{
            card.total > card.rows.length
              ? `前 ${card.rows.length} 件 / 共 ${card.total} 件`
              : `共 ${card.total} 件`
          }}</span
        >
      </div>
      <div v-if="!card.rows.length" class="text-gray-500">没有符合条件的</div>
      <div v-for="(r, i) of card.rows" :key="r.key ?? i" :class="$style.line">
        <span
          :class="[$style.name, r.key && $style.clickable]"
          :title="r.key ? '在雷达网站上打开' : r.name"
          @click="r.key && open(radarUrl(r.key))"
          >{{ r.name }}</span
        >
        <span v-if="r.price" :class="$style.price"
          >{{ fmtAmount(r.price.amount)
          }}<img
            :src="ICON[r.price.unit]"
            :class="$style.cur"
            :alt="UNIT_ZH[r.price.unit]"
            :title="UNIT_ZH[r.price.unit]"
        /></span>
        <span
          :class="[$style.pct, $style[changeTone(r.pct)]]"
          :title="card.pctLabel"
          >{{ fmtPct(r.pct) }}</span
        >
        <span v-if="r.badge" :class="[$style.pill, $style[r.tone || 'none']]">{{
          r.badge
        }}</span>
      </div>
      <div :class="$style.foot">
        <span>涨跌是 {{ card.pctLabel }}，已扣掉汇率</span>
        <span class="flex-1"></span>
        <span :class="[$style.time, card.time.stale && $style.stale]">{{
          timeText(card.time)
        }}</span>
      </div>
    </template>

    <!-- 市集搜索 -->
    <template v-else-if="card.kind === 'trade'">
      <div :class="$style.head">
        <span :class="$style.title"
          ><i class="fas fa-search text-xs"></i> {{ card.title }}</span
        >
      </div>
      <ul :class="$style.conditions">
        <li v-for="(l, i) of card.lines" :key="i">{{ l }}</li>
      </ul>
      <div :class="$style.actions">
        <button :class="$style.btn" @click="open(card.url)">
          打开市集 <i class="fas fa-external-link-alt text-xs"></i>
        </button>
        <span class="text-gray-500"
          >在浏览器里打开交易站，由网页自己搜一次</span
        >
      </div>
    </template>

    <!-- 盯货：实时搜索来了一件值得看的 -->
    <template v-else-if="card.kind === 'watch'">
      <div :class="$style.head">
        <span :class="$style.title" :title="card.title"
          ><i class="fas fa-fish text-xs"></i> {{ card.title }}</span
        >
        <span :class="$style.price">{{ card.price }}</span>
      </div>
      <div v-if="card.why" :class="$style.row">{{ card.why }}</div>
      <div :class="$style.actions">
        <button
          :class="$style.btn"
          title="把浏览器里的实时搜索页面切到前面，标出这一条（私聊、去藏身处还是你自己点）"
          @click="$emit('focus', card.ruleId, card.listingId)"
        >
          在浏览器里看 <i class="fas fa-external-link-alt text-xs"></i>
        </button>
        <span class="text-gray-500 truncate"
          >盯的是「{{ card.rule }}」<template v-if="card.listed">
            · {{ card.listed }}</template
          ></span
        >
      </div>
    </template>
  </div>
</template>

<script lang="ts">
import { computed, defineComponent, type PropType } from "vue";
import { changeTone, fmtPct, itemUrl } from "@/web/radar/radar-data";
import { fmtAmount, type Card, type CardTime } from "./cards";

const ICON = { div: "/images/divine.png", ex: "/images/exa.png" } as const;
const UNIT_ZH = { div: "神圣石", ex: "崇高石" } as const;

export default defineComponent({
  props: {
    card: {
      type: Object as PropType<Card>,
      required: true,
    },
    /** 雷达网站地址（不带末尾斜杠） */
    radarSite: {
      type: String,
      default: "",
    },
  },
  emits: ["open", "focus"],
  setup(props, { emit }) {
    const radarUrl = (key: string) =>
      props.radarSite ? itemUrl(props.radarSite, key) : "";

    const radarPage = computed(() =>
      props.card.kind === "item" ? radarUrl(props.card.key) : "",
    );

    // 价格走势小图：最低到最高拉满高度，最后一个点画个圆点；涨红跌绿
    const spark = computed(() => {
      if (props.card.kind !== "item") return null;
      const s = props.card.spark;
      if (s.length < 2) return null;
      const lo = Math.min(...s);
      const hi = Math.max(...s);
      const span = hi - lo || 1;
      const pts = s.map(
        (v, i) =>
          [
            2 + (i / (s.length - 1)) * 116,
            25 - ((v - lo) / span) * 22,
          ] as const,
      );
      const up = s[s.length - 1] >= s[0];
      return {
        points: pts
          .map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`)
          .join(" "),
        last: pts[pts.length - 1],
        color: up ? "#e66767" : "#0ca30c",
      };
    });

    return {
      ICON,
      UNIT_ZH,
      fmtAmount,
      fmtPct,
      changeTone,
      radarUrl,
      radarPage,
      spark,
      timeText: (t: CardTime) => (t.stale ? `${t.text}（旧数据）` : t.text),
      open: (url: string) => emit("open", url),
    };
  },
});
</script>

<style lang="postcss" module>
.card {
  @apply rounded border border-gray-700 px-2 py-1.5 text-sm flex flex-col gap-1;
  /* 回到游戏后跟着助手窗口一起变淡（--a 由窗口设置） */
  background: rgba(31, 41, 55, var(--a, 1));
}
.head {
  @apply flex items-center gap-2;
}
.title {
  @apply font-bold text-gray-100 truncate flex-1;
}
.en {
  @apply font-normal text-gray-500;
}
.time {
  @apply text-gray-500 whitespace-nowrap text-xs;
}
.stale {
  color: #d9a03a;
}
.row {
  @apply flex items-center gap-x-3 flex-wrap;
}
.big {
  @apply text-lg font-bold text-white whitespace-nowrap;
}
.cur {
  display: inline-block;
  width: 16px;
  height: 16px;
  vertical-align: -3px;
  margin-left: 2px;
}
.curBig {
  display: inline-block;
  width: 20px;
  height: 20px;
  vertical-align: -3px;
  margin-left: 2px;
}
.spark {
  width: 120px;
  height: 28px;
  flex-shrink: 0;
}
.cols {
  @apply grid grid-cols-2 gap-x-3;
}
.sub {
  @apply text-gray-500 text-xs;
}
.line {
  @apply flex items-center gap-2 min-w-0;
}
.name {
  @apply truncate flex-1 min-w-0 text-gray-200;
}
.clickable {
  @apply cursor-pointer;
  &:hover {
    @apply text-white underline;
  }
}
.price {
  @apply whitespace-nowrap text-gray-200;
}
.pct {
  @apply whitespace-nowrap w-14 text-right;
}
.foot {
  @apply flex items-center gap-2 text-xs text-gray-500;
}
.actions {
  @apply flex items-center gap-2 mt-0.5;
}
.btn {
  @apply rounded bg-blue-700 px-2 py-0.5 text-white whitespace-nowrap;
  &:hover {
    @apply bg-blue-600;
  }
}
.btnGhost {
  @apply rounded border border-gray-600 px-2 py-0.5 text-gray-300 whitespace-nowrap;
  &:hover {
    @apply bg-gray-700 text-white;
  }
}
.conditions {
  @apply list-disc pl-5 text-gray-300;
}
.pill {
  flex-shrink: 0;
  border-radius: 0.25rem;
  border: 1px solid;
  padding: 0 0.375rem;
  font-size: 0.75rem;
  line-height: 1.25rem;
  white-space: nowrap;
}
/* 和雷达网站、查价窗口的雷达结论一样：供不应求金色、正在涨价红色、热门蓝色、在售堆积绿色 */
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
</style>
