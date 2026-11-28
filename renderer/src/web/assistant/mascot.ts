// 雷达版：「大肥鱼」的表情和动作。
// 图在 renderer/public/images/mascot/（12 张，Codex 画的，做法见 art/mascot/）。
// 平时一张图不动；眨眼、说话、有事的时候才换图，被点一下像皮球一样弹一下。
// Windows 上浮窗是 CPU 画的，画面每变一次整块浮窗都要重画，所以别让它一直动。
import { computed, shallowRef, watch, type Ref } from "vue";
import { createGlobalState } from "@vueuse/core";
import type { Turn } from "./session";

export const FACES = [
  "calm",
  "blink",
  "happy",
  "talk",
  "smug",
  "alert",
  "think",
  "sleepy",
  "sad",
  "dizzy",
  "squish",
  "sparkle",
] as const;
export type Face = (typeof FACES)[number];
/** 一阵子的心情（也同步给浏览器）。眨眼、被按扁是一闪而过的，不算。 */
export type Mood = Exclude<Face, "blink" | "squish">;

/** big = 用 512 像素高的那套（大肥鱼调大了、或者屏幕缩放比较大的时候），平时用 256 的 */
export function faceUrl(face: Face, big = false): string {
  return big ? `/images/mascot/2x/${face}.webp` : `/images/mascot/${face}.webp`;
}

/** 显示这么高（像素）时用哪套图：实际像素超过 280 就用大图 */
export function useBigFaces(size: number, dpr = 1): boolean {
  return size * dpr > 280;
}

/** 多久没动静就犯困 */
export const SLEEP_AFTER_MS = 10 * 60_000;
/** 两次眨眼之间隔多久（随机） */
const BLINK_EVERY_MS: [number, number] = [3000, 6500];
const BLINK_MS = 150;
/** 被点以后按扁多久（和弹跳的前半段差不多长） */
const SQUISH_MS = 380;
/** 3 秒里点 5 下就晕 */
const POKES_FOR_DIZZY = 5;
const POKE_WINDOW_MS = 3000;
const DIZZY_MS = 2500;
/** 说话时最快多久换一次嘴型；字停下来这么久就闭嘴 */
const MOUTH_MS = 200;
const MOUTH_REST_MS = 350;

/** 弹一下：boing 是被点的大弹跳，hop 是有事时的小跳 */
export interface Bounce {
  n: number;
  kind: "boing" | "hop";
}

type TimerKey =
  | "flash"
  | "dizzy"
  | "squish"
  | "blink"
  | "blinkEnd"
  | "sleep"
  | "mouth";

