// 估算每次对话花了多少钱，显示在助手窗口上，让玩家心里有数。
// 价格抄自 DeepSeek 官网「模型 & 价格」页（2026-11-24，deepseek-flash，元 / 百万 token）。
// 北京时间工作日 9:00–12:00、14:00–18:00 是高峰时段，其余时间（含周末）半价。
// 法定节假日也是半价，这里算不出来，按工作日算，所以节假日会估高一点。

export const PRICE_YUAN_PER_M = Object.freeze({
  peak: { hit: 0.04, miss: 2, output: 8 },
  offPeak: { hit: 0.02, miss: 1, output: 4 },
});

/** 这一刻是不是 DeepSeek 的高峰时段（按北京时间）。 */
export function isPeak(at: Date): boolean {
  const bj = new Date(at.getTime() + 8 * 3600 * 1000);
  const day = bj.getUTCDay();
  if (day === 0 || day === 6) return false;
  const h = bj.getUTCHours() + bj.getUTCMinutes() / 60;
  return (h >= 9 && h < 12) || (h >= 14 && h < 18);
}

export interface TokenUsage {
  /** 发过去的全部 token（含命中缓存的） */
  inputTokens: number;
  /** 其中命中缓存的 */
  cacheReadTokens: number;
  outputTokens: number;
}

export const ZERO_USAGE: Readonly<TokenUsage> = Object.freeze({
  inputTokens: 0,
  cacheReadTokens: 0,
  outputTokens: 0,
});

/** 一次请求花的钱（元）。 */
export function costYuan(u: TokenUsage, at: Date = new Date()): number {
  const p = isPeak(at) ? PRICE_YUAN_PER_M.peak : PRICE_YUAN_PER_M.offPeak;
  const input = Math.max(0, u.inputTokens);
  const hit = Math.min(Math.max(0, u.cacheReadTokens), input);
  const miss = input - hit;
  return (
    (hit * p.hit + miss * p.miss + Math.max(0, u.outputTokens) * p.output) / 1e6
  );
}

/** 「0.36 分钱」「1.2 角」「1.50 元」这样的写法。 */
export function fmtYuan(yuan: number): string {
  if (!Number.isFinite(yuan) || yuan <= 0) return "0 分钱";
  const fen = yuan * 100;
  if (fen < 10) return `${fen.toFixed(fen < 1 ? 2 : 1)} 分钱`;
  if (yuan < 1) return `${(yuan * 10).toFixed(1)} 角`;
  return `${yuan.toFixed(2)} 元`;
}

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    outputTokens: a.outputTokens + b.outputTokens,
  };
}
