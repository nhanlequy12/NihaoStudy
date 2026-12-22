"""Automated unit tests for Step 1 pipeline: compliance gate, jieba+g2pW+sandhi, dict, exporters, accuracy."""
from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(REPO_ROOT))

from server.dictionary import UnifiedDictionary
from server.models import (
    CharPinyin,
    Segment,
    SourceInfo,
    SubtitleDoc,
    WordToken,
    validate_source_and_license,
)
from server.pipeline.accuracy import evaluate_accuracy, parse_reference
from server.pipeline.confidence import flag_low_confidence
from server.pipeline.exporters import export_ass, export_vtt
from server.pipeline.pinyin_sandhi import PinyinEngine


def test_license_compliance_blocks_nd_and_missing():
    # ND must be rejected by Pydantic validator
    with pytest.raises(Exception):
        SourceInfo(
            source_type="cc-by",
            source_name="Demo",
            author="Alice",
            license="CC BY-ND 4.0",
        )

    # Missing author for CC BY must fail compliance gate
    s_no_author = SourceInfo(
        source_type="cc-by",
        source_name="Wikimedia",
        author="",
        license="CC BY 4.0",
    )
    errs = validate_source_and_license(s_no_author, require_complete=True)
    assert any("tác giả" in e.lower() for e in errs)

    # Written permission without proof must fail
    s_no_proof = SourceInfo(
        source_type="written_permission",
        source_name="Kênh ABC",
        author="Tác giả A",
        license="Được tác giả đồng ý bằng văn bản",
        permission_proof="",
    )
    errs = validate_source_and_license(s_no_proof, require_complete=True)
    assert any("bằng chứng" in e.lower() for e in errs)

    # Valid CC BY-SA passes cleanly
    s_ok = SourceInfo(
        source_type="cc-by-sa",
        source_name="Wikimedia Commons",
        author="Tester",
        license="CC BY-SA 4.0",
    )
    assert validate_source_and_license(s_ok, require_complete=True) == []


def test_tone_sandhi_rules_bu_yi_third_tone():
    eng = PinyinEngine(REPO_ROOT / "server" / "models_cache")

    # 不 before tone 4 -> bú; before tone 1/2/3 -> bù
    w1 = eng.annotate_sentence("不是问题，不好看")
    py1 = " ".join(w["pinyin"] for w in w1 if not w["is_punct"])
    assert "bú shì" in py1
    assert "bù hǎo" in py1

    # 一 before tone 4 / 个 -> yí; before tone 1/2/3 -> yì; ordinal 第一 -> dì yī; V一V -> yi
    w2 = eng.annotate_sentence("一个人一天一起看一看第一")
    chars2 = [c for w in w2 for c in w["chars"]]
    by_idx = [(c.char, c.pinyin) for c in chars2]
    assert by_idx[0] == ("一", "yí")   # 一个
    assert by_idx[3] == ("一", "yì")   # 一天
    assert by_idx[5] == ("一", "yì")   # 一起
    assert by_idx[8] == ("一", "yi")   # 看一看
    assert by_idx[-1] == ("一", "yī")  # 第一

    # Consecutive 3rd tones: 你好 -> ní hǎo; 展览馆 (2+1) -> zhán lán guǎn; 我很好 (1+2) -> wǒ hén hǎo
    w3 = eng.annotate_sentence("你好")
    assert " ".join(c.pinyin for w in w3 for c in w["chars"]) == "ní hǎo"

    w4 = eng.annotate_sentence("展览馆")
    assert " ".join(c.pinyin for w in w4 for c in w["chars"]) == "zhán lán guǎn"


def test_polyphones_with_g2pw_if_available():
    eng = PinyinEngine(REPO_ROOT / "server" / "models_cache")
    if not eng.ensure_g2pw():
        pytest.skip("g2pW model not initialized in this test run")
    # Classic polyphones from spec: 了, 行, 长, 得, 还, 重
    checks = [
        ("银行", "háng"),
        ("不行", "xíng"),
        ("长大", "zhǎng"),
        ("很长", "cháng"),
        ("重要", "zhòng"),
        ("重新", "chóng"),
        ("还给我", "huán"),
        ("还有", "hái"),
        ("了解", "liǎo"),
        ("好了", "le"),
    ]
    hits = 0
    for phrase, expected in checks:
        ws = eng.annotate_sentence(phrase)
        pys = [c.pinyin_base for w in ws for c in w["chars"]]
        if expected in pys:
            hits += 1
    assert hits >= 8, f"Expected >= 8/10 polyphones right, got {hits}/10"


def test_mainland_reading_fixes():
    eng = PinyinEngine(REPO_ROOT / "server" / "models_cache")
    if not eng.ensure_g2pw():
        pytest.skip("g2pW model not initialized in this test run")
    checks = [
        ("怒发冲冠", "nù fà chōng guān"), ("悲白发", "bēi bái fà"), ("明白发生", "míng bái fā shēng"),
        ("寂寞", "jì mò"), ("更上一层楼", "gèng shàng yì céng lóu"), ("在一层", "zài yī céng"),
        ("一千升", "yì qiān shēng"), ("相框", "xiàng kuàng"), ("接龙吹打发源于", "jiē lóng chuī dǎ fā yuán yú"),
    ]
    for text, expected in checks:
        assert " ".join(w["pinyin"] for w in eng.annotate_sentence(text)) == expected, text


