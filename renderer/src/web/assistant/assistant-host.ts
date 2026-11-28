// 雷达版：助手窗口的「开关」。
// 确保浮窗里一直有助手的聊天窗口和游戏画面上的气泡，响应三个快捷键
// （和助手说话、显示 / 隐藏助手窗口、截图交给助手），也给查价窗口的「发给助手」按钮用。
//
// 玩游戏时有两种样子（设置里的 gameView）：
// - 迷你版（默认）：只有大肥鱼和气泡里的短对话，过一会儿就消失；按「和助手说话」才弹出完整的聊天窗口，
//   再按一次回到游戏、窗口收起。「显示 / 隐藏」那个键收起 / 叫出大肥鱼。按住说话键可以直接用语音问。
// - 完整版：回到游戏里聊天窗口也一直显示，不挡鼠标，回答照样在里面滚动；想打字就按「和助手说话」。
import { shallowRef, watch, watchEffect } from "vue";
import { Host } from "@/web/background/IPC";
import { useLeagues } from "@/web/background/Leagues";
import { AppConfig, saveConfig } from "@/web/Config";
import type { Anchor, Widget, WidgetManager } from "@/web/overlay/interfaces";
import {
  ensureRadarConfig,
  MASCOT_MAX,
  MASCOT_MIN,
  radarConfig,
  trimUrl,
  upgradeRadarConfig,
} from "@/web/radar/config";
import { useBubble } from "./bubble";
import { bubbleLine } from "./markdown";
import { followAssistant, useMascot } from "./mascot";
import { useSchedule, type GlanceShot } from "./schedule";
import { useAssistant, type Handoff } from "./session";
import { speechText } from "./speech";
import { startSync } from "./sync";
import type { LookResult } from "./tools";
import { useVoice, VOICE_NOT_INSTALLED, type Cue } from "./voice";
import { useWatch } from "./watch";
import type { AssistantAsk } from "@ipc/types";

export const ASSISTANT_TYPE = "assistant";
export const BUBBLE_TYPE = "assistant-bubble";

export interface AssistantWidget extends Widget {
  anchor: Anchor;
  /** 玩家拖出来的窗口大小（像素）；没有就用默认大小 */
  size?: { w: number; h: number };
}

function findWidget(type = ASSISTANT_TYPE): AssistantWidget | undefined {
  return AppConfig().widgets.find((w) => w.wmType === type) as
    AssistantWidget | undefined;
}

// 默认放在屏幕右边、小地图下面（左下角是游戏自己的聊天框，左上角是状态图标，下面是血球和技能栏）。
// 玩家可以拖到别处、拖角调大小。
const DEFAULT_ANCHOR: Anchor = { pos: "tr", x: 99, y: 26 };
// 以前版本的默认位置：没被挪过的就换到新的默认位置
const OLD_CHAT_ANCHOR: Anchor = { pos: "tr", x: 97, y: 12 };
const OLD_BUBBLE_ANCHOR: Anchor = { pos: "cl", x: 1, y: 40 };

/** 助手聊天窗口的默认设置。 */
export function assistantInstance(): AssistantWidget {
  return {
    wmId: 0,
    wmType: ASSISTANT_TYPE,
    // 浮窗顶部菜单里显示成「💬 助手」按钮（图标用的是 Font Awesome）
    wmTitle: "{icon=fa-comment-dots}助手",
    wmWants: "hide",
    wmZorder: null,
    // 常驻时会去掉 invisible-on-blur（见下面的 watchEffect）
    wmFlags: ["invisible-on-blur"],
    anchor: { ...DEFAULT_ANCHOR },
  };
}

/**
 * 游戏画面上的气泡：助手窗口隐藏着的时候，用它显示新的一句吐槽。
 * 没有 invisible-on-blur，回到游戏里也显示；不在浮窗顶部菜单里出现。默认和聊天窗口在同一个地方。
 */
export function bubbleInstance(): AssistantWidget {
  return {
    wmId: 0,
    wmType: BUBBLE_TYPE,
    wmTitle: "",
    wmWants: "hide",
    wmZorder: null,
    wmFlags: ["menu::skip"],
    anchor: { ...DEFAULT_ANCHOR },
  };
}

function sameAnchor(a: Anchor, b: Anchor) {
  return a.pos === b.pos && a.x === b.x && a.y === b.y;
}

