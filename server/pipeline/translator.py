"""Context-aware Chinese-to-Vietnamese sentence translator.

Supports two open/authorized modes:
  1. LLM API mode (OpenAI-compatible / Gemini / Ollama) — translates full paragraph chunks
     together in JSON so cross-sentence pronouns, register, and natural Vietnamese style are preserved.
  2. Local offline fallback — Helsinki-NLP/opus-mt-zh-vi (Apache-2.0) running locally with zero API key.
"""
from __future__ import annotations

import ipaddress
import json
import logging
import os
import re
import socket
import threading
import urllib.parse
from dataclasses import dataclass
from typing import Any, Optional

import httpx

logger = logging.getLogger(__name__)

# Allowed local LLM dev ports (Ollama 11434, LM Studio 1234) and public HTTPS LLM endpoints
_LOCAL_LLM_PORTS = {11434, 1234}


def validate_llm_base_url(raw_url: str) -> str:
    """Validate user-supplied LLM base URL against SSRF to internal/cloud metadata networks."""
    url = (raw_url or "").strip().rstrip("/")
    parsed = urllib.parse.urlparse(url)
    host = (parsed.hostname or "").lower()
    if not host:
        raise ValueError("Địa chỉ LLM Base URL không hợp lệ.")

    # Allow localhost / 127.0.0.1 ONLY on explicit local LLM ports (Ollama / LM Studio)
    if host in ("localhost", "127.0.0.1"):
        if parsed.scheme not in ("http", "https"):
            raise ValueError("LLM cục bộ chỉ hỗ trợ http:// hoặc https://.")
        if parsed.port not in _LOCAL_LLM_PORTS:
            raise ValueError("LLM cục bộ chỉ cho phép cổng 11434 (Ollama) hoặc 1234 (LM Studio).")
        return url

    if parsed.scheme != "https":
        raise ValueError("LLM Base URL bên ngoài bắt buộc dùng https://.")

    extra_allow = {
        h.strip().lower()
        for h in os.environ.get("NIHAO_ALLOWED_LLM_HOSTS", "").split(",")
        if h.strip()
    }
    if host in extra_allow:
        return url

    # Reject literal IP addresses or DNS names that resolve to private/loopback/link-local/metadata ranges
    try:
        ip_obj = ipaddress.ip_address(host)
        if not ip_obj.is_global:
            raise ValueError("Không cho phép gọi địa chỉ IP nội bộ hoặc link-local.")
    except ValueError as exc:
        if "Không cho phép" in str(exc):
            raise
        try:
            infos = socket.getaddrinfo(host, parsed.port or 443, type=socket.SOCK_STREAM)
        except socket.gaierror as gexc:
            raise ValueError(f"Không phân giải được tên miền LLM '{host}'.") from gexc
        for info in infos:
            addr = ipaddress.ip_address(info[4][0])
            if not addr.is_global:
                raise ValueError("Tên miền LLM trỏ tới địa chỉ IP nội bộ — đã chặn vì lý do an toàn.")
    return url


@dataclass
class TranslationConfig:
    mode: str = "auto"          # "auto" | "llm" | "opus"
    api_base_url: str = ""      # e.g. https://api.openai.com/v1 or http://localhost:11434/v1
    api_key: str = ""
    model: str = ""             # e.g. gpt-4o-mini, gemini-2.5-flash, qwen2.5:7b


