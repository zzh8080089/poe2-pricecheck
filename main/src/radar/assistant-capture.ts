// 雷达版：截一张游戏画面交给助手。
// 玩家按截图快捷键、让大肥鱼「看看」时截一次；玩家自己加了定时任务「陪玩看屏幕」才会每隔几分钟截一次。
// 只截游戏窗口所在的位置，游戏（或者我们的浮窗）不在最前面就不截（不然截到的是挡在前面的别的窗口）。
// 不往游戏里按任何键。
// 用的是原版本来就有的截屏方法（原来给一代认藏身处宝石用的）：按游戏窗口所在的位置截屏幕。
// 游戏要用窗口化全屏或窗口模式，独占全屏可能截出黑屏。
import { nativeImage } from "electron";
import type { GameWindow } from "../windowing/GameWindow";
import type { OverlayWindow } from "../windowing/OverlayWindow";
import type { ServerEvents } from "../server";

/** 截图缩到最宽 1600 像素：DeepSeek 一张图最多算 1024 个 token，再大也看不清更多，只会传得更慢。 */
const MAX_WIDTH = 1600;
const JPEG_QUALITY = 80;
/** 陪玩看屏幕：发的是低清晰度（DeepSeek 按 512 像素看），图不用大 */
const GLANCE_WIDTH = 768;
const GLANCE_QUALITY = 70;
/** 判断画面变没变用的灰度缩略图大小 */
const SIG_W = 32;
const SIG_H = 18;

export type AssistantImage =
  | { dataUrl: string; width: number; height: number; sig?: string }
  | { error: string };

/** BGRA 小图 → 灰度（每个点一个字节） */
export function lumaOf(bgra: Uint8Array, pixels: number): Uint8Array {
  const out = new Uint8Array(pixels);
  for (let i = 0; i < pixels; i++) {
    const b = bgra[i * 4];
    const g = bgra[i * 4 + 1];
    const r = bgra[i * 4 + 2];
    out[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }
  return out;
}

/** 截到的画面是不是几乎全黑（独占全屏或者被别的程序挡住时会这样）。 */
export function looksBlack(bgra: Uint8Array): boolean {
  const pixels = Math.floor(bgra.length / 4);
  if (!pixels) return true;
  const step = Math.max(1, Math.floor(pixels / 4000));
  for (let p = 0; p < pixels; p += step) {
    const i = p * 4;
    if (bgra[i] > 12 || bgra[i + 1] > 12 || bgra[i + 2] > 12) return false;
  }
  return true;
}

export function captureGameForAssistant(
  poeWindow: GameWindow,
  opts: { glance?: boolean } = {},
): AssistantImage {
  if (process.platform !== "win32") {
    return { error: "截图只能在 Windows 上用" };
  }
  const { width, height } = poeWindow.bounds;
  if (!width || !height) {
    return { error: "还没找到游戏窗口" };
  }
  let raw: Buffer;
  try {
    raw = poeWindow.screenshot();
  } catch (e) {
    return { error: `截图失败：${(e as Error).message}` };
  }
  if (raw.length < width * height * 4) {
    return { error: "截图失败：数据不完整" };
  }
  if (looksBlack(raw)) {
    return {
      error: "截到的是一片黑。请把游戏的显示模式改成「窗口化全屏」再试。",
    };
  }
  // BitBlt 截出来是 BGRA，透明度全是 0；不补满的话图片是全透明的，转成 JPEG 会变黑
  for (let i = 3; i < raw.length; i += 4) raw[i] = 255;
  let img = nativeImage.createFromBitmap(raw, { width, height });
  if (img.isEmpty()) {
    return { error: "截图失败" };
  }
  const sigImg = img.resize({ width: SIG_W, height: SIG_H, quality: "good" });
  const sig = Buffer.from(lumaOf(sigImg.toBitmap(), SIG_W * SIG_H)).toString(
    "base64",
  );
  const maxWidth = opts.glance ? GLANCE_WIDTH : MAX_WIDTH;
  if (width > maxWidth) {
    img = img.resize({ width: maxWidth, quality: "good" });
  }
  const size = img.getSize();
  const jpeg = img.toJPEG(opts.glance ? GLANCE_QUALITY : JPEG_QUALITY);
  return {
    dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}`,
    width: size.width,
    height: size.height,
    sig,
  };
}

/**
 * 现在能不能截：只截游戏窗口所在的位置，所以游戏得在最前面，不然截到的是挡在前面的别的窗口（比如浏览器）。
 * 定时看的（glance）只在游戏本身在最前面时截；玩家让它看的，我们的浮窗在前面也行（截的那一下浮窗不进图）。
 */
export function canCapture(
  gameActive: boolean,
  overlayActive: boolean,
  glance: boolean,
): string | null {
  if (gameActive || (!glance && overlayActive)) return null;
  return glance
    ? "游戏不在最前面，这次不看"
    : "游戏不在最前面，截不了（不然会截到挡在游戏前面的别的窗口）。回到游戏里再让我看";
}

/**
 * 大肥鱼自己要看一眼：玩家让它看的时候（look_at_screen），或者定时任务「陪玩看屏幕」到点了，
 * 浮窗发来一次请求，这里截一次游戏窗口，截的那一下浮窗不进截图。和截图快捷键一样，不往游戏里按任何键。
 */
export function setupAssistantLook(
  server: ServerEvents,
  overlay: OverlayWindow,
  poeWindow: GameWindow,
) {
  server.onEventAnyClient("CLIENT->MAIN::assistant-look", async (req) => {
    const { id } = req;
    const glance = !!req.glance;
    let image: AssistantImage;
    const blocked = canCapture(
      poeWindow.isActive,
      overlay.isInteractable,
      glance,
    );
    if (blocked) {
      image = { error: blocked };
    } else {
      try {
        image = await overlay.excludeFromCapture(() =>
          captureGameForAssistant(poeWindow, { glance }),
        );
      } catch (e) {
        image = { error: `截图失败：${(e as Error).message}` };
      }
    }
    server.sendEventTo("broadcast", {
      name: "MAIN->CLIENT::assistant-look",
      payload: { id, ...image },
    });
  });
}
