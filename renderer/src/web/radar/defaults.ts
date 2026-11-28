// 雷达版设置的格式和默认值。单独放一个文件、不引用别的模块，
// 这样原版的 Config.ts 也能引用它，不会形成循环引用。

export interface RadarConfig {
  /** 查价窗口里显示雷达结论 */
  enabled: boolean;
  /** 雷达网站地址（数据从 <地址>/data/... 读） */
  siteUrl: string;
  /** 玩家自己的 DeepSeek API key；空 = 不能「问 AI」 */
  aiKey: string;
  /** 模型名 */
  aiModel: string;
  /** 接口地址（OpenAI 格式，后面接 /chat/completions） */
  aiBaseUrl: string;
  /** 和助手说话：打开助手、把光标放进输入框；再按一次回到游戏。null = 不用快捷键 */
  assistantKey: string | null;
  /** 显示 / 隐藏助手窗口（不切换焦点，游戏照常操作）；null = 不用快捷键 */
  assistantToggleKey: string | null;
  /** 截一张游戏画面交给助手的快捷键（只在 Windows 上能用） */
  screenshotKey: string | null;
  /** 助手的语气：roast = 吐槽，plain = 正经 */
  assistantTone: "roast" | "plain";
  /**
   * 玩游戏时显示什么：mini = 迷你版，只有大肥鱼和气泡里的短对话（过一会儿就消失），
   * 按「和助手说话」才弹出完整的聊天窗口；full = 完整版，聊天窗口一直留在游戏画面上（不挡鼠标）。
   */
  gameView: "mini" | "full";
  /** 完整版：发完消息自动回到游戏（回答在留着的窗口里看） */
  sendReturnsToGame: boolean;
  /** 完整版：回到游戏后，窗口背景的不透明度（0～1） */
  assistantOpacity: number;
  /** 聊天窗口没在屏幕上的时候，在大肥鱼旁边用气泡显示它说的话 */
  bubble: boolean;
  /** 气泡里的话显示多少秒后消失（长句会多留一会儿）；0 = 一直显示到下一句 */
  bubbleSeconds: number;
  /** 盯货：实时搜索来了新货，最多攒多少秒再一起交给 AI 判断（越长越省钱） */
  watchReviewSeconds: number;
  /** 游戏画面上显示「大肥鱼」（会眨眼、说话时动嘴，点一下会弹） */
  mascot: boolean;
  /** 大肥鱼显示多高（像素）；浮窗在前面时也可以在它身上滚鼠标滚轮调 */
  mascotSize: number;
  /**
   * 按住说话（语音输入）的键：键名用 uiohook 的写法（Backquote 就是 Tab 上面那个键），
   * 鼠标侧键写 Mouse4 / Mouse5；null = 不用语音输入。按一下也行，说完停一会儿自动发出去。
   */
  talkKey: string | null;
  /** 大肥鱼会说话：被点、盯到好货、出错的时候说一句（语音包） */
  voice: boolean;
  /** 大肥鱼把每次回答里最关键的那一句念出来（只念这一句，不念全文） */
  readAloud: boolean;
  /** 大肥鱼说话的音量（0～1） */
  voiceVolume: number;
  /**
   * 大肥鱼的记事本：只记《流放之路2》相关、以后还用得上的关于玩家的事（在玩的 BD、要找的装备、预算……）。
   * 大肥鱼自己记、自己改、自己删（memory_save / memory_delete），设置页也能看和删。只存在这台电脑上。
   */
  memory: MemoryNote[];
  /** 前面聊过的内容压成的一小段摘要：长对话不用整段丢掉，重启查价器以后也接得上 */
  chatSummary: string;
  /**
   * 定时任务（见 assistant/schedule.ts）：陪玩看屏幕、看雷达、提醒。设置页和大肥鱼都能建、改、删。
   * 一开始一个都没有：陪玩看屏幕会定时截图，要玩家自己加。
   */
  schedules: ScheduleTask[];
  /** 定时任务全部暂停 */
  schedulesPaused: boolean;
  /** 定时任务每天最多花多少钱（元，只算要问 AI 的：看屏幕、看雷达）；0 = 不限 */
  scheduleBudgetYuan: number;
  /** 今天定时任务已经花了多少（day 是本机日期 YYYY-MM-DD，换天就清零） */
  scheduleSpent: { day: string; yuan: number };
  /** 设置的版本：升级时把没改过的旧默认值换成新的（见 upgradeRadarConfig） */
  rev: number;
}

export type ScheduleKind = "glance" | "radar" | "remind";

