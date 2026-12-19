"""Data models and mandatory source/license compliance gates for NihaoStudy media learning (Steps 1 & 2)."""
from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any, Literal, Optional
from pydantic import BaseModel, Field, field_validator, model_validator


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


_SAFE_HTTP_URL_RE = re.compile(r"^https?://[^\s<>\"']+$", re.IGNORECASE)
_SAFE_THUMB_URL_RE = re.compile(
    r"^(?:https?://[^\s<>\"']+|/media-files/[A-Za-z0-9_./-]+|data/media/assets/[A-Za-z0-9_.-]+)$",
    re.IGNORECASE,
)


SourceType = Literal[
    "self_created",        # 1. Nội dung tự quay / tự chụp / tự thu / tự vẽ
    "cc0",                 # 2a. Creative Commons CC0
    "cc-by",               # 2b. Creative Commons CC BY
    "cc-by-sa",            # 2c. Creative Commons CC BY-SA
    "public_domain",       # 3. Public domain (thơ Đường, dân ca, truyện cổ...)
    "written_permission",  # 4. Tác giả đã đồng ý bằng văn bản (có lưu bằng chứng)
    "official_embed",      # 5. Nhúng trình phát chính thức (YouTube / Bilibili — không tải file về server)
]

EmbedPlatform = Literal["youtube", "bilibili"]
ContentType = Literal["video", "song", "image", "meme"]
ContentStatus = Literal["draft_auto", "reviewed", "published"]

SOURCE_TYPE_LABELS: dict[str, str] = {
    "self_created": "Nội dung tự quay / tự thu / tự vẽ",
    "cc0": "Creative Commons CC0 1.0",
    "cc-by": "Creative Commons CC BY 4.0",
    "cc-by-sa": "Creative Commons CC BY-SA 4.0",
    "public_domain": "Phạm vi công cộng (Public Domain)",
    "written_permission": "Tác giả đã đồng ý bằng văn bản",
    "official_embed": "Nhúng trình phát chính thức (YouTube / Bilibili)",
}

# Creative Commons NoDerivs ("ND") and all-rights-reserved licenses are strictly forbidden for uploaded files
_FORBIDDEN_LICENSE_RE = re.compile(
    r"(?i)(?:\b(?:cc[\s_-]*by(?:[\s_-]*nc)?[\s_-]*nd|nd\s*\d|no[\s_-]*deriv|noderivs?)\b|all\s+rights?\s+reserved|không\s+cho\s+chỉnh\s+sửa)"
)

_YT_ID_RE = re.compile(
    r"(?:youtube\.com/(?:watch\?.*?v=|embed/|shorts/)|youtu\.be/)([A-Za-z0-9_-]{11})"
)
_BILI_BV_RE = re.compile(r"(?:bilibili\.com/video/|bvid=)(BV[A-Za-z0-9]{10})", re.IGNORECASE)


def parse_embed_url(url_or_id: str, platform_hint: Optional[str] = None) -> tuple[EmbedPlatform, str, str]:
    """Extract (platform, embed_id, canonical_watch_url) from a YouTube or Bilibili URL/ID."""
    raw = (url_or_id or "").strip()
    m_yt = _YT_ID_RE.search(raw)
    if m_yt:
        vid = m_yt.group(1)
        return "youtube", vid, f"https://www.youtube.com/watch?v={vid}"
    m_bili = _BILI_BV_RE.search(raw)
    if m_bili:
        bvid = m_bili.group(1)
        return "bilibili", bvid, f"https://www.bilibili.com/video/{bvid}"
    if platform_hint == "youtube" and re.fullmatch(r"[A-Za-z0-9_-]{11}", raw):
        return "youtube", raw, f"https://www.youtube.com/watch?v={raw}"
    if platform_hint == "bilibili" and re.fullmatch(r"BV[A-Za-z0-9]{10}", raw, re.IGNORECASE):
        return "bilibili", raw, f"https://www.bilibili.com/video/{raw}"
    raise ValueError(
        "Liên kết nhúng không hợp lệ. Chỉ hỗ trợ link YouTube (youtube.com/watch?v=... hoặc youtu.be/...) hoặc Bilibili (bilibili.com/video/BV...)."
    )


