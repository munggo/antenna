#!/usr/bin/env -S uv run --quiet --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["mlx-whisper==0.4.3"]
# ///
"""음성 받아쓰기(브리지 server/voice.mjs 가 띄워 둔다). 한 줄에 요청 하나(JSON)를 받고 한 줄로 답한다.

요청: {"id": "...", "path": "음성 파일", "lang": "ko" | "en" | null, "hint": "힌트 문장"}
답:   {"id": "...", "text": "...", "ms": 걸린 밀리초, "peak": 가장 큰 소리} 또는 {"id": "...", "error": "..."}
띄운 뒤 첫 줄: {"ready": true, "ms": 모델을 띄우는 데 걸린 밀리초}(모델을 미리 띄워 첫 받아쓰기도 빠르게)

- 음성은 맥에 늘 있는 afconvert 로 16kHz 모노로 풀어 읽는다(ffmpeg 가 없어도 되게).
- 모델: mlx-community/whisper-large-v3-turbo(애플 실리콘 전용, 처음 한 번 약 1.5GB 를 받는다). PI_REMOTE_STT_MODEL 로 바꿀 수 있다.
- Whisper 는 말이 없는 녹음에 '감사합니다.'·'다음 영상에서 만나요.' 같은 글을 지어낸다(12-08 시험: 무음·잡음 모두,
  이 모델은 무음 확률도 0 으로 내서 그 값으로는 못 거름). 그래서 소리가 거의 없으면 받아쓰지 않고,
  결과가 그런 글 하나뿐이면 빈 글로 돌려준다. 말 앞뒤에 무음이 붙은 녹음에서는 지어내지 않았다.
"""
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import wave

import mlx_whisper
import numpy as np

MODEL = os.environ.get("PI_REMOTE_STT_MODEL") or "mlx-community/whisper-large-v3-turbo"
RATE = 16000
# 30ms 마디의 소리 세기(RMS) 가운데 가장 큰 값이 이보다 작으면 말이 없는 녹음으로 본다
# (조용한 방의 잡음은 0.001~0.005, 말소리는 0.05 이상)
QUIET = 0.006
# 말이 없을 때 지어내는 글(띄어쓰기·문장부호·대소문자를 빼고 견줌). 받아쓴 글 전체가 이것일 때만 버린다
INVENTED = {
    "감사합니다", "고맙습니다", "시청해주셔서감사합니다", "시청해주셔서고맙습니다", "다음영상에서만나요",
    "다음시간에만나요", "구독과좋아요부탁드립니다", "좋아요와구독부탁드립니다", "구독과좋아요알림설정부탁드립니다",
    "안녕히계세요", "thankyou", "thanks", "thanksforwatching", "thankyouforwatching", "bye", "you",
}
INVENTED_RE = re.compile(r"^(mbc|kbs|sbs|ytn|jtbc)뉴스.{0,8}입니다$")


def say(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def load_pcm(path: str) -> np.ndarray:
    """afconvert 로 16kHz 모노 16비트 WAV 로 풀어 -1~1 실수 배열로"""
    fd, wav = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    try:
        r = subprocess.run(["/usr/bin/afconvert", "-f", "WAVE", "-d", f"LEI16@{RATE}", "-c", "1", path, wav],
                           capture_output=True, timeout=120)
        if r.returncode != 0:
            raise ValueError("음성 파일을 풀지 못함: " + (r.stderr.decode("utf-8", "ignore").strip() or f"코드 {r.returncode}"))
        with wave.open(wav, "rb") as w:
            frames = w.readframes(w.getnframes())
        return np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
    finally:
        try:
            os.unlink(wav)
        except OSError:
            pass


def peak_rms(audio: np.ndarray) -> float:
    n = int(RATE * 0.03)
    k = len(audio) // n
    if k == 0:
        return float(np.sqrt((audio ** 2).mean())) if audio.size else 0.0
    return float(np.sqrt((audio[: k * n].reshape(k, n) ** 2).mean(axis=1)).max())


def invented(text: str, hint: str | None) -> bool:
    key = re.sub(r"[\s\W_]+", "", text).lower()
    if not key or key in INVENTED or INVENTED_RE.match(key):
        return True
    return bool(hint) and key == re.sub(r"[\s\W_]+", "", hint).lower()   # 힌트 문장을 그대로 내놓은 것


def sure(seg: dict) -> bool:
    """믿을 만한 마디인가. 12-08 시험: 말소리는 평균 로그 확률 -0.08~-0.22·압축비 0.75~1.25,
    잡음에서 지어낸 마디는 -2.37, 같은 글을 되풀이한 마디는 압축비 8.85, 문장부호뿐인 마디는 nan.
    문턱은 Whisper 의 기본값(-1.0, 2.4)"""
    lp = seg.get("avg_logprob")
    cr = seg.get("compression_ratio")
    if lp is None or lp != lp or lp < -1.0:
        return False
    return cr is None or cr <= 2.4


def transcribe(audio: np.ndarray, lang: str | None, hint: str | None) -> str:
    # 온도를 0 하나로: 기본값은 믿기 어려운 결과를 온도를 올려 다시 받아쓰는데, 잡음에서 그 재시도가 14초를 들여
    # 같은 숫자를 되풀이한 글을 냈다. 말소리의 결과는 재시도가 있든 없든 같았다(12-08 시험 11개)
    kw = {"path_or_hf_repo": MODEL, "condition_on_previous_text": False, "temperature": 0.0}
    if lang:
        kw["language"] = lang
    if hint:
        kw["initial_prompt"] = hint
    r = mlx_whisper.transcribe(audio, **kw)
    return "".join(s.get("text", "") for s in r.get("segments") or [] if sure(s)).strip()


def main() -> None:
    t0 = time.time()
    transcribe(np.zeros(RATE, dtype=np.float32), "ko", None)   # 모델을 미리 띄움(1초 무음)
    say({"ready": True, "ms": int((time.time() - t0) * 1000)})
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except ValueError:
            continue
        rid = req.get("id")
        t = time.time()
        try:
            audio = load_pcm(req["path"])
            peak = peak_rms(audio)
            text = ""
            if audio.size >= RATE // 5 and peak >= QUIET:   # 0.2초보다 짧거나 소리가 거의 없으면 받아쓰지 않음
                text = transcribe(audio, req.get("lang"), req.get("hint"))
                if invented(text, req.get("hint")):
                    text = ""
            say({"id": rid, "text": text, "ms": int((time.time() - t) * 1000), "peak": round(peak, 4)})
        except Exception as e:  # 한 요청이 실패해도 다음 요청은 받는다
            say({"id": rid, "error": f"{type(e).__name__}: {e}"[:300]})


if __name__ == "__main__":
    main()
