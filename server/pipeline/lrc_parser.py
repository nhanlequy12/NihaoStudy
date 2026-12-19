"""Parse LRC / SRT / VTT / plain text scripts into 3-line SubtitleDoc segments using jieba + g2pW + sandhi + translator."""
from __future__ import annotations

import re
from typing import Any, Optional

from server.dictionary import UnifiedDictionary
from server.models import Segment, WordToken
from server.pipeline.pinyin_sandhi import PinyinEngine
from server.pipeline.processor import _align_words_to_char_stamps
from server.pipeline.translator import ContextTranslator, TranslationConfig

_LRC_TAG_RE = re.compile(r"\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]")
_SRT_TIME_RE = re.compile(
    r"(\d{1,2}:)?(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(\d{1,2}:)?(\d{2}):(\d{2})[.,](\d{3})"
)
_HAN_RE = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]")


def _parse_srt_ts(h: str | None, m: str, s: str, ms: str) -> float:
    return (int(h[:-1]) if h else 0) * 3600 + int(m) * 60 + int(s) + int(ms) / 1000.0


def parse_srt_vtt_blocks(raw: str) -> list[tuple[float, float, list[str]]]:
    """Shared SRT/WebVTT cue parser returning [(start_s, end_s, payload_lines)]."""
    blocks = re.split(r"\r?\n\r?\n+", (raw or "").strip())
    out: list[tuple[float, float, list[str]]] = []
    for b in blocks:
        lines = [ln.strip() for ln in b.splitlines() if ln.strip()]
        if not lines or lines[0].startswith("WEBVTT") or lines[0].startswith("NOTE"):
            continue
        ts_idx = next((i for i, ln in enumerate(lines) if _SRT_TIME_RE.search(ln)), -1)
        if ts_idx < 0:
            continue
        m = _SRT_TIME_RE.search(lines[ts_idx])
        assert m is not None
        st = round(_parse_srt_ts(m.group(1), m.group(2), m.group(3), m.group(4)), 3)
        en = round(_parse_srt_ts(m.group(5), m.group(6), m.group(7), m.group(8)), 3)
        payload = lines[ts_idx + 1 :]
        if payload:
            out.append((st, en, payload))
    return out


def parse_timed_script(fmt: str, raw: str, default_duration: float = 0.0) -> list[dict[str, Any]]:
    """Parse LRC, SRT, VTT, or plain lines into [{start, end, zh, vi?}]."""
    fmt_l = (fmt or "text").lower()
    text = (raw or "").strip()
    if not text:
        return []

    if fmt_l == "lrc":
        entries: list[tuple[float, str, str]] = []
        for ln in text.splitlines():
            ln = ln.strip()
            if not ln:
                continue
            tags = list(_LRC_TAG_RE.finditer(ln))
            if not tags:
                continue
            content = _LRC_TAG_RE.sub("", ln).strip()
            if not content or not _HAN_RE.search(content):
                continue
            # Support bilingual LRC: `中文 | Tiếng Việt`
            if "|" in content:
                zh_p, vi_p = [x.strip() for x in content.split("|", 1)]
            else:
                zh_p, vi_p = content, ""
            for m in tags:
                mm = int(m.group(1))
                ss = int(m.group(2))
                frac = m.group(3) or "0"
                frac_s = int(frac) / (1000.0 if len(frac) == 3 else (100.0 if len(frac) == 2 else 10.0))
                entries.append((round(mm * 60 + ss + frac_s, 3), zh_p, vi_p))
        entries.sort(key=lambda x: x[0])
        out: list[dict[str, Any]] = []
        for i, (st, zh, vi) in enumerate(entries):
            if i + 1 < len(entries):
                next_st = entries[i + 1][0]
                if next_st > st:
                    en = round(min(next_st - 0.02, max(st + 0.2, next_st - 0.05)), 3)
                    if en <= st:
                        en = round(next_st, 3)
                else:
                    en = round(st + 0.5, 3)
            else:
                en = round(max(st + 4.0, default_duration if default_duration > st else st + 4.5), 3)
            out.append({"start": st, "end": en, "zh": zh, "vi": vi})
        return out

    if fmt_l in ("srt", "vtt"):
        out = []
        for st, en, payload in parse_srt_vtt_blocks(text):
            zh = next((p for p in payload if _HAN_RE.search(p)), payload[0])
            non_zh = [p for p in payload if p != zh]
            vi = non_zh[-1] if non_zh else ""
            out.append({"start": st, "end": max(en, st + 0.3), "zh": zh, "vi": vi})
        return out

    # Plain text: optional `start-end | zh | vi` or `zh | vi` or `zh`
    out = []
    cursor = 0.0
    for ln in text.splitlines():
        ln = ln.strip()
        if not ln or ln.startswith("#"):
            continue
        parts = [p.strip() for p in ln.split("|")]
        st = en = None
        if len(parts) >= 2 and re.match(r"^\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?$", parts[0]):
            a, b = re.split(r"\s*-\s*", parts[0])
            st, en = float(a), float(b)
            parts = parts[1:]
        zh = parts[0] if parts else ""
        vi = parts[1] if len(parts) >= 2 else ""
        if not zh:
            continue
        if st is None or en is None:
            dur = round(max(2.2, min(7.0, len(zh) * 0.32)), 2)
            st, en = round(cursor, 3), round(cursor + dur, 3)
            cursor = en + 0.25
        out.append({"start": st, "end": max(en, st + 0.3), "zh": zh, "vi": vi})
    return out


