// 雷达版：助手的三个快捷键在主程序这边做的事。
// - open（和助手说话）：浮窗没在前面，就切到浮窗、打开助手、把光标放进输入框；
//   已经在前面，就交给助手窗口决定（常驻时回到游戏、窗口留着；不常驻时收起）。
// - screenshot：先截一张游戏画面（截的那一下让浮窗不进截图，屏幕上照常显示），再像 open 一样打开助手。
// - visibility（显示 / 隐藏助手窗口）：不切换焦点，游戏照常操作，只让助手窗口出现或消失。
// 都不往游戏里按任何键。
import type { ServerEvents } from "../server";
import type { OverlayWindow } from "../windowing/OverlayWindow";
import type { GameWindow } from "../windowing/GameWindow";
import { captureGameForAssistant } from "./assistant-capture";

export type AssistantShortcutTarget = "open" | "screenshot" | "visibility";

export async function handleAssistantShortcut(
  target: AssistantShortcutTarget,
  ctx: { server: ServerEvents; overlay: OverlayWindow; poeWindow: GameWindow },
) {
  const { server, overlay, poeWindow } = ctx;
  const widgetAction = (t: string) => {
    server.sendEventTo("broadcast", {
      name: "MAIN->CLIENT::widget-action",
      payload: { target: t },
    });
  };

  if (target === "visibility") {
    widgetAction("assistant:visibility");
    return;
  }

  if (target === "screenshot") {
    let image: ReturnType<typeof captureGameForAssistant>;
    try {
      image = await overlay.excludeFromCapture(() =>
        captureGameForAssistant(poeWindow),
      );
    } catch (e) {
      image = { error: `截图失败：${(e as Error).message}` };
    }
    server.sendEventTo("broadcast", {
      name: "MAIN->CLIENT::assistant-image",
      payload: image,
    });
  }

  if (target === "open" && overlay.isInteractable) {
    widgetAction("assistant:toggle");
    return;
  }
  overlay.assertOverlayActive();
  widgetAction("assistant:open");
}
