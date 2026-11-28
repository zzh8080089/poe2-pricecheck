// 雷达版：定时任务（陪玩看屏幕、看雷达、提醒）。DeepSeek 和雷达网站都用假的，时间也是假的。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppConfig } from "@/web/Config";
import {
  costNote,
  deleteTask,
  describeTask,
  describeWhen,
  dueState,
  inHours,
  LATE_MS,
  nextRun,
  parseHHMM,
  parseHours,
  parseSay,
  saveTask,
  scheduleTasks,
  sigDiff,
  spentToday,
  useSchedule,
  type ScheduleDeps,
  type ScheduleTask,
} from "@/web/assistant/schedule";
import { useAssistant } from "@/web/assistant/session";
import { makeTools } from "@/web/assistant/tools";
import { systemPrompt } from "@/web/assistant/persona";
import { clearRadarCache } from "@/web/assistant/radar-api";

let config: { radar: Record<string, unknown> };

/** 本机时间 2026-11-27 的某个钟点 */
const at = (h: number, m = 0) => new Date(2026, 10, 27, h, m).getTime();

beforeEach(() => {
  config = { radar: {} };
  vi.mocked(AppConfig).mockImplementation(() => config as never);
  clearRadarCache();
});

afterEach(() => {
  useSchedule().stop();
  vi.unstubAllGlobals();
});

function task(p: Partial<ScheduleTask>): ScheduleTask {
  return {
    id: 1,
    kind: "remind",
    name: "提醒",
    enabled: true,
    when: { type: "every", minutes: 10 },
    onlyInGame: false,
    hours: "",
    note: "喝水",
    speak: true,
    by: "player",
    createdAt: at(10),
    lastRun: null,
    lastResult: "",
    ...p,
  };
}

describe("定时任务：时间", () => {
  it("读时间和时间段；时间段可以跨过半夜", () => {
    expect(parseHHMM("7:05")).toBe(425);
    expect(parseHHMM("23：30")).toBe(1410);
    expect(parseHHMM("24:00")).toBeNull();
    expect(parseHHMM("abc")).toBeNull();
    expect(parseHours("20:00-02:00")).toEqual({ from: 1200, to: 120 });
    expect(parseHours("20:00-20:00")).toBeNull();
    expect(inHours("20:00-02:00", new Date(at(23)))).toBe(true);
    expect(inHours("20:00-02:00", new Date(at(1)))).toBe(true);
    expect(inHours("20:00-02:00", new Date(at(12)))).toBe(false);
    expect(inHours("", new Date(at(12)))).toBe(true);
  });

  it("下一次什么时候：每隔几分钟、每天几点、一次", () => {
    expect(nextRun(task({}))).toBe(at(10, 10));
    expect(nextRun(task({ lastRun: at(11) }))).toBe(at(11, 10));
    // 每天 23:00：建好以后（或上次跑以后）的第一个 23:00
    expect(nextRun(task({ when: { type: "daily", time: "23:00" } }))).toBe(
      at(23),
    );
    expect(
      nextRun(
        task({ when: { type: "daily", time: "09:00" }, lastRun: at(9, 0) }),
      ),
    ).toBe(new Date(2026, 10, 28, 9).getTime());
    expect(nextRun(task({ when: { type: "once", at: at(12) } }))).toBe(at(12));
    expect(
      nextRun(task({ when: { type: "once", at: at(12) }, lastRun: at(12) })),
    ).toBeNull();
  });

  it("该跑了没有：过了点太久的每天几点 / 一次性的算错过，每隔几分钟的不算", () => {
    const daily = task({ when: { type: "daily", time: "11:00" } });
    expect(dueState(daily, at(10, 59))).toBe("wait");
    expect(dueState(daily, at(11, 5))).toBe("due");
    expect(dueState(daily, at(11) + LATE_MS + 1000)).toBe("missed");
    expect(dueState(task({}), at(15))).toBe("due");
    expect(dueState(task({ enabled: false }), at(15))).toBe("wait");
  });

  it("说成人话", () => {
    expect(describeWhen({ type: "every", minutes: 5 })).toBe("每 5 分钟");
    expect(describeWhen({ type: "every", minutes: 120 })).toBe("每 2 小时");
    expect(describeWhen({ type: "daily", time: "23:00" })).toBe("每天 23:00");
    expect(describeWhen({ type: "once", at: at(22, 30) })).toBe(
      "11月27日 22:30 一次",
    );
    expect(
      describeTask(
        task({
          kind: "glance",
          name: "看我刷图",
          onlyInGame: true,
          hours: "20:00-02:00",
          when: { type: "every", minutes: 5 },
        }),
      ),
    ).toBe("看我刷图 · 每 5 分钟 · 只在游戏里 · 只在 20:00-02:00");
    expect(
      costNote({ kind: "remind", when: { type: "every", minutes: 1 } }),
    ).toBe("不花钱");
    expect(
      costNote({ kind: "glance", when: { type: "every", minutes: 5 } }),
    ).toContain("分钱/小时");
  });
});

