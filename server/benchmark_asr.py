"""Reproducible benchmark: FunASR (Paraformer-zh & SenseVoiceSmall) vs faster-whisper on Mandarin speech.

Generates a self-authored Mandarin test video (edge-tts + ffmpeg, 100% original text packed with
daily conversation, polyphones 了/行/长/得/还/重, and tone sandhi 一/不/consecutive 3rd tones),
runs each ASR engine, and reports CER, jieba WER, RTF (speed), word-timestamp coverage, and Pinyin accuracy.
"""
from __future__ import annotations

import asyncio
import json
import subprocess
import sys
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

from server.dictionary import UnifiedDictionary
from server.models import SourceInfo
from server.pipeline.accuracy import evaluate_accuracy
from server.pipeline.asr import ASREngineManager
from server.pipeline.audio import extract_wav_16k, probe_media
from server.pipeline.pinyin_sandhi import PinyinEngine
from server.pipeline.processor import SubtitleProcessor
from server.pipeline.translator import ContextTranslator, TranslationConfig

# Original self-authored Mandarin benchmark script covering:
# - Daily conversation + polyphones (了, 行, 长, 得, 还, 重, 乐)
# - Tone sandhi (你好, 可以, 展览馆, 不是, 不对, 一个, 一起, 看一看, 第一)
BENCHMARK_SENTENCES = [
    {
        "zh": "你好，今天我们一起去银行办一张新卡吧。",
        "pinyin": "ní hǎo jīn tiān wǒ men yì qǐ qù yín háng bàn yì zhāng xīn kǎ ba",
        "vi": "Chào bạn, hôm nay chúng ta cùng đi ngân hàng làm một chiếc thẻ mới nhé.",
    },
    {
        "zh": "这家银行离展览馆不远，走路十五分钟就行。",
        "pinyin": "zhè jiā yín háng lí zhán lán guǎn bù yuǎn zǒu lù shí wǔ fēn zhōng jiù xíng",
        "vi": "Ngân hàng này cách nhà triển lãm không xa, đi bộ mười lăm phút là tới.",
    },
    {
        "zh": "我长大了以后，还想再去一次北京。",
        "pinyin": "wǒ zhǎng dà le yǐ hòu hái xiǎng zài qù yí cì běi jīng",
        "vi": "Sau khi lớn lên, tôi vẫn muốn đi Bắc Kinh thêm một lần nữa.",
    },
    {
        "zh": "这本书的内容很重要，你得仔细看一看，明天再还给我。",
        "pinyin": "zhè běn shū de nèi róng hěn zhòng yào nǐ děi zǐ xì kàn yi kàn míng tiān zài huán gěi wǒ",
        "vi": "Nội dung cuốn sách này rất quan trọng, bạn phải đọc kỹ một chút rồi ngày mai trả lại tôi nhé.",
    },
    {
        "zh": "我听音乐的时候觉得很开心，完全不是问题。",
        "pinyin": "wǒ tīng yīn yuè de shí hou jué de hěn kāi xīn wán quán bú shì wèn tí",
        "vi": "Lúc nghe nhạc tôi thấy rất vui, hoàn toàn không phải vấn đề gì cả.",
    },
    {
        "zh": "这条河很长，第一天来这里我就喜欢上了它。",
        "pinyin": "zhè tiáo hé hěn cháng dì yī tiān lái zhè lǐ wǒ jiù xǐ huan shàng le tā",
        "vi": "Con sông này rất dài, ngay ngày đầu tiên đến đây tôi đã thích nó rồi.",
    },
]


async def _synth_tts(text: str, out_mp3: Path, voice: str = "zh-CN-XiaoxiaoNeural") -> None:
    import edge_tts

    comm = edge_tts.Communicate(text, voice=voice, rate="-5%")
    await comm.save(str(out_mp3))


