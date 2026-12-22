"""Chinese word segmentation (jieba), phrase-level Pinyin (pypinyin + g2pW), and Mandarin tone sandhi.

Handles:
  1. Word segmentation via jieba (MIT)
  2. Context-aware polyphone disambiguation via g2pW (Apache-2.0) + pypinyin-g2pw (MIT), with pypinyin (MIT) fallback
  3. Mandarin tone sandhi rules:
     - 不 (bù -> bú before tone 4)
     - 一 (yī -> yí before tone 4 or neutral 个; yì before tone 1/2/3; neutral yi in V一V; keeps yī in ordinals/counting)
     - Consecutive 3rd tones (3+3 -> 2+3; 3+3+3 respecting jieba word boundaries: 2+1 -> 2-2-3, 1+2 -> 3-2-3)
"""
from __future__ import annotations

import logging
import os
import re
import threading
import urllib.request
import zipfile
from pathlib import Path
from typing import Any, Optional

import jieba
from pypinyin import Style, lazy_pinyin

from server.models import CharPinyin

logger = logging.getLogger(__name__)

_HAN_RE = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]")
_PUNCT_RE = re.compile(r"^[\s，。！？、；：“”‘’（）《》【】…—,.!?;:\"'()\-·~`]+$")

# g2pW học từ dữ liệu Đài Loan nên hay cho cách đọc Đài Loan (和 hàn, 期 qí, 垃圾 lèsè…): đổi về cách đọc phổ thông đại lục.
TW_TO_MAINLAND = {
    ("和", "hàn"): "hé", ("期", "qí"): "qī", ("质", "zhí"): "zhì", ("识", "shì"): "shí", ("突", "tú"): "tū",
    ("括", "guā"): "kuò", ("暂", "zhàn"): "zàn", ("播", "bò"): "bō", ("综", "zòng"): "zōng", ("企", "qì"): "qǐ",
    ("息", "xí"): "xī", ("拥", "yǒng"): "yōng", ("微", "wéi"): "wēi", ("垃", "lè"): "lā", ("圾", "sè"): "jī",
    ("究", "jiù"): "jiū", ("携", "xī"): "xié", ("酵", "xiào"): "jiào", ("迹", "jī"): "jì", ("绩", "jī"): "jì",
    ("骤", "zòu"): "zhòu", ("蹈", "dào"): "dǎo", ("咋", "zé"): "zǎ", ("熟", "shóu"): "shú", ("会", "huǐ"): "huì",
    ("儿", "ēr"): "er", ("框", "kuāng"): "kuàng",
    ("寂", "jí"): "jì", ("撷", "jié"): "xié", ("危", "wéi"): "wēi", ("夕", "xì"): "xī", ("昔", "xí"): "xī",
    ("帆", "fán"): "fān", ("颇", "pǒ"): "pō", ("菌", "jùn"): "jūn", ("谑", "nüè"): "xuè", ("胜", "shēng"): "shèng",
    ("哟", "yāo"): "yo",
}
# Khóa là regex (lookaround không tốn ký tự): mỗi phần tử của tuple ứng với một chữ của đoạn khớp, None = giữ nguyên.
PHRASE_FIX = {
    "丽水": ("lí", None), "人为": (None, "wéi"), "踏实地": ("tā", "shi", "de"), "尽量": ("jǐn", None), "干了这么": ("gàn",),
    # 发 = tóc đọc fà (g2pW cho fā); tránh 明白发生, 带头发起
    "怒发": (None, "fà"), "(?<!明)白发": (None, "fà"), "头发(?![起布表展动生现])": (None, "fa"),
    "驾长车": (None, "cháng"), "曲项": ("qū",), "匈奴血": (None, None, "xuè"), "(?<=[整成])[日天]价": (None, "jie"),
    "将进酒": ("qiāng",), "干活": ("gàn",), "蒙古": ("měng",), "(?<![相类近酷形神])似的": ("shì", "de"),
    # thanh nhẹ bắt buộc mà g2pW hay bỏ; 大学生, 小学生 vẫn đọc shēng
    "时候": (None, "hou"), "朋友": (None, "you"), "喜欢": (None, "huan"), "衣服": (None, "fu"), "漂亮": (None, "liang"),
    "月亮": (None, "liang"), "消息": (None, "xi"), "休息": (None, "xi"), "事情": (None, "qing"), "知识": (None, "shi"),
    "收拾": (None, "shi"), "味道": (None, "dao"), "骆驼": (None, "tuo"), "活泼": (None, "po"), "[早晚]上(?!班)": (None, "shang"),
    "(?<![科大中小留])学生": (None, "sheng"),
    "那里": (None, "li"), "(?<=假期，如果你再)长": ("cháng",),
}