describe("定时任务：建、改、删", () => {
  it("陪玩看屏幕：默认每 5 分钟、只在游戏里；太快的不行", () => {
    const r = saveTask({ kind: "glance" }, "fish", at(10));
    expect(r).toMatchObject({ ok: true, created: true });
    expect(r.ok && r.task).toMatchObject({
      id: 1,
      name: "陪玩看屏幕",
      when: { type: "every", minutes: 5 },
      onlyInGame: true,
      by: "fish",
    });
    expect(
      saveTask({ kind: "glance", every_minutes: 1 }, "fish"),
    ).toMatchObject({ ok: false });
    expect(
      saveTask(
        { kind: "glance", every_minutes: 5, only_in_game: false },
        "fish",
      ),
    ).toMatchObject({
      ok: true,
      task: { onlyInGame: true },
    });
    expect(
      saveTask({ kind: "radar", every_minutes: 10 }, "fish"),
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining("30 分钟"),
    });
  });

  it("提醒：要说提醒什么；多少分钟后、下一个几点、每天几点", () => {
    expect(
      saveTask({ kind: "remind", after_minutes: 30 }, "fish"),
    ).toMatchObject({ ok: false });
    const once = saveTask(
      { kind: "remind", after_minutes: 30, note: "去看拍卖" },
      "fish",
      at(10),
    );
    expect(once.ok && once.task.when).toEqual({ type: "once", at: at(10, 30) });
    expect(once.ok && once.task.name).toBe("去看拍卖");
    const tonight = saveTask(
      { kind: "remind", once_at: "9:30", note: "睡觉" },
      "fish",
      at(10),
    );
    expect(tonight.ok && tonight.task.when).toEqual({
      type: "once",
      at: new Date(2026, 10, 28, 9, 30).getTime(),
    });
    const daily = saveTask(
      { kind: "remind", daily_at: "23:00", note: "睡觉" },
      "fish",
      at(10),
    );
    expect(daily.ok && daily.task.when).toEqual({
      type: "daily",
      time: "23:00",
    });
    expect(
      saveTask({ kind: "remind", daily_at: "25:00", note: "x" }, "fish"),
    ).toMatchObject({ ok: false });
    expect(
      saveTask(
        { kind: "remind", daily_at: "23:00", after_minutes: 5, note: "x" },
        "fish",
      ),
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining("只能给一种"),
    });
    expect(
      saveTask(
        { kind: "remind", daily_at: "23:00", note: "x", hours: "abc" },
        "fish",
      ),
    ).toMatchObject({ ok: false });
  });

  it("改：时间没改就接着算，改了就从现在重新算；种类不能改；最多 12 个；删", () => {
    const r = saveTask({ kind: "glance", every_minutes: 5 }, "player", at(10));
    const id = r.ok ? r.task.id : 0;
    config.radar.schedules = scheduleTasks().map((t) => ({
      ...t,
      lastRun: at(10, 30),
      lastResult: "说了一句",
    }));
    expect(saveTask({ id, note: "多夸夸我" }, "fish", at(11))).toMatchObject({
      ok: true,
      created: false,
      task: {
        note: "多夸夸我",
        lastRun: at(10, 30),
        lastResult: "说了一句",
        by: "player",
      },
    });
    expect(saveTask({ id, every_minutes: 10 }, "fish", at(11))).toMatchObject({
      ok: true,
      task: {
        lastRun: null,
        createdAt: at(11),
        when: { type: "every", minutes: 10 },
      },
    });
    expect(saveTask({ id, kind: "radar" }, "fish")).toMatchObject({
      ok: false,
    });
    expect(saveTask({ id: 99, note: "x" }, "fish")).toMatchObject({
      ok: false,
    });
    for (let i = 0; i < 11; i++)
      saveTask(
        { kind: "remind", daily_at: "23:00", note: `第 ${i} 个` },
        "player",
      );
    expect(scheduleTasks()).toHaveLength(12);
    expect(
      saveTask({ kind: "remind", daily_at: "23:00", note: "再来" }, "player"),
    ).toMatchObject({ ok: false });
    expect(deleteTask(id)).toBe(true);
    expect(deleteTask(id)).toBe(false);
    expect(scheduleTasks()).toHaveLength(11);
  });

  it("不在默认值的空数组上改（默认值是大家共用的）", () => {
    saveTask({ kind: "glance" }, "fish");
    config = { radar: {} };
    expect(scheduleTasks()).toEqual([]);
  });
});

