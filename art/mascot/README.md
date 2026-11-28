# 大肥鱼的图是怎么来的

查价器和市集插件里的 12 张表情图（`renderer/public/images/mascot/`、`browser-extension/img/mascot/`）都从这里来。

1. 参考图：社区桌宠 [1190fasheqi/dafeiyu-pet](https://github.com/1190fasheqi/dafeiyu-pet) 的 `sprites/正面.png`（鲸鱼娘大肥鱼的正面三视图）。只拿来给 Codex 看样子，不放进软件里。
2. 用 Codex（ChatGPT 桌面版自带的命令行，`codex exec -i 参考图`，打开了图像生成）画了两张 3×2 的表情表，背景透明：
   - `sheet1.png`（提示词 `prompt1.txt`）：平常、眨眼、大笑、说话、坏笑、吃惊；
   - `sheet2.png`（提示词 `prompt2.txt`，参考图换成 sheet1）：思考、犯困、难过、晕、被按扁、星星眼。
   要求是：圆得像皮球的 Q 版，保留深蓝长发、呆毛、女仆头饰、蓝蝴蝶结、鲸鱼鳍耳朵、小尾巴和白围裙；不画任何 logo 和文字，围裙上不放鲸鱼图案。
3. `slice_sheets.py` 把表格切成 12 张：按透明度的面积缩放到一样大，按脚底和左右重心对齐（换表情时身子不跳），
   加一圈白边（暗的游戏背景上也看得清），缩到 256 像素高，存成 WebP（每张约 20 KB）。
   用法：`python3 slice_sheets.py 输出目录 sheet1.png:calm,blink,happy,talk,smug,alert sheet2.png:think,sleepy,sad,dizzy,squish,sparkle`

要换图或加表情：照这两份提示词再画一张表，用同一个脚本切，文件名要和 `renderer/src/web/assistant/mascot.ts` 里的 `FACES` 对上。

形象是照社区「大肥鱼」鲸鱼娘画的同人，不是 DeepSeek 官方的形象，也没照 DeepSeek 的 logo 画。对外要写「非官方」。
