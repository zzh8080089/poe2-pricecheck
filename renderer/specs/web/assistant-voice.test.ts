// 雷达版：大肥鱼迷你版和语音（气泡里的短对话、念之前的文字整理、说话键、设置升级、录音判断、切句尾）。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, type EffectScope } from "vue";
import { lineSeconds, useBubble } from "@/web/assistant/bubble";
import { createMascot, faceUrl, useBigFaces } from "@/web/assistant/mascot";
import { systemPrompt } from "@/web/assistant/persona";
import {
  intToChinese,
  numberToChinese,
  speechText,
} from "@/web/assistant/speech";
import {
  codeOfTalkKey,
  talkKeyFromCode,
  talkKeyFromMouse,
  talkKeyLabel,
} from "@/web/assistant/talk-key";
import {
  floatToPcm16Base64,
  loudness,
  pcm16Base64ToFloat,
  SpeechEnd,
  END_SILENCE_MS,
} from "@/web/assistant/voice";
import {
  RADAR_DEFAULTS,
  upgradeRadarConfig,
  withRadarDefaults,
} from "@/web/radar/defaults";
import {
  addPauses,
  asciiPunct,
  clauseBreaks,
  cleanHeard,
  findPauseSpots,
  tailCut,
  withTail,
} from "../../../main/src/radar/voice-worker";

let scope: EffectScope | null = null;
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  scope?.stop();
  scope = null;
  vi.useRealTimers();
});

describe("气泡里的短对话", () => {
  it("大肥鱼的新一句顶掉上一句；玩家的话留着，直到玩家说下一句", () => {
    const b = useBubble();
    b.dismiss();
    b.heard("这把弓值多少", 15);
    b.say("**挂六千神圣石左右**", 15);
    expect(b.lines.value.map((l) => [l.who, l.text])).toEqual([
      ["me", "这把弓值多少"],
      ["fish", "**挂六千神圣石左右**"],
    ]);
    b.say("再说一句", 15);
    expect(b.lines.value.map((l) => l.text)).toEqual([
      "这把弓值多少",
      "再说一句",
    ]);
    b.heard("汇率呢", 15);
    expect(b.lines.value.map((l) => l.text)).toEqual(["汇率呢"]);
    expect(b.message.value).toBeNull();
    b.dismiss();
  });

  it("过一会儿自己消失，长句多留一会儿；设成 0 就一直显示", () => {
    const b = useBubble();
    b.dismiss();
    b.say("短句", 8);
    vi.advanceTimersByTime(7900);
    expect(b.lines.value).toHaveLength(1);
    vi.advanceTimersByTime(200);
    expect(b.lines.value).toHaveLength(0);
    expect(lineSeconds("很".repeat(60), 8)).toBe(15);
    expect(lineSeconds("短", 0)).toBe(0);
    b.say("一直在", 0);
    vi.advanceTimersByTime(10 * 60_000);
    expect(b.lines.value).toHaveLength(1);
    b.dismiss();
  });
});

describe("念之前整理文字", () => {
  it("数字念成汉字", () => {
    expect(intToChinese(6000)).toBe("六千");
    expect(intToChinese(12000)).toBe("一万两千");
    expect(intToChinese(2004)).toBe("两千零四");
    expect(intToChinese(15)).toBe("十五");
    expect(intToChinese(115)).toBe("一百一十五");
    expect(intToChinese(20000)).toBe("两万");
    expect(intToChinese(10500)).toBe("一万零五百");
    expect(intToChinese(100000000)).toBe("一亿");
    expect(numberToChinese("1.5")).toBe("一点五");
    expect(numberToChinese("6,000")).toBe("六千");
  });

  it("去掉 Markdown 和表情，范围、百分比、量词前的 2 都念对", () => {
    expect(speechText("**先别卖，挂 6000 神圣石左右**")).toBe(
      "先别卖，挂六千神圣石左右",
    );
    expect(speechText("⏰ 去看拍卖")).toBe("去看拍卖");
    expect(speechText("🐟 6000-7000 崇高石，涨了 30%")).toBe(
      "六千到七千崇高石，涨了百分之三十",
    );
    expect(speechText("就剩 2 件了")).toBe("就剩两件了");
    expect(speechText("[雷达](https://x.test) 说 1.5 倍")).toBe(
      "雷达说一点五倍",
    );
  });
});

describe("回答的格式", () => {
  it("第一句结论会进气泡、被念出来；语音问的要更短", () => {
    const p = systemPrompt({ tone: "roast" });
    expect(p).toContain("还会念给玩家听");
    expect(p).toContain("（语音）");
    expect(systemPrompt({ tone: "plain" })).toContain("不超过 30 个字");
  });
});