// ------------------------------------------------------------ 假的 DeepSeek

const chunk = {
  id: "c",
  object: "chat.completion.chunk",
  created: 1,
  model: "deepseek-flash",
};
function sse(chunks: object[]): Response {
  return new Response(
    chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") +
      "data: [DONE]\n\n",
    {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    },
  );
}
function answer(content: string) {
  return sse([
    {
      ...chunk,
      choices: [
        {
          index: 0,
          delta: { role: "assistant", content },
          finish_reason: null,
        },
      ],
    },
    {
      ...chunk,
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      usage: {
        prompt_tokens: 1200,
        completion_tokens: 30,
        total_tokens: 1230,
        prompt_cache_hit_tokens: 0,
        prompt_cache_miss_tokens: 1200,
      },
    },
  ]);
}
function toolCall(name: string, args: object) {
  return sse([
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
                function: { name, arguments: JSON.stringify(args) },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    },
    {
      ...chunk,
      choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
    },
  ]);
}

const SIG_A = btoa(String.fromCharCode(...new Array(576).fill(100)));
const SIG_A2 = btoa(String.fromCharCode(...new Array(576).fill(103)));
const SIG_B = btoa(String.fromCharCode(...new Array(576).fill(200)));

function setup(over: Partial<ScheduleDeps> = {}) {
  let t = at(10);
  const spoken: string[] = [];
  const bodies: Array<{ messages: Array<{ role: string; content: unknown }> }> =
    [];
  const replies: Response[] = [];
  const look = vi.fn(async () => ({
    dataUrl: "data:image/jpeg;base64,QUJDRA==",
    sig: SIG_A,
  }));
  const deps: ScheduleDeps = {
    inGame: () => true,
    look,
    speak: (text) => spoken.push(text),
    league: () => "Standard",
    now: () => t,
    fetch: vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return replies.shift() ?? answer('{"say":""}');
    }) as typeof globalThis.fetch,
    ...over,
  };
  const s = useSchedule();
  s.start(deps);
  return {
    s,
    deps,
    look,
    spoken,
    bodies,
    replies,
    setNow: (v: number) => (t = v),
  };
}

const lastTurn = () => useAssistant().turns.value.at(-1);

