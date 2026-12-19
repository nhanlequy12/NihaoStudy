"""Unified Chinese-Vietnamese-English + Sino-Vietnamese dictionary built from open-licensed datasets in data/.

Sources & licenses (kept transparent per entry):
- NihaoStudy curated vocab & Hán Việt (data/hsk/all-words.json, data/vi/hanviet-*.json)
- CC-CEDICT (MDBG, CC BY-SA 4.0) — data/raw/cedict.txt.gz
- CVDICT (Phong Phan, CC BY-SA 4.0) — data/raw/cvdict.u8
- Unihan (Unicode Consortium, Unicode License v3) — data/hsk/chars-unihan.json
"""
from __future__ import annotations

import gzip
import json
import re
import threading
from collections import Counter
from pathlib import Path
from typing import Any, Optional

from server.pipeline.pinyin_sandhi import apply_tone_mark

_CEDICT_LINE_RE = re.compile(r"^(\S+)\s+(\S+)\s+\[([^\]]+)\]\s+/(.+)/\s*$")
_HAN_RE = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]")


def _numeric_to_tone_mark(py_num: str) -> str:
    """Convert numbered pinyin like 'ni3 hao3' or 'lv4' into tone-marked pinyin 'nǐ hǎo' / 'lǜ'."""
    out = []
    for raw in py_num.strip().split():
        m = re.match(r"^([A-Za-züÜ:]+)([1-5])$", raw)
        if not m:
            out.append(raw)
            continue
        syl, tone_s = m.group(1), int(m.group(2))
        is_cap = syl[0].isupper()
        res = apply_tone_mark(syl, tone_s)
        if is_cap and res:
            res = res[0].upper() + res[1:]
        out.append(res)
    return " ".join(out)


