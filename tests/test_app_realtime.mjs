import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

function fakeElement(selector, behavior = {}, values = {}) {
  const listeners = {};
  return {
    selector,
    value:
      (values[selector] ??
        {
          "#text": "Hello",
          "#model": "mlx-community/kitten-tts-nano-0.8",
          "#voice": "Jasper",
          "#speed": "1",
          "#transport-mode": "auto",
          "#chunk-size": "120",
          "#audio-format": "wav",
        }[selector]) || "",
    checked: selector === "#realtime",
    disabled: false,
    hidden: false,
    textContent: "",
    className: "",
    innerHTML: "",
    children: [],
    addEventListener(name, callback) {
      listeners[name] = listeners[name] || [];
      listeners[name].push(callback);
    },
    appendChild(child) {
      this.children.push(child);
    },
    async play() {
      if (selector === "#audio" && behavior.audioPlayReject) {
        throw new Error("playback blocked");
      }
      for (const callback of listeners.play || []) {
        callback();
      }
      if (!(selector === "#audio" && behavior.audioNoPlayingEvent)) {
        for (const callback of listeners.playing || []) {
          callback();
        }
      }
    },
    removeAttribute(name) {
      delete this[name];
    },
  };
}

function streamResponse(events) {
  const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  const bytes = new TextEncoder().encode(body);
  let sent = false;
  return {
    ok: true,
    body: {
      getReader() {
        return {
          async read() {
            if (sent) {
              return {done: true};
            }
            sent = true;
            return {done: false, value: bytes};
          },
        };
      },
    },
  };
}

async function loadAppSandbox(overrides = {}) {
  const source = await readFile(
    new URL("../src/kittentts_mlx_studio/static/app.js", import.meta.url),
    "utf8",
  );
  const elements = new Map();
  const fetches = [];
  const requests = [];
  const remoteDescriptions = [];
  const dataChannelMessages = [];
  const behavior = overrides.behavior || {};
  const values = overrides.values || {};
  const sandbox = {
    console,
    TextDecoder,
    TextEncoder,
    document: {
      querySelector(selector) {
        if (!elements.has(selector)) {
          elements.set(selector, fakeElement(selector, behavior, values));
        }
        return elements.get(selector);
      },
      createElement(tag) {
        return fakeElement(tag, behavior, values);
      },
    },
    MediaStream: class {
      constructor() {
        this.tracks = [];
      }
      addTrack(track) {
        this.tracks.push(track);
      }
    },
    fetch: async (url, options = {}) => {
      fetches.push(url);
      requests.push({url, body: options.body ? JSON.parse(options.body) : null});
      if (url === "/api/webrtc/offer") {
        return {
          ok: true,
          async json() {
            return {sdp: "answer-sdp", type: "answer"};
          },
        };
      }
      if (url === "/api/generate") {
        return {
          ok: true,
          async json() {
            return {
              audio_url: "/outputs/full.wav",
              model: "mlx-community/kitten-tts-nano-0.8",
              voice: "Jasper",
              sample_rate: 24000,
              samples: 24000,
              duration: "00:00:01.000",
              elapsed_seconds: 0.5,
              cached_model: true,
              timings: {},
            };
          },
        };
      }
      if (url === "/api/generate/pcm-stream") {
        return streamResponse([
          {type: "started"},
          {type: "model_ready", cached_model: true},
          {
            type: "pcm",
            segment_idx: 0,
            encoding: "f32le-base64",
            pcm: "AAAAAA==",
            sample_rate: 24000,
            samples: 1,
          },
          {
            type: "complete",
            segments: 1,
            samples: 1,
            sample_rate: 24000,
            elapsed_seconds: 0.01,
          },
        ]);
      }
      if (url === "/api/generate/stream") {
        return streamResponse([
          {type: "started"},
          {
            type: "complete",
            segments: 0,
            samples: 0,
            sample_rate: 24000,
            elapsed_seconds: 0.01,
          },
        ]);
      }
      return {
        ok: true,
        async json() {
          if (url === "/api/options") {
            return {default_model: "", default_voice: "", models: [], voices: []};
          }
          if (url === "/api/health") {
            return {ok: true, espeak: {}, mlx_audio_available: true, phonemizer_available: true};
          }
          return {cached_model: true};
        },
      };
    },
    window: {
      KittenAppTestMode: true,
      KittenAppWebRtcStartTimeoutMs: 20,
      RTCPeerConnection: class {
        constructor() {
          this.localDescription = {sdp: "offer-sdp", type: "offer"};
          this.iceGatheringState = "complete";
          this.connectionState = "new";
          this.listeners = {};
          this.ontrack = null;
          this.dataChannel = null;
        }
        createDataChannel(label) {
          this.dataChannel = {
            label,
            readyState: "connecting",
            onopen: null,
            send(message) {
              dataChannelMessages.push(JSON.parse(message));
            },
            addEventListener(name, callback) {
              if (name === "open") {
                this.onopen = callback;
              }
            },
          };
          return this.dataChannel;
        }
        addTransceiver(kind, options) {
          this.transceiver = {kind, options};
        }
        async createOffer() {
          return {sdp: "offer-sdp", type: "offer"};
        }
        async setLocalDescription(description) {
          this.localDescription = description;
        }
        async setRemoteDescription(description) {
          remoteDescriptions.push(description);
          this.remoteDescription = description;
          this.ontrack?.({track: {kind: "audio"}});
          if (this.dataChannel) {
            this.dataChannel.readyState = "open";
            this.dataChannel.onopen?.();
          }
        }
        addEventListener(name, callback) {
          this.listeners[name] = callback;
        }
        close() {
          this.closed = true;
        }
      },
      KittenPcmPlayer: {
        hasRealtimePcmSupport: () => true,
        createRealtimePcmPlayer: () => ({
          async start() {
            throw new Error("Web Audio playback is not available in this browser");
          },
          close() {},
        }),
      },
      KittenAudioQueue: {
        GaplessAudioQueue: class {
          async start() {}
          mode() {
            return "audio-element";
          }
          async push() {}
        },
      },
      ...overrides.window,
    },
  };
  sandbox.globalThis = sandbox;
  sandbox.window.MediaStream = sandbox.MediaStream;
  sandbox.window.setTimeout = setTimeout;
  sandbox.window.clearTimeout = clearTimeout;
  vm.runInNewContext(source, sandbox);
  return {sandbox, fetches, requests, remoteDescriptions, dataChannelMessages};
}

