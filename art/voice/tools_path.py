"""借用的语音工具在哪：用环境变量指定，不写死在脚本里。

- RADAR_TTS_TOOLS：Qwen3-TTS 的工具文件夹（里面有 tts.py、asr_check.py、voice_check.py），只读引用，不改它们。
  这些脚本都用它的 venv 跑：「$RADAR_TTS_TOOLS/.venv/bin/python」。
- RADAR_EXTRA_SITE_PACKAGES（可选）：另一个 venv 的 site-packages，pick.py 要从那里用 pypinyin 和 parselmouth；
  这两个装在同一个 venv 里就不用设。
"""
import os
import sys


def use_tts_tools() -> None:
    tools = os.environ.get("RADAR_TTS_TOOLS")
    if not tools:
        sys.exit("先设环境变量 RADAR_TTS_TOOLS：Qwen3-TTS 工具（tts.py、asr_check.py、voice_check.py）所在的文件夹")
    sys.path.insert(0, tools)
    extra = os.environ.get("RADAR_EXTRA_SITE_PACKAGES")
    if extra:
        sys.path.append(extra)
