"""Local speech-recognition adapter with word/segment timestamps and honest failure handling."""

from __future__ import annotations

import gc
import io
import logging
import math
import threading
import wave
from dataclasses import dataclass, field
from pathlib import Path
from typing import ClassVar, Literal, Protocol

import numpy as np

from app.core.config import Settings

logger = logging.getLogger(__name__)

TranscriptionStatus = Literal[
    "pending",
    "completed",
    "no_speech",
    "unsupported_language",
    "failed",
    "unavailable",
]
TimestampPrecision = Literal["word", "segment"]


@dataclass(frozen=True)
class TranscribedWordData:
    """Single word timing emitted by local speech recognition."""

    word: str
    start_ms: int
    end_ms: int
    confidence: float | None = None

    def to_dict(self) -> dict[str, object]:
        return {
            "word": self.word,
            "start_ms": self.start_ms,
            "end_ms": self.end_ms,
            "confidence": self.confidence,
        }


@dataclass(frozen=True)
class TranscribedSegmentData:
    """Ordered recognized segment paired with real start/end offsets."""

    seq: int
    text: str
    start_ms: int
    end_ms: int
    confidence: float | None = None
    timestamp_precision: TimestampPrecision = "segment"
    words: list[TranscribedWordData] = field(default_factory=list)


@dataclass(frozen=True)
class TranscriptionResult:
    """Structured output returned by an AudioTranscriptionProvider (never fabricates timestamps)."""

    status: TranscriptionStatus
    engine: str
    engine_version: str
    language: str | None = None
    language_probability: float | None = None
    error_message: str | None = None
    segments: list[TranscribedSegmentData] = field(default_factory=list)


class AudioTranscriptionProvider(Protocol):
    """Protocol separating local/offline ASR cleanly from SAFEFLOW's 5 LangGraph agents."""

    def transcribe(
        self,
        file_path: Path,
        *,
        file_extension: str,
        supported_languages: set[str],
    ) -> TranscriptionResult:
        """Transcribe audio at file_path or return an honest non-completed status."""
        ...


def _inspect_wav_is_silent(file_path: Path) -> bool:
    """Return True when a PCM WAV recording contains effectively silent frames."""
    try:
        with wave.open(str(file_path), "rb") as wf:
            sampwidth = wf.getsampwidth()
            frames = wf.getnframes()
            raw = wf.readframes(min(frames, 16000 * 120))
    except (wave.Error, EOFError, OSError):
        return False

    if not raw or sampwidth not in {1, 2, 4}:
        return False

    if sampwidth == 1:
        samples = np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0
        peak_scale = 128.0
    elif sampwidth == 2:
        samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32)
        peak_scale = 32768.0
    else:
        samples = np.frombuffer(raw, dtype=np.int32).astype(np.float32)
        peak_scale = 2147483648.0

    if samples.size == 0:
        return True
    normalized = samples / peak_scale
    rms = float(np.sqrt(np.mean(normalized * normalized)))
    peak = float(np.max(np.abs(normalized)))
    return rms < 0.0004 and peak < 0.002


def _decode_audio_to_float32(file_path: Path, sampling_rate: int = 16000) -> np.ndarray:
    """Decode audio via PyAV compatible with builds lacking av.open(..., metadata_errors=)."""
    import av  # type: ignore[import-untyped]
    from faster_whisper import audio as fw_audio  # type: ignore[import-untyped]

    resampler = av.audio.resampler.AudioResampler(
        format="s16",
        layout="mono",
        rate=sampling_rate,
    )
    raw_buffer = io.BytesIO()
    dtype: np.dtype[object] | None = None

    try:
        container = av.open(str(file_path), mode="r", metadata_errors="ignore")
    except TypeError:
        container = av.open(str(file_path), mode="r")

    try:
        with container:
            audio_streams = [s for s in container.streams if s.type == "audio"]
            if not audio_streams:
                return np.zeros((0,), dtype=np.float32)
            frames = container.decode(audio=0)
            frames = fw_audio._ignore_invalid_frames(frames)
            frames = fw_audio._group_frames(frames, 500000)
            frames = fw_audio._resample_frames(frames, resampler)
            for frame in frames:
                array = frame.to_ndarray()
                dtype = array.dtype
                raw_buffer.write(array)
    finally:
        del resampler
        gc.collect()

    if dtype is None or raw_buffer.tell() == 0:
        return np.zeros((0,), dtype=np.float32)

    audio = np.frombuffer(raw_buffer.getbuffer(), dtype=dtype)
    return (audio.astype(np.float32) / 32768.0).copy()


