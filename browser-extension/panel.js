// 侧边栏：和交易站页面上的浮动窗口、游戏里的助手窗口是同一段对话。在别的网页上也能用。
const style = document.createElement("style");
style.textContent = globalThis.RadarChat.CSS;
document.head.append(style);

globalThis.RadarChat.mount(document.getElementById("app"), {
  mode: "panel",
  open: (url) => chrome.tabs.create({ url }),
});