class ContextTranslator:
    def __init__(self) -> None:
        self._opus_tok: Any = None
        self._opus_model: Any = None
        self._lock = threading.Lock()

    def _resolve_llm(self, cfg: Optional[TranslationConfig]) -> Optional[dict[str, str]]:
        c = cfg or TranslationConfig()
        mode = (c.mode or "auto").lower()
        if mode == "opus":
            return None

        # Explicit per-request credentials take priority, then environment variables
        api_key = c.api_key or os.environ.get("LLM_API_KEY") or os.environ.get("OPENAI_API_KEY") or ""
        gemini_key = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or ""
        base_url = c.api_base_url or os.environ.get("LLM_BASE_URL") or ""
        model = c.model or os.environ.get("LLM_MODEL") or ""

        if base_url and (api_key or "localhost" in base_url or "127.0.0.1" in base_url):
            safe_url = validate_llm_base_url(base_url)
            return {
                "provider": "openai_compat",
                "base_url": safe_url,
                "api_key": api_key or "ollama",
                "model": model or "gpt-4o-mini",
            }
        if api_key:
            return {
                "provider": "openai_compat",
                "base_url": "https://api.openai.com/v1",
                "api_key": api_key,
                "model": model or "gpt-4o-mini",
            }
        if gemini_key:
            return {
                "provider": "gemini",
                "api_key": gemini_key,
                "model": model or "gemini-2.5-flash",
            }
        return None

    def translate_sentences(
        self,
        sentences: list[str],
        cfg: Optional[TranslationConfig] = None,
    ) -> tuple[str, list[str]]:
        """Translate a list of Chinese sentences to Vietnamese preserving paragraph context.

        Returns (engine_label, translations_list) with len == len(sentences).
        """
        if not sentences:
            return "none", []

        llm = self._resolve_llm(cfg)
        if llm is not None:
            try:
                vi_list = self._translate_via_llm(sentences, llm)
                if len(vi_list) == len(sentences) and any(v.strip() for v in vi_list):
                    return f"llm:{llm['model']}", vi_list
            except Exception as exc:
                logger.warning("LLM translation failed (%s), falling back to local Helsinki-NLP/opus-mt-zh-vi", exc)

        vi_list = self._translate_via_opus(sentences)
        return "Helsinki-NLP/opus-mt-zh-vi (Apache-2.0)", vi_list

    def _translate_via_llm(self, sentences: list[str], llm: dict[str, str]) -> list[str]:
        out = [""] * len(sentences)
        chunk_size = 14

        for start in range(0, len(sentences), chunk_size):
            end = min(len(sentences), start + chunk_size)
            prev_ctx = sentences[max(0, start - 2) : start]
            next_ctx = sentences[end : min(len(sentences), end + 2)]
            payload = [{"id": i, "zh": sentences[i]} for i in range(start, end)]

            system_prompt = (
                "Bạn là biên dịch viên phụ đề tiếng Trung -> tiếng Việt cho người Việt học tiếng Trung. "
                "Hãy dịch từng câu sao cho tự nhiên, đúng ngữ cảnh cả đoạn, nhất quán đại từ xưng hô, "
                "không dịch word-by-word cứng nhắc, không thêm giải thích thừa. "
                "Chỉ trả về JSON hợp lệ đúng dạng: {\"translations\": [{\"id\": 0, \"vi\": \"...\"}]}."
            )
            user_prompt = json.dumps(
                {
                    "previous_context": prev_ctx,
                    "sentences_to_translate": payload,
                    "following_context": next_ctx,
                },
                ensure_ascii=False,
            )

            if llm["provider"] == "gemini":
                url = (
                    f"https://generativelanguage.googleapis.com/v1beta/models/"
                    f"{llm['model']}:generateContent?key={llm['api_key']}"
                )
                body = {
                    "contents": [{"parts": [{"text": f"{system_prompt}\n\nDữ liệu:\n{user_prompt}"}]}],
                    "generationConfig": {"responseMimeType": "application/json", "temperature": 0.2},
                }
                resp = httpx.post(url, json=body, timeout=60.0)
                resp.raise_for_status()
                raw_text = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
            else:
                url = f"{llm['base_url']}/chat/completions"
                headers = {"Authorization": f"Bearer {llm['api_key']}"}
                body = {
                    "model": llm["model"],
                    "temperature": 0.2,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                }
                resp = httpx.post(url, json=body, headers=headers, timeout=60.0)
                resp.raise_for_status()
                raw_text = resp.json()["choices"][0]["message"]["content"]

            parsed = self._extract_json(raw_text)
            for item in parsed.get("translations", []):
                idx = int(item["id"])
                if start <= idx < end:
                    out[idx] = str(item.get("vi") or "").strip()

        return out

    @staticmethod
    def _extract_json(raw: str) -> dict[str, Any]:
        s = (raw or "").strip()
        m = re.search(r"\{[\s\S]*\}", s)
        if m:
            s = m.group(0)
        return json.loads(s)

    def _ensure_opus(self) -> None:
        if self._opus_model is not None:
            return
        with self._lock:
            if self._opus_model is not None:
                return
            import torch
            from huggingface_hub import hf_hub_download
            from transformers import MarianConfig, MarianMTModel, MarianTokenizer  # type: ignore

            model_name = "Helsinki-NLP/opus-mt-zh-vi"
            logger.info("Loading local translator %s (Apache-2.0)...", model_name)
            self._opus_tok = MarianTokenizer.from_pretrained(model_name)
            try:
                self._opus_model = MarianMTModel.from_pretrained(model_name)
            except OSError:
                # PyTorch 2.16 + transformers 4.57 weights_only=True rejects legacy Marian .bin pickles
                cfg = MarianConfig.from_pretrained(model_name)
                bin_path = hf_hub_download(model_name, "pytorch_model.bin")
                sd = torch.load(bin_path, map_location="cpu", weights_only=False)
                model = MarianMTModel(cfg)
                model.load_state_dict(sd, strict=False)
                model.tie_weights()
                self._opus_model = model
            self._opus_model.eval()

    def _translate_via_opus(self, sentences: list[str]) -> list[str]:
        import torch

        self._ensure_opus()
        out: list[str] = []
        batch_size = 8
        for i in range(0, len(sentences), batch_size):
            batch = [s.strip() or "。" for s in sentences[i : i + batch_size]]
            inputs = self._opus_tok(batch, return_tensors="pt", padding=True, truncation=True, max_length=256)
            with torch.no_grad():
                gen = self._opus_model.generate(**inputs, num_beams=4, max_new_tokens=200)
            decoded = self._opus_tok.batch_decode(gen, skip_special_tokens=True)
            for raw_vi in decoded:
                out.append(self._clean_vi(raw_vi))
        return out

    @staticmethod
    def _clean_vi(text: str) -> str:
        t = re.sub(r"\s+", " ", (text or "").strip())
        t = re.sub(r"\s+([,.!?;:])", r"\1", t)
        return t
