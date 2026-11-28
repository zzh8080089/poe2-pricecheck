// 雷达版：大肥鱼的语音进程（Electron utilityProcess，见 voice.ts）。
// 在这台电脑上跑 sherpa-onnx：SenseVoice 把录音认成文字，ZipVoice 照着大肥鱼的参考音念一句话。
// 不联网。模型用到才加载；主程序那边空闲一会儿就把整个进程关掉，内存全部还回去。
//
// 模型和 sherpa-onnx 的文件不打进 main.js：路径由主程序传进来（环境变量），这里运行时再 require。
import fs from "node:fs";
import path from "node:path";
import { evenLoudness, steadyPitch } from "./voice-dsp";

export {
  evenLoudness,
  medianPitch,
  pitchTrack,
  steadyPitch,
} from "./voice-dsp";

interface VoicePack {
  asr: {
    model: string;
    tokens: string;
    language?: string;
  };
  tts: {
    encoder: string;
    decoder: string;
    vocoder: string;
    tokens: string;
    lexicon: string;
    /** 大肥鱼的参考音（几秒），念的字在 promptText */
    prompt: string;
    promptText: string;
    numSteps?: number;
    speed?: number;
    /** 句末多加的字（「，好。」），念完从它前面的停顿处切掉，防止最后一个字被吞 */
    tail?: string;
    /** 大肥鱼的平均音高（Hz）：念出来偏得太多就拉回来（voice-dsp.ts） */
    pitchHz?: number;
  };
}

type Request =
  | { type: "asr"; id: number; pcm: string }
  | { type: "tts"; id: number; text: string }
  /** 先把念的模型加载好（玩家刚发问，AI 还在想） */
  | { type: "warm"; id: number };

type Reply =
  | { id: number; text: string }
  | { id: number; pcm: string; sampleRate: number }
  | { id: number; error: string };

const SHERPA_DIR = process.env.RADAR_SHERPA_DIR ?? "";
const VOICE_DIR = process.env.RADAR_VOICE_DIR ?? "";
const THREADS = Number(process.env.RADAR_VOICE_THREADS || 2);

// utilityProcess 里的 process.parentPort（Electron 加的）
const port = (
  process as unknown as {
    parentPort?: {
      on: (ev: "message", fn: (e: { data: Request }) => void) => void;
      postMessage: (m: unknown) => void;
    };
  }
).parentPort;

/** 写一行到查价器设置的「調試」里（玩家说念不出来时，看这里知道卡在哪一步） */
function log(text: string) {
  port?.postMessage({ log: text });
}

/**
 * sherpa-onnx 默认把念好的声音直接放在它自己的内存里交给 JS（外部缓冲区，省一次复制）。
 * Electron 不允许这样（V8 内存隔离：报 External buffers are not allowed），在查价器里一念就出错，听写不受影响。
 * 所以凡是从 sherpa-onnx 拿回声音的地方都要关掉：读参考音、念一句。在普通 Node 里测不出这个问题。
 */
const EXTERNAL_BUFFER = false;

const secs = (ms: number) => (ms / 1000).toFixed(1);
const messageOf = (e: unknown) =>
  ((e as Error)?.message ?? String(e)).slice(0, 300);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sherpa = any;
let sherpa: Sherpa | null = null;
let pack: VoicePack | null = null;

function load(): { sherpa: Sherpa; pack: VoicePack } {
  if (!sherpa) {
    // 运行时 require：esbuild 不打包这个路径
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    sherpa = require(path.join(SHERPA_DIR, "sherpa-onnx-node"));
  }
  if (!pack) {
    pack = JSON.parse(
      fs.readFileSync(path.join(VOICE_DIR, "voice.json"), "utf8"),
    ) as VoicePack;
  }
  return { sherpa, pack };
}

const file = (p: string) => path.join(VOICE_DIR, p);

// ------------------------------------------------------------------ 听写

