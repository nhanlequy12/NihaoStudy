"""Seed NihaoStudy with 100+ verified, 100% legal Chinese video sources:
  1. Official YouTube Embeds (Nhạc Hoa C-Pop + Phim ngắn tiếng Trung + Hội thoại)
     - NEVER downloads third-party video/audio files to the server.
     - Verifies every single YouTube video ID live via official youtube.com/oembed (HTTP 200).
     - Public Domain folk songs / Tang & Song poetry include full 3-line subtitles;
       copyrighted MVs/short films ship with original Nǐ hǎo study-starter vocab/notes + 1-click LRC/SRT editor.
  2. Verified Wikimedia Commons Open-Licensed Videos (CC BY 3.0 / CC BY-SA 4.0, ZERO ND/NC)
     - Downloaded directly from upload.wikimedia.org with full author + license + Commons URL attribution,
       and auto-processed via FunASR Paraformer-zh + fa-zh + jieba + g2pW + tone sandhi + opus-mt-zh-vi.
  3. Exports static mirror to data/media/catalog.json & data/media/items/*.json so the site works both
     with FastAPI (server/run.ps1) and as a static site.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(REPO_ROOT))

os.environ.setdefault("HF_HOME", str(REPO_ROOT / "server" / "models_cache" / "hf"))
os.environ.setdefault("MODELSCOPE_CACHE", str(REPO_ROOT / "server" / "models_cache" / "ms"))
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

from server.dictionary import UnifiedDictionary
from server.models import SourceInfo, SubtitleDoc, utc_now
from server.pipeline.asr import ASREngineManager
from server.pipeline.confidence import flag_low_confidence
from server.pipeline.lrc_parser import build_segments_from_timed_rows
from server.pipeline.pinyin_sandhi import PinyinEngine
from server.pipeline.processor import SubtitleProcessor, _estimate_hsk_level
from server.pipeline.translator import ContextTranslator, TranslationConfig
from server.storage import MediaStore

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("nihao.seed")

UA_BOT = {"User-Agent": "NihaoStudy/1.0 (+https://github.com/nhanlequy12/NihaoStudy)"}
UA_WEB = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.5",
}


def _slug_id(prefix: str, key: str) -> str:
    h = hashlib.sha1(key.encode("utf-8")).hexdigest()[:10]
    return f"{prefix}_{h}"


def _verify_oembed(vid: str) -> Optional[dict[str, Any]]:
    watch_url = f"https://www.youtube.com/watch?v={vid}"
    oe = "https://www.youtube.com/oembed?" + urllib.parse.urlencode({"url": watch_url, "format": "json"})
    try:
        with urllib.request.urlopen(urllib.request.Request(oe, headers=UA_BOT), timeout=8) as r:
            if r.status == 200:
                d = json.loads(r.read())
                return {
                    "embed_id": vid,
                    "watch_url": watch_url,
                    "oembed_title": d.get("title", ""),
                    "author_name": d.get("author_name", ""),
                    "author_url": d.get("author_url", ""),
                    "thumbnail_url": d.get("thumbnail_url") or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                }
    except Exception:
        return None
    return None


def _discover_yt_candidates(query: str, max_ids: int = 8) -> list[str]:
    url = "https://www.youtube.com/results?search_query=" + urllib.parse.quote(query)
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA_WEB), timeout=15) as r:
            html = r.read().decode("utf-8", errors="replace")
        return list(dict.fromkeys(re.findall(r'"videoId":"([A-Za-z0-9_-]{11})"', html)))[:max_ids]
    except Exception as exc:
        logger.warning("YouTube search failed for %r: %s", query, exc)
        return []


def _find_first_verified_yt(query: str, used_ids: set[str], max_try: int = 6) -> Optional[dict[str, Any]]:
    for vid in _discover_yt_candidates(query, max_ids=max_try):
        if vid in used_ids:
            continue
        meta = _verify_oembed(vid)
        if meta:
            return meta
    return None


# ---------- 1. PUBLIC DOMAIN CHINESE FOLK SONGS & TANG/SONG POETRY (100% legal full 3-line subtitles!) ----------
PUBLIC_DOMAIN_SONGS: list[dict[str, Any]] = [
    {
        "title": "茉莉花 (Hoa Nhài · Dân ca Giang Tô)",
        "artist": "Dân ca cổ truyền Trung Quốc (Public Domain)",
        "topic": "Thơ & Dân ca",
        "query": "茉莉花 中国民歌 合唱 歌词",
        "lines": [
            (6.0, 12.0, "好一朵美丽的茉莉花，", "Ôi một đóa hoa nhài thật xinh đẹp,"),
            (12.2, 18.0, "好一朵美丽的茉莉花。", "Ôi một đóa hoa nhài thật xinh đẹp."),
            (18.2, 24.5, "芬芳美丽满枝桠，", "Hương thơm ngào ngạt, xinh tươi đầy cành,"),
            (24.7, 30.5, "又香又白人人夸。", "Vừa thơm vừa trắng, ai ai cũng khen."),
            (31.0, 37.0, "让我来将你摘下，", "Hãy để ta hái lấy đóa hoa này,"),
            (37.2, 43.0, "送给别人家。", "Đem tặng cho nhà người khác."),
            (43.5, 49.5, "茉莉花呀茉莉花。", "Hoa nhài ơi, hoa nhài ơi."),
        ],
    },
    {
        "title": "水调歌头·明月几时有 (Tô Thức · Thơ Tống phổ nhạc)",
        "artist": "Tô Thức (Tống triều · Public Domain)",
        "topic": "Thơ & Dân ca",
        "query": "但愿人长久 邓丽君 王菲 明月几时有",
        "lines": [
            (14.0, 21.0, "明月几时有，把酒问青天。", "Trăng sáng có từ bao giờ, nâng chén rượu hỏi trời xanh."),
            (21.5, 29.0, "不知天上宫阙，今夕是何年。", "Chẳng hay cung điện trên trời, đêm nay là năm nào."),
            (29.5, 37.0, "我欲乘风归去，又恐琼楼玉宇，高处不胜寒。", "Ta muốn cưỡi gió bay về, lại e lầu quỳnh gác ngọc, chốn cao chẳng chịu nổi giá lạnh."),
            (37.5, 45.0, "起舞弄清影，何似在人间。", "Đứng dậy múa cùng bóng trong, nào đâu bằng ở chốn nhân gian."),
            (46.0, 54.0, "转朱阁，低绮户，照无眠。", "Ánh trăng vòng qua gác son, rọi xuống khung cửa lụa, chiếu người thao thức."),
            (54.5, 62.0, "不应有恨，何事长向别时圆。", "Trăng chẳng nên có oán hận, cớ sao cứ tròn mãi lúc chia ly."),
            (62.5, 70.0, "人有悲欢离合，月有阴晴圆缺，此事古难全。", "Người có buồn vui tan hợp, trăng có mờ tỏ tròn khuyết, chuyện này xưa nay khó trọn vẹn."),
            (70.5, 79.0, "但愿人长久，千里共婵娟。", "Chỉ mong người bền lâu, cách ngàn dặm cùng ngắm ánh trăng chung."),
        ],
    },
    {
        "title": "送别 (Tiễn Biệt · Lý Thúc Đồng 1915)",
        "artist": "Lý Thúc Đồng · John P. Ordway (Public Domain)",
        "topic": "Thơ & Dân ca",
        "query": "送别 长亭外古道边 朴树 李叔同",
        "lines": [
            (10.0, 17.0, "长亭外，古道边，芳草碧连天。", "Ngoài trường đình, bên đường xưa, cỏ thơm xanh ngút tận chân trời."),
            (17.5, 25.0, "晚风拂柳笛声残，夕阳山外山。", "Gió chiều lướt liễu tiếng sáo tàn, hoàng hôn khuất sau núi non trùng điệp."),
            (25.5, 33.0, "天之涯，地之角，知交半零落。", "Chân trời góc bể, bạn tri kỷ nay đã tan tác nửa phần."),
            (33.5, 41.5, "一壶浊酒尽余欢，今宵别梦寒。", "Một bầu rượu đục cạn nốt niềm vui, đêm nay giấc mộng chia ly lạnh giá."),
            (42.0, 50.0, "问君此去几时来，来时莫徘徊。", "Hỏi anh chuyến này đi bao giờ trở lại, lúc về chớ nên ngập ngừng."),
        ],
    },
    {
        "title": "康定情歌 (Tình Ca Khang Định · Dân ca Tứ Xuyên)",
        "artist": "Dân ca Khang Định (Public Domain)",
        "topic": "Thơ & Dân ca",
        "query": "康定情歌 跑马溜溜的山上",
        "lines": [
            (8.0, 15.0, "跑马溜溜的山上，一朵溜溜的云哟。", "Trên ngọn núi Bào Mã uốn lượn, có một áng mây lững lờ trôi."),
            (15.5, 22.5, "端端溜溜的照在，康定溜溜的城哟。", "Ánh trăng dịu dàng chiếu rọi xuống thành Khang Định."),
            (23.0, 29.0, "月亮弯弯，康定溜溜的城哟。", "Vầng trăng cong cong trên thành Khang Định."),
            (30.0, 37.0, "李家溜溜的大姐，人才溜溜的好哟。", "Cô chị lớn nhà họ Lý, người vừa xinh đẹp lại nết na."),
            (37.5, 44.5, "张家溜溜的大哥，看上溜溜的她哟。", "Anh cả nhà họ Trương đã đem lòng thương mến nàng."),
            (45.0, 52.0, "世间溜溜的女子，任我溜溜的爱哟。", "Con gái trên thế gian này, lòng ta chỉ một mực yêu thương."),
        ],
    },
    {
        "title": "静夜思 (Tĩnh Dạ Tứ · Thơ Lý Bạch phổ nhạc)",
        "artist": "Lý Bạch (Đường triều · Public Domain)",
        "topic": "Thơ & Dân ca",
        "query": "静夜思 床前明月光 歌曲 古诗",
        "lines": [
            (5.0, 11.0, "床前明月光，", "Trước giường ánh trăng sáng,"),
            (11.5, 17.5, "疑是地上霜。", "Ngỡ là sương phủ mặt đất."),
            (18.0, 24.0, "举头望明月，", "Ngẩng đầu ngắm vầng trăng sáng,"),
            (24.5, 31.0, "低头思故乡。", "Cúi đầu nhớ cố hương."),
        ],
    },
]


# ---------- 2. 65 POPULAR CHINESE SONGS (Official YouTube Embed + Original Educational Study Starter) ----------
# Note: Original study-starter sentences are authored fresh by Nǐ hǎo for learning key vocabulary of each theme;
# copyrighted lyrics are NOT copied — learners can paste/import their own .lrc/.srt in 1 click inside the editor!
CPOP_SONGS: list[tuple[str, str, str, list[tuple[str, str]]]] = [
    ("绿色 (Màu Xanh)", "陈雪凝 (Trần Tuyết Ngưng)", "陈雪凝 绿色 歌词版", [
        ("这首歌叫《绿色》，是陈雪凝的代表作。", "Bài hát này tên là 'Màu Xanh' (Lǜsè), là tác phẩm tiêu biểu của Trần Tuyết Ngưng."),
        ("关键词：绿色、突然、生活、寂寞、温柔、离开。", "Từ khóa chủ đề: màu xanh lá, đột nhiên, cuộc sống, cô đơn, dịu dàng, rời đi."),
        ("先听原声熟悉旋律和节奏，再对照重点词汇练习发音。", "Hãy nghe bản gốc để quen giai điệu và nhịp điệu, rồi luyện phát âm theo các từ khóa chính."),
    ]),
    ("红色高跟鞋 (Giày Cao Gót Màu Đỏ)", "蔡健雅 (Thái Kiện Nhã)", "蔡健雅 红色高跟鞋 MV", [
        ("这首歌叫《红色高跟鞋》，由蔡健雅演唱。", "Bài hát này tên là 'Đôi Giày Cao Gót Màu Đỏ', do Thái Kiện Nhã trình bày."),
        ("关键词：红色、高跟鞋、舒服、琢磨、浪漫、特别。", "Từ khóa chủ đề: màu đỏ, giày cao gót, thoải mái, suy đoán, lãng mạn, đặc biệt."),
        ("先听原声熟悉旋律和节奏，再对照重点词汇练习发音。", "Hãy nghe bản gốc để quen giai điệu và nhịp điệu, rồi luyện phát âm theo các từ khóa chính."),
    ]),
    ("你的酒馆对我打了烊 (Quán Rượu Của Anh Đóng Cửa Với Em)", "陈雪凝", "陈雪凝 你的酒馆对我打了烊", [
        ("《你的酒馆对我打了烊》是一首非常流行的中文抒情歌。", "'Quán Rượu Của Anh Đóng Cửa Với Em' là một bản ballad tiếng Trung rất nổi tiếng."),
        ("关键词：酒馆、打烊、回忆、承诺、心痛。", "Từ khóa: quán rượu, đóng cửa nghỉ, ký ức, lời hứa, đau lòng."),
    ]),
    ("起风了 (Gió Nổi Rồi)", "买辣椒也用券", "买辣椒也用券 起风了 歌词", [
        ("《起风了》讲述青春成长与告别的故事。", "'Gió Nổi Rồi' kể câu chuyện trưởng thành và chia xa của tuổi thanh xuân."),
        ("关键词：起风、青春、时光、少年、勇敢、微笑。", "Từ khóa: gió nổi, thanh xuân, thời gian, thiếu niên, dũng cảm, mỉm cười."),
    ]),
    ("小幸运 (May Mắn Nhỏ Nhoi)", "田馥甄 (Hebe)", "田馥甄 小幸运 Official MV", [
        ("《小幸运》是电影《我的少女时代》的主题曲。", "'May Mắn Nhỏ Nhoi' là ca khúc chủ đề phim 'Thời Đại Thiếu Nữ Của Tôi'."),
        ("关键词：幸运、遇见、青春、遗憾、原来、珍惜。", "Từ khóa: may mắn, gặp gỡ, thanh xuân, nuối tiếc, hóa ra, trân trọng."),
    ]),
    ("告白气球 (Bong Bóng Tỏ Tình)", "周杰伦 (Châu Kiệt Luân)", "周杰伦 告白气球 Official MV", [
        ("《告白气球》旋律轻快浪漫，很适合练习日常词汇。", "'Bong Bóng Tỏ Tình' có giai điệu nhẹ nhàng lãng mạn, rất hợp luyện từ vựng đời thường."),
        ("关键词：告白、气球、礼物、微笑、浪漫、塞纳河。", "Từ khóa: tỏ tình, bong bóng, món quà, nụ cười, lãng mạn, sông Seine."),
    ]),
    ("晴天 (Ngày Nắng)", "周杰伦", "周杰伦 晴天 Official MV", [
        ("《晴天》是周杰伦最经典的校园怀旧歌曲之一。", "'Ngày Nắng' là một trong những ca khúc hoài niệm học đường kinh điển nhất của Châu Kiệt Luân."),
        ("关键词：晴天、故事、教室、刮风、等待、从前。", "Từ khóa: ngày nắng, câu chuyện, lớp học, gió thổi, chờ đợi, ngày xưa."),
    ]),
    ("稻香 (Hương Lúa)", "周杰伦", "周杰伦 稻香 Official MV", [
        ("《稻香》鼓励人们珍惜简单幸福的生活，回到最初的美好。", "'Hương Lúa' khích lệ mọi người trân trọng cuộc sống giản dị và trở về nét đẹp ban đầu."),
        ("关键词：稻香、家乡、梦想、童年、勇敢、微笑。", "Từ khóa: hương lúa, quê hương, ước mơ, tuổi thơ, dũng cảm, nụ cười."),
    ]),
    ("青花瓷 (Sứ Thanh Hoa)", "周杰伦", "周杰伦 青花瓷 Official MV", [
        ("《青花瓷》以中国传统瓷器为意象，歌词充满古风诗意。", "'Sứ Thanh Hoa' lấy hình tượng gốm sứ cổ truyền Trung Hoa, lời ca giàu chất thơ cổ phong."),
        ("关键词：青花瓷、烟雨、江南、素胚、泼墨、传统。", "Từ khóa: sứ thanh hoa, mưa bụi, Giang Nam, phôi gốm, thủy mặc, truyền thống."),
    ]),
    ("七里香 (Thất Lý Hương)", "周杰伦", "周杰伦 七里香 Official MV", [
        ("《七里香》描绘夏末初恋的温柔画面。", "'Thất Lý Hương' khắc họa khung cảnh dịu dàng của mối tình đầu cuối hạ."),
        ("关键词：夏天、雨滴、诗篇、温暖、香味、初恋。", "Từ khóa: mùa hè, giọt mưa, vần thơ, ấm áp, hương thơm, tình đầu."),
    ]),
    ("夜曲 (Dạ Khúc)", "周杰伦", "周杰伦 夜曲 Official MV", [
        ("《夜曲》以古典钢琴开场，表达深沉的思念。", "'Dạ Khúc' mở đầu bằng tiếng piano cổ điển, diễn tả nỗi nhớ sâu lắng."),
        ("关键词：夜曲、钢琴、思念、纪念、黑夜、音乐。", "Từ khóa: dạ khúc, dương cầm, nỗi nhớ, kỷ niệm, đêm tối, âm nhạc."),
    ]),
    ("说好不哭 (Hứa Không Khóc)", "周杰伦 & 五月天阿信", "周杰伦 说好不哭 Official MV", [
        ("《说好不哭》讲述默默支持彼此梦想的爱情故事。", "'Hứa Không Khóc' kể câu chuyện tình yêu lặng lẽ ủng hộ ước mơ của nhau."),
        ("关键词：约定、梦想、勉强、幸福、成全、眼泪。", "Từ khóa: ước hẹn, ước mơ, miễn cưỡng, hạnh phúc, chúc phúc, nước mắt."),
    ]),
    ("兰亭序 (Lan Đình Tự)", "周杰伦", "周杰伦 兰亭序 Official MV", [
        ("《兰亭序》致敬王羲之书法名作，带有浓厚古韵。", "'Lan Đình Tự' tôn vinh kiệt tác thư pháp Vương Hi Chi, đậm chất cổ điển."),
        ("关键词：书法、兰亭、墨水、古风、思念、岁月。", "Từ khóa: thư pháp, Lan Đình, mực tàu, cổ phong, tương tư, năm tháng."),
    ]),
    ("演员 (Diễn Viên)", "薛之谦 (Tiết Chi Khiêm)", "薛之谦 演员 Official MV", [
        ("《演员》咬字清晰、语速适中，非常适合中文听力入门。", "'Diễn Viên' phát âm rõ, nhịp vừa phải, rất hợp cho người mới luyện nghe tiếng Trung."),
        ("关键词：演员、简单、配合、感情、表演、认真。", "Từ khóa: diễn viên, đơn giản, phối hợp, tình cảm, diễn xuất, nghiêm túc."),
    ]),
    ("体面 (Thể Diện)", "于文文", "于文文 体面 MV 歌词", [
        ("《体面》是电影《前任3》插曲，情感真挚动人。", "'Thể Diện' là nhạc phim 'Tiền Nhiệm 3', cảm xúc chân thành sâu lắng."),
        ("关键词：体面、分手、认真、遗憾、勇敢、告别。", "Từ khóa: thể diện, chia tay, nghiêm túc, hối tiếc, dũng cảm, tạm biệt."),
    ]),
    ("光年之外 (Ngoài Năm Ánh Sáng)", "邓紫棋 (G.E.M.)", "邓紫棋 光年之外 Official MV", [
        ("《光年之外》旋律大气，常用词汇贴近 HSK 3–4 级。", "'Ngoài Năm Ánh Sáng' giai điệu hào hùng, nhiều từ vựng sát HSK 3–4."),
        ("关键词：光年、宇宙、缘分、命运、坚持、光芒。", "Từ khóa: năm ánh sáng, vũ trụ, duyên phận, vận mệnh, kiên trì, ánh sáng."),
    ]),
    ("泡沫 (Bong Bóng Xà Phòng)", "邓紫棋 (G.E.M.)", "邓紫棋 泡沫 Official MV", [
        ("《泡沫》节奏舒缓，副歌部分记忆点强。", "'Bong Bóng' tiết tấu chậm rãi, điệp khúc rất dễ nhớ từ vựng."),
        ("关键词：泡沫、阳光、美丽、脆弱、谎言、真相。", "Từ khóa: bong bóng, ánh nắng, xinh đẹp, mong manh, lời dối trá, sự thật."),
    ]),
    ("多远都要在一起 (Dù Xa Đến Đâu Cũng Ở Bên Nhau)", "邓紫棋 (G.E.M.)", "邓紫棋 多远都要在一起 Official MV", [
        ("《多远都要在一起》表达跨越距离的思念与陪伴。", "'Dù Xa Đến Đâu Cũng Ở Bên Nhau' thể hiện nỗi nhớ và sự đồng hành vượt khoảng cách."),
        ("关键词：距离、思念、陪伴、习惯、相信、未来。", "Từ khóa: khoảng cách, nỗi nhớ, đồng hành, thói quen, tin tưởng, tương lai."),
    ]),
    ("大鱼 (Cá Lớn · OST Đại Ngư Hải Đường)", "周深 (Châu Thâm)", "周深 大鱼 Official MV", [
        ("《大鱼》是动画电影《大鱼海棠》的印象曲，唯美空灵。", "'Cá Lớn' là ca khúc ấn tượng của phim hoạt hình 'Đại Ngư Hải Đường'."),
        ("关键词：大海、天空、飞翔、守护、梦境、翅膀。", "Từ khóa: biển lớn, bầu trời, bay lượn, bảo vệ, giấc mộng, đôi cánh."),
    ]),
    ("孤勇者 (Kẻ Dũng Cảm Cô Độc)", "陈奕迅 (Trần Dịch Tấn)", "陈奕迅 孤勇者 Official MV", [
        ("《孤勇者》歌颂默默坚守与逆风前行的普通英雄。", "'Kẻ Dũng Cảm Cô Độc' ca ngợi những người hùng thầm lặng kiên cường tiến bước."),
        ("关键词：勇敢、孤独、黑夜、光芒、坚持、英雄。", "Từ khóa: dũng cảm, cô độc, màn đêm, ánh sáng, kiên trì, anh hùng."),
    ]),
    ("十年 (Mười Năm)", "陈奕迅", "陈奕迅 十年 MV", [
        ("《十年》是华语流行乐坛最著名的慢板情歌之一，非常适合初学跟唱。", "'Mười Năm' là bản tình ca chậm kinh điển bậc nhất nhạc Hoa, cực hợp người mới tập hát."),
        ("关键词：十年、朋友、陌生、怀念、眼泪、拥抱。", "Từ khóa: mười năm, bạn bè, xa lạ, hoài niệm, nước mắt, ôm ấp."),
    ]),
    ("好久不见 (Lâu Rồi Không Gặp)", "陈奕迅", "陈奕迅 好久不见 MV", [
        ("《好久不见》语速缓慢自然，像在轻声对话。", "'Lâu Rồi Không Gặp' nhịp chậm tự nhiên như lời trò chuyện khẽ khàng."),
        ("关键词：好久不见、城市、街道、咖啡店、问候。", "Từ khóa: lâu rồi không gặp, thành phố, con phố, quán cà phê, lời hỏi thăm."),
    ]),
    ("月亮代表我的心 (Ánh Trăng Nói Hộ Lòng Tôi)", "邓丽君 (Đặng Lệ Quân)", "邓丽君 月亮代表我的心 歌词", [
        ("《月亮代表我的心》是全球中文学习者的第一首必学歌曲，发音极标准。", "'Ánh Trăng Nói Hộ Lòng Tôi' là bài hát vỡ lòng kinh điển cho người học tiếng Trung, phát âm cực chuẩn."),
        ("关键词：月亮、代表、轻轻、深深、改变、真心。", "Từ khóa: mặt trăng, đại diện, nhẹ nhàng, sâu sắc, thay đổi, tấm lòng thật."),
    ]),
    ("甜蜜蜜 (Điềm Mật Mật)", "邓丽君", "邓丽君 甜蜜蜜 歌词", [
        ("《甜蜜蜜》歌词简单重复，非常适合 HSK 1–2 练习发音与声调。", "'Điềm Mật Mật' lời đơn giản lặp lại, cực kỳ phù hợp HSK 1–2 luyện phát âm và thanh điệu."),
        ("关键词：甜蜜、微笑、花儿、梦里、见过、春风。", "Từ khóa: ngọt ngào, nụ cười, bông hoa, trong mơ, từng gặp, gió xuân."),
    ]),
    ("我只在乎你 (Em Chỉ Quan Tâm Anh)", "邓丽君", "邓丽君 我只在乎你 歌词", [
        ("《我只在乎你》曲调温暖舒缓，词汇贴近日常表达。", "'Em Chỉ Quan Tâm Anh' giai điệu ấm áp chậm rãi, từ vựng gần gũi đời sống."),
        ("关键词：在乎、时光、遇见、珍惜、依靠、感动。", "Từ khóa: quan tâm, thời gian, gặp gỡ, trân trọng, nương tựa, cảm động."),
    ]),
    ("后来 (Sau Này)", "刘若英 (Lưu Nhược Anh)", "刘若英 后来 Official MV", [
        ("《后来》叙事清晰，充满青春成长后的感悟。", "'Sau Này' kể chuyện mạch lạc, đong đầy chiêm nghiệm sau khi trưởng thành."),
        ("关键词：后来、学会、珍惜、栀子花、青春、遗憾。", "Từ khóa: sau này, học được, trân trọng, hoa dành dành, thanh xuân, nuối tiếc."),
    ]),
    ("童话 (Đồng Thoại)", "光良 (Quang Lương)", "光良 童话 Official MV", [
        ("《童话》是华语金曲中最容易跟唱的抒情歌曲之一。", "'Đồng Thoại' là một trong những bản tình ca Hoa ngữ dễ hát theo nhất."),
        ("关键词：童话、天使、幸福、相信、结局、守护。", "Từ khóa: cổ tích, thiên thần, hạnh phúc, tin tưởng, kết cục, bảo vệ."),
    ]),
    ("勇气 (Dũng Khí)", "梁静茹 (Lương Tịnh Như)", "梁静茹 勇气 Official MV", [
        ("《勇气》鼓励人们勇敢去爱与面对生活。", "'Dũng Khí' khích lệ mọi người can đảm yêu thương và đối diện cuộc sống."),
        ("关键词：勇气、相信、决定、害怕、勇敢、未来。", "Từ khóa: dũng khí, tin tưởng, quyết định, sợ hãi, dũng cảm, tương lai."),
    ]),
    ("可惜不是你 (Đáng Tiếc Không Phải Anh)", "梁静茹", "梁静茹 可惜不是你 MV", [
        ("《可惜不是你》旋律优美，情感细腻。", "'Đáng Tiếc Không Phải Anh' giai điệu đẹp, giàu cảm xúc tinh tế."),
        ("关键词：可惜、陪伴、感谢、经历、成长、回忆。", "Từ khóa: đáng tiếc, đồng hành, cảm ơn, trải nghiệm, trưởng thành, ký ức."),
    ]),
    ("江南 (Giang Nam)", "林俊杰 (Lâm Tuấn Kiệt)", "林俊杰 江南 Official MV", [
        ("《江南》融合中国风与现代流行音乐。", "'Giang Nam' kết hợp phong cách Trung Hoa cổ điển và nhạc pop hiện đại."),
        ("关键词：江南、细雨、古镇、圈圈、时光、思念。", "Từ khóa: Giang Nam, mưa phùn, cổ trấn, vòng tròn, thời gian, nỗi nhớ."),
    ]),
    ("修炼爱情 (Tu Luyện Tình Yêu)", "林俊杰", "林俊杰 修炼爱情 Official MV", [
        ("《修炼爱情》探讨成长过程中的爱与释怀。", "'Tu Luyện Tình Yêu' chiêm nghiệm về tình yêu và sự buông bỏ khi trưởng thành."),
        ("关键词：修炼、爱情、回忆、勇敢、微笑、忘记。", "Từ khóa: tu luyện, tình yêu, ký ức, dũng cảm, mỉm cười, quên đi."),
    ]),
    ("不为谁而作的歌 (Bài Hát Không Viết Cho Ai)", "林俊杰", "林俊杰 不为谁而作的歌 Official MV", [
        ("《不为谁而作的歌》致敬生活中给予力量的人。", "'Bài Hát Không Viết Cho Ai' tri ân những người tiếp thêm sức mạnh trong đời."),
        ("关键词：感谢、力量、梦想、黑夜、黎明、温暖。", "Từ khóa: cảm ơn, sức mạnh, ước mơ, màn đêm, bình minh, ấm áp."),
    ]),
    ("年少有为 (Tuổi Trẻ Tài Cao)", "李荣浩 (Lý Vinh Hạo)", "李荣浩 年少有为 Official MV", [
        ("《年少有为》唱出成长后的反思与遗憾。", "'Tuổi Trẻ Tài Cao' hát lên nỗi suy tư và tiếc nuối khi trưởng thành."),
        ("关键词：年少、有为、珍惜、付出、青春、努力。", "Từ khóa: tuổi trẻ, thành đạt, trân trọng, cống hiến, thanh xuân, nỗ lực."),
    ]),
    ("李白 (Lý Bạch)", "李荣浩", "李荣浩 李白 Official MV", [
        ("《李白》用幽默潇洒的视角讨论现代生活节奏。", "'Lý Bạch' dùng góc nhìn phóng khoáng hài hước nói về nhịp sống hiện đại."),
        ("关键词：李白、自由、写诗、生活、世界、轻松。", "Từ khóa: Lý Bạch, tự do, làm thơ, cuộc sống, thế giới, nhẹ nhàng."),
    ]),
    ("模特 (Người Mẫu)", "李荣浩", "李荣浩 模特 Official MV", [
        ("《模特》曲风摩登都市，适合体会现代口语表达。", "'Người Mẫu' mang phong cách đô thị hiện đại, phù hợp cảm nhận khẩu ngữ mới."),
        ("关键词：模特、城市、灯光、镜头、态度、生活。", "Từ khóa: người mẫu, thành phố, ánh đèn, ống kính, thái độ, cuộc sống."),
    ]),
    ("消愁 (Giải Sầu)", "毛不易 (Mao Bất Dịch)", "毛不易 消愁 歌词", [
        ("《消愁》以八杯酒写尽人生百态，语言凝练优美。", "'Giải Sầu' mượn tám chén rượu viết nên muôn mặt nhân sinh, ngôn từ cô đọng."),
        ("关键词：朝阳、月光、故乡、远方、明天、自由。", "Từ khóa: nắng sớm, ánh trăng, cố hương, phương xa, ngày mai, tự do."),
    ]),
    ("像我这样的人 (Người Như Tôi)", "毛不易", "毛不易 像我这样的人 歌词", [
        ("《像我这样的人》质朴真诚，重复句式极利于记忆语法结构。", "'Người Như Tôi' mộc mạc chân thành, cấu trúc câu lặp lại rất dễ nhớ ngữ pháp."),
        ("关键词：优秀、平凡、聪明、迷茫、寻找、孤独。", "Từ khóa: ưu tú, bình phàm, thông minh, mơ hồ, tìm kiếm, cô đơn."),
    ]),
    ("不染 (Bất Nhiễm · OST Hương Mật)", "毛不易", "毛不易 不染 歌词", [
        ("《不染》是古装剧《香蜜沉沉烬如霜》主题曲，意境唯美。", "'Bất Nhiễm' là nhạc phim cổ trang 'Hương Mật Tựa Khói Sương'."),
        ("关键词：尘埃、流年、花开、轮回、温柔、回忆。", "Từ khóa: bụi trần, năm tháng, hoa nở, luân hồi, dịu dàng, hồi ức."),
    ]),
    ("平凡之路 (Con Đường Bình Phàm)", "朴树 (Phác Thụ)", "朴树 平凡之路 Official MV", [
        ("《平凡之路》讲述走过山海后归于平静的心境。", "'Con Đường Bình Phàm' kể tâm thế lắng đọng sau khi đi qua bao núi cao biển rộng."),
        ("关键词：平凡、山和大海、人山人海、答案、出发。", "Từ khóa: bình phàm, núi và biển, biển người, đáp án, lên đường."),
    ]),
    ("那些年 (Những Năm Tháng Ấy)", "胡夏 (Hồ Hạ)", "胡夏 那些年 Official MV", [
        ("《那些年》是校园青春电影经典主题曲。", "'Những Năm Tháng Ấy' là ca khúc chủ đề kinh điển của phim thanh xuân học đường."),
        ("关键词：那些年、大雨、青春、教室、笑容、错过。", "Từ khóa: những năm ấy, mưa lớn, thanh xuân, lớp học, nụ cười, bỏ lỡ."),
    ]),
    ("凉凉 (Lạnh Lẽo · OST Tam Sinh Tam Thế)", "杨宗纬 & 张碧晨", "杨宗纬 张碧晨 凉凉 歌词", [
        ("《凉凉》是古风男女对唱代表作，优美动听。", "'Lạnh Lẽo' là bản song ca cổ phong nam nữ tiêu biểu, giai điệu sâu lắng."),
        ("关键词：桃花、三生、岁月、花开、思念、古风。", "Từ khóa: hoa đào, ba kiếp, năm tháng, hoa nở, thương nhớ, cổ phong."),
    ]),
    ("追光者 (Người Đuổi Theo Ánh Sáng)", "岑宁儿 (Sầm Ninh Nhi)", "岑宁儿 追光者 歌词", [
        ("《追光者》语速柔和，用词浅显温暖，极适合学习者跟唱。", "'Người Đuổi Theo Ánh Sáng' nhịp nhẹ nhàng, từ vựng dễ hiểu ấm áp, rất hợp luyện hát."),
        ("关键词：追光、烟火、影子、勇敢、靠近、温柔。", "Từ khóa: đuổi theo ánh sáng, pháo hoa, cái bóng, dũng cảm, lại gần, dịu dàng."),
    ]),
    ("说散就散 (Nói Tan Là Tan)", "袁娅维 / JC", "说散就散 歌词 MV", [
        ("《说散就散》表达洒脱放手的态度。", "'Nói Tan Là Tan' thể hiện thái độ dứt khoát buông tay."),
        ("关键词：洒脱、成长、过程、回忆、勇敢、释怀。", "Từ khóa: phóng khoáng, trưởng thành, quá trình, ký ức, dũng cảm, thanh thản."),
    ]),
    ("往后余生 (Quãng Đời Còn Lại)", "马良 (Mã Lương)", "马良 往后余生 歌词", [
        ("《往后余生》句子短小对称，非常适合记住四季与生活词汇。", "'Quãng Đời Còn Lại' câu ngắn đối xứng, rất dễ nhớ từ vựng bốn mùa và đời sống."),
        ("关键词：余生、风雪、平淡、清贫、荣华、目光。", "Từ khóa: quãng đời còn lại, gió tuyết, bình dị, thanh bần, vinh hoa, ánh nhìn."),
    ]),
    ("慢慢喜欢你 (Chầm Chậm Thích Em)", "莫文蔚 (Mạc Văn Úy)", "莫文蔚 慢慢喜欢你 Official MV", [
        ("《慢慢喜欢你》温柔叙事，包含大量日常温馨动词。", "'Chầm Chậm Thích Em' kể chuyện dịu dàng, nhiều động từ đời thường ấm áp."),
        ("关键词：慢慢、喜欢、散步、回忆、晚风、陪伴。", "Từ khóa: chậm rãi, thích, dạo bộ, hồi ức, gió đêm, đồng hành."),
    ]),
    ("漠河舞厅 (Vũ Trường Mạc Hà)", "柳爽", "柳爽 漠河舞厅 歌词", [
        ("《漠河舞厅》取材真实故事，描绘北方小城的深情思念。", "'Vũ Trường Mạc Hà' lấy cảm hứng từ câu chuyện có thật ở thị trấn phương Bắc."),
        ("关键词：舞厅、极光、冬天、晚星、思念、音乐。", "Từ khóa: vũ trường, cực quang, mùa đông, sao hôm, nỗi nhớ, âm nhạc."),
    ]),
    ("飞鸟和蝉 (Chim Bay Và Ve Sầu)", "任然 (Nhậm Nhiên)", "任然 飞鸟和蝉 歌词", [
        ("《飞鸟和蝉》是广受欢迎的现代流行情歌，旋律流畅。", "'Chim Bay Và Ve Sầu' là bản pop hiện đại rất được yêu thích, giai điệu mượt mà."),
        ("关键词：飞鸟、夏天、天空、约定、告别、温暖。", "Từ khóa: chim bay, mùa hè, bầu trời, ước hẹn, chia tay, ấm áp."),
    ]),
    ("疑心病 (Bệnh Đa Nghi)", "任然", "任然 疑心病 歌词", [
        ("《疑心病》歌词贴近日常口语，容易理解。", "'Bệnh Đa Nghi' có lời gần khẩu ngữ hàng ngày, dễ nghe hiểu."),
        ("关键词：怀疑、安心、坦白、陪伴、信任、温柔。", "Từ khóa: nghi ngờ, yên tâm, thẳng thắn, đồng hành, tin tưởng, dịu dàng."),
    ]),
    ("空空如也 (Trống Rỗng)", "任然", "任然 空空如也 歌词", [
        ("《空空如也》曲风轻快中带着思考，适合练习成语“空空如也”。", "'Trống Rỗng' giúp nhớ nhanh thành ngữ '空空如也' (kōng kōng rú yě)."),
        ("关键词：空空如也、熟悉、陌生、离开、城市。", "Từ khóa: trống rỗng, quen thuộc, xa lạ, rời đi, thành phố."),
    ]),
    ("白月光与朱砂痣 (Ánh Trăng Trắng Và Nốt Chu Sa)", "大籽", "大籽 白月光与朱砂痣 歌词", [
        ("《白月光与朱砂痣》源自张爱玲经典意象，传唱度极高。", "'Ánh Trăng Trắng Và Nốt Chu Sa' lấy cảm hứng từ hình tượng kinh điển của Trương Ái Linh."),
        ("关键词：白月光、朱砂痣、珍惜、遗憾、温柔。", "Từ khóa: ánh trăng trắng, nốt chu sa, trân trọng, nuối tiếc, dịu dàng."),
    ]),
    ("踏山河 (Đạp Sơn Hà)", "是七叔呢", "踏山河 歌词 古风", [
        ("《踏山河》属于大气古风歌曲，词汇富有画面感。", "'Đạp Sơn Hà' thuộc dòng cổ phong hào hùng, từ ngữ giàu hình ảnh."),
        ("关键词：山河、长风、江湖、豪情、少年、天下。", "Từ khóa: sơn hà, gió lớn, giang hồ, hào khí, thiếu niên, thiên hạ."),
    ]),
    ("芒种 (Mang Chủng)", "音阙诗听 / 赵方婧", "音阙诗听 芒种 歌词", [
        ("《芒种》以中国二十四节气为灵感，结合戏腔与电子节拍。", "'Mang Chủng' lấy cảm hứng từ 24 tiết khí Trung Hoa, kết hợp hí kịch và nhịp điện tử."),
        ("关键词：芒种、节气、思念、古风、稻田、收获。", "Từ khóa: Mang Chủng, tiết khí, nỗi nhớ, cổ phong, đồng lúa, thu hoạch."),
    ]),
    ("赤伶 (Xích Linh)", "HITA", "赤伶 HITA 歌词 戏腔", [
        ("《赤伶》融合传统戏曲唱腔与历史家国情怀。", "'Xích Linh' hòa quyện làn điệu hí kịch cổ truyền với tinh thần sử thi."),
        ("关键词：戏台、水袖、山河、家国、历史、古风。", "Từ khóa: sân khấu tuồng, tay áo lụa, sơn hà, gia quốc, lịch sử, cổ phong."),
    ]),
    ("少年 (Thiếu Niên)", "梦然", "梦然 少年 Official MV", [
        ("《少年》充满正能量，传递“不忘初心”的信念。", "'Thiếu Niên' tràn đầy năng lượng tích cực, truyền tải tinh thần giữ trọn sơ tâm."),
        ("关键词：少年、初心、梦想、前方、坚持、勇敢。", "Từ khóa: thiếu niên, sơ tâm, ước mơ, phía trước, kiên trì, dũng cảm."),
    ]),
    ("星辰大海 (Tinh Thần Đại Hải)", "黄霄雲", "黄霄雲 星辰大海 歌词", [
        ("《星辰大海》表达奔赴梦想与未来的热情。", "'Tinh Thần Đại Hải' thể hiện nhiệt huyết hướng tới ước mơ và tương lai."),
        ("关键词：星辰、大海、奔赴、光芒、梦想、方向。", "Từ khóa: tinh tú, đại dương, tiến tới, ánh sáng, ước mơ, phương hướng."),
    ]),
    ("热爱105°C的你 (Yêu Em 105 Độ C)", "阿肆 (A Tứ)", "阿肆 热爱105°C的你 歌词", [
        ("《热爱105°C的你》节奏欢快阳光，发音清楚易懂。", "'Yêu Em 105 Độ C' nhịp điệu tươi vui rạng rỡ, phát âm rõ dễ nghe."),
        ("关键词：热爱、阳光、微笑、自信、勇敢、清爽。", "Từ khóa: yêu thích, ánh nắng, nụ cười, tự tin, dũng cảm, tươi mát."),
    ]),
    ("有点甜 (Có Chút Ngọt Ngào)", "汪苏泷 & BY2", "汪苏泷 BY2 有点甜 Official MV", [
        ("《有点甜》是经典的男女青春对唱情歌。", "'Có Chút Ngọt Ngào' là ca khúc song ca nam nữ thanh xuân kinh điển."),
        ("关键词：甜蜜、微笑、心动、晴天、浪漫、每天。", "Từ khóa: ngọt ngào, nụ cười, rung động, ngày nắng, lãng mạn, mỗi ngày."),
    ]),
    ("年轮 (Vòng Năm · OST Hoa Thiên Cốt)", "张碧晨", "张碧晨 年轮 歌词", [
        ("《年轮》以树木年轮比喻岁月的印记。", "'Vòng Năm' ví dấu ấn năm tháng như vòng gỗ thân cây."),
        ("关键词：年轮、岁月、荒凉、回忆、成长、守候。", "Từ khóa: vòng năm, năm tháng, hoang vắng, hồi ức, trưởng thành, chờ đợi."),
    ]),
    ("知否知否 (Biết Chăng Biết Chăng · OST Minh Lan Truyện)", "胡夏 & 郁可唯", "胡夏 郁可唯 知否知否 歌词", [
        ("《知否知否》化用宋代女词人李清照《如梦令》名句。", "'Biết Chăng Biết Chăng' mượn tứ từ bài từ 'Như Mộng Lệnh' của Lý Thanh Chiếu (đời Tống)."),
        ("关键词：昨夜、雨疏风骤、海棠、绿肥红瘦、岁月。", "Từ khóa: đêm qua, mưa thưa gió mạnh, hoa hải đường, lá xanh hoa gầy, năm tháng."),
    ]),
    ("错位时空 (Thời Không Sai Lệch)", "艾辰", "艾辰 错位时空 歌词", [
        ("《错位时空》旋律朗朗上口，传唱度极高。", "'Thời Không Sai Lệch' giai điệu bắt tai, rất phổ biến."),
        ("关键词：时空、晚风、星空、遗憾、相遇、回忆。", "Từ khóa: thời không, gió chiều, trời sao, nuối tiếc, tương ngộ, ký ức."),
    ]),
    ("你的答案 (Đáp Án Của Bạn)", "阿冗", "阿冗 你的答案 歌词", [
        ("《你的答案》鼓励人们勇敢走出低谷，寻找方向。", "'Đáp Án Của Bạn' khích lệ vượt qua khó khăn và tìm thấy hướng đi."),
        ("关键词：答案、黎明、勇敢、风浪、坚持、希望。", "Từ khóa: đáp án, bình minh, dũng cảm, sóng gió, kiên trì, hy vọng."),
    ]),
    ("海底 (Đáy Biển)", "一支榴莲 / 凤凰传奇", "海底 歌词 MV", [
        ("《海底》用温柔的旋律抚慰情绪，传递希望与陪伴。", "'Đáy Biển' mang giai điệu dịu êm xoa dịu cảm xúc và lan tỏa hy vọng."),
        ("关键词：海底、海浪、阳光、温柔、春天、希望。", "Từ khóa: đáy biển, sóng biển, ánh nắng, dịu dàng, mùa xuân, hy vọng."),
    ]),
    ("世间美好与你环环相扣 (Mọi Điều Tốt Đẹp Đều Gắn Kết Với Bạn)", "柏松", "柏松 世间美好与你环环相扣 歌词", [
        ("《世间美好与你环环相扣》温暖治愈，词汇充满善意。", "'Mọi Điều Tốt Đẹp Đều Gắn Kết Với Bạn' ấm áp chữa lành, từ ngữ giàu thiện ý."),
        ("关键词：美好、环环相扣、清风、微笑、希望、温暖。", "Từ khóa: tốt đẹp, gắn kết chặt chẽ, gió mát, nụ cười, hy vọng, ấm áp."),
    ]),
    ("夜空中最亮的星 (Ngôi Sao Sáng Nhất Bầu Trời Đêm)", "逃跑计划 (Escape Plan)", "逃跑计划 夜空中最亮的星 Official MV", [
        ("《夜空中最亮的星》是励志摇滚经典，句式工整易学。", "'Ngôi Sao Sáng Nhất Bầu Trời Đêm' là bản rock truyền cảm hứng kinh điển, câu cú cân đối dễ học."),
        ("关键词：夜空、星星、照亮、前行、迷茫、祈祷。", "Từ khóa: trời đêm, ngôi sao, chiếu sáng, tiến bước, lạc lối, cầu nguyện."),
    ]),
    ("红豆 (Đậu Đỏ)", "王菲 (Vương Phi)", "王菲 红豆 MV", [
        ("《红豆》曲调温柔优雅，是经典华语慢歌教材。", "'Đậu Đỏ' giai điệu dịu dàng thanh nhã, là bài hát chậm kinh điển luyện tiếng Trung."),
        ("关键词：红豆、风景、看透、相思、陪伴、细水长流。", "Từ khóa: đậu đỏ, phong cảnh, thấu hiểu, tương tư, đồng hành, bền lâu."),
    ]),
    ("匆匆那年 (Năm Tháng Vội Vã)", "王菲", "王菲 匆匆那年 Official MV", [
        ("《匆匆那年》记录校园时光的纯真与成长。", "'Năm Tháng Vội Vã' lưu giữ nét ngây thơ và trưởng thành thời học sinh."),
        ("关键词：匆匆、那年、诺言、青春、回忆、成长。", "Từ khóa: vội vã, năm ấy, lời hứa, thanh xuân, ký ức, trưởng thành."),
    ]),
    ("成都 (Thành Đô)", "赵雷 (Triệu Lôi)", "赵雷 成都 歌词", [
        ("《成都》描绘成都街头慢生活，很有城市文化特色。", "'Thành Đô' khắc họa nhịp sống chậm trên phố phường Thành Đô, đậm nét văn hóa địa phương."),
        ("关键词：成都、街头、小酒馆、细雨、玉林路、告别。", "Từ khóa: Thành Đô, đầu phố, quán rượu nhỏ, mưa phùn, đường Ngọc Lâm, tạm biệt."),
    ]),
    ("水星记 (Thủy Tinh Ký)", "郭顶 (Quách Đỉnh)", "郭顶 水星记 Official MV", [
        ("《水星记》以行星轨道比喻距离与守护，诗意十足。", "'Thủy Tinh Ký' mượn quỹ đạo hành tinh ví von khoảng cách và sự dõi theo đầy chất thơ."),
        ("关键词：水星、轨道、距离、围绕、拥抱、宇宙。", "Từ khóa: sao Thủy, quỹ đạo, khoảng cách, xoay quanh, ôm ấp, vũ trụ."),
    ]),
    ("我怀念的 (Điều Em Hoài Niệm)", "孙燕姿 (Tôn Yến Tư)", "孙燕姿 我怀念的 Official MV", [
        ("《我怀念的》情感细腻真挚，句型“我怀念的是……”很实用。", "'Điều Em Hoài Niệm' giàu cảm xúc, mẫu câu '我怀念的是…' rất thực tế trong giao tiếp."),
        ("关键词：怀念、争吵、自由、温暖、勇敢、告别。", "Từ khóa: hoài niệm, cãi vã, tự do, ấm áp, dũng cảm, tạm biệt."),
    ]),
    ("学猫叫 (Học Mèo Kêu)", "小潘潘 & 小峰峰", "学猫叫 官方MV", [
        ("《学猫叫》轻快可爱，生词少，适合零基础熟悉中文语调。", "'Học Mèo Kêu' vui tươi dễ thương, ít từ mới, hợp người mới làm quen ngữ điệu."),
        ("关键词：一起、撒娇、心跳、开心、每天、可爱。", "Từ khóa: cùng nhau, làm nũng, nhịp tim, vui vẻ, mỗi ngày, dễ thương."),
    ]),
]


# ---------- 3. SHORT FILMS & REAL MANDARIN DIALOGUE QUERIES (Official YouTube Embed) ----------
SHORT_FILM_QUERIES: list[tuple[str, str, str]] = [
    # (topic, label_vi_prefix, youtube_search_query)
    ("Phim ngắn", "Phim ngắn gia đình", "感人 亲情 微电影 中文 完整版"),
    ("Phim ngắn", "Phim ngắn cảm động", "新年 回家 微电影 感人 中文"),
    ("Phim ngắn", "Phim ngắn thanh xuân", "校园 青春 微电影 中文 短片"),
    ("Phim ngắn", "Phim ngắn đời sống", "温暖 治愈 微电影 中文 短片"),
    ("Phim ngắn", "Phim ngắn công sở", "职场 励志 微电影 中文 短片"),
    ("Phim ngắn", "Phim ngắn hài đời thường", "搞笑 生活 短片 中文 情景剧"),
    ("Phim ngắn", "Phim ngắn hoạt hình TQ", "中国 动画短片 国产 感人"),
    ("Phim ngắn", "Phim ngắn tình bạn", "友情 成长 微电影 中文"),
    ("Phim ngắn", "Phim ngắn ẩm thực", "中国 美食 故事 短片 纪录"),
    ("Phim ngắn", "Phim ngắn học tiếng Trung", "Chinese short film Mandarin subtitles"),
    ("Hội thoại thực tế", "Phỏng vấn đường phố TQ", "中国 街头采访 普通话 中文字幕"),
    ("Hội thoại thực tế", "Hội thoại đời sống HSK", "Slow Chinese story Mandarin comprehensible input"),
    ("Hội thoại thực tế", "Vlog du lịch Trung Quốc", "北京 上海 旅游 Vlog 中文 字幕"),
    ("Hội thoại thực tế", "Truyện ngắn tiếng Trung", "中文 故事 听力 练习 字幕"),
]


# ---------- 4. VERIFIED WIKIMEDIA COMMONS OPEN-LICENSED MANDARIN VIDEOS (CC BY / CC BY-SA, NO ND!) ----------
COMMONS_OPEN_VIDEOS: list[dict[str, str]] = [
    {
        "file_title": "File:20200303 - SFGovTV - SFDPH WASH HANDS MANDARIN.webm",
        "title": "Hướng dẫn rửa tay đúng cách bằng tiếng Phổ thông (SFGovTV)",
        "topic": "Hội thoại thực tế",
        "content_type": "video",
    },
    {
        "file_title": "File:Chinese New Year greetings in Mandarin and Amdo Tibetan by Ding Zhen.webm",
        "title": "Lời chúc Tết Nguyên Đán bằng tiếng Phổ thông (Tứ Xuyên)",
        "topic": "Hội thoại thực tế",
        "content_type": "video",
    },
    {
        "file_title": "File:Kazakhstan students made mooncakes in Nanjing, China.webm",
        "title": "Phim ngắn: Du học sinh làm bánh Trung Thu tại Nam Kinh",
        "topic": "Phim ngắn",
        "content_type": "video",
    },
    {
        "file_title": "File:Mongol shepherd in Xinjiang.webm",
        "title": "Phim tài liệu ngắn: Người chăn cừu ở Tân Cương",
        "topic": "Phim ngắn",
        "content_type": "video",
    },
    {
        "file_title": "File:Narantsetseg designs folk costume for Mongols in Gansu, China.webm",
        "title": "Phim tài liệu ngắn: Thiết kế trang phục truyền thống ở Cam Túc",
        "topic": "Phim ngắn",
        "content_type": "video",
    },
    {
        "file_title": "File:WIKITONGUES- Tao speaking Yunnan Mandarin with Thai and Taiwanese accent.webm",
        "title": "Trò chuyện tiếng Phổ thông tự nhiên (Wikitongues · Vân Nam)",
        "topic": "Hội thoại thực tế",
        "content_type": "video",
    },
]


def _commons_file_info(file_title: str) -> Optional[dict[str, Any]]:
    params = urllib.parse.urlencode({
        "action": "query",
        "titles": file_title,
        "prop": "imageinfo",
        "iiprop": "url|size|mime|extmetadata",
        "iiurlwidth": "640",
        "format": "json",
    })
    url = f"https://commons.wikimedia.org/w/api.php?{params}"
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA_BOT), timeout=20) as r:
        data = json.loads(r.read())
    pages = (data.get("query") or {}).get("pages") or {}
    for p in pages.values():
        ii = (p.get("imageinfo") or [{}])[0]
        if not ii.get("url"):
            continue
        meta = ii.get("extmetadata") or {}
        lic = (meta.get("LicenseShortName") or {}).get("value", "")
        artist_html = (meta.get("Artist") or {}).get("value", "")
        artist = re.sub(r"<[^>]+>", "", artist_html).strip() or "Wikimedia Commons Contributor"
        if not lic or "nd" in lic.lower() or "nc" in lic.lower():
            return None
        lic_low = lic.lower()
        if "cc0" in lic_low:
            stype = "cc0"
        elif "by-sa" in lic_low:
            stype = "cc-by-sa"
        elif "by" in lic_low:
            stype = "cc-by"
        elif "public domain" in lic_low or "pd" in lic_low:
            stype = "public_domain"
        else:
            return None
        return {
            "url": ii["url"],
            "thumburl": ii.get("thumburl") or "",
            "license": lic,
            "source_type": stype,
            "author": artist[:120],
            "commons_url": "https://commons.wikimedia.org/wiki/" + urllib.parse.quote(file_title.replace(" ", "_")),
            "size": ii.get("size", 0),
        }
    return None


def _finalize_doc(
    store: MediaStore,
    pinyin_engine: PinyinEngine,
    doc: SubtitleDoc,
) -> None:
    flat = []
    idx = 0
    for si, seg in enumerate(doc.segments):
        seg.id = si
        for w in seg.words:
            w.index = idx
            w.segment_id = si
            w.sentence_zh = seg.zh
            w.sentence_vi = seg.vi
            flat.append(w)
            idx += 1
    doc.words = flat
    conf_stats = flag_low_confidence(doc.segments)
    doc.stats = {
        **(doc.stats or {}),
        **conf_stats,
        "pinyin_engine": pinyin_engine.backend_name,
        "hsk_estimate": _estimate_hsk_level(flat),
    }
    store.save_doc(doc, save_auto_baseline=True)


def seed_all(*, process_commons: bool = True, target_short_films: int = 40) -> dict[str, int]:
    store = MediaStore(REPO_ROOT / "media_store", static_mirror_dir=REPO_ROOT / "data" / "media")
    dictionary = UnifiedDictionary(REPO_ROOT)
    dictionary.load()
    pinyin_engine = PinyinEngine(REPO_ROOT / "server" / "models_cache")
    pinyin_engine.ensure_g2pw()
    translator = ContextTranslator()

    used_yt_ids: set[str] = set()
    # Collect already-seeded YouTube IDs so re-running is idempotent
    for existing in store.list_docs():
        eid = (existing.get("source") or {}).get("embed_id")
        if eid:
            used_yt_ids.add(eid)

    counts = {"pd_songs": 0, "cpop_songs": 0, "short_films": 0, "commons_cc": 0}
    now = utc_now()

    # 1. Seed Public Domain Chinese Folk Songs & Tang/Song Poetry (full legal 3-line subtitles!)
    logger.info("=== 1. Seeding %d Public Domain songs/poems ===", len(PUBLIC_DOMAIN_SONGS))
    for item in PUBLIC_DOMAIN_SONGS:
        cid = _slug_id("pd_song", item["title"])
        if store.load_doc(cid):
            counts["pd_songs"] += 1
            continue
        meta = _find_first_verified_yt(item["query"], used_yt_ids)
        if not meta:
            logger.warning("No verified YouTube embed found for PD song: %s", item["title"])
            continue
        used_yt_ids.add(meta["embed_id"])
        rows = [{"start": s, "end": e, "zh": z, "vi": v} for (s, e, z, v) in item["lines"]]
        segs, flat, _ = build_segments_from_timed_rows(rows, pinyin_engine=pinyin_engine, dictionary=dictionary)
        src = SourceInfo(
            source_type="official_embed",
            source_name=f"YouTube · {meta['author_name']} (Lời: Public Domain)",
            author=item["artist"],
            license="YouTube Official IFrame Embed · Lời bài hát/thơ thuộc Public Domain",
            source_url=meta["watch_url"],
            embed_platform="youtube",
            embed_id=meta["embed_id"],
            thumbnail_url=meta["thumbnail_url"],
        )
        doc = SubtitleDoc(
            content_id=cid,
            title=item["title"],
            content_type="song",
            topic=item["topic"],
            artist=item["artist"],
            status="published",
            source=src,
            media_url="",
            duration=segs[-1].end if segs else 0.0,
            asr_engine="public_domain_lyrics",
            translation_engine="nihao-authored",
            subtitle_mode="full",
            created_at=now,
            updated_at=now,
            segments=segs,
            words=flat,
        )
        _finalize_doc(store, pinyin_engine, doc)
        counts["pd_songs"] += 1

    # 2. Seed 65+ C-Pop Songs in parallel discovery + sequential enrichment
    logger.info("=== 2. Discovering & verifying %d C-Pop official YouTube embeds ===", len(CPOP_SONGS))
    pending_cpop = []
    for title, artist, query, study_lines in CPOP_SONGS:
        cid = _slug_id("song", title)
        if store.load_doc(cid):
            counts["cpop_songs"] += 1
        else:
            pending_cpop.append((cid, title, artist, query, study_lines))

    def _resolve_song(entry):
        cid, title, artist, query, study_lines = entry
        cands = _discover_yt_candidates(query, max_ids=6)
        for vid in cands:
            meta = _verify_oembed(vid)
            if meta:
                return (cid, title, artist, study_lines, meta)
        return None

    with ThreadPoolExecutor(max_workers=8) as ex:
        futs = [ex.submit(_resolve_song, e) for e in pending_cpop]
        for fut in as_completed(futs):
            res = fut.result()
            if not res:
                continue
            cid, title, artist, study_lines, meta = res
            if meta["embed_id"] in used_yt_ids:
                continue
            used_yt_ids.add(meta["embed_id"])
            rows = []
            cursor = 1.0
            for zh, vi in study_lines:
                dur = round(max(4.0, len(zh) * 0.25), 2)
                rows.append({"start": cursor, "end": round(cursor + dur, 2), "zh": zh, "vi": vi})
                cursor = round(cursor + dur + 0.5, 2)
            segs, flat, _ = build_segments_from_timed_rows(rows, pinyin_engine=pinyin_engine, dictionary=dictionary)
            src = SourceInfo(
                source_type="official_embed",
                source_name=f"YouTube · {meta['author_name']}",
                author=artist,
                license="Nhúng trình phát chính thức YouTube",
                source_url=meta["watch_url"],
                embed_platform="youtube",
                embed_id=meta["embed_id"],
                thumbnail_url=meta["thumbnail_url"],
            )
            doc = SubtitleDoc(
                content_id=cid,
                title=title,
                content_type="song",
                topic="Nhạc Hoa",
                artist=artist,
                status="published",
                source=src,
                media_url="",
                duration=240.0,
                asr_engine="embed:youtube",
                translation_engine="nihao-study-starter",
                subtitle_mode="study_starter",
                created_at=now,
                updated_at=now,
                segments=segs,
                words=flat,
            )
            _finalize_doc(store, pinyin_engine, doc)
            counts["cpop_songs"] += 1

    logger.info("Seeded C-Pop songs total: %d", counts["cpop_songs"])

    # 3. Discover & verify ~40 Chinese Short Films & Mandarin Dialogues via official YouTube oEmbed
    logger.info("=== 3. Discovering & verifying ~%d Chinese short films & dialogue embeds ===", target_short_films)
    existing_sf = sum(
        1 for it in store.list_docs() if (it.get("content_id") or "").startswith("film_")
    )
    counts["short_films"] = existing_sf

    if counts["short_films"] < target_short_films:
        candidate_pool: list[tuple[str, str, str]] = []
        with ThreadPoolExecutor(max_workers=6) as ex:
            fut_map = {ex.submit(_discover_yt_candidates, q, 10): (topic, label) for (topic, label, q) in SHORT_FILM_QUERIES}
            for fut in as_completed(fut_map):
                topic, label = fut_map[fut]
                for vid in fut.result():
                    if vid not in used_yt_ids:
                        candidate_pool.append((vid, topic, label))

        # Deduplicate candidate_pool by vid
        dedup_pool: list[tuple[str, str, str]] = []
        seen_c = set()
        for vid, topic, label in candidate_pool:
            if vid not in seen_c and vid not in used_yt_ids:
                seen_c.add(vid)
                dedup_pool.append((vid, topic, label))

        with ThreadPoolExecutor(max_workers=10) as ex:
            futs = {ex.submit(_verify_oembed, vid): (vid, topic, label) for (vid, topic, label) in dedup_pool[:90]}
            for fut in as_completed(futs):
                if counts["short_films"] >= target_short_films:
                    break
                meta = fut.result()
                if not meta:
                    continue
                vid, topic, label = futs[fut]
                if vid in used_yt_ids:
                    continue
                yt_title = (meta["oembed_title"] or "").strip()
                if not yt_title or len(yt_title) < 4:
                    continue
                # Keep titles relevant to Chinese / Mandarin learning
                if not (re.search(r"[\u3400-\u9fff]", yt_title) or re.search(r"(?i)chinese|mandarin|hsk|china", yt_title)):
                    continue
                used_yt_ids.add(vid)
                cid = _slug_id("film", vid)
                starter_rows = [
                    {
                        "start": 1.0,
                        "end": 6.0,
                        "zh": "欢迎观看中文短片，先听原声再跟读。",
                        "vi": "Chào mừng bạn xem phim ngắn tiếng Trung, hãy nghe âm thanh gốc rồi đọc theo.",
                    },
                    {
                        "start": 6.5,
                        "end": 12.5,
                        "zh": "你可以调节播放速度，也可以反复练习难听懂的句子。",
                        "vi": "Bạn có thể chỉnh tốc độ phát hoặc lặp lại đoạn A–B cho những câu khó nghe.",
                    },
                    {
                        "start": 13.0,
                        "end": 19.0,
                        "zh": "一边看画面一边听语气，能更快掌握日常口语表达。",
                        "vi": "Vừa xem hình ảnh vừa lắng nghe ngữ điệu sẽ giúp bạn nắm nhanh cách nói tự nhiên hàng ngày.",
                    },
                ]
                segs, flat, _ = build_segments_from_timed_rows(starter_rows, pinyin_engine=pinyin_engine, dictionary=dictionary)
                src = SourceInfo(
                    source_type="official_embed",
                    source_name=f"YouTube · {meta['author_name']}",
                    author=meta["author_name"] or label,
                    license="Nhúng trình phát chính thức YouTube",
                    source_url=meta["watch_url"],
                    embed_platform="youtube",
                    embed_id=vid,
                    thumbnail_url=meta["thumbnail_url"],
                )
                doc = SubtitleDoc(
                    content_id=cid,
                    title=yt_title,
                    content_type="video",
                    topic=topic,
                    artist=meta["author_name"] or label,
                    status="published",
                    source=src,
                    media_url="",
                    duration=300.0,
                    asr_engine="embed:youtube",
                    translation_engine="nihao-study-starter",
                    subtitle_mode="study_starter",
                    created_at=now,
                    updated_at=now,
                    segments=segs,
                    words=flat,
                )
                _finalize_doc(store, pinyin_engine, doc)
                counts["short_films"] += 1

    logger.info("Seeded short films & dialogues total: %d", counts["short_films"])

    # 4. Download & auto-process verified Wikimedia Commons CC BY / CC BY-SA Mandarin videos locally
    if process_commons:
        logger.info("=== 4. Downloading & auto-processing %d Wikimedia Commons CC/PD videos ===", len(COMMONS_OPEN_VIDEOS))
        asr_mgr = ASREngineManager(REPO_ROOT / "server" / "models_cache", default_engine="funasr-paraformer")
        proc = SubtitleProcessor(dictionary, asr_mgr, pinyin_engine, translator)
        for item in COMMONS_OPEN_VIDEOS:
            cid = _slug_id("cc", item["file_title"])
            if store.load_doc(cid):
                counts["commons_cc"] += 1
                continue
            try:
                info = _commons_file_info(item["file_title"])
                if not info:
                    logger.warning("Skipping %s (license did not pass strict CC0/CC BY/CC BY-SA/PD check)", item["file_title"])
                    continue
                cdir = store.content_dir(cid)
                cdir.mkdir(parents=True, exist_ok=True)
                ext = Path(urllib.parse.urlparse(info["url"]).path).suffix.lower() or ".webm"
                media_path = cdir / f"media{ext}"
                if not media_path.exists():
                    logger.info("Downloading open-licensed Commons video (%s, %.1f MB): %s", info["license"], info["size"]/1e6, item["file_title"])
                    with urllib.request.urlopen(urllib.request.Request(info["url"], headers=UA_BOT), timeout=90) as resp, media_path.open("wb") as out:
                        while True:
                            chunk = resp.read(1024 * 512)
                            if not chunk:
                                break
                            out.write(chunk)
                src = SourceInfo(
                    source_type=info["source_type"],
                    source_name=f"Wikimedia Commons ({item['file_title']})",
                    author=info["author"],
                    license=info["license"],
                    source_url=info["commons_url"],
                    public_thumbnail_url=info.get("thumburl") or "",
                )
                doc = proc.process_video(
                    content_id=cid,
                    title=item["title"],
                    media_path=media_path,
                    work_dir=cdir,
                    source=src,
                    media_url=f"/media-files/{cid}/media{ext}",
                    content_type=item["content_type"],  # type: ignore[arg-type]
                    asr_engine="funasr-paraformer",
                    translation_cfg=TranslationConfig(mode="opus"),
                )
                doc.public_media_url = info["url"]
                doc.topic = item["topic"]
                doc.artist = info["author"]
                doc.status = "published"
                doc.subtitle_mode = "full"
                store.save_doc(doc, save_auto_baseline=True)
                counts["commons_cc"] += 1
                logger.info("Processed CC video %s: %d segments, %d words", cid, len(doc.segments), len(doc.words))
            except Exception as exc:
                logger.warning("Failed processing Commons video %s: %s", item["file_title"], exc)

    # Also ensure our existing Step 1 sample video has topic/mode populated
    for existing in store.list_docs():
        cid = existing["content_id"]
        if cid.startswith("vid_"):
            d = store.load_doc(cid)
            if d and not d.topic:
                d.topic = "Hội thoại thực tế"
                d.subtitle_mode = "full"
                store.save_doc(d)

    total_pub = store.export_static_catalog()
    counts["total_published"] = total_pub
    logger.info("DONE! Total published videos mirrored to data/media/catalog.json: %d | breakdown=%s", total_pub, counts)
    return counts


if __name__ == "__main__":
    skip_cc = "--no-commons" in sys.argv
    res = seed_all(process_commons=not skip_cc, target_short_films=42)
    print(json.dumps(res, ensure_ascii=False, indent=2))