test("generateRealtimeAudio tries WebRTC before PCM or segment streaming", async () => {
  const {sandbox, fetches, requests, remoteDescriptions, dataChannelMessages} =
    await loadAppSandbox();

  await sandbox.window.KittenApp.generateRealtimeAudio();

  assert(fetches.includes("/api/webrtc/offer"));
  assert(!fetches.includes("/api/generate/pcm-stream"));
  assert(!fetches.includes("/api/generate/stream"));
  assert.deepEqual(remoteDescriptions, [{sdp: "answer-sdp", type: "answer"}]);
  assert.deepEqual(dataChannelMessages, [{type: "start"}]);
  const offerRequest = requests.find((request) => request.url === "/api/webrtc/offer");
  assert.equal(offerRequest.body.realtime, false);
  assert.equal("chunk_size" in offerRequest.body, false);
});

test("generateRealtimeAudio sends smooth PCM request without chunk size", async () => {
  const {sandbox, fetches, requests} = await loadAppSandbox({
    window: {
      RTCPeerConnection: undefined,
      KittenPcmPlayer: {
        hasRealtimePcmSupport: () => true,
        createRealtimePcmPlayer: () => ({
          async start() {},
          pushBase64() {},
          mode() {
            return "test-pcm";
          },
          close() {},
        }),
      },
    },
  });

  await sandbox.window.KittenApp.generateRealtimeAudio();

  assert(fetches.includes("/api/generate/pcm-stream"));
  const pcmRequest = requests.find((request) => request.url === "/api/generate/pcm-stream");
  assert.equal(pcmRequest.body.realtime, false);
  assert.equal("chunk_size" in pcmRequest.body, false);
});

test("generateRealtimeAudio falls back to a complete file when PCM playback cannot start", async () => {
  const {sandbox, fetches, requests} = await loadAppSandbox({
    window: {RTCPeerConnection: undefined},
  });

  await sandbox.window.KittenApp.generateRealtimeAudio();

  assert(fetches.includes("/api/generate"));
  assert(!fetches.includes("/api/generate/stream"));
  assert(!fetches.includes("/api/generate/pcm-stream"));
  const fileRequest = requests.find((request) => request.url === "/api/generate");
  assert.equal(fileRequest.body.realtime, false);
  assert.equal("chunk_size" in fileRequest.body, false);
});

test("generateRealtimeAudio falls back to a complete file when WebRTC media never starts playing", async () => {
  const {sandbox, fetches, requests} = await loadAppSandbox({
    behavior: {audioPlayReject: true},
  });

  await sandbox.window.KittenApp.generateRealtimeAudio();

  assert(fetches.includes("/api/webrtc/offer"));
  assert(fetches.includes("/api/generate"));
  assert(!fetches.includes("/api/generate/stream"));
  const fileRequest = requests.find((request) => request.url === "/api/generate");
  assert.equal(fileRequest.body.realtime, false);
  assert.equal("chunk_size" in fileRequest.body, false);
});

test("generateRealtimeAudio honors the full file transport selection", async () => {
  const {sandbox, fetches, requests} = await loadAppSandbox({
    values: {"#transport-mode": "file"},
  });

  await sandbox.window.KittenApp.generateRealtimeAudio();

  assert(fetches.includes("/api/generate"));
  assert(!fetches.includes("/api/webrtc/offer"));
  assert(!fetches.includes("/api/generate/pcm-stream"));
  assert(!fetches.includes("/api/generate/stream"));
  const fileRequest = requests.find((request) => request.url === "/api/generate");
  assert.equal(fileRequest.body.realtime, false);
  assert.equal("chunk_size" in fileRequest.body, false);
});

test("generateRealtimeAudio keeps explicit segment mode on the segmented endpoint", async () => {
  const {sandbox, fetches, requests} = await loadAppSandbox({
    values: {"#transport-mode": "segment", "#chunk-size": "90"},
  });

  await sandbox.window.KittenApp.generateRealtimeAudio();

  assert(fetches.includes("/api/generate/stream"));
  assert(!fetches.includes("/api/webrtc/offer"));
  assert(!fetches.includes("/api/generate/pcm-stream"));
  const streamRequest = requests.find((request) => request.url === "/api/generate/stream");
  assert.equal(streamRequest.body.realtime, true);
  assert.equal(streamRequest.body.chunk_size, 90);
});