function ensureWidget(
  type: string,
  make: () => AssistantWidget,
  oldDefault: Anchor,
): AssistantWidget {
  const found = findWidget(type);
  if (found) {
    if (!found.anchor || sameAnchor(found.anchor, oldDefault)) {
      found.anchor = { ...DEFAULT_ANCHOR };
    }
    return found;
  }
  AppConfig().widgets.push({
    ...make(),
    wmId: Math.max(0, ...AppConfig().widgets.map((w) => w.wmId)) + 1,
  });
  return findWidget(type)!;
}

/**
 * 新装的查价器在默认设置里就有助手和气泡（见两个挂件的 initInstance）；
 * 从旧版升级上来的设置里没有，就在这里补上。
 */
export function ensureAssistantWidget(): AssistantWidget {
  return ensureWidget(ASSISTANT_TYPE, assistantInstance, OLD_CHAT_ANCHOR);
}

export function ensureBubbleWidget(): AssistantWidget {
  return ensureWidget(BUBBLE_TYPE, bubbleInstance, OLD_BUBBLE_ANCHOR);
}

let wm: WidgetManager | null = null;

/** 完整版：聊天窗口回到游戏里也一直显示 */
function fullView() {
  return radarConfig().gameView === "full";
}

/** 迷你版里按「显示 / 隐藏」收起了大肥鱼（只在这次运行里记着） */
const fishHidden = shallowRef(false);

/** 大肥鱼说一句语音包里的话（设置里关了「大肥鱼会说话」就不说） */
export function fishCue(c: Cue, force = false): Promise<string | null> {
  if (!radarConfig().voice) return Promise.resolve(null);
  return useVoice().cue(c, { force });
}

/** 念不出来的原因里，这次打开查价器已经在气泡里说过的（同一个原因只说一次） */
const sayErrorsShown = new Set<string>();

/**
 * 大肥鱼念一句；念不出来就在气泡里说一次原因，不然玩家只知道「没声音」，不知道卡在哪。
 * 没放语音包的不说：免安装版可以不要声音。
 */
export function sayAloud(text: string): void {
  useVoice()
    .say(text)
    .then((r) => {
      if (!r || r.ok || r.error.startsWith(VOICE_NOT_INSTALLED)) return;
      if (sayErrorsShown.has(r.error)) return;
      sayErrorsShown.add(r.error);
      useBubble().say(
        `念不出来：${r.error}（设置的「雷达和 AI」里可以「念一句试试」）`,
        12,
      );
    })
    .catch(() => {});
}

/** 滚一格滚轮大肥鱼变大 / 变小多少像素 */
const WHEEL_STEP = 8;
let sizeSave: ReturnType<typeof setTimeout> | null = null;

/** 浮窗在前面时，在大肥鱼身上滚滚轮：调大小（往上滚变大），停下来半秒再存设置 */
export function resizeFish(e: WheelEvent) {
  if (!wm?.active.value || !e.deltaY) return;
  e.preventDefault();
  const radar = ensureRadarConfig(AppConfig());
  const next = radar.mascotSize + (e.deltaY < 0 ? WHEEL_STEP : -WHEEL_STEP);
  radar.mascotSize = Math.min(MASCOT_MAX, Math.max(MASCOT_MIN, next));
  if (sizeSave) clearTimeout(sizeSave);
  sizeSave = setTimeout(() => saveConfig(), 500);
}

/** 点了大肥鱼：弹一下，说一句（点太快会晕） */
export function pokeFish() {
  const m = useMascot();
  m.poke();
  fishCue(m.mood.value === "dizzy" ? "dizzy" : "poke", true);
}

/** 回到游戏（只是把焦点还给游戏窗口，不往游戏里按键）。 */
export function returnToGame() {
  Host.sendEvent({ name: "OVERLAY->MAIN::focus-game", payload: undefined });
}

/** 打开助手，并把光标放进输入框。 */
export function openAssistant() {
  if (!wm) return;
  const w = ensureAssistantWidget();
  wm.show(w.wmId);
  useAssistant().focusTick.value++;
}

/** 查价窗口「发给助手」：把这件装备的数据交给助手，打开助手窗口。 */
export function sendToAssistant(handoff: Handoff) {
  useAssistant().attachHandoff(handoff);
  openAssistant();
}

/** 收起助手：窗口和气泡都不显示（之后有新的话，气泡再出来）。 */
export function hideAssistant() {
  const w = findWidget();
  if (w && wm) wm.hide(w.wmId);
  useBubble().dismiss();
  if (wm?.active.value) returnToGame();
}

