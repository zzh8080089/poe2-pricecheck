// 雷达版：大肥鱼念出来的声音，播放前再整理一下（voice-worker.ts 和做语音包的 art/voice/gen_takes.js 都用这里）。
// ZipVoice 每次念的音高会差两个半音左右，听起来忽高忽低：量出这一句的音高，偏离大肥鱼的平均音高太多就拉回来，
// 用 TD-PSOLA（按一个个声门周期挪），共振峰不变，所以音色不变；音量也统一到同一个响度。

/** 每 10 毫秒一帧 */
export const HOP_SEC = 0.01;

/**
 * 基频（Hz），每 HOP_SEC 一帧，没声音或者不是浊音的帧是 0。
 * YIN（累积平均归一化差分），女声范围 140～600 Hz；先降到 12 kHz 左右再算，快一些。
 * 大肥鱼的声音在 300 Hz 上下：csr 项目那种谐波求和的量法（给男声用的）会把它错量低五六个半音，
 * 用 Praat 的自相关量法对过，这个和 Praat 差不到一个半音。
 */
export function pitchTrack(
  x: Float32Array,
  sr: number,
  fmin = 140,
  fmax = 600,
): Float32Array {
  const step = Math.max(1, Math.floor(sr / 12000));
  const fs = sr / step;
  const m = Math.floor(x.length / step);
  const y = new Float32Array(m);
  for (let i = 0; i < m; i++) {
    let s = 0;
    for (let j = 0; j < step; j++) s += x[i * step + j];
    y[i] = s / step;
  }
  const W = Math.round(fs * 0.03);
  const tauMin = Math.max(2, Math.floor(fs / fmax));
  const tauMax = Math.ceil(fs / fmin);
  const hop = Math.round(fs * HOP_SEC);
  const frames = Math.floor(x.length / sr / HOP_SEC);
  const f0 = new Float32Array(frames);
  // 太小声的帧不算（比最响的一帧低 35 dB）
  let peak = 0;
  const rms = new Float32Array(frames);
  for (let k = 0; k < frames; k++) {
    const s0 = k * hop;
    let e = 0;
    let n = 0;
    for (let j = s0; j < Math.min(m, s0 + W); j++, n++) e += y[j] * y[j];
    rms[k] = Math.sqrt(e / Math.max(1, n));
    if (rms[k] > peak) peak = rms[k];
  }
  const floor = peak * 10 ** (-35 / 20);
  const d = new Float32Array(tauMax + 2);
  for (let k = 0; k < frames; k++) {
    const s0 = k * hop;
    if (rms[k] < floor || s0 + W + tauMax + 1 >= m) continue;
    d[0] = 1;
    let cum = 0;
    for (let tau = 1; tau <= tauMax + 1; tau++) {
      let s = 0;
      for (let j = 0; j < W; j++) {
        const v = y[s0 + j] - y[s0 + j + tau];
        s += v * v;
      }
      cum += s;
      d[tau] = cum > 0 ? (s * tau) / cum : 1;
    }
    // 第一个低于阈值的谷底；没有就看最低点够不够低
    let best = -1;
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (d[tau] < 0.15) {
        while (tau + 1 <= tauMax && d[tau + 1] < d[tau]) tau++;
        best = tau;
        break;
      }
    }
    if (best < 0) {
      let lo = tauMin;
      for (let tau = tauMin; tau <= tauMax; tau++) if (d[tau] < d[lo]) lo = tau;
      if (d[lo] < 0.3) best = lo;
    }
    if (best < 0) continue;
    // 抛物线插值，取到小数的周期
    const a = d[best - 1];
    const b = d[best];
    const c = d[best + 1];
    const den = a - 2 * b + c;
    const t = den > 0 ? best + (0.5 * (a - c)) / den : best;
    f0[k] = fs / t;
  }
  // 五帧中值滤波：去掉零星的跳点（不改没声的帧）
  const out = new Float32Array(frames);
  for (let k = 0; k < frames; k++) {
    if (!f0[k]) continue;
    const win: number[] = [];
    for (let j = Math.max(0, k - 2); j <= Math.min(frames - 1, k + 2); j++) {
      if (f0[j]) win.push(f0[j]);
    }
    win.sort((p, q) => p - q);
    out[k] = win[win.length >> 1];
  }
  return out;
}

/** 整句的音高（有声帧的中位数，Hz；和 voice_check 一样只算 150 Hz 以上）；有声的帧太少返回 0 */
export function medianPitch(f0: Float32Array, floor = 150): number {
  const v = Array.from(f0).filter((x) => x > floor);
  if (v.length < 10) return 0;
  v.sort((a, b) => a - b);
  return v[v.length >> 1];
}

/**
 * TD-PSOLA 移音高：ratio > 1 升高。按声门周期找分析点（每个周期的波峰），
 * 合成时按新的周期间隔把一个个两周期长的汉宁窗片段叠回去；清音照原样叠。长度不变。
 */