def validate_source_and_license(source: SourceInfo, *, require_complete: bool = True) -> list[str]:
    """Return list of compliance error messages (empty list = compliant)."""
    errors: list[str] = []
    lic = (source.license or "").strip()
    name = (source.source_name or "").strip()
    author = (source.author or "").strip()
    proof = (source.permission_proof or "").strip()

    if source.source_type != "official_embed" and _FORBIDDEN_LICENSE_RE.search(lic):
        errors.append(
            "Giấy phép có điều khoản không cho chỉnh sửa/phái sinh (ND) hoặc bảo lưu mọi quyền — không được phép xử lý hay xuất bản."
        )

    if require_complete:
        if not name:
            errors.append("Thiếu trường 'nguồn' (tên nguồn hoặc mô tả nguồn gốc nội dung).")
        if not lic:
            errors.append("Thiếu trường 'giấy phép'.")
        if source.source_type in ("cc-by", "cc-by-sa") and not author:
            errors.append("Giấy phép CC BY / CC BY-SA bắt buộc phải ghi rõ tên tác giả.")
        if source.source_type == "written_permission" and not proof:
            errors.append("Nội dung theo sự đồng ý của tác giả bắt buộc phải lưu bằng chứng văn bản.")
        if source.source_type == "official_embed":
            if source.embed_platform not in ("youtube", "bilibili"):
                errors.append("Nội dung nhúng bắt buộc chọn nền tảng trình phát chính thức (youtube hoặc bilibili).")
            if not (source.embed_id or "").strip():
                errors.append("Thiếu mã video nhúng (YouTube video ID hoặc Bilibili BV ID).")

    return errors


class SourceInfo(BaseModel):
    source_type: SourceType
    source_name: str = Field(..., description="Tên nguồn / kênh / mô tả nguồn gốc nội dung")
    author: str = Field("", description="Tên tác giả / nghệ sĩ để ghi công")
    license: str = Field(..., description="Tên giấy phép hợp lệ (không chấp nhận ND với tệp tải lên)")
    source_url: str = Field("", description="Liên kết tới nguồn gốc hoặc giấy phép")
    permission_proof: str = Field("", description="Bằng chứng đồng ý bằng văn bản (khi source_type = written_permission)")
    embed_platform: Optional[EmbedPlatform] = Field(None, description="Nền tảng nhúng chính thức: youtube | bilibili")
    embed_id: str = Field("", description="Mã video YouTube (11 ký tự) hoặc Bilibili (BV...)")
    thumbnail_url: str = Field("", description="Ảnh thu nhỏ chính thức từ oEmbed / nguồn mở")
    public_thumbnail_url: str = Field("", description="Ảnh thu nhỏ công khai dùng khi xuất bản tĩnh")

    @field_validator("source_url")
    @classmethod
    def check_safe_source_url(cls, v: str) -> str:
        s = (v or "").strip()
        if s and not _SAFE_HTTP_URL_RE.match(s):
            raise ValueError("Liên kết nguồn chỉ chấp nhận địa chỉ http:// hoặc https:// hợp lệ.")
        return s

    @field_validator("thumbnail_url", "public_thumbnail_url")
    @classmethod
    def check_safe_thumb_url(cls, v: str) -> str:
        s = (v or "").strip()
        if s and not _SAFE_THUMB_URL_RE.match(s):
            raise ValueError("Liên kết ảnh thu nhỏ không hợp lệ.")
        return s

    @model_validator(mode="after")
    def check_not_nd(self) -> "SourceInfo":
        self.license = (self.license or "").strip()
        if self.source_type != "official_embed" and _FORBIDDEN_LICENSE_RE.search(self.license):
            raise ValueError(
                "Không chấp nhận giấy phép có điều khoản ND (NoDerivs) vì không cho tạo bản dịch/phụ đề."
            )
        return self


class CharPinyin(BaseModel):
    char: str
    pinyin: str          # spoken pinyin (with tone sandhi applied)
    pinyin_base: str     # lexical / citation pinyin
    tone: int = 5        # spoken tone 1..5
    tone_base: int = 5   # lexical tone 1..5
    sandhi_rule: Optional[str] = None


class WordToken(BaseModel):
    index: int
    hanzi: str
    pinyin: str              # spoken phrase pinyin with sandhi
    pinyin_base: str         # citation phrase pinyin
    chars: list[CharPinyin] = Field(default_factory=list)
    start: float
    end: float
    segment_id: int
    sentence_zh: str
    sentence_vi: str
    is_punct: bool = False
    confidence: float = 1.0
    low_confidence: bool = False
    confidence_reasons: list[str] = Field(default_factory=list)
    han_viet: str = ""
    meaning_vi: str = ""
    meaning_en: str = ""
    hsk_level: Optional[int] = None
    dict_source: str = ""


class OcrBox(BaseModel):
    """Normalized [0..1] bounding box and 4-point polygon for OCR text lines in images/memes."""
    x: float
    y: float
    w: float
    h: float
    polygon: list[list[float]] = Field(default_factory=list)


class Segment(BaseModel):
    id: int
    start: float
    end: float
    zh: str
    pinyin: str
    pinyin_base: str
    vi: str
    confidence: float = 1.0
    low_confidence: bool = False
    confidence_reasons: list[str] = Field(default_factory=list)
    bbox: Optional[OcrBox] = None
    words: list[WordToken] = Field(default_factory=list)


