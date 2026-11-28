# 大肥鱼的声音

查价器雷达版里「大肥鱼」说话用的声音，全部在玩家电脑上运行，不联网。这里是做声音的材料和脚本，不打进安装包；
打进安装包的只有挑好的语音包（`renderer/public/voice/fish/`，不压缩的 WAV，1.4 MB）和 `main/vendor/voice/`（模型和提示音，由 `main/build/prepare-voice.mjs` 准备）。

## 用了什么

| 用途 | 模型 | 说明 |
|---|---|---|
| 设计声音 | Qwen3-TTS 1.7B VoiceDesign（本机 MLX） | 只用来录候选参考音，不用来念台词 |
| 现念 + 语音包 | ZipVoice Distill int8（sherpa-onnx 2.0.3） | 照几秒的参考音克隆；CPU 上念 1 秒约 0.4～0.5 秒（M4，2 线程），加载后多占约 700 MB 内存 |
| 声码器 | Vocos 24 kHz | ZipVoice 要用 |
| 听写 | SenseVoice Small int8 | 一句话约 0.5 秒（含第一次加载） |

为什么不全用 Qwen3-TTS（离线配音常用的做法）：1.7B 的模型在玩家的 CPU 上太慢、太占内存，不能边玩游戏边现念。
现念必须用小模型，而语音包和现念要是同一个人的声音，所以语音包也用 ZipVoice 做，和现念走完全一样的流程。
Qwen3-TTS 只用来设计声音（VoiceDesign 录参考音）。

选型时比过（2026-11-27，M4，2 线程，同几句话）：

| 模型 | 念 1 秒要几秒 | 多占内存 | 结论 |
|---|---|---|---|
| Piper 小雅 int8 | 0.13 | 160 MB | 最快，但只有一种标贝女声，不能用大肥鱼的声音；留作电脑太慢时的备选 |
| Kokoro int8 v1.1 | 0.61 | 580 MB | 只有固定音色，还更慢 |
| ZipVoice Distill int8（9 秒提示音） | 1.3～1.4 | 680 MB | 太慢 |
| ZipVoice Distill int8（4 秒提示音） | 0.38～0.5 | 680 MB | **选了这个**：能用大肥鱼自己的声音 |

## 做法

1. `design.py`：VoiceDesign 按三种描述（A 甜、带点奶声；B 软糯呆萌；C 明亮俏皮）各录两条 14～16 秒的参考音，念同一段大肥鱼的自我介绍，句末多加「好。」。
2. `refcut.py`：不给词表用 Whisper 听写，切掉句末的「好」，量音高。B_s1 把「想问什么」念成「想为什么」，淘汰。
3. 三个候选（A_s1、B_s2、C_s2）各用 ZipVoice 克隆 6 句、每句 2～3 遍比较：A_s1 念错最少，默认用它。
   参考音存在 `ref/fish_ref.wav`（整段 13.5 秒）和 `ref/fish_prompt.wav`（第一句，3.8 秒，给 ZipVoice 用：提示音越长越慢），
   文字在同名的 `.txt`。三个候选的整段也在 `ref/candidate_*.wav`，想换声音就换 `fish_prompt.wav` 和文字，重跑下面几步。
4. 句尾：ZipVoice 和 Qwen 一样，大约一半的句子最后一个字会被吞。所以每句后面接「，好。」，念完从「好」前面的停顿处切掉
   （`voice-worker.ts` 的 `tailCut`：先找 ≥ 60 毫秒的安静，找不到就找最深的低谷）。离线测 36 条，32 条切得干净；
   现念时切不了就再念一遍，还不行就把最后 0.3 秒淡出。
5. 音高：ZipVoice 每次念的音高会差一两个半音（同一句念 6 遍，标准差 1.3 个半音）。试过现念时用 TD-PSOLA 把偏的拉回来
   （`voice-dsp.ts` 的 `steadyPitch`，48 条测试句标准差 1.49 → 0.84），但玩家听了说有电音、原样的好（2026-11-27），所以**关掉了**
   （`voice.json` 里不写 `pitchHz`）。语音包只靠挑：每句多念几遍，挑音高最接近平均的（音高权重加倍），偏得多的句子补到 14 遍。
   同时中文标点换成英文标点、后面不加空格（sherpa-onnx 2.0.3 其实自己会换；多一个空格记号念得更糊）。
   现念时还会在逗号处补停顿（ZipVoice 自己几乎不停，见 RADAR.md），语音包这 23 句是在那之前做的。句尾只切 0.45 秒以内的「好」，切不出来就留着。