describe("定时任务：跑", () => {
  beforeEach(() => {
    useAssistant().reset();
  });

  it("提醒：到点在聊天里说一句（标着定时任务）、念出来；一次性的跑完就删；不用 key", async () => {
    const { s, spoken, setNow } = setup();
    saveTask(
      { kind: "remind", after_minutes: 1, note: "去看拍卖" },
      "player",
      at(10),
    );
    setNow(at(10, 0) + 30_000);
    await s.tick();
    expect(spoken).toEqual([]);
    setNow(at(10, 1) + 5000);
    await s.tick();
    expect(spoken).toEqual(["⏰ 去看拍卖"]);
    expect(lastTurn()).toMatchObject({
      text: "**⏰ 去看拍卖**",
      watch: true,
      note: "定时任务 · 去看拍卖",
    });
    expect(scheduleTasks()).toEqual([]);
  });

  it("陪玩看屏幕：在游戏里才截；截到了用低清晰度问 AI，有话就说、念出来、算钱", async () => {
    config.radar.aiKey = "sk-test";
    config.radar.aiBaseUrl = "https://api.deepseek.test";
    let inGame = false;
    const { s, look, spoken, bodies, replies, setNow } = setup({
      inGame: () => inGame,
    });
    saveTask(
      { kind: "glance", every_minutes: 5, note: "掉好东西就夸" },
      "player",
      at(10),
    );
    setNow(at(10, 5));
    await s.tick();
    expect(look).not.toHaveBeenCalled();
    inGame = true;
    replies.push(answer('{"say":"这把刷得挺顺嘛"}'));
    await s.tick();
    expect(look).toHaveBeenCalledWith(true);
    expect(spoken).toEqual(["这把刷得挺顺嘛"]);
    expect(lastTurn()).toMatchObject({
      text: "**这把刷得挺顺嘛**",
      note: "定时任务 · 陪玩看屏幕",
    });
    const msg = JSON.stringify(bodies[0].messages);
    expect(msg).toContain('"detail":"low"');
    expect(msg).toContain("掉好东西就夸");
    expect(scheduleTasks()[0]).toMatchObject({
      lastRun: at(10, 5),
      lastResult: "说了「这把刷得挺顺嘛」",
    });
    expect(spentToday(at(10, 5))).toBeGreaterThan(0);
    // 下次问话时 AI 知道刚才说过什么
    expect(systemPrompt({ tone: "roast" })).toContain("schedule_save");
  });

  it("陪玩看屏幕：画面和上次差不多就不问 AI（不花钱）；变了再问，还告诉 AI 最近说过什么", async () => {
    config.radar.aiKey = "sk-test";
    const { s, look, bodies, replies, setNow } = setup();
    saveTask({ kind: "glance", every_minutes: 5 }, "player", at(10));
    replies.push(answer('{"say":"开打了"}'));
    setNow(at(10, 5));
    await s.tick();
    look.mockResolvedValueOnce({
      dataUrl: "data:image/jpeg;base64,QUJDRA==",
      sig: SIG_A2,
    });
    setNow(at(10, 10));
    await s.tick();
    expect(bodies).toHaveLength(1);
    expect(scheduleTasks()[0].lastResult).toContain("没问 AI");
    look.mockResolvedValueOnce({
      dataUrl: "data:image/jpeg;base64,QUJDRA==",
      sig: SIG_B,
    });
    setNow(at(10, 15));
    await s.tick();
    expect(bodies).toHaveLength(2);
    expect(JSON.stringify(bodies[1].messages)).toContain("开打了");
  });

  it("截不到（游戏不在最前面）：照实记下，不问 AI", async () => {
    config.radar.aiKey = "sk-test";
    const { s, bodies, setNow } = setup({
      look: async () => ({ error: "游戏不在最前面，这次不看" }),
    });
    saveTask({ kind: "glance", every_minutes: 5 }, "player", at(10));
    setNow(at(10, 5));
    await s.tick();
    expect(bodies).toHaveLength(0);
    expect(scheduleTasks()[0].lastResult).toBe("游戏不在最前面，这次不看");
  });

  it("没有 key、钱花到上限：要问 AI 的不跑，只说一次；提醒照常", async () => {
    const { s, look, spoken, setNow } = setup();
    saveTask({ kind: "glance", every_minutes: 5 }, "player", at(10));
    setNow(at(10, 5));
    await s.tick();
    expect(look).not.toHaveBeenCalled();
    expect(lastTurn()?.text).toContain("DeepSeek key");
    config.radar.aiKey = "sk-test";
    config.radar.scheduleBudgetYuan = 0.2;
    config.radar.scheduleSpent = { day: "2026-11-27", yuan: 0.25 };
    setNow(at(10, 10));
    await s.tick();
    expect(look).not.toHaveBeenCalled();
    expect(lastTurn()?.text).toContain("上限");
    const notes = useAssistant().turns.value.length;
    setNow(at(10, 15));
    await s.tick();
    expect(useAssistant().turns.value.length).toBe(notes);
    saveTask(
      { kind: "remind", after_minutes: 1, note: "喝水" },
      "player",
      at(10, 15),
    );
    setNow(at(10, 16) + 1000);
    await s.tick();
    await s.tick();
    expect(spoken).toContain("⏰ 喝水");
  });

  it("全部暂停时什么都不跑；过了点太久的提醒算错过，不补", async () => {
    const { s, spoken, setNow } = setup();
    saveTask(
      { kind: "remind", daily_at: "10:30", note: "喝水" },
      "player",
      at(10),
    );
    config.radar.schedulesPaused = true;
    setNow(at(10, 31));
    await s.tick();
    expect(spoken).toEqual([]);
    config.radar.schedulesPaused = false;
    setNow(at(11, 0));
    await s.tick();
    expect(spoken).toEqual([]);
    expect(scheduleTasks()[0].lastResult).toContain("错过了");
    // 第二天 10:30 照常
    setNow(new Date(2026, 10, 28, 10, 31).getTime());
    await s.tick();
    expect(spoken).toEqual(["⏰ 喝水"]);
  });

  it("看雷达：雷达数据没更新就不看（不花钱）；更新了就查、有话才说、带卡片", async () => {
    config.radar.aiKey = "sk-test";
    let generated = 100;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL) => {
        const u = String(url);
        if (u.endsWith("/data/status.json")) {
          return new Response(
            JSON.stringify({
              generated_at: generated,
              leagues: [{ league: "Standard", slug: "std", latest_ts: 1 }],
            }),
          );
        }
        if (u.includes("/data/std/market-24h.json")) {
          return new Response(
            JSON.stringify({
              league: "Standard",
              window: "24h",
              latest_ts: Date.now() / 1000,
              rows: [],
            }),
          );
        }
        return new Response("{}", { status: 404 });
      }),
    );
    const { s, bodies, replies, spoken, setNow } = setup();
    saveTask(
      { kind: "radar", every_minutes: 60, note: "我囤的东西有大涨就说" },
      "player",
      at(10),
    );
    replies.push(
      toolCall("market_overview", {}),
      answer('{"say":"大盘在涨，你囤的可以看看","points":["崇高石小涨"]}'),
    );
    setNow(at(11));
    await s.tick();
    expect(bodies).toHaveLength(2);
    expect(JSON.stringify(bodies[0])).toContain("我囤的东西有大涨就说");
    expect(spoken).toEqual(["大盘在涨，你囤的可以看看"]);
    expect(lastTurn()).toMatchObject({
      text: "**大盘在涨，你囤的可以看看**\n- 崇高石小涨",
      note: "定时任务 · 看雷达",
    });
    expect(scheduleTasks()[0].lastData).toBe("100");
    setNow(at(12, 1));
    clearRadarCache();
    await s.tick();
    expect(bodies).toHaveLength(2);
    expect(scheduleTasks()[0].lastResult).toContain("没更新");
    generated = 200;
    clearRadarCache();
    setNow(at(13, 2));
    await s.tick();
    expect(bodies).toHaveLength(3);
  });

  it("设置页「试一下」：马上跑，不算进下次", async () => {
    config.radar.aiKey = "sk-test";
    const { s, look, replies } = setup({ inGame: () => false });
    const r = saveTask({ kind: "glance", every_minutes: 5 }, "player", at(10));
    replies.push(answer('{"say":"看到你了"}'));
    await expect(s.runNow(r.ok ? r.task.id : 0)).resolves.toBe(
      "说了「看到你了」",
    );
    expect(look).toHaveBeenCalledWith(false);
    expect(scheduleTasks()[0]).toMatchObject({
      lastRun: null,
      lastResult: "试了一下：说了「看到你了」",
    });
  });
});

