// 雷达版：浏览器同步和盯货的测试。AI 用假的（不连 DeepSeek），也不连交易站。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, reactive } from "vue";
import { AppConfig } from "@/web/Config";
import {
  buildSnapshot,
  startSync,
  SYNC_TURNS,
  turnView,
} from "@/web/assistant/sync";
import {
  ALIVE_MS,
  parseVerdict,
  REVIEW_MAX,
  useWatch,
  watchCards,
  watchPrompt,
  watchSystemPrompt,
} from "@/web/assistant/watch";
import { useAssistant, type Turn } from "@/web/assistant/session";
import { runAgent } from "@/web/assistant/agent";
import type { WatchListing, WatchRule } from "@ipc/radar";
import type { Card } from "@/web/assistant/cards";

vi.mock("@/web/assistant/agent", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/web/assistant/agent")>();
  return { ...orig, runAgent: vi.fn() };
});

const RULE: WatchRule = {
  ruleId: "r-abc",
  name: "双抗戒指",
  note: "2 个神圣石以内，生命越高越好",
  league: "Standard",
  searchId: "abc",
  url: "https://www.pathofexile.com/trade2/search/poe2/Standard/abc/live",
};

function listing(i: number): WatchListing {
  return {
    id: `id${i}`,
    title: `Ring ${i} Sapphire Ring`,
    text: `+${60 + i} to maximum Life\n+${30 + i}% to Fire Resistance`,
    price: `${1 + i} × Divine Orb`,
    listed: "1 minute ago",
  };
}

describe("同步给浏览器的对话", () => {
  it("截图只报张数，工具卡片和自动汇报的卡片都带上", () => {
    const card: Card = {
      kind: "trade",
      title: "搜",
      lines: ["a"],
      url: "https://www.pathofexile.com/trade2",
    };
    const t: Turn = {
      id: 3,
      role: "assistant",
      text: "**好**",
      tools: [
        {
          id: "c1",
          name: "trade_search",
          label: "准备市集搜索",
          state: "done",
          card,
        },
        { id: "c2", name: "x", label: "查", state: "error", errorText: "坏了" },
      ],
      cards: [card],
      streaming: true,
    };
    const v = turnView(t);
    expect(v.cards).toHaveLength(2);
    expect(v.tools).toEqual([
      { label: "准备市集搜索", state: "done" },
      { label: "查", state: "error", error: "坏了" },
    ]);
    expect(v.streaming).toBe(true);

    const u = turnView({
      id: 4,
      role: "user",
      text: "看看",
      images: ["data:image/jpeg;base64,AAAA", "data:image/jpeg;base64,BBBB"],
      handoff: "时空之物",
      handoffFrom: "市集插件",
      via: "浏览器",
    });
    expect(u).toEqual({
      id: 4,
      role: "user",
      text: "看看",
      images: 2,
      handoff: "时空之物",
      handoffFrom: "市集插件",
      via: "浏览器",
    });
    expect(JSON.stringify(u)).not.toContain("base64");
  });

  it("只报最近几十条，太长的字截断", () => {
    const turns: Turn[] = Array.from({ length: SYNC_TURNS + 5 }, (_, i) => ({
      id: i + 1,
      role: "assistant",
      text: i === SYNC_TURNS + 4 ? "字".repeat(9000) : `第 ${i + 1} 句`,
    }));
    const s = buildSnapshot({
      turns,
      busy: false,
      error: null,
      spentYuan: 0.0123456,
      watches: [],
      command: null,
      radarSite: "https://radar.test",
      mood: "smug",
    });
    expect(s.turns).toHaveLength(SYNC_TURNS);
    expect(s.mood).toBe("smug");
    expect(s.turns[0].id).toBe(6);
    expect(s.turns.at(-1)!.text.length).toBe(8001);
    expect(s.spentYuan).toBe(0.0123);
  });

  it("一开始报一次，之后有变化最多每 200 毫秒报一次", async () => {
    vi.useFakeTimers();
    const state = reactive({ turns: [] as Turn[], busy: false });
    const sent: number[] = [];
    const stop = startSync(
      () => ({
        turns: state.turns,
        busy: state.busy,
        error: null,
        spentYuan: 0,
        watches: [],
        command: null,
        radarSite: "",
        mood: "calm",
      }),
      (s) => sent.push(s.turns.length),
    );
    expect(sent).toEqual([0]);
    state.turns.push({ id: 1, role: "user", text: "a" });
    await nextTick();
    state.turns.push({ id: 2, role: "assistant", text: "" });
    await nextTick();
    state.turns[1].text += "回答";
    await nextTick();
    expect(sent).toEqual([0]);
    vi.advanceTimersByTime(250);
    expect(sent).toEqual([0, 2]);
    state.busy = true;
    await nextTick();
    vi.advanceTimersByTime(250);
    expect(sent).toEqual([0, 2, 2]);
    stop();
    state.busy = false;
    await nextTick();
    vi.advanceTimersByTime(250);
    expect(sent).toHaveLength(3);
    vi.useRealTimers();
  });
});

