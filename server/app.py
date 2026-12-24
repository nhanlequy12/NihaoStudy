"""FastAPI server for NihaoStudy Real-Content 3-Line Subtitle Pipeline (Steps 1 & 2).

Serves:
  - /api/*          Upload (CC0/CC BY/CC BY-SA/PD/Self/Written Permission), official YouTube/Bilibili
                    embed registration (ZERO downloading from third-party platforms!), side-by-side
                    subtitle editor with live auto-pinyin (jieba+g2pW+sandhi), LRC/SRT/VTT import,
                    dictionary lookup, status workflow, exports (.json/.vtt/.ass), and accuracy reports.
  - /media-files/*  Uploaded / open-licensed local videos (supports HTTP Range seeking).
  - Public assets   Explicit static folders (/css, /js, /icons, /data/media, /data/exams) and root app files.
"""
from __future__ import annotations

import hmac
import logging
import os
import shutil
import tempfile
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Annotated, Optional

import httpx
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Path as FastPath, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles

_REPO_ROOT_INIT = Path(__file__).resolve().parent.parent
_CACHE_INIT = _REPO_ROOT_INIT / "server" / "models_cache"
os.environ.setdefault("HF_HOME", str(_CACHE_INIT / "hf"))
os.environ.setdefault("MODELSCOPE_CACHE", str(_CACHE_INIT / "ms"))
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

from server.dictionary import UnifiedDictionary
from server.models import (
    AccuracyEvalRequest,
    AccuracyReport,
    CreateEmbedRequest,
    ImportSubtitleTextRequest,
    JobState,
    PinyinPreviewRequest,
    SOURCE_TYPE_LABELS,
    Segment,
    SourceInfo,
    SourceType,
    StatusUpdateRequest,
    SubtitleDoc,
    TranslatePreviewRequest,
    UpdateSegmentsRequest,
    parse_embed_url,
    utc_now,
    validate_source_and_license,
)
from server.pipeline.accuracy import evaluate_accuracy, parse_reference
from server.pipeline.asr import ASREngineManager, align_lyrics
from server.pipeline.audio import extract_wav_16k
from server.pipeline.confidence import flag_low_confidence
from server.pipeline.exporters import export_ass, export_vtt
from server.pipeline.lrc_parser import build_segments_from_timed_rows, parse_timed_script
from server.pipeline.ocr import ChineseOCREngine
from server.pipeline.pinyin_sandhi import PinyinEngine, apply_manual_pinyin_to_words
from server.pipeline.processor import SubtitleProcessor, _estimate_hsk_level
from server.pipeline.translator import ContextTranslator, TranslationConfig, validate_llm_base_url
from server.storage import MediaStore

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("nihao.server")

REPO_ROOT = _REPO_ROOT_INIT
CACHE_DIR = _CACHE_INIT
STORE_DIR = REPO_ROOT / "media_store"
STATIC_MIRROR_DIR = REPO_ROOT / "data" / "media"

ALLOWED_VIDEO_EXTS = {".mp4", ".webm", ".mov", ".mkv", ".m4v", ".avi"}
LYRICS_AUDIO_EXTS = ALLOWED_VIDEO_EXTS | {".mp3", ".m4a", ".aac", ".wav", ".flac", ".ogg", ".opus"}
LYRICS_ENGINES = {"faster-whisper-large-v3", "funasr-sensevoice", "funasr-paraformer"}
ALLOWED_IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
MAX_UPLOAD_BYTES = int(os.environ.get("NIHAO_MAX_UPLOAD_MB", "500")) * 1024 * 1024
MAX_IMAGE_UPLOAD_BYTES = 25 * 1024 * 1024
MAX_IMAGE_PIXELS = 25_000_000  # 25 MP ceiling prevents decompression bombs on CPU

ContentIdPath = Annotated[str, FastPath(pattern=r"^[A-Za-z0-9_-]{1,80}$")]
JobIdPath = Annotated[str, FastPath(pattern=r"^[A-Za-z0-9_-]{1,80}$")]

_DEFAULT_ORIGINS = [
    "http://127.0.0.1:8787",
    "http://localhost:8787",
    "http://127.0.0.1:8788",
    "http://localhost:8788",
    "http://127.0.0.1:8789",
    "http://localhost:8789",
]
_EXTRA_ORIGINS = [o.strip() for o in os.environ.get("NIHAO_ALLOWED_ORIGINS", "").split(",") if o.strip()]
ALLOWED_ORIGINS = list(dict.fromkeys(_DEFAULT_ORIGINS + _EXTRA_ORIGINS))

