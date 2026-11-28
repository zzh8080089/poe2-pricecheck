// 雷达版：给玩家打一个免安装的压缩包，解压出来就能用：
//   流放大肥鱼.exe（免安装版，改了个好认的名字）、大肥鱼语音包、市集插件、使用说明.html、许可和致谢.txt
// 先：npm run build、node build/prepare-voice.mjs、node build/pack-win.mjs portable（dist 里要有这个版本的免安装版 exe）
// 再：node build/pack-bundle.mjs
// 输出 dist/流放大肥鱼-免安装版-<版本>.zip，里面是一个同名文件夹。
// 用 Python 的 zipfile 打包：它会给中文文件名打上 UTF-8 标记（macOS 的 zip 不打，Windows 解压出来是乱码）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const MAIN = path.resolve(here, '..')
const ROOT = path.resolve(MAIN, '..')
const VENDOR = path.join(MAIN, 'vendor')
const version = JSON.parse(fs.readFileSync(path.join(MAIN, 'package.json'), 'utf8')).version
const NAME = `流放大肥鱼-免安装版-${version}`
const portable = path.join(MAIN, 'dist', `Exiled-Exchange-2-Radar-${version}-portable.exe`)
const out = path.join(MAIN, 'dist', `${NAME}.zip`)

function need (p, hint) {
  if (!fs.existsSync(p)) throw new Error(`缺 ${path.relative(ROOT, p)}：${hint}`)
}
need(portable, '先跑 node build/pack-win.mjs portable')
for (const n of ['voice/voice.json', 'sherpa/sherpa-onnx-node', 'sherpa/sherpa-onnx-win-x64']) {
  need(path.join(VENDOR, n), '先跑 node build/prepare-voice.mjs')
}

/** 给 Windows 记事本看的文字：带 BOM、换行用 CRLF（老版本的记事本才不会乱码、不会挤成一行） */
const winText = (s) => '﻿' + s.replace(/\r?\n/g, '\r\n')

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-bundle-'))
const root = path.join(stage, NAME)
fs.mkdirSync(root, { recursive: true })

// 1. 免安装版 exe（只是外面那层启动器，改名不影响什么）
fs.copyFileSync(portable, path.join(root, '流放大肥鱼.exe'))

// 2. 大肥鱼语音包：和 prepare-voice.mjs --zip 打的那个一样，放在 exe 旁边
const voice = path.join(root, '大肥鱼语音包')
fs.cpSync(path.join(VENDOR, 'voice'), path.join(voice, 'voice'), { recursive: true })
for (const n of ['sherpa-onnx-node', 'sherpa-onnx-win-x64']) {
  fs.cpSync(path.join(VENDOR, 'sherpa', n), path.join(voice, 'sherpa', n), { recursive: true })
}
fs.writeFileSync(path.join(voice, '怎么用.txt'), winText('这个「大肥鱼语音包」文件夹要和「流放大肥鱼.exe」放在同一个文件夹里，名字别改。\n按住说话、念回答都靠它。\n'))

// 3. 市集插件：浏览器里「加载未打包的扩展程序」选这个文件夹
fs.cpSync(path.join(ROOT, 'browser-extension'), path.join(root, '市集插件'), { recursive: true })

// 4. 使用说明：图片嵌进网页，一个文件，离线也能看；版本号换成这次的
const guideDir = path.join(ROOT, 'release', 'guide')
let html = fs.readFileSync(path.join(guideDir, 'index.html'), 'utf8')
html = html.replace(/src="(img\/[^"]+)"/g, (_, rel) => {
  const type = rel.endsWith('.png') ? 'image/png' : 'image/jpeg'
  return `src="data:${type};base64,${fs.readFileSync(path.join(guideDir, rel)).toString('base64')}"`
})
html = html.replace(/\d+\.\d+\.\d+-radar\.\d+/g, version)
if (/src="img\//.test(html)) throw new Error('使用说明里还有没嵌进去的图片')
fs.writeFileSync(path.join(root, '使用说明.html'), html)

// 5. 许可和致谢，后面附原版的许可原文
const credits = fs.readFileSync(path.join(ROOT, 'release', '许可和致谢.txt'), 'utf8') +
  fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8')
fs.writeFileSync(path.join(root, '许可和致谢.txt'), winText(credits))

// 6. 打包：exe 本来就是压缩过的，直接存；其余的压缩（模型能压掉三成多）
fs.rmSync(out, { force: true })
execFileSync('python3', ['-c', [
  'import os, sys, zipfile',
  'out, root = sys.argv[1], sys.argv[2]',
  'STORE = (".exe",)',
  'with zipfile.ZipFile(out, "w") as z:',
  '    for d, dirs, files in os.walk(root):',
  '        dirs.sort()',
  '        for f in sorted(files):',
  '            if f == ".DS_Store":',
  '                continue',
  '            full = os.path.join(d, f)',
  '            how = zipfile.ZIP_STORED if f.lower().endswith(STORE) else zipfile.ZIP_DEFLATED',
  '            z.write(full, os.path.relpath(full, os.path.dirname(root)), compress_type=how, compresslevel=6)',
].join('\n'), out, root], { stdio: 'inherit' })
fs.rmSync(stage, { recursive: true, force: true })
console.log(`免安装压缩包：${out}（${(fs.statSync(out).size / 1048576).toFixed(0)} MB）`)
