// 雷达版：助手的测试。用假的 DeepSeek 回应和假的雷达数据，不连真的接口。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APICallError, type ModelMessage } from "ai";
import { AppConfig } from "@/web/Config";
import { costYuan, fmtYuan, isPeak } from "@/web/assistant/cost";
import {
  itemFile,
  priceText,
  searchItems,
  shapeDetail,
  shapeGear,
  shapeMarket,
  thin,
  type GearFileFull,
  type ItemDetailFile,
  type MarketFile,
  type RadarRow,
} from "@/web/assistant/shape";
import { OLD_IMAGE_NOTE, prepareHistory } from "@/web/assistant/history";
import {
  bubbleLine,
  finishedKeyLine,
  isAllowedLink,
  renderInline,
  renderMarkdown,
} from "@/web/assistant/markdown";
import {
  gearCard,
  itemCard,
  marketCard,
  moneyOf,
  suggestCard,
} from "@/web/assistant/cards";
import {
  describeConditions,
  searchByName,
  searchFromBase,
  snapshotSearch,
  type SearchBase,
} from "@/web/assistant/trade-search";
import { createFilters } from "@/web/price-check/filters/create-item-filters";
import {
  FilterTag,
  type StatFilter,
} from "@/web/price-check/filters/interfaces";
import { createTestCreateOptions, createTestItem } from "@specs/helper";
import {
  MIN_SIZE,
  movedAnchor,
  resizedSize,
  resizeRule,
} from "@/web/assistant/drag";
import { systemPrompt } from "@/web/assistant/persona";
import { describeAiError, runAgent } from "@/web/assistant/agent";
import { makeTools } from "@/web/assistant/tools";
import { handoffFromPlugin } from "@/web/assistant/assistant-host";
import { clearRadarCache } from "@/web/assistant/radar-api";
import { buildHandoff, buildItemBrief } from "@/web/radar/ask-ai";
import { itemSummary } from "@/web/radar/trade-share";
import type { DisplayItem } from "@/web/price-check/trade/pathofexile-trade";

// 北京时间 = UTC + 8
const bj = (iso: string) => new Date(`${iso}+08:00`);

describe("费用估算", () => {
  it("分得清高峰和空闲时段", () => {
    expect(isPeak(bj("2026-11-25T10:00:00"))).toBe(true); // 星期三上午
    expect(isPeak(bj("2026-11-25T13:00:00"))).toBe(false); // 午休
    expect(isPeak(bj("2026-11-25T17:59:00"))).toBe(true);
    expect(isPeak(bj("2026-11-25T21:00:00"))).toBe(false); // 晚上
    expect(isPeak(bj("2026-11-28T10:00:00"))).toBe(false); // 星期六
  });

  it("按命中缓存和没命中分开算", () => {
    const u = {
      inputTokens: 10_000,
      cacheReadTokens: 8_000,
      outputTokens: 500,
    };
    // 高峰：8000×0.04 + 2000×2 + 500×8 = 8320（元 / 百万）
    expect(costYuan(u, bj("2026-11-25T10:00:00"))).toBeCloseTo(0.00832, 8);
    // 空闲时段半价
    expect(costYuan(u, bj("2026-11-25T21:00:00"))).toBeCloseTo(0.00416, 8);
    expect(fmtYuan(0.00832)).toBe("0.83 分钱");
    expect(fmtYuan(0.05)).toBe("5.0 分钱");
    expect(fmtYuan(0.35)).toBe("3.5 角");
    expect(fmtYuan(1.5)).toBe("1.50 元");
  });
});

const rows: RadarRow[] = [
  {
    key: "UniqueArmours/temporalis-silk-robe",
    name: "Temporalis",
    name_zh: "时空之物",
    name_tw: "時空之物",
    base_type: "Silk Robe",
    base_zh: "丝质之袍",
    value_div: 6440,
    value_ex: 2921828,
    listings: 15,
  },
  {
    key: "UniqueArmours/temporalis-runemastered-silk-robe",
    name: "Temporalis",
    name_zh: "时空之物",
    name_tw: "時空之物",
    base_type: "Runemastered Silk Robe",
    base_zh: "符炼丝质之袍",
    value_div: 900,
    value_ex: 431000,
    listings: 4,
  },
  {
    key: "Currency/divine-orb",
    name: "Divine Orb",
    name_zh: "神圣石",
    value_div: 1,
    value_ex: 479,
  },
];