dictionary = UnifiedDictionary(REPO_ROOT)
asr_manager = ASREngineManager(CACHE_DIR, default_engine="funasr-paraformer")
ocr_engine = ChineseOCREngine(CACHE_DIR)
pinyin_engine = PinyinEngine(CACHE_DIR)
translator = ContextTranslator()
processor = SubtitleProcessor(dictionary, asr_manager, pinyin_engine, translator, ocr_engine=ocr_engine)
store = MediaStore(STORE_DIR, static_mirror_dir=STATIC_MIRROR_DIR)
asr_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="nihao-asr")

app = FastAPI(title="Nǐ hǎo · Real-Content Subtitle & OCR API", version="0.3.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Content-Type", "X-Admin-Token"],
)


def require_admin(
    request: Request,
    x_admin_token: Optional[str] = Header(default=None, alias="X-Admin-Token"),
) -> None:
    """Guard mutating/admin routes against cross-origin browser calls and optional public-deploy auth."""
    origin = (request.headers.get("origin") or "").strip()
    if origin and origin not in ALLOWED_ORIGINS:
        raise HTTPException(status_code=403, detail="Nguồn truy cập (Origin) không được phép gọi API quản trị.")

    expected_token = (os.environ.get("NIHAO_ADMIN_TOKEN") or "").strip()
    if expected_token:
        if not x_admin_token or not hmac.compare_digest(x_admin_token, expected_token):
            raise HTTPException(status_code=401, detail="Thiếu hoặc sai mã xác thực quản trị (X-Admin-Token).")


def _validate_optional_llm_url(raw_url: str) -> str:
    s = (raw_url or "").strip()
    if not s:
        return ""
    try:
        return validate_llm_base_url(s)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


def _rebuild_doc_words_and_stats(doc: SubtitleDoc) -> None:
    flat = []
    idx = 0
    for seg_i, seg in enumerate(doc.segments):
        seg.id = seg_i
        for w in seg.words:
            w.index = idx
            w.segment_id = seg_i
            w.sentence_zh = seg.zh
            w.sentence_vi = seg.vi
            flat.append(w)
            idx += 1
    doc.words = flat
    conf_stats = flag_low_confidence(doc.segments, is_image=doc.content_type in ("image", "meme"))
    doc.stats = {
        **(doc.stats or {}),
        **conf_stats,
        "pinyin_engine": pinyin_engine.backend_name,
        "hsk_estimate": _estimate_hsk_level(flat),
    }


def _fetch_youtube_oembed(watch_url: str) -> dict:
    try:
        r = httpx.get(
            "https://www.youtube.com/oembed",
            params={"url": watch_url, "format": "json"},
            timeout=10.0,
        )
        if r.status_code == 200:
            return r.json()
    except Exception:
        pass
    return {}


@app.get("/api/health")
def health():
    dictionary.load()
    return {
        "ok": True,
        "step": 3,
        "default_asr": asr_manager.default_engine,
        "ocr_engine": ocr_engine.engine_name,
        "available_asr": ["auto", "funasr-paraformer", "faster-whisper-large-v3", "faster-whisper-small", "funasr-sensevoice"],
        "source_types": SOURCE_TYPE_LABELS,
        "dictionary_counts": {
            "nihao_hsk": len(dictionary.nihao),
            "cvdict_cc_by_sa": len(dictionary.cvdict),
            "cedict_cc_by_sa": len(dictionary.cedict),
            "unihan_chars": len(dictionary.unihan_chars),
        },
    }


@app.get("/api/dict")
def dict_lookup(q: str = Query(..., min_length=1, max_length=24)):
    return dictionary.lookup(q)


@app.post("/api/media/pinyin", dependencies=[Depends(require_admin)])
def preview_pinyin(req: PinyinPreviewRequest):
    """Regenerate phrase Pinyin (jieba + pypinyin + g2pW + tone sandhi) when user edits Hanzi."""
    annotated = pinyin_engine.annotate_sentence(req.text.strip())
    py = " ".join(w["pinyin"] for w in annotated if not w["is_punct"] and w["pinyin"]).strip()
    py_base = " ".join(w["pinyin_base"] for w in annotated if not w["is_punct"] and w["pinyin_base"]).strip()
    return {
        "zh": req.text.strip(),
        "pinyin": py,
        "pinyin_base": py_base,
        "pinyin_engine": pinyin_engine.backend_name,
        "words": [
            {
                "hanzi": w["hanzi"],
                "pinyin": w["pinyin"],
                "pinyin_base": w["pinyin_base"],
                "is_punct": w["is_punct"],
                "chars": [c.model_dump() for c in w["chars"]],
            }
            for w in annotated
        ],
    }