describe("说话键", () => {
  it("网页的按键、鼠标侧键换成主程序认的键名，反过来也行", () => {
    expect(talkKeyFromCode("Backquote")).toBe("Backquote");
    expect(talkKeyFromCode("KeyV")).toBe("V");
    expect(talkKeyFromCode("Digit5")).toBe("5");
    expect(talkKeyFromCode("ControlRight")).toBe("CtrlRight");
    expect(talkKeyFromCode("F13")).toBe("F13");
    expect(talkKeyFromCode("Escape")).toBeNull();
    expect(talkKeyFromCode("Enter")).toBeNull();
    expect(talkKeyFromMouse(3)).toBe("Mouse4");
    expect(talkKeyFromMouse(4)).toBe("Mouse5");
    expect(talkKeyFromMouse(0)).toBeNull();
    expect(codeOfTalkKey("Backquote")).toBe("Backquote");
    expect(codeOfTalkKey("V")).toBe("KeyV");
    expect(codeOfTalkKey("CtrlRight")).toBe("ControlRight");
    expect(codeOfTalkKey("Mouse4")).toBeNull();
    expect(talkKeyLabel("Backquote")).toBe("`");
    expect(talkKeyLabel("Mouse4")).toBe("鼠标侧键（后退）");
    expect(talkKeyLabel(null)).toBe("不用");
  });
});

describe("设置升级", () => {
  it("没改过的旧默认值换成新的，改过的不动；只升级一次", () => {
    const old: Record<string, unknown> = {
      mascotSize: 80,
      bubbleSeconds: 0,
      assistantPinned: true,
    };
    expect(upgradeRadarConfig(old)).toBe(true);
    expect(old).toEqual({
      mascotSize: RADAR_DEFAULTS.mascotSize,
      bubbleSeconds: RADAR_DEFAULTS.bubbleSeconds,
      rev: 2,
    });
    expect(withRadarDefaults(old).gameView).toBe("mini");
    expect(upgradeRadarConfig(old)).toBe(false);
    const mine = { mascotSize: 112, bubbleSeconds: 60 };
    upgradeRadarConfig(mine);
    expect(mine).toMatchObject({ mascotSize: 112, bubbleSeconds: 60 });
    expect(upgradeRadarConfig(undefined)).toBe(false);
  });
});

describe("大肥鱼听你说话", () => {
  it("按着说话键时竖起耳朵（吃惊的脸），比开心、说话都优先", () => {
    scope = effectScope(true);
    scope.run(() => {
      const m = createMascot();
      m.show("happy", 5000);
      m.listen(true);
      expect(m.mood.value).toBe("alert");
      m.speak();
      expect(m.mood.value).toBe("alert");
      m.listen(false);
      // 开口说话时嘴型优先，说完（安静一会儿）再回到开心的表情
      expect(m.mood.value).toBe("talk");
      vi.advanceTimersByTime(400);
      expect(m.mood.value).toBe("happy");
    });
  });

  it("调大了用 512 像素的大图", () => {
    expect(useBigFaces(128)).toBe(false);
    expect(useBigFaces(128, 2.5)).toBe(true);
    expect(useBigFaces(300)).toBe(true);
    expect(faceUrl("calm", true)).toBe("/images/mascot/2x/calm.webp");
  });
});

describe("录音和放音", () => {
  it("声音转成 16 位交给主程序，转回来差不多一样", () => {
    const x = new Float32Array([0, 0.5, -0.5, 1, -1, 0.25]);
    const back = pcm16Base64ToFloat(floatToPcm16Base64(x));
    for (let i = 0; i < x.length; i++) expect(back[i]).toBeCloseTo(x[i], 3);
  });

  it("每 100 毫秒一个音量，给大肥鱼动嘴用", () => {
    const sr = 1000;
    const s = new Float32Array(300);
    s.fill(0.5, 100, 200);
    const env = loudness(s, sr, 100);
    expect(env).toHaveLength(3);
    expect(env[0]).toBe(0);
    expect(env[1]).toBeCloseTo(0.5);
  });

  it("只按一下时：开口以后安静够久才算说完；一直没开口不算说完", () => {
    const e = new SpeechEnd();
    const quiet = 0.001;
    const voice = 0.05;
    for (let i = 0; i < 10; i++) expect(e.push(quiet, 20)).toBe(false);
    for (let i = 0; i < 30; i++) expect(e.push(quiet, 20)).toBe(false);
    expect(e.started).toBe(false);
    for (let i = 0; i < 20; i++) expect(e.push(voice, 20)).toBe(false);
    expect(e.started).toBe(true);
    let done = false;
    let ms = 0;
    while (!done && ms < 5000) {
      done = e.push(quiet, 20);
      ms += 20;
    }
    expect(done).toBe(true);
    expect(ms).toBeGreaterThanOrEqual(END_SILENCE_MS);
    expect(ms).toBeLessThan(END_SILENCE_MS + 100);
  });
});