describe("给 AI 看的数据摘要", () => {
  it("价格超过 1 神圣石用神圣石，否则用崇高石", () => {
    expect(priceText(6440, 2921828)).toBe("6440 神圣石");
    expect(priceText(0.05, 23.9)).toBe("23.9 崇高石");
    expect(priceText(null, null)).toBe("没有价格");
  });

  it("中文、繁体、英文名都能搜，问句里带着名字也能搜到", () => {
    expect(searchItems(rows, "时空之物")[0].key).toBe(
      "UniqueArmours/temporalis-silk-robe",
    );
    expect(searchItems(rows, "時空之物").length).toBe(2);
    expect(searchItems(rows, "temporalis")[0].名字).toBe(
      "时空之物（丝质之袍）",
    );
    expect(searchItems(rows, "时空之物现在多少钱")[0].key).toBe(
      "UniqueArmours/temporalis-silk-robe",
    );
    expect(searchItems(rows, "符炼丝质")[0].key).toBe(
      "UniqueArmours/temporalis-runemastered-silk-robe",
    );
    expect(searchItems(rows, "   ")).toEqual([]);
  });

  it("文件名和网站的写法一样", () => {
    expect(itemFile("UniqueArmours/ghostwrithe's-silk")).toBe(
      "UniqueArmours/ghostwrithe_s-silk",
    );
  });

  it("历史记录只挑几个点，最后一个一定在", () => {
    const list = Array.from({ length: 25 }, (_, i) => i);
    const t = thin(list, 10);
    expect(t.length).toBe(10);
    expect(t[0]).toBe(0);
    expect(t[9]).toBe(24);
  });

  it("传奇状态能按状态和部位筛", () => {
    const g: GearFileFull = {
      league: "Forbidden Rites",
      latest_ts: 1795518763,
      items: [
        {
          ...rows[0],
          category_zh: "胸甲",
          c24: 0,
          c72: 0,
          l24: null,
          l72: -0.21,
          state: { label: "供不应求", why: "只有 15 件在售", window: "3 天" },
        },
        {
          key: "UniqueRings/ring",
          name: "Ring",
          name_zh: "某戒指",
          category_zh: "戒指",
          value_div: 2,
          value_ex: 900,
          listings: 300,
          c24: 0.12,
          c72: 0.2,
          l24: 0.1,
          l72: 0.3,
          state: { label: "正在涨价", why: "24 小时涨 12%" },
        },
        {
          key: "UniqueRings/plain",
          name: "Plain",
          value_div: 1,
          value_ex: 479,
          c24: 0,
          c72: 0,
          l24: 0,
          l72: 0,
          state: null,
        },
      ],
    };
    const all = shapeGear(g, {}, 1795518763 * 1000);
    expect(all.符合条件的件数).toBe(2);
    expect(all.各状态件数.供不应求).toBe(1);
    expect(all.列表[0].名字).toBe("时空之物（丝质之袍）"); // 价格高的在前
    const rising = shapeGear(g, { state: "正在涨价" });
    expect(rising.列表.map((r) => r.名字)).toEqual(["某戒指"]);
    expect(shapeGear(g, { category: "胸甲" }).列表.length).toBe(1);

    // 窗口里的卡片和给 AI 的摘要挑的是同一批
    const card = gearCard(g, { state: "供不应求" });
    expect(card.title).toBe("传奇装备 · 供不应求");
    expect(card.total).toBe(1);
    expect(card.rows[0]).toMatchObject({
      name: "时空之物（丝质之袍）",
      price: { amount: 6440, unit: "div" },
      badge: "供不应求",
      tone: "scarce",
    });
  });

  it("单件行情带上词缀范围和价格记录；交易站链接只给卡片，不给 AI", () => {
    const d: ItemDetailFile = {
      item: { ...rows[0] },
      type_zh: "传奇护甲",
      effects: {
        explicit: [
          { zh: "+(101-149)最大能量护盾" },
          { zh: "+(12-19)%全元素抗性" },
        ],
      },
      signals: { trend: "横盘", reasons: ["3 天扣掉汇率持平"], risks: [] },
      latest: {
        ts: 1795518763,
        value_div: 6440,
        value_ex: 2921828,
        listings: 15,
      },
      history: [
        { ts: 1795099524, value_div: 5906, value_ex: 2892758, listings: 22 },
        { ts: 1795518763, value_div: 6440, value_ex: 2921828, listings: 15 },
      ],
      changes: { "3d": { real: 0, listings: -0.2105 } },
      trade_url:
        "https://www.pathofexile.com/trade2/search/poe2/Forbidden%20Rites?q=1",
    };
    const s = shapeDetail(d, 1795518763 * 1000 + 3600_000);
    expect(s.名字).toBe("时空之物（丝质之袍）");
    expect(s.现价).toBe("6440 神圣石");
    expect(s.数据时间).toContain("1 小时前");
    expect(s.涨跌["3天"]).toEqual({ 价格: "0.0%", 在售: "−21.1%" });
    expect(s.涨跌["24小时"]).toBeUndefined();
    expect(s.词缀范围).toEqual([
      "+(101-149)最大能量护盾",
      "+(12-19)%全元素抗性",
    ]);
    expect(s.价格记录.length).toBe(2);
    expect(s.风险).toBeUndefined();
    expect(JSON.stringify(s)).not.toContain("pathofexile.com/trade2");

    const c = itemCard(
      d,
      "UniqueArmours/temporalis",
      1795518763 * 1000 + 3600_000,
    );
    expect(c.price).toEqual({ amount: 6440, unit: "div" });
    expect(c.spark).toEqual([5906, 6440]);
    expect(c.sparkUnit).toBe("div");
    expect(c.c3d).toBe(0);
    expect(c.tradeUrl).toContain("pathofexile.com/trade2");
    expect(c.time.stale).toBe(false);
    expect(c.time.text).toContain("1 小时前");
  });

  it("大盘摘要只挑前几名，最热的分类排前面", () => {
    const m: MarketFile = {
      league: "Forbidden Rites",
      latest_ts: 1795518763,
      rate: { ex_per_div: 479.2, changes: { "24h": { change: 0.0691 } } },
      breadth: { n: 838, up: 307, down: 300, flat: 231, median: 0 },
      focus: {
        buy: Array.from({ length: 8 }, (_, i) => ({
          ...rows[2],
          key: `k${i}`,
          name_zh: `物品${i}`,
          change: 0.1,
        })),
      },
      heat: [
        {
          zh: "催化剂",
          cells: { "24h": { n: 24, median: 0.15, up: 17, down: 5 } },
        },
        {
          zh: "符文",
          cells: { "24h": { n: 30, median: -0.05, up: 5, down: 20 } },
        },
        { zh: "太少", cells: { "24h": { n: 2, median: 0.9, up: 2, down: 0 } } },
      ],
    };
    const s = shapeMarket(m);
    expect(s.现在值得买.length).toBe(5);
    expect(s.汇率).toMatchObject({
      "1 神圣石": "479 崇高石",
      "神圣石对崇高石24小时": "+6.9%",
    });
    expect(s.最热的分类.map((h) => h.分类)).toEqual(["催化剂", "符文"]); // 件数太少的不算
    expect(s.正在被炒).toEqual([]);

    const card = marketCard(m);
    expect(card.exPerDiv).toBe(479.2);
    expect(card.rate24).toBe(0.0691);
    expect(card.buy.length).toBe(3);
    expect(card.rising).toEqual([]);
    expect(moneyOf(0.05, 23.9)).toEqual({ amount: 23.9, unit: "ex" });
    expect(moneyOf(null, null)).toBeNull();

    const sc = suggestCard(
      {
        league: "Forbidden Rites",
        latest_ts: 1795518763,
        items: [
          {
            ...rows[2],
            sig: { rating: "建议买入", b: 1, changes: { "3d": 0.2 } },
          },
          { ...rows[0], sig: { rating: "强烈建议", b: 2 } },
          { ...rows[1] },
        ],
      },
      6,
    );
    expect(sc.rows.map((r) => r.badge)).toEqual(["强烈建议", "建议买入"]);
    expect(sc.rows[1].pct).toBe(0.2);
  });
});

