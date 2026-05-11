const state = {
  options: null,
  health: null,
  samples: [
    "Hello from KittenTTS running locally on MLX.",
    "A small voice model can still feel surprisingly expressive when the tooling gets out of the way.",
    "This is a local Apple Silicon speech demo using MLX and KittenTTS.",
  ],
  sampleIndex: 0,
  currentPlayer: null,
  currentPeerConnection: null,
};

const els = {
  form: document.querySelector("#generate-form"),
  text: document.querySelector("#text"),
  charCount: document.querySelector("#char-count"),
  model: document.querySelector("#model"),
  voice: document.querySelector("#voice"),
  speed: document.querySelector("#speed"),
  speedValue: document.querySelector("#speed-value"),
  realtime: document.querySelector("#realtime"),
  realtimeLabel: document.querySelector("#realtime-label"),
  transportMode: document.querySelector("#transport-mode"),
  chunkSizeField: document.querySelector("#chunk-size-field"),
  chunkSize: document.querySelector("#chunk-size"),
  chunkSizeValue: document.querySelector("#chunk-size-value"),
  format: document.querySelector("#audio-format"),
  status: document.querySelector("#status"),
  runtimeDetails: document.querySelector("#runtime-details"),
  modelList: document.querySelector("#model-list"),
  generateButton: document.querySelector("#generate-button"),
  clearButton: document.querySelector("#clear-button"),
  sampleButton: document.querySelector("#sample-button"),
  output: document.querySelector("#output"),
  streamState: document.querySelector("#stream-state"),
  audio: document.querySelector("#audio"),
  downloadLink: document.querySelector("#download-link"),
  transportBadge: document.querySelector("#transport-badge"),
  metrics: document.querySelector("#metrics"),
  segments: document.querySelector("#segments"),
};

const transportLabels = {
  auto: "Auto smooth",
  webrtc: "WebRTC",
  pcm: "PCM stream",
  file: "Full file",
  segment: "Segments",
};

function setStatus(text, className = "") {
  els.status.textContent = text;
  els.status.className = `status ${className}`.trim();
}

function updateTextCount() {
  els.charCount.textContent = `${els.text.value.length} / 1200`;
}

function selectedTransport() {
  return els.transportMode?.value || "auto";
}

function setTransportBadge(value) {
  if (!els.transportBadge) return;
  els.transportBadge.textContent = `Route: ${transportLabels[value] || value}`;
}

function updateTransportUi() {
  const transport = selectedTransport();
  const segmentMode = transport === "segment";
  els.chunkSize.disabled = !segmentMode;
  els.chunkSizeField.className = `field${segmentMode ? "" : " is-disabled"}`;
  if (els.realtimeLabel) {
    els.realtimeLabel.textContent = segmentMode ? "Segment playback" : "Smooth playback";
  }
  setTransportBadge(transport);
}

function renderOptions(options) {
  els.model.innerHTML = options.models
    .map((model) => `<option value="${model.id}">${model.label}</option>`)
    .join("");
  els.voice.innerHTML = options.voices
    .map((voice) => `<option value="${voice.id}">${voice.label}</option>`)
    .join("");
  els.model.value = options.default_model;
  els.voice.value = options.default_voice;
  els.modelList.innerHTML = options.models
    .map(
      (model) => `
        <div class="model-item">
          <strong>${model.label}</strong>
          <div class="model-meta">${model.size} · ${model.precision}</div>
        </div>
      `,
    )
    .join("");
}

function renderHealth(health) {
  const espeak = health.espeak || {};
  const ready = Boolean(health.mlx_audio_available && health.phonemizer_available && espeak.library);
  setStatus(ready ? "Ready" : "Setup needs attention", ready ? "ready" : "warn");
  els.runtimeDetails.innerHTML = [
    ["MLX Audio", health.mlx_audio_available ? "available" : "missing"],
    ["Phonemizer", health.phonemizer_available ? "available" : "missing"],
    ["espeak", espeak.library || "not found"],
    ["Machine", health.machine || "unknown"],
    ["Python", health.python || "unknown"],
    ["Browser", browserAudioSummary()],
    ["Output", health.output_dir || "outputs"],
  ]
    .map(
      ([key, value]) => `
        <div>
          <div class="runtime-key">${key}</div>
          <div class="runtime-value">${value}</div>
        </div>
      `,
    )
    .join("");
}

