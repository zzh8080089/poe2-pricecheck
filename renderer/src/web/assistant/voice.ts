// 雷达版：大肥鱼的耳朵和嘴（只在游戏里的浮窗里用；浏览器里的插件只显示表情）。
// - 听：按住说话键录音，松开就发；只按一下也行，说完停一会儿自动发。录的声音交给主程序，
//   在这台电脑上用 SenseVoice 认成文字（main/src/radar/voice.ts），不上传。
// - 说：语音包里录好的短句（被点、盯到好货、出错……），和每次回答里最关键的那一句（现念）。
//   同一时间只放一句；新的重要的话会打断旧的，按说话键也会打断。
// 麦克风只在按键以后才打开，录完马上关掉。
import { shallowRef } from "vue";
import { createGlobalState } from "@vueuse/core";
import { Host } from "@/web/background/IPC";

/** 识别用的采样率（SenseVoice 要 16 kHz 单声道） */
export const MIC_RATE = 16000;
/** 按住超过这么久再松开 = 按住说话（松开就发）；更短 = 只按了一下（说完自动发） */
export const HOLD_MS = 400;
/** 只按了一下的时候：说完以后安静这么久就算说完了 */
export const END_SILENCE_MS = 900;
/** 只按了一下、一直没开口：这么久以后放弃 */
const NO_SPEECH_MS = 5000;
/** 一段话最长多久（只说短句） */
export const MAX_RECORD_MS = 15000;
/** 说得太短（误按）就不发 */
const MIN_RECORD_MS = 350;

export type EarState = "idle" | "opening" | "listening" | "hearing";

export interface VoiceHooks {
  /** 认出了一句话（空串 = 没听清） */
  onHeard(text: string): void;
  /** 出错了（麦克风打不开、语音包没装……），给玩家看的一句话 */
  onError(message: string): void;
  /** 开始 / 停止听（大肥鱼竖起耳朵） */
  onListen(on: boolean): void;
  /** 在放声音：大约每 100 毫秒报一次响不响（大肥鱼跟着动嘴） */
  onMouth(loud: boolean): void;
  /** 一句放完了 */
  onSpoken(): void;
}

// ------------------------------------------------------------------ 声音和数据的小工具

/** Float32 [-1, 1] → 16 位整数 → base64（交给主程序） */
export function floatToPcm16Base64(samples: Float32Array): string {
  const buf = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    buf[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  const bytes = new Uint8Array(buf.buffer);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/** base64 的 16 位声音 → Float32 */
export function pcm16Base64ToFloat(b64: string): Float32Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] / 0x8000;
  return out;
}

/** 每 stepMs 毫秒一个音量（0～1 的均方根），给大肥鱼动嘴用 */
export function loudness(
  samples: Float32Array,
  sampleRate: number,
  stepMs = 100,
): number[] {
  const n = Math.max(1, Math.round((sampleRate * stepMs) / 1000));
  const out: number[] = [];
  for (let i = 0; i < samples.length; i += n) {
    let sum = 0;
    const end = Math.min(samples.length, i + n);
    for (let j = i; j < end; j++) sum += samples[j] * samples[j];
    out.push(Math.sqrt(sum / Math.max(1, end - i)));
  }
  return out;
}

/**
 * 只按了一下时判断「说完了没有」：按 20 毫秒一帧的音量，先估计底噪，
 * 声音比底噪大很多就算开口了，开口以后安静 END_SILENCE_MS 就算说完。
 */
export class SpeechEnd {
  private floor = 0;
  private frames = 0;
  private voiced = 0;
  private quietMs = 0;
  started = false;

  /** 喂一帧的均方根音量，返回 true = 说完了 */
  push(rms: number, frameMs: number): boolean {
    this.frames++;
    // 刚开始的几帧当底噪（玩家按下键通常还没开口）
    if (this.frames <= 10) {
      this.floor = this.floor
        ? Math.min(this.floor, rms) * 0.5 + this.floor * 0.5
        : rms;
      return false;
    }
    const threshold = Math.max(this.floor * 3, 0.006);
    if (rms > threshold) {
      this.voiced++;
      this.quietMs = 0;
      if (this.voiced >= 3) this.started = true;
    } else {
      this.voiced = 0;
      if (this.started) this.quietMs += frameMs;
      // 底噪慢慢跟上（风扇、游戏声音）
      this.floor = this.floor * 0.98 + rms * 0.02;
    }
    return this.started && this.quietMs >= END_SILENCE_MS;
  }
}

// ------------------------------------------------------------------ 麦克风

interface Mic {
  stop(): Float32Array;
}

const WORKLET_URL = "/voice/recorder-worklet.js";