def test_unified_dictionary_nihao_cvdict_cedict_unihan():
    d = UnifiedDictionary(REPO_ROOT)
    d.load()
    r = d.lookup("银行")
    assert r["found"]
    assert "ngân hàng" in r["meaning_vi"].lower()
    assert r["han_viet"] == "ngân hàng"
    assert r["meaning_en"]


def test_exporters_and_accuracy_report():
    src = SourceInfo(
        source_type="self_created",
        source_name="Self Test",
        author="Me",
        license="Tự sáng tác",
    )
    wt = WordToken(
        index=0,
        hanzi="你好",
        pinyin="ní hǎo",
        pinyin_base="nǐ hǎo",
        chars=[
            CharPinyin(char="你", pinyin="ní", pinyin_base="nǐ", tone=2, tone_base=3, sandhi_rule="tone3_pair"),
            CharPinyin(char="好", pinyin="hǎo", pinyin_base="hǎo", tone=3, tone_base=3),
        ],
        start=0.0,
        end=1.2,
        segment_id=0,
        sentence_zh="你好",
        sentence_vi="Xin chào",
        confidence=0.95,
        han_viet="nhĩ hảo",
        meaning_vi="xin chào",
        meaning_en="hello",
    )
    seg = Segment(
        id=0,
        start=0.0,
        end=1.2,
        zh="你好",
        pinyin="ní hǎo",
        pinyin_base="nǐ hǎo",
        vi="Xin chào",
        confidence=0.95,
        words=[wt],
    )
    flag_low_confidence([seg])
    doc = SubtitleDoc(
        content_id="test_1",
        title="Test",
        source=src,
        media_url="/media-files/test_1/media.mp4",
        duration=1.2,
        asr_engine="funasr-paraformer-zh",
        segments=[seg],
        words=[wt],
    )

    vtt = export_vtt(doc)
    assert "WEBVTT" in vtt and "ní hǎo\n你好\nXin chào" in vtt

    ass = export_ass(doc)
    assert "Style: Pinyin" in ass and "Style: Hanzi" in ass and "Style: Viet" in ass

    ref = parse_reference("text", "0.0-1.25 | 你好 | ní hǎo | Xin chào")
    rep = evaluate_accuracy(doc, ref)
    assert rep.cer == 0.0
    assert rep.pinyin_accuracy == 1.0
    assert rep.timestamp_end_mae_ms == 50.0


def test_lrc_fast_cues_confidence_reset_accuracy_overlap_and_ssrf_guard():
    from server.pipeline.lrc_parser import parse_timed_script
    from server.pipeline.translator import validate_llm_base_url

    # 1. Fast LRC lines < 0.55s apart never overlap (#17)
    rows = parse_timed_script("lrc", "[00:05.00] 第一句\n[00:05.35] 第二句\n[00:08.00] 第三句")
    assert len(rows) == 3
    assert rows[0]["end"] < rows[1]["start"]
    assert rows[1]["end"] < rows[2]["start"]

    # 2. flag_low_confidence resets stale word reasons after fixing (#13)
    w = WordToken(
        index=0, hanzi="你好", pinyin="ní hǎo", pinyin_base="nǐ hǎo",
        start=0.0, end=1.0, segment_id=0, sentence_zh="你好", sentence_vi="Xin chào",
        confidence=0.95, low_confidence=True, confidence_reasons=["Cảnh báo cũ"],
        meaning_vi="xin chào",
    )
    seg = Segment(
        id=0, start=0.0, end=1.0, zh="你好", pinyin="ní hǎo", pinyin_base="nǐ hǎo",
        vi="Xin chào", confidence=0.95, words=[w],
    )
    flag_low_confidence([seg])
    assert w.confidence_reasons == []
    assert w.low_confidence is False

    # 3. Accuracy matches by best overlap when ASR splits one sentence into two (#12)
    src = SourceInfo(source_type="self_created", source_name="S", license="self")
    s0 = Segment(id=0, start=0.0, end=1.0, zh="你好", pinyin="ní hǎo", pinyin_base="nǐ hǎo", vi="Chào")
    s1 = Segment(id=1, start=1.0, end=2.0, zh="世界", pinyin="shì jiè", pinyin_base="shì jiè", vi="Thế giới")
    s2 = Segment(id=2, start=2.2, end=3.5, zh="再见", pinyin="zài jiàn", pinyin_base="zài jiàn", vi="Tạm biệt")
    doc = SubtitleDoc(content_id="split_test", title="T", source=src, segments=[s0, s1, s2], words=[])
    ref = [
        {"zh": "你好世界", "pinyin": "", "vi": "", "start": 0.0, "end": 2.0},
        {"zh": "再见", "pinyin": "", "vi": "", "start": 2.2, "end": 3.5},
    ]
    rep = evaluate_accuracy(doc, ref)
    # Second ref sentence ("再见") must match s2 ("再见"), NOT s1 ("世界")!
    assert rep.segment_diffs[1].auto_zh == "再见"
    assert rep.segment_diffs[1].cer == 0.0

    # 4. SSRF validator rejects internal/metadata IPs & non-Ollama localhost ports (#5)
    for bad in ("http://169.254.169.254/latest", "http://127.0.0.1:8787", "file:///etc/passwd", "http://api.openai.com/v1"):
        with pytest.raises(ValueError):
            validate_llm_base_url(bad)
    assert validate_llm_base_url("http://127.0.0.1:11434/v1") == "http://127.0.0.1:11434/v1"

    # 5. SourceInfo blocks javascript: URLs but allows official_embed with All Rights Reserved (#6, #10)
    with pytest.raises(Exception):
        SourceInfo(source_type="self_created", source_name="S", license="self", source_url="javascript:alert(1)")
    emb = SourceInfo(
        source_type="official_embed",
        source_name="YouTube",
        license="Standard YouTube License (All Rights Reserved)",
        embed_platform="youtube",
        embed_id="dQw4w9WgXcQ",
    )
    assert emb.embed_id == "dQw4w9WgXcQ"


