// 雷达版：准备大肥鱼的语音包（sherpa-onnx 运行库 + 听写、念句子的模型 + 大肥鱼的参考音），放进 main/vendor/。
// main/vendor 不进 git；打 Windows 包时 electron-builder 把它复制进 resources/（见 electron-builder.yml）。
//
//   node build/prepare-voice.mjs            # 准备 Windows（win-x64）和这台电脑用的运行库
//   node build/prepare-voice.mjs --zip      # 另外打一个给免安装版用的「大肥鱼语音包」zip（放在 exe 旁边解压）
//
// 模型从 ~/models 克隆（cp -c，不多占硬盘）：每个文件都对一遍 SHA-256。sherpa-onnx 用 npm pack 下固定版本。
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const MAIN = path.resolve(here, '..')
const ROOT = path.resolve(MAIN, '..')
const VENDOR = path.join(MAIN, 'vendor')
const MODELS = path.join(os.homedir(), 'models')

const SHERPA_VERSION = '2.0.3'
const SHERPA_PACKAGES = ['sherpa-onnx-node', 'sherpa-onnx-win-x64']
if (process.platform === 'darwin' && process.arch === 'arm64') SHERPA_PACKAGES.push('sherpa-onnx-darwin-arm64')

// 语音包里的文件：来源、在包里的位置、SHA-256
const FILES = [
  ['asr/sensevoice-small-int8-2024-07-17/model.int8.onnx', 'asr/model.int8.onnx', 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51'],
  ['asr/sensevoice-small-int8-2024-07-17/tokens.txt', 'asr/tokens.txt', 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc'],
  ['asr/sensevoice-small-int8-2024-07-17/LICENSE', 'asr/LICENSE', null],
  ['tts/zipvoice-distill-int8-zh-en-emilia/encoder.int8.onnx', 'tts/encoder.int8.onnx', 'f2de9a761a85e5ddd125dee6e05bad1c7ee92c11b83b4d775dab216a6aa41379'],
  ['tts/zipvoice-distill-int8-zh-en-emilia/decoder.int8.onnx', 'tts/decoder.int8.onnx', '3cc2e08a96610d7ea1b227398e97cdbbe0414499741d3aec0b8113db2a2ab251'],
  ['tts/zipvoice-distill-int8-zh-en-emilia/tokens.txt', 'tts/tokens.txt', 'ce98c1afc5f7a20c2484dffdd68a1fff0a4a2cc707328833750c4476c37cdbda'],
  ['tts/zipvoice-distill-int8-zh-en-emilia/lexicon.txt', 'tts/lexicon.txt', 'c94b049d970e971acdc2a7e5e7b23ca594222a9d640e417c711f2ad1e7bb7d46'],
  ['tts/vocos-24khz/vocos_24khz.onnx', 'tts/vocos_24khz.onnx', 'bcb3b970e384161c4d634f0bb9e999ff1c471b34c9bc0b1049a5014065ed3cc0'],
]

const PROMPT_WAV = path.join(ROOT, 'art/voice/ref/fish_prompt.wav')
const PROMPT_TEXT = fs.readFileSync(path.join(ROOT, 'art/voice/ref/fish_prompt.txt'), 'utf8').trim()

const MANIFEST = {
  asr: { model: 'asr/model.int8.onnx', tokens: 'asr/tokens.txt', language: 'zh' },
  tts: {
    encoder: 'tts/encoder.int8.onnx',
    decoder: 'tts/decoder.int8.onnx',
    vocoder: 'tts/vocos_24khz.onnx',
    tokens: 'tts/tokens.txt',
    lexicon: 'tts/lexicon.txt',
    prompt: 'tts/prompt.wav',
    promptText: PROMPT_TEXT,
    numSteps: 4,
    speed: 1.0,
    tail: '，好。',
    // 音高校正（voice-dsp.ts 的 steadyPitch）先不用：玩家听了觉得原样的好（2026-11-27）。要开就加 pitchHz: 329
  },
}

const NOTICE = `大肥鱼语音包（Exiled Exchange 2 雷达版）

这里的东西都在这台电脑上运行，不联网。

- sherpa-onnx ${SHERPA_VERSION}（k2-fsa，Apache-2.0）和 onnxruntime（Microsoft，MIT）：运行模型。
- SenseVoice Small int8（阿里巴巴通义实验室 FunAudioLLM，FunASR 模型许可 1.1，见 asr/LICENSE）：语音识别。
  按许可要求：保留模型名字 SenseVoice，注明来源 https://github.com/FunAudioLLM/SenseVoice 。
- ZipVoice Distill（k2-fsa，代码 Apache-2.0；模型没有写授权，训练数据 Emilia 是 CC BY-NC 4.0）：念句子。
  所以这个语音包只按非商用使用。
- Vocos 24 kHz 声码器（sherpa-onnx 转的 ONNX 版）。
- 大肥鱼的声音（tts/prompt.wav）：用 Qwen3-TTS 的声音设计功能原创的声音，不是哪个真人的声音。
  「大肥鱼」是社区里对 DeepSeek 鲸鱼的昵称，这里的形象和声音都是同人创作，和 DeepSeek 官方无关（非官方）。
`

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function clone(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true })
  fs.rmSync(dst, { force: true })
  try {
    execFileSync('cp', ['-c', src, dst]) // APFS 写时复制：不多占硬盘
  } catch {
    fs.copyFileSync(src, dst)
  }
}