def build_segments_from_timed_rows(
    rows: list[dict[str, Any]],
    *,
    pinyin_engine: PinyinEngine,
    dictionary: UnifiedDictionary,
    translator: Optional[ContextTranslator] = None,
    translation_cfg: Optional[TranslationConfig] = None,
) -> tuple[list[Segment], list[WordToken], str]:
    """Enrich timed rows [{start, end, zh, vi?}] into full 3-line Segments + flat WordTokens."""
    dictionary.load()
    need_trans_idx = [i for i, r in enumerate(rows) if not (r.get("vi") or "").strip()]
    trans_engine = "manual"
    if need_trans_idx and translator is not None:
        trans_engine, translated = translator.translate_sentences(
            [rows[i]["zh"] for i in need_trans_idx], cfg=translation_cfg
        )
        for idx, vi_txt in zip(need_trans_idx, translated):
            rows[idx]["vi"] = vi_txt

    segments: list[Segment] = []
    flat_words: list[WordToken] = []
    g_idx = 0

    for seg_id, r in enumerate(rows):
        zh = str(r["zh"]).strip()
        vi = str(r.get("vi") or "").strip()
        st = round(float(r["start"]), 3)
        en = round(max(float(r["end"]), st + 0.2), 3)
        annotated = pinyin_engine.annotate_sentence(zh)
        timings = _align_words_to_char_stamps(annotated, [], st, en)

        seg_words: list[WordToken] = []
        for w_ann, (w_st, w_en, _) in zip(annotated, timings):
            dinfo = {} if w_ann["is_punct"] else dictionary.lookup(w_ann["hanzi"])
            wt = WordToken(
                index=g_idx,
                hanzi=w_ann["hanzi"],
                pinyin=w_ann["pinyin"],
                pinyin_base=w_ann["pinyin_base"],
                chars=w_ann["chars"],
                start=w_st,
                end=w_en,
                segment_id=seg_id,
                sentence_zh=zh,
                sentence_vi=vi,
                is_punct=w_ann["is_punct"],
                confidence=1.0,
                han_viet=dinfo.get("han_viet", ""),
                meaning_vi=dinfo.get("meaning_vi", ""),
                meaning_en=dinfo.get("meaning_en", ""),
                hsk_level=dinfo.get("hsk_level"),
                dict_source=dinfo.get("dict_source", ""),
            )
            seg_words.append(wt)
            flat_words.append(wt)
            g_idx += 1

        seg_py = " ".join(w.pinyin for w in seg_words if not w.is_punct and w.pinyin).strip()
        seg_py_base = " ".join(w.pinyin_base for w in seg_words if not w.is_punct and w.pinyin_base).strip()
        segments.append(
            Segment(
                id=seg_id,
                start=st,
                end=en,
                zh=zh,
                pinyin=seg_py,
                pinyin_base=seg_py_base,
                vi=vi,
                confidence=1.0,
                low_confidence=False,
                words=seg_words,
            )
        )
    return segments, flat_words, trans_engine