// ------------------------------------------------------------ 市集搜索

function esStat(disabled: boolean): StatFilter {
  return {
    tradeId: ["explicit.stat_3489782002"],
    statRef: "+# to maximum Energy Shield",
    text: "+# to maximum Energy Shield",
    tag: FilterTag.Explicit,
    sources: [],
    roll: {
      value: 131,
      min: 118,
      max: "",
      default: { min: 118, max: 144 },
      dp: false,
      isNegated: false,
    },
    disabled,
  };
}

function resStat(disabled: boolean): StatFilter {
  return {
    ...esStat(disabled),
    tradeId: ["explicit.stat_2901986750"],
    statRef: "+#% to all Elemental Resistances",
    text: "+#% to all Elemental Resistances",
    roll: {
      value: 15,
      min: 14,
      max: "",
      default: { min: 14, max: 16 },
      dp: false,
      isNegated: false,
    },
  };
}

function queryOf(url: string) {
  const q = new URL(url).searchParams.get("q");
  return JSON.parse(q!) as {
    query: {
      name?: string;
      type?: string;
      stats: Array<{
        filters: Array<{
          id: string;
          value?: { min?: number; max?: number };
          disabled?: boolean;
        }>;
      }>;
      filters: Record<string, { filters: Record<string, unknown> }>;
    };
  };
}