function renderMetrics(payload) {
  const metrics = [
    ["Voice", payload.voice],
    ["Model", payload.model],
    ["Sample rate", `${payload.sample_rate} Hz`],
    ["Samples", payload.samples.toLocaleString()],
    ["Duration", payload.duration || "n/a"],
    ["Elapsed", `${payload.elapsed_seconds}s`],
    ["Cache", payload.cached_model ? "warm" : "cold"],
  ];
  if (payload.timings) {
    metrics.push(["Model load", `${payload.timings.model_load ?? 0}s`]);
    metrics.push(["Generate", `${payload.timings.generate ?? 0}s`]);
  }
  els.metrics.innerHTML = metrics
    .map(([key, value]) => `<div><dt>${key}</dt><dd>${value}</dd></div>`)
    .join("");
}

async function warmSelectedModel() {
  setStatus("Warming model...", "warn");
  try {
    const response = await fetch("/api/warmup", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({
        model: els.model.value,
        voice: els.voice.value,
      }),
    });
    if (!response.ok) {
      throw new Error("Warmup failed");
    }
    const payload = await response.json();
    setStatus(payload.cached_model ? "Ready · model warm" : "Ready · model warmed", "ready");
  } catch (error) {
    setStatus("Ready · warmup skipped", "warn");
  }
}

async function loadInitialState() {
  const [optionsResponse, healthResponse] = await Promise.all([
    fetch("/api/options"),
    fetch("/api/health"),
  ]);
  state.options = await optionsResponse.json();
  state.health = await healthResponse.json();
  renderOptions(state.options);
  renderHealth(state.health);
  updateTextCount();
  updateTransportUi();
  warmSelectedModel();
}

function resetOutput() {
  if (state.currentPlayer) {
    state.currentPlayer.close();
    state.currentPlayer = null;
  }
  if (state.currentPeerConnection) {
    state.currentPeerConnection.close();
    state.currentPeerConnection = null;
  }
  els.output.hidden = false;
  els.audio.hidden = false;
  els.downloadLink.hidden = false;
  els.audio.srcObject = null;
  els.audio.removeAttribute("src");
  els.downloadLink.removeAttribute("href");
  els.downloadLink.removeAttribute("download");
  els.metrics.innerHTML = "";
  els.segments.innerHTML = "";
  els.streamState.textContent = "Waiting for audio...";
  setTransportBadge(selectedTransport());
}

function appendSegmentPill(index, payload, label = "Segment") {
  const pill = document.createElement("span");
  pill.className = "segment-pill";
  const detail =
    payload.duration ||
    (payload.samples ? `${payload.samples.toLocaleString()} samples` : "ready");
  pill.textContent = `${label} ${index + 1} · ${detail}`;
  els.segments.appendChild(pill);
}

function parseSseChunk(buffer, onEvent) {
  const parts = buffer.split("\n\n");
  const remainder = parts.pop() || "";
  for (const part of parts) {
    const line = part.split("\n").find((value) => value.startsWith("data: "));
    if (!line) continue;
    onEvent(JSON.parse(line.slice(6)));
  }
  return remainder;
}

function pcmRealtimeSupported() {
  return Boolean(
    window.KittenPcmPlayer && window.KittenPcmPlayer.hasRealtimePcmSupport(),
  );
}

function webrtcRealtimeSupported() {
  return Boolean(typeof window !== "undefined" && window.RTCPeerConnection && window.MediaStream);
}

function browserAudioSummary() {
  return [
    webrtcRealtimeSupported() ? "WebRTC" : "No WebRTC",
    pcmRealtimeSupported() ? "PCM" : "No PCM",
  ].join(" / ");
}

function isAudioPlaybackUnavailable(error) {
  const message = error?.message || "";
  return /AudioWorklet|Web Audio|Realtime PCM playback|AudioContext/.test(message);
}

function realtimeRequestPayload() {
  return {
    text: els.text.value,
    model: els.model.value,
    voice: els.voice.value,
    speed: Number(els.speed.value),
    audio_format: els.format.value,
    realtime: true,
    chunk_size: Number(els.chunkSize.value),
  };
}

function smoothPlaybackRequestPayload() {
  return {
    text: els.text.value,
    model: els.model.value,
    voice: els.voice.value,
    speed: Number(els.speed.value),
    audio_format: els.format.value,
    realtime: false,
  };
}