def test_image_ocr_confidence_and_bbox_model():
    from server.models import OcrBox
    from server.pipeline.ocr import RawOcrLine, _sort_reading_order

    # 1. Static image segments (start=0, end=0) must NOT be flagged for timestamp duration
    w_ok = WordToken(
        index=0, hanzi="谢谢", pinyin="xiè xie", pinyin_base="xiè xie",
        start=0.0, end=0.0, segment_id=0, sentence_zh="谢谢", sentence_vi="Cảm ơn",
        confidence=0.98, meaning_vi="cảm ơn",
    )
    seg_ok = Segment(
        id=0, start=0.0, end=0.0, zh="谢谢", pinyin="xiè xie", pinyin_base="xiè xie",
        vi="Cảm ơn", confidence=0.98, words=[w_ok],
        bbox=OcrBox(x=0.1, y=0.2, w=0.4, h=0.08, polygon=[[0.1, 0.2], [0.5, 0.2], [0.5, 0.28], [0.1, 0.28]]),
    )
    w_low = WordToken(
        index=1, hanzi="模糊", pinyin="mó hu", pinyin_base="mó hu",
        start=0.0, end=0.0, segment_id=1, sentence_zh="模糊", sentence_vi="",
        confidence=0.61, meaning_vi="mơ hồ",
    )
    seg_low = Segment(
        id=1, start=0.0, end=0.0, zh="模糊", pinyin="mó hu", pinyin_base="mó hu",
        vi="", confidence=0.61, words=[w_low],
        bbox=OcrBox(x=0.1, y=0.4, w=0.3, h=0.08),
    )
    flag_low_confidence([seg_ok, seg_low], is_image=True)
    assert seg_ok.low_confidence is False
    assert seg_ok.confidence_reasons == []
    assert seg_low.low_confidence is True
    assert any("OCR" in r for r in w_low.confidence_reasons)
    assert any("Độ tin cậy dòng thấp" in r for r in seg_low.confidence_reasons)
    assert any("bản dịch" in r.lower() for r in seg_low.confidence_reasons)

    # 2. Reading-order clustering sorts top-to-bottom, then left-to-right within same row
    raw_lines = [
        RawOcrLine(text="B2", confidence=0.99, bbox=OcrBox(x=0.55, y=0.50, w=0.2, h=0.08)),
        RawOcrLine(text="A2", confidence=0.99, bbox=OcrBox(x=0.55, y=0.11, w=0.2, h=0.08)),
        RawOcrLine(text="A1", confidence=0.99, bbox=OcrBox(x=0.10, y=0.10, w=0.3, h=0.08)),
        RawOcrLine(text="B1", confidence=0.99, bbox=OcrBox(x=0.10, y=0.51, w=0.3, h=0.08)),
    ]
    ordered = _sort_reading_order(raw_lines)
    assert [x.text for x in ordered] == ["A1", "A2", "B1", "B2"]


def test_pinyin_mainland_readings_and_neutral_tones():
    eng = PinyinEngine(Path(__file__).resolve().parents[1] / "models_cache")
    base = lambda zh: [w["pinyin_base"].replace(" ", "") for w in eng.annotate_sentence(zh) if not w["is_punct"]]
    text = lambda zh: "".join(base(zh))
    assert text("危楼高百尺") == "wēilóugāobǎichǐ"
    assert text("将进酒，杯莫停") == "qiāngjìnjiǔbēimòtíng"
    assert text("夕阳山外山") == "xīyángshānwàishān"
    assert text("学生的时候") == "xuéshengdeshíhou" and "xuéshēng" in text("他是大学生")
    assert "sìde" in text("很相似的银夜") and "shìde" in text("蜜也似的银夜")
