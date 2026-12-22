"""FastAPI API & license-compliance integration tests for NihaoStudy Step 1."""
from __future__ import annotations

import io
import sys
from pathlib import Path

from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(REPO_ROOT))

import server.app as srv
from server.models import CharPinyin, Segment, SourceInfo, SubtitleDoc, WordToken


client = TestClient(srv.app)


def test_health_and_dict_endpoints():
    r = client.get("/api/health")
    assert r.status_code == 200
    d = r.json()
    assert d["ok"] is True
    assert d["dictionary_counts"]["nihao_hsk"] > 5000
    assert d["dictionary_counts"]["cvdict_cc_by_sa"] > 100000
    assert d["dictionary_counts"]["cedict_cc_by_sa"] > 100000

    rd = client.get("/api/dict", params={"q": "银行"})
    assert rd.status_code == 200
    entry = rd.json()
    assert entry["found"] is True
    assert entry["han_viet"] == "ngân hàng"
    assert "ngân hàng" in entry["meaning_vi"].lower()
    assert entry["meaning_en"]


def test_upload_blocks_nd_license_and_missing_fields():
    fake_mp4 = io.BytesIO(b"\x00\x00\x00\x18ftypmp42")
    # 1. ND license blocked
    r1 = client.post(
        "/api/media/upload",
        files={"file": ("demo.mp4", fake_mp4, "video/mp4")},
        data={
            "title": "Blocked ND",
            "source_type": "cc-by",
            "source_name": "Some Channel",
            "author": "Alice",
            "license": "CC BY-ND 4.0",
        },
    )
    assert r1.status_code == 400
    assert "ND" in r1.json()["detail"]

    # 2. CC BY missing author blocked
    fake_mp4.seek(0)
    r2 = client.post(
        "/api/media/upload",
        files={"file": ("demo.mp4", fake_mp4, "video/mp4")},
        data={
            "title": "Missing Author",
            "source_type": "cc-by",
            "source_name": "Wikimedia",
            "author": "",
            "license": "CC BY 4.0",
        },
    )
    assert r2.status_code == 400

    # 3. Written permission without proof blocked
    fake_mp4.seek(0)
    r3 = client.post(
        "/api/media/upload",
        files={"file": ("demo.mp4", fake_mp4, "video/mp4")},
        data={
            "title": "Missing Proof",
            "source_type": "written_permission",
            "source_name": "Author Video",
            "author": "Bob",
            "license": "Đồng ý bằng văn bản",
            "permission_proof": "",
        },
    )
    assert r3.status_code == 400