function completeFileRequestPayload() {
  return smoothPlaybackRequestPayload();
}

async function waitForIceGatheringComplete(peerConnection, timeoutMs = 2000) {
  if (peerConnection.iceGatheringState === "complete") {
    return;
  }
  await new Promise((resolve) => {
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      resolve();
    };
    const timeout = window.setTimeout(done, timeoutMs);
    peerConnection.addEventListener("icegatheringstatechange", () => {
      if (peerConnection.iceGatheringState === "complete") {
        window.clearTimeout(timeout);
        done();
      }
    });
  });
}

async function waitForWebRtcStart(startPromise) {
  const timeoutMs = window.KittenAppWebRtcStartTimeoutMs ?? 2500;
  await Promise.race([
    startPromise,
    new Promise((_, reject) => {
      window.setTimeout(() => reject(new Error("WebRTC playback did not start")), timeoutMs);
    }),
  ]);
}

async function generateWebRtcAudio() {
  resetOutput();
  setTransportBadge("webrtc");
  els.downloadLink.hidden = true;
  els.streamState.textContent = "Starting WebRTC audio session...";

  const peerConnection = new window.RTCPeerConnection({iceServers: []});
  state.currentPeerConnection = peerConnection;
  if (!peerConnection.createDataChannel) {
    throw new Error("WebRTC data channels are not available in this browser");
  }
  const controlChannel = peerConnection.createDataChannel("control");
  const remoteStream = new window.MediaStream();
  els.audio.srcObject = remoteStream;
  let hasRemoteTrack = false;
  let controlChannelOpen = false;
  let startSent = false;
  let playAttemptInFlight = false;
  let resolveStart;
  const startPromise = new Promise((resolve) => {
    resolveStart = resolve;
  });

  async function sendStartWhenReady() {
    if (startSent || playAttemptInFlight || !hasRemoteTrack || !controlChannelOpen) {
      return;
    }
    playAttemptInFlight = true;
    try {
      await els.audio.play();
    } catch (error) {
      els.streamState.textContent = "Press play to start WebRTC audio.";
      return;
    } finally {
      playAttemptInFlight = false;
    }
    if (!startSent && controlChannel.readyState === "open") {
      controlChannel.send(JSON.stringify({type: "start"}));
      startSent = true;
      resolveStart();
      els.streamState.textContent = "WebRTC playback started.";
    }
  }

  controlChannel.addEventListener("open", () => {
    controlChannelOpen = true;
    sendStartWhenReady();
  });
  els.audio.addEventListener("play", () => {
    sendStartWhenReady();
  });
  els.audio.addEventListener("playing", () => {
    sendStartWhenReady();
  });

  peerConnection.ontrack = (event) => {
    remoteStream.addTrack(event.track);
    hasRemoteTrack = true;
    sendStartWhenReady();
  };
  peerConnection.addTransceiver("audio", {direction: "recvonly"});

  const offer = await peerConnection.createOffer();
  await peerConnection.setLocalDescription(offer);
  await waitForIceGatheringComplete(peerConnection);

  const localDescription = peerConnection.localDescription || offer;
  const response = await fetch("/api/webrtc/offer", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({
      ...smoothPlaybackRequestPayload(),
      sdp: localDescription.sdp,
      type: localDescription.type,
    }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.detail || "WebRTC offer failed");
  }
  const answer = await response.json();
  await peerConnection.setRemoteDescription(answer);
  appendSegmentPill(0, {duration: "connected"}, "WebRTC");
  els.streamState.textContent = "WebRTC connected. Waiting for playback...";
  await waitForWebRtcStart(startPromise);
}

