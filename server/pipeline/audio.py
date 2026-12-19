"""Audio extraction & media probing using ffmpeg/ffprobe."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path


def _require_bin(name: str) -> str:
    path = shutil.which(name)
    if not path:
        raise RuntimeError(f"Không tìm thấy '{name}' trong PATH. Hãy cài ffmpeg.")
    return path


def probe_media(media_path: Path) -> dict:
    """Return basic media metadata: duration (float seconds), width, height, has_audio, has_video."""
    ffprobe = _require_bin("ffprobe")
    cmd = [
        ffprobe,
        "-v", "error",
        "-show_format",
        "-show_streams",
        "-print_format", "json",
        str(media_path),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", check=False)
    if res.returncode != 0:
        raise RuntimeError(f"ffprobe thất bại: {res.stderr.strip()}")
    data = json.loads(res.stdout or "{}")
    fmt = data.get("format") or {}
    streams = data.get("streams") or []
    duration = float(fmt.get("duration") or 0.0)
    has_audio = any(s.get("codec_type") == "audio" for s in streams)
    vstream = next((s for s in streams if s.get("codec_type") == "video"), None)
    return {
        "duration": round(duration, 3),
        "has_audio": has_audio,
        "has_video": vstream is not None,
        "width": int(vstream.get("width") or 0) if vstream else 0,
        "height": int(vstream.get("height") or 0) if vstream else 0,
    }


def extract_wav_16k(media_path: Path, out_wav: Path) -> Path:
    """Extract 16kHz mono 16-bit PCM WAV required by FunASR and faster-whisper."""
    ffmpeg = _require_bin("ffmpeg")
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        ffmpeg,
        "-y",
        "-i", str(media_path),
        "-vn",
        "-ac", "1",
        "-ar", "16000",
        "-c:a", "pcm_s16le",
        str(out_wav),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", check=False)
    if res.returncode != 0:
        raise RuntimeError(f"ffmpeg trích âm thanh thất bại: {res.stderr.strip()}")
    return out_wav