def test_status_workflow_exports_and_accuracy_endpoint(tmp_path):
    # Temporarily point store to tmp_path so test leaves media_store clean
    orig_store = srv.store
    from server.storage import MediaStore

    srv.store = MediaStore(tmp_path)
    try:
        src = SourceInfo(
            source_type="self_created",
            source_name="Tự quay test",
            author="Tester",
            license="Tự sáng tác",
        )
        wt = WordToken(
            index=0,
            hanzi="你好",
            pinyin="ní hǎo",
            pinyin_base="nǐ hǎo",
            chars=[
                CharPinyin(char="你", pinyin="ní", pinyin_base="nǐ", tone=2, tone_base=3),
                CharPinyin(char="好", pinyin="hǎo", pinyin_base="hǎo", tone=3, tone_base=3),
            ],
            start=0.0,
            end=1.0,
            segment_id=0,
            sentence_zh="你好",
            sentence_vi="Xin chào",
            confidence=0.96,
            han_viet="nhĩ hảo",
            meaning_vi="xin chào",
            meaning_en="hello",
        )
        doc = SubtitleDoc(
            content_id="vid_api_test",
            title="API Test Video",
            source=src,
            media_url="/media-files/vid_api_test/media.mp4",
            duration=1.0,
            asr_engine="funasr-paraformer-zh",
            segments=[
                Segment(
                    id=0,
                    start=0.0,
                    end=1.0,
                    zh="你好",
                    pinyin="ní hǎo",
                    pinyin_base="nǐ hǎo",
                    vi="Xin chào",
                    confidence=0.96,
                    words=[wt],
                )
            ],
            words=[wt],
        )
        srv.store.save_doc(doc, save_auto_baseline=True)

        # Draft not in published list yet
        assert client.get("/api/media?status=published").json()["items"] == []
        assert len(client.get("/api/media").json()["items"]) == 1

        # Publish with incomplete source fails
        bad_pub = client.patch(
            "/api/media/vid_api_test/status",
            json={
                "status": "published",
                "source": {
                    "source_type": "cc-by",
                    "source_name": "",
                    "author": "",
                    "license": "CC BY 4.0",
                },
            },
        )
        assert bad_pub.status_code == 400

        # Valid transition: draft_auto -> reviewed -> published
        r_rev = client.patch("/api/media/vid_api_test/status", json={"status": "reviewed"})
        assert r_rev.status_code == 200 and r_rev.json()["status"] == "reviewed"

        r_pub = client.patch("/api/media/vid_api_test/status", json={"status": "published"})
        assert r_pub.status_code == 200 and r_pub.json()["status"] == "published"
        assert len(client.get("/api/media?status=published").json()["items"]) == 1

        # Exports
        assert "WEBVTT" in client.get("/api/media/vid_api_test/export/vtt").text
        assert "Style: Pinyin" in client.get("/api/media/vid_api_test/export/ass").text
        assert client.get("/api/media/vid_api_test/export/json").json()["content_id"] == "vid_api_test"

        # Accuracy report endpoint
        r_acc = client.post(
            "/api/media/vid_api_test/accuracy",
            json={"reference_format": "text", "reference_data": "0.0-1.0 | 你好 | ní hǎo | Xin chào"},
        )
        assert r_acc.status_code == 200
        assert r_acc.json()["cer"] == 0.0
        assert r_acc.json()["pinyin_accuracy"] == 1.0

        # Step 2: auto-pinyin endpoint (jieba + g2pW + tone sandhi)
        r_py = client.post("/api/media/pinyin", json={"text": "我不是一个人，去银行就行。"})
        assert r_py.status_code == 200
        py_str = r_py.json()["pinyin"]
        assert "bú shì" in py_str and "yí" in py_str and "háng" in py_str and "xíng" in py_str

        # Step 2: edit segments endpoint preserves subtitle_auto.json baseline
        r_ed = client.put(
            "/api/media/vid_api_test/segments",
            json={
                "segments": [
                    {"id": 0, "start": 0.1, "end": 1.3, "zh": "你好，世界", "pinyin": "", "vi": "Xin chào thế giới", "rebuild_pinyin": True}
                ],
                "status": "reviewed",
            },
        )
        assert r_ed.status_code == 200
        ed_doc = r_ed.json()
        assert ed_doc["status"] == "reviewed"
        assert "ní hǎo" in ed_doc["segments"][0]["pinyin"]
        # Original baseline still intact
        assert client.get("/api/media/vid_api_test?baseline=true").json()["segments"][0]["zh"] == "你好"
    finally:
        srv.store = orig_store


