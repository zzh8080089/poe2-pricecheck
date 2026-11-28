import type {
  BridgeStatus,
  ChatSnapshot,
  WatchHits,
  WatchStatusReport,
} from "./radar"; // 雷达版

export interface HostConfig {
  shortcuts: ShortcutAction[];
  restoreClipboard: boolean;
  clientLog: string | null;
  gameConfig: string | null;
  stashScroll: boolean;
  overlayKey: string;
  logKeys: boolean;
  windowTitle: string;
  language: string;
  readClientLog: boolean;
  libraryAlpha: boolean;
  libraryOutputPath: string | null;
  initialDelay: number;
  hideOverlayOnBlur: boolean;
  /** 雷达版：按住说话的键（uiohook 的键名，或者 Mouse4 / Mouse5）；null = 不用语音输入 */
  talkKey?: string | null;
}

export interface ShortcutAction {
  shortcut: string;
  keepModKeys?: true;
  action:
    | {
        type: "copy-item";
        focusOverlay?: boolean;
        target: string;
      }
    | {
        type: "ocr-text";
        target: "heist-gems";
      }
    | {
        type: "trigger-event";
        target: string;
      }
    | {
        type: "stash-search";
        text: string;
      }
    | {
        type: "toggle-overlay";
      }
    | {
        type: "paste-in-chat";
        text: string;
        send: boolean;
      }
    | {
        // 雷达版：和助手说话、截一张游戏画面交给助手、显示 / 隐藏助手窗口
        type: "assistant";
        target: "open" | "screenshot" | "visibility";
      }
    | {
        type: "test-only";
      };
}

export type UpdateInfo =
  | {
      state: "initial" | "checking-for-update";
    }
  | {
      state: "update-available";
      version: string;
      noDownloadReason: "not-supported" | "disabled-by-flag" | null;
    }
  | {
      state: "update-downloaded";
      version: string;
    }
  | {
      state: "update-not-available" | "error";
      checkedAt: number;
    };

export interface HostState {
  contents: string | null;
  version: string;
  updater: UpdateInfo;
}

export type IpcEvent =
  // events that have meaning only in Overlay mode:
  | IpcOverlayAttached
  | IpcFocusChange
  | IpcVisibility
  | IpcFocusGame
  | IpcOverlayRenderState
  | IpcHideExclusiveWidget
  | IpcTrackArea
  // events used by any type of Client:
  | IpcSaveConfig
  | IpcUpdaterState
  | IpcGameLog
  | IpcClientIsActive
  | IpcLogEntry
  | IpcHostConfig
  | IpcWidgetAction
  | IpcItemText
  | IpcOcrText
  | IpcConfigChanged
  | IpcUserAction
  | IpcWriteToFile
  | IpcReparseLog
  | IpcAssistantImage // 雷达版
  | IpcAssistantAsk // 雷达版
  | IpcAssistantReply // 雷达版
  | IpcAssistantState // 雷达版
  | IpcAssistantControl // 雷达版
  | IpcWatchHits // 雷达版
  | IpcWatchStatus // 雷达版
  | IpcVoiceKey // 雷达版
  | IpcVoiceAsk // 雷达版
  | IpcVoiceHeard // 雷达版
  | IpcVoiceSpeak // 雷达版
  | IpcVoiceAudio // 雷达版
  | IpcVoiceWarm // 雷达版
  | IpcAssistantLook // 雷达版
  | IpcAssistantLooked // 雷达版
  | IpcBridgeStatus // 雷达版
  | IpcBridgeStatusAsk; // 雷达版

export type IpcEventPayload<
  Name extends IpcEvent["name"],
  T extends IpcEvent = IpcEvent,
> = T extends { name: Name; payload: infer P } ? P : never;

type IpcOverlayAttached = Event<"MAIN->OVERLAY::overlay-attached">;

type IpcFocusChange = Event<
  "MAIN->OVERLAY::focus-change",
  {
    game: boolean;
    overlay: boolean;
    usingHotkey: boolean;
  }
>;

type IpcVisibility = Event<
  "MAIN->OVERLAY::visibility",
  {
    isVisible: boolean;
  }
>;

type IpcFocusGame = Event<"OVERLAY->MAIN::focus-game">;

type IpcOverlayRenderState = Event<
  "OVERLAY->MAIN::render-state",
  {
    shouldShow: boolean;
  }
>;

type IpcHideExclusiveWidget = Event<"MAIN->OVERLAY::hide-exclusive-widget">;