function prepareSherpa() {
  const dir = path.join(VENDOR, 'sherpa')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sherpa-pack-'))
  fs.mkdirSync(dir, { recursive: true })
  for (const name of SHERPA_PACKAGES) {
    const out = path.join(dir, name)
    const stamp = path.join(out, '.version')
    if (fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === SHERPA_VERSION) continue
    const tgz = execFileSync('npm', ['pack', `${name}@${SHERPA_VERSION}`, '--silent'], { cwd: tmp }).toString().trim().split('\n').pop()
    const unpack = path.join(tmp, name)
    fs.mkdirSync(unpack, { recursive: true })
    execFileSync('tar', ['-xzf', path.join(tmp, tgz), '-C', unpack])
    fs.rmSync(out, { recursive: true, force: true })
    fs.cpSync(path.join(unpack, 'package'), out, { recursive: true })
    fs.writeFileSync(stamp, SHERPA_VERSION)
    console.log(`sherpa: ${name}@${SHERPA_VERSION}`)
  }
  fs.rmSync(tmp, { recursive: true, force: true })
}

// ZipVoice 词表里标错或者缺的读音：加在语音包那份词表里（~/models 里的原件不动）。格式和词表一样：声母带 0，韵母带声调
const LEXICON_FIXES = {
  查查: 'ch0 a2 ch0 a2', // 原来标成 zhā zhā（姓氏的读法）
  查一查: 'ch0 a2 y0 i5 ch0 a2',
  得很: 'd0 e5 h0 en3', // 「得」单字默认读 dé，「稳得很」会念错
  稳得: 'w0 en3 d0 e5',
  还行: 'h0 ai2 x0 ing2',
  还好: 'h0 ai2 h0 ao3',
  一会儿: 'y0 i2 h0 ui4  er5',
}

function patchLexicon(file) {
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
  const fixed = new Set(Object.keys(LEXICON_FIXES))
  const kept = lines.filter((l) => !fixed.has(l.split(' ')[0]))
  for (const [w, p] of Object.entries(LEXICON_FIXES)) kept.push(`${w} ${p}`)
  fs.writeFileSync(file, kept.join('\n') + '\n')
}

function prepareVoice() {
  const dir = path.join(VENDOR, 'voice')
  for (const [from, to, hash] of FILES) {
    const src = path.join(MODELS, from)
    if (!fs.existsSync(src)) throw new Error(`缺模型文件：${src}（先按 ~/models/README.md 准备好）`)
    if (hash && sha256(src) !== hash) throw new Error(`模型文件和记录的不一样：${src}`)
    const dst = path.join(dir, to)
    if (fs.existsSync(dst) && (!hash || sha256(dst) === hash)) continue
    clone(src, dst)
    console.log(`voice: ${to}`)
  }
  // 词表每次都从原件重新克隆再打补丁（上面的校验对不上补过的那份）
  clone(path.join(MODELS, 'tts/zipvoice-distill-int8-zh-en-emilia/lexicon.txt'), path.join(dir, 'tts/lexicon.txt'))
  patchLexicon(path.join(dir, 'tts/lexicon.txt'))
  clone(PROMPT_WAV, path.join(dir, 'tts/prompt.wav'))
  fs.writeFileSync(path.join(dir, 'voice.json'), JSON.stringify(MANIFEST, null, 1) + '\n')
  fs.writeFileSync(path.join(dir, 'NOTICE.txt'), NOTICE)
}

function zipForPortable() {
  // 免安装版用：解压到 exe 旁边，得到「大肥鱼语音包/voice」和「大肥鱼语音包/sherpa/…win-x64」
  const appVersion = JSON.parse(fs.readFileSync(path.join(MAIN, 'package.json'), 'utf8')).version
  const out = path.join(MAIN, 'dist', `大肥鱼语音包-${appVersion}.zip`)
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-voice-'))
  const root = path.join(stage, '大肥鱼语音包')
  fs.mkdirSync(path.join(root, 'sherpa'), { recursive: true })
  fs.cpSync(path.join(VENDOR, 'voice'), path.join(root, 'voice'), { recursive: true })
  for (const name of ['sherpa-onnx-node', 'sherpa-onnx-win-x64']) {
    fs.cpSync(path.join(VENDOR, 'sherpa', name), path.join(root, 'sherpa', name), { recursive: true })
  }
  fs.writeFileSync(path.join(root, '怎么用.txt'), '把这个「大肥鱼语音包」文件夹整个放在免安装版的 exe 旁边（同一个文件夹里），重新打开查价器就能用语音了。\n安装版不用这个：语音包已经装在里面了。\n')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.rmSync(out, { force: true })
  // 用 Python 的 zipfile 打包：它会给中文文件名打上 UTF-8 标记（macOS 的 zip 不打，Windows 解压出来是乱码）
  execFileSync('python3', ['-c', [
    'import os, sys, zipfile',
    'out, root = sys.argv[1], sys.argv[2]',
    'with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:',
    '    for d, _, fs in os.walk(root):',
    '        for f in sorted(fs):',
    '            full = os.path.join(d, f)',
    '            z.write(full, os.path.relpath(full, os.path.dirname(root)))',
  ].join('\n'), out, root])
  fs.rmSync(stage, { recursive: true, force: true })
  console.log(`zip: ${out}`)
}

prepareSherpa()
prepareVoice()
if (process.argv.includes('--zip')) zipForPortable()
console.log('大肥鱼语音包准备好了：', VENDOR)