class UnifiedDictionary:
    def __init__(self, repo_root: Path):
        self.repo_root = repo_root
        self.nihao: dict[str, dict[str, Any]] = {}
        self.cvdict: dict[str, dict[str, Any]] = {}
        self.cedict: dict[str, dict[str, Any]] = {}
        self.hv_words: dict[str, str] = {}
        self.hv_chars: dict[str, str] = {}
        self.unihan_chars: dict[str, dict[str, Any]] = {}
        self._loaded = False
        self._lock = threading.Lock()

    def load(self) -> None:
        if self._loaded:
            return
        with self._lock:
            if self._loaded:
                return
            self._load_unlocked()
            self._loaded = True

    def _load_unlocked(self) -> None:
        data_dir = self.repo_root / "data"

        # 1. Curated Hán Việt overrides (word-level & char-level)
        hv_words_p = data_dir / "vi" / "hanviet-words.json"
        if hv_words_p.exists():
            self.hv_words = json.loads(hv_words_p.read_text(encoding="utf-8"))

        hv_chars_p = data_dir / "vi" / "hanviet-chars.json"
        if hv_chars_p.exists():
            self.hv_chars = json.loads(hv_chars_p.read_text(encoding="utf-8"))

        # 2. Nǐ hǎo all-words.json (12,309 HSK words)
        all_words_p = data_dir / "hsk" / "all-words.json"
        char_hv_votes: dict[str, Counter[str]] = {}
        if all_words_p.exists():
            rows = json.loads(all_words_p.read_text(encoding="utf-8"))
            for r in rows:
                hz = r.get("hz", "")
                if not hz:
                    continue
                if hz not in self.nihao:
                    self.nihao[hz] = r
                # Collect single-character Hán Việt votes from curated entries
                hv = (r.get("hv") or "").strip()
                if hv and r.get("vi_src", "").startswith("nihao"):
                    syls = hv.split()
                    if len(syls) == len(hz):
                        for ch, sy in zip(hz, syls):
                            if _HAN_RE.match(ch):
                                char_hv_votes.setdefault(ch, Counter())[sy.lower()] += 1
        for ch, cnt in char_hv_votes.items():
            if ch not in self.hv_chars and cnt:
                self.hv_chars[ch] = cnt.most_common(1)[0][0]

        # 3. Unihan single-character metadata (Unicode License v3)
        unihan_p = data_dir / "hsk" / "chars-unihan.json"
        if unihan_p.exists():
            for r in json.loads(unihan_p.read_text(encoding="utf-8")):
                ch = r.get("char", "")
                if ch:
                    self.unihan_chars[ch] = r

        # 4. CVDICT (CC BY-SA 4.0)
        cvdict_p = data_dir / "raw" / "cvdict.u8"
        if cvdict_p.exists():
            with cvdict_p.open("r", encoding="utf-8", errors="replace") as f:
                for line in f:
                    if not line or line.startswith("#"):
                        continue
                    m = _CEDICT_LINE_RE.match(line.strip())
                    if not m:
                        continue
                    trad, simp, py_num, defs = m.groups()
                    entry = {
                        "trad": trad,
                        "simp": simp,
                        "py": _numeric_to_tone_mark(py_num),
                        "vi": "; ".join(p.strip() for p in defs.split("/") if p.strip()),
                    }
                    # Prefer non-surname / lowercase pinyin entry if duplicate
                    prev = self.cvdict.get(simp)
                    if prev is None or (prev["py"][:1].isupper() and not entry["py"][:1].isupper()):
                        self.cvdict[simp] = entry

        # 5. CC-CEDICT (CC BY-SA 4.0)
        cedict_p = data_dir / "raw" / "cedict.txt.gz"
        if cedict_p.exists():
            with gzip.open(cedict_p, "rt", encoding="utf-8", errors="replace") as f:
                for line in f:
                    if not line or line.startswith("#"):
                        continue
                    m = _CEDICT_LINE_RE.match(line.strip())
                    if not m:
                        continue
                    trad, simp, py_num, defs = m.groups()
                    entry = {
                        "trad": trad,
                        "simp": simp,
                        "py": _numeric_to_tone_mark(py_num),
                        "en": "; ".join(p.strip() for p in defs.split("/") if p.strip()),
                    }
                    prev = self.cedict.get(simp)
                    if prev is None or (prev["py"][:1].isupper() and not entry["py"][:1].isupper()):
                        self.cedict[simp] = entry

    def compose_han_viet(self, hanzi: str) -> tuple[str, str]:
        """Return (han_viet_reading, source_label) for a Chinese word or character."""
        if not hanzi:
            return "", ""
        if hanzi in self.hv_words:
            return self.hv_words[hanzi], "Nǐ hǎo (hanviet-words)"
        nh = self.nihao.get(hanzi)
        if nh and (nh.get("hv") or "").strip():
            return nh["hv"].strip(), "Nǐ hǎo"
        # Compose per-character from curated Nǐ hǎo + Unihan kVietnamese
        parts: list[str] = []
        used_unihan = False
        for ch in hanzi:
            if not _HAN_RE.match(ch):
                continue
            if ch in self.hv_chars:
                parts.append(self.hv_chars[ch])
            elif ch in self.nihao and (self.nihao[ch].get("hv") or "").strip():
                parts.append(self.nihao[ch]["hv"].strip().split(",")[0].strip())
            elif ch in self.unihan_chars and (self.unihan_chars[ch].get("vietnamese") or "").strip():
                parts.append(self.unihan_chars[ch]["vietnamese"].strip().split()[0])
                used_unihan = True
            else:
                parts.append("?")
        if not parts or all(p == "?" for p in parts):
            return "", ""
        src = "ghép từng chữ (Nǐ hǎo + Unihan)" if used_unihan else "ghép từng chữ (Nǐ hǎo)"
        return " ".join(parts), src

    def lookup(self, hanzi: str) -> dict[str, Any]:
        self.load()
        hz = (hanzi or "").strip()
        if not hz:
            return {"found": False, "hanzi": ""}

        nh = self.nihao.get(hz)
        cv = self.cvdict.get(hz)
        ce = self.cedict.get(hz)

        # Erhua fallback (e.g. 点儿 -> 点)
        if not (nh or cv or ce) and len(hz) > 1 and hz.endswith("儿"):
            base = hz[:-1]
            nh = self.nihao.get(base)
            cv = self.cvdict.get(base)
            ce = self.cedict.get(base)

        hv, hv_src = self.compose_han_viet(hz)
        meaning_vi = ""
        vi_src = ""
        if nh and (nh.get("vi") or "").strip():
            meaning_vi = nh["vi"].strip()
            vi_src = "Nǐ hǎo" if str(nh.get("vi_src", "")).startswith("nihao") else "CVDICT (CC BY-SA 4.0)"
        elif cv and cv.get("vi"):
            meaning_vi = cv["vi"]
            vi_src = "CVDICT (CC BY-SA 4.0)"

        meaning_en = ""
        if ce and ce.get("en"):
            meaning_en = ce["en"]
        elif nh and (nh.get("en") or "").strip():
            meaning_en = nh["en"].strip()

        py = (
            (nh.get("py") if nh else None)
            or (cv.get("py") if cv else None)
            or (ce.get("py") if ce else None)
            or (self.unihan_chars.get(hz, {}).get("mandarin", "") if len(hz) == 1 else "")
            or ""
        )

        sources: list[str] = []
        if vi_src:
            sources.append(vi_src)
        if meaning_en:
            sources.append("CC-CEDICT (CC BY-SA 4.0)")
        if hv_src and "Unihan" in hv_src:
            sources.append("Unihan (Unicode License v3)")

        chars_info = []
        if len(hz) > 1:
            for ch in hz:
                if not _HAN_RE.match(ch):
                    continue
                c_hv, _ = self.compose_han_viet(ch)
                c_nh = self.nihao.get(ch)
                c_cv = self.cvdict.get(ch)
                chars_info.append({
                    "char": ch,
                    "han_viet": c_hv,
                    "meaning_vi": (c_nh.get("vi") if c_nh else "") or (c_cv.get("vi") if c_cv else ""),
                })

        hsk_level = None
        if nh:
            hsk_level = nh.get("hsk3") or nh.get("hsk2")

        return {
            "found": bool(nh or cv or ce or hv),
            "hanzi": hz,
            "trad": (nh.get("trad") if nh else None) or (ce.get("trad") if ce else None) or (cv.get("trad") if cv else hz),
            "pinyin": py,
            "han_viet": hv,
            "han_viet_source": hv_src,
            "meaning_vi": meaning_vi,
            "meaning_en": meaning_en,
            "pos": (nh.get("pos_vi") if nh else "") or "",
            "hsk2": nh.get("hsk2") if nh else None,
            "hsk3": nh.get("hsk3") if nh else None,
            "hsk_level": hsk_level,
            "dict_source": " · ".join(dict.fromkeys(sources)),
            "chars": chars_info,
        }