/** 新建一份大肥鱼的状态（测试用；程序里用 useMascot，全局只有一份）。 */
export function createMascot() {
  const busy = shallowRef(false);
  const talking = shallowRef(false);
  const mouthOpen = shallowRef(false);
  const flash = shallowRef<Mood | null>(null);
  const dizzy = shallowRef(false);
  const squished = shallowRef(false);
  const blinking = shallowRef(false);
  const sleepy = shallowRef(false);
  /** 正在听玩家说话（按着说话键） */
  const listening = shallowRef(false);
  const bounce = shallowRef<Bounce>({ n: 0, kind: "hop" });

  const timers = new Map<TimerKey, ReturnType<typeof setTimeout>>();
  function later(key: TimerKey, ms: number, fn: () => void) {
    cancel(key);
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        fn();
      }, ms),
    );
  }
  function cancel(key: TimerKey) {
    const t = timers.get(key);
    if (t) clearTimeout(t);
    timers.delete(key);
  }

  // 点太快晕了 > 在听玩家说话 > 正在说（出声或者出字）> 有事 > 正在查 > 犯困 > 平常
  const mood = computed<Mood>(() => {
    if (dizzy.value) return "dizzy";
    if (listening.value) return "alert";
    if (talking.value) return "talk";
    if (flash.value) return flash.value;
    if (busy.value) return "think";
    if (sleepy.value) return "sleepy";
    return "calm";
  });

  /** 现在显示哪一张 */
  const face = computed<Face>(() => {
    if (squished.value) return "squish";
    const m = mood.value;
    if (m === "talk") return mouthOpen.value ? "talk" : "calm";
    if (m === "calm" && blinking.value) return "blink";
    return m;
  });

  /** 有动静：醒过来，重新算「多久没动静就犯困」 */
  function wake() {
    sleepy.value = false;
    later("sleep", SLEEP_AFTER_MS, () => {
      sleepy.value = true;
    });
  }

  /** 摆一阵子表情 */
  function show(m: Mood, ms: number) {
    wake();
    flash.value = m;
    later("flash", ms, () => {
      flash.value = null;
    });
  }

  function jump(kind: Bounce["kind"]) {
    bounce.value = { n: bounce.value.n + 1, kind };
  }

  let pokes: number[] = [];
  /** 玩家点了它一下：弹一下、按扁一下；点太快会晕 */
  function poke() {
    wake();
    const t = Date.now();
    pokes = pokes.filter((p) => t - p < POKE_WINDOW_MS);
    pokes.push(t);
    jump("boing");
    squished.value = true;
    later("squish", SQUISH_MS, () => {
      squished.value = false;
    });
    if (pokes.length >= POKES_FOR_DIZZY) {
      pokes = [];
      dizzy.value = true;
      later("dizzy", DIZZY_MS, () => {
        dizzy.value = false;
      });
    } else if (!dizzy.value) {
      show("happy", 1500);
    }
  }

  function setBusy(b: boolean) {
    busy.value = b;
    wake();
  }

  let lastMouth = 0;
  /** 回答在一个字一个字地出来：动嘴；字停一会儿就闭嘴（比如在用工具查东西） */
  function speak() {
    if (!talking.value) {
      talking.value = true;
      wake();
    }
    const t = Date.now();
    if (t - lastMouth >= MOUTH_MS) {
      mouthOpen.value = !mouthOpen.value;
      lastMouth = t;
    }
    later("mouth", MOUTH_REST_MS, quiet);
  }

  function quiet() {
    cancel("mouth");
    talking.value = false;
    mouthOpen.value = false;
  }

  /** 开始 / 停止听玩家说话（竖起耳朵） */
  function listen(on: boolean) {
    listening.value = on;
    wake();
  }

  /** 在放声音：响的时候动嘴（大约每 100 毫秒报一次），不响就慢慢闭上 */
  function mouth(loud: boolean) {
    if (loud) speak();
  }

  // 有地方在显示它的时候才眨眼（MascotView 挂上 / 拿掉时调用）
  let views = 0;
  function scheduleBlink() {
    const [lo, hi] = BLINK_EVERY_MS;
    later("blink", lo + Math.random() * (hi - lo), () => {
      if (face.value === "calm") {
        blinking.value = true;
        later("blinkEnd", BLINK_MS, () => {
          blinking.value = false;
        });
      }
      scheduleBlink();
    });
  }
  function attach() {
    if (views++ === 0) {
      scheduleBlink();
      if (!timers.has("sleep")) wake();
    }
  }
  function detach() {
    views = Math.max(0, views - 1);
    if (views === 0) {
      cancel("blink");
      cancel("blinkEnd");
      blinking.value = false;
    }
  }

  return {
    face,
    mood,
    bounce,
    poke,
    show,
    jump,
    setBusy,
    speak,
    quiet,
    listen,
    mouth,
    wake,
    attach,
    detach,
  };
}

export const useMascot = createGlobalState(createMascot);

export type Mascot = ReturnType<typeof createMascot>;

interface AssistantState {
  busy: Ref<boolean>;
  error: Ref<string | null>;
  turns: Ref<Turn[]>;
}

/** 让大肥鱼跟着助手的情况换表情（assistant-host.ts 启动时调用一次）。 */
export function followAssistant(m: Mascot, s: AssistantState) {
  let seenId = Math.max(0, ...s.turns.value.map((t) => t.id));

  watch(s.busy, (b, was) => {
    m.setBusy(b);
    if (b || !was) return;
    // 刚说完：有吐槽（> 开头的那句）就坏笑，没有就开心，再小跳一下
    m.quiet();
    const last = s.turns.value.at(-1);
    if (
      s.error.value ||
      !last ||
      last.role !== "assistant" ||
      last.stopped ||
      !last.text.trim()
    )
      return;
    m.show(/^\s*>/m.test(last.text) ? "smug" : "happy", 5000);
    m.jump("hop");
  });

  watch(s.error, (e) => {
    if (e) m.show("sad", 6000);
  });

  // 回答的字在变多：动嘴
  watch(
    () => {
      const t = s.turns.value.at(-1);
      return t?.streaming ? t.text.length : -1;
    },
    (len, old) => {
      if (len > 0 && len !== old) m.speak();
    },
  );

  // 盯货汇报：有值得看的就星星眼、跳一下；只是报个情况就吃一惊
  watch(
    () => s.turns.value.length,
    () => {
      const fresh = s.turns.value.filter((t) => t.id > seenId);
      if (!fresh.length) return;
      seenId = Math.max(seenId, ...fresh.map((t) => t.id));
      const note = fresh.find((t) => t.watch);
      if (!note) return;
      if (note.cards?.length) {
        m.show("sparkle", 6000);
        m.jump("hop");
      } else {
        m.show("alert", 4000);
      }
    },
  );
}
