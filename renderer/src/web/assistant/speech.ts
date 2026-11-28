// 大肥鱼要念的那一句，先整理成好念的样子：去掉 Markdown 和表情，数字换成汉字（6000 → 六千），
// 范围号换成「到」。发音模型对阿拉伯数字和符号常常念错，所以在这边换好再交给它。

const DIGITS = "零一二三四五六七八九";
const SMALL = ["", "十", "百", "千"];
const BIG = ["", "万", "亿"];
/** 这些量词前面的 2 念「两」 */
const LIANG_BEFORE = /^[个件条次天块张把颗种份位只件倍层格]/;

/** 一万以内（0～9999）的整数按位念，比如 2004 → 两千零四，15 → 十五。 */
function under10k(n: number, leading: boolean): string {
  let out = "";
  let zero = false;
  for (let p = 3; p >= 0; p--) {
    const d = Math.floor(n / 10 ** p) % 10;
    if (d === 0) {
      if (out) zero = true;
      continue;
    }
    if (zero) out += "零";
    zero = false;
    // 十几开头念「十五」不念「一十五」；千、百位上的 2 念「两」
    if (p === 1 && d === 1 && !out && leading) out += "十";
    else out += (d === 2 && p >= 2 ? "两" : DIGITS[d]) + SMALL[p];
  }
  return out;
}

/** 整数念成汉字：6000 → 六千，12000 → 一万两千，100000000 → 一亿。 */
export function intToChinese(n: number): string {
  if (!Number.isFinite(n) || n < 0) return String(n);
  if (n === 0) return "零";
  const groups: number[] = [];
  let x = Math.floor(n);
  while (x > 0) {
    groups.push(x % 10000);
    x = Math.floor(x / 10000);
  }
  if (groups.length > BIG.length) return String(n);
  let out = "";
  let needZero = false;
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (g === 0) {
      if (out) needZero = true;
      continue;
    }
    if (out && (needZero || g < 1000)) out += "零";
    needZero = false;
    let part = under10k(g, !out);
    // 「两万」「两亿」：整组只有一个 2 的时候
    if (g === 2 && i > 0) part = "两";
    out += part + BIG[i];
  }
  return out;
}

/** 一个数字（可以带小数）念成汉字：1.5 → 一点五，0.25 → 零点二五。 */
export function numberToChinese(s: string): string {
  const [int, frac] = s.replace(/,/g, "").split(".");
  let out = intToChinese(Number(int || "0"));
  if (frac) out += "点" + [...frac].map((d) => DIGITS[Number(d)]).join("");
  return out;
}

/** 整理一句要念的话。 */
export function speechText(line: string): string {
  let t = line
    // Markdown：加粗、代码、链接只留文字
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|`|~~/g, "")
    .replace(/^\s*(>\s*)+/, "")
    // 表情和图标
    // 表情符号和图形符号（⏰ ✓ ★ 这些）不念
    .replace(
      /\p{Extended_Pictographic}|[\u{2600}-\u{27BF}]|\u{FE0F}|\u{200D}/gu,
      "",
    )
    .replace(/\s+/g, " ")
    .trim();
  // 范围：6000-7000、6000～7000 → 六千到七千
  t = t.replace(
    /(\d[\d,.]*)\s*[-~～—–]+\s*(\d[\d,.]*)/g,
    (_, a: string, b: string) => `${a}到${b}`,
  );
  // 百分比：30% → 百分之三十
  t = t.replace(
    /(\d[\d,.]*)\s*%/g,
    (_, a: string) => `百分之${numberToChinese(a)}`,
  );
  // 2.3万 → 二点三万；别的数字按位念；量词前面的 2 念「两」
  t = t.replace(/\d[\d,]*(?:\.\d+)?/g, (m, offset: number, all: string) => {
    const next = all.slice(offset + m.length).trimStart();
    if (m === "2" && LIANG_BEFORE.test(next)) return "两";
    return numberToChinese(m);
  });
  // 数字和汉字之间的空格念的时候没用
  t = t.replace(/(?<=[一-鿿]) (?=[一-鿿])/g, "");
  // 太长的只念前面一截（气泡里也只显示一句）
  return t.length > 60 ? t.slice(0, 60) : t;
}