describe("盯货：交给 AI 的话和读回答", () => {
  it("说明里有输出格式，语气跟着设置", () => {
    expect(watchSystemPrompt("roast")).toContain('"picks"');
    expect(watchSystemPrompt("plain")).toContain("不开玩笑");
  });

  it("新货按编号列出来，带玩家的要求，多出来的只说件数", () => {
    const p = watchPrompt(RULE, [listing(1), listing(2)], 3);
    expect(p).toContain("搜索：双抗戒指（赛季 Standard）");
    expect(p).toContain("玩家的要求：2 个神圣石以内");
    expect(p).toContain("2 件，另外还有 3 件没列出来");
    expect(p).toContain(
      "1. Ring 1 Sapphire Ring | 2 × Divine Orb | 1 minute ago",
    );
    expect(p).toContain("   +61 to maximum Life / +31% to Fire Resistance");
    expect(watchPrompt({ ...RULE, note: "" }, [listing(1)])).toContain(
      "玩家的要求：没写",
    );
  });

  it("读出值得看的几件：编号不对的、重复的不要，读不出来就当没有", () => {
    const ls = [listing(1), listing(2), listing(3)];
    const v = parseVerdict(
      '```json\n{"picks":[{"n":2,"why":"生命很高\\n价格也低"},{"n":2,"why":"重复"},{"n":9,"why":"没有这件"},{"n":"x"}],"say":"第二件快去"}\n```',
      ls,
    );
    expect(v.picks).toHaveLength(1);
    expect(v.picks[0].listing.id).toBe("id2");
    expect(v.picks[0].why).toBe("生命很高 / 价格也低");
    expect(v.say).toBe("第二件快去");
    expect(parseVerdict("今天没什么好货", ls)).toEqual({ picks: [], say: "" });
    expect(parseVerdict("{坏的 json}", ls)).toEqual({ picks: [], say: "" });
    expect(parseVerdict('{"picks":[],"say":""}', ls)).toEqual({
      picks: [],
      say: "",
    });
  });

  it("值得看的做成卡片，带上是哪个搜索、哪一条", () => {
    const cards = watchCards(RULE, [{ listing: listing(1), why: "便宜" }]);
    expect(cards).toEqual([
      {
        kind: "watch",
        rule: "双抗戒指",
        ruleId: "r-abc",
        listingId: "id1",
        title: "Ring 1 Sapphire Ring",
        price: "2 × Divine Orb",
        why: "便宜",
        listed: "1 minute ago",
      },
    ]);
  });
});

