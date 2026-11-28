// 雷达版：用鼠标直接拖动助手窗口和气泡、拖角调整窗口大小（浮窗在前面时才能拖，打游戏时浮窗不接收鼠标）。
// 位置存成屏幕的百分比（和原版挂件一样），大小存成像素。
import type { Anchor } from "@/web/overlay/interfaces";

const clamp = (x: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, x));

/** 鼠标没怎么动（4 像素以内）就当成点击。 */
const CLICK_SLOP = 4;

function track(
  e: MouseEvent,
  onMove: (dx: number, dy: number) => void,
  done: (moved: boolean) => void,
) {
  if (e.button !== 0) return;
  e.preventDefault();
  const sx = e.clientX;
  const sy = e.clientY;
  let moved = false;
  const move = (ev: MouseEvent) => {
    const dx = ev.clientX - sx;
    const dy = ev.clientY - sy;
    if (!moved && Math.hypot(dx, dy) < CLICK_SLOP) return;
    moved = true;
    onMove(dx, dy);
  };
  const up = () => {
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
    done(moved);
  };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
}

/** 新的锚点位置（屏幕百分比，限制在 0～100）。 */
export function movedAnchor(
  start: { x: number; y: number },
  dx: number,
  dy: number,
  screen: { width: number; height: number },
): { x: number; y: number } {
  const r = (v: number) => Math.round(v * 100) / 100;
  return {
    x: r(clamp(start.x + (dx / screen.width) * 100, 0, 100)),
    y: r(clamp(start.y + (dy / screen.height) * 100, 0, 100)),
  };
}

/** 按住拖动挂件：改 anchor 的位置。没怎么动就当成点击（onClick）。 */
export function dragAnchor(
  e: MouseEvent,
  anchor: Anchor,
  opts: { onEnd?: () => void; onClick?: () => void } = {},
) {
  const start = { x: anchor.x, y: anchor.y };
  track(
    e,
    (dx, dy) => {
      const p = movedAnchor(start, dx, dy, {
        width: window.innerWidth,
        height: window.innerHeight,
      });
      anchor.x = p.x;
      anchor.y = p.y;
    },
    (moved) => (moved ? opts.onEnd?.() : opts.onClick?.()),
  );
}

/**
 * 调整大小的那个角放在哪、宽高怎么跟着鼠标变：
 * 锚在右边的窗口，角在左边，往左拉变宽；锚在中间的，两边一起变（变化量加倍）。
 */
export function resizeRule(pos: string): {
  fx: number;
  fy: number;
  x: "left" | "right";
  y: "top" | "bottom";
} {
  const v = pos[0];
  const h = pos[1];
  return {
    fx: h === "r" ? -1 : h === "c" ? 2 : 1,
    fy: v === "b" ? -1 : v === "c" ? 2 : 1,
    x: h === "r" ? "left" : "right",
    y: v === "b" ? "top" : "bottom",
  };
}

export const MIN_SIZE = { w: 300, h: 220 };

/** 新的窗口大小：不小于最小值，不超过屏幕的 95%。 */
export function resizedSize(
  start: { w: number; h: number },
  dx: number,
  dy: number,
  pos: string,
  screen: { width: number; height: number },
): { w: number; h: number } {
  const rule = resizeRule(pos);
  return {
    w: Math.round(
      clamp(start.w + dx * rule.fx, MIN_SIZE.w, screen.width * 0.95),
    ),
    h: Math.round(
      clamp(start.h + dy * rule.fy, MIN_SIZE.h, screen.height * 0.95),
    ),
  };
}

/** 按住窗口角拖动：改窗口大小。 */
export function dragResize(
  e: MouseEvent,
  pos: string,
  start: { w: number; h: number },
  set: (size: { w: number; h: number }) => void,
  onEnd: () => void,
) {
  track(
    e,
    (dx, dy) =>
      set(
        resizedSize(start, dx, dy, pos, {
          width: window.innerWidth,
          height: window.innerHeight,
        }),
      ),
    (moved) => {
      if (moved) onEnd();
    },
  );
}
