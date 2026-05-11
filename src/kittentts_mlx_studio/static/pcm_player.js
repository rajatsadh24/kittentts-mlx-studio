(function attachPcmPlayer(root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.KittenPcmPlayer = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function factory() {
  function base64ToBytes(base64) {
    if (typeof atob === "function") {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
      }
      return bytes;
    }
    if (typeof Buffer !== "undefined") {
      return new Uint8Array(Buffer.from(base64, "base64"));
    }
    throw new Error("Base64 decoding is not available in this browser");
  }

  function decodeBase64Float32(base64) {
    const bytes = base64ToBytes(base64);
    if (bytes.byteLength % 4 !== 0) {
      throw new Error("PCM payload length is not aligned to float32 samples");
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const samples = new Float32Array(bytes.byteLength / 4);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = view.getFloat32(index * 4, true);
    }
    return samples;
  }

  function resampleLinear(samples, sourceRate, targetRate) {
    if (!sourceRate || !targetRate || sourceRate === targetRate || samples.length === 0) {
      return samples;
    }
    const outputLength = Math.max(1, Math.round(samples.length * (targetRate / sourceRate)));
    const output = new Float32Array(outputLength);
    const scale = sourceRate / targetRate;
    for (let index = 0; index < outputLength; index += 1) {
      const sourceIndex = index * scale;
      const left = Math.floor(sourceIndex);
      const right = Math.min(left + 1, samples.length - 1);
      const blend = sourceIndex - left;
      output[index] = samples[left] * (1 - blend) + samples[right] * blend;
    }
    return output;
  }

  function getBrowserAudioContextClass() {
    return typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext);
  }

  class RealtimePcmPlayer {
    constructor({
      audioContext = null,
      AudioContextClass = null,
      workletUrl = "/pcm_worklet.js",
      onStatus = null,
    } = {}) {
      this.AudioContextClass = AudioContextClass === null ? null : AudioContextClass || getBrowserAudioContextClass();
      this.context = audioContext;
      this.workletUrl = workletUrl;
      this.onStatus = onStatus || (() => {});
      this.node = null;
      this.totalSamples = 0;
      this.bufferedSamples = 0;
    }

    static isSupported() {
      return Boolean(getBrowserAudioContextClass() && typeof window !== "undefined" && window.AudioWorkletNode);
    }

    async start() {
      if (!this.context) {
        if (!this.AudioContextClass) {
          throw new Error("AudioWorklet playback is not available in this browser");
        }
        this.context = new this.AudioContextClass({latencyHint: "interactive"});
      }
      if (!this.context.audioWorklet) {
        throw new Error("AudioWorklet playback is not available in this browser");
      }
      if (!this.node) {
        await this.context.audioWorklet.addModule(this.workletUrl);
        this.node = new AudioWorkletNode(this.context, "kitten-pcm-player", {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [1],
        });
        this.node.port.onmessage = (event) => {
          if (event.data?.type === "buffered") {
            this.bufferedSamples = event.data.samples;
          }
        };
        this.node.connect(this.context.destination);
      }
      if (this.context.state === "suspended") {
        await this.context.resume();
      }
      this.onStatus("Realtime PCM output is live.");
    }

    pushBase64(payload) {
      if (!this.node || !this.context) {
        throw new Error("Realtime PCM player has not started");
      }
      const sourceRate = payload.sample_rate || this.context.sampleRate;
      const decoded = decodeBase64Float32(payload.pcm || "");
      const samples = resampleLinear(decoded, sourceRate, this.context.sampleRate);
      this.totalSamples += samples.length;
      this.bufferedSamples += samples.length;
      this.node.port.postMessage({type: "push", samples}, [samples.buffer]);
      const bufferedSeconds = this.bufferedSamples / this.context.sampleRate;
      this.onStatus(`Realtime PCM buffered · ${bufferedSeconds.toFixed(2)}s`);
    }

    reset() {
      this.totalSamples = 0;
      this.bufferedSamples = 0;
      if (this.node) {
        this.node.port.postMessage({type: "reset"});
      }
    }

    close() {
      this.reset();
      if (this.node) {
        this.node.disconnect();
        this.node = null;
      }
    }

    mode() {
      return "audio-worklet";
    }
  }

  class ScheduledPcmPlayer {
    constructor({
      audioContext = null,
      AudioContextClass = null,
      onStatus = null,
      leadTime = 0.08,
    } = {}) {
      this.AudioContextClass = AudioContextClass === null ? null : AudioContextClass || getBrowserAudioContextClass();
      this.context = audioContext;
      this.onStatus = onStatus || (() => {});
      this.leadTime = leadTime;
      this.nextStartTime = 0;
      this.totalSamples = 0;
      this.bufferedSamples = 0;
    }

    static isSupported() {
      return Boolean(getBrowserAudioContextClass());
    }

    async start() {
      if (!this.context) {
        if (!this.AudioContextClass) {
          throw new Error("Web Audio playback is not available in this browser");
        }
        this.context = new this.AudioContextClass({latencyHint: "interactive"});
      }
      if (this.context.state === "suspended") {
        await this.context.resume();
      }
      this.onStatus("Realtime PCM output is live.");
    }

    pushBase64(payload) {
      if (!this.context) {
        throw new Error("Realtime PCM player has not started");
      }
      const sourceRate = payload.sample_rate || this.context.sampleRate;
      const decoded = decodeBase64Float32(payload.pcm || "");
      const samples = resampleLinear(decoded, sourceRate, this.context.sampleRate);
      const audioBuffer = this.context.createBuffer(1, samples.length, this.context.sampleRate);
      if (typeof audioBuffer.copyToChannel === "function") {
        audioBuffer.copyToChannel(samples, 0);
      } else {
        audioBuffer.getChannelData(0).set(samples);
      }

      const source = this.context.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(this.context.destination);
      const startAt = Math.max(
        this.context.currentTime + this.leadTime,
        this.nextStartTime || 0,
      );
      source.start(startAt);
      this.nextStartTime = startAt + audioBuffer.duration;
      this.totalSamples += samples.length;
      this.bufferedSamples = Math.max(
        0,
        Math.round((this.nextStartTime - this.context.currentTime) * this.context.sampleRate),
      );
      this.onStatus(
        `Realtime PCM buffered · ${Math.max(this.nextStartTime - this.context.currentTime, 0).toFixed(2)}s`,
      );
    }

    reset() {
      this.nextStartTime = 0;
      this.totalSamples = 0;
      this.bufferedSamples = 0;
    }

    close() {
      this.reset();
    }

    mode() {
      return "scheduled-web-audio";
    }
  }

  class AutoPcmPlayer {
    constructor(options = {}) {
      this.options = options;
      this.delegate = null;
    }

    get context() {
      return this.delegate?.context || null;
    }

    async start() {
      if (RealtimePcmPlayer.isSupported()) {
        const workletPlayer = new RealtimePcmPlayer(this.options);
        try {
          await workletPlayer.start();
          this.delegate = workletPlayer;
          return;
        } catch (error) {
          workletPlayer.close();
          if (!ScheduledPcmPlayer.isSupported()) {
            throw error;
          }
          this.options.onStatus?.("AudioWorklet unavailable. Using scheduled Web Audio.");
        }
      }

      const scheduledPlayer = new ScheduledPcmPlayer(this.options);
      await scheduledPlayer.start();
      this.delegate = scheduledPlayer;
    }

    pushBase64(payload) {
      if (!this.delegate) {
        throw new Error("Realtime PCM player has not started");
      }
      this.delegate.pushBase64(payload);
    }

    reset() {
      this.delegate?.reset();
    }

    close() {
      this.delegate?.close();
      this.delegate = null;
    }

    mode() {
      return this.delegate?.mode() || "auto";
    }
  }

  function hasRealtimePcmSupport() {
    return RealtimePcmPlayer.isSupported() || ScheduledPcmPlayer.isSupported();
  }

  function createRealtimePcmPlayer(options = {}) {
    if (RealtimePcmPlayer.isSupported()) {
      return new AutoPcmPlayer(options);
    }
    if (ScheduledPcmPlayer.isSupported()) {
      return new ScheduledPcmPlayer(options);
    }
    throw new Error("Realtime PCM playback is not available in this browser");
  }

  return {
    decodeBase64Float32,
    resampleLinear,
    RealtimePcmPlayer,
    ScheduledPcmPlayer,
    AutoPcmPlayer,
    createRealtimePcmPlayer,
    hasRealtimePcmSupport,
  };
});