describe("定时任务：大肥鱼自己建、看、删", () => {
  const tools = () =>
    makeTools({
      league: () => "Standard",
      searchBase: () => null,
      tradeHost: () => "www.pathofexile.com",
    }) as unknown as Record<
      string,
      {
        execute: (
          i: object,
          o: object,
        ) => Promise<{ ai: Record<string, unknown> }>;
      }
    >;

  it("schedule_save 建好以后说清楚多久一次、花多少钱；schedule_list 看；schedule_delete 删", async () => {
    let out = await tools().schedule_save.execute(
      { kind: "glance", every_minutes: 5, note: "看我刷图" },
      {},
    );
    expect(out.ai).toMatchObject({
      结果: "建好了，编号 1",
      种类: "陪玩看屏幕",
    });
    expect(String(out.ai.花钱)).toContain("分钱");
    expect(scheduleTasks()[0].by).toBe("fish");
    out = await tools().schedule_save.execute({ id: 1, enabled: false }, {});
    expect(out.ai).toMatchObject({
      结果: "改好了第 1 个",
      开着: false,
      下一次: "不跑",
    });
    out = await tools().schedule_list.execute({}, {});
    expect(JSON.stringify(out.ai)).toContain("看我刷图");
    out = await tools().schedule_save.execute(
      { kind: "radar", every_minutes: 5 },
      {},
    );
    expect(out.ai.错误).toContain("30 分钟");
    out = await tools().schedule_delete.execute({ id: 1 }, {});
    expect(out.ai).toEqual({ 结果: "删掉了第 1 个定时任务" });
    out = await tools().schedule_delete.execute({ id: 1 }, {});
    expect(out.ai.错误).toBeTruthy();
  });

  it("读 AI 的回答：读不出来就当不说", () => {
    expect(parseSay('{"say":"好","points":["a","",3,"b","c","d"]}')).toEqual({
      say: "好",
      points: ["a", "b", "c"],
    });
    expect(parseSay("不是 JSON")).toEqual({ say: "", points: [] });
    expect(sigDiff(SIG_A, SIG_A)).toBe(0);
    expect(sigDiff(SIG_A, SIG_B)).toBeCloseTo(100 / 255, 3);
    expect(sigDiff(SIG_A, btoa("x"))).toBe(1);
  });
});