/** 只显示窗口，不抢游戏的焦点（常驻时用）。 */
function showAssistant() {
  if (!wm) return;
  wm.show(ensureAssistantWidget().wmId);
}

/** 市集插件发来的交易站或雷达网站上的内容，整理成交给 AI 的一段话。 */
export function handoffFromPlugin(ask: AssistantAsk): Handoff | null {
  if (ask.kind === "text" || !ask.text.trim()) return null;
  const text = ask.text.trim();
  if (ask.kind === "radar-item" || ask.kind === "radar-page") {
    const head =
      ask.kind === "radar-item"
        ? "【市集插件从雷达网站发来的一件】（玩家正在浏览器里看雷达网站上这件的详情，下面是页面上的文字。要更细的数据就用 item_detail 查，下面写了 key）"
        : "【市集插件从雷达网站发来的一页】（玩家正在浏览器里看雷达网站的这一页，下面是页面上的前几行，括号里是 item_detail 用的 key）";
    return {
      title:
        ask.title ||
        (ask.kind === "radar-item" ? "雷达网站上的一件" : "雷达网站这一页"),
      text: `${head}\n${text}\n（这些是我们自己的雷达网站上的数据，涨跌已经扣掉汇率。）`,
      search: null,
      from: "雷达网站",
    };
  }
  const head =
    ask.kind === "listing"
      ? "【市集插件发来的一条挂单】（玩家正在浏览器里看交易站，下面是这一条的页面文字）"
      : "【市集插件发来的一页搜索结果】（玩家正在浏览器里看交易站，下面是这一页的挂单，按页面顺序）";
  return {
    title:
      ask.title || (ask.kind === "listing" ? "交易站上的挂单" : "交易站这一页"),
    text: `${head}\n${text}\n（价格是卖家的要价；这些文字来自交易站页面，可能被翻译插件改成了中文。）`,
    search: null,
    from: "市集插件",
  };
}