describe("语音进程", () => {
  it("SenseVoice 的标记去掉，只剩标点就当没听到", () => {
    expect(
      cleanHeard("<|zh|><|NEUTRAL|><|Speech|><|withitn|>这把弓值多少？"),
    ).toBe("这把弓值多少？");
    expect(cleanHeard("<|zh|>。")).toBe("");
  });

  it("要念的字后面接上「，好。」，中文标点换成英文标点，标点前后不留空格（多一个空格记号念得更糊）", () => {
    expect(withTail("先别卖，挂六千神圣石左右。", "，好。")).toBe(
      "先别卖,挂六千神圣石左右,好.",
    );
    expect(withTail("快去看看！", "，好。")).toBe("快去看看,好.");
    expect(asciiPunct("等等……你说什么？「真的」！")).toBe(
      "等等,你说什么?真的!",
    );
    // 英文单词之间的空格留着
    expect(asciiPunct("这个 key 不对，换一个")).toBe("这个 key 不对,换一个");
  });

  it("数出每个逗号前面有几个字：句末的标点不算，连着的标点只算一处", () => {
    expect(clauseBreaks("先别卖,再等两天,价格会回来")).toEqual({
      before: [3, 7],
      total: 12,
    });
    expect(clauseBreaks("快去看看")).toEqual({ before: [], total: 4 });
    expect(clauseBreaks("好的,")).toEqual({ before: [], total: 2 });
    expect(clauseBreaks("等等,,你说")).toEqual({ before: [2], total: 4 });
  });

  it("逗号处补停顿：补在逗号附近那段真的安静里，补到约 0.22 秒；没有够长的安静就不补", () => {
    const sr = 16000;
    const tone = (sec: number, amp: number) => {
      const n = Math.round(sec * sr);
      const a = new Float32Array(n);
      for (let i = 0; i < n; i++)
        a[i] = amp * Math.sin((2 * Math.PI * 220 * i) / sr);
      return a;
    };
    const join = (...parts: Float32Array[]) => {
      const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) {
        out.set(p, at);
        at += p.length;
      }
      return out;
    };
    const text = "先别卖,挂六千神圣石左右"; // 逗号在 12 个字里的第 3 个字后面
    // 0.5 秒（「先别卖」）+ 50 毫秒的安静 + 1.5 秒
    const speech = join(tone(0.5, 0.5), tone(0.05, 0), tone(1.5, 0.5));
    const spots = findPauseSpots(speech, sr, text);
    expect(spots).toHaveLength(1);
    expect(spots[0].frame * 0.01).toBeGreaterThan(0.49);
    expect(spots[0].frame * 0.01).toBeLessThan(0.56);
    const out = addPauses(speech, sr, text);
    expect((out.length - speech.length) / sr).toBeCloseTo(0.22 - 0.05, 1);
    // 补过以后，那里一共安静了约 0.22 秒
    let run = 0;
    let longest = 0;
    for (let i = 0; i < out.length; i++) {
      run = Math.abs(out[i]) < 1e-4 ? run + 1 : 0;
      longest = Math.max(longest, run);
    }
    expect(longest / sr).toBeGreaterThan(0.2);
    // 一口气没停、或者只停了 10 毫秒：不补
    expect(addPauses(tone(2, 0.5), sr, text)).toHaveLength(Math.round(2 * sr));
    const blip = join(tone(0.5, 0.5), tone(0.01, 0), tone(1.5, 0.5));
    expect(findPauseSpots(blip, sr, text)).toHaveLength(0);
    // 没有逗号：原样返回
    expect(addPauses(speech, sr, "先别卖挂六千神圣石左右")).toBe(speech);
  });

  it("在「好」前面的停顿处切掉；没有停顿就找低谷；都没有返回 -1", () => {
    const sr = 16000;
    const tone = (sec: number, amp: number) => {
      const n = Math.round(sec * sr);
      const a = new Float32Array(n);
      for (let i = 0; i < n; i++)
        a[i] = amp * Math.sin((2 * Math.PI * 220 * i) / sr);
      return a;
    };
    const join = (...parts: Float32Array[]) => {
      const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) {
        out.set(p, at);
        at += p.length;
      }
      return out;
    };
    // 1.5 秒的话 + 150 毫秒停顿 + 0.25 秒的「好」
    const clean = join(tone(1.5, 0.5), tone(0.15, 0), tone(0.25, 0.5));
    const cut = tailCut(clean, sr);
    expect(cut / sr).toBeGreaterThan(1.5);
    expect(cut / sr).toBeLessThan(1.66);
    // 停顿很短（30 毫秒）但很深：在低谷里切
    const dip = join(tone(1.5, 0.5), tone(0.03, 0.0005), tone(0.25, 0.5));
    const cut2 = tailCut(dip, sr);
    expect(cut2 / sr).toBeGreaterThan(1.49);
    expect(cut2 / sr).toBeLessThan(1.54);
    // 一口气没停：切不了
    expect(tailCut(tone(2, 0.5), sr)).toBe(-1);
  });
});
