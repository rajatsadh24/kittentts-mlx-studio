from pathlib import Path

from fastapi.testclient import TestClient

from kittentts_mlx_studio.api import create_app
from kittentts_mlx_studio.synthesis import SynthesisResult


def test_health_reports_runtime_status():
    app = create_app()
    client = TestClient(app)

    response = client.get("/api/health")

    assert response.status_code == 200
    payload = response.json()
    assert payload["ok"] is True
    assert "espeak" in payload
    assert "mlx_audio_available" in payload


def test_options_returns_models_and_voices():
    app = create_app()
    client = TestClient(app)

    response = client.get("/api/options")

    assert response.status_code == 200
    payload = response.json()
    assert payload["default_model"] == "mlx-community/kitten-tts-nano-0.8"
    assert any(model["label"] == "Nano FP32" for model in payload["models"])
    assert {"id": "Jasper", "label": "Jasper"} in payload["voices"]


def test_generate_validates_request_and_returns_audio_url(tmp_path):
    def fake_synthesize(request, output_dir):
        path = Path(output_dir) / "test.wav"
        path.write_bytes(b"RIFF")
        return SynthesisResult(
            path=path,
            url="/outputs/test.wav",
            model=request.model,
            voice=request.voice,
            sample_rate=24000,
            samples=4,
            duration="00:00:00.001",
            elapsed_seconds=0.01,
        )

    app = create_app(output_dir=tmp_path, synthesize=fake_synthesize)
    client = TestClient(app)

    response = client.post(
        "/api/generate",
        json={
            "text": "Hello",
            "model": "mlx-community/kitten-tts-nano-0.8",
            "voice": "Jasper",
            "speed": 1.0,
        },
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["audio_url"] == "/outputs/test.wav"
    assert payload["voice"] == "Jasper"


def test_warmup_endpoint_loads_default_model(tmp_path):
    def fake_warmup(model, voice):
        return {
            "model": model,
            "voice": voice,
            "cached_model": False,
            "elapsed_seconds": 0.01,
        }

    app = create_app(output_dir=tmp_path, warmup=fake_warmup)
    client = TestClient(app)

    response = client.post(
        "/api/warmup",
        json={"model": "mlx-community/kitten-tts-nano-0.8", "voice": "Jasper"},
    )

    assert response.status_code == 200
    assert response.json()["cached_model"] is False


def test_generate_stream_returns_sse_segment_events(tmp_path):
    def fake_stream(request, output_dir):
        yield {"type": "started", "model": request.model, "voice": request.voice}
        yield {"type": "segment", "audio_url": "/outputs/one.wav", "segment_idx": 0}
        yield {"type": "complete", "segments": 1}

    app = create_app(output_dir=tmp_path, stream_synthesize=fake_stream)
    client = TestClient(app)

    response = client.post(
        "/api/generate/stream",
        json={
            "text": "Hello",
            "model": "mlx-community/kitten-tts-nano-0.8",
            "voice": "Jasper",
            "speed": 1.0,
            "realtime": True,
        },
    )

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert '"type": "segment"' in response.text


def test_generate_pcm_stream_returns_sse_pcm_events(tmp_path):
    def fake_pcm_stream(request, output_dir):
        assert output_dir == tmp_path
        yield {"type": "started", "model": request.model, "voice": request.voice}
        yield {
            "type": "pcm",
            "encoding": "f32le-base64",
            "pcm": "AAAAAA==",
            "sample_rate": 24000,
            "samples": 1,
            "segment_idx": 0,
        }
        yield {"type": "complete", "segments": 1, "samples": 1}

    app = create_app(output_dir=tmp_path, stream_pcm_synthesize=fake_pcm_stream)
    client = TestClient(app)

    response = client.post(
        "/api/generate/pcm-stream",
        json={
            "text": "Hello",
            "model": "mlx-community/kitten-tts-nano-0.8",
            "voice": "Jasper",
            "speed": 1.0,
            "realtime": True,
            "chunk_size": 120,
        },
    )

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert '"type": "pcm"' in response.text
    assert '"encoding": "f32le-base64"' in response.text


def test_webrtc_offer_returns_sdp_answer(tmp_path):
    async def fake_webrtc_answer(sdp, type, request):
        assert sdp == "offer-sdp"
        assert type == "offer"
        assert request.text == "Hello"
        assert request.realtime is True
        return {"sdp": "answer-sdp", "type": "answer"}

    app = create_app(output_dir=tmp_path, webrtc_answer=fake_webrtc_answer)
    client = TestClient(app)

    response = client.post(
        "/api/webrtc/offer",
        json={
            "sdp": "offer-sdp",
            "type": "offer",
            "text": "Hello",
            "model": "mlx-community/kitten-tts-nano-0.8",
            "voice": "Jasper",
            "speed": 1.0,
            "realtime": True,
            "chunk_size": 120,
        },
    )

    assert response.status_code == 200
    assert response.json() == {"sdp": "answer-sdp", "type": "answer"}


def test_generate_rejects_unknown_voice(tmp_path):
    app = create_app(output_dir=tmp_path)
    client = TestClient(app)

    response = client.post(
        "/api/generate",
        json={
            "text": "Hello",
            "model": "mlx-community/kitten-tts-nano-0.8",
            "voice": "Unknown",
            "speed": 1.0,
        },
    )

    assert response.status_code == 422