let recognizer: Promise<Sherpa> | null = null;

async function getRecognizer(): Promise<Sherpa> {
  if (!recognizer) {
    const t0 = Date.now();
    const { sherpa, pack } = load();
    recognizer = sherpa.OfflineRecognizer.createAsync({
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: {
        senseVoice: {
          model: file(pack.asr.model),
          language: pack.asr.language ?? "zh",
          useInverseTextNormalization: 1,
        },
        tokens: file(pack.asr.tokens),
        numThreads: THREADS,
        provider: "cpu",
        debug: 0,
      },
    });
    recognizer!.then(
      () => {
        log(`听写的模型加载好了：${secs(Date.now() - t0)} 秒`);
      },
      (e: unknown) => {
        recognizer = null;
        log(`听写的模型加载失败：${messageOf(e)}`);
      },
    );
  }
  return await recognizer!;
}

function pcmToFloat(b64: string): Float32Array {
  const buf = Buffer.from(b64, "base64");
  const n = buf.length >> 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = buf.readInt16LE(i * 2) / 0x8000;
  return out;
}

/** SenseVoice 会在文字前后加 <|zh|><|NEUTRAL|> 这种标记，去掉；只剩标点也算没听到。 */
export function cleanHeard(text: string): string {
  const t = text
    .replace(/<\|[^|]*\|>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return /[\p{L}\p{N}]/u.test(t) ? t : "";
}

async function recognize(pcm: string): Promise<string> {
  const rec = await getRecognizer();
  const stream = rec.createStream();
  stream.acceptWaveform({ samples: pcmToFloat(pcm), sampleRate: 16000 });
  await rec.decodeAsync(stream);
  return cleanHeard(rec.getResult(stream).text ?? "");
}

// ------------------------------------------------------------------ 念

let tts: Promise<Sherpa> | null = null;
let prompt: { samples: Float32Array; sampleRate: number } | null = null;

async function getTts(): Promise<Sherpa> {
  if (!tts) {
    const t0 = Date.now();
    const { sherpa, pack } = load();
    prompt = sherpa.readWave(file(pack.tts.prompt), EXTERNAL_BUFFER);
    tts = sherpa.OfflineTts.createAsync({
      model: {
        zipvoice: {
          tokens: file(pack.tts.tokens),
          encoder: file(pack.tts.encoder),
          decoder: file(pack.tts.decoder),
          vocoder: file(pack.tts.vocoder),
          lexicon: file(pack.tts.lexicon),
        },
        numThreads: THREADS,
        provider: "cpu",
        debug: 0,
      },
      maxNumSentences: 1,
    });
    tts!.then(
      () => {
        log(`念的模型加载好了：${secs(Date.now() - t0)} 秒`);
      },
      (e: unknown) => {
        tts = null;
        log(`念的模型加载失败：${messageOf(e)}`);
      },
    );
  }
  return await tts!;
}

/** 句尾多念的「好」最长多久：再长就可能连着前面的字，宁可不切 */
const MAX_TAIL_SEC = 0.45;

/**
 * 句末多加了「，好」：从最后有声的地方往回走过「好」这个字，在它前面的停顿处切。
 * 先找一段像样的安静（≥ 60 毫秒），找不到就找最深的低谷。都找不到返回 -1。
 * 和 art/voice/ 里离线测过的办法一样（36 条里 32 条切得干净）。
 */
export function tailCut(samples: Float32Array, sampleRate: number): number {
  const hop = Math.round(sampleRate * 0.01);
  const n = Math.floor(samples.length / hop);
  if (n < 20) return -1;
  const db = new Float32Array(n);
  let top = -200;
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = i * hop; j < (i + 1) * hop; j++)
      sum += samples[j] * samples[j];
    db[i] = 10 * Math.log10(sum / hop + 1e-18);
    if (db[i] > top) top = db[i];
  }
  let end = n - 1;
  while (end > 0 && db[end] <= top - 35) end--;
  if (end < 10) return -1;

  // 办法一：最后一段声音（「好」，≤ 0.7 秒）前面至少 60 毫秒的安静
  {
    let i = end;
    while (i > 0 && db[i] > top - 35) i--;
    const tailStart = i + 1;
    const gapEnd = i;
    while (i > 0 && db[i] <= top - 35) i--;
    const gap = (gapEnd - i) * 0.01;
    if (gap >= 0.06 && (end - tailStart) * 0.01 <= MAX_TAIL_SEC) {
      return Math.round(
        ((i + 1) * 0.01 + Math.min(0.08, gap / 2)) * sampleRate,
      );
    }
  }
  // 办法二：「好」（0.08～0.6 秒）前面的低谷，在最低处切
  {
    let i = end;
    while (i > 0 && db[i] > top - 30) i--;
    const hao = (end - i) * 0.01;
    if (hao >= 0.08 && hao <= MAX_TAIL_SEC) {
      let j = i;
      while (j > 0 && db[j] <= top - 30) j--;
      if ((i - j) * 0.01 >= 0.02) {
        let valley = j + 1;
        for (let k = j + 1; k <= i; k++) if (db[k] < db[valley]) valley = k;
        return Math.round((valley + 1) * 0.01 * sampleRate);
      }
    }
  }
  return -1;
}