_TONE_CHARS = {
    "ā": ("a", 1), "á": ("a", 2), "ǎ": ("a", 3), "à": ("a", 4),
    "ē": ("e", 1), "é": ("e", 2), "ě": ("e", 3), "è": ("e", 4),
    "ī": ("i", 1), "í": ("i", 2), "ǐ": ("i", 3), "ì": ("i", 4),
    "ō": ("o", 1), "ó": ("o", 2), "ǒ": ("o", 3), "ò": ("o", 4),
    "ū": ("u", 1), "ú": ("u", 2), "ǔ": ("u", 3), "ù": ("u", 4),
    "ǖ": ("ü", 1), "ǘ": ("ü", 2), "ǚ": ("ü", 3), "ǜ": ("ü", 4),
    "ń": ("n", 2), "ň": ("n", 3), "ǹ": ("n", 4),
}

_VOWEL_TONES = {
    "a": "āáǎàa",
    "e": "ēéěèe",
    "i": "īíǐìi",
    "o": "ōóǒòo",
    "u": "ūúǔùu",
    "ü": "ǖǘǚǜü",
}

_G2PW_ZIP_URLS = [
    "https://huggingface.co/YC-Chen/g2pW/resolve/main/G2PWModel-v2-onnx.zip",
    "https://huggingface.co/L-jasmine/GPT_Sovits/resolve/main/G2PWModel_1.1.zip",
]

# Contexts where 一 stays citation tone yī (ordinals, counting, dates, fixed compounds)
_YI_KEEP_PREV = set("第初零〇一二三四五六七八九十百千万亿两几星期周唯统万")
# 百千万亿 không nằm đây: 一百/一千 đầu số đọc yì, 一万 yí; 十一万, 第一百 đã giữ yī nhờ _YI_KEEP_PREV
_YI_KEEP_NEXT = set("零〇一二三四五六七八九十号月日年楼层班组等")
# Fixed compounds where 一 keeps tone 1 (e.g. 唯一, 统一, 第一, 万一, 单一, 之一)
# Thành ngữ có 一 đứng trước chữ trong _YI_KEEP_NEXT nhưng vẫn biến điệu (一层 "tầng một" thì giữ yī)
_YI_SANDHI_WORDS = {"更上一层楼", "一年一度", "一层层"}
_YI_KEEP_WORDS = {"第一", "唯一", "统一", "万一", "单一", "之一", "专一", "初一", "十一", "二十一", "三十一", "星期一", "周一", "一月", "一号", "一九", "二零"}
# Neutral-toned classifiers/words whose underlying tone is 4 (so 一 before them becomes yí)
_UNDERLYING_TONE4_NEUTRAL = {"个"}


def strip_tone_and_detect(syllable: str) -> tuple[str, int]:
    """Return (toneless_syllable, tone_number 1..5)."""
    tone = 5
    chars = []
    for ch in syllable.lower().replace("v", "ü"):
        if ch in _TONE_CHARS:
            base, t = _TONE_CHARS[ch]
            tone = t
            chars.append(base)
        else:
            chars.append(ch)
    return "".join(chars), tone


def apply_tone_mark(base_syl: str, tone: int) -> str:
    """Apply Mandarin tone mark (1..5) to a toneless pinyin syllable."""
    s = base_syl.lower().replace("u:", "ü").replace("v", "ü")
    if tone not in (1, 2, 3, 4):
        return s
    idx = tone - 1
    if "a" in s:
        return s.replace("a", _VOWEL_TONES["a"][idx], 1)
    if "e" in s:
        return s.replace("e", _VOWEL_TONES["e"][idx], 1)
    if "ou" in s:
        return s.replace("o", _VOWEL_TONES["o"][idx], 1)
    for pos in range(len(s) - 1, -1, -1):
        if s[pos] in _VOWEL_TONES:
            return s[:pos] + _VOWEL_TONES[s[pos]][idx] + s[pos + 1 :]
    return s


def change_syllable_tone(syllable: str, new_tone: int) -> str:
    base, _ = strip_tone_and_detect(syllable)
    return apply_tone_mark(base, new_tone)


