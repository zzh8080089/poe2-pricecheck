// 大肥鱼语音包第 1 步：每句话用 ZipVoice 照大肥鱼的参考音念 N 遍，和查价器里现念用的是同一套模型、
// 同一段参考音、同一个句尾办法（加「，好。」再在停顿处切，切的代码直接用 main/dist/voice-worker.js 里的）。
// 用法（先 node main/build/prepare-voice.mjs 和 npm run build）：
//   node art/voice/gen_takes.js <输出目录> [每句几条，默认 6]
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const VOICE = path.join(ROOT, "main/vendor/voice");
const sherpa = require(path.join(ROOT, "main/vendor/sherpa/sherpa-onnx-node"));
const { tailCut, withTail, steadyPitch, evenLoudness } = require(path.join(ROOT, "main/dist/voice-worker.js"));

const [out, takesArg] = process.argv.slice(2);
const takes = Number(takesArg) || 6;
// FIRST=7 从第 7 遍开始编号（补生成时不覆盖已有的）
const first = Number(process.env.FIRST || 1);
fs.mkdirSync(path.join(out, "raw"), { recursive: true });
fs.mkdirSync(path.join(out, "cut"), { recursive: true });

const pack = JSON.parse(fs.readFileSync(path.join(VOICE, "voice.json"), "utf8"));
const file = (p) => path.join(VOICE, p);
const tts = new sherpa.OfflineTts({
  model: {
    zipvoice: {
      tokens: file(pack.tts.tokens),
      encoder: file(pack.tts.encoder),
      decoder: file(pack.tts.decoder),
      vocoder: file(pack.tts.vocoder),
      lexicon: file(pack.tts.lexicon),
    },
    numThreads: 4,
    provider: "cpu",
    debug: 0,
  },
  maxNumSentences: 1,
});
const prompt = sherpa.readWave(file(pack.tts.prompt));
// ONLY=id1,id2 只念这几句（改写过的句子补生成）
const only = (process.env.ONLY || "").split(",").filter(Boolean);
const lines = JSON.parse(fs.readFileSync(path.join(__dirname, "lines.json"), "utf8")).filter(
  (l) => !only.length || only.includes(l.id),
);

let total = 0;
let cutOk = 0;
for (const line of lines) {
  for (let k = first; k < first + takes; k++) {
    const r = tts.generate({
      text: withTail(line.text, pack.tts.tail),
      generationConfig: {
        referenceAudio: prompt.samples,
        referenceSampleRate: prompt.sampleRate,
        referenceText: pack.tts.promptText,
        numSteps: pack.tts.numSteps,
        speed: pack.tts.speed,
      },
    });
    const name = `${line.id}__t${k}`;
    sherpa.writeWave(path.join(out, "raw", `${name}.wav`), { samples: r.samples, sampleRate: r.sampleRate });
    const cut = tailCut(r.samples, r.sampleRate);
    total++;
    if (cut > 0) {
      cutOk++;
      // 和查价器里现念一样：音高偏太多拉回来、音量统一、句尾淡出 30 毫秒
      let body = r.samples.slice(0, cut);
      if (pack.tts.pitchHz) body = steadyPitch(body, r.sampleRate, pack.tts.pitchHz).samples;
      body = evenLoudness(body, r.sampleRate);
      const f = Math.min(body.length, Math.round(r.sampleRate * 0.03));
      for (let i = 0; i < f; i++) body[body.length - f + i] *= 1 - i / f;
      sherpa.writeWave(path.join(out, "cut", `${name}.wav`), { samples: body, sampleRate: r.sampleRate });
    }
  }
  process.stdout.write(`${line.id} `);
}
console.log(`\n${total} takes, ${cutOk} cut at a pause`);
