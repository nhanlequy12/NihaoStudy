"""Add more Wikimedia Commons Mandarin videos (CC BY / CC BY-SA / CC0 / PD) with human-reviewed 3-line subtitles.

Two stages, so a person (or Claude) can read every ASR line before anything is published:

  python -m server.scripts.seed_commons_more asr     # download + FunASR -> media_store/<id>/asr_raw.json
  python -m server.scripts.seed_commons_more build   # commons_more_reviewed.json -> published docs + data/media mirror

The reviewed file holds, per video, the corrected hanzi and the Vietnamese line of every kept sentence, in order.
Timing comes from the ASR forced-alignment char stamps: the reviewed text is aligned to the ASR text, so fixed,
merged, split or dropped sentences keep the real timestamps of the characters that were actually spoken.
"""
from __future__ import annotations

import difflib
import json
import logging
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

from server.scripts.seed_legal_library import (
    REPO_ROOT,
    _commons_file_info,
    _estimate_hsk_level,
    _slug_id,
    flag_low_confidence,
)
from server.dictionary import UnifiedDictionary
from server.models import Segment, SourceInfo, SubtitleDoc, utc_now
from server.pipeline.asr import ASREngineManager, CharStamp, _HAN_OR_ALNUM_RE
from server.pipeline.audio import extract_wav_16k, probe_media
from server.pipeline.pinyin_sandhi import PinyinEngine
from server.pipeline.processor import SubtitleProcessor, _align_words_to_char_stamps
from server.storage import MediaStore

logger = logging.getLogger("nihao.seed_more")
UA = {"User-Agent": "NihaoStudy-seed/1.0"}
REVIEWED = Path(__file__).with_name("commons_more_reviewed.json")


def _download(url: str, dest: Path) -> None:
    tmp = dest.with_suffix(".part")
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as resp, tmp.open("wb") as out:
        while chunk := resp.read(1 << 20):
            out.write(chunk)
    tmp.replace(dest)


def _small_webm_url(file_title: str, fallback: str) -> str:
    """Prefer Commons' <=480p WebM transcode: same audio, a fraction of the bytes."""
    q = urllib.parse.urlencode({"action": "query", "titles": file_title, "prop": "videoinfo",
                                "viprop": "derivatives", "format": "json"})
    with urllib.request.urlopen(urllib.request.Request(f"https://commons.wikimedia.org/w/api.php?{q}", headers=UA), timeout=30) as r:
        pages = json.loads(r.read())["query"]["pages"]
    ders = (next(iter(pages.values())).get("videoinfo") or [{}])[0].get("derivatives") or []
    small = sorted((d for d in ders if str(d.get("transcodekey", "")).endswith(".webm") and d.get("height", 9999) <= 480),
                   key=lambda d: d.get("height", 0))
    return small[-1]["src"] if small else fallback


def run_asr(store: MediaStore, file_titles: list[str]) -> None:
    asr = ASREngineManager(REPO_ROOT / "server" / "models_cache", default_engine="funasr-paraformer")
    for title in file_titles:
        cid = _slug_id("cc", title)
        cdir = store.content_dir(cid)
        if (cdir / "asr_raw.json").exists():
            continue
        info = _commons_file_info(title)
        if not info:
            logger.warning("Skip (licence not CC0/CC BY/CC BY-SA/PD): %s", title)
            continue
        cdir.mkdir(parents=True, exist_ok=True)
        media = cdir / "media.webm"
        if not media.exists():
            _download(_small_webm_url(title, info["url"]), media)
        wav = cdir / "audio_16k.wav"
        try:
            extract_wav_16k(media, wav)
            engine, segs = asr.transcribe(wav, engine="funasr-paraformer")
        finally:
            wav.unlink(missing_ok=True)
        raw = {
            "file_title": title, "info": info, "asr_engine": engine, "duration": probe_media(media)["duration"],
            "segments": [{"start": s.start, "end": s.end, "text": s.text,
                          "stamps": [[c.char, c.start, c.end, c.confidence] for c in s.char_stamps]} for s in segs],
        }
        (cdir / "asr_raw.json").write_text(json.dumps(raw, ensure_ascii=False), encoding="utf-8")
        logger.info("ASR %s: %d segments", cid, len(segs))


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