class FasterWhisperTranscriber:
    """Local CPU CTranslate2 faster-whisper adapter with word timestamps and Silero VAD."""

    _model_lock = threading.Lock()
    _cached_models: ClassVar[dict[tuple[str, str, bool], object]] = {}

    def __init__(
        self,
        *,
        model_name: str = "tiny.en",
        cache_dir: Path | None = None,
        local_files_only: bool = False,
        enabled: bool = True,
    ) -> None:
        self.model_name = model_name
        self.cache_dir = cache_dir
        self.local_files_only = local_files_only
        self.enabled = enabled

    def _get_engine_version(self) -> str:
        try:
            import faster_whisper  # type: ignore[import-untyped]

            return str(getattr(faster_whisper, "__version__", "unknown"))
        except ImportError:
            return "not_installed"
        except OSError:
            return "unavailable"

    def _load_model(self) -> object:
        cache_key = (
            self.model_name,
            str(self.cache_dir) if self.cache_dir else "",
            self.local_files_only,
        )
        with self._model_lock:
            existing = self._cached_models.get(cache_key)
            if existing is not None:
                return existing

            from faster_whisper import WhisperModel  # type: ignore[import-untyped]

            if self.cache_dir is not None:
                self.cache_dir.mkdir(parents=True, exist_ok=True)
            model = WhisperModel(
                self.model_name,
                device="cpu",
                compute_type="int8",
                download_root=str(self.cache_dir) if self.cache_dir else None,
                local_files_only=self.local_files_only,
            )
            self._cached_models[cache_key] = model
            return model

    def transcribe(
        self,
        file_path: Path,
        *,
        file_extension: str,
        supported_languages: set[str],
    ) -> TranscriptionResult:
        engine_version = self._get_engine_version()
        if not self.enabled:
            return TranscriptionResult(
                status="unavailable",
                engine="faster-whisper",
                engine_version=engine_version,
                error_message="Local ASR transcription is disabled by configuration (ASR_ENABLED=false).",
            )

        if file_extension == ".wav" and _inspect_wav_is_silent(file_path):
            logger.info("ASR skipped silent WAV recording (ext=%s)", file_extension)
            return TranscriptionResult(
                status="no_speech",
                engine="faster-whisper",
                engine_version=engine_version,
                error_message="Recording contains silence or insufficient signal energy for speech recognition.",
            )

        try:
            model = self._load_model()
        except ImportError:
            return TranscriptionResult(
                status="unavailable",
                engine="faster-whisper",
                engine_version="not_installed",
                error_message="faster-whisper package is not installed in this environment.",
            )
        except (OSError, RuntimeError, ValueError) as exc:
            err_msg = (
                "Local speech recognition model weights could not be loaded offline."
                if self.local_files_only
                else f"Speech recognition engine unavailable: {type(exc).__name__}"
            )
            logger.warning("ASR model initialization failed (%s)", type(exc).__name__)
            return TranscriptionResult(
                status="unavailable",
                engine="faster-whisper",
                engine_version=engine_version,
                error_message=err_msg,
            )

        try:
            audio_samples = _decode_audio_to_float32(file_path)
            if audio_samples.size == 0:
                return TranscriptionResult(
                    status="no_speech",
                    engine="faster-whisper",
                    engine_version=engine_version,
                    error_message="No decodable audio samples were found in the recording.",
                )
            segments_iter, info = model.transcribe(  # type: ignore[attr-defined]
                audio_samples,
                word_timestamps=True,
                vad_filter=True,
            )
            detected_lang = str(getattr(info, "language", "") or "").lower() or None
            lang_prob_raw = getattr(info, "language_probability", None)
            lang_prob = (
                round(float(lang_prob_raw), 4) if isinstance(lang_prob_raw, (int, float)) else None
            )

            if (
                supported_languages
                and detected_lang
                and detected_lang not in supported_languages
                and (lang_prob is None or lang_prob >= 0.5)
            ):
                logger.info(
                    "ASR rejected unsupported language=%s prob=%s",
                    detected_lang,
                    lang_prob,
                )
                return TranscriptionResult(
                    status="unsupported_language",
                    engine="faster-whisper",
                    engine_version=engine_version,
                    language=detected_lang,
                    language_probability=lang_prob,
                    error_message=(
                        f"Detected spoken language '{detected_lang}' is outside configured "
                        f"supported languages ({', '.join(sorted(supported_languages))})."
                    ),
                )

            parsed_segments: list[TranscribedSegmentData] = []
            for raw_seg in segments_iter:
                text = " ".join(str(getattr(raw_seg, "text", "") or "").split()).strip()
                if not text:
                    continue
                start_ms = max(0, round(float(getattr(raw_seg, "start", 0.0)) * 1000.0))
                end_ms = max(start_ms + 1, round(float(getattr(raw_seg, "end", 0.0)) * 1000.0))

                avg_logprob = getattr(raw_seg, "avg_logprob", None)
                seg_conf: float | None = None
                if isinstance(avg_logprob, (int, float)):
                    seg_conf = round(min(1.0, max(0.0, math.exp(float(avg_logprob)))), 4)

                word_entries: list[TranscribedWordData] = []
                for raw_w in getattr(raw_seg, "words", None) or []:
                    w_text = str(getattr(raw_w, "word", "") or "").strip()
                    if not w_text:
                        continue
                    w_start = max(start_ms, round(float(getattr(raw_w, "start", 0.0)) * 1000.0))
                    w_end = max(w_start + 1, round(float(getattr(raw_w, "end", 0.0)) * 1000.0))
                    w_prob_raw = getattr(raw_w, "probability", None)
                    w_prob = (
                        round(min(1.0, max(0.0, float(w_prob_raw))), 4)
                        if isinstance(w_prob_raw, (int, float))
                        else None
                    )
                    word_entries.append(
                        TranscribedWordData(
                            word=w_text,
                            start_ms=w_start,
                            end_ms=w_end,
                            confidence=w_prob,
                        )
                    )

                precision: TimestampPrecision = "word" if word_entries else "segment"
                parsed_segments.append(
                    TranscribedSegmentData(
                        seq=len(parsed_segments) + 1,
                        text=text,
                        start_ms=start_ms,
                        end_ms=end_ms,
                        confidence=seg_conf,
                        timestamp_precision=precision,
                        words=word_entries,
                    )
                )

            if not parsed_segments:
                return TranscriptionResult(
                    status="no_speech",
                    engine="faster-whisper",
                    engine_version=engine_version,
                    language=detected_lang,
                    language_probability=lang_prob,
                    error_message="No recognizable speech segments were detected in the audio.",
                )

            logger.info(
                "ASR completed safely: engine=faster-whisper model=%s segments=%d lang=%s",
                self.model_name,
                len(parsed_segments),
                detected_lang,
            )
            return TranscriptionResult(
                status="completed",
                engine="faster-whisper",
                engine_version=engine_version,
                language=detected_lang,
                language_probability=lang_prob,
                segments=parsed_segments,
            )
        except (OSError, RuntimeError, ValueError, TypeError) as exc:
            logger.warning("ASR transcription execution failed (%s)", type(exc).__name__)
            return TranscriptionResult(
                status="failed",
                engine="faster-whisper",
                engine_version=engine_version,
                error_message=f"Speech recognition failed while decoding audio: {type(exc).__name__}",
            )


def get_audio_transcriber(settings: Settings) -> AudioTranscriptionProvider:
    """Construct default local FasterWhisperTranscriber from application settings."""
    return FasterWhisperTranscriber(
        model_name=settings.asr_model_name,
        cache_dir=settings.resolved_asr_cache_dir,
        local_files_only=settings.asr_local_files_only,
        enabled=settings.asr_enabled,
    )
