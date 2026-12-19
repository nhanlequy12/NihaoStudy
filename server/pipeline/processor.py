"""End-to-end video subtitle generation orchestrator for NihaoStudy Step 1."""
from __future__ import annotations

from collections import Counter
from pathlib import Path
from typing import Callable, Optional

from server.dictionary import UnifiedDictionary
from server.models import (
    ContentType,
    Segment,
    SourceInfo,
    SubtitleDoc,
    WordToken,
    utc_now,
)
from server.pipeline.asr import ASREngineManager, CharStamp, RawSegment
from server.pipeline.audio import extract_wav_16k, probe_media
from server.pipeline.confidence import flag_low_confidence
from server.pipeline.ocr import ChineseOCREngine
from server.pipeline.pinyin_sandhi import PinyinEngine
from server.pipeline.translator import ContextTranslator, TranslationConfig

ProgressFn = Callable[[str, int, str], None]


def _align_words_to_char_stamps(
    annotated_words: list[dict],
    stamps: list[CharStamp],
    seg_start: float,
    seg_end: float,
) -> list[tuple[float, float, float]]:
    """Map each jieba word onto exact [start, end, confidence] from char-level ASR stamps."""
    if not annotated_words:
        return []
    if not stamps:
        dur = max(0.05, seg_end - seg_start)
        total_len = max(1, sum(len(w["hanzi"]) for w in annotated_words))
        cur = seg_start
        res = []
        for w in annotated_words:
            span = dur * (len(w["hanzi"]) / total_len)
            res.append((round(cur, 3), round(cur + span, 3), 0.78))
            cur += span
        return res

    res: list[tuple[float, float, float]] = []
    pos = 0
    n_stamps = len(stamps)
    last_t = seg_start

    for w in annotated_words:
        hz = w["hanzi"]
        matched: list[CharStamp] = []
        for ch in hz:
            if ch.isspace():
                continue
            # Direct match or small forward lookahead (handles occasional whitespace/punct drift)
            found = -1
            for look in range(pos, min(n_stamps, pos + 4)):
                if stamps[look].char == ch:
                    found = look
                    break
            if found >= 0:
                matched.append(stamps[found])
                pos = found + 1
            elif pos < n_stamps:
                matched.append(stamps[pos])
                pos += 1
        if matched:
            st = matched[0].start
            en = max(matched[-1].end, st + (0.0 if w["is_punct"] else 0.03))
            confs = [m.confidence for m in matched]
            conf = sum(confs) / len(confs)
            last_t = max(last_t, en)
            res.append((round(st, 3), round(en, 3), round(conf, 3)))
        else:
            st = last_t
            en = st if w["is_punct"] else min(seg_end, st + 0.12)
            last_t = max(last_t, en)
            res.append((round(st, 3), round(en, 3), 0.72))
    return res


def _estimate_hsk_level(words: list[WordToken]) -> dict:
    """Estimate overall HSK level distribution across vocabulary in the content."""
    levels = [w.hsk_level for w in words if not w.is_punct and w.hsk_level is not None]
    total_non_punct = sum(1 for w in words if not w.is_punct)
    if not levels:
        return {"estimated_level": None, "coverage": 0.0, "distribution": {}}
    cnt = Counter(levels)
    # Level where cumulative coverage reaches >= 80% of known HSK words
    cum = 0
    est = 6
    for lv in sorted(cnt.keys()):
        cum += cnt[lv]
        if cum / len(levels) >= 0.80:
            est = min(lv, 6)
            break
    return {
        "estimated_level": est,
        "coverage": round(len(levels) / max(1, total_non_punct), 3),
        "distribution": {str(k): v for k, v in sorted(cnt.items())},
    }