describe("市集搜索", () => {
  function base(): SearchBase {
    const item = {
      ...createTestItem(),
      info: {
        ...createTestItem().info,
        name: "時空之物",
        refName: "Temporalis",
      },
    };
    const filters = createFilters(item, {
      ...createTestCreateOptions(),
      league: "Forbidden Rites",
    });
    return snapshotSearch(
      "www.pathofexile.com",
      "Forbidden Rites",
      item,
      filters,
      [esStat(false), resStat(true)],
    );
  }

  it("在查价条件上改：只用第 1 条、最小值改成 130、限最高价", () => {
    const b = base();
    const made = searchFromBase(b, {
      stats: [{ id: 1, min: 130 }],
      price_max: 6000,
      currency: "divine",
    });
    expect(
      made.url.startsWith(
        "https://www.pathofexile.com/trade2/search/poe2/Forbidden%20Rites?q=",
      ),
    ).toBe(true);
    const q = queryOf(made.url).query;
    const filters = q.stats[0].filters;
    expect(
      filters.find((f) => f.id === "explicit.stat_3489782002"),
    ).toMatchObject({
      value: { min: 130 },
      disabled: false,
    });
    expect(
      filters.find((f) => f.id === "explicit.stat_2901986750")?.disabled,
    ).toBe(true);
    expect(q.filters.trade_filters.filters.price).toEqual({
      max: 6000,
      option: "divine",
    });
    expect(made.lines).toContain("+# to maximum Energy Shield：≥ 130");
    expect(made.lines.at(-1)).toBe("价格 ≤ 6000 神圣石（只看用神圣石标价的）");
    // 改的是一份复制，查价窗口里原来的条件不变
    expect(b.stats[0].roll!.min).toBe(118);
  });

  it("不给编号就照查价器原来勾选的；编号不对就说清楚", () => {
    const made = searchFromBase(base(), {});
    const f = queryOf(made.url).query.stats[0].filters;
    expect(f.find((x) => x.id === "explicit.stat_3489782002")?.value?.min).toBe(
      118,
    );
    expect(() => searchFromBase(base(), { stats: [{ id: 5 }] })).toThrow(
      "没有编号 5 的条件（只有 1～2）",
    );
  });

  it("交给 AI 的查价条件清单带编号、这件的数值和搜索范围", () => {
    expect(describeConditions(base())).toEqual([
      "1. [勾选] +# to maximum Energy Shield，这件 131，搜的是 ≥ 118",
      "2. [没勾] +#% to all Elemental Resistances，这件 15",
    ]);
  });

  it("按物品名搜：传奇分腐化，别的物品按名字当底材", () => {
    const u = searchByName(
      "www.pathofexile.com",
      "Forbidden Rites",
      { name: "Temporalis", type: "Silk Robe", corrupted: false },
      { price_max: 50, currency: "exalted" },
    );
    const q = queryOf(u.url).query;
    expect(q.name).toBe("Temporalis");
    expect(q.type).toBe("Silk Robe");
    expect(q.filters.misc_filters.filters.corrupted).toEqual({
      option: "false",
    });
    expect(q.filters.trade_filters.filters.price).toEqual({
      max: 50,
      option: "exalted",
    });
    const rune = queryOf(
      searchByName(
        "www.pathofexile.com",
        "Forbidden Rites",
        { type: "Greater Rune of Leadership" },
        {},
      ).url,
    ).query;
    expect(rune.name).toBeUndefined();
    expect(rune.type).toBe("Greater Rune of Leadership");
    expect(rune.filters.misc_filters).toBeUndefined();
  });

  it("trade_search 工具：有发来的装备就在它的条件上搜，结果只给 AI 条件、不给链接", async () => {
    const b = base();
    const tools = makeTools({
      league: () => "Forbidden Rites",
      searchBase: () => b,
      tradeHost: () => "www.pathofexile.com",
    });
    const execute = tools.trade_search.execute as unknown as (
      input: object,
      opts: object,
    ) => Promise<{
      ai: Record<string, unknown>;
      card: { kind: string; url: string; title: string };
    }>;
    const out = await execute(
      { stats: [{ id: 1, min: 140 }], title: "找能量护盾更高的" },
      {},
    );
    expect(out.card.kind).toBe("trade");
    expect(out.card.title).toBe("找能量护盾更高的");
    expect(out.ai.已准备好).toBe(true);
    expect(JSON.stringify(out.ai)).not.toContain("https://");
    expect(queryOf(out.card.url).query.stats[0].filters[0].value?.min).toBe(
      140,
    );

    const none = makeTools({
      league: () => "Forbidden Rites",
      searchBase: () => null,
      tradeHost: () => "www.pathofexile.com",
    });
    const run = none.trade_search.execute as unknown as (
      i: object,
      o: object,
    ) => Promise<{ ai: { 错误?: string } }>;
    expect((await run({}, {})).ai.错误).toContain("查价器没有发来装备");
  });
});