/** 浮窗启动时调用一次（OverlayWindow.vue）。 */
export function setupAssistantHost(manager: WidgetManager) {
  wm = manager;
  // 旧版本的设置：没改过的旧默认值换成新的（大肥鱼大一点、迷你版、气泡里的话会消失）
  if (upgradeRadarConfig(AppConfig().radar)) saveConfig();
  ensureAssistantWidget();
  ensureBubbleWidget();

  // 完整版：去掉 invisible-on-blur，回到游戏里窗口也显示（原版的计时器也是这么做的）
  watchEffect(() => {
    const chat = findWidget();
    if (!chat) return;
    manager.setFlag(chat.wmId, "invisible-on-blur", !fullView());
  });

  // 气泡什么时候显示：聊天窗口没在屏幕上，并且要么开着大肥鱼（它一直待在这里），
  // 要么有话要说（或者正在查、正在听）。聊天窗口在屏幕上时，大肥鱼待在窗口旁边。
  // 直接改 wmWants，不用 wm.show()：show() 会把正开着的查价窗口顶掉。
  const bubble = useBubble();
  const session = useAssistant();
  const mascot = useMascot();
  const voice = useVoice();
  followAssistant(mascot, session);
  watchEffect(() => {
    const b = findWidget(BUBBLE_TYPE);
    if (!b) return;
    const chat = findWidget();
    const chatOnScreen =
      chat?.wmWants === "show" && (manager.active.value || fullView());
    const hasWords =
      bubble.lines.value.length > 0 ||
      session.busy.value ||
      voice.ear.value !== "idle";
    const want =
      (radarConfig().mascot || (radarConfig().bubble && hasWords)) &&
      !chatOnScreen &&
      !fishHidden.value;
    const next = want ? "show" : "hide";
    if (b.wmWants !== next) b.wmWants = next;
  });

  setupVoice();

  Host.onEvent("MAIN->CLIENT::widget-action", (e) => {
    if (e.target === "assistant:open") {
      openAssistant();
    } else if (e.target === "assistant:toggle") {
      // 浮窗在前面时又按了「和助手说话」：完整版回到游戏（窗口留着），迷你版收起窗口回到游戏
      const w = ensureAssistantWidget();
      if (w.wmWants !== "show") {
        openAssistant();
      } else if (fullView()) {
        returnToGame();
      } else {
        manager.hide(w.wmId);
        returnToGame();
      }
    } else if (e.target === "assistant:visibility") {
      const w = ensureAssistantWidget();
      if (!fullView()) {
        // 迷你版：完整窗口开着就收起它；不然就收起 / 叫出大肥鱼
        if (w.wmWants === "show" && manager.active.value) {
          hideAssistant();
        } else {
          fishHidden.value = !fishHidden.value;
        }
        return;
      }
      // 完整版「显示 / 隐藏助手窗口」：有东西在屏幕上就全收起，没有就把窗口显示出来
      const b = findWidget(BUBBLE_TYPE);
      if (w.wmWants === "show" || b?.wmWants === "show") {
        hideAssistant();
      } else {
        showAssistant();
      }
    }
  });

  // 浏览器里的市集插件发来的挂单或问题（经过主程序的本机连接，见 main/src/radar/bridge.ts）。
  // 窗口显示出来但不抢焦点：玩家正在浏览器里看交易站。回答一边说一边报给插件。
  Host.onEvent("MAIN->CLIENT::assistant-ask", (ask) => {
    const s = useAssistant();
    const report = (text: string, done: boolean, error?: string) => {
      Host.sendEvent({
        name: "CLIENT->MAIN::assistant-reply",
        payload: { askId: ask.askId, text, done, error },
      });
    };
    if (s.busy.value) {
      report("", true, "助手正在回答上一句，等它说完再问");
      return;
    }
    const handoff = handoffFromPlugin(ask);
    if (handoff) s.attachHandoff(handoff);
    showAssistant();
    s.send(ask.question || "帮我看看这个。", {
      onReply: report,
      via: "浏览器",
    });
  });

  // 浏览器里的聊天窗口点了「停止」
  Host.onEvent("MAIN->CLIENT::assistant-control", (e) => {
    if (e.action === "stop") useAssistant().stop();
  });

  // 大肥鱼自己要看一眼游戏画面（look_at_screen，或者定时任务「陪玩看屏幕」）：请主程序截一次，等它回图
  let lookId = 0;
  const looks = new Map<number, (r: LookResult & { sig?: string }) => void>();
  Host.onEvent("MAIN->CLIENT::assistant-look", (e) => {
    looks.get(e.id)?.("error" in e ? { error: e.error } : e);
    looks.delete(e.id);
  });
  /** glance：定时看的（只在游戏在最前面时截，图小一点，带缩略图指纹） */
  function requestLook(glance: boolean, signal?: AbortSignal) {
    return new Promise<LookResult & { sig?: string }>((resolve) => {
      const id = ++lookId;
      const timer = setTimeout(() => {
        looks.delete(id);
        resolve({ error: "截图太久没回来" });
      }, 10_000);
      signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        looks.delete(id);
        resolve({ error: "停下了" });
      });
      looks.set(id, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      Host.sendEvent({
        name: "CLIENT->MAIN::assistant-look",
        payload: glance ? { id, glance } : { id },
      });
    });
  }
  session.setLooker((signal) => requestLook(false, signal));

  // 定时任务（见 schedule.ts）：游戏窗口在不在最前面由主程序报过来
  const gameFocused = shallowRef(false);
  const schedule = useSchedule();
  Host.onEvent("MAIN->OVERLAY::focus-change", (e) => {
    const back = e.game && !gameFocused.value;
    gameFocused.value = e.game;
    // 刚回到游戏：该跑的马上跑
    if (back) schedule.tick().catch(() => {});
  });
  const leagues = useLeagues();
  schedule.start({
    inGame: () => gameFocused.value,
    look: async (strict): Promise<GlanceShot> => {
      const r = await requestLook(strict);
      return "error" in r ? r : { dataUrl: r.dataUrl, sig: r.sig };
    },
    speak: (text) => {
      sayAloud(speechText(text));
    },
    league: () => leagues.selectedId.value,
  });

  // 盯货：浏览器里的实时搜索页面来了新货、正在盯哪些（见 watch.ts）
  const watcher = useWatch();
  session.setWatchSummary(() => watcher.summary());
  Host.onEvent("MAIN->CLIENT::watch-hits", (e) => watcher.onHits(e));
  Host.onEvent("MAIN->CLIENT::watch-status", (e) => watcher.onStatus(e));

  // 对话有变化就同步给浏览器里的聊天窗口（见 sync.ts）
  startSync(
    () => ({
      turns: session.turns.value,
      busy: session.busy.value,
      error: session.error.value,
      spentYuan: session.spentYuan.value,
      watches: watcher.views.value,
      command: watcher.command.value,
      radarSite: trimUrl(radarConfig().siteUrl),
      mood: mascot.mood.value,
    }),
    (snapshot) =>
      Host.sendEvent({
        name: "CLIENT->MAIN::assistant-state",
        payload: snapshot,
      }),
  );

  Host.onEvent("MAIN->CLIENT::assistant-image", (e) => {
    const s = useAssistant();
    if ("error" in e) {
      s.error.value = e.error;
    } else {
      s.attachImage(e);
      fishCue("shot");
    }
    openAssistant();
  });
}

