// 雷达版：大肥鱼的记事本、对话摘要、自己截图看（look_at_screen）。DeepSeek 用假的。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelMessage } from "ai";
import { AppConfig } from "@/web/Config";
import { runAgent, summarizeChat } from "@/web/assistant/agent";
import {
  historyText,
  splitForSummary,
  SUMMARY_AFTER_TURNS,
} from "@/web/assistant/history";
import {
  clearMemory,
  deleteMemory,
  keepLiveState,
  MAX_NOTES,
  memoryBlock,
  memoryNotes,
  saveMemory,
  setChatSummary,
  chatSummary,
} from "@/web/assistant/memory";
import { systemPrompt } from "@/web/assistant/persona";
import { makeTools } from "@/web/assistant/tools";
import type { Config } from "@/web/Config";

let config: { radar: Record<string, unknown> };

beforeEach(() => {
  config = { radar: {} };
  vi.mocked(AppConfig).mockImplementation(() => config as never);
});

describe("记事本", () => {
  it("记、改、删、去重；太长、满了都不记", () => {
    const a = saveMemory("在玩游侠毒雨，主要缺抗性", null, 1000);
    expect(a).toMatchObject({ ok: true, replaced: false, count: 1 });
    expect(saveMemory("在玩游侠毒雨，主要缺抗性")).toMatchObject({ count: 1 });
    const b = saveMemory("预算 50 神圣石");
    expect(b.ok && b.note.id).toBe(2);
    const c = saveMemory("在玩游侠毒雨，抗性已经补满", 1, 2000);
    expect(c).toMatchObject({ ok: true, replaced: true });
    expect(memoryNotes().map((n) => n.text)).toEqual([
      "在玩游侠毒雨，抗性已经补满",
      "预算 50 神圣石",
    ]);
    expect(saveMemory("x", 99)).toMatchObject({ ok: false });
    expect(saveMemory("很".repeat(61))).toMatchObject({ ok: false });
    expect(deleteMemory(2)).toBe(true);
    expect(deleteMemory(2)).toBe(false);
    for (let i = 0; i < MAX_NOTES - 1; i++) saveMemory(`第 ${i} 条`);
    expect(memoryNotes()).toHaveLength(MAX_NOTES);
    expect(saveMemory("再来一条")).toMatchObject({ ok: false });
    clearMemory();
    expect(memoryNotes()).toEqual([]);
  });

  it("不在默认值的空数组上改（默认值是大家共用的）", () => {
    saveMemory("在玩毒雨");
    config = { radar: {} };
    expect(memoryNotes()).toEqual([]);
  });

  it("附在人设后面：带编号、日期和条数；有摘要就接在后面", () => {
    const notes = [{ id: 3, text: "在玩毒雨", at: Date.UTC(2026, 10, 27, 2) }];
    const block = memoryBlock(notes, "聊过时空之物的价格");
    expect(block).toContain("#3 在玩毒雨（11月27日）");
    expect(block).toContain(`1/${MAX_NOTES}`);
    expect(block).toContain("【前面聊过的（摘要）】\n聊过时空之物的价格");
    expect(memoryBlock([], "")).toContain("还是空的");
    expect(systemPrompt({ tone: "roast" })).toContain("memory_save");
  });

  it("设置页保存时，记事本和摘要以现在的为准", () => {
    saveMemory("刚记的");
    setChatSummary("刚压的摘要");
    const clone = {
      radar: { memory: [], chatSummary: "" },
    } as unknown as Config;
    keepLiveState(clone);
    expect(clone.radar!.memory.map((n) => n.text)).toEqual(["刚记的"]);
    expect(clone.radar!.chatSummary).toBe("刚压的摘要");
    expect(chatSummary()).toBe("刚压的摘要");
  });
});

