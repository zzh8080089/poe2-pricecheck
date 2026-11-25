// 雷达版加的功能：雷达数据匹配、显示格式、「问 AI」的请求和流式回答。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseClipboard } from "@/parser";
import { init } from "@/assets/data";
import { setupTests } from "@specs/vitest.setup";
import {
  ageText,
  changeTone,
  fmtPct,
  indexGear,
  isStale,
  itemUrl,
  listingChange,
  matchGear,
  stateTone,
  type GearEntry,
} from "@/web/radar/radar-data";
import { askChat, buildMessages, readSSE } from "@/web/radar/ask-ai";
import type { TradeSnapshot } from "@/web/radar/trade-share";

function gear(partial: Partial<GearEntry>): GearEntry {
  return {
    key: "UniqueArmours/x",
    name: "X",
    base_type: "Y",
    value_div: null,
    value_ex: null,
    listings: null,
    c24: null,
    c72: null,
    l24: null,
    l72: null,
    state: null,
    ...partial,
  };
}

// 和雷达网站 gear.json 里的真实数据一样：同名传奇有普通底材和「符炼」底材两行
const TEMPORALIS = gear({
  key: "UniqueArmours/temporalis-silk-robe",
  name: "Temporalis",
  base_type: "Silk Robe",
  value_div: 6440,
  value_ex: 2921828,
  listings: 15,
  c24: 0,
  c72: 0,
  l72: -0.2105,
  state: {
    label: "供不应求",
    why: "只有 15 件在售，3 天里又少了 21%，价格没跌",
    window: "3 天",
  },
  trend: "横盘",
});
const TEMPORALIS_RUNE = gear({
  key: "UniqueArmours/temporalis-runemastered-silk-robe",
  name: "Temporalis",
  base_type: "Runemastered Silk Robe",
  value_div: 5500,
  value_ex: 2495350,
  listings: 11,
  c24: -0.006,
  c72: -0.1815,
  l72: 1.2,
  state: {
    label: "在售堆积",
    why: "3 天里在售多了 120%，价格却没涨",
    window: "3 天",
  },
});
const INDEX = indexGear([TEMPORALIS, TEMPORALIS_RUNE]);

const EN_TEMPORALIS = (base: string) => `Item Class: Body Armours
Rarity: Unique
Temporalis
${base}
--------
Energy Shield: 112
--------
Requires: Level 65, 121 Int
--------
Item Level: 79
`;

const EN_RARE = `Item Class: Body Armours
Rarity: Rare
Doom Wrap
Silk Robe
--------
Energy Shield: 112
--------
Item Level: 79
`;

const TW_TEMPORALIS = (base: string) => `物品種類: 胸甲
稀有度: 傳奇
時空之物
${base}
--------
能量護盾: 112
--------
物品等級: 79
`;

describe("radar: match uniques (en client)", () => {
  beforeEach(async () => {
    setupTests();
    await init("en");
  });

  it("picks the plain base", () => {
    const item = parseClipboard(EN_TEMPORALIS("Silk Robe"))._unsafeUnwrap();
    expect(matchGear(INDEX, item)?.key).toBe(TEMPORALIS.key);
  });

  it("picks the Runemastered base, not the plain one", () => {
    const item = parseClipboard(
      EN_TEMPORALIS("Runemastered Silk Robe"),
    )._unsafeUnwrap();
    expect(matchGear(INDEX, item)?.key).toBe(TEMPORALIS_RUNE.key);
  });

  it("gives nothing for rares or without data", () => {
    const rare = parseClipboard(EN_RARE)._unsafeUnwrap();
    expect(matchGear(INDEX, rare)).toBeNull();
    const unique = parseClipboard(EN_TEMPORALIS("Silk Robe"))._unsafeUnwrap();
    expect(matchGear(null, unique)).toBeNull();
    expect(matchGear(indexGear([]), unique)).toBeNull();
  });

  it("does not fall back to another base", () => {
    const unique = parseClipboard(
      EN_TEMPORALIS("Runemastered Silk Robe"),
    )._unsafeUnwrap();
    expect(matchGear(indexGear([TEMPORALIS]), unique)).toBeNull();
  });
});

