# KittenTTS MLX Studio

Local Apple Silicon web studio and Python library for running KittenTTS MLX models through `mlx-audio`.

KittenTTS MLX Studio is a small, local-first wrapper around the `mlx-community` KittenTTS model family. It provides a FastAPI web app, a Python library API, runtime setup checks for `espeak-ng`, and experimental browser playback paths for lower-latency speech previews.

## Status

This is a `0.1.x` launch candidate.

- Target platform: macOS on Apple Silicon.
- Model runtime: upstream `mlx-audio`, not a source port of KittenTTS.
- Default model: `mlx-community/kitten-tts-nano-0.8`.
- Realtime playback: experimental. Use `Full file` for the smoothest baseline and `WebRTC` or `PCM stream` when testing low-latency paths.

## Features

- Local web UI for text input, model, voice, speed, format, playback route, playback, and download.
- Python library API for file generation, segment streaming, and float32 PCM streaming.
- Model warmup and in-process model cache.
- Runtime health panel for Python, MLX Audio, phonemizer, `espeak-ng`, browser playback support, and output path.
- Playback modes:
  - `Auto smooth`: tries WebRTC, then PCM streaming, then a complete audio file.
  - `WebRTC`: experimental browser receive-only audio track.
  - `PCM stream`: server-sent float32 PCM chunks scheduled by the browser.
  - `Full file`: generate one complete WAV or FLAC before playback.
  - `Segments`: debug/legacy endpoint that writes per-segment files.
- Supports Bella, Jasper, Luna, Bruno, Rosie, Hugo, Kiki, and Leo.
- Supports Nano, Micro, and Mini FP32, 8-bit, and 4-bit MLX model variants from `mlx-community`.

## Requirements

- Apple Silicon Mac.
- Python 3.10 or newer. Python 3.12 is recommended.
- Homebrew.
- `espeak-ng`.
- `uv` is recommended for setup.

```bash
brew install uv espeak-ng
```

## Quick Start

```bash
git clone https://github.com/rajatsadh24/kittentts-mlx-studio.git
cd kittentts-mlx-studio
uv sync --extra dev --python 3.12
uv run kittentts-mlx-studio --open
```

Then open:

```text
http://127.0.0.1:8765
```

The first generation downloads model files from Hugging Face into your normal local Hugging Face cache.

## Smoke Test

Use the web UI first with:

- Model: `Nano FP32`
- Voice: `Jasper`
- Playback: `Full file`
- Text: `Hello from KittenTTS running locally on MLX.`

Then try `Auto smooth` or `WebRTC` after the model is warm. If the browser cannot start realtime audio, the app falls back to a complete file.

## CLI

```bash
uv run kittentts-mlx-studio --help
```

Common options:

```bash
uv run kittentts-mlx-studio \
  --host 127.0.0.1 \
  --port 8765 \
  --output-dir outputs \
  --open
```

## Library Usage

Generate a complete audio file:

```python
from pathlib import Path

from kittentts_mlx_studio import SynthesisRequest, synthesize_to_file

result = synthesize_to_file(
    SynthesisRequest(
        text="Hello from local KittenTTS on MLX.",
        model="mlx-community/kitten-tts-nano-0.8",
        voice="Jasper",
        speed=1.0,
    ),
    output_dir=Path("outputs"),
)

print(result.path)
print(result.timings)
```

Stream segment files:

```python
from pathlib import Path

from kittentts_mlx_studio import SynthesisEngine, SynthesisRequest

engine = SynthesisEngine()
engine.warmup("mlx-community/kitten-tts-nano-0.8", "Jasper")

for event in engine.stream_to_files(
    SynthesisRequest(
        text="This writes segment files while generation continues.",
        model="mlx-community/kitten-tts-nano-0.8",
        voice="Jasper",
        realtime=True,
        chunk_size=120,
    ),
    output_dir=Path("outputs"),
):
    print(event)
```

Stream browser-style PCM:

```python
from kittentts_mlx_studio import SynthesisEngine, SynthesisRequest

engine = SynthesisEngine()

for event in engine.stream_pcm(
    SynthesisRequest(
        text="This streams raw PCM chunks for a realtime client.",
        model="mlx-community/kitten-tts-nano-0.8",
        voice="Jasper",
        realtime=True,
        chunk_size=120,
    )
):
    print(event["type"])
```

## Troubleshooting

If phonemizer cannot find `espeak-ng`, export the Homebrew paths:

```bash
export PHONEMIZER_ESPEAK_LIBRARY=/opt/homebrew/lib/libespeak-ng.dylib
export PHONEMIZER_ESPEAK_DATA_PATH=/opt/homebrew/share/espeak-ng-data
```

The app tries to set these automatically for `/opt/homebrew` and `/usr/local` installs.

If playback sounds stop-start, select `Full file` first. Segment playback is useful for debugging generation progress, but it is not the target path for smooth audio.

## Development

Run the Python tests:

```bash
uv run pytest
```

Run the browser-side JavaScript tests:

```bash
node --test tests/test_audio_queue.mjs tests/test_pcm_player.mjs tests/test_app_realtime.mjs
```

Check static JavaScript syntax:

```bash
node --check src/kittentts_mlx_studio/static/app.js
node --check src/kittentts_mlx_studio/static/audio_queue.js
node --check src/kittentts_mlx_studio/static/pcm_player.js
node --check src/kittentts_mlx_studio/static/pcm_worklet.js
```

## Docs

- [Realtime architecture](docs/REALTIME.md)
- [GitHub launch checklist](docs/LAUNCH_CHECKLIST.md)
- [Contributing](CONTRIBUTING.md)
- [Security](SECURITY.md)

## Repository Hygiene

Generated audio is written to `outputs/`, which is ignored by git. Local virtual environments, build artifacts, test caches, and generated package metadata are also ignored.

## License

MIT. Model weights, upstream model code, and `mlx-audio` retain their original licenses. This project is not affiliated with the KittenTTS or MLX Audio maintainers.