type IpcTrackArea = Event<
  "OVERLAY->MAIN::track-area",
  {
    holdKey: string;
    closeThreshold: number;
    from: { x: number; y: number };
    area: { x: number; y: number; width: number; height: number };
    dpr: number;
  }
>;

type IpcHostConfig = Event<"CLIENT->MAIN::update-host-config", HostConfig>;

type IpcClientIsActive = Event<
  "CLIENT->MAIN::used-recently",
  {
    isOverlay: boolean;
  }
>;

type IpcSaveConfig = Event<
  "CLIENT->MAIN::save-config",
  {
    contents: string;
    isTemporary: boolean;
  }
>;

type IpcConfigChanged = Event<
  "MAIN->CLIENT::config-changed",
  {
    contents: string;
  }
>;

type IpcLogEntry = Event<
  "MAIN->CLIENT::log-entry",
  {
    message: string;
  }
>;

type IpcWidgetAction = Event<
  "MAIN->CLIENT::widget-action",
  {
    target: string;
  }
>;

type IpcItemText = Event<
  "MAIN->CLIENT::item-text",
  {
    target: string;
    clipboard: string;
    item?: unknown;
    position: { x: number; y: number };
    focusOverlay: boolean;
  }
>;

type IpcOcrText = Event<
  "MAIN->CLIENT::ocr-text",
  {
    target: string;
    pressTime: number;
    ocrTime: number;
    paragraphs: string[];
  }
>;

type IpcGameLog = Event<
  "MAIN->CLIENT::game-log",
  {
    lines: string[];
  }
>;

type IpcReparseLog = Event<"CLIENT->MAIN::re-parse-log">;

// 雷达版：按截图快捷键后，主进程把截好的游戏画面（JPEG）交给助手；截不了就给原因
type IpcAssistantImage = Event<
  "MAIN->CLIENT::assistant-image",
  | {
      dataUrl: string;
      width: number;
      height: number;
    }
  | {
      error: string;
    }
>;

// 雷达版：浏览器里的市集插件通过本机连接（main/src/radar/bridge.ts）把挂单或一句话交给助手
export interface AssistantAsk {
  askId: string;
  /**
   * listing = 交易站上的一条挂单，page = 交易站这一页的结果，text = 只是一句话，
   * radar-item = 雷达网站上正在看的一件，radar-page = 雷达网站上正在看的这一页
   */
  kind: "listing" | "page" | "text" | "radar-item" | "radar-page";
  /** 显示在助手窗口里的标题，比如物品名 */
  title: string;
  /** 网页上的文字（玩家正在看的那几条） */
  text: string;
  /** 玩家的问题 */
  question: string;
}
type IpcAssistantAsk = Event<"MAIN->CLIENT::assistant-ask", AssistantAsk>;

// 雷达版：助手的回答（边说边更新），主进程转给市集插件
type IpcAssistantReply = Event<
  "CLIENT->MAIN::assistant-reply",
  {
    askId: string;
    text: string;
    done: boolean;
    error?: string;
  }
>;

// 雷达版：助手的对话有变化就把整段（显示用的样子）报给主进程，浏览器里的聊天窗口跟着更新
type IpcAssistantState = Event<"CLIENT->MAIN::assistant-state", ChatSnapshot>;

// 雷达版：在浏览器里点了「停止」
type IpcAssistantControl = Event<
  "MAIN->CLIENT::assistant-control",
  { action: "stop" }
>;

// 雷达版：浏览器里的实时搜索页面来了新货 / 正在盯哪些搜索
type IpcWatchHits = Event<"MAIN->CLIENT::watch-hits", WatchHits>;
type IpcWatchStatus = Event<"MAIN->CLIENT::watch-status", WatchStatusReport>;

// 雷达版：大肥鱼的语音（main/src/radar/voice.ts）。按住说话的键按下 / 松开（主程序在游戏或者浮窗在前面时才报）
type IpcVoiceKey = Event<"MAIN->CLIENT::voice-key", { down: boolean }>;
// 录好的一段话（16 kHz、单声道、16 位，base64）交给本机的语音识别；识别出来的字回给浮窗
type IpcVoiceAsk = Event<
  "CLIENT->MAIN::voice-asr",
  { id: number; pcm: string }
>;
type IpcVoiceHeard = Event<
  "MAIN->CLIENT::voice-asr",
  { id: number; text?: string; error?: string }
>;
// 要大肥鱼念的一句话；念好的声音（16 位，base64）回给浮窗播放
type IpcVoiceSpeak = Event<
  "CLIENT->MAIN::voice-tts",
  { id: number; text: string }
