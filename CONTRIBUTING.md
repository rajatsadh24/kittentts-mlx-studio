# Contributing

Thanks for helping improve KittenTTS MLX Studio.

## Local Setup

```bash
brew install uv espeak-ng
uv sync --extra dev --python 3.12
uv run kittentts-mlx-studio --open
```

## Quality Checks

Before opening a pull request, run:

```bash
uv run pytest
node --test tests/test_audio_queue.mjs tests/test_pcm_player.mjs tests/test_app_realtime.mjs
node --check src/kittentts_mlx_studio/static/app.js
node --check src/kittentts_mlx_studio/static/audio_queue.js
node --check src/kittentts_mlx_studio/static/pcm_player.js
node --check src/kittentts_mlx_studio/static/pcm_worklet.js
python -m compileall -q src tests
```

For changes that affect actual audio output, also run a local hardware smoke test on an Apple Silicon Mac:

```bash
uv run kittentts-mlx-studio --output-dir outputs
```

Use `Nano FP32`, `Jasper`, and `Full file` first. Then test `Auto smooth`, `WebRTC`, and `PCM stream`.

## Pull Request Guidelines

- Keep behavior changes small and focused.
- Do not commit generated audio, model caches, virtual environments, or build output.
- Document new playback behavior in `README.md` and `docs/REALTIME.md`.
- Add or update tests for API, synthesis, WebRTC, PCM, and frontend route changes.
- Be explicit when a feature is experimental.

## Realtime Work

Realtime playback has multiple layers: model generation, PCM conversion, browser scheduling, and WebRTC transport. When changing it, include timing notes in the pull request so reviewers can tell whether a regression is model-side or playback-side.