class SubtitleProcessor:
    def __init__(
        self,
        dictionary: UnifiedDictionary,
        asr_manager: ASREngineManager,
        pinyin_engine: PinyinEngine,
        translator: ContextTranslator,
        ocr_engine: Optional[ChineseOCREngine] = None,
    ) -> None:
        self.dictionary = dictionary
        self.asr = asr_manager
        self.pinyin = pinyin_engine
        self.translator = translator
        self.ocr = ocr_engine

    def _build_segment_words(
        self,
        *,
        text: str,
        vi_text: str,
        seg_idx: int,
        start_word_idx: int,
        annotated: Optional[list[dict]] = None,
        timings: Optional[list[tuple[float, float, float]]] = None,
        default_conf: float = 1.0,
    ) -> tuple[list[WordToken], str, str]:
        """Segment text with jieba + g2pW + sandhi and enrich each word from UnifiedDictionary."""
        ann = annotated if annotated is not None else self.pinyin.annotate_sentence(text)
        if timings is None:
            timings = [(0.0, 0.0, default_conf)] * len(ann)
        seg_words: list[WordToken] = []
        w_idx = start_word_idx
        for w_ann, (w_st, w_en, w_conf) in zip(ann, timings):
            dict_info = {} if w_ann["is_punct"] else self.dictionary.lookup(w_ann["hanzi"])
            seg_words.append(
                WordToken(
                    index=w_idx,
                    hanzi=w_ann["hanzi"],
                    pinyin=w_ann["pinyin"],
                    pinyin_base=w_ann["pinyin_base"],
                    chars=w_ann["chars"],
                    start=w_st,
                    end=w_en,
                    segment_id=seg_idx,
                    sentence_zh=text,
                    sentence_vi=vi_text,
                    is_punct=w_ann["is_punct"],
                    confidence=w_conf,
                    han_viet=dict_info.get("han_viet", ""),
                    meaning_vi=dict_info.get("meaning_vi", ""),
                    meaning_en=dict_info.get("meaning_en", ""),
                    hsk_level=dict_info.get("hsk_level"),
                    dict_source=dict_info.get("dict_source", ""),
                )
            )
            w_idx += 1
        seg_py = " ".join(w.pinyin for w in seg_words if not w.is_punct and w.pinyin).strip()
        seg_py_base = " ".join(w.pinyin_base for w in seg_words if not w.is_punct and w.pinyin_base).strip()
        return seg_words, seg_py, seg_py_base

    def process_video(
        self,
        *,
        content_id: str,
        title: str,
        media_path: Path,
        work_dir: Path,
        source: SourceInfo,
        media_url: str,
        content_type: ContentType = "video",
        asr_engine: str = "auto",
        translation_cfg: Optional[TranslationConfig] = None,
        on_progress: Optional[ProgressFn] = None,
    ) -> SubtitleDoc:
        def report(stage: str, pct: int, msg: str) -> None:
            if on_progress:
                on_progress(stage, pct, msg)

        report("probe", 5, "Đang kiểm tra thông tin video...")
        meta = probe_media(media_path)
        if not meta["has_audio"]:
            raise RuntimeError("Tệp video không có kênh âm thanh để nhận dạng giọng nói.")

        report("audio", 12, "Đang tách âm thanh 16kHz mono bằng ffmpeg...")
        wav_path = work_dir / "audio_16k.wav"
        try:
            extract_wav_16k(media_path, wav_path)
            report("asr", 25, f"Đang nhận dạng tiếng Trung từng từ ({asr_engine})...")
            used_asr, raw_segments = self.asr.transcribe(wav_path, engine=asr_engine)
        finally:
            wav_path.unlink(missing_ok=True)
        if not raw_segments:
            raise RuntimeError("Không nhận dạng được lời nói tiếng Trung nào trong video.")

        report("dictionary", 55, "Đang nạp từ điển Nǐ hǎo + CVDICT + CC-CEDICT + Unihan...")
        self.dictionary.load()

        report("translate", 62, f"Đang dịch {len(raw_segments)} câu sang tiếng Việt theo ngữ cảnh...")
        used_trans, vi_list = self.translator.translate_sentences(
            [s.text for s in raw_segments], cfg=translation_cfg
        )

        report("pinyin", 80, "Đang tách từ (jieba), tạo pinyin theo cụm (pypinyin + g2pW) và áp dụng biến điệu...")
        segments: list[Segment] = []
        flat_words: list[WordToken] = []
        global_w_idx = 0

        for seg_idx, (raw_seg, vi_text) in enumerate(zip(raw_segments, vi_list)):
            annotated = self.pinyin.annotate_sentence(raw_seg.text)
            timings = _align_words_to_char_stamps(annotated, raw_seg.char_stamps, raw_seg.start, raw_seg.end)
            seg_words, seg_py, seg_py_base = self._build_segment_words(
                text=raw_seg.text,
                vi_text=vi_text,
                seg_idx=seg_idx,
                start_word_idx=global_w_idx,
                annotated=annotated,
                timings=timings,
            )
            flat_words.extend(seg_words)
            global_w_idx += len(seg_words)

            segments.append(
                Segment(
                    id=seg_idx,
                    start=raw_seg.start,
                    end=raw_seg.end,
                    zh=raw_seg.text,
                    pinyin=seg_py,
                    pinyin_base=seg_py_base,
                    vi=vi_text,
                    confidence=raw_seg.confidence,
                    words=seg_words,
                )
            )

        report("confidence", 92, "Đang đánh dấu các từ và câu độ tin cậy thấp...")
        conf_stats = flag_low_confidence(segments)
        hsk_info = _estimate_hsk_level(flat_words)

        now = utc_now()
        doc = SubtitleDoc(
            schema_version="1.0",
            content_id=content_id,
            title=title,
            content_type=content_type,
            status="draft_auto",
            source=source,
            media_url=media_url,
            media_filename=media_path.name,
            duration=meta["duration"],
            asr_engine=used_asr,
            translation_engine=used_trans,
            created_at=now,
            updated_at=now,
            stats={
                **conf_stats,
                "pinyin_engine": self.pinyin.backend_name,
                "hsk_estimate": hsk_info,
            },
            segments=segments,
            words=flat_words,
        )

        report("done", 100, "Hoàn tất tạo phụ đề 3 dòng.")
        return doc

    def process_image(
        self,
        *,
        content_id: str,
        title: str,
        image_path: Path,
        source: SourceInfo,
        media_url: str,
        content_type: ContentType = "image",
        translation_cfg: Optional[TranslationConfig] = None,
        on_progress: Optional[ProgressFn] = None,
    ) -> SubtitleDoc:
        """Run PaddleOCR -> jieba + g2pW + tone sandhi -> Vietnamese translation -> dictionary enrichment."""
        if self.ocr is None:
            raise RuntimeError("Bộ nhận dạng chữ trong ảnh (PaddleOCR) chưa được khởi tạo.")

        def report(stage: str, pct: int, msg: str) -> None:
            if on_progress:
                on_progress(stage, pct, msg)

        report("ocr", 20, "Đang nhận dạng chữ Hán và vị trí từng dòng bằng PaddleOCR...")
        img_w, img_h, raw_lines = self.ocr.recognize(image_path)
        if not raw_lines:
            raise RuntimeError("Không nhận dạng được dòng chữ Hán nào trong ảnh này.")

        report("dictionary", 52, "Đang nạp từ điển Nǐ hǎo + CVDICT + CC-CEDICT + Unihan...")
        self.dictionary.load()

        report("translate", 62, f"Đang dịch {len(raw_lines)} dòng chữ sang tiếng Việt theo ngữ cảnh...")
        used_trans, vi_list = self.translator.translate_sentences(
            [ln.text for ln in raw_lines], cfg=translation_cfg
        )

        report("pinyin", 80, "Đang tách từ (jieba), tạo Pinyin (pypinyin + g2pW) và biến điệu...")
        segments: list[Segment] = []
        flat_words: list[WordToken] = []
        global_w_idx = 0

        for seg_idx, (raw_ln, vi_text) in enumerate(zip(raw_lines, vi_list)):
            seg_words, seg_py, seg_py_base = self._build_segment_words(
                text=raw_ln.text,
                vi_text=vi_text,
                seg_idx=seg_idx,
                start_word_idx=global_w_idx,
                default_conf=raw_ln.confidence,
            )
            flat_words.extend(seg_words)
            global_w_idx += len(seg_words)
            segments.append(
                Segment(
                    id=seg_idx,
                    start=0.0,
                    end=0.0,
                    zh=raw_ln.text,
                    pinyin=seg_py,
                    pinyin_base=seg_py_base,
                    vi=vi_text,
                    confidence=raw_ln.confidence,
                    bbox=raw_ln.bbox,
                    words=seg_words,
                )
            )

        report("confidence", 92, "Đang đánh dấu các dòng chữ độ tin cậy thấp...")
        conf_stats = flag_low_confidence(segments, is_image=True)
        hsk_info = _estimate_hsk_level(flat_words)

        now = utc_now()
        doc = SubtitleDoc(
            schema_version="1.2",
            content_id=content_id,
            title=title,
            content_type="meme" if content_type == "meme" else "image",
            status="draft_auto",
            source=source,
            media_url=media_url,
            media_filename=image_path.name,
            image_width=img_w,
            image_height=img_h,
            duration=0.0,
            asr_engine=self.ocr.engine_name,
            translation_engine=used_trans,
            subtitle_mode="full",
            created_at=now,
            updated_at=now,
            stats={
                **conf_stats,
                "pinyin_engine": self.pinyin.backend_name,
                "ocr_engine": self.ocr.engine_name,
                "hsk_estimate": hsk_info,
            },
            segments=segments,
            words=flat_words,
        )
        report("done", 100, f"Hoàn tất nhận dạng {len(segments)} dòng chữ 3 lớp.")
        return doc

    def rebuild_segment_pinyin(self, seg: Segment) -> Segment:
        """Re-segment with jieba + regenerate g2pW/sandhi pinyin + re-enrich dictionary when Hanzi is edited."""
        self.dictionary.load()
        annotated = self.pinyin.annotate_sentence(seg.zh)
        # Re-distribute timestamps proportionally across edited words within [seg.start, seg.end]
        timings = [(st, en, 1.0) for st, en, _ in _align_words_to_char_stamps(annotated, [], seg.start, seg.end)]
        new_words, seg_py, seg_py_base = self._build_segment_words(
            text=seg.zh,
            vi_text=seg.vi,
            seg_idx=seg.id,
            start_word_idx=0,
            annotated=annotated,
            timings=timings,
        )
        seg.words = new_words
        seg.pinyin = seg_py
        seg.pinyin_base = seg_py_base
        seg.confidence = 1.0
        seg.low_confidence = False
        seg.confidence_reasons = []
        return seg
