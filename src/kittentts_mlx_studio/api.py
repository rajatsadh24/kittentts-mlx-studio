"""FastAPI application for KittenTTS MLX Studio."""

from __future__ import annotations

import json
from contextlib import asynccontextmanager
from inspect import isawaitable
from pathlib import Path
from typing import Callable

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

from .catalog import (
    DEFAULT_MODEL_ID,
    DEFAULT_VOICE,
    model_options,
    validate_model,
    validate_voice,
    voice_options,
)
from .runtime import runtime_status
from .synthesis import SynthesisEngine, SynthesisRequest, SynthesisResult, synthesize_to_file


class GenerateRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1200)
    model: str = DEFAULT_MODEL_ID
    voice: str = DEFAULT_VOICE
    speed: float = Field(default=1.0, ge=0.5, le=2.0)
    audio_format: str = "wav"
    realtime: bool = False
    chunk_size: int | None = Field(default=None, ge=40, le=400)

    @field_validator("text")
    @classmethod
    def require_non_empty_text(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Text is required")
        return value

    @field_validator("model")
    @classmethod
    def require_known_model(cls, value: str) -> str:
        return validate_model(value)

    @field_validator("voice")
    @classmethod
    def require_known_voice(cls, value: str) -> str:
        return validate_voice(value)

    @field_validator("audio_format")
    @classmethod
    def require_supported_audio_format(cls, value: str) -> str:
        if value not in {"wav", "flac"}:
            raise ValueError("Audio format must be wav or flac")
        return value


class GenerateResponse(BaseModel):
    audio_url: str
    model: str
    voice: str
    sample_rate: int
    samples: int
    duration: str
    elapsed_seconds: float
    cached_model: bool = False
    timings: dict[str, float] = Field(default_factory=dict)


class WarmupRequest(BaseModel):
    model: str = DEFAULT_MODEL_ID
    voice: str = DEFAULT_VOICE

    @field_validator("model")
    @classmethod
    def require_known_model(cls, value: str) -> str:
        return validate_model(value)

    @field_validator("voice")
    @classmethod
    def require_known_voice(cls, value: str) -> str:
        return validate_voice(value)


class WebRtcOfferRequest(GenerateRequest):
    sdp: str = Field(min_length=1)
    type: str = "offer"

    @field_validator("type")
    @classmethod
    def require_offer_type(cls, value: str) -> str:
        if value != "offer":
            raise ValueError("WebRTC request type must be offer")
        return value


class WebRtcAnswerResponse(BaseModel):
    sdp: str
    type: str


def _to_synthesis_request(request: GenerateRequest) -> SynthesisRequest:
    return SynthesisRequest(
        text=request.text,
        model=request.model,
        voice=request.voice,
        speed=request.speed,
        audio_format=request.audio_format,
        realtime=request.realtime,
        chunk_size=request.chunk_size,
    )


def _sse_event(payload: dict) -> str:
    return f"data: {json.dumps(payload)}\n\n"


def create_app(
    *,
    output_dir: Path | str | None = None,
    synthesize: Callable[[SynthesisRequest, Path], SynthesisResult] = synthesize_to_file,
    stream_synthesize: Callable[[SynthesisRequest, Path], object] | None = None,
    stream_pcm_synthesize: Callable[[SynthesisRequest, Path], object] | None = None,
    webrtc_answer: Callable[[str, str, SynthesisRequest], object] | None = None,
    warmup: Callable[[str, str], dict] | None = None,
) -> FastAPI:
    """Create the web/API app."""
    package_dir = Path(__file__).parent
    static_dir = package_dir / "static"
    output_path = Path(output_dir or Path.cwd() / "outputs").resolve()
    output_path.mkdir(parents=True, exist_ok=True)
    engine = SynthesisEngine()
    if synthesize is synthesize_to_file:
        synthesize = engine.synthesize_to_file
    if stream_synthesize is None:
        stream_synthesize = engine.stream_to_files
    if stream_pcm_synthesize is None:
        stream_pcm_synthesize = engine.stream_pcm
    if warmup is None:
        warmup = engine.warmup

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        yield
        peers = list(app.state.webrtc_peers)
        for peer in peers:
            await peer.close()
        app.state.webrtc_peers.clear()

    app = FastAPI(
        title="KittenTTS MLX Studio",
        description="Local web studio for KittenTTS MLX models on Apple Silicon Macs.",
        version="0.1.0",
        lifespan=lifespan,
    )
    app.state.webrtc_peers = set()

    app.mount("/outputs", StaticFiles(directory=output_path), name="outputs")

    async def answer_webrtc_offer(sdp: str, type: str, request: SynthesisRequest):
        if webrtc_answer is not None:
            result = webrtc_answer(sdp, type, request)
            if isawaitable(result):
                result = await result
            return result

        from .webrtc import WebRtcUnavailable, create_webrtc_answer

        try:
            return await create_webrtc_answer(
                sdp=sdp,
                type=type,
                request=request,
                engine=engine,
                peer_store=app.state.webrtc_peers,
            )
        except WebRtcUnavailable:
            raise

    @app.get("/api/health")
    def health():
        status = runtime_status()
        status["output_dir"] = str(output_path)
        return status

    @app.get("/api/options")
    def options():
        return {
            "default_model": DEFAULT_MODEL_ID,
            "default_voice": DEFAULT_VOICE,
            "models": model_options(),
            "voices": voice_options(),
            "formats": ["wav", "flac"],
        }

    @app.post("/api/generate", response_model=GenerateResponse)
    def generate(request: GenerateRequest):
        try:
            result = synthesize(_to_synthesis_request(request), output_path)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc

        return GenerateResponse(
            audio_url=result.url,
            model=result.model,
            voice=result.voice,
            sample_rate=result.sample_rate,
            samples=result.samples,
            duration=result.duration,
            elapsed_seconds=result.elapsed_seconds,
            cached_model=result.cached_model,
            timings=result.timings,
        )

    @app.post("/api/warmup")
    def warmup_model(request: WarmupRequest):
        try:
            return warmup(request.model, request.voice)
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc

    @app.post("/api/generate/stream")
    def generate_stream(request: GenerateRequest):
        def events():
            try:
                for event in stream_synthesize(_to_synthesis_request(request), output_path):
                    yield _sse_event(event)
            except Exception as exc:
                yield _sse_event({"type": "error", "detail": str(exc)})

        return StreamingResponse(events(), media_type="text/event-stream")

    @app.post("/api/generate/pcm-stream")
    def generate_pcm_stream(request: GenerateRequest):
        def events():
            try:
                for event in stream_pcm_synthesize(_to_synthesis_request(request), output_path):
                    yield _sse_event(event)
            except Exception as exc:
                yield _sse_event({"type": "error", "detail": str(exc)})

        return StreamingResponse(events(), media_type="text/event-stream")

    @app.post("/api/webrtc/offer", response_model=WebRtcAnswerResponse)
    async def webrtc_offer(request: WebRtcOfferRequest):
        try:
            return await answer_webrtc_offer(
                request.sdp,
                request.type,
                _to_synthesis_request(request),
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except Exception as exc:
            detail = str(exc)
            status_code = 503 if "WebRTC support requires" in detail else 500
            raise HTTPException(status_code=status_code, detail=detail) from exc

    @app.get("/")
    def index():
        return FileResponse(static_dir / "index.html")

    app.mount("/", StaticFiles(directory=static_dir), name="static")
    return app
