// 雷达版：查价器和浏览器里的市集插件之间来回传的东西（经过主程序的本机连接，见 main/src/radar/bridge.ts）。
// 对话只有一段，在查价器里（游戏里的助手窗口）；浏览器里的聊天窗口是同一段对话的另一个窗口。

/** 浏览器里显示的一条消息。 */
export interface ChatTurnView {
  id: number;
  role: "user" | "assistant";
  /** 助手说的话是 Markdown，玩家说的是纯文字 */
  text: string;
  /** 附件的标题（查价器或市集插件发来的装备、挂单） */
  handoff?: string;
  handoffFrom?: string;
  /** 带了几张截图（图片本身不发给浏览器） */
  images?: number;
  /** 玩家是在浏览器里说的 */
  via?: "浏览器" | "语音";
  /** 助手查了什么 */
  tools?: Array<{
    label: string;
    state: "running" | "done" | "error";
    error?: string;
  }>;
  /** 数据卡片（格式见 renderer/src/web/assistant/cards.ts） */
  cards?: unknown[];
  streaming?: boolean;
  stopped?: boolean;
  /** 盯货汇报（不是玩家问出来的） */
  watch?: boolean;
}

/** 一条正在盯的实时搜索。 */
export interface WatchView {
  ruleId: string;
  name: string;
  note: string;
  league: string;
  /** 实时搜索页面还开着（插件一会儿没报告就当关了） */
  alive: boolean;
  /** 开着以来来了几件 */
  hits: number;
  /** 大肥鱼觉得值得看的几件 */
  picks: number;
  lastHitAt: number | null;
}

/** 要浏览器做的事：把某个实时搜索页面切到前面，标出其中一条挂单。 */
export interface BrowserCommand {
  id: number;
  /** 什么时候发的（毫秒）：浏览器只做 30 秒以内的 */
  at: number;
  kind: "focus";
  ruleId: string;
  listingId: string;
}

export interface ChatSnapshot {
  busy: boolean;
  error: string | null;
  /** 这段对话大概花了多少钱（元） */
  spentYuan: number;
  turns: ChatTurnView[];
  watches: WatchView[];
  command: BrowserCommand | null;
  /** 雷达网站的地址（卡片上的「雷达页」按钮用） */
  radarSite: string;
  /**
   * 大肥鱼现在的心情：calm 平常、talk 在说话、think 在查、happy 开心、smug 坏笑、
   * alert 吃惊、sparkle 星星眼、sad 难过、sleepy 犯困、dizzy 晕（插件里有同名的图）
   */
  mood: string;
}

/** 插件在实时搜索页面上看到的一件新货：只有物品和价格，不带卖家。 */
export interface WatchListing {
  /** 交易站给这条挂单的编号 */
  id: string;
  /** 物品名和底子 */
  title: string;
  /** 物品属性和词缀（页面上的文字，可能被翻译插件改成了中文） */
  text: string;
  /** 价格（页面上的文字） */
  price: string;
  /** 挂了多久（页面上的文字） */
  listed: string;
}

/** 玩家让大肥鱼盯着的一个搜索。 */
export interface WatchRule {
  ruleId: string;
  /** 玩家起的名字 */
  name: string;
  /** 玩家给大肥鱼的要求（可以没有） */
  note: string;
  league: string;
  searchId: string;
  /** 实时搜索页面的地址 */
  url: string;
}

export interface WatchHits {
  rule: WatchRule;
  listings: WatchListing[];
}

export interface WatchStatusReport {
  watches: Array<WatchRule & { since: number; hits: number }>;
}

/** 市集插件和查价器连着没有（设置页上显示，见 main/src/radar/bridge.ts）。 */
export interface BridgeStatus {
  /** 本机连接开起来了没有；开不起来时 error 是原因（比如端口被占用） */
  listening: boolean;
  error: string | null;
  port: number;
  /** 插件现在连着（浏览器里开着大肥鱼的聊天窗口、侧边栏或者盯货的页面） */
  connected: boolean;
  /** 最后一次收到插件请求的时间（毫秒），没连过是 null */
  lastSeen: number | null;
  /** 插件的版本号（0.4.0 起才报） */
  plugin: string | null;
  /** 最近连上来的是老版插件（0.3.x 及以前）：它读不到对话，要换新版 */
  oldPlugin: boolean;
}