>;
type IpcVoiceAudio = Event<
  "MAIN->CLIENT::voice-tts",
  { id: number; pcm?: string; sampleRate?: number; error?: string }
>;
// 玩家刚发问：先把念的模型加载好（AI 还在想的时候），回答出来时就能马上念
type IpcVoiceWarm = Event<"CLIENT->MAIN::voice-warm", Record<string, never>>;

// 雷达版：大肥鱼自己要看一眼游戏画面（look_at_screen，玩家让它看的时候；或者定时任务「陪玩看屏幕」）：
// 截一次，把图回给浮窗。glance = 定时看的：只在游戏窗口在最前面时截，图小一点，带一个灰度缩略图（sig，判断画面变没变）
type IpcAssistantLook = Event<
  "CLIENT->MAIN::assistant-look",
  { id: number; glance?: boolean }
>;
type IpcAssistantLooked = Event<
  "MAIN->CLIENT::assistant-look",
  | { id: number; dataUrl: string; width: number; height: number; sig?: string }
  | { id: number; error: string }
>;

// 雷达版：市集插件连着没有（设置页上显示）。查价器的界面启动时问一次，之后主进程有变化就报
type IpcBridgeStatus = Event<"MAIN->CLIENT::bridge-status", BridgeStatus>;
type IpcBridgeStatusAsk = Event<"CLIENT->MAIN::bridge-status">;

type IpcUpdaterState = Event<"MAIN->CLIENT::updater-state", UpdateInfo>;

// Hotkeyable actions are defined in `ShortcutAction`.
// Actions below are triggered by user interaction with the UI.
type IpcUserAction = Event<
  "CLIENT->MAIN::user-action",
  | {
      action: "check-for-update" | "update-and-restart" | "quit";
    }
  | {
      action: "stash-search";
      text: string;
    }
>;

type IpcWriteToFile = Event<
  "CLIENT->MAIN::write-data",
  | {
      action: "log-item";
      text: string;
    }
  | {
      action: "session";
      start: boolean;
      name?: string;
      header?: string;
    }
  | {
      action: "client-log-event";
      data: ClientLogEvent;
      close: boolean;
    }
>;

export type ClientLogEvent =
  | GeneralLogEvent
  | LoadZoneEvent
  | LevelUpEvent
  | GameVersionEvent
  | AltTabEvent
  | NpcEvent
  | PlayerDeathEvent
  | PassiveTreeEvent
  | PermanentBonusEvent
  | SkillPointEvent
  | MapNavEvent
  | AfkEvent;

type BaseLogEvent = {
  ts: number;
  ms: number;
};

export type GeneralLogEvent = BaseLogEvent & {
  type: "log" | "game-start" | "login";
};

export type LoadZoneEvent = BaseLogEvent & {
  type: "load-zone";
  zone: string;
  areaLevel: number;
  seed: number;
};

export type LevelUpEvent = BaseLogEvent & {
  type: "level-up";
  charName: string;
  charClass: string;
  level: number;
};

export type GameVersionEvent = BaseLogEvent & {
  type: "game-version";
  version: string;
};

export type AltTabEvent = BaseLogEvent & {
  type: "alt-tab";
  gameFocused: boolean;
};

export type NpcEvent = BaseLogEvent & {
  type: "npc";
  npcName: string;
  message: string;
};

export type PlayerDeathEvent = BaseLogEvent & {
  type: "player-death";
  charName: string;
};

export type PassiveTreeEvent = BaseLogEvent & {
  type: "passive-tree";
  allocate: boolean;
  nodeId: string;
  nodeName: string;
};

export type PermanentBonusEvent = BaseLogEvent & {
  type: "permanent-bonus";
  permanentBonus: string;
  charName: string;
};

export type SkillPointEvent = BaseLogEvent & {
  type: "skill-point";
  points: number;
  pointType:
    | "passive"
    | "weapon-set"
    | "atlas"
    // all atlas sub trees
    | "map-boss"
    | "arbiter-boss"
    | "abyss"
    | "ritual"
    | "delirium"
    | "expedition"
    | "breach";
};

export type MapNavEvent = BaseLogEvent & {
  type: "map-nav";
  mapName: string;
};

export type AfkEvent = BaseLogEvent & {
  type: "afk";
  isAfk: boolean;
};

interface Event<TName extends string, TPayload = undefined> {
  name: TName;
  payload: TPayload;
}
