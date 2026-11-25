# Exiled Exchange 2 · 雷达版

在 [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2)（MIT 许可）上加了「PoE2 市场雷达」的结论和「问 AI」。原版的查价功能一点没改。

## 查价器怎么查价

1. 在游戏里鼠标指着装备，按查价快捷键（默认 Ctrl+D）。
2. 查价器替你按一下 Ctrl+C，游戏把这件装备的完整文字放进剪贴板：名字、底材、词缀和数值。
3. 查价器读一次剪贴板，认出是什么装备。繁体中文客户端也能认。
4. 按这些词缀去交易站搜相似的装备，把最便宜的几件显示在小窗口里。搜的时候遵守交易站的限速。

靠的是游戏自己给的文字，不是截图识别，所以很准。

## 雷达版加了什么

- **雷达结论**：查传奇装备时，poe.ninja 价格下面多一行：
  - 状态：供不应求、正在涨价、热门、在售堆积，后面跟一句原因；
  - 24 小时和 3 天的涨跌（已扣掉崇高石和神圣石之间的汇率变化）；
  - 在售数量和它的变化；
  - 数据是多久以前采集的。超过 6 小时会变成金色提醒。
  - 点「雷达 ↗」打开雷达网站上这件装备的页面。

  数据从雷达网站的 `/data/status.json` 和 `/data/<赛季>/gear.json` 读，最多半小时读一次，只在查价时读。按英文名加底材对上（同名传奇的「符炼」底材单独算）。
- **「问 AI」按钮**：用玩家自己在设置里填的 DeepSeek key（默认模型 deepseek-flash，关掉思考模式，回答快）。发过去的内容：
  - 这件物品的原文；
  - 雷达数据；
  - poe.ninja 参考价；
  - 查价窗口**已经查到**的最便宜 10 条挂单。

  不会为了问 AI 额外查交易站。不点就什么都不发。
- **设置页「雷达和 AI」**：开关雷达结论、雷达网站地址、DeepSeek key、模型和接口地址。
- **涨红跌绿**：poe.ninja 7 天趋势的箭头改成国内习惯，和雷达结论一致。
- **和原版分开**：
  - 名字是 Exiled Exchange 2 Radar，appId 也不同，两个可以同时装，设置互不影响；
  - 不自动更新，因为原版的更新包会覆盖雷达版。

## 改了原版的哪些文件

合并原版更新时只需要检查这几处。每处都标了「雷达版」注释。

| 文件 | 改动 |
|---|---|
| `renderer/src/web/Config.ts` | 设置里多一个可选的 `radar` 项 |
| `renderer/src/web/price-check/CheckedItem.vue` | 在价格下面放 `<radar-panel>` |
| `renderer/src/web/price-check/trade/TradeListing.vue` | 把已经查到的挂单交给「问 AI」 |
| `renderer/src/web/price-check/trends/PriceTrend.vue` | 涨红跌绿 |
| `renderer/src/web/settings/SettingsWindow.vue` | 菜单里加「雷达和 AI」 |
| `renderer/src/web/settings/about.vue` | 写明是雷达版、不自动更新 |
| `main/src/AppUpdater.ts` | 关掉自动更新 |
| `main/src/AppTray.ts` | 托盘提示写「雷达版」 |
| `main/package.json`、`main/electron-builder.yml` | 名字、版本号、appId、安装包文件名，不发布到原版的 GitHub |

新加的文件都在 `renderer/src/web/radar/`，测试在 `renderer/specs/web/radar.test.ts`。

## 跟上原版的更新

```bash
git fetch upstream
git merge upstream/dev        # 或者 upstream/master（正式版）
```

有冲突就按上表处理，然后重新测试、打包。新赛季原版会更新物品数据，合并过来就能认新装备。

**原版的 AI_POLICY.md 不接受 AI 写的代码，所以雷达版的改动不要提交给原版。** 雷达版自己的问题也不要报给原作者。

## 测试和打包（在 Mac 上打 Windows 包）

```bash
cd renderer && npm install && npm run make-index-files
npx vitest run && npm run lint
npm run build
cd ../main && npm install && npm run build
ELECTRON_GET_USE_PROXY=1 GLOBAL_AGENT_HTTPS_PROXY=http://127.0.0.1:7890 \
  npx electron-builder build --win --x64 --publish never
```

打好的安装包在 `main/dist/`：`Exiled-Exchange-2-Radar-Setup-<版本>.exe` 是安装版，`-portable.exe` 是免安装版。

## 规则

- 查价器只在玩家按键时读一次剪贴板、查一次交易站，雷达版没有加任何批量查询。
- 不是 GGG 官方工具，和 GGG 没有关系。
- poe.ninja 价格是原版作者的服务器（api.exiledexchange2.dev）转发的，雷达数据来自我们自己的网站。