describe("radar: match uniques (Traditional Chinese client)", () => {
  beforeEach(async () => {
    setupTests({ language: "cmn-Hant" });
    await init("cmn-Hant");
  });

  it("maps 時空之物 / 絲質之袍 to the English radar row", () => {
    const item = parseClipboard(TW_TEMPORALIS("絲質之袍"))._unsafeUnwrap();
    expect(item.info.refName).toBe("Temporalis");
    expect(matchGear(INDEX, item)?.key).toBe(TEMPORALIS.key);
  });

  it("maps the 符煉 base to the Runemastered row", () => {
    const item = parseClipboard(TW_TEMPORALIS("符煉絲質之袍"))._unsafeUnwrap();
    expect(matchGear(INDEX, item)?.key).toBe(TEMPORALIS_RUNE.key);
  });
});

describe("radar: formatting", () => {
  it("formats changes like the radar site", () => {
    expect(fmtPct(0.0164)).toBe("+1.6%");
    expect(fmtPct(-0.2105)).toBe("−21.1%");
    expect(fmtPct(1.2)).toBe("+120%");
    expect(fmtPct(0)).toBe("0.0%");
    expect(fmtPct(null)).toBe("—");
    expect(changeTone(0.02)).toBe("up");
    expect(changeTone(-0.02)).toBe("down");
    expect(changeTone(0.0001)).toBe("flat");
    expect(changeTone(null)).toBe("flat");
  });

  it("uses the state's window for the listing change", () => {
    expect(listingChange(TEMPORALIS)).toEqual({
      window: "3 天",
      change: -0.2105,
    });
    expect(listingChange(gear({ l24: 0.05, l72: 0.3, state: null }))).toEqual({
      window: "24 小时",
      change: 0.05,
    });
    expect(listingChange(gear({}))).toBeNull();
  });

  it("describes data age and staleness", () => {
    const now = 1_800_000_000_000;
    expect(ageText(now / 1000 - 25 * 60, now)).toBe("25 分钟前");
    expect(ageText(now / 1000 - 3 * 3600, now)).toBe("3 小时前");
    expect(ageText(now / 1000 - 3 * 86400, now)).toBe("3 天前");
    expect(ageText(null, now)).toBe("");
    expect(isStale(now / 1000 - 2 * 3600, now)).toBe(false);
    expect(isStale(now / 1000 - 7 * 3600, now)).toBe(true);
  });

  it("links to the item page and colours states", () => {
    expect(itemUrl("https://example.test", TEMPORALIS.key)).toBe(
      "https://example.test/item/UniqueArmours/temporalis-silk-robe",
    );
    expect(stateTone("供不应求")).toBe("scarce");
    expect(stateTone("正在涨价")).toBe("rise");
    expect(stateTone("热门")).toBe("hot");
    expect(stateTone("在售堆积")).toBe("glut");
    expect(stateTone(undefined)).toBe("none");
  });
});

