"""大肥鱼语音包第 2 步：给每句的几条打分、挑一条、压成 Opus 放进查价器。
- 不给词表听写（mlx Whisper），按带声调的拼音比对，念错的不要；
- 「好」没切干净的不要（gen_takes.js 已经在停顿处切过，切不了的那条没有 cut 文件）；
- 剩下的按音高、明暗、语速、和参考音的音色相似度，挑最接近这个角色平均的一条；
- 音量统一，存成不压缩的 16 位 WAV（压成 Opus 玩家听着「面目全非」），写清单 lines.json；最后报各句之间音高的标准差和跨度。
用法（Qwen3-TTS 工具的 venv，离线；还要 pypinyin 和 parselmouth，见 tools_path.py）：
  env -u all_proxy -u ALL_PROXY HF_HUB_OFFLINE=1 "$RADAR_TTS_TOOLS"/.venv/bin/python art/voice/pick.py <gen_takes 的输出目录>
"""
import json
import re
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

from tools_path import use_tts_tools  # noqa: E402  借用的 Qwen3-TTS 工具在哪，见 tools_path.py

use_tts_tools()
from voice_check import features, load_encoder  # noqa: E402  只读引用
from pypinyin import Style, lazy_pinyin  # noqa: E402
import parselmouth  # noqa: E402  Praat 量音高

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
OUT = ROOT / "renderer/public/voice/fish"
WHISPER = "mlx-community/whisper-large-v3-turbo"
PUNCT = re.compile(r"[\s，。！？；：、,.!?;:\"'“”‘’《》（）()·\-—…~～]+")
# 语气词的声调不比（「啦」「了」「吧」念轻声还是本调都对）
PARTICLES = set("啦了吧呢哦啊呀嘛哈哟")
TARGET_DB = -20.0
PEAK = 10 ** (-1.5 / 20)


def syllables(text):
    t = PUNCT.sub("", text)
    out = []
    for ch, py in zip(t, lazy_pinyin(t, style=Style.TONE3, neutral_tone_with_five=True)):
        out.append(py.rstrip("012345") if ch in PARTICLES else py)
    return out


def per(want, got):
    """带声调拼音的错误率（编辑距离 / 字数）；语气词只比拼音不比声调（syllables 里已经去掉了它们的声调）。"""
    a, b = syllables(want), syllables(got)
    d = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        prev, d[0] = d[0], i
        for j, y in enumerate(b, 1):
            same = x == y or (x.rstrip("012345") == x and x == y.rstrip("012345"))
            cur = min(d[j] + 1, d[j - 1] + 1, prev + (0 if same else 1))
            prev, d[j] = d[j], cur
    return d[len(b)] / max(1, len(a))


def praat_pitch(wav, sr, floor=150, ceil=600):
    """音高中位数（半音，以 100 Hz 为 0）：Praat 的自相关，适合大肥鱼这种 300 Hz 上下的高女声。"""
    snd = parselmouth.Sound(wav.astype(np.float64), sampling_frequency=sr)
    f = snd.to_pitch_ac(time_step=0.01, pitch_floor=floor, pitch_ceiling=ceil).selected_array["frequency"]
    f = f[f > 0]
    return float(np.median(12 * np.log2(f / 100))) if len(f) >= 5 else float("nan")