async function generatePcmRealtimeAudio() {
  resetOutput();
  setTransportBadge("pcm");
  els.audio.hidden = true;
  els.downloadLink.hidden = true;

  const player = window.KittenPcmPlayer.createRealtimePcmPlayer({
    onStatus: (message) => {
      els.streamState.textContent = message;
    },
  });
  state.currentPlayer = player;
  els.streamState.textContent = "Starting realtime PCM output...";
  await player.start();

  let buffer = "";
  let chunkCount = 0;
  let finalPayload = null;
  let modelReadyPayload = null;

  const response = await fetch("/api/generate/pcm-stream", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify(smoothPlaybackRequestPayload()),
  });

  if (!response.ok || !response.body) {
    throw new Error("Realtime PCM stream failed");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();

  function handleEvent(payload) {
    if (payload.type === "started") {
      els.streamState.textContent = "Opening realtime audio output...";
    } else if (payload.type === "model_ready") {
      modelReadyPayload = payload;
      els.streamState.textContent = payload.cached_model
        ? "Model is warm. Streaming PCM..."
        : "Model loaded. Streaming PCM...";
    } else if (payload.type === "pcm") {
      chunkCount += 1;
      player.pushBase64(payload);
      appendSegmentPill(payload.segment_idx, payload, "PCM chunk");
      els.streamState.textContent =
        player.mode() === "audio-worklet"
          ? `Streaming PCM chunk ${chunkCount} through AudioWorklet...`
          : `Scheduling PCM chunk ${chunkCount} on Web Audio...`;
    } else if (payload.type === "complete") {
      finalPayload = payload;
      els.streamState.textContent = `Complete · ${payload.segments} PCM chunk${payload.segments === 1 ? "" : "s"}`;
      renderMetrics({
        voice: els.voice.value,
        model: els.model.value,
        sample_rate: payload.sample_rate,
        samples: payload.samples,
        duration: "",
        elapsed_seconds: payload.elapsed_seconds,
        cached_model: Boolean(modelReadyPayload?.cached_model),
        timings: {},
      });
    } else if (payload.type === "error") {
      throw new Error(payload.detail || "Realtime PCM generation failed");
    }
  }

  while (true) {
    const {value, done} = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, {stream: true});
    buffer = parseSseChunk(buffer, handleEvent);
  }

  if (!finalPayload || chunkCount === 0) {
    throw new Error("Realtime PCM stream ended before audio arrived");
  }
}

async function generateSegmentRealtimeAudio() {
  resetOutput();
  setTransportBadge("segment");
  const queue = new window.KittenAudioQueue.GaplessAudioQueue({
    audioElement: els.audio,
    onStatus: (message) => {
      els.streamState.textContent = message;
    },
  });
  await queue.start();
  let buffer = "";
  let segmentCount = 0;
  let finalPayload = null;

  const response = await fetch("/api/generate/stream", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify(realtimeRequestPayload()),
  });

  if (!response.ok || !response.body) {
    throw new Error("Realtime stream failed");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();

  function handleEvent(payload) {
    if (payload.type === "started") {
      els.streamState.textContent = "Preparing voice...";
    } else if (payload.type === "model_ready") {
      els.streamState.textContent = payload.cached_model
        ? "Model is warm. Generating speech..."
        : "Model loaded. Generating speech...";
    } else if (payload.type === "segment") {
      segmentCount += 1;
      els.streamState.textContent =
        queue.mode() === "web-audio"
          ? `Scheduling segment ${segmentCount} without gaps...`
          : `Playing segment ${segmentCount} while the rest renders...`;
      appendSegmentPill(payload.segment_idx, payload);
      queue.push(payload.audio_url).catch((error) => {
        els.streamState.textContent = error.message;
      });
      els.downloadLink.href = payload.audio_url;
      els.downloadLink.download = payload.audio_url.split("/").pop();
    } else if (payload.type === "complete") {
      finalPayload = payload;
      els.streamState.textContent = `Complete · ${payload.segments} segment${payload.segments === 1 ? "" : "s"}`;
      renderMetrics({
        voice: els.voice.value,
        model: els.model.value,
        sample_rate: payload.sample_rate,
        samples: payload.samples,
        duration: "",
        elapsed_seconds: payload.elapsed_seconds,
        cached_model: true,
        timings: {},
      });
    } else if (payload.type === "error") {
      throw new Error(payload.detail || "Realtime generation failed");
    }
  }

  while (true) {
    const {value, done} = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, {stream: true});
    buffer = parseSseChunk(buffer, handleEvent);
  }

  if (!finalPayload) {
    throw new Error("Realtime stream ended before completion");
  }
}