/** 句末淡出 30 毫秒，免得「啪」一声 */
function fadeOut(samples: Float32Array, sampleRate: number): Float32Array {
  const f = Math.min(samples.length, Math.round(sampleRate * 0.03));
  for (let i = 0; i < f; i++) samples[samples.length - f + i] *= 1 - i / f;
  return samples;
}

/**
 * 中文标点换成 ZipVoice 认识的英文标点；顿号、分号、省略号、破折号都当逗号。
 * 标点前后不留空格：中文句子里逗号后面多一个空格，就多一个「空格」记号（只在中英混排里才有），
 * 实测 20 句各念 4 遍，带空格的拼音念错多约三成，句尾的「好」也更容易切不掉。
 */
export function asciiPunct(text: string): string {
  return text
    .replace(/……|…|——|—/g, ",")
    .replace(/[，、；]/g, ",")
    .replace(/。/g, ".")
    .replace(/！/g, "!")
    .replace(/？/g, "?")
    .replace(/：/g, ":")
    .replace(/[“”「」『』《》（）()]/g, "")
    .replace(/\s*([,.!?:;])\s*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** 逗号处补到多长的停顿（秒）：参考音里大肥鱼在逗号处停了 0.43 秒，补短一点，听着利落 */
export const COMMA_PAUSE_SEC = 0.22;
/** 逗号附近至少要有几帧（每帧 10 毫秒）真的安静才补：只有一点点低谷的，实测容易补歪 */
const MIN_QUIET_FRAMES = 3;

/** 一句话里每个逗号前面有几个字（只数念出声的：汉字、字母、数字），和一共几个字。句末的标点不算。 */
export function clauseBreaks(text: string): {
  before: number[];
  total: number;
} {
  const chars = [...text];
  const spoken = (c: string) => /[\p{L}\p{N}]/u.test(c);
  const before: number[] = [];
  let count = 0;
  chars.forEach((c, i) => {
    if (spoken(c)) count++;
    else if (/[,;:，、；：]/.test(c) && count > 0) {
      const more = chars.slice(i + 1).some(spoken);
      if (more && before.at(-1) !== count) before.push(count);
    }
  });
  return { before, total: count };
}

/**
 * 在一句念好的话里找每个逗号的位置（第几个 10 毫秒的帧，和那里已经有多长的安静）。
 * ZipVoice 按字数给整句分时长，逗号只占一个记号，几乎不停（实测中间最长的停顿平均 0.08 秒），前后两段粘在一起，
 * 后面的字听着被挤糊。所以按字数估出逗号大概在哪，在附近（前后各 15%）找最长的一段安静（至少 30 毫秒）；
 * 没有就不补（宁可不停，也不能把一个字从中间劈开）。实测 60 遍 63 个逗号：补了 61 个，59 个正好在逗号上。
 */
export function findPauseSpots(
  samples: Float32Array,
  sampleRate: number,
  text: string,
): Array<{ frame: number; quietFrames: number }> {
  const { before, total } = clauseBreaks(text);
  const hop = Math.round(sampleRate * 0.01);
  const n = Math.floor(samples.length / hop);
  if (!before.length || total < 2 || n < 30) return [];
  const db = new Float32Array(n);
  let top = -200;
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = i * hop; j < (i + 1) * hop; j++)
      sum += samples[j] * samples[j];
    db[i] = 10 * Math.log10(sum / hop + 1e-18);
    if (db[i] > top) top = db[i];
  }
  let first = 0;
  while (first < n && db[first] <= top - 35) first++;
  let last = n - 1;
  while (last > first && db[last] <= top - 35) last--;
  const span = last - first + 1;
  if (span < 30) return [];
  const quiet = (i: number) => db[i] <= top - 30;
  const spots: Array<{ frame: number; quietFrames: number }> = [];
  let from = first + 5;
  for (const k of before) {
    const expect = first + Math.round((span * k) / total);
    const radius = Math.max(10, Math.round(span * 0.15));
    const lo = Math.max(from, expect - radius);
    const hi = Math.min(last - 5, expect + radius);
    if (lo >= hi) continue;
    // 最长的一段安静（一样长就挑离估计位置近的）
    let best: { frame: number; quietFrames: number } | null = null;
    for (let i = lo; i <= hi; i++) {
      if (!quiet(i) || (i > lo && quiet(i - 1))) continue;
      let j = i;
      while (j + 1 <= hi && quiet(j + 1)) j++;
      const len = j - i + 1;
      const mid = Math.round((i + j) / 2);
      if (
        len >= MIN_QUIET_FRAMES &&
        (!best ||
          len > best.quietFrames ||
          (len === best.quietFrames &&
            Math.abs(mid - expect) < Math.abs(best.frame - expect)))
      )
        best = { frame: mid, quietFrames: len };
    }
    if (!best) continue;
    spots.push(best);
    from = best.frame + 5;
  }
  return spots;
}