/** 什么时候跑：每隔几分钟、每天几点（本机时间 HH:MM）、某个时刻跑一次（跑完就删） */
export type ScheduleWhen =
  | { type: "every"; minutes: number }
  | { type: "daily"; time: string }
  | { type: "once"; at: number };

/** 一个定时任务。 */
export interface ScheduleTask {
  id: number;
  /** glance = 陪玩看屏幕，radar = 看雷达，remind = 提醒 */
  kind: ScheduleKind;
  name: string;
  enabled: boolean;
  when: ScheduleWhen;
  /** 只在玩游戏时跑（游戏窗口在最前面）；陪玩看屏幕一定是 */
  onlyInGame: boolean;
  /** 只在这段时间里跑（本机时间「HH:MM-HH:MM」，可以跨过半夜）；空 = 全天 */
  hours: string;
  /** 交代给大肥鱼的话：看屏幕时注意什么、看雷达看什么、提醒说什么 */
  note: string;
  /** 说出来（大肥鱼念出那一句） */
  speak: boolean;
  /** 谁建的：玩家在设置页建的，还是大肥鱼在聊天里替玩家建的 */
  by: "player" | "fish";
  createdAt: number;
  /** 上次跑的时间（毫秒） */
  lastRun: number | null;
  /** 上次怎么样（一句话，设置页上显示） */
  lastResult: string;
  /** 看雷达：上次看的是哪一版数据（没更新就不再看，不花钱） */
  lastData?: string;
}

/**
 * 设置页「保存」时以现在的为准的项：这些是在设置页上直接改、马上生效的（记事本、定时任务），
 * 大肥鱼聊天时也会改，不能被设置页打开那一刻的副本盖掉。
 */
export const LIVE_RADAR_KEYS = [
  "memory",
  "chatSummary",
  "schedules",
  "schedulesPaused",
  "scheduleBudgetYuan",
  "scheduleSpent",
] as const;

export interface MemoryNote {
  id: number;
  /** 一句话 */
  text: string;
  /** 记下或者最后改的时间（毫秒） */
  at: number;
}

/** 现在的设置版本（见 upgradeRadarConfig） */
const RADAR_REV = 2;

/** 大肥鱼能调的大小（像素） */
export const MASCOT_MIN = 64;
export const MASCOT_MAX = 256;

export const RADAR_DEFAULTS: Readonly<RadarConfig> = Object.freeze({
  enabled: true,
  siteUrl: "https://www.poe2-radar.abrdns.com",
  aiKey: "",
  aiModel: "deepseek-flash",
  aiBaseUrl: "https://api.deepseek.com",
  assistantKey: "Ctrl + Alt + Q",
  assistantToggleKey: "Ctrl + Alt + W",
  screenshotKey: "Ctrl + Alt + S",
  assistantTone: "roast",
  gameView: "mini",
  sendReturnsToGame: true,
  assistantOpacity: 0.85,
  bubble: true,
  bubbleSeconds: 15,
  watchReviewSeconds: 90,
  mascot: true,
  mascotSize: 128,
  talkKey: "Backquote",
  voice: true,
  readAloud: true,
  voiceVolume: 0.8,
  memory: [],
  chatSummary: "",
  schedules: [],
  schedulesPaused: false,
  scheduleBudgetYuan: 0.5,
  scheduleSpent: { day: "", yuan: 0 },
  rev: RADAR_REV,
});

/** 缺的项用默认值补上。 */
export function withRadarDefaults(
  radar: Partial<RadarConfig> | undefined,
): RadarConfig {
  return { ...RADAR_DEFAULTS, ...(radar ?? {}) };
}

/**
 * 旧版本的设置升级：设置页一打开就会把当时的默认值都存进设置文件，
 * 所以只把「还是旧默认值」的项换成新默认值，玩家自己改过的不动。返回 true = 改了，需要保存。
 */
export function upgradeRadarConfig(
  radar: (Partial<RadarConfig> & { assistantPinned?: boolean }) | undefined,
): boolean {
  if (!radar || (radar.rev ?? 1) >= RADAR_REV) return false;
  // 第 2 版（大肥鱼迷你版）：大肥鱼默认大一些，气泡里的话过一会儿就消失
  if (radar.mascotSize === 80) radar.mascotSize = RADAR_DEFAULTS.mascotSize;
  if (radar.bubbleSeconds === 0)
    radar.bubbleSeconds = RADAR_DEFAULTS.bubbleSeconds;
  // 以前的「常驻」默认开着，现在默认是迷你版（完整版在设置里或者窗口的图钉按钮上换回来）
  delete radar.assistantPinned;
  radar.rev = RADAR_REV;
  return true;
}