def test_security_hardening_static_cors_id_ssrf_and_admin_token(monkeypatch):
    # 1. Sensitive repo files must NOT be exposed via HTTP (#1)
    assert client.get("/.git/config").status_code == 404
    assert client.get("/server/app.py").status_code == 404
    assert client.get("/HUONG-DAN-SSH.txt").status_code == 404
    assert client.get("/media-files/cc_07a732686e/subtitle.json").status_code == 404
    assert client.get("/").status_code == 200

    # 2. Cross-origin browser request from untrusted Origin is blocked on admin routes (#2)
    r_bad_origin = client.post(
        "/api/media/pinyin",
        json={"text": "你好"},
        headers={"Origin": "https://evil.example"},
    )
    assert r_bad_origin.status_code == 403

    # 3. Optional NIHAO_ADMIN_TOKEN enforces X-Admin-Token (#2)
    monkeypatch.setenv("NIHAO_ADMIN_TOKEN", "secret-token-123")
    assert client.post("/api/media/pinyin", json={"text": "你好"}).status_code == 401
    assert client.post(
        "/api/media/pinyin",
        json={"text": "你好"},
        headers={"X-Admin-Token": "secret-token-123"},
    ).status_code == 200
    monkeypatch.delenv("NIHAO_ADMIN_TOKEN", raising=False)

    # 4. Invalid content_id returns 422, NEVER 500 (#7)
    assert client.get("/api/media/bad.id").status_code == 422
    assert client.get("/api/media/bad.id/export/vtt").status_code == 422

    # 5. SSRF via llm_base_url is rejected with 400 (#5)
    r_ssrf = client.post(
        "/api/media/translate",
        json={
            "sentences": ["你好"],
            "translation_mode": "llm",
            "llm_base_url": "http://169.254.169.254/latest/meta-data",
            "llm_api_key": "k",
        },
    )
    assert r_ssrf.status_code == 400

    # 6. javascript: source_url is rejected on upload (#6)
    fake_mp4 = io.BytesIO(b"\x00\x00\x00\x18ftypmp42")
    r_xss = client.post(
        "/api/media/upload",
        files={"file": ("demo.mp4", fake_mp4, "video/mp4")},
        data={
            "title": "XSS URL",
            "source_type": "self_created",
            "source_name": "Self",
            "license": "Tự sáng tác",
            "source_url": "javascript:alert(1)",
        },
    )
    assert r_xss.status_code == 400


def test_embed_import_manual_pinyin_propagation_and_static_pruning(tmp_path, monkeypatch):
    orig_store = srv.store
    from server.storage import MediaStore

    static_dir = tmp_path / "static_media"
    srv.store = MediaStore(tmp_path / "store", static_mirror_dir=static_dir)
    monkeypatch.setattr(srv, "_fetch_youtube_oembed", lambda _u: {"title": "YT Song", "author_name": "Artist"})
    try:
        # 1. Official YouTube embed accepts license mentioning All Rights Reserved (#10)
        r_emb = client.post(
            "/api/media/embed",
            json={
                "title": "Test Song",
                "content_type": "song",
                "embed_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                "license": "Standard YouTube License (All Rights Reserved)",
                "publish_immediately": True,
            },
        )
        assert r_emb.status_code == 200
        cid = r_emb.json()["content_id"]
        assert (static_dir / "items" / f"{cid}.json").exists()

        # 2. Import LRC subtitles (#14)
        r_imp = client.post(
            f"/api/media/{cid}/import-subtitles",
            json={
                "subtitle_format": "lrc",
                "subtitle_text": "[00:01.00] 银行 | Ngân hàng\n[00:01.30] 你好 | Xin chào",
            },
        )
        assert r_imp.status_code == 200
        segs = r_imp.json()["segments"]
        assert len(segs) == 2
        assert segs[0]["end"] <= segs[1]["start"]  # #17 no overlap on fast cues

        # 3. Manual Pinyin edit propagates into word & char ruby tokens + ASS export (#3)
        r_fix = client.put(
            f"/api/media/{cid}/segments",
            json={
                "segments": [
                    {"id": 0, "start": 1.0, "end": 1.28, "zh": "银行", "pinyin": "yín xíng", "vi": "Ngân hàng", "rebuild_pinyin": False}
                ],
                "status": "reviewed",  # Demote from published -> must prune static catalog (#8)
            },
        )
        assert r_fix.status_code == 200
        seg0 = r_fix.json()["segments"][0]
        assert seg0["pinyin"] == "yín xíng"
        assert seg0["words"][0]["pinyin"] == "yín xíng"
        assert seg0["words"][0]["chars"][1]["pinyin"] == "xíng"
        assert "xíng" in client.get(f"/api/media/{cid}/export/ass").text

        # Unpublishing removed the stale static JSON and catalog entry (#8)
        assert not (static_dir / "items" / f"{cid}.json").exists()

        # 4. Re-publish then delete cleans up both store and static mirror (#8, #14)
        assert client.patch(f"/api/media/{cid}/status", json={"status": "published"}).status_code == 200
        assert (static_dir / "items" / f"{cid}.json").exists()
        assert client.delete(f"/api/media/{cid}").status_code == 200
        assert not (static_dir / "items" / f"{cid}.json").exists()
    finally:
        srv.store = orig_store


