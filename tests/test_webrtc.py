import asyncio
import base64
from array import array

from kittentts_mlx_studio.synthesis import SynthesisRequest
from kittentts_mlx_studio.webrtc import KittenTTSAudioTrack


def _float32_base64(values):
    samples = array("f", values)
    return base64.b64encode(samples.tobytes()).decode("ascii")


class FakeEngine:
    def __init__(self):
        self.calls = 0

    def stream_pcm(self, request):
        self.calls += 1
        yield {
            "type": "pcm",
            "pcm": _float32_base64([0.1] * 960),
            "sample_rate": 48000,
            "samples": 960,
        }
        yield {"type": "complete", "segments": 1, "samples": 960, "sample_rate": 48000}


def test_webrtc_track_waits_for_explicit_start_before_generating_audio():
    async def run():
        engine = FakeEngine()
        track = KittenTTSAudioTrack(
            engine=engine,
            request=SynthesisRequest(text="Hello", realtime=True),
            output_sample_rate=48000,
        )

        await asyncio.sleep(0.05)
        assert engine.calls == 0

        track.start()
        frame = await asyncio.wait_for(track.recv(), timeout=2)

        assert engine.calls == 1
        assert frame.sample_rate == 48000
        assert frame.samples == 960
        track.stop()

    asyncio.run(run())