describe("聊天记录整理", () => {
  const img = { type: "file" as const, data: "AAAA", mediaType: "image/jpeg" };
  it("以前的截图换成一句话，最新这张保留", () => {
    const h: ModelMessage[] = [
      { role: "user", content: [{ type: "text", text: "看图" }, img] },
      { role: "assistant", content: "是张图" },
      { role: "user", content: [{ type: "text", text: "再看" }, img] },
    ];
    const out = prepareHistory(h);
    expect(out[0].content).toEqual([
      { type: "text", text: "看图" },
      { type: "text", text: OLD_IMAGE_NOTE },
    ]);
    expect(out[2].content).toContainEqual(img);
    // 原来的记录不改
    expect((h[0].content as unknown[]).length).toBe(2);
    expect(h[0].content).toContainEqual(img);
  });

  it("只留最近几轮", () => {
    const h: ModelMessage[] = [];
    for (let i = 0; i < 5; i++) {
      h.push({ role: "user", content: `问${i}` });
      h.push({ role: "assistant", content: `答${i}` });
    }
    const out = prepareHistory(h, 2);
    expect(out.map((m) => m.content)).toEqual(["问3", "答3", "问4", "答4"]);
  });
});

describe("回答的显示", () => {
  const env = { radarHost: "www.poe2-radar.abrdns.com" };

  it("加粗、列表、引用照常显示，价格换成通货图标", () => {
    const html = renderMarkdown(
      "**先别卖，挂 6000 神圣石左右**\n- 在售只剩 15 件\n- 1 神圣石 = 479.2 崇高石\n> 这破甲还想卖 6000？",
      env,
    );
    expect(html).toContain('<strong>先别卖，挂 <span class="cur">6000<img');
    expect(html).toContain('src="/images/divine.png" alt="神圣石"');
    expect(html).toContain("<li>在售只剩 15 件</li>");
    expect(html).toContain('479.2<img src="/images/exa.png"');
    expect(html).toContain("<blockquote>");
  });

  it("AI 写的 HTML 不生效，图片不显示", () => {
    const html = renderMarkdown(
      '<img src=x onerror="alert(1)"> ![图](https://x.test/a.png)',
    );
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img");
    expect(html).not.toContain('src="https://x.test/a.png"');
  });

  it("只有游戏相关的网站能点，长链接换成短名字", () => {
    const html = renderMarkdown(
      "去这里看：https://www.pathofexile.com/trade2/search/poe2/x?q=1看看。雷达 https://www.poe2-radar.abrdns.com/item/a 还有 <https://evil.test/x>",
      env,
    );
    expect(html).toContain(
      '<a href="https://www.pathofexile.com/trade2/search/poe2/x?q=1"',
    );
    expect(html).toContain(">打开市集搜索</a>看看。"); // 后面的中文不算网址
    expect(html).toContain(">打开雷达网站</a>");
    expect(html).not.toContain('href="https://evil.test');
    expect(html).toContain("https://evil.test/x"); // 只显示成文字
    expect(isAllowedLink("https://poe.ninja/poe2/economy")).toBe(true);
    expect(isAllowedLink("javascript:alert(1)")).toBe(false);
    expect(
      isAllowedLink("https://www.poe2-radar.abrdns.com/", env.radarHost),
    ).toBe(true);
    expect(isAllowedLink("https://www.poe2-radar.abrdns.com/")).toBe(false);
  });

  it("气泡里放第一句结论（加粗的那行），没有就放吐槽那一句", () => {
    expect(
      bubbleLine(
        "**先别卖，挂 6000 神圣石**\n- 理由一\n> 这破甲还想卖 6000？醒醒。",
      ),
    ).toBe("先别卖，挂 6000 神圣石");
    // 先说了一句「我查一下」再调工具：跳过它，用加粗的结论
    expect(bubbleLine("我查一下雷达。\n\n**能买，便宜**\n- 理由")).toBe(
      "能买，便宜",
    );
    expect(bubbleLine("- 理由一\n> 这破甲还想卖 6000？醒醒。")).toBe(
      "这破甲还想卖 6000？醒醒。",
    );
    expect(bubbleLine("**先别卖，挂 6000 神圣石**\n- 理由一")).toBe(
      "先别卖，挂 6000 神圣石",
    );
    expect(bubbleLine("> " + "很".repeat(80), 20)).toBe(`${"很".repeat(19)}…`);
    expect(renderInline("挂 6000 神圣石")).toContain('<span class="cur">6000');
  });

  it("回答还在写：加粗的结论一写完（换了行）就拿出来先念，和写完以后气泡里的那句一样", () => {
    // 还没换行：结论可能还没写完
    expect(finishedKeyLine("**先别卖，挂 60")).toBeNull();
    expect(finishedKeyLine("**先别卖，挂 6000 神圣石**")).toBeNull();
    // 换了行就算写完了，后面的要点还在写也不管
    const streaming = "**先别卖，挂 6000 神圣石**\n- 理由";
    expect(finishedKeyLine(streaming)).toBe("先别卖，挂 6000 神圣石");
    const full = `${streaming}一\n- 理由二`;
    expect(finishedKeyLine(streaming)).toBe(bubbleLine(full));
    // 先说了一句「我查一下」：等到加粗的那句
    expect(finishedKeyLine("我查一下雷达。\n\n")).toBeNull();
    expect(finishedKeyLine("我查一下雷达。\n\n**能买，便宜**\n")).toBe(
      "能买，便宜",
    );
    // 没有加粗的结论：不提前念，等写完交给 bubbleLine
    expect(
      finishedKeyLine("- 理由一\n> 这破甲还想卖 6000？醒醒。\n"),
    ).toBeNull();
  });
});

