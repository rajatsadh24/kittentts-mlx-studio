# GitHub Launch Checklist

Use this checklist before making the repository public.

## Repository

- [ ] Replace `YOUR_USERNAME` in `README.md` with the real GitHub owner.
- [ ] Add a concise repository description.
- [ ] Add topics: `mlx`, `tts`, `apple-silicon`, `fastapi`, `kittentts`.
- [ ] Confirm `LICENSE` is correct for the project code.
- [ ] Confirm upstream model and dependency licenses are described accurately.
- [ ] Add screenshots or a short demo GIF after the UI settles.

## Local Verification

- [ ] `brew install uv espeak-ng`
- [ ] `uv sync --extra dev --python 3.12`
- [ ] `uv run pytest`
- [ ] `node --test tests/test_audio_queue.mjs tests/test_pcm_player.mjs tests/test_app_realtime.mjs`
- [ ] `python -m compileall -q src tests`
- [ ] `uv build`
- [ ] Run the web app and generate one `Nano FP32` `Jasper` sample with `Full file`.
- [ ] Try `Auto smooth`, `WebRTC`, and `PCM stream` after warmup.

## Public Messaging

- [ ] Say clearly that this uses upstream `mlx-audio`.
- [ ] Say clearly that realtime playback is experimental.
- [ ] Avoid promising production-grade realtime until timing and buffering are proven.
- [ ] Mention that generated files and model downloads stay local.

## First Release

- [ ] Tag `v0.1.0`.
- [ ] Include setup commands, smoke-test instructions, known limitations, and next steps in release notes.
- [ ] Attach a short demo video or screenshot if available.
