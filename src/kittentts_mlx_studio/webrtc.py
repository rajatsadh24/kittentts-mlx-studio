"""Experimental WebRTC transport for realtime KittenTTS playback."""

from __future__ import annotations

import asyncio
import base64
import sys
import threading
from array import array
from fractions import Fraction
from typing import Any

from .synthesis import SynthesisEngine, SynthesisRequest

try:
    from aiortc import MediaStreamTrack, RTCPeerConnection, RTCSessionDescription
    from aiortc.mediastreams import MediaStreamError
    from av import AudioFrame
except Exception:  # pragma: no cover - exercised by runtime availability checks
    MediaStreamTrack = object
    RTCPeerConnection = None
    RTCSessionDescription = None
    MediaStreamError = RuntimeError
    AudioFrame = None


class WebRtcUnavailable(RuntimeError):
    """Raised when the optional WebRTC runtime is unavailable."""


def _require_webrtc_runtime() -> None:
    if RTCPeerConnection is None or RTCSessionDescription is None or AudioFrame is None:
        raise WebRtcUnavailable("WebRTC support requires the aiortc dependency")


def _decode_float32_le(payload: str) -> list[float]:
    data = base64.b64decode(payload)
    samples = array("f")
    samples.frombytes(data)
    if sys.byteorder != "little":
        samples.byteswap()
    return samples.tolist()


def _resample_linear(samples: list[float], source_rate: int, target_rate: int) -> list[float]:
    if not samples or source_rate == target_rate:
        return samples
    output_length = max(1, round(len(samples) * (target_rate / source_rate)))
    scale = source_rate / target_rate
    output = []
    for index in range(output_length):
        source_index = index * scale
        left = int(source_index)
        right = min(left + 1, len(samples) - 1)
        blend = source_index - left
        output.append(samples[left] * (1 - blend) + samples[right] * blend)
    return output


def _float_samples_to_s16le(samples: list[float]) -> bytes:
    pcm = array("h")
    pcm.extend(max(-32768, min(32767, round(sample * 32767))) for sample in samples)
    if sys.byteorder != "little":
        pcm.byteswap()
    return pcm.tobytes()


class KittenTTSAudioTrack(MediaStreamTrack):
    """A receive-only WebRTC audio track backed by KittenTTS PCM chunks."""

    kind = "audio"

    def __init__(
        self,
        *,
        engine: SynthesisEngine,
        request: SynthesisRequest,
        output_sample_rate: int = 48000,
        frame_duration_seconds: float = 0.02,
    ):
        _require_webrtc_runtime()
        super().__init__()
        self.engine = engine
        self.request = request
        self.sample_rate = output_sample_rate
        self.frame_samples = int(output_sample_rate * frame_duration_seconds)
        self._timestamp = 0
        self._loop = asyncio.get_running_loop()
        self._queue: asyncio.Queue[bytes | Exception | None] = asyncio.Queue(maxsize=64)
        self._stopped = threading.Event()
        self._producer: threading.Thread | None = None

    def _queue_threadsafe(self, item: bytes | Exception | None) -> None:
        if self._stopped.is_set() and item is not None:
            return
        future = asyncio.run_coroutine_threadsafe(self._queue.put(item), self._loop)
        try:
            future.result(timeout=10)
        except Exception:
            self._stopped.set()

    def _produce_audio(self) -> None:
        pending: list[float] = []
        try:
            for event in self.engine.stream_pcm(self.request):
                if self._stopped.is_set():
                    return
                if event.get("type") != "pcm":
                    continue
                samples = _decode_float32_le(event["pcm"])
                samples = _resample_linear(
                    samples,
                    int(event.get("sample_rate") or self.sample_rate),
                    self.sample_rate,
                )
                pending.extend(samples)
                while len(pending) >= self.frame_samples:
                    frame_samples = pending[: self.frame_samples]
                    del pending[: self.frame_samples]
                    self._queue_threadsafe(_float_samples_to_s16le(frame_samples))

            if pending and not self._stopped.is_set():
                pending.extend([0.0] * (self.frame_samples - len(pending)))
                self._queue_threadsafe(_float_samples_to_s16le(pending))
            self._queue_threadsafe(None)
        except Exception as exc:
            self._queue_threadsafe(exc)
            self._queue_threadsafe(None)

    def start(self) -> None:
        if self._producer is not None:
            return
        self._producer = threading.Thread(target=self._produce_audio, daemon=True)
        self._producer.start()

    async def recv(self):
        item = await self._queue.get()
        if isinstance(item, Exception):
            raise item
        if item is None:
            raise MediaStreamError

        frame = AudioFrame(format="s16", layout="mono", samples=self.frame_samples)
        frame.planes[0].update(item)
        frame.sample_rate = self.sample_rate
        frame.pts = self._timestamp
        frame.time_base = Fraction(1, self.sample_rate)
        self._timestamp += self.frame_samples
        return frame

    def stop(self) -> None:
        self._stopped.set()
        try:
            self._loop.call_soon_threadsafe(self._queue.put_nowait, None)
        except Exception:
            pass
        super().stop()


async def create_webrtc_answer(
    *,
    sdp: str,
    type: str,
    request: SynthesisRequest,
    engine: SynthesisEngine,
    peer_store: set[Any] | None = None,
) -> dict[str, str]:
    """Create an SDP answer for a browser receive-only WebRTC audio offer."""
    _require_webrtc_runtime()
    peer_store = peer_store if peer_store is not None else set()
    pc = RTCPeerConnection()
    peer_store.add(pc)
    track = KittenTTSAudioTrack(engine=engine, request=request)
    pc.addTrack(track)

    @pc.on("datachannel")
    def on_datachannel(channel):
        @channel.on("message")
        def on_message(message):
            if message == "start" or (
                isinstance(message, str) and '"type":"start"' in message.replace(" ", "")
            ):
                track.start()

    @pc.on("connectionstatechange")
    async def on_connectionstatechange():
        if pc.connectionState == "closed":
            track.stop()
            peer_store.discard(pc)
        elif pc.connectionState in {"failed", "disconnected"}:
            track.stop()
            peer_store.discard(pc)
            await pc.close()

    await pc.setRemoteDescription(RTCSessionDescription(sdp=sdp, type=type))
    answer = await pc.createAnswer()
    await pc.setLocalDescription(answer)
    return {"sdp": pc.localDescription.sdp, "type": pc.localDescription.type}
