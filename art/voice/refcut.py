"""第 1 步：候选参考音听写一遍（不给词表），量音高，切掉句末多加的「好」，再切出给 ZipVoice 用的短提示音。
用法：env -u all_proxy -u ALL_PROXY HF_HUB_OFFLINE=1 "$RADAR_TTS_TOOLS"/.venv/bin/python refcut.py <design 目录>
输出：<design>/cut/<名字>.wav（整段，去掉「好」）、<名字>.prompt.wav（前两句）、metrics.json
"""
import json
import re
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

from tools_path import use_tts_tools  # noqa: E402  借用的 Qwen3-TTS 工具在哪，见 tools_path.py

use_tts_tools()
from voice_check import features  # noqa: E402  只读引用
from asr_check import cer, norm  # noqa: E402

WHISPER = "mlx-community/whisper-large-v3-turbo"


def frames_db(wav, sr, hop=0.01):
    n = int(sr * hop)
    fr = wav[: len(wav) // n * n].reshape(-1, n)
    return 20 * np.log10(np.sqrt((fr ** 2).mean(1)) + 1e-9)


def pause_before(wav, sr, t, search=0.6, min_gap=0.04, hop=0.01):
    """t 之前 search 秒内，最靠近 t 的一段 ≥ min_gap 的停顿，返回停顿中间的时间；找不到返回 None。"""
    db = frames_db(wav, sr, hop)
    thr = db.max() - 38
    i1 = min(len(db) - 1, int(t / hop))
    i0 = max(0, int((t - search) / hop))
    best = None
    run = 0
    for i in range(i1, i0 - 1, -1):
        if db[i] < thr:
            run += 1
            if run * hop >= min_gap:
                best = (i + run / 2) * hop
        else:
            if best is not None:
                return best
            run = 0
    return best


def fade(wav, sr, tail=0.03):
    out = wav.copy()
    f = int(tail * sr)
    out[-f:] *= np.linspace(1, 0, f)
    return out


def main():
    import mlx_whisper

    d = Path(sys.argv[1])
    meta = json.loads((d / "design.json").read_text())
    ref = meta["ref_text"]
    out = d / "cut"
    out.mkdir(exist_ok=True)
    table = {}
    for p in sorted(d.glob("?_s*.wav")):
        wav, sr = sf.read(p, dtype="float32")
        r = mlx_whisper.transcribe(str(p), path_or_hf_repo=WHISPER, language="zh", word_timestamps=True)
        words = [w for s in r["segments"] for w in s["words"]]
        text = "".join(w["word"] for w in words)
        # 句末的「好」：最后一个词里有「好」就在它前面的停顿处切
        last = words[-1] if words else None
        cut_t = None
        if last and "好" in last["word"]:
            cut_t = pause_before(wav, sr, last["start"] + 0.05)
        full = fade(wav[: int((cut_t or len(wav) / sr) * sr)], sr)
        # 前两句（到「好东西。」）给 ZipVoice 当提示音
        acc = ""
        prompt_end = None
        for w in words:
            acc += w["word"]
            if "东西" in norm(acc) and prompt_end is None and norm(acc).endswith(norm("好东西")):
                prompt_end = w["end"]
        prompt_t = pause_before(wav, sr, prompt_end + 0.35, search=0.45) if prompt_end else None
        prompt = fade(wav[: int((prompt_t or prompt_end or 6.0) * sr) + int(0.05 * sr)], sr) if prompt_end else None
        sf.write(out / f"{p.stem}.wav", full, sr)
        if prompt is not None:
            sf.write(out / f"{p.stem}.prompt.wav", prompt, sr)
        f = features(full, sr, floor=150)
        heard = norm(text)
        table[p.stem] = {
            "heard": text,
            "cer": round(cer(norm(ref + "好"), heard), 3),
            "cut_at": cut_t,
            "seconds": round(len(full) / sr, 2),
            "prompt_seconds": round(len(prompt) / sr, 2) if prompt is not None else None,
            **{k: round(v, 2) for k, v in f.items()},
        }
        print(p.stem, json.dumps(table[p.stem], ensure_ascii=False), flush=True)
    (out / "metrics.json").write_text(json.dumps(table, ensure_ascii=False, indent=1))
    (out / "prompt_text.txt").write_text(
        "我是大肥鱼，平时就待在你屏幕的角落里。你打图的时候，我帮你看看市场，顺便盯着交易站上的好东西。"
    )


if __name__ == "__main__":
    main()