/** 在找到的逗号位置补上静音，补到一共约 pauseSec 秒；接缝处各淡入淡出 5 毫秒，免得「咔」一声 */
export function addPauses(
  samples: Float32Array,
  sampleRate: number,
  text: string,
  pauseSec = COMMA_PAUSE_SEC,
): Float32Array {
  const hop = Math.round(sampleRate * 0.01);
  const inserts = findPauseSpots(samples, sampleRate, text)
    .map((s) => ({
      at: s.frame * hop + Math.round(hop / 2),
      len: Math.round((pauseSec - s.quietFrames * 0.01) * sampleRate),
    }))
    .filter((x) => x.len > hop);
  if (!inserts.length) return samples;
  const out = new Float32Array(
    samples.length + inserts.reduce((n, x) => n + x.len, 0),
  );
  const fade = Math.round(sampleRate * 0.005);
  let src = 0;
  let dst = 0;
  for (const x of inserts) {
    const piece = samples.slice(src, x.at);
    for (let i = 0; i < Math.min(fade, piece.length); i++)
      piece[piece.length - 1 - i] *= i / fade;
    if (src > 0)
      for (let i = 0; i < Math.min(fade, piece.length); i++)
        piece[i] *= i / fade;
    out.set(piece, dst);
    dst += piece.length + x.len;
    src = x.at;
  }
  const rest = samples.slice(src);
  for (let i = 0; i < Math.min(fade, rest.length); i++) rest[i] *= i / fade;
  out.set(rest, dst);
  return out;
}