/** 大肥鱼的耳朵和嘴：说话键、听写结果交给助手、念出回答里最关键的那一句、语音包。 */
function setupVoice() {
  const bubble = useBubble();
  const session = useAssistant();
  const mascot = useMascot();
  const voice = useVoice();
  const seconds = () => radarConfig().bubbleSeconds;

  /** 大肥鱼回一句：语音包里有就说出来，气泡里显示说的字（没有就显示 fallback） */
  async function reply(c: Cue, fallback: string) {
    const said = await fishCue(c, true);
    bubble.say(said ?? fallback, seconds());
  }

  voice.setHooks({
    onListen(on) {
      mascot.listen(on);
    },
    onMouth(loud) {
      mascot.mouth(loud);
    },
    onSpoken() {},
    onError(message) {
      bubble.say(message, Math.max(seconds(), 8));
    },
    onHeard(text) {
      if (!text) {
        reply("notHeard", "没听清，再说一遍？");
        return;
      }
      bubble.heard(text, seconds());
      if (session.busy.value) {
        reply("busy", "等我说完这句～");
        return;
      }
      if (!radarConfig().aiKey.trim()) {
        reply("noKey", "先在设置的「雷达和 AI」里填好 DeepSeek 的 key 哦");
        return;
      }
      session.send(text, { via: "语音" });
    },
  });

  watchEffect(() => {
    voice.setVolume(radarConfig().voiceVolume);
  });

  Host.onEvent("MAIN->CLIENT::voice-key", (e) => {
    if (!radarConfig().talkKey) return;
    // 按说话键 = 想跟大肥鱼说话：它被收起了就叫出来
    if (e.down) fishHidden.value = false;
    voice.key(e.down);
  });

  // 念出每次回答里最关键的那一句（加粗的结论）：一写完就念，不等后面的要点写完（念一句要一两秒，这样大多能和回答一起出来）
  let readEarly: { turn: number; line: string } | null = null;
  session.setKeyLineListener((line, turn) => {
    if (!radarConfig().readAloud) return;
    readEarly = { turn, line };
    sayAloud(speechText(line));
  });

  watch(session.busy, (b, was) => {
    if (b) {
      // 刚发问：趁 AI 还在想，先把念的模型加载好（第一次念能快零点几秒到一两秒）
      if (radarConfig().readAloud)
        Host.sendEvent({ name: "CLIENT->MAIN::voice-warm", payload: {} });
      return;
    }
    if (!was) return;
    const last = session.turns.value.at(-1);
    if (
      session.error.value ||
      !last ||
      last.role !== "assistant" ||
      last.stopped ||
      !last.text.trim()
    )
      return;
    if (!radarConfig().readAloud) return;
    // 没有加粗的结论、或者结论在最后一行（写完才换不了行）：现在念
    const line = bubbleLine(last.text);
    if (readEarly?.turn === last.id && readEarly.line === line) return;
    sayAloud(speechText(line));
  });

  watch(session.error, (e) => {
    if (e) fishCue("oops");
  });

  // 盯货：来了值得看的就喊一声
  let seenId = Math.max(0, ...session.turns.value.map((t) => t.id));
  watch(
    () => session.turns.value.length,
    () => {
      const fresh = session.turns.value.filter((t) => t.id > seenId);
      if (!fresh.length) return;
      seenId = Math.max(seenId, ...fresh.map((t) => t.id));
      // 盯货来了好货（定时任务说的话带 note，不算）
      if (fresh.some((t) => t.watch && !t.note && t.cards?.length)) {
        fishCue("found", true);
      }
    },
  );

  // 犯困的时候嘟囔一句
  watch(mascot.mood, (m, old) => {
    if (m === "sleepy" && old !== "sleepy") fishCue("sleepy");
  });

  // 关掉语音输入：正在听的话直接停
  watch(
    () => radarConfig().talkKey,
    (k) => {
      if (!k) voice.cancel();
    },
  );

  // 打个招呼（浮窗刚启动）
  setTimeout(() => {
    fishCue("hello");
  }, 3000);
}
