"""大肥鱼的候选参考音：Qwen3-TTS VoiceDesign 按几种描述各录几条，只用来定音色（声音设计每次调用声音都会变，只用来录参考音）。
用法（Qwen3-TTS 工具的 venv，离线；见 tools_path.py）：
  env -u all_proxy -u ALL_PROXY HF_HUB_OFFLINE=1 "$RADAR_TTS_TOOLS"/.venv/bin/python design.py <输出目录> [每种几条]
"""
import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

DESIGN_MODEL = "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-bf16"

# 参考音念的话：平稳、口语，带大肥鱼自己的身份，句末多加一个字（「好。」）方便切掉被吞的尾音
REF_TEXT = (
    "我是大肥鱼，平时就待在你屏幕的角落里。你打图的时候，我帮你看看市场，"
    "顺便盯着交易站上的好东西。想问什么，按一下键跟我说就行，我尽量说得简短一点。"
)

VOICES = {
    "A": "可爱的年轻女孩，声音甜、清亮，稍微有点奶声奶气。说话平稳自然，像平时聊天，不要播音腔。",
    "B": "年轻女孩，声音软软糯糯，偏可爱，有一点呆萌。说话平稳自然，像平时聊天，不要播音腔。",
    "C": "少女的声音，明亮、干净，带一点俏皮。说话平稳自然，像平时聊天，不要播音腔。",
}


def main():
    out = Path(sys.argv[1])
    seeds = int(sys.argv[2]) if len(sys.argv) > 2 else 2
    out.mkdir(parents=True, exist_ok=True)
    import mlx.core as mx
    from mlx_audio.tts.utils import load_model

    model = load_model(DESIGN_MODEL)
    meta = {"ref_text": REF_TEXT, "voices": VOICES, "takes": {}}
    for v, instruct in VOICES.items():
        for s in range(1, seeds + 1):
            name = f"{v}_s{s}"
            if (out / f"{name}.wav").exists():
                continue
            mx.random.seed(s)
            parts = [
                np.array(r.audio, np.float32)
                for r in model.generate(
                    text=REF_TEXT + "好。", instruct=instruct, lang_code="chinese", temperature=0.7
                )
            ]
            wav = np.concatenate(parts)
            sf.write(out / f"{name}.wav", wav, model.sample_rate)
            meta["takes"][name] = {"seconds": round(len(wav) / model.sample_rate, 2)}
            print(name, meta["takes"][name], flush=True)
    (out / "design.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