@app.post("/api/media/translate", dependencies=[Depends(require_admin)])
def preview_translate(req: TranslatePreviewRequest):
    safe_base = _validate_optional_llm_url(req.llm_base_url)
    cfg = TranslationConfig(
        mode=req.translation_mode,
        api_base_url=safe_base,
        api_key=req.llm_api_key.strip(),
        model=req.llm_model.strip(),
    )
    eng, out = translator.translate_sentences(req.sentences, cfg=cfg)
    return {"translation_engine": eng, "translations": out}


@app.post("/api/lyrics/transcribe", dependencies=[Depends(require_admin)])
def transcribe_lyrics(file: UploadFile = File(...), engine: str = Form("faster-whisper-large-v3"), text: str = Form("")):
    """Nghe một tệp nhạc trên máy, trả lời bài kèm mốc thời gian và bản dịch máy.

    Có `text` (lời đúng, mỗi dòng một câu) thì giữ nguyên lời đó, chỉ lấy mốc thời gian từ model.

    Không lưu tệp, không tạo mục trong thư viện: lời bài hát có bản quyền chỉ nằm trong trình duyệt
    của người học (localStorage), không bao giờ đi qua export_static_catalog.
    """
    ext = Path(file.filename or "").suffix.lower()
    if ext not in LYRICS_AUDIO_EXTS:
        raise HTTPException(status_code=400, detail=f"Định dạng '{ext}' không hỗ trợ. Nhận: {', '.join(sorted(LYRICS_AUDIO_EXTS))}.")
    if engine not in LYRICS_ENGINES:
        raise HTTPException(status_code=400, detail=f"Model không hỗ trợ: {engine}")
    known = [ln.strip() for ln in text.splitlines() if ln.strip()]
    if len(known) > 500 or len(text) > 20000:
        raise HTTPException(status_code=400, detail="Lời quá dài: tối đa 500 dòng.")
    tmp = Path(tempfile.mkdtemp(prefix="nihao-lyrics-"))
    try:
        src = tmp / f"song{ext}"
        _stream_upload_to_path(file, src, MAX_UPLOAD_BYTES, tmp)
        wav = extract_wav_16k(src, tmp / "song.wav")
        used, segs = asr_executor.submit(asr_manager.transcribe, wav, engine).result()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    lines = align_lyrics(segs, known) if known else [
        {"start": round(s.start, 2), "end": round(s.end, 2), "zh": s.text.strip()} for s in segs if s.text.strip()]
    try:
        trans_engine, vi = translator.translate_sentences([ln["zh"] for ln in lines])
    except Exception:
        logger.exception("Dịch lời bài hát thất bại")
        trans_engine, vi = "", []
    for ln, v in zip(lines, vi):
        ln["vi"] = v
    return {"asr_engine": used, "translation_engine": trans_engine, "lines": lines}


@app.get("/api/media")
def list_media(
    status: Optional[str] = Query(None),
    content_type: Optional[str] = Query(None),
    topic: Optional[str] = Query(None),
    source_type: Optional[str] = Query(None),
    q: Optional[str] = Query(None),
):
    items = store.list_docs(
        status=status,
        content_type=content_type,
        topic=topic,
        source_type=source_type,
        q=q,
    )
    return {"items": items, "total": len(items)}


@app.get("/api/media/{content_id}")
def get_media(content_id: ContentIdPath, baseline: bool = Query(False)):
    doc = store.load_doc(content_id, auto_baseline=baseline)
    if not doc:
        raise HTTPException(status_code=404, detail="Không tìm thấy nội dung này.")
    return doc.model_dump()


