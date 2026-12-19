"""Seed 6 legal self-created / public-domain Chinese study images & memes via REAL PaddleOCR + g2pW + sandhi.

Every image is rendered cleanly via Pillow, processed end-to-end through SubtitleProcessor.process_image()
(PaddleOCR 3.8.0 PP-OCRv6 + jieba + g2pW + tone sandhi + UnifiedDictionary), evaluated for real OCR CER
against ground-truth Chinese text, then given human-reviewed natural Vietnamese translations while preserving
subtitle_auto.json intact. Copies assets to data/media/assets/ so static hosting (GitHub Pages) works too.
"""
from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
SERVER_DIR = REPO_ROOT / "server"
MODELS_CACHE = SERVER_DIR / "models_cache"
STORE_DIR = REPO_ROOT / "media_store"
STATIC_MEDIA_DIR = REPO_ROOT / "data" / "media"
STATIC_ASSETS_DIR = STATIC_MEDIA_DIR / "assets"

os.environ.setdefault("HF_HOME", str(MODELS_CACHE / "hf"))
os.environ.setdefault("HUGGINGFACE_HUB_CACHE", str(MODELS_CACHE / "hf" / "hub"))
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
os.environ.setdefault("PADDLE_PDX_CACHE_HOME", str(MODELS_CACHE / "paddlex"))
os.environ.setdefault("PADDLEX_HOME", str(MODELS_CACHE / "paddlex"))
os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")

sys.path.insert(0, str(REPO_ROOT))

from PIL import Image, ImageDraw, ImageFont

from server.dictionary import UnifiedDictionary
from server.models import SourceInfo
from server.pipeline.accuracy import _levenshtein_ops, _norm_zh
from server.pipeline.asr import ASREngineManager
from server.pipeline.confidence import flag_low_confidence
from server.pipeline.ocr import ChineseOCREngine
from server.pipeline.pinyin_sandhi import PinyinEngine
from server.pipeline.processor import SubtitleProcessor
from server.pipeline.translator import ContextTranslator, TranslationConfig
from server.storage import MediaStore


def _pick_font(size: int, *, bold: bool = False, serif: bool = False) -> ImageFont.FreeTypeFont:
    fonts_dir = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"
    if serif:
        candidates = ["simkai.ttf", "STKAITI.TTF", "simsun.ttc", "msyh.ttc"]
    elif bold:
        candidates = ["msyhbd.ttc", "simhei.ttf", "msyh.ttc"]
    else:
        candidates = ["msyh.ttc", "simhei.ttf", "simsun.ttc"]
    for name in candidates:
        p = fonts_dir / name
        if p.exists():
            return ImageFont.truetype(str(p), size)
    return ImageFont.load_default()


