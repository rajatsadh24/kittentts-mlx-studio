# Realtime Architecture

KittenTTS MLX Studio exposes several playback routes because browser audio support and model generation behavior vary across environments.

## Playback Modes

| Mode | Endpoint | Purpose |
| --- | --- | --- |
| `Auto smooth` | Chooses WebRTC, PCM, then full file | Default user-facing path. |
| `WebRTC` | `POST /api/webrtc/offer` | Experimental receive-only audio track. |
| `PCM stream` | `POST /api/generate/pcm-stream` | Streams base64 float32 PCM over server-sent events. |
| `Full file` | `POST /api/generate` | Smoothest baseline. Renders one complete WAV or FLAC. |
| `Segments` | `POST /api/generate/stream` | Debug/legacy file-per-segment path. |

## Current Behavior

The frontend defaults to `Auto smooth`. It tries WebRTC first when the browser exposes `RTCPeerConnection` and `MediaStream`. If WebRTC cannot start, it tries PCM streaming. If browser realtime playback is unavailable, it falls back to one complete generated file.

The WebRTC server track waits for an explicit browser data-channel `start` message before generating audio. This avoids spending inference time until the browser is ready to play the remote audio track.

## Known Limitations

- Segment playback can sound stop-start because each segment is written as a separate audio file.
- WebRTC is experimental and currently optimized for local browser playback rather than multi-client streaming.
- PCM streaming still depends on browser audio APIs for scheduling.
- The first request can be slow because it may download model weights and initialize the model.
- True realtime speech requires a producer buffer that can stay ahead of the audio clock.

## Next Engineering Steps

1. Add a timing panel for request start, model ready, first audio produced, first audio heard, and total render time.
2. Add a server-side WebRTC jitter buffer so silence is only used during startup, not between generated chunks.
3. Keep the selected model and voice warm across requests.
4. Measure chunk boundaries from `mlx-audio` output and tune chunk size only after timing data is visible.
5. Keep `Full file` as the quality baseline while realtime routes improve.