@app.post("/api/media/embed", dependencies=[Depends(require_admin)])
def create_official_embed(req: CreateEmbedRequest):
    """Register an official YouTube or Bilibili embed (NEVER downloads third-party media to server)."""
    try:
        platform, embed_id, canonical_url = parse_embed_url(req.embed_url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    safe_llm_url = _validate_optional_llm_url(req.llm_base_url)
    oembed = _fetch_youtube_oembed(canonical_url) if platform == "youtube" else {}
    src_name = req.source_name.strip() or oembed.get("author_name") or (
        "YouTube (Nhúng chính thức)" if platform == "youtube" else "Bilibili (Nhúng chính thức)"
    )
    author = req.author.strip() or req.artist.strip() or oembed.get("author_name") or src_name
    lic = req.license.strip() or (
        "Nhúng trình phát chính thức YouTube"
        if platform == "youtube"
        else "Nhúng trình phát chính thức Bilibili"
    )
    thumb = req.thumbnail_url.strip() or oembed.get("thumbnail_url") or (
        f"https://i.ytimg.com/vi/{embed_id}/hqdefault.jpg" if platform == "youtube" else ""
    )

    try:
        src_info = SourceInfo(
            source_type="official_embed",
            source_name=src_name,
            author=author,
            license=lic,
            source_url=canonical_url,
            embed_platform=platform,
            embed_id=embed_id,
            thumbnail_url=thumb,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    errs = validate_source_and_license(src_info, require_complete=True)
    if errs:
        raise HTTPException(status_code=400, detail=" ".join(errs))

    rows = []
    if req.subtitle_format != "none" and req.subtitle_text.strip():
        rows = parse_timed_script(req.subtitle_format, req.subtitle_text, default_duration=req.duration)

    trans_cfg = TranslationConfig(
        mode=req.translation_mode,
        api_base_url=safe_llm_url,
        api_key=req.llm_api_key.strip(),
        model=req.llm_model.strip(),
    )
    segments, flat_words, used_trans = (
        build_segments_from_timed_rows(
            rows,
            pinyin_engine=pinyin_engine,
            dictionary=dictionary,
            translator=translator,
            translation_cfg=trans_cfg,
        )
        if rows
        else ([], [], "none")
    )

    content_id = store.new_content_id(prefix="emb")
    now = utc_now()
    dur = req.duration or (segments[-1].end if segments else 0.0)
    doc = SubtitleDoc(
        content_id=content_id,
        title=req.title.strip() or oembed.get("title") or embed_id,
        content_type=req.content_type,
        topic=req.topic.strip() or ("Nhạc Hoa" if req.content_type == "song" else "Phim ngắn"),
        artist=req.artist.strip() or author,
        status="published" if req.publish_immediately else "draft_auto",
        source=src_info,
        media_url="",
        duration=dur,
        asr_engine=f"embed:{platform}",
        translation_engine=used_trans,
        subtitle_mode="full" if len(segments) >= 3 else "study_starter",
        created_at=now,
        updated_at=now,
        segments=segments,
        words=flat_words,
    )
    _rebuild_doc_words_and_stats(doc)
    store.save_doc(doc, save_auto_baseline=True)
    if doc.status == "published":
        store.export_static_catalog(changed_id=content_id)
    return doc.model_dump()


@app.post("/api/media/{content_id}/import-subtitles", dependencies=[Depends(require_admin)])
def import_subtitles_for_item(content_id: ContentIdPath, req: ImportSubtitleTextRequest):
    """Import user-provided LRC / SRT / VTT / plain text into an existing video/embed and auto-generate 3 lines."""
    doc = store.load_doc(content_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Không tìm thấy nội dung.")
    safe_llm_url = _validate_optional_llm_url(req.llm_base_url)
    rows = parse_timed_script(req.subtitle_format, req.subtitle_text, default_duration=doc.duration)
    if not rows:
        raise HTTPException(status_code=400, detail="Không tìm thấy câu tiếng Trung hợp lệ trong nội dung đã nhập.")
    trans_cfg = TranslationConfig(
        mode=req.translation_mode,
        api_base_url=safe_llm_url,
        api_key=req.llm_api_key.strip(),
        model=req.llm_model.strip(),
    )
    segments, flat_words, used_trans = build_segments_from_timed_rows(
        rows,
        pinyin_engine=pinyin_engine,
        dictionary=dictionary,
        translator=translator,
        translation_cfg=trans_cfg,
    )
    doc.segments = segments
    doc.words = flat_words
    doc.translation_engine = used_trans
    doc.subtitle_mode = "full"
    if doc.duration <= 0 and segments:
        doc.duration = segments[-1].end
    _rebuild_doc_words_and_stats(doc)
    store.save_doc(doc, save_auto_baseline=False)
    if doc.status == "published":
        store.export_static_catalog(changed_id=content_id)
    return doc.model_dump()


@app.put("/api/media/{content_id}/segments", dependencies=[Depends(require_admin)])
def update_segments(content_id: ContentIdPath, req: UpdateSegmentsRequest):
    """Save edits from the side-by-side subtitle editor (preserving subtitle_auto.json baseline)."""
    doc = store.load_doc(content_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Không tìm thấy nội dung.")

    was_published = doc.status == "published"
    is_image = doc.content_type in ("image", "meme")
    dictionary.load()
    existing_by_id = {s.id: s for s in doc.segments}
    new_segments: list[Segment] = []

    for idx, item in enumerate(req.segments):
        zh = item.zh.strip()
        if not zh:
            continue
        st = 0.0 if is_image else round(max(0.0, float(item.start)), 3)
        en = 0.0 if is_image else round(max(st + 0.1, float(item.end)), 3)
        prev = existing_by_id.get(item.id) if item.id is not None else None
        kept_bbox = item.bbox if item.bbox is not None else (prev.bbox if prev else None)

        zh_changed = (prev is None) or (prev.zh.strip() != zh) or item.rebuild_pinyin
        seg = Segment(
            id=idx,
            start=st,
            end=en,
            zh=zh,
            pinyin=item.pinyin.strip(),
            pinyin_base=item.pinyin_base.strip() or item.pinyin.strip(),
            vi=item.vi.strip(),
            confidence=1.0,
            low_confidence=False,
            bbox=kept_bbox,
            words=[w.model_copy(deep=True) for w in prev.words] if (prev and not zh_changed) else [],
        )
        if zh_changed or not seg.words:
            seg = processor.rebuild_segment_pinyin(seg)
            if is_image:
                for w in seg.words:
                    w.start = 0.0
                    w.end = 0.0
            if item.pinyin.strip() and not item.rebuild_pinyin and prev is not None and prev.zh.strip() == zh:
                seg.pinyin = apply_manual_pinyin_to_words(seg.words, item.pinyin)
        else:
            old_span = max(0.05, prev.end - prev.start)
            new_span = max(0.05, en - st)
            for w in seg.words:
                if is_image:
                    w.start = 0.0
                    w.end = 0.0
                else:
                    rel_s = (w.start - prev.start) / old_span
                    rel_e = (w.end - prev.start) / old_span
                    w.start = round(st + max(0.0, min(1.0, rel_s)) * new_span, 3)
                    w.end = round(max(w.start + (0.0 if w.is_punct else 0.03), st + max(0.0, min(1.0, rel_e)) * new_span), 3)
                w.sentence_vi = seg.vi
                w.confidence = 1.0
                w.low_confidence = False
                w.confidence_reasons = []
            if item.pinyin.strip():
                seg.pinyin = apply_manual_pinyin_to_words(seg.words, item.pinyin)
        new_segments.append(seg)

    doc.segments = new_segments
    if req.title is not None and req.title.strip():
        doc.title = req.title.strip()
    if req.topic is not None:
        doc.topic = req.topic.strip()
    if req.artist is not None:
        doc.artist = req.artist.strip()
    if req.subtitle_mode is not None:
        doc.subtitle_mode = req.subtitle_mode
    elif len(new_segments) >= 3:
        doc.subtitle_mode = "full"

    if req.status is not None:
        if req.status == "published":
            errs = validate_source_and_license(doc.source, require_complete=True)
            if errs:
                raise HTTPException(status_code=400, detail="Không thể xuất bản: " + " ".join(errs))
        doc.status = req.status

    _rebuild_doc_words_and_stats(doc)
    store.save_doc(doc, save_auto_baseline=False)
    if was_published or doc.status == "published":
        store.export_static_catalog(changed_id=content_id)
    return doc.model_dump()


def _build_validated_upload_source(
    *,
    source_type: SourceType,
    source_name: str,
    author: str,
    license: str,
    source_url: str,
    permission_proof: str,
    embed_error_msg: str,
) -> SourceInfo:
    if source_type == "official_embed":
        raise HTTPException(status_code=400, detail=embed_error_msg)
    try:
        src_info = SourceInfo(
            source_type=source_type,
            source_name=source_name.strip(),
            author=author.strip(),
            license=license.strip(),
            source_url=source_url.strip(),
            permission_proof=permission_proof.strip(),
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    compliance_errors = validate_source_and_license(src_info, require_complete=True)
    if compliance_errors:
        raise HTTPException(status_code=400, detail=" ".join(compliance_errors))
    return src_info


def _stream_upload_to_path(file: UploadFile, dest: Path, max_bytes: int, cdir: Path) -> None:
    """Stream uploaded file in 1 MB chunks with strict byte cap; clean up cdir on failure."""
    written = 0
    try:
        with dest.open("wb") as out:
            while True:
                chunk = file.file.read(1024 * 1024)
                if not chunk:
                    break
                written += len(chunk)
                if written > max_bytes:
                    raise HTTPException(
                        status_code=413,
                        detail=f"Tệp vượt quá giới hạn tối đa {max_bytes // (1024 * 1024)} MB.",
                    )
                out.write(chunk)
    except Exception:
        shutil.rmtree(cdir, ignore_errors=True)
        raise


def _verify_uploaded_image(image_path: Path, cdir: Path) -> None:
    """Verify uploaded bytes are a valid image within MAX_IMAGE_PIXELS before queuing OCR."""
    from PIL import Image, UnidentifiedImageError

    try:
        with Image.open(image_path) as im:
            w, h = im.size
            if w <= 0 or h <= 0 or (w * h) > MAX_IMAGE_PIXELS:
                raise ValueError(
                    f"Kích thước ảnh ({w}×{h}) vượt quá giới hạn an toàn {MAX_IMAGE_PIXELS // 1_000_000} triệu điểm ảnh."
                )
            im.verify()
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError) as exc:
        shutil.rmtree(cdir, ignore_errors=True)
        detail = str(exc) if isinstance(exc, ValueError) else "Tệp tải lên không phải ảnh hợp lệ hoặc đã bị hỏng."
        raise HTTPException(status_code=400, detail=detail)


def _enqueue_processing_job(
    *,
    content_id: str,
    cdir: Path,
    queued_message: str,
    done_message_fn: Any,
    run_fn: Any,
) -> dict:
    """Create a JobState and execute `run_fn(on_progress)` on the single background worker."""
    job_id = f"job_{uuid.uuid4().hex[:10]}"
    now = utc_now()
    job = JobState(
        job_id=job_id,
        content_id=content_id,
        status="queued",
        stage="queued",
        progress=1,
        message=queued_message,
        created_at=now,
        updated_at=now,
    )
    store.save_job(job)

    def _worker() -> None:
        job.status = "running"
        store.save_job(job)

        def on_progress(stage: str, pct: int, msg: str) -> None:
            job.stage = stage
            job.progress = pct
            job.message = msg
            store.save_job(job)

        try:
            doc = run_fn(on_progress)
            store.save_doc(doc, save_auto_baseline=True)
            job.status = "completed"
            job.stage = "done"
            job.progress = 100
            job.message = done_message_fn(doc)
            store.save_job(job)
        except Exception as exc:
            logger.exception("Processing failed for %s", content_id)
            if not (cdir / "subtitle.json").exists():
                shutil.rmtree(cdir, ignore_errors=True)
            job.status = "failed"
            job.error = str(exc)
            job.message = f"Lỗi xử lý: {exc}"
            store.save_job(job)

    asr_executor.submit(_worker)
    return {"content_id": content_id, "job_id": job_id, "status": "queued"}


@app.post("/api/media/upload", dependencies=[Depends(require_admin)])
def upload_video(
    file: UploadFile = File(...),
    title: str = Form(...),
    content_type: str = Form("video"),
    topic: str = Form("Đời sống"),
    source_type: SourceType = Form(...),
    source_name: str = Form(...),
    author: str = Form(""),
    license: str = Form(...),
    source_url: str = Form(""),
    permission_proof: str = Form(""),
    asr_engine: str = Form("auto"),
    translation_mode: str = Form("auto"),
    llm_base_url: str = Form(""),
    llm_api_key: str = Form(""),
    llm_model: str = Form(""),
):
    orig_name = Path(file.filename or "upload.mp4").name
    ext = Path(orig_name).suffix.lower()
    if ext not in ALLOWED_VIDEO_EXTS:
        raise HTTPException(
            status_code=400,
            detail=f"Định dạng '{ext}' không hỗ trợ. Chỉ nhận video: {', '.join(sorted(ALLOWED_VIDEO_EXTS))}.",
        )
    safe_llm_url = _validate_optional_llm_url(llm_base_url)
    src_info = _build_validated_upload_source(
        source_type=source_type,
        source_name=source_name,
        author=author,
        license=license,
        source_url=source_url,
        permission_proof=permission_proof,
        embed_error_msg="Nội dung nhúng YouTube/Bilibili dùng mục 'Thêm link nhúng chính thức', không tải tệp lên server.",
    )

    content_id = store.new_content_id()
    cdir = store.content_dir(content_id)
    cdir.mkdir(parents=True, exist_ok=True)
    saved_name = f"media{ext}"
    media_path = cdir / saved_name
    _stream_upload_to_path(file, media_path, MAX_UPLOAD_BYTES, cdir)

    trans_cfg = TranslationConfig(
        mode=translation_mode,
        api_base_url=safe_llm_url,
        api_key=llm_api_key.strip(),
        model=llm_model.strip(),
    )

    def _run_video(on_progress: Any) -> SubtitleDoc:
        ctype = content_type if content_type in ("video", "song", "image", "meme") else "video"
        doc = processor.process_video(
            content_id=content_id,
            title=title.strip() or orig_name,
            media_path=media_path,
            work_dir=cdir,
            source=src_info,
            media_url=f"/media-files/{content_id}/{saved_name}",
            content_type=ctype,  # type: ignore[arg-type]
            asr_engine=asr_engine,
            translation_cfg=trans_cfg,
            on_progress=on_progress,
        )
        doc.topic = topic.strip() or "Đời sống"
        doc.artist = author.strip()
        return doc

    return _enqueue_processing_job(
        content_id=content_id,
        cdir=cdir,
        queued_message="Đã nhận tệp video, đang xếp hàng xử lý...",
        done_message_fn=lambda _doc: "Đã tạo xong phụ đề 3 dòng (trạng thái: Bản nháp).",
        run_fn=_run_video,
    )


@app.post("/api/media/upload-image", dependencies=[Depends(require_admin)])
def upload_image(
    file: UploadFile = File(...),
    title: str = Form(...),
    content_type: str = Form("image"),
    topic: str = Form("Ảnh & Meme"),
    source_type: SourceType = Form(...),
    source_name: str = Form(...),
    author: str = Form(""),
    license: str = Form(...),
    source_url: str = Form(""),
    permission_proof: str = Form(""),
    translation_mode: str = Form("auto"),
    llm_base_url: str = Form(""),
    llm_api_key: str = Form(""),
    llm_model: str = Form(""),
):
    """Upload a compliant Chinese image or meme -> verify image -> PaddleOCR -> 3-line annotations."""
    orig_name = Path(file.filename or "upload.png").name
    ext = Path(orig_name).suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTS:
        raise HTTPException(
            status_code=400,
            detail=f"Định dạng ảnh '{ext}' không hỗ trợ. Chỉ nhận: {', '.join(sorted(ALLOWED_IMAGE_EXTS))}.",
        )
    safe_llm_url = _validate_optional_llm_url(llm_base_url)
    src_info = _build_validated_upload_source(
        source_type=source_type,
        source_name=source_name,
        author=author,
        license=license,
        source_url=source_url,
        permission_proof=permission_proof,
        embed_error_msg="Ảnh và meme không dùng nhóm nguồn nhúng video.",
    )

    ctype = "meme" if content_type == "meme" else "image"
    content_id = store.new_content_id(prefix="meme" if ctype == "meme" else "img")
    cdir = store.content_dir(content_id)
    cdir.mkdir(parents=True, exist_ok=True)
    saved_name = f"media{ext}"
    image_path = cdir / saved_name
    _stream_upload_to_path(file, image_path, MAX_IMAGE_UPLOAD_BYTES, cdir)
    _verify_uploaded_image(image_path, cdir)

    media_url = f"/media-files/{content_id}/{saved_name}"
    src_info.thumbnail_url = media_url
    trans_cfg = TranslationConfig(
        mode=translation_mode,
        api_base_url=safe_llm_url,
        api_key=llm_api_key.strip(),
        model=llm_model.strip(),
    )

    def _run_ocr(on_progress: Any) -> SubtitleDoc:
        doc = processor.process_image(
            content_id=content_id,
            title=title.strip() or orig_name,
            image_path=image_path,
            source=src_info,
            media_url=media_url,
            content_type=ctype,  # type: ignore[arg-type]
            translation_cfg=trans_cfg,
            on_progress=on_progress,
        )
        doc.topic = topic.strip() or ("Meme" if ctype == "meme" else "Ảnh thực tế")
        doc.artist = author.strip()
        return doc

    return _enqueue_processing_job(
        content_id=content_id,
        cdir=cdir,
        queued_message="Đã nhận ảnh, đang xếp hàng nhận dạng chữ Hán (PaddleOCR)...",
        done_message_fn=lambda doc: f"Đã nhận dạng xong {len(doc.segments)} dòng chữ 3 lớp (trạng thái: Bản nháp).",
        run_fn=_run_ocr,
    )


@app.get("/api/jobs/{job_id}")
def get_job(job_id: JobIdPath):
    job = store.load_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Không tìm thấy tiến trình xử lý.")
    return job.model_dump()


@app.patch("/api/media/{content_id}/status", dependencies=[Depends(require_admin)])
def update_status(content_id: ContentIdPath, body: StatusUpdateRequest):
    doc = store.load_doc(content_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Không tìm thấy nội dung.")

    was_published = doc.status == "published"
    if body.source is not None:
        doc.source = body.source

    if body.status == "published":
        errs = validate_source_and_license(doc.source, require_complete=True)
        if errs:
            raise HTTPException(
                status_code=400,
                detail="Không thể xuất bản vì thiếu thông tin nguồn/giấy phép hợp lệ: " + " ".join(errs),
            )

    doc.status = body.status
    store.save_doc(doc)
    if was_published or doc.status == "published":
        store.export_static_catalog(changed_id=content_id)
    return {"ok": True, "content_id": content_id, "status": doc.status, "source": doc.source.model_dump()}


@app.post("/api/media/{content_id}/accuracy", response_model=AccuracyReport, dependencies=[Depends(require_admin)])
def evaluate_media_accuracy(content_id: ContentIdPath, req: AccuracyEvalRequest):
    auto_doc = store.load_doc(content_id, auto_baseline=True)
    if not auto_doc:
        raise HTTPException(status_code=404, detail="Không tìm thấy bản phụ đề tự động gốc để so sánh.")
    try:
        ref_segs = parse_reference(req.reference_format, req.reference_data)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Không đọc được bản sửa tay: {exc}")
    if not ref_segs:
        raise HTTPException(status_code=400, detail="Bản sửa tay không có câu tiếng Trung nào.")
    return evaluate_accuracy(auto_doc, ref_segs)


@app.get("/api/media/{content_id}/export/{fmt}")
def export_subtitle(
    content_id: ContentIdPath,
    fmt: str,
    sandhi: bool = Query(True),
    tone_colors: bool = Query(True),
):
    doc = store.load_doc(content_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Không tìm thấy nội dung.")
    fmt_l = fmt.lower()
    if fmt_l == "json":
        return Response(
            content=doc.model_dump_json(indent=2),
            media_type="application/json; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{content_id}.json"'},
        )
    if fmt_l in ("vtt", "ass") and doc.content_type in ("image", "meme"):
        raise HTTPException(
            status_code=400,
            detail="Ảnh và meme không có mốc thời gian video — chỉ hỗ trợ xuất định dạng JSON (.json).",
        )
    if fmt_l == "vtt":
        return PlainTextResponse(
            content=export_vtt(doc, use_sandhi=sandhi),
            media_type="text/vtt; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{content_id}.vtt"'},
        )
    if fmt_l == "ass":
        return PlainTextResponse(
            content=export_ass(doc, tone_colors=tone_colors, use_sandhi=sandhi),
            media_type="text/plain; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{content_id}.ass"'},
        )
    raise HTTPException(status_code=400, detail="Chỉ hỗ trợ xuất định dạng: json, vtt, ass.")


@app.delete("/api/media/{content_id}", dependencies=[Depends(require_admin)])
def delete_media(content_id: ContentIdPath):
    if not store.delete_content(content_id):
        raise HTTPException(status_code=404, detail="Không tìm thấy nội dung.")
    store.export_static_catalog(changed_id=content_id)
    return {"ok": True, "deleted": content_id}


# ---------- Serve ONLY explicit public web assets (NEVER expose .git/, server/, .env, _jobs, or repo root) ----------
STORE_DIR.mkdir(parents=True, exist_ok=True)
_ALLOWED_MEDIA_FILE_RE = {
    "media.mp4", "media.webm", "media.mov", "media.mkv", "media.m4v", "media.avi",
    "media.jpg", "media.jpeg", "media.png", "media.webp",
    "thumb.jpg", "thumb.jpeg", "thumb.png", "thumb.webp",
}


@app.get("/media-files/{content_id}/{filename}")
def serve_media_file(content_id: ContentIdPath, filename: str):
    if filename not in _ALLOWED_MEDIA_FILE_RE:
        raise HTTPException(status_code=404, detail="Not found")
    fpath = store.content_dir(content_id) / filename
    if not fpath.is_file():
        raise HTTPException(status_code=404, detail="Not found")
    return FileResponse(fpath)

for _pub_url, _pub_rel in (
    ("/css", "css"),
    ("/js", "js"),
    ("/icons", "icons"),
    ("/public", "public"),
    ("/data/media", "data/media"),
    ("/data/exams", "data/exams"),
):
    _pub_dir = REPO_ROOT / _pub_rel
    if _pub_dir.exists():
        app.mount(_pub_url, StaticFiles(directory=str(_pub_dir)), name=f"static-{_pub_rel.replace('/', '-')}")

_PUBLIC_ROOT_FILES = {
    "index.html": ("text/html; charset=utf-8", REPO_ROOT / "index.html"),
    "gioi-thieu.html": ("text/html; charset=utf-8", REPO_ROOT / "gioi-thieu.html"),
    "sw.js": ("application/javascript; charset=utf-8", REPO_ROOT / "sw.js"),
    "manifest.webmanifest": ("application/manifest+json; charset=utf-8", REPO_ROOT / "manifest.webmanifest"),
}


@app.get("/")
def serve_index():
    return FileResponse(REPO_ROOT / "index.html", media_type="text/html; charset=utf-8")


@app.get("/{root_file}")
def serve_public_root_file(root_file: str):
    entry = _PUBLIC_ROOT_FILES.get(root_file)
    if not entry or not entry[1].exists():
        raise HTTPException(status_code=404, detail="Not found")
    return FileResponse(entry[1], media_type=entry[0])
