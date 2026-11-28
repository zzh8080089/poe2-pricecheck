# 流放大肥鱼（Exiled Exchange 2 雷达版）

> **非官方。** 这是玩家自己改的版本，和 Grinding Gear Games（GGG）、原版 Exiled Exchange 2、DeepSeek 都没有关系。
> 有问题在本仓库提，**不要**去原版那里报：原版不接受 AI 写的代码，而这个版本加的东西大多是 AI 帮忙写的。

在《流放之路2》国际服的查价器 [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2)（MIT）上加了：

- **雷达结论**：查价时顺带显示 [PoE2 市场雷达](https://www.poe2-radar.abrdns.com/) 的走势和买入信号（数据来自 poe.ninja）。
- **大肥鱼助手**：用你自己的 DeepSeek key 问装备值不值、行情怎么样；可以让它看一眼游戏画面，可以定时提醒。
- **语音**：按住说话键说话，大肥鱼把回答的第一句念出来。识别和朗读都在你自己电脑上，不联网。
- **市集插件**：在官方交易站和雷达网站上跟大肥鱼聊天，和游戏里是同一段对话。它只帮你生成搜索链接、看你自己开的实时搜索，不会替你搜。

## 下载和安装

到 [Releases](../../releases) 下载 `流放大肥鱼-免安装版-<版本>.zip`，解压后打开里面的 `使用说明.html`，照着做就行。
目前只在 Windows 上测过。

## 用之前要知道

- **DeepSeek key 要自己准备**，只存在你自己电脑上的设置文件里。你问的话、你让它看的截图和装备文字会发给 DeepSeek，费用算在你的 DeepSeek 账户上。
- **不往游戏里按键、不读游戏内存、不改游戏文件**；交易站上只生成链接或者帮你填好搜索条件，搜不搜由你自己点。
- 只在你按键、让它「看看」，或者你自己开了「陪玩看屏幕」定时任务时才截游戏画面。定时截图 GGG 没说过一定没问题，开不开你自己决定。
- 语音包里的模型只按**非商用**使用（ZipVoice 的训练数据是 CC BY-NC 4.0）。

## 致谢和许可

- 代码：原版 Exiled Exchange 2 和它的前身 Awakened PoE Trade 都是 MIT 许可，见 [LICENSE](LICENSE)；这个版本加的部分也按 MIT 许可。
- 大肥鱼的形象：同人二创，参考 [1190fasheqi/dafeiyu-pet](https://github.com/1190fasheqi/dafeiyu-pet)（MIT），非官方。「大肥鱼」是社区里对 DeepSeek 鲸鱼的昵称。
- 大肥鱼的声音：用 Qwen3-TTS 的声音设计功能原创，不是哪个真人的声音。
- 语音：[sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)（Apache-2.0）、onnxruntime（MIT）、[SenseVoice](https://github.com/FunAudioLLM/SenseVoice)（FunASR 模型许可 1.1）、ZipVoice Distill、Vocos。
- 游戏里的图标和物品数据版权归 GGG。

## 从源码构建

雷达版加的所有东西、测试和打包步骤都在 [RADAR.md](RADAR.md)。语音包的模型不在仓库里，下载地址见 RADAR.md 的「测试和打包」。

---

以下是原版 Exiled Exchange 2 的英文说明。里面说的「唯一官方下载地址」指的是原版；本仓库是非官方的改版。

# ![Perfect Jewelers Orb](./renderer/public/images/jeweler.png) Exiled Exchange 2

[![GitHub Downloads (specific asset, latest release)](https://img.shields.io/github/downloads/kvan7/exiled-exchange-2/latest/Exiled-Exchange-2-Setup-0.16.3.exe?style=plastic&link=https%3A%2F%2Ftooomm.github.io%2Fgithub-release-stats%2F%3Fusername%3Dkvan7%26repository%3DExiled-Exchange-2)](https://tooomm.github.io/github-release-stats/?username=kvan7&repository=Exiled-Exchange-2)
[![GitHub Tag](https://img.shields.io/github/v/tag/kvan7/exiled-exchange-2?style=plastic&label=latest%20version)](https://github.com/Kvan7/Exiled-Exchange-2/releases/latest)
[![GitHub commits since latest release (branch)](https://img.shields.io/github/commits-since/kvan7/exiled-exchange-2/latest/dev?style=plastic)](https://github.com/Kvan7/Exiled-Exchange-2/commits/dev/)
[![Translation status](https://translate.codeberg.org/widget/exiled-exchange-2/svg-badge.svg)](https://translate.codeberg.org/engage/exiled-exchange-2/)

Path of Exile 2 overlay program for price checking items, among many other loved features.

Fork of [Awakened PoE Trade](https://github.com/SnosMe/awakened-poe-trade).

The ONLY official download sites are <https://kvan7.github.io/Exiled-Exchange-2/download> or <https://github.com/Kvan7/Exiled-Exchange-2/releases>, any other locations are not official and may be malicious.

## Moving from POE1/Awakened PoE Trade

1. Download latest release from [releases](https://github.com/Kvan7/exiled-exchange-2/releases)
2. Run installer
3. Run Exiled Exchange 2
4. Launch PoE2 to generate correct files
5. Quit PoE2 and EE2 after seeing the banner popup that EE2 loaded
6. Copy `apt-data` from `%APPDATA%\awakened-poe-trade` to `%APPDATA%\exiled-exchange-2` to copy your previous settings
  - Resulting directory structure should look like this:
  - `%APPDATA%\exiled-exchange-2\apt-data\`
    - `config.json`
7. Edit `config.json` and change the value of "windowTitle": "Path of Exile" to instead be "Path of Exile 2", otherwise it will open only for poe1
8. Start Exiled Exchange 2 and PoE2

## FAQ

<https://kvan7.github.io/Exiled-Exchange-2/faq>

## Tool showcase

| Gem                                                | Rare                                                 | Unique                                                   | Currency                                                     |
| -------------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------ |
| ![Gem Check](./docs/reference-images/GemCheck.png) | ![Rare Check](./docs/reference-images/RareCheck.png) | ![Unique Check](./docs/reference-images/UniqueCheck.png) | ![Currency Check](./docs/reference-images/CurrencyCheck.png) |

### Development

See [DEVELOPING.md](./DEVELOPING.md)

### Acknowledgments

- [awakened-poe-trade](https://github.com/SnosMe/awakened-poe-trade)
- [libuiohook](https://github.com/kwhat/libuiohook)
- [RePoE](https://github.com/brather1ng/RePoE)
- [poeprices.info](https://www.poeprices.info/)
- [poe.ninja](https://poe.ninja/)

![graph](https://i.imgur.com/MATqhv7.png)
