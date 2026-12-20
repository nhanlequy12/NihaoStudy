"""Add learnable songs whose LYRICS are public domain, plus study-starter placeholders (no lyrics) for requested hits.

  python -m server.scripts.seed_pd_songs asr      # A: download Commons recordings + whisper -> media_store/<id>/asr_raw.json
  python -m server.scripts.seed_pd_songs build    # A + B + C from pd_songs_reviewed.json -> media_store (published)
  python -m server.scripts.seed_pd_songs build --export   # ...and mirror each new item to data/media

A. "commons": Wikimedia Commons recordings (CC0 / PD / CC BY / CC BY-SA) of songs with PD lyrics. The reviewed lyric
   lines are aligned to whisper char stamps (seed_commons_more.align_reviewed), so every line has real timestamps.
   "unsynced": true skips whisper (old 78rpm sides defeat it) and spreads the lines like B.
B. "youtube": classical poems / pre-1955 lyrics sung in an oEmbed-verified YouTube video. Timings are spread over the
   video length and the item is marked asr_engine="public_domain_lyrics" (the app shows it as "chưa khớp nhạc").
C. "placeholders": official YouTube embed + 2 study lines (summary + keywords). Never the song's lyrics.
"""
from __future__ import annotations

import json
import logging
import re
import subprocess
import sys
import urllib.parse
import urllib.request
from pathlib import Path

from server.scripts.seed_legal_library import (
    REPO_ROOT,
    UA_WEB,
    _commons_file_info,
    _finalize_doc,
    _slug_id,
    _verify_oembed,
)
from server.scripts.seed_commons_more import UA, _download, align_reviewed
from server.dictionary import UnifiedDictionary
from server.models import Segment, SourceInfo, SubtitleDoc, utc_now
from server.pipeline.asr import ASREngineManager, _HAN_OR_ALNUM_RE, _to_simplified
from server.pipeline.audio import extract_wav_16k, probe_media
from server.pipeline.lrc_parser import build_segments_from_timed_rows
from server.pipeline.pinyin_sandhi import PinyinEngine
from server.pipeline.processor import SubtitleProcessor, _align_words_to_char_stamps
from server.storage import MediaStore

logger = logging.getLogger("nihao.seed_pd_songs")
REVIEWED = Path(__file__).with_name("pd_songs_reviewed.json")
TOPIC = "Thơ & Dân ca"


# ---------- A. Commons recordings, synced ----------
def _commons_audio_urls(file_title: str) -> tuple[str, str]:
    """(original url, best browser-playable url): the MP3 transcode for audio files, else the original."""
    q = urllib.parse.urlencode({"action": "query", "titles": file_title, "prop": "videoinfo",
                                "viprop": "url|derivatives", "format": "json"})
    with urllib.request.urlopen(urllib.request.Request(f"https://commons.wikimedia.org/w/api.php?{q}", headers=UA), timeout=30) as r:
        vi = (next(iter(json.loads(r.read())["query"]["pages"].values())).get("videoinfo") or [{}])[0]
    mp3 = next((d["src"] for d in vi.get("derivatives") or [] if d.get("transcodekey") == "mp3"), "")
    return vi["url"], mp3 or vi["url"]


def _whisper_no_vad(asr: ASREngineManager, wav: Path, prompt: str) -> list[dict]:
    """Whisper large-v3 without VAD (VAD drops whole old/accompanied recordings), lyric text as the prompt."""
    import soundfile as sf

    audio, _sr = sf.read(str(wav), dtype="float32")
    segs, _ = asr._get_whisper("large-v3").transcribe(
        audio, language="zh", beam_size=5, word_timestamps=True, vad_filter=False,
        condition_on_previous_text=False, initial_prompt=prompt)
    out = []
    for s in segs:
        stamps = []
        for w in s.words or []:
            chars = [c for c in _to_simplified((w.word or "").strip()) if not c.isspace()]
            step = (max(w.end, w.start + 0.03) - w.start) / max(len(chars), 1)
            stamps += [[c, round(w.start + k * step, 3), round(w.start + (k + 1) * step, 3), round(float(w.probability), 3)]
                       for k, c in enumerate(chars)]
        out.append({"start": s.start, "end": s.end, "text": _to_simplified(s.text.strip()), "stamps": stamps})
    return out


