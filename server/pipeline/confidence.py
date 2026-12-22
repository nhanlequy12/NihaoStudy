"""Low-confidence flagging so human reviewers inspect risky words/sentences first."""
from __future__ import annotations

from server.models import Segment, WordToken

# Common Mandarin polyphones that benefit from quick verification when ASR confidence is borderline
WATCH_POLYPHONES = set("了行长得还重乐朝为着过发地觉调好少间看应数传弹参差")


def flag_low_confidence(
    segments: list[Segment],
    *,
    word_conf_threshold: float = 0.72,
    seg_conf_threshold: float = 0.75,
    is_image: bool = False,
) -> dict:
    """Annotate words and segments with low_confidence + Vietnamese reasons. Return summary counts."""
    low_words = 0
    low_segs = 0
    total_words = 0

    for seg in segments:
        seg_reasons: list[str] = []
        seg_low_word_count = 0
        non_punct_words: list[WordToken] = []

        for w in seg.words:
            if w.is_punct:
                continue
            total_words += 1
            non_punct_words.append(w)
            reasons: list[str] = []

            dur = max(0.0, w.end - w.start)
            n_chars = max(1, len(w.hanzi))
            per_char_dur = dur / n_chars

            if w.confidence < word_conf_threshold:
                reasons.append(f"Độ tin cậy {'OCR' if is_image else 'ASR'} thấp ({w.confidence:.2f})")
            if not is_image:
                if dur <= 0.02:
                    reasons.append("Mốc thời gian quá ngắn (<= 20ms)")
                elif per_char_dur > 1.35 and w.confidence < 1.0:  # 1.0 = lời và mốc nhập tay: câu hát ngân dài là bình thường
                    reasons.append(f"Thời lượng bất thường ({per_char_dur:.2f}s/chữ)")

            has_poly = any(c in WATCH_POLYPHONES for c in w.hanzi)
            if has_poly and w.confidence < 0.85:
                reasons.append("Chứa chữ đa âm cần kiểm tra lại pinyin")

            if not w.meaning_vi and not w.meaning_en and (n_chars == 1 or w.confidence < 0.85):
                reasons.append(f"Từ chưa có trong từ điển (có thể là tên riêng hoặc {'OCR đọc nhầm' if is_image else 'ASR nghe nhầm'})")

            w.confidence_reasons = list(dict.fromkeys(reasons))
            w.low_confidence = len(w.confidence_reasons) > 0
            if w.low_confidence:
                low_words += 1
                seg_low_word_count += 1

        if non_punct_words:
            avg_conf = sum(w.confidence for w in non_punct_words) / len(non_punct_words)
            seg.confidence = round(avg_conf, 3)
        if seg.confidence < seg_conf_threshold:
            seg_reasons.append(f"Độ tin cậy dòng thấp ({seg.confidence:.2f})")
        if seg_low_word_count > 0:
            seg_reasons.append(f"{seg_low_word_count} từ cần kiểm tra")
        if not (seg.vi or "").strip():
            seg_reasons.append("Thiếu bản dịch tiếng Việt")
        if not is_image and seg.end <= seg.start:
            seg_reasons.append("Mốc thời gian câu không hợp lệ")

        seg.confidence_reasons = list(dict.fromkeys(seg_reasons))
        seg.low_confidence = len(seg.confidence_reasons) > 0
        if seg.low_confidence:
            low_segs += 1

    return {
        "total_words": total_words,
        "total_segments": len(segments),
        "low_confidence_words": low_words,
        "low_confidence_segments": low_segs,
    }