def _draw_centered(draw: ImageDraw.ImageDraw, cx: int, y: int, text: str, font: Any, fill: tuple[int, int, int]) -> None:
    box = draw.textbbox((0, 0), text, font=font)
    tw = box[2] - box[0]
    draw.text((cx - tw // 2, y), text, font=font, fill=fill)


def _render_cafe_menu(path: Path) -> None:
    w, h = 900, 1080
    img = Image.new("RGB", (w, h), (250, 246, 238))
    d = ImageDraw.Draw(img)
    # Warm wooden menu frame
    d.rounded_rectangle([36, 36, w - 36, h - 36], radius=28, fill=(255, 253, 248), outline=(146, 104, 68), width=6)
    d.rounded_rectangle([54, 54, w - 54, h - 54], radius=20, outline=(218, 198, 174), width=2)
    # Header banner
    d.rounded_rectangle([90, 96, w - 90, 232], radius=18, fill=(68, 45, 31))
    _draw_centered(d, w // 2, 134, "今日特调饮品", _pick_font(56, bold=True), (255, 245, 230))
    # Minimalist boba cup + coffee cup icons (pure geometry)
    d.rounded_rectangle([140, 290, 230, 410], radius=16, fill=(232, 196, 152), outline=(92, 62, 42), width=4)
    d.rectangle([176, 250, 194, 294], fill=(92, 62, 42))
    for px, py in [(162, 382), (185, 390), (206, 380), (174, 366), (198, 364)]:
        d.ellipse([px - 7, py - 7, px + 7, py + 7], fill=(56, 36, 24))
    # Card 1
    d.rounded_rectangle([100, 445, w - 100, 585], radius=16, fill=(247, 239, 226), outline=(216, 196, 170), width=2)
    _draw_centered(d, w // 2, 488, "珍珠奶茶大杯二十元", _pick_font(52, bold=True), (54, 35, 22))
    # Card 2
    d.rounded_rectangle([100, 625, w - 100, 765], radius=16, fill=(247, 239, 226), outline=(216, 196, 170), width=2)
    _draw_centered(d, w // 2, 668, "一杯冰美式少冰半糖", _pick_font(52, bold=True), (54, 35, 22))
    # Footer strip
    d.rounded_rectangle([120, 845, w - 120, 965], radius=18, fill=(196, 98, 45))
    _draw_centered(d, w // 2, 878, "扫码点单，谢谢惠顾", _pick_font(48, bold=True), (255, 255, 255))
    img.save(path, format="PNG")


def _render_subway_sign(path: Path) -> None:
    w, h = 960, 860
    img = Image.new("RGB", (w, h), (235, 240, 247))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([40, 40, w - 40, h - 40], radius=24, fill=(255, 255, 255), outline=(25, 78, 152), width=8)
    # Metro top blue header
    d.rounded_rectangle([60, 60, w - 60, 200], radius=16, fill=(20, 82, 168))
    _draw_centered(d, w // 2, 98, "地铁站安全提示", _pick_font(58, bold=True), (255, 255, 255))
    # Row 1 — red no-smoking icon
    d.ellipse([106, 268, 176, 338], outline=(210, 45, 45), width=7)
    d.line([118, 280, 164, 326], fill=(210, 45, 45), width=7)
    d.text((216, 276), "请勿吸烟，保持整洁", font=_pick_font(50, bold=True), fill=(30, 41, 59))
    d.line([96, 392, w - 96, 392], fill=(220, 228, 238), width=2)
    # Row 2 — amber warning triangle
    d.polygon([(141, 434), (104, 502), (178, 502)], fill=(245, 158, 11), outline=(180, 83, 9))
    d.text((216, 444), "小心台阶，注意安全", font=_pick_font(50, bold=True), fill=(30, 41, 59))
    d.line([96, 560, w - 96, 560], fill=(220, 228, 238), width=2)
    # Row 3 — green exit bar + arrow
    d.rounded_rectangle([96, 616, w - 96, 756], radius=18, fill=(21, 128, 61))
    _draw_centered(d, w // 2, 656, "出口请往右行", _pick_font(56, bold=True), (255, 255, 255))
    img.save(path, format="PNG")


def _render_tang_poem(path: Path) -> None:
    w, h = 900, 1080
    img = Image.new("RGB", (w, h), (244, 238, 224))
    d = ImageDraw.Draw(img)
    d.rectangle([42, 42, w - 42, h - 42], outline=(120, 92, 66), width=4)
    d.rectangle([58, 58, w - 58, h - 58], outline=(185, 162, 134), width=2)
    # Subtle plum blossom petals in corner
    for bx, by, r in [(140, 150, 16), (172, 132, 12), (165, 178, 14), (748, 910, 16), (722, 938, 13)]:
        d.ellipse([bx - r, by - r, bx + r, by + r], fill=(216, 132, 132))
    # Red seal stamp
    d.rounded_rectangle([710, 110, 782, 182], radius=8, fill=(178, 44, 38))
    _draw_centered(d, 746, 124, "唐诗", _pick_font(30, serif=True), (252, 245, 235))
    # Title & verses
    _draw_centered(d, w // 2, 120, "春晓", _pick_font(74, serif=True), (46, 36, 28))
    d.line([310, 228, w - 310, 228], fill=(178, 44, 38), width=3)
    verses = [
        ("春眠不觉晓，", 300),
        ("处处闻啼鸟。", 450),
        ("夜来风雨声，", 600),
        ("花落知多少。", 750),
    ]
    vfont = _pick_font(62, serif=True)
    for line, y in verses:
        _draw_centered(d, w // 2, y, line, vfont, (34, 28, 22))
    _draw_centered(d, w // 2, 918, "唐 · 孟浩然", _pick_font(38, serif=True), (118, 92, 70))
    img.save(path, format="PNG")


def _render_meme_polyphone(path: Path) -> None:
    w, h = 900, 940
    img = Image.new("RGB", (w, h), (255, 249, 235))
    d = ImageDraw.Draw(img)
    # Meme top caption banner
    d.rounded_rectangle([36, 36, w - 36, 196], radius=22, fill=(30, 41, 59))
    _draw_centered(d, w // 2, 86, "银行很行，我却不行", _pick_font(54, bold=True), (253, 224, 71))
    # Middle panel — expressive surprised sticker face
    d.rounded_rectangle([36, 224, w - 36, 560], radius=22, fill=(255, 255, 255), outline=(226, 232, 240), width=4)
    cx, cy = w // 2, 392
    d.ellipse([cx - 110, cy - 110, cx + 110, cy + 110], fill=(254, 215, 102), outline=(45, 55, 72), width=6)
    d.ellipse([cx - 52, cy - 36, cx - 22, cy - 6], fill=(30, 41, 59))
    d.ellipse([cx + 22, cy - 36, cx + 52, cy - 6], fill=(30, 41, 59))
    d.ellipse([cx - 24, cy + 20, cx + 24, cy + 62], fill=(239, 68, 68), outline=(45, 55, 72), width=5)
    # Sweat drop
    d.ellipse([cx + 96, cy - 82, cx + 122, cy - 42], fill=(56, 189, 248))
    # Bottom punchline panels
    d.rounded_rectangle([36, 588, w - 36, 738], radius=20, fill=(254, 243, 199), outline=(245, 158, 11), width=3)
    _draw_centered(d, w // 2, 636, "我长大了，头发也长了", _pick_font(50, bold=True), (30, 41, 59))
    d.rounded_rectangle([36, 766, w - 36, 904], radius=20, fill=(220, 38, 38))
    _draw_centered(d, w // 2, 808, "学中文的我：到底怎么读", _pick_font(48, bold=True), (255, 255, 255))
    img.save(path, format="PNG")


def _render_meme_coffee(path: Path) -> None:
    w, h = 900, 940
    img = Image.new("RGB", (w, h), (35, 28, 24))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([36, 36, w - 36, 176], radius=20, fill=(58, 43, 35))
    _draw_centered(d, w // 2, 78, "每天早上起床的我", _pick_font(52, bold=True), (253, 230, 188))
    # Middle coffee cup badge
    d.rounded_rectangle([36, 204, w - 36, 512], radius=20, fill=(250, 245, 238))
    cx, cy = w // 2, 366
    d.rounded_rectangle([cx - 72, cy - 60, cx + 72, cy + 72], radius=22, fill=(120, 72, 42), outline=(54, 34, 22), width=6)
    d.arc([cx + 56, cy - 36, cx + 114, cy + 36], start=270, end=90, fill=(54, 34, 22), width=8)
    for sx in (cx - 34, cx, cx + 34):
        d.line([(sx, cy - 82), (sx + 8, cy - 118)], fill=(180, 140, 110), width=6)
    # Captions
    d.rounded_rectangle([36, 540, w - 36, 656], radius=18, fill=(255, 255, 255))
    _draw_centered(d, w // 2, 574, "先来一杯冰美式再说", _pick_font(48, bold=True), (45, 30, 22))
    d.rounded_rectangle([36, 682, w - 36, 796], radius=18, fill=(217, 119, 6))
    _draw_centered(d, w // 2, 714, "不喝咖啡真的不行", _pick_font(48, bold=True), (255, 255, 255))
    d.rounded_rectangle([36, 822, w - 36, 912], radius=16, fill=(22, 163, 74))
    _draw_centered(d, w // 2, 844, "喝完立刻精神百倍", _pick_font(44, bold=True), (255, 255, 255))
    img.save(path, format="PNG")


def _render_meme_hsk(path: Path) -> None:
    w, h = 900, 940
    img = Image.new("RGB", (w, h), (241, 245, 249))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([36, 36, w - 36, 178], radius=20, fill=(15, 23, 42))
    _draw_centered(d, w // 2, 80, "明天就要考汉语考试", _pick_font(52, bold=True), (255, 255, 255))
    d.rounded_rectangle([36, 206, w - 36, 342], radius=20, fill=(254, 226, 226), outline=(239, 68, 68), width=3)
    _draw_centered(d, w // 2, 248, "今天晚上才开始复习", _pick_font(50, bold=True), (153, 27, 27))
    # Middle book + clock graphic
    d.rounded_rectangle([36, 370, w - 36, 616], radius=20, fill=(255, 255, 255), outline=(203, 213, 225), width=3)
    # Book
    d.rounded_rectangle([240, 424, 426, 562], radius=12, fill=(59, 130, 246), outline=(30, 64, 175), width=5)
    d.line([333, 426, 333, 560], fill=(255, 255, 255), width=4)
    # Clock
    d.ellipse([488, 420, 636, 568], fill=(254, 249, 195), outline=(202, 138, 4), width=6)
    d.line([562, 494, 562, 446], fill=(30, 41, 59), width=6)
    d.line([562, 494, 602, 494], fill=(220, 38, 38), width=5)
    # Bottom punchlines
    d.rounded_rectangle([36, 644, w - 36, 774], radius=20, fill=(224, 242, 254), outline=(14, 165, 233), width=3)
    _draw_centered(d, w // 2, 684, "我觉得我还可以抢救一下", _pick_font(46, bold=True), (12, 74, 110))
    d.rounded_rectangle([36, 800, w - 36, 908], radius=18, fill=(22, 163, 74))
    _draw_centered(d, w // 2, 830, "加油，一定能通过", _pick_font(48, bold=True), (255, 255, 255))
    img.save(path, format="PNG")


SPECS: list[dict[str, Any]] = [
    {
        "content_id": "img_cafe_menu_01",
        "title": "Thực đơn quán trà sữa & cà phê (奶茶咖啡菜单)",
        "content_type": "image",
        "topic": "Ảnh thực tế · Ẩm thực",
        "render": _render_cafe_menu,
        "source": SourceInfo(
            source_type="self_created",
            source_name="Nǐ hǎo Studio — Ảnh minh họa thực đơn tự thiết kế",
            author="Nǐ hǎo",
            license="Tự sáng tác (chủ sở hữu toàn quyền)",
        ),
        "ground_truth": [
            ("今日特调饮品", "Thức uống pha chế đặc biệt hôm nay"),
            ("珍珠奶茶大杯二十元", "Trà sữa trân châu ly lớn 20 tệ"),
            ("一杯冰美式少冰半糖", "Một ly Americano đá, ít đá nửa đường"),
            ("扫码点单，谢谢惠顾", "Quét mã gọi món, cảm ơn quý khách đã ghé thăm"),
        ],
    },
    {
        "content_id": "img_subway_sign_02",
        "title": "Biển chỉ dẫn ga tàu điện ngầm (地铁站提示牌)",
        "content_type": "image",
        "topic": "Ảnh thực tế · Đời sống",
        "render": _render_subway_sign,
        "source": SourceInfo(
            source_type="self_created",
            source_name="Nǐ hǎo Studio — Biển chỉ dẫn giao thông tự thiết kế",
            author="Nǐ hǎo",
            license="Tự sáng tác (chủ sở hữu toàn quyền)",
        ),
        "ground_truth": [
            ("地铁站安全提示", "Hướng dẫn an toàn ga tàu điện ngầm"),
            ("请勿吸烟，保持整洁", "Xin đừng hút thuốc, giữ gìn sạch sẽ"),
            ("小心台阶，注意安全", "Cẩn thận bậc thang, chú ý an toàn"),
            ("出口请往右行", "Lối ra xin đi về bên phải"),
        ],
    },
    {
        "content_id": "img_tang_chunxiao_03",
        "title": "Thơ Đường: Xuân Hiểu (春晓 · 孟浩然)",
        "content_type": "image",
        "topic": "Thơ & Dân ca",
        "render": _render_tang_poem,
        "source": SourceInfo(
            source_type="public_domain",
            source_name="Thơ Đường — Xuân Hiểu (孟浩然, đời Đường)",
            author="Mạnh Hạo Nhiên (孟浩然)",
            license="Phạm vi công cộng (Public Domain)",
        ),
        "ground_truth": [
            ("春晓", "Xuân Hiểu (Buổi sáng mùa xuân)"),
            ("唐诗", "Thơ Đường"),
            ("春眠不觉晓，", "Giấc xuân ngủ quên trời đã sáng,"),
            ("处处闻啼鸟。", "Khắp nơi nghe tiếng chim hót vang."),
            ("夜来风雨声，", "Đêm qua nghe tiếng gió mưa,"),
            ("花落知多少。", "Hoa rụng biết bao nhiêu bông."),
            ("唐 · 孟浩然", "Đời Đường · Mạnh Hạo Nhiên"),
        ],
    },
    {
        "content_id": "meme_polyphone_04",
        "title": "Meme chữ đa âm: 行 và 长 (多音字梗图)",
        "content_type": "meme",
        "topic": "Meme · Chữ đa âm",
        "render": _render_meme_polyphone,
        "source": SourceInfo(
            source_type="self_created",
            source_name="Nǐ hǎo Studio — Meme học chữ đa âm tự thiết kế",
            author="Nǐ hǎo",
            license="Tự sáng tác (chủ sở hữu toàn quyền)",
        ),
        "ground_truth": [
            ("银行很行，我却不行", "Ngân hàng rất giỏi, còn tôi thì chịu thua"),
            ("我长大了，头发也长了", "Tôi lớn lên rồi, tóc cũng dài ra rồi"),
            ("学中文的我：到底怎么读", "Tôi lúc học tiếng Trung: rốt cuộc đọc sao đây?"),
        ],
    },
    {
        "content_id": "meme_coffee_morning_05",
        "title": "Meme sáng đi làm: Cà phê cứu rỗi (早起上班)",
        "content_type": "meme",
        "topic": "Meme · Công sở",
        "render": _render_meme_coffee,
        "source": SourceInfo(
            source_type="self_created",
            source_name="Nǐ hǎo Studio — Meme đời sống tự thiết kế",
            author="Nǐ hǎo",
            license="Tự sáng tác (chủ sở hữu toàn quyền)",
        ),
        "ground_truth": [
            ("每天早上起床的我", "Tôi mỗi buổi sáng thức dậy"),
            ("先来一杯冰美式再说", "Cứ làm một ly Americano đá rồi tính tiếp"),
            ("不喝咖啡真的不行", "Không uống cà phê thật sự không chịu nổi"),
            ("喝完立刻精神百倍", "Uống xong lập tức tỉnh táo gấp trăm lần"),
        ],
    },
    {
        "content_id": "meme_hsk_review_06",
        "title": "Meme trước ngày thi HSK (考前复习)",
        "content_type": "meme",
        "topic": "Meme · Ôn thi HSK",
        "render": _render_meme_hsk,
        "source": SourceInfo(
            source_type="self_created",
            source_name="Nǐ hǎo Studio — Meme ôn thi HSK tự thiết kế",
            author="Nǐ hǎo",
            license="Tự sáng tác (chủ sở hữu toàn quyền)",
        ),
        "ground_truth": [
            ("明天就要考汉语考试", "Ngày mai đã phải thi tiếng Trung rồi"),
            ("今天晚上才开始复习", "Tối hôm nay mới bắt đầu ôn bài"),
            ("我觉得我还可以抢救一下", "Tôi thấy mình vẫn còn cứu vãn được một chút"),
            ("加油，一定能通过", "Cố lên, nhất định sẽ thi đậu!"),
        ],
    },
]


def _cer(ref: str, hyp: str) -> float:
    r = list(_norm_zh(ref))
    h = list(_norm_zh(hyp))
    if not r:
        return 0.0 if not h else 1.0
    dist, _, _, _ = _levenshtein_ops(r, h)
    return dist / len(r)


def _match_vi(ocr_zh: str, gt_pairs: list[tuple[str, str]]) -> str | None:
    best_vi = None
    best_cer = 1.0
    for gt_zh, gt_vi in gt_pairs:
        cer = _cer(gt_zh, ocr_zh)
        if cer < best_cer:
            best_cer = cer
            best_vi = gt_vi
    return best_vi if best_cer <= 0.35 else None


def main() -> None:
    STATIC_ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    store = MediaStore(STORE_DIR, static_mirror_dir=STATIC_MEDIA_DIR)
    dictionary = UnifiedDictionary(REPO_ROOT)
    dictionary.load()
    asr = ASREngineManager(MODELS_CACHE, default_engine="funasr-paraformer")
    ocr = ChineseOCREngine(MODELS_CACHE)
    pinyin_engine = PinyinEngine(MODELS_CACHE)
    translator = ContextTranslator()
    processor = SubtitleProcessor(dictionary, asr, pinyin_engine, translator, ocr_engine=ocr)

    total_gt_chars = 0
    weighted_cer_sum = 0.0

    for spec in SPECS:
        cid = spec["content_id"]
        cdir = store.content_dir(cid)
        cdir.mkdir(parents=True, exist_ok=True)
        img_path = cdir / "media.png"
        spec["render"](img_path)

        static_img = STATIC_ASSETS_DIR / f"{cid}.png"
        shutil.copy2(img_path, static_img)
        pub_rel = f"data/media/assets/{cid}.png"

        src = spec["source"].model_copy(
            update={
                "thumbnail_url": f"/media-files/{cid}/media.png",
                "public_thumbnail_url": pub_rel,
            }
        )

        # Process through REAL PaddleOCR + jieba + g2pW + sandhi + dictionary
        doc = processor.process_image(
            content_id=cid,
            title=spec["title"],
            image_path=img_path,
            source=src,
            media_url=f"/media-files/{cid}/media.png",
            content_type=spec["content_type"],
            translation_cfg=TranslationConfig(mode="opus"),
        )
        doc.topic = spec["topic"]
        doc.artist = src.author
        doc.public_media_url = pub_rel

        # Save untouched auto OCR baseline first
        store.save_doc(doc, save_auto_baseline=True)

        # Evaluate real PaddleOCR CER against ground truth
        gt_joined = "".join(zh for zh, _ in spec["ground_truth"])
        ocr_joined = "".join(seg.zh for seg in doc.segments)
        cer = _cer(gt_joined, ocr_joined)
        n_gt = len(gt_joined)
        total_gt_chars += n_gt
        weighted_cer_sum += cer * n_gt

        # Apply human-reviewed natural Vietnamese translations while keeping real PaddleOCR boxes/text/pinyin
        for seg in doc.segments:
            vi = _match_vi(seg.zh, spec["ground_truth"])
            if vi:
                seg.vi = vi
                for w in seg.words:
                    w.sentence_vi = vi

        flag_low_confidence(doc.segments, is_image=True)
        doc.stats["low_confidence_segments"] = sum(1 for s in doc.segments if s.low_confidence)
        doc.stats["low_confidence_words"] = sum(1 for s in doc.segments for w in s.words if w.low_confidence)
        doc.status = "published"
        store.save_doc(doc, save_auto_baseline=False)

        print(f"[OK] {cid}: {len(doc.segments)} lines, OCR CER={cer*100:.2f}% ({doc.image_width}x{doc.image_height})")
        for seg in doc.segments:
            b = seg.bbox
            box_str = f"({b.x:.2f},{b.y:.2f} {b.w:.2f}x{b.h:.2f})" if b else "no-box"
            print(f"     {box_str}  {seg.zh}  |  {seg.pinyin}  |  {seg.vi}")

    avg_cer = (weighted_cer_sum / total_gt_chars) if total_gt_chars else 0.0
    n_pub = store.export_static_catalog()
    print(f"\nSeeded {len(SPECS)} images/memes. Weighted PaddleOCR CER = {avg_cer*100:.2f}% (accuracy = {(1.0-avg_cer)*100:.2f}%). Static catalog items: {n_pub}.")


if __name__ == "__main__":
    main()
