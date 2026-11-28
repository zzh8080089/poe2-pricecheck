// 助手的一段对话：显示用的消息列表、发给 AI 的聊天记录、待发的截图和查价器发来的装备、花了多少钱。
// 请求直接从这台电脑发到 DeepSeek，用玩家自己的 key；不经过我们的服务器。
import { markRaw, reactive, ref, shallowRef } from "vue";
import { createGlobalState } from "@vueuse/core";
import type { ModelMessage, UserContent } from "ai";
import { useLeagues } from "@/web/background/Leagues";
import { poeWebApi } from "@/web/Config";
import { radarConfig, trimUrl } from "@/web/radar/config";
import { describeAiError, runAgent, summarizeChat } from "./agent";
import { useBubble } from "./bubble";
import type { Card } from "./cards";
import { addUsage, costYuan, ZERO_USAGE, type TokenUsage } from "./cost";
import { prepareHistory, splitForSummary } from "./history";
import {
  chatSummary,
  memoryBlock,
  memoryNotes,
  setChatSummary,
} from "./memory";
import { bubbleLine, finishedKeyLine } from "./markdown";
import { systemPrompt } from "./persona";
import {
  makeTools,
  TOOL_LABELS,
  type LookResult,
  type ToolOutput,
} from "./tools";
import type { SearchBase } from "./trade-search";

/** 截图或者别的图片，data URL（JPEG）。 */
export interface PendingImage {
  dataUrl: string;
  width: number;
  height: number;
}

/** 查价器发来的一件装备：标题显示在窗口里，正文发给 AI。 */
export interface Handoff {
  title: string;
  text: string;
  /** 查价窗口当时的搜索条件：助手可以在这上面改几条，准备市集搜索 */
  search?: SearchBase | null;
  /** 谁发来的：查价器（默认），或者浏览器里的市集插件（交易站上的、雷达网站上的） */
  from?: "查价器" | "市集插件" | "雷达网站";
}

export interface ToolChip {
  id: string;
  name: string;
  label: string;
  state: "running" | "done" | "error";
  /** 工具出错时的原因（显示在提示里） */
  errorText?: string;
  /** 查到的数据画成的卡片 */
  card?: Card | null;
}

export interface Turn {
  id: number;
  role: "user" | "assistant";
  text: string;
  images?: string[];
  handoff?: string;
  /** 附件是谁发来的 */
  handoffFrom?: string;
  tools?: ToolChip[];
  /** 不是工具查出来的卡片（比如盯货汇报里的挂单） */
  cards?: Card[];
  /** 玩家是在浏览器里的聊天窗口说的，或者在游戏里按住说话键用语音说的 */
  via?: "浏览器" | "语音";
  /** 自动说的（盯货汇报、定时任务），不是玩家问出来的 */
  watch?: boolean;
  /** 自动说的是哪一种（窗口里显示成一行小字，比如「定时任务 · 陪玩看屏幕」）；盯货汇报没有 */
  note?: string;
  streaming?: boolean;
  stopped?: boolean;
}

/** 自动说的一段话（盯货汇报、定时任务）：显示在窗口里，下次玩家问话时一起告诉 AI。 */
export interface Note {
  text: string;
  /** 窗口里这段话上面的一行小字（比如「定时任务 · 陪玩看屏幕」） */
  label?: string;
  cards?: Card[];
  /** 下次玩家问话时一起交给 AI 的说明 */
  forAi: string;
  /** 游戏画面气泡里的一句（不填就不出气泡） */
  bubble?: string;
}

/** 回答的进度：边说边报（给市集插件看），说完再报一次。 */
export type ReplyListener = (
  text: string,
  done: boolean,
  error?: string,
) => void;

/** 边说边报时，最多多久报一次（毫秒）。 */
const REPORT_EVERY_MS = 300;

/** 一次最多发几张图（DeepSeek 一张图最多算 1024 个 token）。 */
export const MAX_IMAGES = 2;

/** 最多记几段还没告诉 AI 的自动汇报。 */
const MAX_NOTES = 3;

