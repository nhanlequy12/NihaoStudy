"""Filesystem-backed persistence for uploaded media, official embeds, subtitles, exports, and static catalog mirror."""
from __future__ import annotations

import json
import os
import shutil
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from server.models import JobState, SubtitleDoc, utc_now
from server.pipeline.exporters import export_ass, export_vtt


def _atomic_write_text(path: Path, text: str) -> None:
    """Write UTF-8 text via sibling temp file + atomic replace so crashes never corrupt JSON."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{uuid.uuid4().hex[:8]}.tmp")
    try:
        tmp.write_text(text, encoding="utf-8")
        for attempt in range(40):
            try:
                os.replace(tmp, path)
                break
            except PermissionError:
                # Windows từ chối thay tệp đang có người đọc (vd. trang hỏi tiến độ job): chờ rồi thử lại
                if attempt == 39:
                    raise
                time.sleep(0.05)
    finally:
        if tmp.exists():
            tmp.unlink(missing_ok=True)


def _to_static_doc_payload(raw: dict) -> Optional[dict]:
    """Adapt a published doc for static hosting (where media_store/ is not served).

    Returns None for local-only videos that have no public CDN URL.
    """
    src = dict(raw.get("source") or {})
    is_embed = src.get("source_type") == "official_embed"
    media_url = str(raw.get("media_url") or "")
    pub_media = str(raw.get("public_media_url") or "")
    pub_thumb = str(src.get("public_thumbnail_url") or "")

    if is_embed:
        return raw
    if media_url.startswith("/media-files/"):
        if not pub_media:
            return None
        out = dict(raw)
        out["media_url"] = pub_media
        if pub_thumb:
            src["thumbnail_url"] = pub_thumb
        elif str(src.get("thumbnail_url") or "").startswith("/media-files/"):
            src["thumbnail_url"] = pub_media if raw.get("content_type") in ("image", "meme") else ""
        out["source"] = src
        return out
    return raw


class MediaStore:
    def __init__(self, store_root: Path, static_mirror_dir: Optional[Path] = None) -> None:
        self.root = store_root
        self.root.mkdir(parents=True, exist_ok=True)
        self.jobs_dir = self.root / "_jobs"
        self.jobs_dir.mkdir(parents=True, exist_ok=True)
        self.static_mirror_dir = static_mirror_dir

    def new_content_id(self, prefix: str = "vid") -> str:
        ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
        return f"{prefix}_{ts}_{uuid.uuid4().hex[:6]}"

    def content_dir(self, content_id: str) -> Path:
        safe = "".join(c for c in content_id if c.isalnum() or c in ("_", "-"))
        if not safe or safe != content_id:
            raise ValueError("content_id không hợp lệ")
        return self.root / safe

    def save_doc(self, doc: SubtitleDoc, *, save_auto_baseline: bool = False) -> None:
        cdir = self.content_dir(doc.content_id)
        cdir.mkdir(parents=True, exist_ok=True)
        doc.updated_at = utc_now()
        payload = doc.model_dump_json(indent=2)
        _atomic_write_text(cdir / "subtitle.json", payload)
        if save_auto_baseline or not (cdir / "subtitle_auto.json").exists():
            _atomic_write_text(cdir / "subtitle_auto.json", payload)
        if doc.content_type not in ("image", "meme"):
            _atomic_write_text(cdir / "subtitle.vtt", export_vtt(doc))
            _atomic_write_text(cdir / "subtitle.ass", export_ass(doc))

    def load_doc(self, content_id: str, *, auto_baseline: bool = False) -> Optional[SubtitleDoc]:
        try:
            cdir = self.content_dir(content_id)
        except ValueError:
            return None
        target = cdir / ("subtitle_auto.json" if auto_baseline else "subtitle.json")
        if not target.exists():
            if self.static_mirror_dir and not auto_baseline:
                sp = self.static_mirror_dir / "items" / f"{content_id}.json"
                if sp.exists():
                    return SubtitleDoc.model_validate_json(sp.read_text(encoding="utf-8"))
            return None
        return SubtitleDoc.model_validate_json(target.read_text(encoding="utf-8"))

    def list_docs(
        self,
        *,
        status: Optional[str] = None,
        content_type: Optional[str] = None,
        topic: Optional[str] = None,
        source_type: Optional[str] = None,
        q: Optional[str] = None,
    ) -> list[dict]:
        items: list[dict] = []
        q_low = (q or "").strip().lower()

        for sub in sorted(self.root.iterdir(), reverse=True):
            if not sub.is_dir() or sub.name.startswith("_"):
                continue
            sp = sub / "subtitle.json"
            if not sp.exists():
                continue
            try:
                raw = json.loads(sp.read_text(encoding="utf-8"))
            except Exception:
                continue
            if status and raw.get("status") != status:
                continue
            if content_type and raw.get("content_type") != content_type:
                continue
            if topic and (raw.get("topic") or "") != topic:
                continue
            src = raw.get("source") or {}
            if source_type and src.get("source_type") != source_type:
                continue
            if q_low:
                hay = " ".join([
                    str(raw.get("title") or ""),
                    str(raw.get("artist") or ""),
                    str(raw.get("topic") or ""),
                    str(src.get("author") or ""),
                    str(src.get("source_name") or ""),
                ]).lower()
                if q_low not in hay:
                    continue
            items.append({
                "content_id": raw.get("content_id"),
                "title": raw.get("title"),
                "content_type": raw.get("content_type", "video"),
                "topic": raw.get("topic", ""),
                "artist": raw.get("artist", ""),
                "status": raw.get("status", "draft_auto"),
                "subtitle_mode": raw.get("subtitle_mode", "full"),
                "source": src,
                "media_url": raw.get("media_url", ""),
                "public_media_url": raw.get("public_media_url", ""),
                "image_width": raw.get("image_width", 0),
                "image_height": raw.get("image_height", 0),
                "duration": raw.get("duration", 0.0),
                "asr_engine": raw.get("asr_engine", ""),
                "translation_engine": raw.get("translation_engine", ""),
                "created_at": raw.get("created_at", ""),
                "updated_at": raw.get("updated_at", ""),
                "stats": raw.get("stats", {}),
            })
        items.sort(
            key=lambda x: (
                0 if x.get("subtitle_mode") == "full" else 1,
                0 if (x.get("source") or {}).get("source_type") != "official_embed" else 1,
                x.get("content_id") or "",
            )
        )
        return items

    def export_static_catalog(self, *, changed_id: Optional[str] = None) -> int:
        """Mirror static-playable published docs into data/media/ incrementally and prune stale JSON files."""
        if not self.static_mirror_dir:
            return 0
        items_dir = self.static_mirror_dir / "items"
        items_dir.mkdir(parents=True, exist_ok=True)
        published = self.list_docs(status="published")

        static_catalog_items: list[dict] = []
        valid_ids: set[str] = set()

        for meta in published:
            adapted_meta = _to_static_doc_payload(meta)
            if adapted_meta is None:
                continue
            cid = str(adapted_meta["content_id"])
            valid_ids.add(cid)
            static_catalog_items.append(adapted_meta)

            target_item_file = items_dir / f"{cid}.json"
            if changed_id is None or cid == changed_id or not target_item_file.exists():
                src_json = self.content_dir(cid) / "subtitle.json"
                if src_json.exists():
                    full_raw = json.loads(src_json.read_text(encoding="utf-8"))
                    adapted_full = _to_static_doc_payload(full_raw)
                    if adapted_full is not None:
                        _atomic_write_text(
                            target_item_file,
                            json.dumps(adapted_full, ensure_ascii=False, indent=2),
                        )

        # Remove stale item JSON files for unpublished, deleted, or local-only entries
        for existing_file in items_dir.glob("*.json"):
            if existing_file.stem not in valid_ids:
                existing_file.unlink(missing_ok=True)

        _atomic_write_text(
            self.static_mirror_dir / "catalog.json",
            json.dumps({"items": static_catalog_items, "updated_at": utc_now()}, ensure_ascii=False, indent=2),
        )
        return len(static_catalog_items)

    def delete_content(self, content_id: str) -> bool:
        try:
            cdir = self.content_dir(content_id)
        except ValueError:
            return False
        if not cdir.exists():
            return False
        shutil.rmtree(cdir)
        return True

    def save_job(self, job: JobState) -> None:
        job.updated_at = utc_now()
        _atomic_write_text(self.jobs_dir / f"{job.job_id}.json", job.model_dump_json(indent=2))

    def load_job(self, job_id: str) -> Optional[JobState]:
        safe = "".join(c for c in job_id if c.isalnum() or c in ("_", "-"))
        if not safe or safe != job_id:
            return None
        p = self.jobs_dir / f"{safe}.json"
        if not p.exists():
            return None
        return JobState.model_validate_json(p.read_text(encoding="utf-8"))
