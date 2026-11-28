// 助手能用的工具：读雷达网站的公开数据、准备市集搜索。AI 自己决定要不要用、用哪个。
// 每个工具返回两份东西：
// - ai：给 AI 看的一小份中文摘要（见 shape.ts），不把整份数据塞给 AI；
// - card：窗口里画成卡片给玩家看（见 cards.ts），AI 回答时就不用再抄一遍数字。
// 只有 ai 那份会发给 DeepSeek（toModelOutput）。
import { jsonSchema, tool, type JSONValue } from "ai";
import { deleteMemory, MAX_NOTE_CHARS, saveMemory } from "./memory";
import {
  costNote,
  deleteTask,
  describeTask,
  KIND_LABEL,
  NOTE_MAX,
  nextRun,
  saveTask,
  scheduleSummary,
  type ScheduleKind,
  type TaskInput,
} from "./schedule";
import {
  radarFile,
  radarItem,
  resolveLeague,
  ToolError,
  type RadarLeague,
} from "./radar-api";
import {
  GEAR_STATES,
  searchItems,
  shapeDetail,
  shapeGear,
  shapeMarket,
  shapeSuggest,
  type GearFileFull,
  type IndexFile,
  type ItemDetailFile,
  type MarketFile,
  type RadarRow,
  type SuggestFile,
} from "./shape";
import {
  gearCard,
  itemCard,
  marketCard,
  suggestCard,
  type Card,
} from "./cards";
import {
  searchByName,
  searchFromBase,
  SearchError,
  TRADE_CURRENCY,
  type SearchBase,
  type TradeCurrency,
  type TradeSearchInput,
} from "./trade-search";

/** 窗口上显示「正在查：……」用的中文名。 */
export const TOOL_LABELS: Record<string, string> = {
  market_overview: "看大盘和异动",
  gear_signals: "看传奇装备的市场状态",
  find_item: "搜物品",
  item_detail: "查单件行情",
  buy_candidates: "看雷达推荐买的",
  trade_search: "准备市集搜索",
  watch_status: "看盯货的情况",
  memory_save: "记一笔",
  memory_delete: "划掉一条",
  look_at_screen: "看一眼游戏画面",
  schedule_list: "看定时任务",
  schedule_save: "设定时任务",
  schedule_delete: "删定时任务",
};

