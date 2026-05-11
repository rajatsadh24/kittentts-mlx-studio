import base64
import struct
from pathlib import Path

import pytest

from kittentts_mlx_studio.synthesis import (
    SynthesisEngine,
    SynthesisRequest,
    synthesize_to_file,
)


class FakeAudio:
    def __init__(self, samples):
        self.samples = samples
        self.shape = (len(samples),)


class FakeResult:
    def __init__(self, audio):
        self.audio = audio
        self.audio_duration = "00:00:00.250"
        self.audio_samples = {"samples": 6000, "samples-per-sec": 12000.0}


class FakeModel:
    sample_rate = 24000

    def __init__(self):
        self.calls = []

    def generate(self, **kwargs):
        self.calls.append(kwargs)
        yield FakeResult(FakeAudio([0.1, 0.2]))
        yield FakeResult(FakeAudio([0.3]))


def test_synthesize_to_file_loads_model_generates_audio_and_writes_file(tmp_path):
    fake_model = FakeModel()
    loaded = []
    written = []

    def load_model(model_id):
        loaded.append(model_id)
        return fake_model

    def write_audio(path, audio, sample_rate, format):
        written.append((Path(path), audio, sample_rate, format))
        Path(path).write_bytes(b"RIFF")

    request = SynthesisRequest(
        text="Hello from tests",
        model="mlx-community/kitten-tts-nano-0.8",
        voice="Jasper",
        speed=1.1,
    )

    result = synthesize_to_file(
        request,
        output_dir=tmp_path,
        load_model=load_model,
        write_audio=write_audio,
    )

    assert loaded == ["mlx-community/kitten-tts-nano-0.8"]
    assert fake_model.calls == [
        {"text": "Hello from tests", "voice": "Jasper", "speed": 1.1}
    ]
    assert written[0][0] == result.path
    assert written[0][2] == 24000
    assert written[0][3] == "wav"
    assert result.path.exists()
    assert result.duration == "00:00:00.250"
    assert result.sample_rate == 24000
    assert result.samples == 3
    assert set(result.timings) >= {"model_load", "generate", "audio_write", "total"}


def test_synthesize_to_file_rejects_empty_text(tmp_path):
    with pytest.raises(ValueError, match="Text is required"):
        synthesize_to_file(
            SynthesisRequest(text=" ", model="mlx-community/kitten-tts-nano-0.8", voice="Jasper"),
            output_dir=tmp_path,
        )


def test_synthesis_engine_reuses_loaded_model_between_requests(tmp_path):
    fake_model = FakeModel()
    loaded = []

    def load_model(model_id):
        loaded.append(model_id)
        return fake_model

    engine = SynthesisEngine(load_model=load_model, write_audio=lambda path, *_: Path(path).write_bytes(b"RIFF"))
    request = SynthesisRequest(
        text="Hello",
        model="mlx-community/kitten-tts-nano-0.8",
        voice="Jasper",
    )

    first = engine.synthesize_to_file(request, tmp_path)
    second = engine.synthesize_to_file(request, tmp_path)

    assert loaded == ["mlx-community/kitten-tts-nano-0.8"]
    assert first.cached_model is False
    assert second.cached_model is True


def test_synthesis_engine_warmup_loads_and_exercises_model_once():
    fake_model = FakeModel()
    loaded = []

    def load_model(model_id):
        loaded.append(model_id)
        return fake_model

    engine = SynthesisEngine(load_model=load_model, write_audio=lambda *_: None)

    first = engine.warmup("mlx-community/kitten-tts-nano-0.8", "Jasper")
    second = engine.warmup("mlx-community/kitten-tts-nano-0.8", "Jasper")

    assert loaded == ["mlx-community/kitten-tts-nano-0.8"]
    assert first["cached_model"] is False
    assert second["cached_model"] is True
    assert len(fake_model.calls) == 1


def test_stream_to_files_yields_started_segment_and_complete_events(tmp_path):
    fake_model = FakeModel()

    engine = SynthesisEngine(
        load_model=lambda _: fake_model,
        write_audio=lambda path, *_: Path(path).write_bytes(b"RIFF"),
    )

    events = list(
        engine.stream_to_files(
            SynthesisRequest(
                text="Hello",
                model="mlx-community/kitten-tts-nano-0.8",
                voice="Jasper",
                chunk_size=120,
            ),
            tmp_path,
        )
    )

    assert [event["type"] for event in events] == [
        "started",
        "model_ready",
        "segment",
        "segment",
        "complete",
    ]
    assert events[2]["audio_url"].startswith("/outputs/")
    assert events[-1]["segments"] == 2


def test_stream_pcm_yields_base64_float32_chunks_without_writing_files(tmp_path):
    fake_model = FakeModel()
    written = []
    engine = SynthesisEngine(
        load_model=lambda _: fake_model,
        write_audio=lambda *args: written.append(args),
    )

    events = list(
        engine.stream_pcm(
            SynthesisRequest(
                text="Hello",
                model="mlx-community/kitten-tts-nano-0.8",
                voice="Jasper",
                realtime=True,
                chunk_size=120,
            ),
            tmp_path,
        )
    )

    assert [event["type"] for event in events] == [
        "started",
        "model_ready",
        "pcm",
        "pcm",
        "complete",
    ]
    first_pcm = events[2]
    decoded = base64.b64decode(first_pcm["pcm"])
    assert first_pcm["encoding"] == "f32le-base64"
    assert first_pcm["sample_rate"] == 24000
    assert first_pcm["samples"] == 2
    assert struct.unpack("<2f", decoded) == pytest.approx((0.1, 0.2))
    assert len(decoded) == first_pcm["samples"] * 4
    assert events[-1]["segments"] == 2
    assert events[-1]["samples"] == 3
    assert written == []