export function shiftPitch(
  x: Float32Array,
  sr: number,
  f0: Float32Array,
  ratio: number,
): Float32Array {
  const n = x.length;
  if (Math.abs(ratio - 1) < 1e-3 || n === 0) return x.slice();
  const f0At = (i: number) =>
    f0[Math.min(f0.length - 1, Math.max(0, Math.floor(i / sr / HOP_SEC)))] ?? 0;
  const uv = Math.round(sr * 0.005);
  // 找波峰用滤掉高频的波形（大约只剩基频）：一个周期里只剩一个峰，分析点不会在两个峰之间来回跳
  const voicedF0 = Array.from(f0).filter((v) => v > 0);
  voicedF0.sort((a, b) => a - b);
  const typical = voicedF0[voicedF0.length >> 1] || 200;
  const span = Math.max(1, Math.round(sr / typical / 2));
  const lp = new Float32Array(n);
  {
    let acc = 0;
    for (let j = 0; j < n; j++) {
      acc += x[j];
      if (j >= span) acc -= x[j - span];
      lp[Math.max(0, j - (span >> 1))] = acc / span;
    }
  }

  // 1) 分析点
  const pos: number[] = [];
  const per: number[] = [];
  const voiced: boolean[] = [];
  let i = 0;
  while (i < n) {
    const f = f0At(i);
    if (f > 0) {
      const T = sr / f;
      const prevVoiced = voiced.length > 0 && voiced[voiced.length - 1];
      const lo = prevVoiced ? Math.round(pos[pos.length - 1] + 0.7 * T) : i;
      const hi = Math.min(
        n,
        prevVoiced
          ? Math.round(pos[pos.length - 1] + 1.3 * T)
          : Math.round(i + T),
      );
      let best = lo;
      for (let j = lo; j < hi; j++) if (lp[j] > lp[best]) best = j;
      if (best <= (pos[pos.length - 1] ?? -1))
        best = (pos[pos.length - 1] ?? -1) + 1;
      if (best >= n) break;
      pos.push(best);
      per.push(T);
      voiced.push(true);
      i = Math.round(best + 0.7 * T);
    } else {
      pos.push(i);
      per.push(uv);
      voiced.push(false);
      i += uv;
    }
  }
  if (!pos.length) return x.slice();

  // 2) 合成
  const out = new Float32Array(n);
  const wsum = new Float32Array(n);
  let k = 0;
  let t = pos[0];
  while (t < n) {
    while (
      k + 1 < pos.length &&
      Math.abs(pos[k + 1] - t) <= Math.abs(pos[k] - t)
    )
      k++;
    const T = per[k];
    const half = Math.max(2, Math.round(voiced[k] ? T : uv * 2));
    const c = pos[k];
    const at = Math.round(t);
    for (let j = -half; j < half; j++) {
      const src = c + j;
      const dst = at + j;
      if (src < 0 || src >= n || dst < 0 || dst >= n) continue;
      const w = 0.5 - 0.5 * Math.cos((Math.PI * (j + half)) / half);
      out[dst] += x[src] * w;
      wsum[dst] += w;
    }
    t += voiced[k] ? T / ratio : uv;
  }
  for (let j = 0; j < n; j++)
    out[j] = wsum[j] > 0.05 ? out[j] / Math.max(wsum[j], 0.5) : 0;
  return out;
}

/**
 * 把一句的音高往大肥鱼的平均音高拉：偏离不到 keepSt 个半音不动（留一点语气），
 * 超过的部分拉回来，一次最多挪 maxSt 个半音。返回整理后的声音和挪了多少半音。
 */
export function steadyPitch(
  x: Float32Array,
  sr: number,
  targetHz: number,
  keepSt = 1,
  maxSt = 4,
): { samples: Float32Array; shiftSt: number; pitchHz: number } {
  const f0 = pitchTrack(x, sr);
  const med = medianPitch(f0);
  if (!med || !targetHz) return { samples: x, shiftSt: 0, pitchHz: med };
  const dev = 12 * Math.log2(med / targetHz);
  let shift = 0;
  if (dev > keepSt) shift = -(dev - keepSt);
  else if (dev < -keepSt) shift = -(dev + keepSt);
  shift = Math.max(-maxSt, Math.min(maxSt, shift));
  if (Math.abs(shift) < 0.2) return { samples: x, shiftSt: 0, pitchHz: med };
  return {
    samples: shiftPitch(x, sr, f0, 2 ** (shift / 12)),
    shiftSt: shift,
    pitchHz: med,
  };
}

/** 音量统一：有声部分的均方根调到 targetDb，峰值不超过 -1.5 dBFS */
export function evenLoudness(
  x: Float32Array,
  sr: number,
  targetDb = -20,
): Float32Array {
  const hop = Math.round(sr * HOP_SEC);
  const frames = Math.floor(x.length / hop);
  if (!frames) return x;
  const db = new Float32Array(frames);
  let top = -200;
  for (let k = 0; k < frames; k++) {
    let s = 0;
    for (let j = k * hop; j < (k + 1) * hop; j++) s += x[j] * x[j];
    db[k] = 10 * Math.log10(s / hop + 1e-18);
    if (db[k] > top) top = db[k];
  }
  let sum = 0;
  let cnt = 0;
  for (let k = 0; k < frames; k++) {
    if (db[k] <= top - 30) continue;
    for (let j = k * hop; j < (k + 1) * hop; j++) sum += x[j] * x[j];
    cnt += hop;
  }
  if (!cnt) return x;
  const now = 10 * Math.log10(sum / cnt + 1e-18);
  let gain = 10 ** ((targetDb - now) / 20);
  let peak = 0;
  for (let j = 0; j < x.length; j++) peak = Math.max(peak, Math.abs(x[j]));
  const limit = 10 ** (-1.5 / 20);
  if (peak * gain > limit) gain = limit / peak;
  const out = new Float32Array(x.length);
  for (let j = 0; j < x.length; j++) out[j] = x[j] * gain;
  return out;
}