def run_asr(store: MediaStore, commons: dict) -> None:
    asr = ASREngineManager(REPO_ROOT / "server" / "models_cache")
    for title, item in commons.items():
        cid = _slug_id("pd_song", title)
        cdir = store.content_dir(cid)
        if (cdir / "asr_raw.json").exists():
            continue
        info = _commons_file_info(title)
        if not info:
            logger.warning("Skip (licence not CC0/CC BY/CC BY-SA/PD): %s", title)
            continue
        orig_url, play_url = _commons_audio_urls(title)
        cdir.mkdir(parents=True, exist_ok=True)
        src = cdir / ("source" + Path(urllib.parse.urlparse(orig_url).path).suffix)
        _download(orig_url, src)
        media = cdir / "media.webm"  # /media-files only serves media.<video ext>; webm holds opus/vorbis audio fine
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(src), "-vn", "-c:a", "libopus", "-b:a", "96k", str(media)], check=True)
        src.unlink()
        segs: list[dict] = []
        if not item.get("unsynced"):
            wav = cdir / "audio_16k.wav"
            try:
                extract_wav_16k(media, wav)
                segs = _whisper_no_vad(asr, wav, "".join(r[0] for r in item["segments"])[:200])
            finally:
                wav.unlink(missing_ok=True)
        info["play_url"] = play_url
        raw = {"file_title": title, "info": info,
               "asr_engine": "public_domain_lyrics" if item.get("unsynced") else "faster-whisper-large-v3",
               "duration": probe_media(media)["duration"], "segments": segs}
        (cdir / "asr_raw.json").write_text(json.dumps(raw, ensure_ascii=False), encoding="utf-8")
        logger.info("ASR %s: %d segments", cid, len(segs))


def build_commons(store: MediaStore, commons: dict, pinyin: PinyinEngine, proc: SubtitleProcessor) -> list[str]:
    built = []
    for title, item in commons.items():
        cid = _slug_id("pd_song", title)
        raw = json.loads((store.content_dir(cid) / "asr_raw.json").read_text(encoding="utf-8"))
        rows = item["segments"]
        if item.get("unsynced"):
            segments, flat, _ = build_segments_from_timed_rows(spread_rows(rows, raw["duration"]), pinyin_engine=pinyin,
                                                               dictionary=proc.dictionary)
            rows = []  # skip the char-stamp alignment below
        else:
            segments, flat = [], []
        stamps = align_reviewed([s for seg in raw["segments"] for s in seg["stamps"]], [r[0] for r in rows])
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
            content_id=cid, title=item["title"], content_type="song", topic=TOPIC, artist=item["artist"],
            status="published",
            source=SourceInfo(
                source_type=info["source_type"],
                source_name=f"Wikimedia Commons ({title}) · {item['pd_note']}",
                author=info["author"],
                license=f"{info['license']} (bản ghi) · Lời thuộc phạm vi công cộng",
                source_url=info["commons_url"],
            ),
            media_url=f"/media-files/{cid}/media.webm", public_media_url=info["play_url"], media_filename="media.webm",
            duration=raw["duration"], asr_engine=raw["asr_engine"],
            translation_engine="nihao-authored" if item.get("unsynced") else "manual-claude",
            subtitle_mode="full", created_at=now, updated_at=now, segments=segments, words=flat,
        )
        _finalize_doc(store, pinyin, doc)
        built.append(cid)
        logger.info("Built %s (Commons, %s): %d segments", cid, raw["asr_engine"], len(segments))
    return built


# ---------- B / C. YouTube embeds ----------
def _yt_length(vid: str) -> float:
    """Video length from the watch page; 0 if YouTube does not say."""
    try:
        with urllib.request.urlopen(urllib.request.Request(f"https://www.youtube.com/watch?v={vid}", headers=UA_WEB), timeout=15) as r:
            m = re.search(r'"lengthSeconds":"(\d+)"', r.read().decode("utf-8", errors="replace"))
        return float(m.group(1)) if m else 0.0
    except Exception:
        return 0.0


def spread_rows(lines: list[list[str]], duration: float) -> list[dict]:
    """Unsynced lyrics: spread the lines over the middle of the video, each slot sized by its character count."""
    lead = min(max(duration * 0.08, 2.0), 20.0)
    span = max(duration - 2 * lead, len(lines) * 2.5)
    total = sum(len(zh) for zh, _ in lines)
    rows, t = [], lead
    for zh, vi in lines:
        slot = span * len(zh) / total
        rows.append({"start": round(t, 2), "end": round(t + slot - min(0.5, slot * 0.1), 2), "zh": zh, "vi": vi})
        t += slot
    return rows