def test_step3_image_upload_compliance_and_bbox_editing(tmp_path):
    orig_store = srv.store
    from server.models import OcrBox
    from server.storage import MediaStore

    static_dir = tmp_path / "static_media"
    srv.store = MediaStore(tmp_path / "store", static_mirror_dir=static_dir)
    try:
        # 1. /api/health reports Step 3 and PaddleOCR engine
        h = client.get("/api/health").json()
        assert h["step"] == 3
        assert "paddleocr" in h["ocr_engine"].lower()

        # 2. Image upload blocks ND license, missing author on CC BY, and invalid extension
        tiny_png = io.BytesIO(b"\x89PNG\r\n\x1a\n")
        r_nd = client.post(
            "/api/media/upload-image",
            files={"file": ("meme.png", tiny_png, "image/png")},
            data={
                "title": "Blocked ND Meme",
                "content_type": "meme",
                "source_type": "cc-by",
                "source_name": "Web",
                "author": "Alice",
                "license": "CC BY-ND 4.0",
            },
        )
        assert r_nd.status_code == 400 and "ND" in r_nd.json()["detail"]

        tiny_png.seek(0)
        r_ext = client.post(
            "/api/media/upload-image",
            files={"file": ("bad.gif", tiny_png, "image/gif")},
            data={
                "title": "Bad Ext",
                "content_type": "image",
                "source_type": "self_created",
                "source_name": "Self",
                "license": "Tự sáng tác",
            },
        )
        assert r_ext.status_code == 400

        # 3. Editing an image doc preserves bbox, rebuilds sandhi Pinyin, and exports static asset URL
        src = SourceInfo(
            source_type="self_created",
            source_name="Self Image",
            author="Tester",
            license="Tự sáng tác",
            thumbnail_url="/media-files/img_test_01/media.png",
            public_thumbnail_url="data/media/assets/img_test_01.png",
        )
        box = OcrBox(x=0.12, y=0.25, w=0.65, h=0.09, polygon=[[0.12, 0.25], [0.77, 0.25], [0.77, 0.34], [0.12, 0.34]])
        doc = SubtitleDoc(
            content_id="img_test_01",
            title="Test OCR Image",
            content_type="meme",
            status="draft_auto",
            source=src,
            media_url="/media-files/img_test_01/media.png",
            public_media_url="data/media/assets/img_test_01.png",
            image_width=900,
            image_height=940,
            asr_engine="paddleocr-ppocrv6",
            segments=[
                Segment(
                    id=0, start=0.0, end=0.0, zh="你好", pinyin="ní hǎo", pinyin_base="nǐ hǎo",
                    vi="Xin chào", confidence=0.99, bbox=box, words=[],
                )
            ],
            words=[],
        )
        srv.store.save_doc(doc, save_auto_baseline=True)

        r_ed = client.put(
            "/api/media/img_test_01/segments",
            json={
                "segments": [
                    {
                        "id": 0,
                        "zh": "一杯冰美式",
                        "pinyin": "",
                        "vi": "Một ly Americano đá",
                        "rebuild_pinyin": True,
                        "bbox": box.model_dump(),
                    }
                ],
                "status": "published",
            },
        )
        assert r_ed.status_code == 200
        out = r_ed.json()
        assert out["status"] == "published"
        assert out["segments"][0]["bbox"]["x"] == 0.12
        assert "yì" in out["segments"][0]["pinyin"]
        # Static mirror item uses data/media/assets/ URL cleanly
        mirrored = static_dir / "items" / "img_test_01.json"
        assert mirrored.exists()
        assert "data/media/assets/img_test_01.png" in mirrored.read_text(encoding="utf-8")
    finally:
        srv.store = orig_store


