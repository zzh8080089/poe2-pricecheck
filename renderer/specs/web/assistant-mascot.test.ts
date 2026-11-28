// 雷达版：大肥鱼的表情和动作（mascot.ts）。全用假时钟，不显示图。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, ref, shallowRef, type EffectScope } from "vue";
import {
  createMascot,
  FACES,
  faceUrl,
  followAssistant,
  SLEEP_AFTER_MS,
  type Mascot,
} from "@/web/assistant/mascot";
import type { Turn } from "@/web/assistant/session";

// 程序里的 useMascot 是全局的一份：每个用例在自己的 effectScope 里新建一份
let scope: EffectScope;
function fresh(): Mascot {
  let m!: Mascot;
  scope = effectScope(true);
  scope.run(() => {
    m = createMascot();
  });
  return m;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  scope?.stop();
  vi.useRealTimers();
});

describe("大肥鱼", () => {
  it("12 张图都有对应的文件名", () => {
    expect(FACES).toHaveLength(12);
    expect(faceUrl("calm")).toBe("/images/mascot/calm.webp");
  });

  it("平时是平常的样子，隔几秒眨一下眼", () => {
    const m = fresh();
    m.attach();
    expect(m.face.value).toBe("calm");
    const seen = new Set<string>();
    for (let i = 0; i < 140; i++) {
      vi.advanceTimersByTime(50);
      seen.add(m.face.value);
    }
    expect(seen).toEqual(new Set(["calm", "blink"]));
    m.detach();
  });

  it("没人看着就不眨眼", () => {
    const m = fresh();
    m.attach();
    m.detach();
    for (let i = 0; i < 200; i++) {
      vi.advanceTimersByTime(50);
      expect(m.face.value).toBe("calm");
    }
  });

  it("点一下：按扁、弹起来，然后开心一会儿", () => {
    const m = fresh();
    const n = m.bounce.value.n;
    m.poke();
    expect(m.bounce.value).toEqual({ n: n + 1, kind: "boing" });
    expect(m.face.value).toBe("squish");
    vi.advanceTimersByTime(400);
    expect(m.face.value).toBe("happy");
    vi.advanceTimersByTime(1200);
    expect(m.face.value).toBe("calm");
  });

  it("3 秒里点 5 下就晕，过一会儿恢复", () => {
    const m = fresh();
    for (let i = 0; i < 5; i++) {
      m.poke();
      vi.advanceTimersByTime(400);
    }
    expect(m.mood.value).toBe("dizzy");
    vi.advanceTimersByTime(2500);
    expect(m.mood.value).toBe("calm");
  });

  it("点得慢就不会晕", () => {
    const m = fresh();
    for (let i = 0; i < 6; i++) {
      m.poke();
      vi.advanceTimersByTime(1000);
    }
    expect(m.mood.value).not.toBe("dizzy");
  });

  it("很久没动静就犯困，有动静就醒", () => {
    const m = fresh();
    m.wake();
    vi.advanceTimersByTime(SLEEP_AFTER_MS + 10);
    expect(m.mood.value).toBe("sleepy");
    m.poke();
    vi.advanceTimersByTime(3000);
    expect(m.mood.value).toBe("calm");
  });

  it("说话时动嘴，字停下来就闭嘴", () => {
    const m = fresh();
    const faces: string[] = [];
    for (let i = 0; i < 12; i++) {
      m.speak();
      faces.push(m.face.value);
      vi.advanceTimersByTime(60);
    }
    expect(faces).toContain("talk");
    expect(faces).toContain("calm");
    // 换嘴型最快 200 毫秒一次：12 次 × 60 毫秒里最多换 4 次
    const changes = faces.filter((f, i) => i > 0 && f !== faces[i - 1]).length;
    expect(changes).toBeLessThanOrEqual(4);
    expect(m.mood.value).toBe("talk");
    vi.advanceTimersByTime(400);
    expect(m.mood.value).toBe("calm");
  });
});

describe("大肥鱼跟着助手", () => {
  function setup() {
    const m = fresh();
    const s = {
      busy: shallowRef(false),
      error: shallowRef<string | null>(null),
      turns: ref<Turn[]>([]),
    };
    scope.run(() => followAssistant(m, s));
    return { m, s };
  }

  it("在查时思考，说话时动嘴，说完带吐槽就坏笑", async () => {
    const { m, s } = setup();
    s.turns.value.push({ id: 1, role: "user", text: "这把弓多少钱" });
    s.turns.value.push({ id: 2, role: "assistant", text: "", streaming: true });
    s.busy.value = true;
    await nextTick();
    expect(m.mood.value).toBe("think");

    s.turns.value[1].text += "大概 3 个神圣石。";
    await nextTick();
    expect(m.mood.value).toBe("talk");

    s.turns.value[1].text += "\n> 这弓配你刚刚好，都很普通。";
    s.turns.value[1].streaming = false;
    s.busy.value = false;
    const n = m.bounce.value.n;
    await nextTick();
    expect(m.mood.value).toBe("smug");
    expect(m.bounce.value).toEqual({ n: n + 1, kind: "hop" });
    vi.advanceTimersByTime(5100);
    expect(m.mood.value).toBe("calm");
  });

  it("说完没有吐槽就开心；停下了不换表情", async () => {
    const { m, s } = setup();
    s.turns.value.push({ id: 1, role: "assistant", text: "", streaming: true });
    s.busy.value = true;
    await nextTick();
    s.turns.value[0].text = "大概 3 个神圣石。";
    s.turns.value[0].streaming = false;
    s.busy.value = false;
    await nextTick();
    expect(m.mood.value).toBe("happy");

    vi.advanceTimersByTime(6000);
    s.turns.value.push({ id: 2, role: "assistant", text: "", streaming: true });
    s.busy.value = true;
    await nextTick();
    s.turns.value[1].stopped = true;
    s.turns.value[1].streaming = false;
    s.busy.value = false;
    await nextTick();
    expect(m.mood.value).toBe("calm");
  });

  it("出错了难过一会儿", async () => {
    const { m, s } = setup();
    s.error.value = "DeepSeek 没回话";
    await nextTick();
    expect(m.mood.value).toBe("sad");
    vi.advanceTimersByTime(6100);
    expect(m.mood.value).toBe("calm");
  });

  it("盯货来了好东西：星星眼、跳一下；只是报情况：吃一惊", async () => {
    const { m, s } = setup();
    const n = m.bounce.value.n;
    s.turns.value.push({
      id: 5,
      role: "assistant",
      text: "**盯货 · 弓：来了 1 件值得看的**",
      watch: true,
      cards: [{ kind: "watch" } as never],
    });
    await nextTick();
    expect(m.mood.value).toBe("sparkle");
    expect(m.bounce.value.n).toBe(n + 1);

    vi.advanceTimersByTime(6100);
    s.turns.value.push({
      id: 6,
      role: "assistant",
      text: "盯货：这一小时已经看了 40 次，先只记数。",
      watch: true,
    });
    await nextTick();
    expect(m.mood.value).toBe("alert");
  });

  it("旧的对话不会再触发一次", async () => {
    const m = fresh();
    const s = {
      busy: shallowRef(false),
      error: shallowRef<string | null>(null),
      turns: ref<Turn[]>([
        { id: 3, role: "assistant", text: "旧的", watch: true, cards: [] },
      ]),
    };
    scope.run(() => followAssistant(m, s));
    s.turns.value.push({ id: 4, role: "user", text: "你好" });
    await nextTick();
    expect(m.mood.value).toBe("calm");
  });
});
