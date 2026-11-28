// 跟 DeepSeek 对话的一轮：发出去，边收边把字交给窗口；AI 要调用工具就执行工具、再接着问，
// 直到它给出回答（最多 6 步）。不依赖 Vue，方便用假的 DeepSeek 回应来测试。
// 对话核心用的是开源的 Vercel AI SDK（Apache-2.0）和它的 DeepSeek 提供方，
// 它负责流式输出、工具调用的格式、发图片和 DeepSeek V4 的各种格式细节。
import {
  APICallError,
  generateText,
  RetryError,
  stepCountIs,
  streamText,
  type ModelMessage,
  type ToolSet,
} from "ai";
import { createDeepSeek } from "@ai-sdk/deepseek";
import type { TokenUsage } from "./cost";
import { historyText, MAX_SUMMARY_CHARS } from "./history";

export interface AgentOptions {
  apiKey: string;
  baseURL?: string;
  model: string;
  system: string;
  messages: ModelMessage[];
  tools: ToolSet;
  signal: AbortSignal;
  maxSteps?: number;
  /** 测试时换成假的网络请求 */
  fetch?: typeof globalThis.fetch;
  onText: (delta: string) => void;
  onToolCall: (id: string, name: string) => void;
  /** 工具查完了：output 是工具返回的整份结果（含窗口里画卡片用的数据） */
  onToolDone: (id: string, ok: boolean, output?: unknown) => void;
  onUsage: (usage: TokenUsage) => void;
  /**
   * 工具在这一步里截到的图（look_at_screen）：下一步之前拿走，作为一条「你刚才截的画面」塞给 AI 看。
   * DeepSeek 的工具结果里放图不一定都支持，所以图走普通消息。
   */
  takeImages?: () => string[];
}

/** 截到的图（data URL）→ 给 AI 看的一条消息 */
export function lookMessage(images: readonly string[]): ModelMessage {
  return {
    role: "user",
    content: [
      { type: "text", text: "【你刚才用 look_at_screen 截的游戏画面】" },
      ...images.map((dataUrl) => ({
        type: "file" as const,
        data: dataUrl.slice(dataUrl.indexOf(",") + 1),
        mediaType: "image/jpeg",
      })),
    ],
  };
}

/** 返回这一轮新增的聊天记录（AI 的回答、工具调用和工具结果），要接在原来的记录后面。 */
export async function runAgent(o: AgentOptions): Promise<ModelMessage[]> {
  const deepseek = createDeepSeek({
    apiKey: o.apiKey,
    baseURL: o.baseURL || undefined,
    fetch: o.fetch,
  });
  const result = streamText({
    model: deepseek(o.model),
    system: o.system,
    messages: o.messages,
    tools: o.tools,
    stopWhen: stepCountIs(o.maxSteps ?? 6),
    // 上一步截了图：这一步把图接在后面给 AI 看
    prepareStep: ({ messages }) => {
      const images = o.takeImages?.() ?? [];
      return images.length
        ? { messages: [...messages, lookMessage(images)] }
        : undefined;
    },
    maxOutputTokens: 1200,
    maxRetries: 1,
    abortSignal: o.signal,
    // 关掉思考模式：查价时要快，不想等它先想半天（思考的字也按输出收费）
    providerOptions: { deepseek: { thinking: { type: "disabled" } } },
  });

  for await (const part of result.fullStream) {
    if (part.type === "text-delta") {
      o.onText(part.text);
    } else if (part.type === "tool-call") {
      o.onToolCall(part.toolCallId, part.toolName);
    } else if (part.type === "tool-result") {
      o.onToolDone(part.toolCallId, true, part.output);
    } else if (part.type === "tool-error") {
      o.onToolDone(part.toolCallId, false);
    } else if (part.type === "finish-step") {
      o.onUsage({
        inputTokens: part.usage.inputTokens ?? 0,
        cacheReadTokens: part.usage.inputTokenDetails?.cacheReadTokens ?? 0,
        outputTokens: part.usage.outputTokens ?? 0,
      });
    } else if (part.type === "error") {
      throw part.error;
    }
  }
  if (o.signal.aborted) throw new DOMException("已停止", "AbortError");
  return await result.responseMessages;
}

const SUMMARY_PROMPT = `你在帮《流放之路2》玩家的助手「大肥鱼」整理聊天记录。把「以前的摘要」和「新的聊天记录」合成一段新摘要：
- 记下聊过的物品和装备、给过的价格判断和建议、玩家的打算和还没解决的问题；
- 不记寒暄，不抄数据表，不编没说过的事；
- 用简体中文，写成一段话，不超过 ${Math.floor(MAX_SUMMARY_CHARS * 0.75)} 个字。只输出摘要本身。`;

/** 把前面的对话压成一小段摘要（session.ts 的 compact 用）。 */
export async function summarizeChat(o: {
  apiKey: string;
  baseURL?: string;
  model: string;
  previous: string;
  messages: readonly ModelMessage[];
  fetch?: typeof globalThis.fetch;
  signal?: AbortSignal;
}): Promise<{ text: string; usage: TokenUsage }> {
  const deepseek = createDeepSeek({
    apiKey: o.apiKey,
    baseURL: o.baseURL || undefined,
    fetch: o.fetch,
  });
  const r = await generateText({
    model: deepseek(o.model),
    system: SUMMARY_PROMPT,
    prompt: `【以前的摘要】\n${o.previous.trim() || "（没有）"}\n\n【新的聊天记录】\n${historyText(o.messages)}`,
    maxOutputTokens: 500,
    maxRetries: 1,
    abortSignal: o.signal,
    providerOptions: { deepseek: { thinking: { type: "disabled" } } },
  });
  return {
    text: r.text.trim().slice(0, MAX_SUMMARY_CHARS),
    usage: {
      inputTokens: r.usage.inputTokens ?? 0,
      cacheReadTokens: r.usage.inputTokenDetails?.cacheReadTokens ?? 0,
      outputTokens: r.usage.outputTokens ?? 0,
    },
  };
}

/** 把出错原因翻成玩家看得懂的话。 */
export function describeAiError(e: unknown): string {
  const err = RetryError.isInstance(e) ? e.lastError : e;
  if (APICallError.isInstance(err)) {
    let detail = "";
    try {
      detail =
        (JSON.parse(err.responseBody ?? "") as { error?: { message?: string } })
          .error?.message ?? "";
    } catch {
      // 没有可读的错误信息
    }
    const status = err.statusCode;
    const reason =
      status === 401
        ? "key 不对或者已经失效"
        : status === 402
          ? "DeepSeek 账户余额不足"
          : status === 400 || status === 422
            ? "请求格式不对（模型名写错了？）"
            : status === 429
              ? "问得太快了，等一会儿再问"
              : status != null && status >= 500
                ? "DeepSeek 服务器出错或太忙，等一会儿再问"
                : status != null
                  ? `DeepSeek 返回 ${status}`
                  : "连不上 DeepSeek（网络问题？）";
    return detail ? `${reason}：${detail}` : reason;
  }
  if (err instanceof TypeError) return "连不上 DeepSeek（网络问题？）";
  return (err as Error)?.message || String(err);
}