def build(store: MediaStore) -> list[str]:
    reviewed: dict = json.loads(REVIEWED.read_text(encoding="utf-8"))
    dictionary = UnifiedDictionary(REPO_ROOT)
    dictionary.load()
    pinyin = PinyinEngine(REPO_ROOT / "server" / "models_cache")
    pinyin.ensure_g2pw()
    proc = SubtitleProcessor(dictionary, None, pinyin, None)  # type: ignore[arg-type]
    built: list[str] = []
    for cid, item in reviewed.items():
        raw = json.loads((store.content_dir(cid) / "asr_raw.json").read_text(encoding="utf-8"))
        assert raw["file_title"] == item["file_title"], cid
        rows = item["segments"]  # [[zh, vi], ...]
        stamps = align_reviewed([s for seg in raw["segments"] for s in seg["stamps"]], [r[0] for r in rows])
        segments: list[Segment] = []
        flat = []
        for si, ((zh, vi), st_list) in enumerate(zip(rows, stamps)):
            content = [c for c in st_list if _HAN_OR_ALNUM_RE.match(c.char)]
            start, end = content[0].start, content[-1].end
            annotated = pinyin.annotate_sentence(zh)
            timings = _align_words_to_char_stamps(annotated, st_list, start, end)
            words, py, py_base = proc._build_segment_words(
                text=zh, vi_text=vi, seg_idx=si, start_word_idx=len(flat), annotated=annotated, timings=timings)
            flat.extend(words)
            confs = [w.confidence for w in words if not w.is_punct] or [1.0]
            segments.append(Segment(id=si, start=start, end=end, zh=zh, pinyin=py, pinyin_base=py_base, vi=vi,
                                    confidence=round(sum(confs) / len(confs), 3), words=words))
        for a, b in zip(segments, segments[1:]):
            assert a.start <= b.start, (cid, a.id)
        info = raw["info"]
        now = utc_now()
        doc = SubtitleDoc(
            schema_version="1.0",
            content_id=cid,
            title=item["title"],
            content_type="video",
            topic=item["topic"],
            artist=info["author"],
            status="published",
            source=SourceInfo(
                source_type=info["source_type"],
                source_name=f"Wikimedia Commons ({item['file_title']})",
                author=info["author"],
                license=info["license"],
                source_url=info["commons_url"],
                public_thumbnail_url=info.get("thumburl") or "",
            ),
            media_url=f"/media-files/{cid}/media.webm",
            public_media_url=info["url"],
            media_filename="media.webm",
            duration=raw["duration"],
            asr_engine=raw["asr_engine"],
            translation_engine="manual-claude",
            subtitle_mode="full",
            created_at=now,
            updated_at=now,
            segments=segments,
            words=flat,
        )
        doc.stats = {**flag_low_confidence(segments), "pinyin_engine": pinyin.backend_name,
                     "hsk_estimate": _estimate_hsk_level(flat)}
        store.save_doc(doc, save_auto_baseline=True)
        built.append(cid)
        logger.info("Built %s: %d segments, %d words", cid, len(segments), len(flat))
    return built


def _self_check() -> None:
    asr = [["你", 0.0, 0.2, 0.9], ["号", 0.2, 0.4, 0.9], ["，", 0.4, 0.4, 1.0], ["噪", 1.0, 1.2, 0.9], ["再", 2.0, 2.2, 0.9], ["见", 2.2, 2.4, 0.9]]
    out = align_reviewed(asr, ["你好！", "再见。"])  # fix 号->好, drop noise 噪
    assert [c.char for c in out[0]] == ["你", "好", "！"] and out[0][1].start == 0.2 and out[0][1].confidence == 1.0
    assert out[1][0].start == 2.0 and out[1][1].end == 2.4 and out[1][2].start == 2.4


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    _self_check()
    st = MediaStore(REPO_ROOT / "media_store", static_mirror_dir=REPO_ROOT / "data" / "media")
    if sys.argv[1:2] == ["asr"]:
        titles = ([ln.strip() for ln in Path(sys.argv[2]).read_text(encoding="utf-8").splitlines() if ln.strip()]
                  if len(sys.argv) > 2 else [v["file_title"] for v in json.loads(REVIEWED.read_text(encoding="utf-8")).values()])
        run_asr(st, titles)
    elif sys.argv[1:2] == ["build"]:
        ids = build(st)
        total = 0
        for cid in ids:  # changed_id rewrites only that item file; other mirrored items stay byte-for-byte
            total = st.export_static_catalog(changed_id=cid)
        print("published total:", total, "new:", ids)
    else:
        sys.exit(__doc__)