async function openMic(
  onFrame: (rms: number, ms: number) => void,
): Promise<Mic> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video: false,
  });
  const ctx = new AudioContext({ sampleRate: MIC_RATE });
  const chunks: Float32Array[] = [];
  const src = ctx.createMediaStreamSource(stream);
  // 不直接连到扬声器（不然会听到自己的声音）：接一个音量为 0 的节点，保证录音节点在跑
  const mute = ctx.createGain();
  mute.gain.value = 0;
  mute.connect(ctx.destination);
  let node: AudioNode;
  const take = (data: Float32Array) => {
    chunks.push(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    onFrame(Math.sqrt(sum / data.length), (data.length / MIC_RATE) * 1000);
  };
  try {
    await ctx.audioWorklet.addModule(WORKLET_URL);
    const w = new AudioWorkletNode(ctx, "radar-recorder");
    w.port.onmessage = (e: MessageEvent<Float32Array>) => take(e.data);
    node = w;
  } catch {
    // 老一点的环境没有 AudioWorklet：用旧的 ScriptProcessor（在页面线程里跑，几秒钟没关系）
    const sp = ctx.createScriptProcessor(1024, 1, 1);
    sp.onaudioprocess = (e) =>
      take(new Float32Array(e.inputBuffer.getChannelData(0)));
    node = sp;
  }
  src.connect(node);
  node.connect(mute);
  return {
    stop() {
      src.disconnect();
      node.disconnect();
      for (const t of stream.getTracks()) t.stop();
      ctx.close();
      const total = chunks.reduce((n, c) => n + c.length, 0);
      const out = new Float32Array(total);
      let at = 0;
      for (const c of chunks) {
        out.set(c, at);
        at += c.length;
      }
      return out;
    },
  };
}

/** 麦克风打不开的原因，说给玩家听 */
export function micErrorText(e: unknown): string {
  const name = (e as { name?: string })?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "麦克风被拦住了：在 Windows 设置 → 隐私和安全性 → 麦克风里，打开「让桌面应用访问麦克风」";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "没找到麦克风，插好耳麦再试";
  }
  if (name === "NotReadableError") {
    return "麦克风被别的程序占着，或者驱动有问题";
  }
  return `麦克风打不开：${(e as Error)?.message || name || "不知道为什么"}`;
}

// ------------------------------------------------------------------ 大肥鱼的耳朵和嘴

/** 语音包：每种场合几句录好的话（renderer/public/voice/fish/，不压缩的 WAV，做法见 art/voice/） */
export type Cue =
  | "hello"
  | "poke"
  | "dizzy"
  | "listen"
  | "notHeard"
  | "busy"
  | "think"
  | "found"
  | "oops"
  | "sleepy"
  | "shot"
  | "noKey";

interface CueManifest {
  /** 场合 → 文件名（不带扩展名） */
  cues: Partial<Record<Cue, string[]>>;
  /** 文件名 → 念的字 */
  text: Record<string, string>;
}

const CUE_BASE = "/voice/fish";

/** 主程序那边念一句最多等 60 秒（第一次要先加载模型）：这边多等一会儿，免得先放弃 */
const SAY_TIMEOUT_MS = 65_000;

/** 现念一句的结果：念好了（从发出去到开始出声用了多久）/ 念不出来（原因）/ 没念（空的，或者被打断了） */
export type SayResult =
  { ok: true; ms: number } | { ok: false; error: string } | null;

/** 没放语音包时主程序回的话（main/src/radar/voice.ts 的 VOICE_NOT_INSTALLED） */
export const VOICE_NOT_INSTALLED = "没装大肥鱼语音包";