def apply_manual_pinyin_to_words(words: list[Any], manual_pinyin: str) -> str:
    """Propagate a manually edited sentence Pinyin string down into each WordToken and CharPinyin."""
    syls = [t for t in re.split(r"[\s']+", (manual_pinyin or "").strip()) if t]
    if not syls:
        return ""
    char_targets: list[tuple[Any, Any]] = []
    for w in words:
        if getattr(w, "is_punct", False):
            continue
        for c in getattr(w, "chars", []) or []:
            char_targets.append((w, c))
    if len(syls) == len(char_targets) and char_targets:
        for (_, ch_obj), syl in zip(char_targets, syls):
            norm_syl = syl.replace("v", "ü")
            _, tone = strip_tone_and_detect(norm_syl)
            ch_obj.pinyin = norm_syl
            ch_obj.tone = tone
        for w in words:
            if not getattr(w, "is_punct", False) and getattr(w, "chars", None):
                w.pinyin = " ".join(c.pinyin for c in w.chars).strip()
        return " ".join(w.pinyin for w in words if not getattr(w, "is_punct", False) and w.pinyin).strip()
    return " ".join(syls)


class PinyinEngine:
    """Phrase-aware Pinyin generator using pypinyin + g2pW ONNX + Mandarin tone sandhi."""

    def __init__(self, cache_dir: Path):
        self.cache_dir = cache_dir
        self._g2pw: Any = None
        self._g2pw_attempted = False
        self._g2pw_ready = False
        self._g2pw_error = ""
        self._lock = threading.Lock()
        self._jieba_ready = False

    def ensure_jieba(self) -> None:
        if not self._jieba_ready:
            jieba.setLogLevel(logging.WARNING)
            jieba.initialize()
            jieba.add_word("非遗", freq=100000)  # không thì 非遗传承 bị tách thành 非/遗传/承
            jieba.add_word("吹打", freq=100000)  # không thì 吹打发源 bị tách thành 吹/打发/源
            jieba.add_word("巴渝")
            self._jieba_ready = True

    def _download_g2pw_model(self, target_dir: Path) -> bool:
        target_dir.mkdir(parents=True, exist_ok=True)
        if self._find_g2pw_dir(target_dir) is not None:
            return True
        zip_path = target_dir / "G2PWModel-v2-onnx.zip"
        for url in _G2PW_ZIP_URLS:
            try:
                logger.info("Downloading g2pW ONNX model from %s ...", url)
                req = urllib.request.Request(url, headers={"User-Agent": "NihaoStudy/1.0"})
                with urllib.request.urlopen(req, timeout=180) as resp, zip_path.open("wb") as out:
                    while True:
                        chunk = resp.read(1024 * 512)
                        if not chunk:
                            break
                        out.write(chunk)
                with zipfile.ZipFile(zip_path, "r") as zf:
                    zf.extractall(target_dir)
                zip_path.unlink(missing_ok=True)
                return self._find_g2pw_dir(target_dir) is not None
            except Exception as exc:
                logger.warning("Failed downloading g2pW from %s: %s", url, exc)
                zip_path.unlink(missing_ok=True)
        return False

    def _find_g2pw_dir(self, base_dir: Path) -> Optional[Path]:
        if not base_dir.exists():
            return None
        for p in base_dir.rglob("*.onnx"):
            if p.name.lower() == "g2pw.onnx" and (p.parent / "version").exists():
                return p.parent
        return None

    def ensure_g2pw(self) -> bool:
        if self._g2pw_attempted:
            return self._g2pw_ready
        with self._lock:
            if self._g2pw_attempted:
                return self._g2pw_ready
            self._g2pw_attempted = True
            if os.environ.get("NIHAO_DISABLE_G2PW") == "1":
                self._g2pw_error = "Disabled by NIHAO_DISABLE_G2PW=1"
                return False
            try:
                from pypinyin_g2pw import G2PWPinyin  # type: ignore

                g2pw_root = self.cache_dir / "g2pw"
                model_dir = self._find_g2pw_dir(g2pw_root)
                if model_dir is None:
                    self._download_g2pw_model(g2pw_root)
                    model_dir = self._find_g2pw_dir(g2pw_root)
                if model_dir is None:
                    self._g2pw_error = "Không tải được G2PWModel-v2-onnx.zip"
                    return False

                # Ensure bert-base-chinese tokenizer is available locally or via HF Hub
                self._g2pw = G2PWPinyin(
                    model_dir=str(model_dir),
                    model_source="google-bert/bert-base-chinese",
                    v_to_u=True,
                    neutral_tone_with_five=False,
                    enable_non_tradional_chinese=True,
                )
                # Force num_workers=0 on Windows to avoid multiprocessing spawn overhead inside web worker threads
                self._g2pw._g2pw.num_workers = 0
                # Warmup verify on a polyphone sentence
                _ = self._g2pw.lazy_pinyin("我行得通", style=Style.TONE)
                self._g2pw_ready = True
                logger.info("g2pW polyphone engine initialized from %s", model_dir)
            except Exception as exc:
                self._g2pw_error = str(exc)
                self._g2pw_ready = False
                logger.warning("g2pW unavailable (%s), falling back to pypinyin phrase dict", exc)
            return self._g2pw_ready

    @property
    def backend_name(self) -> str:
        return "pypinyin+g2pW" if self._g2pw_ready else "pypinyin"

    def segment_words(self, text: str) -> list[str]:
        """Segment Chinese text into words while preserving punctuation tokens separately."""
        self.ensure_jieba()
        raw_tokens = jieba.lcut(text or "")
        out: list[str] = []
        for tok in raw_tokens:
            if not tok or tok.isspace():
                continue
            out.append(tok)
        return out

    def _raw_char_pinyins(self, sentence: str) -> list[str]:
        """Return one citation pinyin string per character in `sentence` (non-Han returns char itself)."""
        if not sentence:
            return []
        out = [TW_TO_MAINLAND.get((ch, py), py) for ch, py in zip(sentence, self._raw_char_pinyins_model(sentence))]
        for phrase, fix in PHRASE_FIX.items():
            for m in re.finditer(phrase, sentence):
                for k, py in enumerate(fix):
                    if py:
                        out[m.start() + k] = py
        return out

    def _raw_char_pinyins_model(self, sentence: str) -> list[str]:
        use_g2pw = self.ensure_g2pw()
        if use_g2pw and self._g2pw is not None:
            try:
                res = self._g2pw.lazy_pinyin(sentence, style=Style.TONE, errors="default")
                # pypinyin-g2pw groups consecutive non-Han characters into one item; expand to char-aligned list
                aligned = self._align_pinyin_to_chars(sentence, res)
                if aligned is not None:
                    return aligned
            except Exception as exc:
                logger.warning("g2pW inference error on %r: %s", sentence[:30], exc)

        # Fallback: pypinyin phrase-level (errors returns list per char if we call on Han runs)
        aligned = self._pypinyin_char_aligned(sentence)
        return aligned

    def _align_pinyin_to_chars(self, sentence: str, raw_list: list[str]) -> Optional[list[str]]:
        """Align lazy_pinyin output (which merges consecutive non-Han runs) back to 1 entry per char."""
        out: list[str] = []
        idx = 0
        for item in raw_list:
            if idx >= len(sentence):
                return None
            if _HAN_RE.match(sentence[idx]):
                out.append(item)
                idx += 1
            else:
                # Consume matching non-Han characters
                if sentence[idx : idx + len(item)] == item:
                    out.extend(list(item))
                    idx += len(item)
                else:
                    # Fallback char-by-char when normalization altered punctuation/spaces
                    out.append(sentence[idx])
                    idx += 1
        if len(out) != len(sentence):
            return None
        return out

    def _pypinyin_char_aligned(self, sentence: str) -> list[str]:
        """Run pypinyin phrase-level on every contiguous Hanzi run so each char gets exact 1:1 pinyin."""
        out = list(sentence)
        i = 0
        n = len(sentence)
        while i < n:
            if _HAN_RE.match(sentence[i]):
                j = i
                while j < n and _HAN_RE.match(sentence[j]):
                    j += 1
                run = sentence[i:j]
                pys = lazy_pinyin(run, style=Style.TONE, v_to_u=True)
                if len(pys) == len(run):
                    out[i:j] = pys
                else:
                    for k, ch in enumerate(run):
                        p = lazy_pinyin(ch, style=Style.TONE, v_to_u=True)
                        out[i + k] = p[0] if p else ch
                i = j
            else:
                i += 1
        return out

    def annotate_sentence(self, sentence: str, words: Optional[list[str]] = None) -> list[dict[str, Any]]:
        """Return list of word dicts: {hanzi, is_punct, pinyin, pinyin_base, chars: [CharPinyin]}."""
        if not sentence:
            return []
        if words is None:
            words = self.segment_words(sentence)

        # Build compact text matching word list so g2pW sees full sentence context
        compact = "".join(words)
        raw_pys = self._raw_char_pinyins(compact)

        # Build flat character metadata array with word ownership
        char_entries: list[dict[str, Any]] = []
        pos = 0
        for w_idx, w in enumerate(words):
            is_p = bool(_PUNCT_RE.match(w)) or not bool(_HAN_RE.search(w))
            for ch in w:
                py_raw = raw_pys[pos] if pos < len(raw_pys) else ch
                pos += 1
                is_han = bool(_HAN_RE.match(ch))
                if is_han:
                    # Normalize citation tone for 一/不 so sandhi rules are deterministic
                    _, t_base = strip_tone_and_detect(py_raw)
                    py_base = py_raw.replace("v", "ü")
                    if ch == "不" and t_base != 5:
                        py_base = "bù"
                        t_base = 4
                    elif ch == "一" and t_base != 5:
                        py_base = "yī"
                        t_base = 1
                else:
                    py_base = ch
                    t_base = 5
                char_entries.append({
                    "char": ch,
                    "is_han": is_han,
                    "word_idx": w_idx,
                    "word_text": w,
                    "is_punct_word": is_p,
                    "pinyin_base": py_base,
                    "tone_base": t_base,
                    "pinyin": py_base,
                    "tone": t_base,
                    "sandhi_rule": None,
                })

        # Apply Mandarin tone sandhi rules in canonical linguistic order
        self._apply_bu_sandhi(char_entries)
        self._apply_yi_sandhi(char_entries)
        self._apply_third_tone_sandhi(char_entries)

        # Re-group into word structures
        word_groups: list[list[dict[str, Any]]] = [[] for _ in words]
        for ce in char_entries:
            word_groups[ce["word_idx"]].append(ce)

        results: list[dict[str, Any]] = []
        for w_idx, w in enumerate(words):
            entries = word_groups[w_idx]
            is_p = bool(_PUNCT_RE.match(w)) or not any(e["is_han"] for e in entries)
            chars_out = [
                CharPinyin(
                    char=e["char"],
                    pinyin=e["pinyin"],
                    pinyin_base=e["pinyin_base"],
                    tone=e["tone"],
                    tone_base=e["tone_base"],
                    sandhi_rule=e["sandhi_rule"],
                )
                for e in entries
                if e["is_han"]
            ]
            if is_p:
                py_spoken = ""
                py_base_str = ""
            else:
                py_spoken = " ".join(c.pinyin for c in chars_out)
                py_base_str = " ".join(c.pinyin_base for c in chars_out)
            results.append({
                "hanzi": w,
                "is_punct": is_p,
                "pinyin": py_spoken,
                "pinyin_base": py_base_str,
                "chars": chars_out,
            })
        return results

    def _apply_bu_sandhi(self, chars: list[dict[str, Any]]) -> None:
        """Rule: 不 (bù) before a tone-4 syllable changes to bú (tone 2)."""
        n = len(chars)
        for i, c in enumerate(chars):
            if c["char"] != "不" or not c["is_han"] or c["tone_base"] == 5:
                continue
            if i + 1 < n and chars[i + 1]["is_han"]:
                nxt = chars[i + 1]
                # A-not-A neutral tone pattern like 好不好 / 对不对 / 是不是
                if i - 1 >= 0 and chars[i - 1]["is_han"] and chars[i - 1]["char"] == nxt["char"]:
                    c["pinyin"] = "bu"
                    c["tone"] = 5
                    c["sandhi_rule"] = "A不A_neutral"
                elif nxt["tone_base"] == 4:
                    c["pinyin"] = "bú"
                    c["tone"] = 2
                    c["sandhi_rule"] = "bu_before_tone4"

    def _apply_yi_sandhi(self, chars: list[dict[str, Any]]) -> None:
        """Rule: 一 (yī) changes to yí before tone 4 (or 个), yì before tone 1/2/3, yi in V一V."""
        n = len(chars)
        for i, c in enumerate(chars):
            if c["char"] != "一" or not c["is_han"]:
                continue
            if c["word_text"] in _YI_KEEP_WORDS:
                continue
            prev_c = chars[i - 1] if i - 1 >= 0 else None
            next_c = chars[i + 1] if i + 1 < n else None

            # Reduplicated verb V一V (看一看, 听一听, 想一想) -> neutral yi
            if prev_c and next_c and prev_c["is_han"] and next_c["is_han"] and prev_c["char"] == next_c["char"]:
                c["pinyin"] = "yi"
                c["tone"] = 5
                c["sandhi_rule"] = "V一V_neutral"
                continue

            # Keep citation yī at end of clause, after ordinals/digits, or before digits/dates
            if not next_c or not next_c["is_han"]:
                continue
            if prev_c and prev_c["is_han"] and prev_c["char"] in _YI_KEEP_PREV:
                continue
            if next_c["char"] in _YI_KEEP_NEXT and c["word_text"] not in _YI_SANDHI_WORDS:
                continue

            nxt_tone = next_c["tone_base"]
            if nxt_tone == 4 or (nxt_tone == 5 and next_c["char"] in _UNDERLYING_TONE4_NEUTRAL):
                c["pinyin"] = "yí"
                c["tone"] = 2
                c["sandhi_rule"] = "yi_before_tone4"
            elif nxt_tone in (1, 2, 3):
                c["pinyin"] = "yì"
                c["tone"] = 4
                c["sandhi_rule"] = "yi_before_tone123"

    def _apply_third_tone_sandhi(self, chars: list[dict[str, Any]]) -> None:
        """Apply Mandarin 3rd-tone sandhi within clauses respecting jieba word boundaries."""
        n = len(chars)
        i = 0
        while i < n:
            if not chars[i]["is_han"] or chars[i]["tone"] != 3:
                i += 1
                continue
            # Gather maximal contiguous run of tone-3 Hanzi without punctuation breaks
            j = i
            while j < n and chars[j]["is_han"] and chars[j]["tone"] == 3:
                j += 1
            run_len = j - i
            if run_len == 2:
                # 3 + 3 -> 2 + 3
                self._raise_to_tone2(chars[i], "tone3_pair")
            elif run_len == 3:
                # Check jieba word grouping: 1+2 (e.g. 我 + 很好) -> 3 + 2 + 3; 2+1 (e.g. 展览 + 馆) -> 2 + 2 + 3
                w0, w1, w2 = chars[i]["word_idx"], chars[i + 1]["word_idx"], chars[i + 2]["word_idx"]
                if w1 == w2 and w0 != w1:
                    # 1 + 2 grouping: keep first as half-3rd, raise middle to 2nd
                    self._raise_to_tone2(chars[i + 1], "tone3_triple_1_2")
                else:
                    # 2 + 1 or 1 + 1 + 1 or 3-char word: 2 + 2 + 3
                    self._raise_to_tone2(chars[i], "tone3_triple_2_1")
                    self._raise_to_tone2(chars[i + 1], "tone3_triple_2_1")
            elif run_len >= 4:
                # Group by word boundaries first; inside each prosodic foot of >=2 raise all except last,
                # and ensure no adjacent 3rd tones remain within the run.
                k = i
                while k < j - 1:
                    # If same word of length >= 2, treat word as foot
                    w_end = k + 1
                    while w_end < j and chars[w_end]["word_idx"] == chars[k]["word_idx"]:
                        w_end += 1
                    if w_end - k >= 2:
                        for m in range(k, w_end - 1):
                            self._raise_to_tone2(chars[m], "tone3_chain")
                        # If next char is also tone 3 and is the last char of the run, raise w_end - 1 too
                        if w_end == j - 1:
                            self._raise_to_tone2(chars[w_end - 1], "tone3_chain")
                        k = w_end
                    else:
                        # Single-char word: pair with next char unless next starts a 2-char word
                        if k + 2 < j and chars[k + 1]["word_idx"] == chars[k + 2]["word_idx"]:
                            # 1 + 2: keep k as half-3rd, move to k+1
                            k += 1
                        else:
                            self._raise_to_tone2(chars[k], "tone3_chain")
                            k += 2
            i = j

    def _raise_to_tone2(self, char_entry: dict[str, Any], rule: str) -> None:
        char_entry["pinyin"] = change_syllable_tone(char_entry["pinyin"], 2)
        char_entry["tone"] = 2
        char_entry["sandhi_rule"] = rule