def voiced_rms_db(wav, sr):
    hop = int(sr * 0.01)
    fr = wav[: len(wav) // hop * hop].reshape(-1, hop)
    rms = np.sqrt((fr ** 2).mean(1) + 1e-12)
    db = 20 * np.log10(rms)
    on = db > db.max() - 30
    return float(20 * np.log10(np.sqrt((fr[on] ** 2).mean()) + 1e-12))


def normalize(wav, sr):
    g = 10 ** ((TARGET_DB - voiced_rms_db(wav, sr)) / 20)
    out = wav * g
    peak = np.abs(out).max()
    if peak > PEAK:
        out *= PEAK / peak
    return out.astype(np.float32)


def resample24(wav, sr):
    if sr != 24000:
        n = int(round(len(wav) * 24000 / sr))
        wav = np.interp(np.linspace(0, len(wav) - 1, n), np.arange(len(wav)), wav).astype(np.float32)
    # 音色编码器要至少一秒多的声音：太短的句子（「哎呀！」）两边补静音
    if len(wav) < 36000:
        pad = (36000 - len(wav)) // 2
        wav = np.pad(wav, (pad, 36000 - len(wav) - pad))
    return wav


def main():
    import mlx_whisper

    takes = Path(sys.argv[1])
    lines = json.loads((HERE / "lines.json").read_text())
    _, embed = load_encoder()
    ref, rsr = sf.read(HERE / "ref/fish_ref.wav", dtype="float32")
    ref_emb = embed(resample24(ref, rsr))
    ref_feat = {"pitch_st": praat_pitch(ref, rsr)}

    rows = []
    for line in lines:
        for p in sorted((takes / "cut").glob(f"{line['id']}__t*.wav")):
            wav, sr = sf.read(p, dtype="float32")
            if len(wav) < 0.25 * sr:  # 切得只剩一点点：不要
                continue
            heard = mlx_whisper.transcribe(str(p), path_or_hf_repo=WHISPER, language="zh")["text"].strip()
            e = per(line["text"], heard)
            hao_left = PUNCT.sub("", heard).endswith("好") and not PUNCT.sub("", line["text"]).endswith("好")
            f = features(wav, sr, floor=150)
            f["pitch_st"] = praat_pitch(wav, sr)
            n_syl = len(syllables(line["text"]))
            rows.append({
                "line": line["id"], "take": p.stem, "heard": heard, "per": round(float(e), 3),
                "hao_left": bool(hao_left), "pitch_st": round(f["pitch_st"], 2), "bright": round(f["bright_hz"], 1),
                "rate": round(n_syl / max(0.3, f["dur"]), 2), "dur": round(f["dur"], 2),
                "sim": round(float(embed(resample24(wav, sr)) @ ref_emb), 4),
            })
            r = rows[-1]
            print(r["take"], r["heard"], "per", r["per"], "pitch", r["pitch_st"], "sim", r["sim"], flush=True)
    (takes / "scores.json").write_text(json.dumps(rows, ensure_ascii=False, indent=1))

    def passes(r):
        short = len(syllables(next(l["text"] for l in lines if l["id"] == r["line"]))) <= 4
        return not r["hao_left"] and r["pitch_st"] == r["pitch_st"] and r["per"] <= (0.0 if short else 0.15)

    ok = [r for r in rows if passes(r)]
    keys = ["pitch_st", "bright", "rate", "sim"]
    mu = {k: np.mean([r[k] for r in ok]) for k in keys}
    sd = {k: np.std([r[k] for r in ok]) + 1e-6 for k in keys}

    # 音高最要紧（同一个人说话，音高不能忽高忽低），权重加倍
    weight = {"pitch_st": 2.0, "bright": 1.0, "rate": 1.0, "sim": 1.0}

    def dist(r):
        return sum((weight[k] * (r[k] - mu[k]) / sd[k]) ** 2 for k in keys) ** 0.5

    OUT.mkdir(parents=True, exist_ok=True)
    chosen, missing = {}, []
    for line in lines:
        cands = sorted([r for r in ok if r["line"] == line["id"]], key=dist)
        if not cands:
            missing.append(line["id"])
            continue
        best = cands[0]
        chosen[line["id"]] = best
        wav, sr = sf.read(takes / "cut" / f"{best['take']}.wav", dtype="float32")
        # 不压缩：玩家听过压成 Opus 的，说「压了之后面目全非」（2026-11-27）。只把音量调到一样，存 16 位 WAV
        sf.write(OUT / f"{line['id']}.wav", normalize(wav, sr), sr, subtype="PCM_16")
    manifest = {"cues": {}, "text": {}}
    for line in lines:
        if line["id"] in chosen:
            manifest["cues"].setdefault(line["cue"], []).append(line["id"])
            manifest["text"][line["id"]] = line["text"]
    (OUT / "lines.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n")

    ps = np.array([r["pitch_st"] for r in chosen.values()])
    report = {
        "takes": len(rows), "passed": len(ok), "lines": len(lines), "chosen": len(chosen), "missing": missing,
        "ref_pitch_st": round(ref_feat["pitch_st"], 2),
        "pitch_mean_st": round(float(ps.mean()), 2), "pitch_sd_st": round(float(ps.std()), 2),
        "pitch_span_st": round(float(ps.max() - ps.min()), 2),
        "sim_mean": round(float(np.mean([r["sim"] for r in chosen.values()])), 4),
        "chosen": {k: {kk: v[kk] for kk in ("take", "heard", "per", "pitch_st", "sim", "rate")} for k, v in chosen.items()},
    }
    (HERE / "pack-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n")
    print(json.dumps({k: v for k, v in report.items() if k != "chosen"}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
