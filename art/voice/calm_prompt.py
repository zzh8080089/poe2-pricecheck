"""给 ZipVoice 挑一段「平稳」的提示音：Qwen3-TTS Base 照大肥鱼的固定参考音（ref/fish_ref.wav）
把提示语念 N 遍（temperature 0.7，句末加「好。」再切掉），挑念对、结尾完整、音高起伏最小的一条。
以前的配音项目量过：参考音越平稳，克隆出来的每句音高越稳。
用法：env -u all_proxy -u ALL_PROXY HF_HUB_OFFLINE=1 "$RADAR_TTS_TOOLS"/.venv/bin/python art/voice/calm_prompt.py <输出目录> [N]
"""
import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

sys.path.insert(0, str(Path(__file__).parent))
from tools_path import use_tts_tools  # noqa: E402  借用的 Qwen3-TTS 工具在哪，见 tools_path.py

use_tts_tools()
from voice_check import features  # noqa: E402
from asr_check import cer, norm  # noqa: E402
from refcut import fade, pause_before  # noqa: E402

BASE = "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-bf16"
HERE = Path(__file__).resolve().parent
PROMPT_TEXT = (HERE / "ref/fish_prompt.txt").read_text().strip()


def main():
    import mlx.core as mx
    import mlx_whisper
    from mlx_audio.tts.utils import load_model

    out = Path(sys.argv[1])
    n = int(sys.argv[2]) if len(sys.argv) > 2 else 8
    out.mkdir(parents=True, exist_ok=True)
    ref_text = (HERE / "ref/fish_ref.txt").read_text().strip()
    model = load_model(BASE)
    rows = {}
    for s in range(1, n + 1):
        mx.random.seed(100 + s)
        parts = [np.array(r.audio, np.float32) for r in model.generate(
            text=PROMPT_TEXT + "好。", ref_audio=str(HERE / "ref/fish_ref.wav"), ref_text=ref_text,
            lang_code="chinese", temperature=0.7)]
        wav = np.concatenate(parts)
        sr = model.sample_rate
        raw = out / f"p{s}.raw.wav"
        sf.write(raw, wav, sr)
        r = mlx_whisper.transcribe(str(raw), path_or_hf_repo="mlx-community/whisper-large-v3-turbo",
                                   language="zh", word_timestamps=True)
        words = [w for seg in r["segments"] for w in seg["words"]]
        heard = "".join(w["word"] for w in words)
        cut_t = pause_before(wav, sr, words[-1]["start"] + 0.05) if words and "好" in words[-1]["word"] else None
        if not cut_t:
            rows[f"p{s}"] = {"heard": heard, "ok": False}
            print(s, heard, "no cut", flush=True)
            continue
        body = fade(wav[: int(cut_t * sr)], sr)
        sf.write(out / f"p{s}.wav", body, sr)
        f = features(body, sr, floor=150)
        c = cer(norm(PROMPT_TEXT), norm(heard)[:-1] if norm(heard).endswith("好") else norm(heard))
        rows[f"p{s}"] = {"heard": heard, "cer": round(c, 3), "ok": c == 0, "pitch_st": round(f["pitch_st"], 2),
                         "range_st": round(f["pitch_range"], 2), "dur": round(f["dur"], 2)}
        print(s, json.dumps(rows[f"p{s}"], ensure_ascii=False), flush=True)
    ok = {k: v for k, v in rows.items() if v.get("ok")}
    best = min(ok, key=lambda k: ok[k]["range_st"]) if ok else None
    (out / "calm.json").write_text(json.dumps({"best": best, "rows": rows}, ensure_ascii=False, indent=1))
    print("best", best, ok.get(best))


if __name__ == "__main__":
    main()