export const useVoice = createGlobalState(() => {
  const ear = shallowRef<EarState>("idle");
  const speaking = shallowRef(false);
  let hooks: VoiceHooks | null = null;
  let volume = 0.8;

  function setHooks(h: VoiceHooks) {
    hooks = h;
  }
  function setVolume(v: number) {
    volume = Math.max(0, Math.min(1, v));
  }

  // ---------------- 听

  let mic: Mic | null = null;
  let pressedAt = 0;
  let mode: "hold" | "tap" = "hold";
  let end: SpeechEnd | null = null;
  let recordStart = 0;
  let maxTimer: ReturnType<typeof setTimeout> | null = null;
  let session = 0;

  function clearMax() {
    if (maxTimer) clearTimeout(maxTimer);
    maxTimer = null;
  }

  /** 主程序报：说话键按下 / 松开 */
  function key(down: boolean) {
    if (down) {
      // 正在听的时候又按了一下（只按一下的方式）：当成说完了
      if (ear.value === "listening" && mode === "tap") {
        finish(true);
        return;
      }
      if (ear.value !== "idle") return;
      pressedAt = Date.now();
      mode = "hold";
      start();
    } else {
      if (ear.value === "idle" || ear.value === "hearing") return;
      // 麦克风还没打开就松手了：按「只按了一下」处理，说完自动发
      if (ear.value === "opening") {
        mode = "tap";
        return;
      }
      if (Date.now() - pressedAt >= HOLD_MS) {
        finish(true);
      } else {
        // 只按了一下：接着听，说完自动发
        mode = "tap";
      }
    }
  }

  async function start() {
    const my = ++session;
    stopSpeaking();
    ear.value = "opening";
    end = new SpeechEnd();
    try {
      const m = await openMic((rms, ms) => {
        if (my !== session || ear.value !== "listening") return;
        const done = end!.push(rms, ms);
        const elapsed = Date.now() - recordStart;
        if (mode !== "tap") return;
        if (done) finish(true);
        else if (!end!.started && elapsed > NO_SPEECH_MS) finish(true, true);
      });
      if (my !== session) {
        m.stop();
        return;
      }
      mic = m;
      recordStart = Date.now();
      ear.value = "listening";
      hooks?.onListen(true);
      clearMax();
      maxTimer = setTimeout(() => {
        if (my === session && ear.value === "listening") finish(true);
      }, MAX_RECORD_MS);
    } catch (e) {
      if (my !== session) return;
      ear.value = "idle";
      hooks?.onError(micErrorText(e));
    }
  }

  /** 停止录音。send = 交给识别；silent = 一直没开口（不用识别，直接当没听清） */
  function finish(send: boolean, silent = false) {
    clearMax();
    const m = mic;
    mic = null;
    hooks?.onListen(false);
    if (!m) {
      ear.value = "idle";
      return;
    }
    const samples = m.stop();
    const ms = (samples.length / MIC_RATE) * 1000;
    if (!send || silent || ms < MIN_RECORD_MS) {
      ear.value = "idle";
      if (send) hooks?.onHeard("");
      return;
    }
    ear.value = "hearing";
    const my = session;
    recognize(samples).then(
      (text) => {
        if (my !== session) return;
        ear.value = "idle";
        hooks?.onHeard(text);
      },
      (e: Error) => {
        if (my !== session) return;
        ear.value = "idle";
        hooks?.onError(e.message);
      },
    );
  }

  /** 按了别的东西（比如关掉语音输入）：不发，直接停 */
  function cancel() {
    session++;
    clearMax();
    mic?.stop();
    mic = null;
    if (ear.value !== "idle") hooks?.onListen(false);
    ear.value = "idle";
  }

  // ---------------- 和主程序来回（按编号对上回复）

  let nextId = 1;
  const waiting = new Map<
    number,
    (r: {
      text?: string;
      pcm?: string;
      sampleRate?: number;
      error?: string;
    }) => void
  >();
  Host.onEvent("MAIN->CLIENT::voice-asr", (e) => {
    waiting.get(e.id)?.(e);
    waiting.delete(e.id);
  });
  Host.onEvent("MAIN->CLIENT::voice-tts", (e) => {
    waiting.get(e.id)?.(e);
    waiting.delete(e.id);
  });

  function ask<T>(
    send: (id: number) => void,
    timeoutMs: number,
    pick: (r: {
      text?: string;
      pcm?: string;
      sampleRate?: number;
      error?: string;
    }) => T,
  ): Promise<T> {
    const id = nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error("语音那边太久没回话"));
      }, timeoutMs);
      waiting.set(id, (r) => {
        clearTimeout(timer);
        if (r.error) reject(new Error(r.error));
        else resolve(pick(r));
      });
      send(id);
    });
  }

  function recognize(samples: Float32Array): Promise<string> {
    const pcm = floatToPcm16Base64(samples);
    return ask(
      (id) =>
        Host.sendEvent({
          name: "CLIENT->MAIN::voice-asr",
          payload: { id, pcm },
        }),
      20000,
      (r) => (r.text ?? "").trim(),
    );
  }

  // ---------------- 说

  let out: AudioContext | null = null;
  let playing: {
    src: AudioBufferSourceNode;
    timer: ReturnType<typeof setInterval>;
    important: boolean;
  } | null = null;
  let speakGen = 0;

  function context(): AudioContext {
    if (!out || out.state === "closed") out = new AudioContext();
    if (out.state === "suspended") out.resume();
    return out;
  }

  function stopSpeaking() {
    speakGen++;
    if (playing) {
      clearInterval(playing.timer);
      try {
        playing.src.stop();
      } catch {
        // 已经停了
      }
      playing = null;
      speaking.value = false;
      hooks?.onMouth(false);
    }
  }

  /** 放一段声音。important = 回答的关键句（打断正在放的语音包短句；短句不打断它） */
  function play(buffer: AudioBuffer, important: boolean): Promise<void> {
    if (playing && playing.important && !important) return Promise.resolve();
    stopSpeaking();
    const ctx = context();
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = volume;
    src.connect(gain).connect(ctx.destination);
    const env = loudness(buffer.getChannelData(0), buffer.sampleRate, 100);
    const peak = Math.max(...env, 1e-6);
    const t0 = ctx.currentTime;
    speaking.value = true;
    return new Promise((resolve) => {
      const timer = setInterval(() => {
        const i = Math.floor((ctx.currentTime - t0) * 10);
        hooks?.onMouth((env[i] ?? 0) > peak * 0.25);
      }, 100);
      playing = { src, timer, important };
      src.onended = () => {
        if (playing?.src !== src) return resolve();
        clearInterval(timer);
        playing = null;
        speaking.value = false;
        hooks?.onMouth(false);
        hooks?.onSpoken();
        resolve();
      };
      src.start();
    });
  }

  // 语音包
  let manifest: Promise<CueManifest | null> | null = null;
  const clips = new Map<string, Promise<AudioBuffer | null>>();
  const lastCue = new Map<Cue, string>();
  let lastCueAt = 0;

  function loadManifest(): Promise<CueManifest | null> {
    manifest ??= fetch(`${CUE_BASE}/lines.json`)
      .then((r) => (r.ok ? (r.json() as Promise<CueManifest>) : null))
      .catch(() => null);
    return manifest;
  }

  function loadClip(name: string): Promise<AudioBuffer | null> {
    let p = clips.get(name);
    if (!p) {
      p = fetch(`${CUE_BASE}/${name}.wav`)
        .then((r) =>
          r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status))),
        )
        .then((b) => context().decodeAudioData(b))
        .catch(() => null);
      clips.set(name, p);
    }
    return p;
  }

  /**
   * 说一句语音包里的话。同一种场合不连着说同一句；两句之间至少隔一会儿（被点、没听清这种直接回应的除外）。
   * 返回说的字（没说就是 null），可以一起显示在气泡里。
   */
  async function cue(
    c: Cue,
    opts: { force?: boolean } = {},
  ): Promise<string | null> {
    const now = Date.now();
    if (!opts.force && now - lastCueAt < 4000) return null;
    if (ear.value !== "idle") return null;
    const m = await loadManifest();
    const names = m?.cues[c];
    if (!m || !names?.length) return null;
    const pool =
      names.length > 1 ? names.filter((n) => n !== lastCue.get(c)) : names;
    const name = pool[Math.floor(Math.random() * pool.length)];
    lastCue.set(c, name);
    lastCueAt = now;
    const gen = speakGen;
    const buf = await loadClip(name);
    if (!buf || gen !== speakGen || ear.value !== "idle") return null;
    play(buf, false);
    return m.text[name] ?? null;
  }

  /** 声音放不放得出来：AudioContext 要是 running（被系统或者自动播放的规矩挡住时是 suspended） */
  async function canPlay(ctx: AudioContext): Promise<boolean> {
    if (ctx.state === "running") return true;
    await Promise.race([
      ctx.resume().catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 1000)),
    ]);
    return (ctx.state as AudioContextState) === "running";
  }

  /**
   * 现念一句（回答里最关键的那一句），念完才返回。不报错：念不出来就返回原因，
   * 要不要告诉玩家由调用的地方决定（免安装版没放语音包的，不用每次都提醒）。
   */
  async function say(text: string): Promise<SayResult> {
    const t = text.trim();
    if (!t) return null;
    const gen = ++speakGen;
    const t0 = Date.now();
    let r: { pcm: string; sampleRate: number };
    try {
      r = await ask(
        (id) =>
          Host.sendEvent({
            name: "CLIENT->MAIN::voice-tts",
            payload: { id, text: t },
          }),
        SAY_TIMEOUT_MS,
        (x) => ({ pcm: x.pcm ?? "", sampleRate: x.sampleRate ?? 24000 }),
      );
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    if (!r.pcm) return { ok: false, error: "念出来的声音是空的" };
    // 念好之前玩家又按了说话键、或者有新的话要说：这句就不放了
    if (gen !== speakGen || ear.value !== "idle") return null;
    const ms = Date.now() - t0;
    try {
      const ctx = context();
      if (!(await canPlay(ctx)))
        return {
          ok: false,
          error: `念好了，但是放不出声音（声音输出是 ${ctx.state} 状态）`,
        };
      const samples = pcm16Base64ToFloat(r.pcm);
      const buf = ctx.createBuffer(1, samples.length, r.sampleRate);
      buf.copyToChannel(samples, 0);
      await play(buf, true);
    } catch (e) {
      return {
        ok: false,
        error: `念好了，但是放不出声音：${(e as Error).message}`,
      };
    }
    return { ok: true, ms };
  }

  return {
    ear,
    speaking,
    setHooks,
    setVolume,
    key,
    cancel,
    cue,
    say,
    stopSpeaking,
  };
});
