"""Library API for running KittenTTS MLX models."""

from __future__ import annotations

import base64
import sys
import time
import uuid
from array import array
from dataclasses import dataclass, field
from pathlib import Path
from threading import Lock
from typing import Callable

from .catalog import DEFAULT_MODEL_ID, DEFAULT_VOICE, validate_model, validate_voice
from .runtime import configure_espeak_environment


@dataclass(frozen=True)
class SynthesisRequest:
    text: str
    model: str = DEFAULT_MODEL_ID
    voice: str = DEFAULT_VOICE
    speed: float = 1.0
    audio_format: str = "wav"
    file_prefix: str = "kitten"
    realtime: bool = False
    chunk_size: int | None = None


@dataclass(frozen=True)
class SynthesisResult:
    path: Path
    url: str
    model: str
    voice: str
    sample_rate: int
    samples: int
    duration: str
    elapsed_seconds: float
    timings: dict[str, float] = field(default_factory=dict)
    cached_model: bool = False


def _default_load_model(model_id: str):
    from mlx_audio.tts.utils import load_model

    return load_model(model_id)


def _default_write_audio(path, audio, sample_rate, format):
    from mlx_audio.audio_io import write

    write(path, audio, sample_rate, format=format)


def _validate_request(request: SynthesisRequest) -> tuple[str, str, str]:
    text = request.text.strip()
    if not text:
        raise ValueError("Text is required")
    model_id = validate_model(request.model)
    voice = validate_voice(request.voice)
    if not 0.5 <= request.speed <= 2.0:
        raise ValueError("Speed must be between 0.5 and 2.0")
    if request.audio_format not in {"wav", "flac"}:
        raise ValueError("Audio format must be wav or flac")
    if request.chunk_size is not None and not 40 <= request.chunk_size <= 400:
        raise ValueError("Chunk size must be between 40 and 400")
    return text, model_id, voice


def _audio_sample_count(audio) -> int:
    shape = getattr(audio, "shape", None)
    if shape:
        return int(shape[0])
    samples = getattr(audio, "samples", None)
    if samples is not None:
        return len(samples)
    try:
        return len(audio)
    except TypeError:
        return 0


def _flatten_audio_samples(value):
    samples = getattr(value, "samples", None)
    if samples is not None:
        value = samples
    elif hasattr(value, "tolist"):
        value = value.tolist()

    if isinstance(value, (str, bytes, bytearray)):
        raise TypeError("Audio samples must be numeric")

    try:
        iterator = iter(value)
    except TypeError:
        yield float(value)
        return

    for item in iterator:
        if isinstance(item, (list, tuple)) or hasattr(item, "tolist"):
            yield from _flatten_audio_samples(item)
        else:
            yield float(item)


def _float32_pcm_bytes(audio) -> tuple[bytes, int]:
    clipped = [max(-1.0, min(1.0, sample)) for sample in _flatten_audio_samples(audio)]
    pcm = array("f", clipped)
    if pcm.itemsize != 4:
        raise RuntimeError("This platform does not provide 32-bit float arrays")
    if sys.byteorder != "little":
        pcm.byteswap()
    return pcm.tobytes(), len(pcm)


def _join_audio_chunks(chunks: list):
    if len(chunks) == 1:
        return chunks[0]

    try:
        import mlx.core as mx

        return mx.concatenate(chunks, axis=0)
    except Exception:
        first = chunks[0]
        if hasattr(first, "samples"):
            combined = []
            for chunk in chunks:
                combined.extend(chunk.samples)
            return type(first)(combined)
        combined = []
        for chunk in chunks:
            combined.extend(chunk)
        return combined


def _safe_file_prefix(prefix: str) -> str:
    cleaned = "".join(ch if ch.isalnum() or ch in "-_" else "-" for ch in prefix)
    return cleaned.strip("-_") or "kitten"


def _generation_kwargs(request: SynthesisRequest, text: str, voice: str) -> dict:
    kwargs = {
        "text": text,
        "voice": voice,
        "speed": request.speed,
    }
    chunk_size = request.chunk_size
    if request.realtime and chunk_size is None:
        chunk_size = 120
    if chunk_size is not None:
        kwargs.update(
            {
                "chunk_size": chunk_size,
                "crossfade_ms": 15,
                "fade_out_ms": 120,
                "tail_silence_ms": 80,
            }
        )
    return kwargs