def test_step3_image_upload_end_to_end_and_regressions(tmp_path, monkeypatch):
    import time
    from PIL import Image
    from server.models import OcrBox
    from server.pipeline.ocr import RawOcrLine
    from server.storage import MediaStore

    orig_store = srv.store
    store_root = tmp_path / "store"
    srv.store = MediaStore(store_root, static_mirror_dir=tmp_path / "static_media")

    box0 = OcrBox(x=0.10, y=0.12, w=0.50, h=0.08, polygon=[[0.10, 0.12], [0.60, 0.12], [0.60, 0.20], [0.10, 0.20]])
    box1 = OcrBox(x=0.15, y=0.60, w=0.55, h=0.08, polygon=[[0.15, 0.60], [0.70, 0.60], [0.70, 0.68], [0.15, 0.68]])

    monkeypatch.setattr(
        srv.ocr_engine,
        "recognize",
        lambda _p: (
            320,
            200,
            [
                RawOcrLine(text="你好世界", confidence=0.99, bbox=box0),
                RawOcrLine(text="谢谢老板", confidence=0.98, bbox=box1),
            ],
        ),
    )
    monkeypatch.setattr(
        srv.translator,
        "translate_sentences",
        lambda sents, cfg=None: ("stub", ["Xin chào thế giới", "Cảm ơn ông chủ"][: len(sents)]),
    )

    try:
        # 1. Corrupt non-image bytes disguised as .png rejected synchronously with 400 (#4)
        r_corrupt = client.post(
            "/api/media/upload-image",
            files={"file": ("fake.png", io.BytesIO(b"not a real png file"), "image/png")},
            data={
                "title": "Fake PNG",
                "content_type": "image",
                "source_type": "self_created",
                "source_name": "Self",
                "license": "Tự sáng tác",
            },
        )
        assert r_corrupt.status_code == 400
        assert [p for p in store_root.iterdir() if not p.name.startswith("_")] == []

        # 2. Valid Pillow PNG flows end-to-end through upload -> job -> media API -> static file serve (#8)
        buf = io.BytesIO()
        Image.new("RGB", (320, 200), (250, 248, 240)).save(buf, format="PNG")
        buf.seek(0)
        r_up = client.post(
            "/api/media/upload-image",
            files={"file": ("menu.png", buf, "image/png")},
            data={
                "title": "Real Upload OCR Test",
                "content_type": "meme",
                "topic": "Meme",
                "source_type": "self_created",
                "source_name": "Tự thiết kế",
                "author": "Tester",
                "license": "Tự sáng tác",
            },
        )
        assert r_up.status_code == 200
        cid = r_up.json()["content_id"]
        job_id = r_up.json()["job_id"]
        assert cid.startswith("meme_")

        job_state = None
        for _ in range(50):
            job_state = client.get(f"/api/jobs/{job_id}").json()
            if job_state["status"] in ("completed", "failed"):
                break
            time.sleep(0.05)
        assert job_state and job_state["status"] == "completed", job_state

        doc = client.get(f"/api/media/{cid}").json()
        assert doc["image_width"] == 320 and doc["image_height"] == 200
        assert len(doc["segments"]) == 2
        assert doc["segments"][0]["bbox"]["x"] == 0.10
        assert client.get(f"/media-files/{cid}/media.png").status_code == 200

        # 3. Exporting VTT/ASS for images/memes returns 400; JSON succeeds (#7)
        assert client.get(f"/api/media/{cid}/export/vtt").status_code == 400
        assert client.get(f"/api/media/{cid}/export/ass").status_code == 400
        assert client.get(f"/api/media/{cid}/export/json").status_code == 200

        # 4. Deleting seg 0 and appending a new manual row (id=None, bbox=None) never steals old bbox (#1)
        r_ed = client.put(
            f"/api/media/{cid}/segments",
            json={
                "segments": [
                    {"id": 1, "zh": "谢谢老板", "pinyin": "", "vi": "Cảm ơn ông chủ", "bbox": box1.model_dump()},
                    {"id": None, "zh": "加一条新句子", "pinyin": "", "vi": "Thêm câu mới", "bbox": None, "rebuild_pinyin": True},
                ]
            },
        )
        assert r_ed.status_code == 200
        segs_after = r_ed.json()["segments"]
        assert len(segs_after) == 2
        assert segs_after[0]["id"] == 0 and segs_after[0]["bbox"]["x"] == 0.15
        assert segs_after[1]["id"] == 1 and segs_after[1]["bbox"] is None
    finally:
        srv.store = orig_store




