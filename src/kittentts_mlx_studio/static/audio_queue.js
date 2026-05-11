(function attachAudioQueue(root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.KittenAudioQueue = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function factory() {
  class GaplessAudioQueue {
    constructor({
      audioElement = null,
      audioContext = null,
      AudioContextClass = null,
      fetchAudio = null,
      onStatus = null,
      leadTime = 0.08,
    } = {}) {
      const ContextClass =
        AudioContextClass === null
          ? null
          : AudioContextClass ||
            (typeof window !== "undefined" &&
              (window.AudioContext || window.webkitAudioContext));

      this.audioElement = audioElement;
      this.context = audioContext || (ContextClass ? new ContextClass() : null);
      this.fetchAudio = fetchAudio || this.defaultFetchAudio;
      this.onStatus = onStatus || (() => {});
      this.leadTime = leadTime;
      this.nextStartTime = 0;
      this.lastPlayedUrl = "";
      this.fallbackQueue = [];
      this.fallbackPlaying = false;

      if (this.audioElement) {
        this.audioElement.onended = () => this.playFallbackNext();
      }
    }

    async defaultFetchAudio(url) {
      const response = await fetch(`${url}?t=${Date.now()}`);
      if (!response.ok) {
        throw new Error(`Failed to fetch audio segment: ${response.status}`);
      }
      return response.arrayBuffer();
    }

    async start() {
      if (this.context && this.context.state === "suspended") {
        await this.context.resume();
      }
    }

    reset() {
      this.nextStartTime = this.context ? this.context.currentTime + this.leadTime : 0;
      this.lastPlayedUrl = "";
      this.fallbackQueue = [];
      this.fallbackPlaying = false;
      if (this.audioElement) {
        this.audioElement.removeAttribute("src");
      }
    }

    async push(url) {
      this.lastPlayedUrl = url;
      if (!this.context) {
        this.pushFallback(url);
        return;
      }

      await this.start();
      const arrayBuffer = await this.fetchAudio(url);
      const audioBuffer = await this.context.decodeAudioData(arrayBuffer);
      const source = this.context.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(this.context.destination);

      const startAt = Math.max(
        this.context.currentTime + this.leadTime,
        this.nextStartTime || 0,
      );
      source.start(startAt);
      this.nextStartTime = startAt + audioBuffer.duration;
      this.onStatus(
        `Gapless playback queued · ${Math.max(this.nextStartTime - this.context.currentTime, 0).toFixed(1)}s buffered`,
      );
    }

    pushFallback(url) {
      this.fallbackQueue.push(url);
      if (!this.fallbackPlaying) {
        this.playFallbackNext();
      }
    }

    playFallbackNext() {
      if (!this.audioElement) {
        return;
      }
      if (!this.fallbackQueue.length) {
        this.fallbackPlaying = false;
        return;
      }
      this.fallbackPlaying = true;
      const next = this.fallbackQueue.shift();
      this.audioElement.src = `${next}?t=${Date.now()}`;
      this.audioElement.play().catch(() => {
        this.onStatus("Tap play to continue queued audio.");
      });
    }

    lastUrl() {
      return this.lastPlayedUrl;
    }

    mode() {
      return this.context ? "web-audio" : "audio-element";
    }
  }

  return {GaplessAudioQueue};
});
