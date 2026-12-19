"""Chinese image & meme OCR engine backed by PaddleOCR 3.x (Apache-2.0) with line bounding boxes."""
from __future__ import annotations

import logging
import os
import re
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps

from server.models import OcrBox
from server.pipeline.asr import to_simplified

logger = logging.getLogger(__name__)

_HAN_RE = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]")


@dataclass
class RawOcrLine:
    text: str
    confidence: float
    bbox: OcrBox


def normalize_image_orientation(image_path: Path) -> tuple[int, int]:
    """Apply EXIF transpose in-place when needed and return (width, height) in pixels."""
    with Image.open(image_path) as im:
        fixed = ImageOps.exif_transpose(im)
        w, h = fixed.size
        if fixed is not im:
            ext = image_path.suffix.lower()
            save_im = fixed.convert("RGB") if ext in (".jpg", ".jpeg") and fixed.mode != "RGB" else fixed
            save_im.save(image_path)
    return int(w), int(h)


def _poly_to_ocr_box(poly: Any, img_w: int, img_h: int) -> OcrBox:
    pts: list[list[float]] = []
    for p in poly:
        px = max(0.0, min(float(img_w), float(p[0])))
        py = max(0.0, min(float(img_h), float(p[1])))
        pts.append([round(px / max(1, img_w), 4), round(py / max(1, img_h), 4)])
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    x0, x1 = min(xs), max(xs)
    y0, y1 = min(ys), max(ys)
    return OcrBox(
        x=round(x0, 4),
        y=round(y0, 4),
        w=round(max(0.01, x1 - x0), 4),
        h=round(max(0.01, y1 - y0), 4),
        polygon=pts,
    )


def _sort_reading_order(lines: list[RawOcrLine]) -> list[RawOcrLine]:
    """Sort OCR boxes in natural Chinese horizontal reading order (top-to-bottom, left-to-right within same row)."""
    if not lines:
        return []
    # Cluster lines whose vertical centers are within half the smaller box height
    by_y = sorted(lines, key=lambda ln: (ln.bbox.y + ln.bbox.h / 2.0, ln.bbox.x))
    rows: list[list[RawOcrLine]] = []
    for ln in by_y:
        cy = ln.bbox.y + ln.bbox.h / 2.0
        placed = False
        for row in rows:
            ref = row[0]
            ref_cy = ref.bbox.y + ref.bbox.h / 2.0
            tol = max(0.018, min(ln.bbox.h, ref.bbox.h) * 0.55)
            if abs(cy - ref_cy) <= tol:
                row.append(ln)
                placed = True
                break
        if not placed:
            rows.append([ln])
    out: list[RawOcrLine] = []
    for row in rows:
        row.sort(key=lambda ln: ln.bbox.x)
        out.extend(row)
    return out


class ChineseOCREngine:
    """Lazy-loading PaddleOCR 3.x (Apache-2.0) wrapper storing models under server/models_cache/."""

    def __init__(self, cache_dir: Path) -> None:
        self.cache_dir = cache_dir
        self._ocr: Any = None
        self._lock = threading.Lock()
        self.engine_name = "PaddleOCR-PP-OCRv6 (Apache-2.0)"

    def _get_ocr(self) -> Any:
        if self._ocr is not None:
            return self._ocr
        with self._lock:
            if self._ocr is not None:
                return self._ocr
            paddlex_cache = self.cache_dir / "paddlex"
            paddlex_cache.mkdir(parents=True, exist_ok=True)
            os.environ.setdefault("PADDLE_PDX_CACHE_HOME", str(paddlex_cache))
            os.environ.setdefault("PADDLEX_HOME", str(paddlex_cache))
            os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")

            from paddleocr import PaddleOCR  # type: ignore

            logger.info("Loading PaddleOCR 3.x (lang='ch', CPU) into %s ...", paddlex_cache)
            self._ocr = PaddleOCR(
                lang="ch",
                device="cpu",
                enable_mkldnn=False,
                use_doc_orientation_classify=False,
                use_doc_unwarping=False,
                use_textline_orientation=False,
                text_det_limit_side_len=1280,
            )
            return self._ocr

    def recognize(self, image_path: Path, *, min_confidence: float = 0.40) -> tuple[int, int, list[RawOcrLine]]:
        """Run Chinese OCR on `image_path` and return (width, height, ordered RawOcrLine list)."""
        img_w, img_h = normalize_image_orientation(image_path)
        ocr = self._get_ocr()
        results = list(ocr.predict(str(image_path)))

        raw_lines: list[RawOcrLine] = []
        for res in results:
            payload = self._extract_payload(res)
            texts = payload.get("rec_texts") or []
            scores = payload.get("rec_scores") or []
            polys = payload.get("dt_polys") or payload.get("rec_polys") or []

            for txt, score, poly in zip(texts, scores, polys):
                clean = to_simplified(str(txt or "").strip())
                conf = round(float(score), 3)
                if not clean or conf < min_confidence:
                    continue
                # Keep lines that contain Hanzi, or high-confidence mixed lines alongside Hanzi
                if not _HAN_RE.search(clean):
                    continue
                bbox = _poly_to_ocr_box(poly, img_w, img_h)
                raw_lines.append(RawOcrLine(text=clean, confidence=conf, bbox=bbox))

        return img_w, img_h, _sort_reading_order(raw_lines)

    @staticmethod
    def _extract_payload(res: Any) -> dict[str, Any]:
        if isinstance(res, dict):
            return res.get("res", res) if isinstance(res.get("res"), dict) else res
        if hasattr(res, "json"):
            j = res.json
            if isinstance(j, dict):
                return j.get("res", j) if isinstance(j.get("res"), dict) else j
        # Fallback direct attribute / mapping access
        out: dict[str, Any] = {}
        for k in ("rec_texts", "rec_scores", "dt_polys", "rec_polys"):
            try:
                out[k] = res[k]
            except Exception:
                out[k] = getattr(res, k, None)
        return out
