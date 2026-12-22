"""Mandarin ASR engines with character/word-level timestamps: FunASR (Paraformer / SenseVoice) and faster-whisper."""
from __future__ import annotations

import difflib
import logging
import re
import threading
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any, Optional

logger = logging.getLogger(__name__)

_HAN_OR_ALNUM_RE = re.compile(r"[\u3400-\u9fff\uf900-\ufaffA-Za-z0-9]")


@dataclass
class CharStamp:
    char: str
    start: float
    end: float
    confidence: float = 0.9


@dataclass
class RawSegment:
    start: float
    end: float
    text: str
    confidence: float = 0.9
    char_stamps: list[CharStamp] = field(default_factory=list)


@lru_cache(maxsize=1)
def _get_opencc_t2s() -> Any:
    try:
        from opencc import OpenCC  # type: ignore

        return OpenCC("t2s")
    except Exception:
        return None


def to_simplified(text: str) -> str:
    cc = _get_opencc_t2s()
    if cc is None or not text:
        return text
    try:
        return cc.convert(text)
    except Exception:
        return text


_to_simplified = to_simplified


def _interpolate_char_stamps(text: str, start: float, end: float, conf: float = 0.85) -> list[CharStamp]:
    """Fallback proportional timestamps for characters when ASR omits granular timestamps."""
    chars = [c for c in text if not c.isspace()]
    if not chars:
        return []
    dur = max(0.05, end - start)
    step = dur / len(chars)
    return [
        CharStamp(
            char=c,
            start=round(start + i * step, 3),
            end=round(start + (i + 1) * step, 3),
            confidence=round(conf, 3),
        )
        for i, c in enumerate(chars)
    ]


def align_reviewed(asr_stamps: list[list], reviewed_texts: list[str]) -> list[list[CharStamp]]:
    """Give every non-space char of each reviewed sentence a timestamp taken from the ASR char it aligns to."""
    src = [s for s in asr_stamps if _HAN_OR_ALNUM_RE.match(s[0])]
    tgt = [(si, ch) for si, t in enumerate(reviewed_texts) for ch in t if not ch.isspace()]
    tgt_content = [i for i, (_, ch) in enumerate(tgt) if _HAN_OR_ALNUM_RE.match(ch)]
    times: dict[int, tuple[float, float, float]] = {}
    sm = difflib.SequenceMatcher(None, [s[0] for s in src], [tgt[i][1] for i in tgt_content], autojunk=False)
    for op, a0, a1, b0, b1 in sm.get_opcodes():
        if op == "equal" or (op == "replace" and a1 - a0 == b1 - b0):
            for k in range(b1 - b0):
                s = src[a0 + k]
                times[tgt_content[b0 + k]] = (s[1], s[2], s[3] if op == "equal" else 1.0)
        elif op == "replace":  # different length: spread the edited chars over the replaced span
            st, en = src[a0][1], src[a1 - 1][2]
            step = (en - st) / (b1 - b0)
            for k in range(b1 - b0):
                times[tgt_content[b0 + k]] = (st + k * step, st + (k + 1) * step, 1.0)
    # Inserted chars (no ASR counterpart) and punctuation take the time of the nearest timed char before them.
    out: list[list[CharStamp]] = [[] for _ in reviewed_texts]
    last = (src[0][1] if src else 0.0)
    for i, (si, ch) in enumerate(tgt):
        if i in times:
            st, en, conf = times[i]
        else:
            nxt = next((times[j][0] for j in range(i + 1, len(tgt)) if j in times), last + 0.15)
            is_content = _HAN_OR_ALNUM_RE.match(ch) is not None
            st, en, conf = last, (min(nxt, last + 0.15) if is_content else last), 1.0
        out[si].append(CharStamp(char=ch, start=round(st, 3), end=round(max(en, st), 3), confidence=conf))
        last = max(last, en)
    return out