def build_youtube(store: MediaStore, entries: list[dict], *, placeholder: bool, pinyin: PinyinEngine,
                  dictionary: UnifiedDictionary, used_ids: set[str]) -> list[str]:
    built = []
    for item in entries:
        cid = _slug_id("song" if placeholder else "pd_song", item["title"])
        vid = item["embed_id"]
        if vid in used_ids and not store.load_doc(cid):
            logger.warning("Skip %s: YouTube id %s already used by another item", item["title"], vid)
            continue
        meta = _verify_oembed(vid)
        if not meta:
            logger.warning("Skip %s: oEmbed check failed for %s", item["title"], vid)
            continue
        duration = _yt_length(vid) or 180.0
        if placeholder:  # same 2-line study card as the seed_legal_library placeholders
            rows, t = [], 1.0
            for zh, vi in item["lines"]:
                d = round(max(4.0, len(zh) * 0.25), 2)
                rows.append({"start": t, "end": round(t + d, 2), "zh": zh, "vi": vi})
                t = round(t + d + 0.5, 2)
        else:
            rows = spread_rows(item["lines"], duration)
        segs, flat, _ = build_segments_from_timed_rows(rows, pinyin_engine=pinyin, dictionary=dictionary)
        now = utc_now()
        src = SourceInfo(
            source_type="official_embed",
            source_name=f"YouTube · {meta['author_name']}" + ("" if placeholder else " (Lời: Public Domain)"),
            author=item["artist"],
            license=("Nhúng trình phát chính thức YouTube" if placeholder
                     else f"YouTube Official IFrame Embed · {item['pd_note']}"),
            source_url=meta["watch_url"], embed_platform="youtube", embed_id=vid, thumbnail_url=meta["thumbnail_url"],
        )
        doc = SubtitleDoc(
            content_id=cid, title=item["title"], content_type="song",
            topic="Nhạc Hoa" if placeholder else TOPIC, artist=item["artist"], status="published", source=src,
            media_url="", duration=duration,
            asr_engine="embed:youtube" if placeholder else "public_domain_lyrics",
            translation_engine="nihao-study-starter" if placeholder else "nihao-authored",
            subtitle_mode="study_starter" if placeholder else "full",
            created_at=now, updated_at=now, segments=segs, words=flat,
        )
        _finalize_doc(store, pinyin, doc)
        used_ids.add(vid)
        built.append(cid)
        logger.info("Built %s (%s): %s · %s · %d lines · %.0fs", cid, "placeholder" if placeholder else "YouTube PD",
                    vid, meta["oembed_title"][:60], len(segs), duration)
    return built


def build(store: MediaStore) -> list[str]:
    reviewed = json.loads(REVIEWED.read_text(encoding="utf-8"))
    dictionary = UnifiedDictionary(REPO_ROOT)
    dictionary.load()
    pinyin = PinyinEngine(REPO_ROOT / "server" / "models_cache")
    pinyin.ensure_g2pw()
    proc = SubtitleProcessor(dictionary, None, pinyin, None)  # type: ignore[arg-type]
    used_ids = {(d.get("source") or {}).get("embed_id") for d in store.list_docs()} - {None, ""}
    return (build_commons(store, reviewed["commons"], pinyin, proc)
            + build_youtube(store, reviewed["youtube"], placeholder=False, pinyin=pinyin, dictionary=dictionary, used_ids=used_ids)
            + build_youtube(store, reviewed["placeholders"], placeholder=True, pinyin=pinyin, dictionary=dictionary, used_ids=used_ids))


def _self_check() -> None:
    rows = spread_rows([["春眠不觉晓，", "a"], ["处处闻啼鸟。", "b"], ["夜来风雨声，花落知多少。", "c"]], 100.0)
    assert rows[0]["start"] == 8.0 and all(r["start"] < r["end"] <= 92.0 for r in rows)
    assert all(a["end"] <= b["start"] for a, b in zip(rows, rows[1:]))
    assert rows[2]["end"] - rows[2]["start"] > rows[0]["end"] - rows[0]["start"]  # longer line, longer slot
    reviewed = json.loads(REVIEWED.read_text(encoding="utf-8"))
    for item in reviewed["youtube"] + reviewed["placeholders"]:
        assert re.fullmatch(r"[A-Za-z0-9_-]{11}", item["embed_id"]) and all(zh and vi for zh, vi in item["lines"]), item["title"]
    for item in reviewed["youtube"] + list(reviewed["commons"].values()):
        assert item.get("pd_note"), item["title"]  # every lyric item states why its words are public domain
    for item in reviewed["placeholders"]:
        assert len(item["lines"]) == 2 and item["lines"][1][0].startswith("关键词"), item["title"]  # summary + keywords only


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    _self_check()
    st = MediaStore(REPO_ROOT / "media_store", static_mirror_dir=REPO_ROOT / "data" / "media")
    if sys.argv[1:2] == ["asr"]:
        run_asr(st, json.loads(REVIEWED.read_text(encoding="utf-8"))["commons"])
    elif sys.argv[1:2] == ["build"]:
        ids = build(st)
        if "--export" in sys.argv:
            for cid in ids:
                st.export_static_catalog(changed_id=cid)
        print("built:", len(ids), ids)
    else:
        sys.exit(__doc__)