class SynthesisEngine:
    """Cached model runner used by the API and library convenience wrapper."""

    def __init__(
        self,
        *,
        load_model: Callable[[str], object] = _default_load_model,
        write_audio: Callable = _default_write_audio,
    ):
        self._load_model = load_model
        self._write_audio = write_audio
        self._models: dict[str, object] = {}
        self._warmed: set[tuple[str, str]] = set()
        self._lock = Lock()

    def _get_model(self, model_id: str) -> tuple[object, bool, float]:
        start = time.perf_counter()
        with self._lock:
            model = self._models.get(model_id)
            cached = model is not None
            if model is None:
                model = self._load_model(model_id)
                self._models[model_id] = model
        return model, cached, round(time.perf_counter() - start, 4)

    def warmup(self, model_id: str = DEFAULT_MODEL_ID, voice: str = DEFAULT_VOICE) -> dict:
        model_id = validate_model(model_id)
        voice = validate_voice(voice)
        configure_espeak_environment()
        start = time.perf_counter()
        model, cached, load_seconds = self._get_model(model_id)
        warm_key = (model_id, voice)
        warmed_now = False
        with self._lock:
            if warm_key not in self._warmed:
                list(
                    model.generate(
                        text="Warm up.",
                        voice=voice,
                        speed=1.0,
                        chunk_size=120,
                        fade_out_ms=80,
                        tail_silence_ms=40,
                    )
                )
                self._warmed.add(warm_key)
                warmed_now = True
        return {
            "model": model_id,
            "voice": voice,
            "cached_model": cached,
            "warmed_now": warmed_now,
            "model_load_seconds": load_seconds,
            "elapsed_seconds": round(time.perf_counter() - start, 3),
        }

    def synthesize_to_file(
        self,
        request: SynthesisRequest,
        output_dir: Path | str,
    ) -> SynthesisResult:
        text, model_id, voice = _validate_request(request)
        configure_espeak_environment()
        output_path = Path(output_dir)
        output_path.mkdir(parents=True, exist_ok=True)

        total_start = time.perf_counter()
        model, cached, model_load_seconds = self._get_model(model_id)

        generate_start = time.perf_counter()
        results = list(model.generate(**_generation_kwargs(request, text, voice)))
        generate_seconds = time.perf_counter() - generate_start
        if not results:
            raise RuntimeError("Model did not return any audio")

        audio_chunks = [result.audio for result in results]
        audio = _join_audio_chunks(audio_chunks)
        sample_rate = int(getattr(model, "sample_rate", 24000))
        sample_count = sum(_audio_sample_count(chunk) for chunk in audio_chunks)
        duration = getattr(results[-1], "audio_duration", "")

        file_name = f"{_safe_file_prefix(request.file_prefix)}-{uuid.uuid4().hex[:8]}.{request.audio_format}"
        file_path = output_path / file_name

        write_start = time.perf_counter()
        self._write_audio(file_path, audio, sample_rate, request.audio_format)
        write_seconds = time.perf_counter() - write_start
        total_seconds = time.perf_counter() - total_start

        return SynthesisResult(
            path=file_path,
            url=f"/outputs/{file_name}",
            model=model_id,
            voice=voice,
            sample_rate=sample_rate,
            samples=sample_count,
            duration=duration,
            elapsed_seconds=round(total_seconds, 3),
            cached_model=cached,
            timings={
                "model_load": round(model_load_seconds, 4),
                "generate": round(generate_seconds, 4),
                "audio_write": round(write_seconds, 4),
                "total": round(total_seconds, 4),
            },
        )

    def stream_to_files(self, request: SynthesisRequest, output_dir: Path | str):
        text, model_id, voice = _validate_request(request)
        configure_espeak_environment()
        output_path = Path(output_dir)
        output_path.mkdir(parents=True, exist_ok=True)

        total_start = time.perf_counter()
        yield {"type": "started", "model": model_id, "voice": voice}

        model, cached, model_load_seconds = self._get_model(model_id)
        yield {
            "type": "model_ready",
            "cached_model": cached,
            "model_load_seconds": model_load_seconds,
        }

        segment_count = 0
        sample_count = 0
        sample_rate = int(getattr(model, "sample_rate", 24000))
        for result in model.generate(**_generation_kwargs(request, text, voice)):
            file_name = (
                f"{_safe_file_prefix(request.file_prefix)}-"
                f"{uuid.uuid4().hex[:8]}-{segment_count:03d}.{request.audio_format}"
            )
            file_path = output_path / file_name
            write_start = time.perf_counter()
            self._write_audio(file_path, result.audio, sample_rate, request.audio_format)
            write_seconds = time.perf_counter() - write_start
            segment_samples = _audio_sample_count(result.audio)
            sample_count += segment_samples

            yield {
                "type": "segment",
                "segment_idx": segment_count,
                "audio_url": f"/outputs/{file_name}",
                "sample_rate": sample_rate,
                "samples": segment_samples,
                "duration": getattr(result, "audio_duration", ""),
                "write_seconds": round(write_seconds, 4),
            }
            segment_count += 1

        yield {
            "type": "complete",
            "segments": segment_count,
            "samples": sample_count,
            "sample_rate": sample_rate,
            "elapsed_seconds": round(time.perf_counter() - total_start, 3),
        }

    def stream_pcm(self, request: SynthesisRequest, output_dir: Path | str | None = None):
        text, model_id, voice = _validate_request(request)
        configure_espeak_environment()

        total_start = time.perf_counter()
        yield {"type": "started", "model": model_id, "voice": voice}

        model, cached, model_load_seconds = self._get_model(model_id)
        yield {
            "type": "model_ready",
            "cached_model": cached,
            "model_load_seconds": model_load_seconds,
        }

        segment_count = 0
        sample_count = 0
        sample_rate = int(getattr(model, "sample_rate", 24000))
        for result in model.generate(**_generation_kwargs(request, text, voice)):
            pcm_bytes, segment_samples = _float32_pcm_bytes(result.audio)
            sample_count += segment_samples
            yield {
                "type": "pcm",
                "segment_idx": segment_count,
                "encoding": "f32le-base64",
                "pcm": base64.b64encode(pcm_bytes).decode("ascii"),
                "sample_rate": sample_rate,
                "samples": segment_samples,
                "duration": getattr(result, "audio_duration", ""),
            }
            segment_count += 1

        yield {
            "type": "complete",
            "segments": segment_count,
            "samples": sample_count,
            "sample_rate": sample_rate,
            "elapsed_seconds": round(time.perf_counter() - total_start, 3),
        }


_DEFAULT_ENGINE = SynthesisEngine()


def synthesize_to_file(
    request: SynthesisRequest,
    output_dir: Path | str,
    *,
    load_model: Callable[[str], object] = _default_load_model,
    write_audio: Callable = _default_write_audio,
) -> SynthesisResult:
    """Generate speech and write it to an audio file."""
    if load_model is _default_load_model and write_audio is _default_write_audio:
        return _DEFAULT_ENGINE.synthesize_to_file(request, output_dir)
    return SynthesisEngine(load_model=load_model, write_audio=write_audio).synthesize_to_file(
        request,
        output_dir,
    )