def test_lyrics_transcribe_returns_lines_and_keeps_nothing(tmp_path, monkeypatch):
    import subprocess
    from server.pipeline.asr import RawSegment

    seen = {}

    def fake_transcribe(wav, engine=None):
        seen["wav"] = Path(wav)
        assert Path(wav).exists()
        return "faster-whisper-large-v3", [RawSegment(start=1.0, end=3.5, text="你好", confidence=0.9),
                                           RawSegment(start=4.0, end=6.0, text="  ", confidence=0.9)]

    monkeypatch.setattr(srv.asr_manager, "transcribe", fake_transcribe)
    monkeypatch.setattr(srv.translator, "translate_sentences", lambda zh, cfg=None: ("test", ["Xin chào"] * len(zh)))
    mp3 = tmp_path / "a.mp3"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", str(mp3)], check=True)
    monkeypatch.setattr(srv, "store", None)  # endpoint không được đụng tới thư viện

    r = client.post("/api/lyrics/transcribe", files={"file": ("bai.mp3", mp3.read_bytes(), "audio/mpeg")})
    assert r.status_code == 200, r.text
    assert r.json()["lines"] == [{"start": 1.0, "end": 3.5, "zh": "你好", "vi": "Xin chào"}]
    assert not seen["wav"].parent.exists()  # tệp tạm đã xóa

    assert client.post("/api/lyrics/transcribe", files={"file": ("x.exe", b"MZ", "application/octet-stream")}).status_code == 400
    assert client.post("/api/lyrics/transcribe", files={"file": ("bai.mp3", b"x", "audio/mpeg")},
                       data={"engine": "gpt"}).status_code == 400


def test_lyrics_known_text_keeps_words_and_takes_model_times():
    from server.pipeline.asr import RawSegment, _interpolate_char_stamps, align_lyrics

    def seg(text, a, b):
        return RawSegment(start=a, end=b, text=text, char_stamps=_interpolate_char_stamps(text, a, b))

    heard = [seg("长亭外古到边", 10, 16), seg("晚风拂柳笛声残", 40, 47)]
    rows = align_lyrics(heard, ["長亭外，古道邊", "芳草碧连天", "晚风拂柳笛声残"])
    assert [r["zh"] for r in rows] == ["長亭外，古道邊", "芳草碧连天", "晚风拂柳笛声残"]  # giữ nguyên chữ người học dán
    assert (rows[0]["start"], rows[0]["end"]) == (10.0, 16.0) and (rows[2]["start"], rows[2]["end"]) == (40.0, 47.0)
    assert [r["guessed"] for r in rows] == [False, True, False]
    assert (rows[1]["start"], rows[1]["end"]) == (16.0, 40.0)  # câu model không nghe ra nằm giữa hai câu nghe được
    assert align_lyrics([], ["你好"]) == []