export const useAssistant = createGlobalState(() => {
  const leagues = useLeagues();
  const turns = ref<Turn[]>([]);
  const busy = shallowRef(false);
  const error = shallowRef<string | null>(null);
  const pendingImages = ref<PendingImage[]>([]);
  const pendingHandoff = shallowRef<Handoff | null>(null);
  /** 发送失败时把玩家打的字还给输入框 */
  const restoreText = shallowRef<string | null>(null);
  const usage = shallowRef<TokenUsage>({ ...ZERO_USAGE });
  const spentYuan = shallowRef(0);
  /** 每加 1，窗口就把光标放进输入框 */
  const focusTick = shallowRef(0);

  // 发给 AI 的聊天记录（不用显示，所以不做成响应式）
  const history: ModelMessage[] = [];
  // 一次对话里人设不变，DeepSeek 才能一直命中缓存；记事本和摘要接在最后（很少变）
  let system: string | null = null;
  // 最近一次「发给助手」时的查价条件（准备市集搜索用）
  let searchBase: SearchBase | null = null;
  // 自动汇报（盯货）：等玩家下次问话时一起告诉 AI，不单独发一次
  const notesForAi: string[] = [];
  // 盯货的情况（watch_status 工具用，由 assistant-host.ts 接上 watch.ts）
  let watchSummary: (() => unknown[]) | null = null;
  function setWatchSummary(fn: () => unknown[]) {
    watchSummary = fn;
  }
  // 截游戏画面（look_at_screen 用，由 assistant-host.ts 接上主程序）
  let looker: ((signal?: AbortSignal) => Promise<LookResult>) | null = null;
  function setLooker(fn: (signal?: AbortSignal) => Promise<LookResult>) {
    looker = fn;
  }
  // 回答里加粗的那句结论一写完（后面的要点还在写）就告诉 assistant-host.ts：马上开始念，不等整段写完
  let keyLineListener: ((line: string, turnId: number) => void) | null = null;
  function setKeyLineListener(fn: (line: string, turnId: number) => void) {
    keyLineListener = fn;
  }
  /** 正在压摘要（同一时间只压一次） */
  let summarizing = false;
  const bubble = useBubble();
  let controller: AbortController | null = null;
  let nextId = 1;

  function attachImage(img: PendingImage) {
    pendingImages.value = [...pendingImages.value, img].slice(-MAX_IMAGES);
    error.value = null;
  }

  function attachHandoff(h: Handoff) {
    pendingHandoff.value = h;
    error.value = null;
  }

  function stop() {
    controller?.abort();
  }

  /** 换了语气：下一句起用新的人设（这一次对不上缓存，之后又能命中）。 */
  function retone() {
    system = null;
  }

  function reset() {
    stop();
    turns.value = [];
    history.length = 0;
    system = null;
    // 新对话：前面聊过的摘要也清掉（记事本留着）
    setChatSummary("");
    searchBase = null;
    notesForAi.length = 0;
    bubble.dismiss();
    usage.value = { ...ZERO_USAGE };
    spentYuan.value = 0;
    pendingImages.value = [];
    pendingHandoff.value = null;
    error.value = null;
  }

  /** 自动说一段话（盯货汇报、定时任务）。 */
  function addNote(note: Note) {
    turns.value.push({
      id: nextId++,
      role: "assistant",
      text: note.text,
      cards: note.cards?.map((c) => markRaw(c)),
      watch: true,
      ...(note.label ? { note: note.label } : {}),
    });
    notesForAi.push(note.forAi);
    while (notesForAi.length > MAX_NOTES) notesForAi.shift();
    const cfg = radarConfig();
    if (note.bubble && cfg.bubble) bubble.say(note.bubble, cfg.bubbleSeconds);
  }

  /** 不在对话里的 AI 调用（盯货判断）也算进这段对话花的钱。 */
  function addCost(u: TokenUsage) {
    usage.value = addUsage(usage.value, u);
    spentYuan.value += costYuan(u);
  }

  async function send(
    input: string,
    opts: { onReply?: ReplyListener; via?: "浏览器" | "语音" } = {},
  ) {
    const text = input.trim();
    const images = pendingImages.value.slice(0, MAX_IMAGES);
    const handoff = pendingHandoff.value;
    const onReply = opts.onReply;
    if (busy.value) {
      onReply?.("", true, "助手正在回答上一句，等它说完再问");
      return;
    }
    if (!text && !images.length && !handoff) {
      onReply?.("", true, "没有要问的内容");
      return;
    }

    const cfg = radarConfig();
    if (!cfg.aiKey.trim()) {
      error.value = "先在设置的「雷达和 AI」里填上你的 DeepSeek key";
      onReply?.("", true, "查价器里还没填 DeepSeek key（设置 →「雷达和 AI」）");
      return;
    }

    const userText =
      text ||
      (handoff ? "帮我看看这件。" : images.length ? "看看这张截图。" : "");
    pendingImages.value = [];
    pendingHandoff.value = null;
    error.value = null;
    restoreText.value = null;

    const userTurn: Turn = {
      id: nextId++,
      role: "user",
      text: userText,
      images: images.map((i) => i.dataUrl),
      handoff: handoff?.title,
      handoffFrom: handoff?.from ?? "查价器",
      via: opts.via,
    };
    const content: UserContent = [];
    // 几段文字后面都空一行：DeepSeek 的接口会把同一条消息里的几段直接拼在一起，不空行就和玩家的问题粘在一起
    if (notesForAi.length) {
      content.push({
        type: "text",
        text: `【最近的盯货汇报（查价器自动发给玩家的，不是玩家说的）】\n${notesForAi.join("\n\n")}\n\n`,
      });
      notesForAi.length = 0;
    }
    if (handoff) content.push({ type: "text", text: `${handoff.text}\n\n` });
    // 语音说的：告诉 AI 可能有同音错字、回答要短（见 persona.ts）
    content.push({
      type: "text",
      text: opts.via === "语音" ? `（语音）${userText}` : userText,
    });
    for (const img of images) {
      content.push({
        type: "file",
        data: base64Of(img.dataUrl),
        mediaType: "image/jpeg",
      });
    }
    history.push({ role: "user", content });

    if (handoff?.search) searchBase = handoff.search;

    const reply = reactive<Turn>({
      id: nextId++,
      role: "assistant",
      text: "",
      tools: [],
      streaming: true,
    });
    turns.value.push(userTurn, reply);

    if (system == null) {
      system = systemPrompt({
        tone: cfg.assistantTone,
        league: leagues.selectedId.value,
      });
    }

    busy.value = true;
    /** 这一轮 look_at_screen 截到、还没给 AI 看的图 */
    const looked: string[] = [];
    const ctrl = new AbortController();
    controller = ctrl;
    let lastReport = 0;
    /** 加粗的那句结论已经提前出了气泡、交出去念了 */
    let keyLineDone = false;

    /** 这一问当作没发过：从窗口里拿掉，在游戏里打的字还回输入框（浏览器里打的不用还）。 */
    const dropTurns = () => {
      // turns 里存的是响应式的副本，只能按编号比
      turns.value = turns.value.filter(
        (t) => t.id !== userTurn.id && t.id !== reply.id,
      );
      if (!opts.via) restore(text, images, handoff);
    };

    try {
      const added = await runAgent({
        apiKey: cfg.aiKey.trim(),
        baseURL: trimUrl(cfg.aiBaseUrl),
        model: cfg.aiModel.trim() || "deepseek-flash",
        system: `${system}\n\n${memoryBlock(memoryNotes(), chatSummary())}`,
        messages: prepareHistory(history),
        tools: makeTools({
          league: () => leagues.selectedId.value,
          searchBase: () => searchBase,
          tradeHost: poeWebApi,
          watches: () => watchSummary?.() ?? [],
          lookAtScreen: async (signal) => {
            if (!looker)
              return { error: "这里截不了图（只有在游戏里的查价器能截）" };
            const r = await looker(signal);
            if (!("error" in r)) {
              looked.push(r.dataUrl);
              // 截到的图也显示在这句回答里
              reply.images = [...(reply.images ?? []), r.dataUrl];
            }
            return r;
          },
        }),
        takeImages: () => looked.splice(0),
        signal: ctrl.signal,
        onText(delta) {
          reply.text += delta;
          if (!keyLineDone && delta.includes("\n")) {
            const line = finishedKeyLine(reply.text);
            if (line) {
              keyLineDone = true;
              if (cfg.bubble) bubble.say(line, cfg.bubbleSeconds);
              keyLineListener?.(line, reply.id);
            }
          }
          if (onReply && Date.now() - lastReport >= REPORT_EVERY_MS) {
            lastReport = Date.now();
            onReply(reply.text, false);
          }
        },
        onToolCall(id, name) {
          reply.tools!.push({
            id,
            name,
            label: TOOL_LABELS[name] ?? name,
            state: "running",
          });
        },
        onToolDone(id, ok, output) {
          const chip = reply.tools!.find((c) => c.id === id);
          if (!chip) return;
          const out = output as ToolOutput | undefined;
          const failed = (out?.ai as { 错误?: string } | undefined)?.错误;
          chip.state = ok && !failed ? "done" : "error";
          if (failed) chip.errorText = failed;
          if (out?.card) chip.card = markRaw(out.card);
        },
        onUsage: addCost,
      });
      history.push(...added);
      if (cfg.bubble) bubble.say(bubbleLine(reply.text), cfg.bubbleSeconds);
      onReply?.(reply.text, true);
      compact(cfg);
    } catch (e) {
      if (ctrl.signal.aborted) {
        onReply?.(reply.text, true, reply.text.trim() ? undefined : "停下了");
        // 停下来了：已经说出来的话留着，当作 AI 的回答
        reply.stopped = true;
        if (reply.text.trim()) {
          history.push({ role: "assistant", content: reply.text });
        } else {
          history.pop();
          dropTurns();
        }
      } else {
        // 出错了：这一问当作没发过，东西还给玩家，改一改或者直接再点发送
        history.pop();
        dropTurns();
        error.value = describeAiError(e);
        onReply?.("", true, error.value);
      }
    } finally {
      reply.streaming = false;
      busy.value = false;
      if (controller === ctrl) controller = null;
    }
  }

  /**
   * 聊得多了，把前面的对话（连同以前的摘要）压成一小段新摘要，再把压过的那些从记录里拿掉。
   * 压的时候玩家可以接着问：只拿掉开头那几条（它们没被改过才拿）。
   */
  async function compact(cfg: ReturnType<typeof radarConfig>) {
    if (summarizing) return;
    const cut = splitForSummary(history);
    if (!cut) return;
    summarizing = true;
    const first = history[0];
    try {
      const r = await summarizeChat({
        apiKey: cfg.aiKey.trim(),
        baseURL: trimUrl(cfg.aiBaseUrl),
        model: cfg.aiModel.trim() || "deepseek-flash",
        previous: chatSummary(),
        messages: history.slice(0, cut),
      });
      addCost(r.usage);
      if (history[0] !== first || !r.text.trim()) return;
      history.splice(0, cut);
      setChatSummary(r.text);
    } catch {
      // 压不了就算了：下次再压，记录照样只发最近几轮
    } finally {
      summarizing = false;
    }
  }

  function restore(
    text: string,
    images: PendingImage[],
    handoff: Handoff | null,
  ) {
    pendingImages.value = images;
    pendingHandoff.value = handoff;
    restoreText.value = text;
  }

  return {
    turns,
    busy,
    error,
    pendingImages,
    pendingHandoff,
    restoreText,
    usage,
    spentYuan,
    focusTick,
    attachImage,
    attachHandoff,
    addNote,
    addCost,
    setWatchSummary,
    setLooker,
    setKeyLineListener,
    send,
    stop,
    retone,
    reset,
  };
});

function base64Of(dataUrl: string): string {
  const i = dataUrl.indexOf(",");
  return i >= 0 ? dataUrl.slice(i + 1) : dataUrl;
}