describe("市集插件发来的内容", () => {
  it("一条挂单、一页结果交给 AI 时写清楚来源；只是一句话就不带附件", () => {
    const listing = handoffFromPlugin({
      askId: "a",
      kind: "listing",
      title: "Temporalis Silk Robe",
      text: "赛季：Standard\nTemporalis\n6000× Divine Orb",
      question: "值不值？",
    })!;
    expect(listing.title).toBe("Temporalis Silk Robe");
    expect(listing.text.startsWith("【市集插件发来的一条挂单】")).toBe(true);
    expect(listing.text).toContain("6000× Divine Orb");
    expect(listing.search).toBeNull();
    const page = handoffFromPlugin({
      askId: "b",
      kind: "page",
      title: "",
      text: "1. A\n\n2. B",
      question: "哪件最值？",
    })!;
    expect(page.title).toBe("交易站这一页");
    expect(page.text).toContain("【市集插件发来的一页搜索结果】");
    expect(
      handoffFromPlugin({
        askId: "c",
        kind: "text",
        title: "",
        text: "",
        question: "汇率怎么样？",
      }),
    ).toBeNull();
  });
});

describe("拖动和调大小", () => {
  const screen = { width: 2000, height: 1000 };

  it("拖动按屏幕百分比移动，不会拖出屏幕", () => {
    expect(movedAnchor({ x: 99, y: 26 }, -200, 100, screen)).toEqual({
      x: 89,
      y: 36,
    });
    expect(movedAnchor({ x: 99, y: 26 }, 500, -900, screen)).toEqual({
      x: 100,
      y: 0,
    });
  });

  it("锚在右上角的窗口，角在左下，往左拉变宽", () => {
    expect(resizeRule("tr")).toEqual({ fx: -1, fy: 1, x: "left", y: "bottom" });
    expect(resizeRule("bl")).toEqual({ fx: 1, fy: -1, x: "right", y: "top" });
    expect(resizeRule("cc").fx).toBe(2);
    expect(resizedSize({ w: 448, h: 400 }, -100, 50, "tr", screen)).toEqual({
      w: 548,
      h: 450,
    });
  });

  it("不小于最小尺寸，不超过屏幕的 95%", () => {
    expect(resizedSize({ w: 448, h: 400 }, 400, -400, "tr", screen)).toEqual(
      MIN_SIZE,
    );
    expect(resizedSize({ w: 448, h: 400 }, -5000, 5000, "tr", screen)).toEqual({
      w: 1900,
      h: 950,
    });
  });
});

describe("人设", () => {
  it("吐槽和正经两种语气，日期放在最后", () => {
    const roast = systemPrompt({
      tone: "roast",
      league: "Forbidden Rites",
      now: bj("2026-11-25T21:40:00"),
    });
    expect(roast).toContain("嘴有点毒");
    expect(roast).toContain("2026 年 11 月 25 日 星期三");
    expect(roast).not.toContain("21:40"); // 一次对话里不变，DeepSeek 才能命中缓存
    expect(roast.indexOf("规则")).toBeLessThan(roast.indexOf("今天是"));
    expect(roast).toContain("第一句话就可以带上吐槽的味道"); // 第一句进气泡、被念出来
    expect(roast).toContain("**加粗**");
    expect(roast).toContain("trade_search");
    const plain = systemPrompt({ tone: "plain" });
    expect(plain).toContain("不开玩笑");
    expect(plain).toContain("不写吐槽");
  });
});