class SubtitleDoc(BaseModel):
    schema_version: str = "1.1"
    content_id: str
    title: str
    content_type: ContentType = "video"
    topic: str = ""              # e.g. "Nhạc Hoa", "Phim ngắn", "Thơ & Dân ca", "Đời sống"
    artist: str = ""             # Ca sĩ / Đạo diễn / Tác giả hiển thị
    status: ContentStatus = "draft_auto"
    source: SourceInfo
    media_url: str = ""          # Rỗng nếu là official_embed (không lưu file media lên server)
    public_media_url: str = ""   # Link CDN công khai (vd. Wikimedia Commons) dùng khi xuất chế độ tĩnh
    media_filename: str = ""
    image_width: int = 0
    image_height: int = 0
    duration: float = 0.0
    asr_engine: str = ""
    translation_engine: str = ""
    subtitle_mode: Literal["full", "study_starter"] = "full"
    created_at: str = ""
    updated_at: str = ""
    stats: dict[str, Any] = Field(default_factory=dict)
    segments: list[Segment] = Field(default_factory=list)
    words: list[WordToken] = Field(default_factory=list)


class JobState(BaseModel):
    job_id: str
    content_id: str
    status: Literal["queued", "running", "completed", "failed"] = "queued"
    stage: str = "queued"
    progress: int = 0
    message: str = ""
    error: str = ""
    created_at: str = ""
    updated_at: str = ""


class StatusUpdateRequest(BaseModel):
    status: ContentStatus
    source: Optional[SourceInfo] = None


class CreateEmbedRequest(BaseModel):
    title: str = Field(..., min_length=1)
    content_type: ContentType = "song"
    topic: str = "Nhạc Hoa"
    artist: str = ""
    embed_url: str = Field(..., min_length=5)
    source_name: str = ""
    author: str = ""
    license: str = ""
    thumbnail_url: str = ""
    duration: float = 0.0
    subtitle_format: Literal["none", "lrc", "srt", "vtt", "text"] = "none"
    subtitle_text: str = ""
    translation_mode: str = "auto"
    llm_base_url: str = ""
    llm_api_key: str = ""
    llm_model: str = ""
    publish_immediately: bool = False


class SegmentEditInput(BaseModel):
    id: Optional[int] = None
    start: float = 0.0
    end: float = 0.0
    zh: str
    pinyin: str = ""
    pinyin_base: str = ""
    vi: str = ""
    rebuild_pinyin: bool = False
    bbox: Optional[OcrBox] = None


class UpdateSegmentsRequest(BaseModel):
    segments: list[SegmentEditInput]
    title: Optional[str] = None
    topic: Optional[str] = None
    artist: Optional[str] = None
    status: Optional[ContentStatus] = None
    subtitle_mode: Optional[Literal["full", "study_starter"]] = None


class ImportSubtitleTextRequest(BaseModel):
    subtitle_format: Literal["lrc", "srt", "vtt", "text"] = "lrc"
    subtitle_text: str = Field(..., min_length=1)
    translation_mode: str = "auto"
    llm_base_url: str = ""
    llm_api_key: str = ""
    llm_model: str = ""


class PinyinPreviewRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=600)


class TranslatePreviewRequest(BaseModel):
    sentences: list[str]
    translation_mode: str = "auto"
    llm_base_url: str = ""
    llm_api_key: str = ""
    llm_model: str = ""


class AccuracyEvalRequest(BaseModel):
    reference_format: Literal["json", "text", "srt", "vtt"] = "text"
    reference_data: str = Field(..., description="Nội dung bản sửa tay để so sánh với bản tự động")


class SentenceDiff(BaseModel):
    segment_id: int
    auto_zh: str
    ref_zh: str
    auto_pinyin: str
    ref_pinyin: str
    cer: float
    start_err_ms: Optional[float] = None
    end_err_ms: Optional[float] = None
    auto_flagged_low_conf: bool = False
    has_error: bool = False


class AccuracyReport(BaseModel):
    content_id: str
    asr_engine: str
    char_count_ref: int
    char_count_auto: int
    cer: float
    char_accuracy: float
    substitutions: int
    deletions: int
    insertions: int
    word_wer: Optional[float] = None
    pinyin_total_checked: int = 0
    pinyin_accuracy: Optional[float] = None
    polyphone_total_checked: int = 0
    polyphone_accuracy: Optional[float] = None
    polyphone_details: list[dict[str, Any]] = Field(default_factory=list)
    timestamp_pairs_checked: int = 0
    timestamp_start_mae_ms: Optional[float] = None
    timestamp_end_mae_ms: Optional[float] = None
    low_conf_precision: Optional[float] = None
    low_conf_recall: Optional[float] = None
    segment_diffs: list[SentenceDiff] = Field(default_factory=list)