def align_lyrics(segs: list[RawSegment], texts: list[str]) -> list[dict[str, Any]]:
    """Time each known lyric line from what the model heard. Lines it did not hear share the gap around them ("guessed")."""
    stamps = [[c.char, c.start, c.end, c.confidence] for s in segs for c in s.char_stamps]
    if not stamps:
        return []
    rows: list[dict[str, Any]] = []
    for zh, st_list in zip(texts, align_reviewed(stamps, [to_simplified(t) for t in texts])):
        cs = [c for c in st_list if _HAN_OR_ALNUM_RE.match(c.char)]
        while len(cs) > 1 and cs[1].start - cs[0].end > 2.0:  # unheard first chars sit at the end of the previous line
            cs.pop(0)
        start, end = (cs[0].start, cs[-1].end) if cs else (0.0, 0.0)
        rows.append({"start": start, "end": end, "zh": zh, "guessed": end - start <= 0.16 * len(cs)})  # align_reviewed gives unheard chars 0.15 s
    i = 0
    while i < len(rows):
        j = i
        while j < len(rows) and rows[j]["guessed"]:
            j += 1
        if j > i:
            n = j - i
            hi = rows[j]["start"] if j < len(rows) else None
            lo = rows[i - 1]["end"] if i else max(0.0, (hi or 0.0) - 3.0 * n)
            step = ((hi - lo) if hi is not None else 3.0 * n) / n
            for k in range(n):
                rows[i + k].update(start=round(lo + k * step, 2), end=round(lo + (k + 1) * step, 2))
        i = j + 1
    return rows


def _split_long_segment(seg: RawSegment, max_chars: int = 28, pause_gap_s: float = 0.55) -> list[RawSegment]:
    """Split ASR utterances into natural learner-friendly subtitle sentences.

    Always splits on strong sentence punctuation (。！？；), acoustic pauses >= pause_gap_s,
    or soft commas once a line exceeds max_chars.
    """
    text = seg.text.strip()
    if not text or not seg.char_stamps:
        return [seg]

    strong_breaks = set("。！？!?；;")
    soft_breaks = set("，,、")
    stamps = seg.char_stamps

    chunks: list[list[CharStamp]] = []
    cur: list[CharStamp] = []
    last_content_end: Optional[float] = None

    for idx, st in enumerate(stamps):
        is_content = bool(_HAN_OR_ALNUM_RE.match(st.char))
        # Acoustic pause split before starting a new content character (when cur already has >= 4 chars)
        if is_content and last_content_end is not None and (st.start - last_content_end) >= pause_gap_s and len(cur) >= 4:
            chunks.append(cur)
            cur = []
        cur.append(st)
        if is_content:
            last_content_end = st.end

        ch = st.char
        rem = len(stamps) - idx - 1
        if ch in strong_breaks and len(cur) >= 2:
            chunks.append(cur)
            cur = []
            last_content_end = None
        elif ch in soft_breaks and len(cur) >= max_chars and rem >= 4:
            chunks.append(cur)
            cur = []
            last_content_end = None
    if cur:
        if chunks and len(cur) <= 2 and all(not _HAN_OR_ALNUM_RE.match(x.char) for x in cur):
            chunks[-1].extend(cur)
        else:
            chunks.append(cur)

    if len(chunks) <= 1:
        return [seg]

    out: list[RawSegment] = []
    for ch_list in chunks:
        txt = "".join(c.char for c in ch_list).strip()
        if not txt:
            continue
        content_stamps = [c for c in ch_list if _HAN_OR_ALNUM_RE.match(c.char)]
        if not content_stamps:
            continue
        confs = [c.confidence for c in content_stamps]
        s_start = content_stamps[0].start
        s_end = max(content_stamps[-1].end, s_start + 0.1)
        out.append(
            RawSegment(
                start=round(s_start, 3),
                end=round(s_end, 3),
                text=txt,
                confidence=round(sum(confs) / len(confs), 3) if confs else seg.confidence,
                char_stamps=ch_list,
            )
        )
    return out


from contextlib import contextmanager


def _ensure_torch_jit_compat() -> None:
    """PyTorch 2.16 removed torch.jit.script; FunASR 1.4.29 Paraformer CIF still decorates two helpers with it."""
    import torch

    if not hasattr(torch, "jit"):
        return
    if not hasattr(torch.jit, "script"):
        def _noop_script(obj=None, *args, **kwargs):
            if obj is None:
                return lambda fn: fn
            return obj

        torch.jit.script = _noop_script  # type: ignore[attr-defined]


@contextmanager
def _legacy_torch_load():
    """Temporarily allow weights_only=False for verified official pre-PyTorch-1.6 FunASR checkpoints."""
    import torch

    orig_load = torch.load

    def _compat_load(*args, **kwargs):
        kwargs.setdefault("weights_only", False)
        return orig_load(*args, **kwargs)

    torch.load = _compat_load  # type: ignore[assignment]
    try:
        yield
    finally:
        torch.load = orig_load  # type: ignore[assignment]


