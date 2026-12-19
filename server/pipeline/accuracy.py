"""Accuracy evaluation engine: compare auto-generated SubtitleDoc against human-edited reference."""
from __future__ import annotations

import json
import re
from difflib import SequenceMatcher
from typing import Any

import jieba

from server.models import AccuracyReport, SentenceDiff, SubtitleDoc
from server.pipeline.lrc_parser import parse_srt_vtt_blocks

_HAN_ONLY_RE = re.compile(r"[^\u3400-\u9fff\uf900-\ufaff0-9A-Za-z]")
_POLYPHONES = set("了行长得还重乐朝为着过发地觉调好少间看应数传弹参差")


def _norm_zh(text: str) -> str:
    return _HAN_ONLY_RE.sub("", text or "")


def _levenshtein_ops(ref: list[str], hyp: list[str]) -> tuple[int, int, int, int]:
    """Return (distance, substitutions, deletions, insertions)."""
    n, m = len(ref), len(hyp)
    dp = [[0] * (m + 1) for _ in range(n + 1)]
    bt = [[0] * (m + 1) for _ in range(n + 1)]  # 0=ok, 1=sub, 2=del, 3=ins
    for i in range(1, n + 1):
        dp[i][0] = i
        bt[i][0] = 2
    for j in range(1, m + 1):
        dp[0][j] = j
        bt[0][j] = 3
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            if ref[i - 1] == hyp[j - 1]:
                dp[i][j] = dp[i - 1][j - 1]
                bt[i][j] = 0
            else:
                sub = dp[i - 1][j - 1] + 1
                dele = dp[i - 1][j] + 1
                ins = dp[i][j - 1] + 1
                best = min(sub, dele, ins)
                dp[i][j] = best
                bt[i][j] = 1 if best == sub else (2 if best == dele else 3)
    i, j = n, m
    subs = dels = ins_c = 0
    while i > 0 or j > 0:
        op = bt[i][j]
        if op == 0:
            i -= 1
            j -= 1
        elif op == 1:
            subs += 1
            i -= 1
            j -= 1
        elif op == 2:
            dels += 1
            i -= 1
        else:
            ins_c += 1
            j -= 1
    return dp[n][m], subs, dels, ins_c


def parse_reference(fmt: str, raw: str) -> list[dict[str, Any]]:
    """Parse manual reference from JSON, SRT/VTT, or line-delimited text into standard segment dicts.

    Accepted formats:
      - json: full SubtitleDoc JSON or list of {zh, pinyin?, start?, end?, vi?}
      - srt / vtt: 1-line (Hanzi) or 3-line (Pinyin / Hanzi / Vietnamese) subtitle blocks
      - text: each line is either `Hanzi` or `Hanzi | Pinyin | Vietnamese` or `start-end | Hanzi | Pinyin | Vietnamese`
    """
    fmt = (fmt or "text").lower()
    raw = (raw or "").strip()
    if not raw:
        raise ValueError("Dữ liệu bản sửa tay đang trống.")

    if fmt == "json":
        obj = json.loads(raw)
        segs = obj.get("segments") if isinstance(obj, dict) else obj
        if not isinstance(segs, list):
            raise ValueError("JSON phải chứa mảng 'segments' hoặc là một mảng các câu.")
        out = []
        for s in segs:
            out.append({
                "zh": str(s.get("zh") or s.get("text") or "").strip(),
                "pinyin": str(s.get("pinyin") or "").strip(),
                "vi": str(s.get("vi") or "").strip(),
                "start": float(s["start"]) if s.get("start") is not None else None,
                "end": float(s["end"]) if s.get("end") is not None else None,
            })
        return [x for x in out if x["zh"]]

    if fmt in ("srt", "vtt"):
        out = []
        for start, end, payload in parse_srt_vtt_blocks(raw):
            if len(payload) >= 3:
                py, zh, vi = payload[0], payload[1], payload[2]
            elif len(payload) == 2:
                if re.search(r"[\u3400-\u9fff]", payload[0]):
                    zh, vi, py = payload[0], payload[1], ""
                else:
                    py, zh, vi = payload[0], payload[1], ""
            else:
                zh, py, vi = payload[0], "", ""
            out.append({"zh": zh, "pinyin": py, "vi": vi, "start": start, "end": end})
        return out

    # Plain text format: one sentence per line, optional pipe separators `zh | pinyin | vi`
    out = []
    for ln in raw.splitlines():
        ln = ln.strip()
        if not ln or ln.startswith("#"):
            continue
        parts = [p.strip() for p in ln.split("|")]
        start = end = None
        if len(parts) >= 2 and re.match(r"^\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?$", parts[0]):
            a, b = re.split(r"\s*-\s*", parts[0])
            start, end = float(a), float(b)
            parts = parts[1:]
        zh = parts[0] if len(parts) >= 1 else ""
        py = parts[1] if len(parts) >= 2 else ""
        vi = parts[2] if len(parts) >= 3 else ""
        if zh:
            out.append({"zh": zh, "pinyin": py, "vi": vi, "start": start, "end": end})
    return out