async function generateCompleteFileAudio() {
  resetOutput();
  setTransportBadge("file");
  els.streamState.textContent = "Realtime playback unavailable. Rendering one smooth file...";
  setStatus("Rendering complete audio...", "warn");

  const response = await fetch("/api/generate", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify(completeFileRequestPayload()),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.detail || "Generation failed");
  }

  const payload = await response.json();
  const cacheBuster = `?t=${Date.now()}`;
  els.audio.src = `${payload.audio_url}${cacheBuster}`;
  els.downloadLink.href = payload.audio_url;
  els.downloadLink.download = payload.audio_url.split("/").pop();
  renderMetrics(payload);
  els.streamState.textContent = "Generated one complete file for smooth playback.";
}

async function generateAudio(event) {
  event.preventDefault();
  els.generateButton.disabled = true;
  els.generateButton.textContent = "Generating...";
  setStatus("Generating audio...", "warn");

  try {
    if (els.realtime.checked) {
      await generateRealtimeAudio();
      setStatus("Ready · realtime complete", "ready");
      return;
    }

    const response = await fetch("/api/generate", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({
        text: els.text.value,
        model: els.model.value,
        voice: els.voice.value,
        speed: Number(els.speed.value),
        audio_format: els.format.value,
        realtime: false,
      }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.detail || "Generation failed");
    }

    const payload = await response.json();
    const cacheBuster = `?t=${Date.now()}`;
    els.audio.src = `${payload.audio_url}${cacheBuster}`;
    els.downloadLink.href = payload.audio_url;
    els.downloadLink.download = payload.audio_url.split("/").pop();
    renderMetrics(payload);
    els.output.hidden = false;
    els.streamState.textContent = "Generated complete file.";
    setStatus("Ready", "ready");
  } catch (error) {
    setStatus(error.message, "warn");
  } finally {
    els.generateButton.disabled = false;
    els.generateButton.textContent = "Generate";
  }
}

async function generateRealtimeAudio() {
  const transport = selectedTransport();
  if (transport === "file") {
    await generateCompleteFileAudio();
    return;
  }
  if (transport === "segment") {
    await generateSegmentRealtimeAudio();
    return;
  }
  if (transport === "webrtc") {
    try {
      await generateWebRtcAudio();
      return;
    } catch (error) {
      setStatus("WebRTC unavailable. Rendering full file.", "warn");
      await generateCompleteFileAudio();
      return;
    }
  }
  if (transport === "pcm") {
    try {
      await generatePcmRealtimeAudio();
      return;
    } catch (error) {
      setStatus("PCM playback unavailable. Rendering full file.", "warn");
      await generateCompleteFileAudio();
      return;
    }
  }
  if (webrtcRealtimeSupported()) {
    try {
      await generateWebRtcAudio();
      return;
    } catch (error) {
      setStatus("WebRTC unavailable. Trying PCM playback.", "warn");
    }
  }
  if (pcmRealtimeSupported()) {
    try {
      await generatePcmRealtimeAudio();
      return;
    } catch (error) {
      if (!isAudioPlaybackUnavailable(error)) {
        throw error;
      }
      setStatus("Browser PCM playback unavailable. Rendering full file.", "warn");
    }
  }
  await generateCompleteFileAudio();
}

els.text.addEventListener("input", updateTextCount);
els.speed.addEventListener("input", () => {
  els.speedValue.textContent = `${Number(els.speed.value).toFixed(2)}x`;
});
els.chunkSize.addEventListener("input", () => {
  els.chunkSizeValue.textContent = els.chunkSize.value;
});
els.transportMode.addEventListener("change", updateTransportUi);
els.model.addEventListener("change", warmSelectedModel);
els.voice.addEventListener("change", warmSelectedModel);
els.clearButton.addEventListener("click", () => {
  els.text.value = "";
  updateTextCount();
});
els.sampleButton.addEventListener("click", () => {
  state.sampleIndex = (state.sampleIndex + 1) % state.samples.length;
  els.text.value = state.samples[state.sampleIndex];
  updateTextCount();
});
els.form.addEventListener("submit", generateAudio);

if (typeof window !== "undefined") {
  window.KittenApp = {
    generateRealtimeAudio,
    generateWebRtcAudio,
    generateCompleteFileAudio,
    isAudioPlaybackUnavailable,
    webrtcRealtimeSupported,
  };
}

if (!(typeof window !== "undefined" && window.KittenAppTestMode)) {
  loadInitialState().catch((error) => {
    setStatus(error.message, "warn");
  });
}