describe("对话摘要", () => {
  const turn = (i: number): ModelMessage[] => [
    { role: "user", content: [{ type: "text", text: `问题 ${i}` }] },
    { role: "assistant", content: `回答 ${i}` },
  ];

  it("聊满 8 轮才压，压到只剩最近 4 轮", () => {
    const h7 = Array.from({ length: 7 }, (_, i) => turn(i)).flat();
    expect(splitForSummary(h7)).toBe(0);
    const h8 = Array.from({ length: SUMMARY_AFTER_TURNS }, (_, i) =>
      turn(i),
    ).flat();
    const cut = splitForSummary(h8);
    expect(cut).toBe(8);
    expect(h8[cut]).toMatchObject({ role: "user" });
  });

  it("压摘要用的文字：只要双方说的话，图换成 [截图]，太长截断", () => {
    const text = historyText([
      {
        role: "user",
        content: [
          { type: "text", text: "看看这个" },
          { type: "file", data: "AAAA", mediaType: "image/jpeg" },
        ],
      },
      { role: "assistant", content: "很".repeat(500) },
      { role: "tool", content: [] },
    ]);
    expect(text).toContain("玩家：看看这个 [截图]");
    expect(text).toContain("大肥鱼：");
    expect(text).toContain("…");
    expect(text).not.toContain("tool");
  });

  it("假的 DeepSeek 压出一段摘要，记下花了多少", async () => {
    const calls: Array<{ body: { messages: Array<{ content: string }> } }> = [];
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ body: JSON.parse(String(init?.body)) });
      return new Response(
        JSON.stringify({
          id: "x",
          object: "chat.completion",
          created: 1,
          model: "deepseek-flash",
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content: "  聊过时空之物，建议挂 6000 神圣石。 ",
              },
              finish_reason: "stop",
            },
          ],
          usage: {
            prompt_tokens: 800,
            completion_tokens: 30,
            total_tokens: 830,
            prompt_cache_hit_tokens: 0,
            prompt_cache_miss_tokens: 800,
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const r = await summarizeChat({
      apiKey: "sk-test",
      baseURL: "https://api.deepseek.test",
      model: "deepseek-flash",
      previous: "以前聊过汇率",
      messages: turn(1),
      fetch: fetch as typeof globalThis.fetch,
    });
    expect(r.text).toBe("聊过时空之物，建议挂 6000 神圣石。");
    expect(r.usage.inputTokens).toBe(800);
    const prompt = calls[0].body.messages.at(-1)!.content;
    expect(prompt).toContain("以前聊过汇率");
    expect(prompt).toContain("玩家：问题 1");
  });
});

// ------------------------------------------------------------ 自己截图看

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
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );
}
const LOOK_CALL = [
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
              id: "call_look",
              type: "function",
              function: { name: "look_at_screen", arguments: "{}" },
            },
          ],
        },
        finish_reason: null,
      },
    ],
  },
  { ...chunk, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
];
const LOOK_ANSWER = [
  {
    ...chunk,
    choices: [
      {
        index: 0,
        delta: { role: "assistant", content: "**血量快见底了**" },
        finish_reason: null,
      },
    ],
  },
  { ...chunk, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
];

describe("自己截图看（look_at_screen）", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("截到的图在下一步作为一条消息发给 AI，工具结果只是一句话", async () => {
    const bodies: Array<{
      messages: Array<{ role: string; content: unknown }>;
    }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return sse(bodies.length === 1 ? LOOK_CALL : LOOK_ANSWER);
      }),
    );
    const looked: string[] = [];
    let text = "";
    await runAgent({
      apiKey: "sk-test",
      baseURL: "https://api.deepseek.test",
      model: "deepseek-flash",
      system: "测试",
      messages: [
        {
          role: "user",
          content: [{ type: "text", text: "你看看我现在怎么样" }],
        },
      ],
      tools: makeTools({
        league: () => "Forbidden Rites",
        searchBase: () => null,
        tradeHost: () => "www.pathofexile.com",
        lookAtScreen: async () => {
          looked.push("data:image/jpeg;base64,QUJDRA==");
          return {
            dataUrl: "data:image/jpeg;base64,QUJDRA==",
            width: 16,
            height: 9,
          };
        },
      }),
      takeImages: () => looked.splice(0),
      signal: new AbortController().signal,
      onText: (d) => (text += d),
      onToolCall: () => {},
      onToolDone: () => {},
      onUsage: () => {},
    });
    expect(text).toBe("**血量快见底了**");
    expect(bodies).toHaveLength(2);
    const second = JSON.stringify(bodies[1].messages);
    expect(second).toContain("你刚才用 look_at_screen 截的游戏画面");
    expect(second).toContain("QUJDRA==");
    // 工具结果里没有图，只有一句话
    const tool = bodies[1].messages.find((m) => m.role === "tool");
    expect(JSON.stringify(tool)).toContain("截到了");
    expect(JSON.stringify(tool)).not.toContain("QUJDRA==");
  });

  it("截不了图（不在游戏里）就照实告诉 AI", async () => {
    const tools = makeTools({
      league: () => undefined,
      searchBase: () => null,
      tradeHost: () => "www.pathofexile.com",
    });
    const out = await (
      tools.look_at_screen as unknown as {
        execute: (i: object, o: object) => Promise<{ ai: { 错误?: string } }>;
      }
    ).execute({}, {});
    expect(out.ai.错误).toContain("截不了图");
  });
});