def _norm_pinyin_tokens(py: str) -> list[str]:
    return [t.lower().strip(".,!?;:，。！？；：'\"()（）") for t in re.split(r"\s+", (py or "").strip()) if t.strip(".,!?;:，。！？；：'\"()（）")]


def evaluate_accuracy(doc: SubtitleDoc, ref_segments: list[dict[str, Any]]) -> AccuracyReport:
    """Compute CER, jieba WER, Pinyin accuracy (overall & polyphones), timestamp MAE, and low-confidence P/R."""
    auto_all_zh = _norm_zh("".join(s.zh for s in doc.segments))
    ref_all_zh = _norm_zh("".join(s["zh"] for s in ref_segments))

    dist, subs, dels, ins_c = _levenshtein_ops(list(ref_all_zh), list(auto_all_zh))
    ref_len = max(1, len(ref_all_zh))
    cer = round(dist / ref_len, 4)
    char_acc = round(max(0.0, 1.0 - cer), 4)

    # Word Error Rate using jieba segmentation
    ref_words = [w for w in jieba.lcut(ref_all_zh) if w.strip()]
    auto_words = [w for w in jieba.lcut(auto_all_zh) if w.strip()]
    w_dist, _, _, _ = _levenshtein_ops(ref_words, auto_words)
    wer = round(w_dist / max(1, len(ref_words)), 4)

    # Segment-level comparison (aligned by index when counts match, or matched by best overlap)
    diffs: list[SentenceDiff] = []
    start_errs: list[float] = []
    end_errs: list[float] = []
    py_total = py_ok = 0
    poly_total = poly_ok = 0
    poly_details: list[dict[str, Any]] = []

    tp = fp = fn = 0  # low_confidence flag vs actual errors

    # Segment-level pairing: align 1-to-1 by index when counts match, or by best text+time overlap when split/merged
    if len(doc.segments) == len(ref_segments):
        pairs = list(zip(doc.segments, ref_segments))
    else:
        used_auto: set[int] = set()
        pairs = []
        for r_idx, r in enumerate(ref_segments):
            r_norm = _norm_zh(r["zh"])
            best_i = -1
            best_score = -1.0
            for a_idx, a in enumerate(doc.segments):
                if a_idx in used_auto:
                    continue
                a_norm = _norm_zh(a.zh)
                text_sim = SequenceMatcher(None, r_norm, a_norm).ratio() if (r_norm or a_norm) else 0.0
                time_sim = 0.0
                if r.get("start") is not None and r.get("end") is not None:
                    inter = max(0.0, min(a.end, r["end"]) - max(a.start, r["start"]))
                    union = max(0.05, max(a.end, r["end"]) - min(a.start, r["start"]))
                    time_sim = inter / union
                pos_bonus = 0.05 * (1.0 - abs(a_idx - r_idx) / max(1, len(doc.segments), len(ref_segments)))
                score = (0.65 * text_sim + 0.35 * time_sim if r.get("start") is not None else text_sim) + pos_bonus
                if score > best_score:
                    best_score = score
                    best_i = a_idx
            if best_i >= 0:
                used_auto.add(best_i)
                pairs.append((doc.segments[best_i], r))

    for a, r in pairs:
        a_norm = _norm_zh(a.zh)
        r_norm = _norm_zh(r["zh"])
        sd, _, _, _ = _levenshtein_ops(list(r_norm), list(a_norm))
        seg_cer = round(sd / max(1, len(r_norm)), 4)

        s_err = round(abs(a.start - r["start"]) * 1000.0, 1) if r.get("start") is not None else None
        e_err = round(abs(a.end - r["end"]) * 1000.0, 1) if r.get("end") is not None else None
        if s_err is not None:
            start_errs.append(s_err)
        if e_err is not None:
            end_errs.append(e_err)

        # Pinyin accuracy when reference provides pinyin and Hanzi matches length
        seg_py_err = False
        ref_py_str = r.get("pinyin") or ""
        if ref_py_str:
            ref_syls = _norm_pinyin_tokens(ref_py_str)
            auto_chars = [c for w in a.words if not w.is_punct for c in w.chars]
            if len(ref_syls) == len(auto_chars) and len(auto_chars) > 0:
                for ch_obj, ref_sy in zip(auto_chars, ref_syls):
                    py_total += 1
                    matched = (ch_obj.pinyin.lower() == ref_sy) or (ch_obj.pinyin_base.lower() == ref_sy)
                    if matched:
                        py_ok += 1
                    else:
                        seg_py_err = True
                    if ch_obj.char in _POLYPHONES:
                        poly_total += 1
                        if matched:
                            poly_ok += 1
                        poly_details.append({
                            "segment_id": a.id,
                            "char": ch_obj.char,
                            "auto": ch_obj.pinyin,
                            "auto_base": ch_obj.pinyin_base,
                            "ref": ref_sy,
                            "correct": matched,
                            "context": a.zh,
                        })

        has_err = (sd > 0) or seg_py_err
        if a.low_confidence and has_err:
            tp += 1
        elif a.low_confidence and not has_err:
            fp += 1
        elif not a.low_confidence and has_err:
            fn += 1

        diffs.append(
            SentenceDiff(
                segment_id=a.id,
                auto_zh=a.zh,
                ref_zh=r["zh"],
                auto_pinyin=a.pinyin,
                ref_pinyin=ref_py_str,
                cer=seg_cer,
                start_err_ms=s_err,
                end_err_ms=e_err,
                auto_flagged_low_conf=a.low_confidence,
                has_error=has_err,
            )
        )

    low_prec = round(tp / (tp + fp), 4) if (tp + fp) > 0 else None
    low_rec = round(tp / (tp + fn), 4) if (tp + fn) > 0 else None

    return AccuracyReport(
        content_id=doc.content_id,
        asr_engine=doc.asr_engine,
        char_count_ref=len(ref_all_zh),
        char_count_auto=len(auto_all_zh),
        cer=cer,
        char_accuracy=char_acc,
        substitutions=subs,
        deletions=dels,
        insertions=ins_c,
        word_wer=wer,
        pinyin_total_checked=py_total,
        pinyin_accuracy=round(py_ok / py_total, 4) if py_total else None,
        polyphone_total_checked=poly_total,
        polyphone_accuracy=round(poly_ok / poly_total, 4) if poly_total else None,
        polyphone_details=poly_details,
        timestamp_pairs_checked=len(start_errs),
        timestamp_start_mae_ms=round(sum(start_errs) / len(start_errs), 1) if start_errs else None,
        timestamp_end_mae_ms=round(sum(end_errs) / len(end_errs), 1) if end_errs else None,
        low_conf_precision=low_prec,
        low_conf_recall=low_rec,
        segment_diffs=diffs,
    )