def build_sample_video(out_dir: Path) -> tuple[Path, list[dict]]:
    """Synthesize a clean 100% self-authored Mandarin sample video with exact ground-truth segment timings."""
    out_dir.mkdir(parents=True, exist_ok=True)
    concat_list = out_dir / "concat.txt"
    sil_wav = out_dir / "silence_06s.wav"
    subprocess.run(
        ["ffmpeg", "-y", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", "0.6", str(sil_wav)],
        capture_output=True,
        check=True,
    )

    ref_with_times: list[dict] = []
    concat_lines: list[str] = []
    cursor = 0.0

    for idx, sent in enumerate(BENCHMARK_SENTENCES):
        mp3_p = out_dir / f"s_{idx:02d}.mp3"
        wav_p = out_dir / f"s_{idx:02d}.wav"
        if not mp3_p.exists():
            asyncio.run(_synth_tts(sent["zh"], mp3_p))
        subprocess.run(
            ["ffmpeg", "-y", "-i", str(mp3_p), "-ar", "24000", "-ac", "1", str(wav_p)],
            capture_output=True,
            check=True,
        )
        dur = probe_media(wav_p)["duration"]
        ref_with_times.append({
            **sent,
            "start": round(cursor, 3),
            "end": round(cursor + dur, 3),
        })
        concat_lines.append(f"file '{wav_p.as_posix()}'")
        concat_lines.append(f"file '{sil_wav.as_posix()}'")
        cursor += dur + 0.6

    concat_list.write_text("\n".join(concat_lines), encoding="utf-8")
    merged_wav = out_dir / "sample_mandarin.wav"
    subprocess.run(
        ["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(concat_list), "-c:a", "pcm_s16le", str(merged_wav)],
        capture_output=True,
        check=True,
    )

    # Mux with a clean dark visual backdrop to create a real MP4 video for end-to-end testing
    out_mp4 = out_dir / "sample_mandarin_nihaostudy.mp4"
    total_dur = probe_media(merged_wav)["duration"]
    subprocess.run(
        [
            "ffmpeg", "-y",
            "-f", "lavfi", "-i", f"color=c=#1c1917:s=1280x720:r=24:d={total_dur:.2f}",
            "-i", str(merged_wav),
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-tune", "stillimage", "-preset", "veryfast",
            "-c:a", "aac", "-b:a", "128k",
            "-shortest",
            str(out_mp4),
        ],
        capture_output=True,
        check=True,
    )
    (out_dir / "reference.json").write_text(
        json.dumps(ref_with_times, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return out_mp4, ref_with_times


def run_benchmark(engines: list[str]) -> dict:
    bench_dir = REPO_ROOT / "media_store" / "_benchmark"
    mp4_path, ref_segs = build_sample_video(bench_dir)
    wav_16k = extract_wav_16k(mp4_path, bench_dir / "audio_16k.wav")
    audio_dur = probe_media(wav_16k)["duration"]

    dictionary = UnifiedDictionary(REPO_ROOT)
    dictionary.load()
    pinyin_engine = PinyinEngine(REPO_ROOT / "server" / "models_cache")
    pinyin_engine.ensure_g2pw()
    translator = ContextTranslator()

    results = []
    for eng in engines:
        print(f"\n=== Benchmarking ASR engine: {eng} ===", flush=True)
        asr_mgr = ASREngineManager(REPO_ROOT / "server" / "models_cache", default_engine=eng)
        proc = SubtitleProcessor(dictionary, asr_mgr, pinyin_engine, translator)
        src = SourceInfo(
            source_type="self_created",
            source_name="Nǐ hǎo Benchmark (tự biên soạn)",
            author="Nǐ hǎo",
            license="Tự sáng tác (CC BY 4.0)",
        )
        t_load0 = time.perf_counter()
        t0 = t_load0
        try:
            # Warmup/load ASR model once, then measure pure ASR transcribe time separately
            used_name, _ = asr_mgr.transcribe(wav_16k, engine=eng)
            t_first = round(time.perf_counter() - t_load0, 2)

            t_asr0 = time.perf_counter()
            used_name, _raw = asr_mgr.transcribe(wav_16k, engine=eng)
            asr_s = round(time.perf_counter() - t_asr0, 2)

            t0 = time.perf_counter()
            doc = proc.process_video(
                content_id=f"bench_{eng}",
                title=f"Benchmark {eng}",
                media_path=mp4_path,
                work_dir=bench_dir / eng.replace("/", "_"),
                source=src,
                media_url="",
                asr_engine=eng,
                translation_cfg=TranslationConfig(mode="opus"),
            )
            elapsed = round(time.perf_counter() - t0, 2)
            report = evaluate_accuracy(doc, ref_segs)
            entry = {
                "engine": eng,
                "resolved_engine": doc.asr_engine,
                "pinyin_engine": doc.stats.get("pinyin_engine"),
                "translation_engine": doc.translation_engine,
                "audio_duration_s": audio_dur,
                "cold_load_plus_asr_s": t_first,
                "warm_asr_s": asr_s,
                "warm_asr_rtf": round(asr_s / max(0.1, audio_dur), 3),
                "total_pipeline_s": elapsed,
                "segments_detected": len(doc.segments),
                "segments_ref": len(ref_segs),
                "words_detected": sum(1 for w in doc.words if not w.is_punct),
                "cer": report.cer,
                "char_accuracy": report.char_accuracy,
                "substitutions": report.substitutions,
                "deletions": report.deletions,
                "insertions": report.insertions,
                "word_wer": report.word_wer,
                "pinyin_accuracy": report.pinyin_accuracy,
                "polyphone_accuracy": report.polyphone_accuracy,
                "polyphone_details": report.polyphone_details,
                "timestamp_start_mae_ms": report.timestamp_start_mae_ms,
                "timestamp_end_mae_ms": report.timestamp_end_mae_ms,
                "transcript_auto": [s.zh for s in doc.segments],
                "pinyin_auto": [s.pinyin for s in doc.segments],
                "vi_auto": [s.vi for s in doc.segments],
            }
            print(json.dumps({k: v for k, v in entry.items() if k != "polyphone_details"}, ensure_ascii=False, indent=2))
            results.append(entry)
        except Exception as exc:
            elapsed = round(time.perf_counter() - t0, 2)
            print(f"FAILED {eng} ({elapsed}s): {exc}", flush=True)
            results.append({"engine": eng, "error": str(exc), "elapsed_s": elapsed})

    out_report = {
        "audio_duration_s": audio_dur,
        "sample_mp4": str(mp4_path),
        "reference": ref_segs,
        "results": results,
    }
    (bench_dir / "benchmark_report.json").write_text(
        json.dumps(out_report, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return out_report


if __name__ == "__main__":
    chosen = sys.argv[1:] or ["funasr-paraformer", "funasr-sensevoice", "faster-whisper-small"]
    run_benchmark(chosen)