6. 读音：ZipVoice 的词表把「查查」标成 zhā zhā、「得」默认读 dé，`prepare-voice.mjs` 在语音包那份词表里改正了几个词（`LEXICON_FIXES`）。
   台词里不放英文（这个词表没有英文词）。
7. 语音包：`lines.json` 是 23 句台词和场合。`gen_takes.js` 每句念 6 遍（改写过的 8 遍），走和现念一样的切尾、音高、音量；
   `pick.py` 不给词表听写、按带声调的拼音比对（语气词不比声调），念错的、「好」没切掉的不要，剩下的挑音高、明暗、语速、
   和参考音的音色相似度最接近这个角色平均的一条，音量调齐，存成不压缩的 16 位 WAV（压成 32 kbps Opus 玩家听着「面目全非」），写 `renderer/public/voice/fish/lines.json`。
   一直念错的改写过：「哎呀！」太短切不出来 →「哎呀呀！」；「嘿嘿，好痒！」「好困啊……」里的「好」被当成句尾切掉 →
   「嘿嘿，痒死啦！」「我有点困了……」；「截」总念成「接」→「收到啦，我看看这张图。」；带英文的「key」→「密钥」；
   「呜，出错了。」一直念不对 →「糟糕，出错了。」。

## 量出来的结果（`pack-report.json`）

- 语音包 23 句，137 遍里 116 遍合格，每句都挑到了。没做任何音高处理。
- 各句之间的音高：标准差 **0.85 个半音**，跨度 **4.22 个半音**（平均 21.4 个半音 ≈ 344 Hz；参考音 19.8 ≈ 314 Hz）。
- 和参考音的音色相似度（Qwen3-TTS Base 的说话人编码）：平均 0.970。
- 现念的句子不经过挑选，一句一遍：同一句的音高会差一两个半音（标准差约 1.3），这是 ZipVoice 本身的波动。
- 干净程度（Praat 谐噪比，越高越干净）：参考音和千问 Base 克隆 15～19 dB，ZipVoice 约 12 dB（听得出一点电音，是这个小模型本身的问题，
  fp32 版和多走几步都不更干净）。要更干净又是大肥鱼的声音，办法是用千问录的大肥鱼声音训练一个专属小模型（Matcha，念 1 秒只要 0.02 秒），还没做。

**音高要用 Praat 的自相关量（150～600 Hz）。** 大肥鱼是 300 Hz 上下的高女声，借用的工具 `voice_check.py` 的谐波求和量法
（给男声设计的）会把它错量低五六个半音，还在两个值之间来回跳，量出来的「不稳」大半是尺子的问题。`pick.py` 已经改用 Praat。

**这些只是测量，听感还要人听过才算数**：音高稳不代表每句都自然，TD-PSOLA 挪过的句子可能有一点电音，需要实际听一遍确认。

## 授权

- ZipVoice（k2-fsa）代码是 Apache-2.0，模型没写授权，训练数据 Emilia 是 CC BY-NC 4.0：按非商用使用。要卖钱的话换成 Piper 自己训练的声音。
- SenseVoice：FunASR 模型许可 1.1，要注明来源、保留模型名字。
- 大肥鱼的声音是用 Qwen3-TTS VoiceDesign 原创的，不是哪个真人的声音。形象和声音都是同人创作，和 DeepSeek 官方无关（非官方）。

## 重新做一遍

```bash
# 先设 RADAR_TTS_TOOLS（Qwen3-TTS 工具所在的文件夹，见 tools_path.py）
# 1. 候选参考音（那个文件夹里的 venv，离线）
env -u all_proxy -u ALL_PROXY HF_HUB_OFFLINE=1 "$RADAR_TTS_TOOLS"/.venv/bin/python art/voice/design.py <目录> 2
env -u all_proxy -u ALL_PROXY HF_HUB_OFFLINE=1 "$RADAR_TTS_TOOLS"/.venv/bin/python art/voice/refcut.py <目录>
# 2. 语音包（先准备好 main/vendor 和 main/dist/voice-worker.js）
node main/build/prepare-voice.mjs && (cd main && npm run build)
node art/voice/gen_takes.js <takes 目录> 6
env -u all_proxy -u ALL_PROXY HF_HUB_OFFLINE=1 "$RADAR_TTS_TOOLS"/.venv/bin/python art/voice/pick.py <takes 目录>
```

`calm_prompt.py` 是试过的另一条路（Qwen Base 把提示语念 8 遍、挑最平稳的当提示音），后来发现「不稳」主要是测量的问题，没用上。