describe("radar: ask AI", () => {
  const trade: TradeSnapshot = {
    item: {} as TradeSnapshot["item"],
    total: 23,
    inexact: false,
    listings: [
      {
        amount: 6000,
        currency: "divine",
        times: 1,
        age: "3 小时前",
        online: "online",
        instant: true,
      },
      {
        amount: 6200,
        currency: "divine",
        times: 2,
        age: "1 天前",
        online: "offline",
        instant: false,
      },
    ],
  };

  it("builds a prompt with the item text, radar data and listings", () => {
    const [system, user] = buildMessages({
      league: "Forbidden Rites",
      itemText: EN_TEMPORALIS("Silk Robe"),
      isUnique: true,
      gear: TEMPORALIS,
      gearLatestTs: null,
      ninjaPrice: "6400 神圣石",
      trade,
      exPerDiv: 453.7,
    });
    expect(system.role).toBe("system");
    expect(system.content).toContain("简体中文");
    expect(user.content).toContain("赛季：Forbidden Rites");
    expect(user.content).toContain("Temporalis\nSilk Robe");
    expect(user.content).toContain(
      "状态：供不应求——只有 15 件在售，3 天里又少了 21%，价格没跌",
    );
    expect(user.content).toContain("在售：15 件，3 天 −21.1%");
    expect(user.content).toContain("poe.ninja 参考价：6400 神圣石");
    expect(user.content).toContain("共 23 条");
    expect(user.content).toContain("1. 6000 神圣石（3 小时前，可直接买）");
    expect(user.content).toContain(
      "2. 6200 神圣石（同价 2 件，1 天前，卖家离线）",
    );
    expect(user.content).toContain("1 神圣石 ≈ 454 崇高石");
  });

  it("says plainly when there is no radar or trade data", () => {
    const [, user] = buildMessages({
      league: "Standard",
      itemText: EN_RARE,
      isUnique: false,
      gear: null,
      gearLatestTs: null,
      ninjaPrice: null,
      trade: null,
      exPerDiv: null,
    });
    expect(user.content).toContain("只有传奇装备才有");
    expect(user.content).toContain("还没有搜索");
    expect(user.content).not.toContain("poe.ninja 参考价");
  });

  function sseStream(chunks: string[]) {
    const enc = new TextEncoder();
    return new ReadableStream<Uint8Array>({
      start(controller) {
        for (const c of chunks) controller.enqueue(enc.encode(c));
        controller.close();
      },
    });
  }

  it("reads SSE split across chunks and stops at [DONE]", async () => {
    const got: unknown[] = [];
    await readSSE(
      sseStream([
        'data: {"a":1}\n\n: keep-alive\n\ndata: {"a"',
        ':2}\r\n\r\ndata: [DONE]\n\ndata: {"a":3}\n',
      ]),
      (j) => got.push(j),
    );
    expect(got).toEqual([{ a: 1 }, { a: 2 }]);
  });

  describe("askChat", () => {
    const realFetch = global.fetch;
    afterEach(() => {
      global.fetch = realFetch;
    });

    it("streams the answer and turns off DeepSeek thinking mode", async () => {
      const fetchMock = vi.fn(
        async () =>
          new Response(
            sseStream([
              'data: {"choices":[{"delta":{"content":"估价："}}]}\n\n',
              'data: {"choices":[{"delta":{"content":"约 6000 神圣石"}}]}\n\n',
              "data: [DONE]\n\n",
            ]),
            { status: 200, headers: { "content-type": "text/event-stream" } },
          ),
      );
      global.fetch = fetchMock as unknown as typeof fetch;
      let text = "";
      await askChat({
        baseUrl: "https://api.deepseek.com/",
        apiKey: " sk-test ",
        model: "deepseek-flash",
        messages: [{ role: "user", content: "hi" }],
        onDelta: (d) => {
          text += d;
        },
      });
      expect(text).toBe("估价：约 6000 神圣石");
      const [url, init] = fetchMock.mock.calls[0] as unknown as [
        string,
        RequestInit,
      ];
      expect(url).toBe("https://api.deepseek.com/chat/completions");
      expect((init.headers as Record<string, string>).authorization).toBe(
        "Bearer sk-test",
      );
      const body = JSON.parse(init.body as string);
      expect(body).toMatchObject({
        model: "deepseek-flash",
        stream: true,
        thinking: { type: "disabled" },
      });
    });

    it("does not send DeepSeek-only options to other providers", async () => {
      const fetchMock = vi.fn(
        async () =>
          new Response(
            JSON.stringify({ choices: [{ message: { content: "好" } }] }),
            {
              status: 200,
              headers: { "content-type": "application/json" },
            },
          ),
      );
      global.fetch = fetchMock as unknown as typeof fetch;
      let text = "";
      await askChat({
        baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
        apiKey: "k",
        model: "qwen-plus",
        messages: [],
        onDelta: (d) => {
          text += d;
        },
      });
      expect(text).toBe("好");
      const init = (
        fetchMock.mock.calls[0] as unknown as [string, RequestInit]
      )[1];
      expect(JSON.parse(init.body as string).thinking).toBeUndefined();
    });

    it("explains a wrong key in Chinese", async () => {
      global.fetch = vi.fn(
        async () =>
          new Response(
            JSON.stringify({ error: { message: "Authentication Fails" } }),
            { status: 401 },
          ),
      ) as unknown as typeof fetch;
      await expect(
        askChat({
          baseUrl: "https://api.deepseek.com",
          apiKey: "bad",
          model: "deepseek-flash",
          messages: [],
          onDelta: () => {},
        }),
      ).rejects.toThrow("key 不对或者已经失效：Authentication Fails");
    });
  });
});