describe("查价器发给 AI 的数据", () => {
  it("挂单里带上对方装备的属性、词缀和词缀等级", () => {
    const d = {
      title: ["Temporalis", "Silk Robe"],
      rarity: "Unique",
      nameBlock: [{ text: "Energy Shield: 190", color: 0 }],
      explicitMods: [
        { text: "+140 to maximum Energy Shield", tier: "T1", color: 0 },
        { text: "+15% to all Elemental Resistances", color: 0 },
      ],
      itemTags: [{ text: "Corrupted", color: 0 }],
    } as unknown as DisplayItem;
    expect(itemSummary(d)).toEqual({
      props: ["Energy Shield: 190"],
      mods: [
        "+140 to maximum Energy Shield [T1]",
        "+15% to all Elemental Resistances",
      ],
      tags: ["Corrupted"],
    });
    expect(itemSummary(undefined)).toEqual({});

    const ctx = {
      league: "Forbidden Rites",
      itemText: "稀有度: 傳奇\n時空之物\n絲質之袍",
      isUnique: true,
      gear: null,
      gearLatestTs: null,
      ninjaPrice: null,
      exPerDiv: null,
      trade: {
        item: {} as never,
        total: 3,
        inexact: false,
        listings: [
          {
            amount: 5800,
            currency: "divine",
            times: 1,
            age: "2小时前",
            online: "online" as const,
            instant: true,
            ...itemSummary(d),
          },
        ],
      },
    };
    const brief = buildItemBrief(ctx);
    expect(brief).toContain("1. 5800 神圣石（2小时前，可直接买）");
    expect(brief).toContain(
      "   词缀：+140 to maximum Energy Shield [T1]；+15% to all Elemental Resistances",
    );
    expect(brief).toContain("   标记：Corrupted");
    expect(brief).not.toContain("请判断");
    const h = buildHandoff(ctx, "時空之物");
    expect(h.title).toBe("時空之物");
    expect(h.text.startsWith("【查价器发来的装备】")).toBe(true);
    expect(h.text).toContain(brief);
    expect(h.text).not.toContain("查价条件");
    expect(h.search).toBeNull();
  });
});

// ------------------------------------------------------------ 整轮对话

function sse(chunks: object[]): Response {
  const body =
    chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") +
    "data: [DONE]\n\n";
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

function json(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const chunk = {
  id: "c",
  object: "chat.completion.chunk",
  created: 1,
  model: "deepseek-flash",
};

const TOOL_CALL = [
  {
    ...chunk,
    choices: [
      {
        index: 0,
        delta: {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              index: 0,
              id: "call_1",
              type: "function",
              function: { name: "market_overview", arguments: "" },
            },
          ],
        },
        finish_reason: null,
      },
    ],
  },
  {
    ...chunk,
    choices: [
      {
        index: 0,
        delta: { tool_calls: [{ index: 0, function: { arguments: "{}" } }] },
        finish_reason: null,
      },
    ],
  },
  {
    ...chunk,
    choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
    usage: {
      prompt_tokens: 1200,
      completion_tokens: 20,
      total_tokens: 1220,
      prompt_cache_hit_tokens: 1000,
      prompt_cache_miss_tokens: 200,
    },
  },
];

const ANSWER = [
  {
    ...chunk,
    choices: [
      {
        index: 0,
        delta: { role: "assistant", content: "汇率" },
        finish_reason: null,
      },
    ],
  },
  {
    ...chunk,
    choices: [{ index: 0, delta: { content: "在涨。" }, finish_reason: null }],
  },
  {
    ...chunk,
    choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    usage: {
      prompt_tokens: 1500,
      completion_tokens: 10,
      total_tokens: 1510,
      prompt_cache_hit_tokens: 1200,
      prompt_cache_miss_tokens: 300,
    },
  },
];

const MARKET: MarketFile = {
  league: "Forbidden Rites",
  latest_ts: 1795518763,
  rate: { ex_per_div: 479.2, changes: { "24h": { change: 0.0691 } } },
  breadth: { n: 838, up: 307, down: 300, flat: 231, median: 0 },
};

/** 发给 DeepSeek 的请求体里测试要看的几个字段 */
interface ChatBody {
  model: string;
  stream: boolean;
  thinking?: { type: string };
  tools: Array<{ function: { name: string } }>;
  messages: Array<{ role: string; content: unknown; tool_call_id?: string }>;
}