/** 要念的字后面接上「，好。」（原来句末的标点换成逗号），中文标点换成英文的 */
export function withTail(text: string, tail: string): string {
  const t = text.trim().replace(/[。！？!?.，,、；;：:…~～\s]+$/u, "");
  return asciiPunct(t + tail);
}

async function speak(
  text: string,
): Promise<{ pcm: string; sampleRate: number }> {
  const engine = await getTts();
  const { pack } = load();
  const tail = pack.tts.tail ?? "";
  let best: { samples: Float32Array; sampleRate: number } | null = null;
  // 切不干净就再念一遍；还不行就原样（宁可多一个「好」，不切掉真正的字）
  for (let attempt = 0; attempt < 2 && !best; attempt++) {
    const r = await engine.generateAsync({
      text: tail ? withTail(text, tail) : text,
      enableExternalBuffer: EXTERNAL_BUFFER,
      generationConfig: {
        referenceAudio: prompt!.samples,
        referenceSampleRate: prompt!.sampleRate,
        referenceText: pack.tts.promptText,
        numSteps: pack.tts.numSteps ?? 4,
        speed: pack.tts.speed ?? 1.0,
      },
    });
    const samples = r.samples as Float32Array;
    if (!tail) {
      best = { samples, sampleRate: r.sampleRate };
      break;
    }
    const cut = tailCut(samples, r.sampleRate);
    if (cut > 0) {
      best = { samples: samples.slice(0, cut), sampleRate: r.sampleRate };
    } else if (attempt === 1) {
      // 两遍都切不出来：宁可多一个「好」，也不能把真正的字切掉
      best = { samples, sampleRate: r.sampleRate };
    }
  }
  // 音高偏太多就拉回来、音量统一，每句听起来都是同一个大肥鱼
  const sr = best!.sampleRate;
  let samples = best!.samples;
  if (pack.tts.pitchHz)
    samples = steadyPitch(samples, sr, pack.tts.pitchHz).samples;
  // 逗号处补上停顿（ZipVoice 自己几乎不停，前后粘在一起）：在统一音量之后补，静音不影响音量
  const out = fadeOut(
    addPauses(evenLoudness(samples, sr), sr, asciiPunct(text)),
    sr,
  );
  const pcm = Buffer.alloc(out.length * 2);
  for (let i = 0; i < out.length; i++) {
    const v = Math.max(-1, Math.min(1, out[i]));
    pcm.writeInt16LE(Math.round(v < 0 ? v * 0x8000 : v * 0x7fff), i * 2);
  }
  return { pcm: pcm.toString("base64"), sampleRate: best!.sampleRate };
}

// ------------------------------------------------------------------ 和主程序来回

function errorText(e: unknown): string {
  const msg = (e as Error)?.message ?? String(e);
  if (/ENOENT|no such file|Could not find/i.test(msg)) {
    return "语音包没装好（缺文件）";
  }
  return `语音出错了：${msg.slice(0, 200)}`;
}

async function handle(req: Request): Promise<Reply> {
  try {
    if (req.type === "asr")
      return { id: req.id, text: await recognize(req.pcm) };
    if (req.type === "warm") {
      await getTts();
      return { id: req.id, text: "" };
    }
    return { id: req.id, ...(await speak(req.text)) };
  } catch (e) {
    return { id: req.id, error: errorText(e) };
  }
}

/** 查价器（启动这个进程的主程序）还在不在 */
export function parentAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM = 在，只是没权限动它
    return (e as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

if (port) {
  port.on("message", (e) => {
    void handle(e.data).then((r) => {
      port.postMessage(r);
    });
  });
  port.postMessage({ ready: true });
  // 查价器没了（被强行结束、崩了）就自己退出：不然语音包里的 .dll 一直被占着，文件夹删不掉也换不了
  const parent = process.ppid;
  setInterval(() => {
    if (!parentAlive(parent)) process.exit(0);
  }, 5000).unref();
}
