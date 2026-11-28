// 雷达版：打 Windows 包（在 Mac 上）。安装版带大肥鱼语音包，免安装版不带：
// 免安装版每次打开都要把整个程序解压一遍，400 多 MB 的模型会让它打开很慢；要语音就把
// 「大肥鱼语音包」文件夹（build/prepare-voice.mjs --zip 打的 zip）解压到 exe 旁边。
//   先：npm run build && node build/prepare-voice.mjs --zip
//   再：ELECTRON_GET_USE_PROXY=1 GLOBAL_AGENT_HTTPS_PROXY=http://127.0.0.1:7890 node build/pack-win.mjs [nsis|portable]
// 两种包的配置都从 electron-builder.yml 生成（临时文件，打完删掉），只差 target 和语音包这一项。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'

const MAIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const base = yaml.load(fs.readFileSync(path.join(MAIN, 'electron-builder.yml'), 'utf8'))

// 语音包：原生模块和模型要直接从硬盘读，不进 asar（放在 resources/ 下面）
const VOICE = [
  { from: 'vendor/sherpa/sherpa-onnx-node', to: 'sherpa/sherpa-onnx-node' },
  { from: 'vendor/sherpa/sherpa-onnx-win-x64', to: 'sherpa/sherpa-onnx-win-x64' },
  { from: 'vendor/voice', to: 'voice' },
]
for (const r of VOICE) {
  if (!fs.existsSync(path.join(MAIN, r.from))) throw new Error(`缺 ${r.from}：先跑 node build/prepare-voice.mjs`)
}

const only = process.argv.slice(2)
const jobs = [
  { target: 'nsis', extraResources: VOICE },
  { target: 'portable', extraResources: [] },
].filter((j) => !only.length || only.includes(j.target))

for (const job of jobs) {
  const cfg = { ...base, win: { ...base.win, target: [job.target], extraResources: job.extraResources } }
  const file = path.join(MAIN, `electron-builder.${job.target}.tmp.yml`)
  fs.writeFileSync(file, yaml.dump(cfg))
  try {
    execFileSync('npx', ['electron-builder', 'build', '--win', '--x64', '--publish', 'never', '--config', path.basename(file)], {
      cwd: MAIN,
      stdio: 'inherit',
    })
  } finally {
    fs.rmSync(file, { force: true })
  }
}
