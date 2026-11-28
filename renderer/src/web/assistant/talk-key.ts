// 雷达版：按住说话的键。设置里存 uiohook 的键名（主程序用 uiohook 听这个键按下、松开），
// 鼠标侧键存 Mouse4（后退）/ Mouse5（前进）。这里负责网页按键事件和键名之间的换算，和显示给玩家的名字。

/** 设置页里直接能选的几个：冷门、好按、游戏里默认没用到 */
export const TALK_KEY_CHOICES: Array<{ key: string; label: string }> = [
  { key: "Backquote", label: "` 键（Tab 上面、1 左边）" },
  { key: "Mouse4", label: "鼠标侧键（后退）" },
  { key: "Mouse5", label: "鼠标侧键（前进）" },
  { key: "CapsLock", label: "Caps Lock" },
  { key: "CtrlRight", label: "右边的 Ctrl" },
];

const MODIFIERS: Record<string, string> = {
  ControlLeft: "Ctrl",
  ControlRight: "CtrlRight",
  AltLeft: "Alt",
  AltRight: "AltRight",
  ShiftLeft: "Shift",
  ShiftRight: "ShiftRight",
  MetaLeft: "Meta",
  MetaRight: "MetaRight",
};

/** uiohook 里有、名字和网页 e.code 一样的键 */
const SAME = new Set([
  "Backquote",
  "Minus",
  "Equal",
  "BracketLeft",
  "BracketRight",
  "Backslash",
  "Semicolon",
  "Quote",
  "Comma",
  "Period",
  "Slash",
  "CapsLock",
  "Tab",
  "Space",
  "Insert",
  "Delete",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "NumLock",
  "ScrollLock",
  "PrintScreen",
  "NumpadMultiply",
  "NumpadAdd",
  "NumpadSubtract",
  "NumpadDecimal",
  "NumpadDivide",
]);

/** 网页的按键事件 → 键名；不能用的键（Esc、Enter、退格）返回 null */
export function talkKeyFromCode(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return code;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  if (MODIFIERS[code]) return MODIFIERS[code];
  if (SAME.has(code)) return code;
  return null;
}

/** 网页的鼠标按键（3 = 后退侧键，4 = 前进侧键，1 = 中键）→ 键名；左右键不能用 */
export function talkKeyFromMouse(button: number): string | null {
  if (button === 3) return "Mouse4";
  if (button === 4) return "Mouse5";
  if (button === 1) return "Mouse3";
  return null;
}

/** 键名 → 网页 e.code（浮窗输入框里挡掉这个键打出的字用）；鼠标键返回 null */
export function codeOfTalkKey(name: string | null | undefined): string | null {
  if (!name || name.startsWith("Mouse")) return null;
  if (/^[A-Z]$/.test(name)) return `Key${name}`;
  if (/^[0-9]$/.test(name)) return `Digit${name}`;
  const mod = Object.entries(MODIFIERS).find(([, v]) => v === name);
  if (mod) return mod[0];
  return name;
}

/** 显示给玩家看的名字 */
export function talkKeyLabel(name: string | null | undefined): string {
  if (!name) return "不用";
  const choice = TALK_KEY_CHOICES.find((c) => c.key === name);
  if (choice) return name === "Backquote" ? "`" : choice.label;
  if (name === "Mouse3") return "鼠标中键";
  const mod: Record<string, string> = {
    Ctrl: "左 Ctrl",
    Alt: "左 Alt",
    AltRight: "右 Alt",
    Shift: "左 Shift",
    ShiftRight: "右 Shift",
    Meta: "Win 键",
    MetaRight: "右 Win 键",
  };
  return mod[name] ?? name;
}