/** 「11月27日 23:00」 */
function whenText(at: number): string {
  const d = new Date(at);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export interface ToolContext {
  /** 查价器当前选的赛季 */
  league: () => string | undefined;
  /** 「发给助手」时记下的查价条件（没有发来过装备就是 null） */
  searchBase: () => SearchBase | null;
  /** 交易站的网址（国际服是 www.pathofexile.com） */
  tradeHost: () => string;
  /** 盯货：正在盯哪些实时搜索、来了多少、最近值得看的（见 watch.ts） */
  watches?: () => unknown[];
  /** 截一张游戏画面（玩家让它看的时候）：截到了交给 session，下一步塞给 AI 看 */
  lookAtScreen?: (signal?: AbortSignal) => Promise<LookResult>;
}

/** 截图的结果：截到了就是一张 JPEG，截不到就是原因 */
export type LookResult =
  | { dataUrl: string; width: number; height: number }
  | { error: string };

export interface ToolOutput {
  ai: unknown;
  card?: Card | null;
}

/** 出错时不抛异常，而是告诉 AI 出了什么错，让它照实跟玩家说。 */
async function safely(
  signal: AbortSignal | undefined,
  run: () => Promise<ToolOutput>,
): Promise<ToolOutput> {
  try {
    return await run();
  } catch (e) {
    if (signal?.aborted) throw e;
    if (e instanceof ToolError || e instanceof SearchError)
      return { ai: { 错误: e.message } };
    return { ai: { 错误: `查询出错：${(e as Error)?.message || String(e)}` } };
  }
}

/** 只把 ai 那份发给 DeepSeek。 */
function toModelOutput({ output }: { output: ToolOutput }) {
  return { type: "json" as const, value: (output?.ai ?? null) as JSONValue };
}

type ExecOptions = { abortSignal?: AbortSignal } | undefined;

interface TradeSearchToolInput extends TradeSearchInput {
  key?: string;
  name?: string;
  title?: string;
}

export function makeTools(ctx: ToolContext) {
  const league = (signal?: AbortSignal) => resolveLeague(ctx.league(), signal);

  async function findRow(
    lg: RadarLeague,
    input: { key?: string; name?: string },
    signal?: AbortSignal,
  ): Promise<{ row: RadarRow; others: ReturnType<typeof searchItems> }> {
    const index = await radarFile<IndexFile>(lg, "index.json", signal);
    const items = index.items ?? [];
    const key = input.key?.trim();
    if (key) {
      const row = items.find((r) => r.key === key);
      if (!row) throw new ToolError(`雷达里没有 key 为「${key}」的物品`);
      return { row, others: [] };
    }
    if (!input.name?.trim()) throw new ToolError("要给 key 或者名字");
    const found = searchItems(items, input.name);
    if (!found.length) throw new ToolError(`雷达里没找到「${input.name}」`);
    const row = items.find((r) => r.key === found[0].key)!;
    return { row, others: found.slice(1, 4) };
  }

  return {
    market_overview: tool({
      description:
        "雷达网站的大盘（最近 24 小时）：神圣石和崇高石的汇率和它的变化、整体涨跌、现在值得买的、正在被炒的、有人在悄悄收货的、涨跌最多的物品、最热和最冷的分类。玩家问「最近什么在涨」「市场怎么样」「有什么异动」「汇率」时用。",
      inputSchema: jsonSchema<Record<string, never>>({
        type: "object",
        properties: {},
        additionalProperties: false,
      }),
      execute: (_input: Record<string, never>, opts: ExecOptions) =>
        safely(opts?.abortSignal, async () => {
          const lg = await league(opts?.abortSignal);
          const m = await radarFile<MarketFile>(
            lg,
            "market-24h.json",
            opts?.abortSignal,
          );
          return { ai: shapeMarket(m), card: marketCard(m) };
        }),
      toModelOutput,
    }),

    gear_signals: tool({
      description:
        "传奇装备的市场状态：供不应求（在售很少还在变少、价格没跌）、正在涨价、热门（在售多、价格稳）、在售堆积（在售越来越多、价格不涨）。可以按状态和部位筛选，按价格从高到低列出。玩家问「哪些传奇缺货」「什么在涨」「能不能囤」时用。",
      inputSchema: jsonSchema<{
        state?: string;
        slot?: string;
        limit?: number;
      }>({
        type: "object",
        properties: {
          state: {
            type: "string",
            enum: [...GEAR_STATES],
            description: "只看这一种状态；不填就看全部有状态的",
          },
          slot: {
            type: "string",
            description: "部位或底材，比如「胸甲」「戒指」「法杖」；不填就不筛",
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 15,
            description: "最多列几件，默认 8",
          },
        },
        additionalProperties: false,
      }),
      execute: (
        input: { state?: string; slot?: string; limit?: number },
        opts: ExecOptions,
      ) =>
        safely(opts?.abortSignal, async () => {
          const lg = await league(opts?.abortSignal);
          const gear = await radarFile<GearFileFull>(
            lg,
            "gear.json",
            opts?.abortSignal,
          );
          const q = {
            state: input.state,
            category: input.slot,
            limit: input.limit,
          };
          return { ai: shapeGear(gear, q), card: gearCard(gear, q) };
        }),
      toModelOutput,
    }),

    find_item: tool({
      description:
        "按名字搜物品（中文、繁体、英文都行，也可以搜底材），返回最像的几件和它们的 key、价格。名字不确定、同名有几种底材时先用这个。",
      inputSchema: jsonSchema<{ query: string }>({
        type: "object",
        properties: {
          query: { type: "string", description: "物品名或底材名" },
        },
        required: ["query"],
        additionalProperties: false,
      }),
      execute: (input: { query: string }, opts: ExecOptions) =>
        safely(opts?.abortSignal, async () => {
          const lg = await league(opts?.abortSignal);
          const index = await radarFile<IndexFile>(
            lg,
            "index.json",
            opts?.abortSignal,
          );
          const found = searchItems(index.items ?? [], input.query);
          return {
            ai: found.length
              ? { 结果: found }
              : { 结果: [], 说明: "雷达里没找到这个名字" },
          };
        }),
      toModelOutput,
    }),

    item_detail: tool({
      description:
        "单件物品的详细行情：现价、在售、24 小时 / 3 天 / 7 天涨跌、走势和雷达的评级理由、最近几天的价格记录、传奇的词缀范围（可以用来判断玩家这件的数值是高是低）。给 key 最准；只给名字时取最像的一件，并列出其他可能。窗口里会显示这件的行情卡片（带价格走势和「在市集搜」按钮）。",
      inputSchema: jsonSchema<{ key?: string; name?: string }>({
        type: "object",
        properties: {
          key: { type: "string", description: "find_item 返回的 key" },
          name: { type: "string", description: "没有 key 时给名字" },
        },
        additionalProperties: false,
      }),
      execute: (input: { key?: string; name?: string }, opts: ExecOptions) =>
        safely(opts?.abortSignal, async () => {
          const lg = await league(opts?.abortSignal);
          const { row, others } = await findRow(lg, input, opts?.abortSignal);
          const detail = await radarItem<ItemDetailFile>(
            lg,
            row.key,
            opts?.abortSignal,
          );
          const shaped = shapeDetail(detail);
          return {
            ai: others.length ? { ...shaped, 其他可能: others } : shaped,
            card: itemCard(detail, row.key),
          };
        }),
      toModelOutput,
    }),

    buy_candidates: tool({
      description:
        "雷达评为「建议买入」「强烈建议」的物品和理由、风险（扣掉汇率后稳步在涨、有人在买、还没涨过头）。玩家问「现在买什么」「囤什么」时用。",
      inputSchema: jsonSchema<{ limit?: number }>({
        type: "object",
        properties: {
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 12,
            description: "最多列几件，默认 6",
          },
        },
        additionalProperties: false,
      }),
      execute: (input: { limit?: number }, opts: ExecOptions) =>
        safely(opts?.abortSignal, async () => {
          const lg = await league(opts?.abortSignal);
          const s = await radarFile<SuggestFile>(
            lg,
            "suggest.json",
            opts?.abortSignal,
          );
          const n = input.limit ?? 6;
          return { ai: shapeSuggest(s, n), card: suggestCard(s, n) };
        }),
      toModelOutput,
    }),

    trade_search: tool({
      description:
        "准备一个市集（交易站）搜索：窗口里会出现一张带「打开市集」按钮的卡片，玩家自己点了才在浏览器里打开交易站搜索。" +
        "查价器发来过装备时，可以在它的查价条件上改：stats 填要用的条件编号（见【查价器发来的装备】里的「查价条件」清单），可以改最小值和最大值，没列出的编号就不用；不填 stats 就照查价器原来勾选的。" +
        "price_max 限制最高价（只看用这种通货标价的挂单）。" +
        "没有发来装备、或者玩家问的是别的物品时，用 key（find_item 查到的）或 name 按物品名搜，这时不能按词缀筛。" +
        "玩家说「帮我搜」「打开市集」「找便宜点的」「找词缀更好的」时用。",
      inputSchema: jsonSchema<TradeSearchToolInput>({
        type: "object",
        properties: {
          stats: {
            type: "array",
            description: "要用的查价条件（编号从 1 开始）",
            items: {
              type: "object",
              properties: {
                id: { type: "integer", minimum: 1 },
                min: { type: ["number", "null"], description: "最小值" },
                max: { type: ["number", "null"], description: "最大值" },
              },
              required: ["id"],
              additionalProperties: false,
            },
          },
          price_max: { type: "number", description: "最高价" },
          currency: {
            type: "string",
            enum: Object.keys(TRADE_CURRENCY),
            description:
              "最高价的通货：divine 神圣石、exalted 崇高石、chaos 混沌石",
          },
          key: {
            type: "string",
            description: "按物品名搜时：find_item 返回的 key",
          },
          name: { type: "string", description: "按物品名搜时：物品名" },
          title: {
            type: "string",
            description:
              "卡片标题，一句话说这个搜索是干嘛的，比如「找能量护盾更高的」",
          },
        },
        additionalProperties: false,
      }),
      execute: (input: TradeSearchToolInput, opts: ExecOptions) =>
        safely(opts?.abortSignal, async () => {
          const base = ctx.searchBase();
          const byName = Boolean(input.key?.trim() || input.name?.trim());
          const currency = input.currency as TradeCurrency | undefined;
          let made: { url: string; lines: string[] };
          let itemName: string;
          if (!byName && base) {
            made = searchFromBase(base, { ...input, currency });
            itemName = base.item.info.name;
          } else if (!byName) {
            throw new ToolError(
              "不知道要搜什么：查价器没有发来装备。给个物品名，或者让玩家在查价窗口里点「发给助手」",
            );
          } else {
            if (input.stats?.length) {
              throw new ToolError(
                "按物品名搜不能按词缀筛。要按词缀搜，让玩家先在查价器里查这件，再点「发给助手」",
              );
            }
            const lg = await league(opts?.abortSignal);
            const { row } = await findRow(lg, input, opts?.abortSignal);
            const unique = String(row.type ?? "").startsWith("Unique");
            made = searchByName(
              ctx.tradeHost(),
              lg.league,
              unique
                ? {
                    name: row.name,
                    type: row.base_type,
                    corrupted: row.corrupted,
                  }
                : { type: row.name },
              { ...input, currency },
            );
            itemName = row.name_zh || row.name;
          }
          return {
            ai: {
              已准备好: true,
              搜的是: itemName,
              条件: made.lines,
              说明: "窗口里已经有一张卡片，玩家点「打开市集」才会在浏览器里打开交易站搜索。回答里不要写链接。",
            },
            card: {
              kind: "trade",
              title: input.title?.trim() || `在市集搜：${itemName}`,
              lines: made.lines,
              url: made.url,
            },
          };
        }),
      toModelOutput,
    }),

    watch_status: tool({
      description:
        "看盯货的情况：玩家在交易站上点「让大肥鱼盯着」的实时搜索有哪些、页面还开没开、开着以来来了几件新货、最近有哪些值得看的。" +
        "玩家问「现在在盯什么」「刚才来了什么」「盯货怎么样了」时用。",
      inputSchema: jsonSchema<Record<string, never>>({
        type: "object",
        properties: {},
        additionalProperties: false,
      }),
      execute: (_input: Record<string, never>, opts: ExecOptions) =>
        safely(opts?.abortSignal, () => {
          const list = ctx.watches?.() ?? [];
          return Promise.resolve({
            ai: list.length
              ? { 正在盯的搜索: list }
              : {
                  正在盯的搜索: [],
                  说明: "现在没有在盯的搜索。玩家要在浏览器的交易站上设好搜索，点市集插件的「让大肥鱼盯着」。",
                },
          });
        }),
      toModelOutput,
    }),

    memory_save: tool({
      description:
        "往你的记事本里记一条关于这个玩家、以后还用得上的《流放之路2》的事：在玩的 BD、想玩的 BD、在找的装备、预算、在囤的东西、玩的赛季、习惯和偏好。" +
        `一条一句话（不超过 ${MAX_NOTE_CHARS} 个字），写清楚是什么，比如「在玩游侠毒雨，主要缺抗性」。` +
        "记事本里已经有相近的就用 replace_id 改那一条，不要重复记。不记价格（会变）、一次性的事和跟游戏无关的私事。",
      inputSchema: jsonSchema<{ text: string; replace_id?: number | null }>({
        type: "object",
        properties: {
          text: { type: "string", description: "要记的一句话" },
          replace_id: {
            type: ["integer", "null"],
            description:
              "要改的那一条的编号（记事本里 # 后面的数字）；新记一条就不填",
          },
        },
        required: ["text"],
        additionalProperties: false,
      }),
      execute: (input: { text: string; replace_id?: number | null }) => {
        const r = saveMemory(input.text, input.replace_id ?? null);
        return Promise.resolve({
          ai: r.ok
            ? {
                结果: r.replaced
                  ? `改好了第 ${r.note.id} 条`
                  : `记下了，编号 ${r.note.id}`,
                记事本现在有: `${r.count} 条`,
              }
            : { 错误: r.error },
        });
      },
      toModelOutput,
    }),

    memory_delete: tool({
      description:
        "从记事本里划掉一条：玩家说「忘了它」「我不玩那个了」，或者那条已经过时、记错了。",
      inputSchema: jsonSchema<{ id: number }>({
        type: "object",
        properties: {
          id: { type: "integer", description: "要划掉的那一条的编号" },
        },
        required: ["id"],
        additionalProperties: false,
      }),
      execute: (input: { id: number }) =>
        Promise.resolve({
          ai: deleteMemory(input.id)
            ? { 结果: `划掉了第 ${input.id} 条` }
            : { 错误: `记事本里没有第 ${input.id} 条` },
        }),
      toModelOutput,
    }),

    schedule_list: tool({
      description:
        "看现在有哪些定时任务（陪玩看屏幕、看雷达、提醒）、什么时候跑、上次怎么样，还有今天花了多少钱。" +
        "玩家问「你现在定时在干嘛」「有哪些提醒」，或者要改、删某个任务但你不知道编号时用。",
      inputSchema: jsonSchema<Record<string, never>>({
        type: "object",
        properties: {},
        additionalProperties: false,
      }),
      execute: () => Promise.resolve({ ai: scheduleSummary() }),
      toModelOutput,
    }),

    schedule_save: tool({
      description:
        "建一个定时任务，或者改已有的（给 id）。三种：" +
        "glance = 陪玩看屏幕：每隔几分钟截一张游戏画面看一眼，有话就说一句（只在玩游戏时；最快 3 分钟一次；每次约 0.3 分钱，画面没怎么变就不花钱）；" +
        "radar = 看雷达：定时看雷达网站的数据，有值得说的才说（最快 30 分钟一次；每次约 1 分钱，雷达数据没更新就不看）；" +
        "remind = 提醒：到点说一句 note 里的话（不花钱）。" +
        "时间四选一：every_minutes 每隔几分钟；daily_at 每天几点；after_minutes 多少分钟以后一次；once_at 下一个几点一次。时间是玩家电脑上的时间，写成 23:00 这样。" +
        "玩家说要你定时做什么、到点提醒他时用；说「别看了」「先停一下」就用 enabled=false 关掉。建好以后告诉玩家多久一次、大概花多少钱。",
      inputSchema: jsonSchema<TaskInput>({
        type: "object",
        properties: {
          id: {
            type: ["integer", "null"],
            description: "要改的任务编号；新建不填",
          },
          kind: {
            type: "string",
            enum: ["glance", "radar", "remind"],
            description: "种类（新建时必填）",
          },
          name: {
            type: "string",
            description: "名字，比如「看我刷图」「囤货行情」",
          },
          every_minutes: {
            type: ["integer", "null"],
            description: "每隔几分钟",
          },
          daily_at: {
            type: ["string", "null"],
            description: "每天几点，比如 23:00",
          },
          after_minutes: {
            type: ["integer", "null"],
            description: "多少分钟以后（只一次）",
          },
          once_at: {
            type: ["string", "null"],
            description: "下一个几点（只一次），比如 22:30",
          },
          note: {
            type: "string",
            description: `交代的话（不超过 ${NOTE_MAX} 个字）：看屏幕时注意什么、看雷达看什么、提醒说什么`,
          },
          only_in_game: {
            type: "boolean",
            description: "只在玩游戏时跑（陪玩看屏幕一定是）",
          },
          hours: {
            type: ["string", "null"],
            description: "只在这段时间里跑，比如 20:00-02:00；全天就不填",
          },
          speak: { type: "boolean", description: "要不要念出来（默认念）" },
          enabled: { type: "boolean", description: "开着还是关掉" },
        },
        additionalProperties: false,
      }),
      execute: (input: TaskInput): Promise<ToolOutput> => {
        const r = saveTask(input, "fish");
        if (!r.ok) return Promise.resolve({ ai: { 错误: r.error } });
        const next = nextRun(r.task);
        return Promise.resolve({
          ai: {
            结果: r.created
              ? `建好了，编号 ${r.task.id}`
              : `改好了第 ${r.task.id} 个`,
            任务: describeTask(r.task),
            种类: KIND_LABEL[r.task.kind as ScheduleKind],
            交代的话: r.task.note || "没写",
            开着: r.task.enabled,
            下一次: r.task.enabled && next ? whenText(next) : "不跑",
            花钱: costNote(r.task),
          },
        });
      },
      toModelOutput,
    }),

    schedule_delete: tool({
      description:
        "删掉一个定时任务：玩家说「不用提醒了」「别再看了」「删掉那个」。",
      inputSchema: jsonSchema<{ id: number }>({
        type: "object",
        properties: {
          id: {
            type: "integer",
            description: "要删的任务编号（不知道就先用 schedule_list）",
          },
        },
        required: ["id"],
        additionalProperties: false,
      }),
      execute: (input: { id: number }) =>
        Promise.resolve({
          ai: deleteTask(input.id)
            ? { 结果: `删掉了第 ${input.id} 个定时任务` }
            : { 错误: `没有第 ${input.id} 个定时任务` },
        }),
      toModelOutput,
    }),

    look_at_screen: tool({
      description:
        "截一张玩家现在的游戏画面来看（只截游戏窗口这一次）。玩家说「你看看」「看看我现在怎么样」「帮我看下画面上这个」，" +
        "或者问的东西要看画面才知道时用。截到以后图会紧接着给你。一次回答里截一次就够了。",
      inputSchema: jsonSchema<Record<string, never>>({
        type: "object",
        properties: {},
        additionalProperties: false,
      }),
      execute: async (_input: Record<string, never>, opts: ExecOptions) => {
        if (!ctx.lookAtScreen) {
          return { ai: { 错误: "这里截不了图（只有在游戏里的查价器能截）" } };
        }
        const r = await ctx.lookAtScreen(opts?.abortSignal);
        return {
          ai:
            "error" in r
              ? { 错误: r.error }
              : { 结果: "截到了，图在下一条消息里，照实说你看到了什么" },
        };
      },
      toModelOutput,
    }),
  };
}