class ASREngineManager:
    """Lazy-loading manager for FunASR (Paraformer-zh / SenseVoiceSmall) and faster-whisper."""

    def __init__(self, cache_dir: Path, default_engine: str = "funasr-paraformer"):
        self.cache_dir = cache_dir
        self.default_engine = default_engine
        self._models: dict[str, Any] = {}
        self._lock = threading.Lock()

    def _get_paraformer(self) -> Any:
        key = "funasr-paraformer"
        if key not in self._models:
            with self._lock:
                if key not in self._models:
                    _ensure_torch_jit_compat()
                    from funasr import AutoModel  # type: ignore

                    logger.info("Loading FunASR paraformer-zh + fsmn-vad + ct-punc (Apache-2.0)...")
                    with _legacy_torch_load():
                        self._models[key] = AutoModel(
                            model="paraformer-zh",
                            vad_model="fsmn-vad",
                            punc_model="ct-punc",
                            hub="hf",
                            device="cpu",
                            disable_update=True,
                            disable_pbar=True,
                        )
        return self._models[key]

    def _get_sensevoice(self) -> Any:
        key = "funasr-sensevoice"
        if key not in self._models:
            with self._lock:
                if key not in self._models:
                    _ensure_torch_jit_compat()
                    from funasr import AutoModel  # type: ignore

                    logger.info("Loading FunASR SenseVoiceSmall + fsmn-vad...")
                    with _legacy_torch_load():
                        self._models[key] = AutoModel(
                            model="FunAudioLLM/SenseVoiceSmall",
                            vad_model="fsmn-vad",
                            vad_kwargs={"max_single_segment_time": 30000},
                            hub="hf",
                            device="cpu",
                            disable_update=True,
                            disable_pbar=True,
                        )
        return self._models[key]

    def _get_whisper(self, model_size: str = "large-v3") -> Any:
        key = f"faster-whisper-{model_size}"
        if key not in self._models:
            with self._lock:
                if key not in self._models:
                    from faster_whisper import WhisperModel  # type: ignore

                    logger.info("Loading faster-whisper (%s, cpu int8)...", model_size)
                    self._models[key] = WhisperModel(
                        model_size,
                        device="cpu",
                        compute_type="int8",
                        cpu_threads=4,
                    )
        return self._models[key]

    def transcribe(self, wav_path: Path, engine: Optional[str] = None) -> tuple[str, list[RawSegment]]:
        chosen = (engine or "auto").strip().lower()
        if chosen == "auto":
            chosen = self.default_engine

        if chosen in ("funasr", "funasr-paraformer", "paraformer"):
            return "funasr-paraformer-zh", self._run_paraformer(wav_path)
        if chosen in ("funasr-sensevoice", "sensevoice"):
            return "funasr-SenseVoiceSmall", self._run_sensevoice(wav_path)
        if chosen.startswith("faster-whisper"):
            size = chosen.split("faster-whisper-", 1)[1] if "faster-whisper-" in chosen else "large-v3"
            return f"faster-whisper-{size}", self._run_whisper(wav_path, size)
        raise ValueError(f"ASR engine không được hỗ trợ: {chosen}")

    def _get_fa_zh(self) -> Any:
        key = "funasr-fa-zh"
        if key not in self._models:
            with self._lock:
                if key not in self._models:
                    _ensure_torch_jit_compat()
                    from funasr import AutoModel  # type: ignore

                    logger.info("Loading FunASR fa-zh forced aligner (millisecond char timestamps)...")
                    with _legacy_torch_load():
                        self._models[key] = AutoModel(
                            model="fa-zh",
                            hub="hf",
                            device="cpu",
                            disable_update=True,
                            disable_pbar=True,
                        )
        return self._models[key]

    def _run_paraformer(self, wav_path: Path) -> list[RawSegment]:
        import soundfile as sf

        model = self._get_paraformer()
        res = model.generate(
            input=str(wav_path),
            batch_size_s=120,
            sentence_timestamp=True,
        )
        if not res:
            return []
        item = res[0]
        full_text = _to_simplified(str(item.get("text") or "").strip())
        if not full_text:
            return []

        # Obtain exact millisecond character-level timestamps:
        # 1) Native BiCifParaformer timestamps if present and matching length
        # 2) Otherwise FunASR dedicated forced aligner (fa-zh) for pinpoint karaoke alignment
        content_chars = [c for c in full_text if _HAN_OR_ALNUM_RE.match(c)]
        ts_pairs = item.get("timestamp") or []
        if len(ts_pairs) != len(content_chars) and content_chars:
            ts_pairs = self._force_align_zh(wav_path, full_text, item.get("sentence_info") or [])

        if ts_pairs:
            s_start = round(ts_pairs[0][0] / 1000.0, 3)
            s_end = round(ts_pairs[-1][1] / 1000.0, 3)
        else:
            audio_info = sf.info(str(wav_path))
            s_start, s_end = 0.0, round(float(audio_info.duration), 3)

        stamps = self._align_funasr_timestamps(full_text, ts_pairs, s_start, s_end)
        return _split_long_segment(RawSegment(
            start=s_start,
            end=max(s_end, s_start + 0.1),
            text=full_text,
            confidence=0.93,
            char_stamps=stamps,
        ))

    def _force_align_zh(self, wav_path: Path, full_text: str, vad_sents: list[dict]) -> list[list[int]]:
        """Run FunASR fa-zh forced aligner to obtain millisecond [start_ms, end_ms] per character."""
        import numpy as np
        import soundfile as sf

        fa = self._get_fa_zh()
        audio, sr = sf.read(str(wav_path), dtype="float32")
        if audio.ndim > 1:
            audio = audio.mean(axis=1)
        dur_s = len(audio) / max(1, sr)

        # Short/medium clips (<= 90s): align full audio in one pass for cleanest global alignment
        if dur_s <= 90.0 or not vad_sents:
            tokens = [c for c in full_text if _HAN_OR_ALNUM_RE.match(c)]
            if not tokens:
                return []
            fa_res = fa.generate(
                input=(str(wav_path), " ".join(tokens)),
                data_type=("sound", "text"),
            )
            return list((fa_res[0].get("timestamp") if fa_res else []) or [])

        # Long clips (> 90s): align per VAD chunk and offset timestamps by chunk start_ms
        all_ts: list[list[int]] = []
        for s in vad_sents:
            s_txt = _to_simplified(str(s.get("text") or ""))
            tokens = [c for c in s_txt if _HAN_OR_ALNUM_RE.match(c)]
            if not tokens:
                continue
            st_ms = max(0, int(s.get("start", 0)))
            en_ms = min(int(dur_s * 1000), int(s.get("end", int(dur_s * 1000))))
            chunk = np.ascontiguousarray(audio[int(st_ms * sr / 1000) : int(en_ms * sr / 1000)], dtype=np.float32)
            if len(chunk) < int(0.05 * sr):
                continue
            fa_res = fa.generate(input=(chunk, " ".join(tokens)), data_type=("sound", "text"))
            chunk_ts = (fa_res[0].get("timestamp") if fa_res else []) or []
            for a_ms, b_ms in chunk_ts:
                all_ts.append([st_ms + int(a_ms), st_ms + int(b_ms)])
        return all_ts

    def _align_funasr_timestamps(
        self,
        text: str,
        ts_pairs: list[list[int]],
        seg_start: float,
        seg_end: float,
    ) -> list[CharStamp]:
        """Align FunASR per-character [start_ms, end_ms] timestamps onto punctuated text."""
        content_indices = [i for i, ch in enumerate(text) if _HAN_OR_ALNUM_RE.match(ch)]
        if not ts_pairs or not content_indices:
            return _interpolate_char_stamps(text, seg_start, seg_end, conf=0.88)

        # Map content characters to ts_pairs
        stamps: list[CharStamp] = []
        ts_idx = 0
        last_t = seg_start
        for ch in text:
            if ch.isspace():
                continue
            if _HAN_OR_ALNUM_RE.match(ch):
                if ts_idx < len(ts_pairs):
                    st = round(ts_pairs[ts_idx][0] / 1000.0, 3)
                    en = round(ts_pairs[ts_idx][1] / 1000.0, 3)
                    ts_idx += 1
                    # Heuristic confidence: flag extreme durations
                    dur = max(0.0, en - st)
                    conf = 0.93 if 0.04 <= dur <= 0.9 else (0.68 if dur <= 0.02 or dur > 1.3 else 0.82)
                    stamps.append(CharStamp(char=ch, start=st, end=max(en, st + 0.03), confidence=conf))
                    last_t = max(last_t, en)
                else:
                    st = last_t
                    en = min(seg_end, st + 0.15)
                    stamps.append(CharStamp(char=ch, start=round(st, 3), end=round(max(en, st + 0.03), 3), confidence=0.70))
                    last_t = en
            else:
                # Punctuation attaches cleanly to end of preceding char
                stamps.append(CharStamp(char=ch, start=round(last_t, 3), end=round(last_t, 3), confidence=1.0))
        return stamps

    def _run_sensevoice(self, wav_path: Path) -> list[RawSegment]:
        model = self._get_sensevoice()
        res = model.generate(
            input=str(wav_path),
            language="zh",
            use_itn=True,
            merge_vad=True,
            merge_length_s=12,
            output_timestamp=True,
        )
        if not res:
            return []
        from funasr.utils.postprocess_utils import rich_transcription_postprocess  # type: ignore

        segments: list[RawSegment] = []
        for item in res:
            raw_txt = str(item.get("text") or "")
            txt = _to_simplified(rich_transcription_postprocess(raw_txt).strip())
            # Strip SenseVoice emotion/event emojis (e.g. 😊, 🎼) from subtitle text
            txt = re.sub(r"[\U00010000-\U0010ffff\u2600-\u27bf]+", "", txt).strip()
            if not txt:
                continue
            ts_pairs = item.get("timestamp") or []
            s_start = round(ts_pairs[0][0] / 1000.0, 3) if ts_pairs else 0.0
            s_end = round(ts_pairs[-1][1] / 1000.0, 3) if ts_pairs else max(1.0, len(txt) * 0.2)
            stamps = self._align_funasr_timestamps(txt, ts_pairs, s_start, s_end)
            segments.extend(_split_long_segment(RawSegment(
                start=s_start,
                end=max(s_end, s_start + 0.1),
                text=txt,
                confidence=0.88,
                char_stamps=stamps,
            )))
        return segments

    def _run_whisper(self, wav_path: Path, model_size: str) -> list[RawSegment]:
        import numpy as np
        import soundfile as sf

        model = self._get_whisper(model_size)
        # Load 16kHz mono float32 directly via soundfile to avoid PyAV 19+ metadata_errors incompatibility
        audio_np, _sr = sf.read(str(wav_path), dtype="float32")
        if audio_np.ndim > 1:
            audio_np = audio_np.mean(axis=1)
        audio_np = np.ascontiguousarray(audio_np, dtype=np.float32)

        raw_segs, _info = model.transcribe(
            audio_np,
            language="zh",
            beam_size=5,
            word_timestamps=True,
            vad_filter=True,
            condition_on_previous_text=False,  # tránh vòng lặp lặp lại câu trước, hay gặp ở bài hát
            initial_prompt="以下是普通话的句子，请使用简体中文和标准标点符号。",
        )
        segments: list[RawSegment] = []
        for s in raw_segs:
            txt = _to_simplified((s.text or "").strip())
            if not txt:
                continue
            stamps: list[CharStamp] = []
            words = list(s.words or [])
            if words:
                for w in words:
                    w_txt = _to_simplified((w.word or "").strip())
                    if not w_txt:
                        continue
                    w_prob = float(getattr(w, "probability", 0.85) or 0.85)
                    w_start = float(w.start)
                    w_end = max(w_start + 0.03, float(w.end))
                    non_ws = [c for c in w_txt if not c.isspace()]
                    if not non_ws:
                        continue
                    step = (w_end - w_start) / len(non_ws)
                    for k, ch in enumerate(non_ws):
                        stamps.append(
                            CharStamp(
                                char=ch,
                                start=round(w_start + k * step, 3),
                                end=round(w_start + (k + 1) * step, 3),
                                confidence=round(w_prob, 3),
                            )
                        )
            else:
                stamps = _interpolate_char_stamps(txt, float(s.start), float(s.end), conf=0.80)

            confs = [c.confidence for c in stamps if _HAN_OR_ALNUM_RE.match(c.char)]
            seg_conf = round(sum(confs) / len(confs), 3) if confs else 0.80
            segments.extend(_split_long_segment(RawSegment(
                start=round(float(s.start), 3),
                end=round(max(float(s.end), float(s.start) + 0.1), 3),
                text="".join(c.char for c in stamps) if stamps else txt,
                confidence=seg_conf,
                char_stamps=stamps,
            )))
        return segments
