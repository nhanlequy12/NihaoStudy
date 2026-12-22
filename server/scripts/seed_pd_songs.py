"""Songs and poems whose LYRICS are public domain, synced to a YouTube video, plus study-starter placeholders for hits.

  python -m server.scripts.seed_pd_songs build    # pd_songs_reviewed.json -> media_store (published)
  python -m server.scripts.seed_pd_songs build --export   # ...and mirror each new item to data/media

"youtube": "lines" holds each different line once; "times" holds [start, end, line index] for every time a line is sung or
   read. The times were read off the captions burned into the video itself, so changing embed_id means reading them again.
"placeholders": official YouTube embed + 2 study lines (summary + keywords). Never the song's lyrics.
"""
from __future__ import annotations

import json
import logging
import re
import sys
import urllib.request
from pathlib import Path

from server.scripts.seed_legal_library import REPO_ROOT, UA_WEB, _finalize_doc, _slug_id, _verify_oembed
from server.dictionary import UnifiedDictionary
from server.models import SourceInfo, SubtitleDoc, utc_now
from server.pipeline.lrc_parser import build_segments_from_timed_rows
from server.pipeline.pinyin_sandhi import PinyinEngine
from server.storage import MediaStore

logger = logging.getLogger("nihao.seed_pd_songs")
REVIEWED = Path(__file__).with_name("pd_songs_reviewed.json")
TOPIC = "Thơ & Dân ca"


def _yt_length(vid: str) -> float:
    """Video length from the watch page; 0 if YouTube does not say."""
    try:
        with urllib.request.urlopen(urllib.request.Request(f"https://www.youtube.com/watch?v={vid}", headers=UA_WEB), timeout=15) as r:
            m = re.search(r'"lengthSeconds":"(\d+)"', r.read().decode("utf-8", errors="replace"))
        return float(m.group(1)) if m else 0.0
    except Exception:
        return 0.0


def timed_rows(item: dict) -> list[dict]:
    return [{"start": a, "end": b, "zh": item["lines"][i][0], "vi": item["lines"][i][1]} for a, b, i in item["times"]]


def build_youtube(store: MediaStore, entries: list[dict], *, placeholder: bool, pinyin: PinyinEngine,
                  dictionary: UnifiedDictionary, used_ids: set[str]) -> list[str]:
    built = []
    for item in entries:
        cid = item.get("content_id") or _slug_id("song" if placeholder else "pd_song", item["title"])
        vid = item["embed_id"]
        if vid in used_ids and not store.load_doc(cid):
            logger.warning("Skip %s: YouTube id %s already used by another item", item["title"], vid)
            continue
        meta = _verify_oembed(vid)
        if not meta:
            logger.warning("Skip %s: oEmbed check failed for %s", item["title"], vid)
            continue
        duration = _yt_length(vid)
        if placeholder:  # same 2-line study card as the seed_legal_library placeholders
            duration = duration or 180.0
            rows, t = [], 1.0
            for zh, vi in item["lines"]:
                d = round(max(4.0, len(zh) * 0.25), 2)
                rows.append({"start": t, "end": round(t + d, 2), "zh": zh, "vi": vi})
                t = round(t + d + 0.5, 2)
        else:
            rows = timed_rows(item)
            duration = max(duration, rows[-1]["end"])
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
            asr_engine="embed:youtube" if placeholder else "video-captions",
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
    used_ids = {(d.get("source") or {}).get("embed_id") for d in store.list_docs()} - {None, ""}
    return (build_youtube(store, reviewed["youtube"], placeholder=False, pinyin=pinyin, dictionary=dictionary, used_ids=used_ids)
            + build_youtube(store, reviewed["placeholders"], placeholder=True, pinyin=pinyin, dictionary=dictionary, used_ids=used_ids))


def _self_check() -> None:
    reviewed = json.loads(REVIEWED.read_text(encoding="utf-8"))
    for item in reviewed["youtube"] + reviewed["placeholders"]:
        assert re.fullmatch(r"[A-Za-z0-9_-]{11}", item["embed_id"]) and all(zh and vi for zh, vi in item["lines"]), item["title"]
    for item in reviewed["youtube"]:
        assert item.get("pd_note"), item["title"]  # every lyric item states why its words are public domain
        rows = timed_rows(item)
        assert all(0 < r["end"] - r["start"] < 25 for r in rows), item["title"]
        assert all(x["end"] <= y["start"] for x, y in zip(rows, rows[1:])), item["title"]
        assert {t[2] for t in item["times"]} == set(range(len(item["lines"]))), item["title"]  # no line left without a time
    for item in reviewed["placeholders"]:
        assert len(item["lines"]) == 2 and item["lines"][1][0].startswith("关键词"), item["title"]  # summary + keywords only


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    _self_check()
    st = MediaStore(REPO_ROOT / "media_store", static_mirror_dir=REPO_ROOT / "data" / "media")
    if sys.argv[1:2] == ["build"]:
        ids = build(st)
        if "--export" in sys.argv:
            for cid in ids:
                st.export_static_catalog(changed_id=cid)
        print("built:", len(ids), ids)
    else:
        sys.exit(__doc__)