describe("整轮对话（假的 DeepSeek）", () => {
  let aiCalls: Array<{ url: string; body: ChatBody; auth: string | null }>;

  beforeEach(() => {
    clearRadarCache();
    aiCalls = [];
    vi.mocked(AppConfig).mockImplementation(
      () => ({ radar: { siteUrl: "https://radar.test" } }) as never,
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.startsWith("https://api.deepseek.test/")) {
          const headers = new Headers(init?.headers);
          aiCalls.push({
            url,
            body: JSON.parse(String(init?.body)),
            auth: headers.get("authorization"),
          });
          return sse(aiCalls.length === 1 ? TOOL_CALL : ANSWER);
        }
        if (url.startsWith("https://radar.test/data/status.json")) {
          return json({
            generated_at: 123,
            leagues: [{ league: "Forbidden Rites", slug: "forbiddenrites" }],
          });
        }
        if (
          url.startsWith(
            "https://radar.test/data/forbiddenrites/market-24h.json",
          )
        ) {
          return json(MARKET);
        }
        throw new Error(`没想到会请求 ${url}`);
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("AI 先调用工具查大盘，再根据结果回答；思考模式是关的", async () => {
    let text = "";
    const calls: string[] = [];
    const done: Array<[string, boolean]> = [];
    const outputs: unknown[] = [];
    const usage: number[] = [];
    const added = await runAgent({
      apiKey: "sk-test",
      baseURL: "https://api.deepseek.test",
      model: "deepseek-flash",
      system: "测试",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "汇率怎么样？" },
            { type: "file", data: "AAAA", mediaType: "image/jpeg" },
          ],
        },
      ],
      tools: makeTools({
        league: () => "Forbidden Rites",
        searchBase: () => null,
        tradeHost: () => "www.pathofexile.com",
      }),
      signal: new AbortController().signal,
      onText: (d) => (text += d),
      onToolCall: (_id, name) => calls.push(name),
      onToolDone: (id, ok, out) => {
        done.push([id, ok]);
        outputs.push(out);
      },
      onUsage: (u) =>
        usage.push(u.inputTokens, u.cacheReadTokens, u.outputTokens),
    });

    expect(text).toBe("汇率在涨。");
    expect(calls).toEqual(["market_overview"]);
    expect(done).toEqual([["call_1", true]]);
    expect(usage).toEqual([1200, 1000, 20, 1500, 1200, 10]);

    expect(aiCalls.length).toBe(2);
    const [first, second] = aiCalls;
    expect(first.url).toBe("https://api.deepseek.test/chat/completions");
    expect(first.auth).toBe("Bearer sk-test");
    expect(first.body.model).toBe("deepseek-flash");
    expect(first.body.stream).toBe(true);
    expect(first.body.thinking).toEqual({ type: "disabled" });
    expect(first.body.tools.map((t) => t.function.name)).toContain(
      "gear_signals",
    );
    // 截图作为 image_url 发出去
    const userMsg = first.body.messages.find((m) => m.role === "user")!;
    expect(JSON.stringify(userMsg.content)).toContain(
      "data:image/jpeg;base64,AAAA",
    );

    // 第二次请求带着工具查到的大盘摘要
    const toolMsg = second.body.messages.find((m) => m.role === "tool")!;
    expect(toolMsg.tool_call_id).toBe("call_1");
    expect(toolMsg.content).toContain("479 崇高石");
    // 卡片的数据只给窗口，不发给 DeepSeek
    expect(toolMsg.content).not.toContain("rising");
    expect((outputs[0] as { card: { kind: string } }).card.kind).toBe("market");

    // 新增的聊天记录：AI 调工具、工具结果、AI 的回答
    expect(added.map((m) => m.role)).toEqual([
      "assistant",
      "tool",
      "assistant",
    ]);
  });

  it("雷达没统计这个赛季时，工具告诉 AI 原因，而不是报错", async () => {
    const tools = makeTools({
      league: () => "Standard",
      searchBase: () => null,
      tradeHost: () => "www.pathofexile.com",
    });
    const execute = tools.market_overview.execute as (
      input: Record<string, never>,
      opts: object,
    ) => Promise<unknown>;
    const out = await execute({}, {});
    expect(out).toEqual({
      ai: {
        错误: "雷达没有统计「Standard」这个赛季（只统计了：Forbidden Rites）",
      },
    });
  });
});

describe("出错提示", () => {
  it("key 不对、余额不足、连不上，说人话", () => {
    const e = (statusCode: number, msg?: string) =>
      new APICallError({
        message: "x",
        url: "u",
        requestBodyValues: {},
        statusCode,
        responseBody: msg
          ? JSON.stringify({ error: { message: msg } })
          : undefined,
      });
    expect(describeAiError(e(401, "Authentication Fails"))).toBe(
      "key 不对或者已经失效：Authentication Fails",
    );
    expect(describeAiError(e(402))).toBe("DeepSeek 账户余额不足");
    expect(describeAiError(new TypeError("Failed to fetch"))).toBe(
      "连不上 DeepSeek（网络问题？）",
    );
  });
});