describe("盯货：来了新货以后", () => {
  let answer =
    '{"picks":[{"n":1,"why":"生命高还便宜"}],"say":"第一件赶紧去看"}';

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(AppConfig).mockImplementation(
      () =>
        ({
          radar: { aiKey: "sk-test", watchReviewSeconds: 30, bubble: false },
        }) as never,
    );
    vi.mocked(runAgent).mockReset();
    vi.mocked(runAgent).mockImplementation(async (o) => {
      o.onText(answer);
      o.onUsage({ inputTokens: 1000, cacheReadTokens: 800, outputTokens: 50 });
      return [];
    });
    useAssistant().reset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("页面报告开着就算在盯，太久没报告就当关了", () => {
    const w = useWatch();
    w.onStatus({ watches: [{ ...RULE, since: 1, hits: 0 }] });
    expect(w.alive.value.map((v) => v.name)).toEqual(["双抗戒指"]);
    w.onStatus({ watches: [] });
    expect(w.alive.value).toEqual([]);
    expect(w.views.value[0].alive).toBe(false);
    expect(ALIVE_MS).toBeGreaterThan(60_000);
  });

  it("攒一会儿一起判断；值得看的在窗口里说、带卡片，下次问话时告诉 AI", async () => {
    const w = useWatch();
    const s = useAssistant();
    w.onHits({ rule: RULE, listings: [listing(1), listing(2)] });
    w.onHits({ rule: RULE, listings: [listing(2)] }); // 重复的不算
    expect(w.views.value.find((v) => v.ruleId === RULE.ruleId)!.hits).toBe(2);
    expect(runAgent).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(runAgent).toHaveBeenCalledTimes(1);
    const call = vi.mocked(runAgent).mock.calls[0][0];
    expect(call.tools).toEqual({});
    expect(call.maxSteps).toBe(1);
    expect(String(call.messages[0].content)).toContain(
      "2. Ring 2 Sapphire Ring",
    );

    const note = s.turns.value.at(-1)!;
    expect(note.watch).toBe(true);
    expect(note.text).toContain("盯货 · 双抗戒指：来了 1 件值得看的");
    expect(note.text).toContain("第一件赶紧去看");
    expect(note.cards?.[0]).toMatchObject({ kind: "watch", listingId: "id1" });
    expect(w.views.value.find((v) => v.ruleId === RULE.ruleId)!.picks).toBe(1);
    expect(s.spentYuan.value).toBeGreaterThan(0);
    expect(JSON.stringify(w.summary())).toContain("生命高还便宜");
  });

  it("没有值得看的就不说话", async () => {
    answer = '{"picks":[],"say":""}';
    const s = useAssistant();
    const before = s.turns.value.length;
    useWatch().onHits({
      rule: { ...RULE, ruleId: "r-2" },
      listings: [listing(5)],
    });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(runAgent).toHaveBeenCalledTimes(1);
    expect(s.turns.value.length).toBe(before);
    answer = '{"picks":[{"n":1,"why":"生命高还便宜"}],"say":"第一件赶紧去看"}';
  });

  it("一次来很多件就马上判断，最多给 AI 看 20 件", async () => {
    const many = Array.from({ length: 25 }, (_, i) => listing(100 + i));
    useWatch().onHits({ rule: { ...RULE, ruleId: "r-3" }, listings: many });
    await vi.advanceTimersByTimeAsync(0);
    expect(runAgent).toHaveBeenCalledTimes(1);
    const prompt = String(
      vi.mocked(runAgent).mock.calls[0][0].messages[0].content,
    );
    expect(prompt).toContain(`${REVIEW_MAX} 件，另外还有 5 件没列出来`);
  });

  it("「在浏览器里看」：要浏览器把页面切到前面、标出这一条", () => {
    const w = useWatch();
    w.focusListing("r-abc", "id1");
    expect(w.command.value).toMatchObject({
      kind: "focus",
      ruleId: "r-abc",
      listingId: "id1",
    });
    const first = w.command.value!.id;
    w.focusListing("r-abc", "id1");
    expect(w.command.value!.id).toBe(first + 1);
  });
});

describe("盯货：watch_status 工具", () => {
  it("有在盯的就列出来，没有就告诉 AI 怎么让玩家开始盯", async () => {
    const { makeTools } = await import("@/web/assistant/tools");
    const base = {
      league: () => "Standard",
      searchBase: () => null,
      tradeHost: () => "www.pathofexile.com",
    };
    const run = (watches: () => unknown[]) => {
      const t = makeTools({ ...base, watches }).watch_status as unknown as {
        execute: (
          input: object,
          opts: object,
        ) => Promise<{ ai: Record<string, unknown> }>;
      };
      return t.execute({}, {});
    };
    const some = await run(() => [{ 搜索: "双抗戒指", 页面: "开着" }]);
    expect(some.ai.正在盯的搜索).toEqual([{ 搜索: "双抗戒指", 页面: "开着" }]);
    const none = await run(() => []);
    expect(none.ai.正在盯的搜索).toEqual([]);
    expect(String(none.ai.说明)).toContain("让大肥鱼盯着");
  });
});

describe("问出错时", () => {
  it("这一问从窗口里拿掉；在浏览器里问的，不把字还回游戏里的输入框", async () => {
    vi.mocked(AppConfig).mockImplementation(
      () => ({ radar: { aiKey: "sk-test" } }) as never,
    );
    vi.mocked(runAgent).mockReset();
    vi.mocked(runAgent).mockRejectedValue(new Error("网络断了"));
    const s = useAssistant();
    s.reset();
    s.restoreText.value = null;
    await s.send("在吗", { via: "浏览器" });
    expect(s.turns.value).toEqual([]);
    expect(s.error.value).toBeTruthy();
    expect(s.restoreText.value).toBeNull();
    await s.send("在吗");
    expect(s.turns.value).toEqual([]);
    expect(s.restoreText.value).toBe("在吗");
  });
});
