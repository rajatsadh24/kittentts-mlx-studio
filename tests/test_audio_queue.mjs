import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

async function loadAudioQueueModule() {
  const source = await readFile(
    new URL("../src/kittentts_mlx_studio/static/audio_queue.js", import.meta.url),
    "utf8",
  );
  const sandbox = {
    module: {exports: {}},
    exports: {},
    console,
    setTimeout,
    clearTimeout,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox);
  return sandbox.module.exports;
}

class FakeSource {
  constructor(context) {
    this.context = context;
    this.buffer = null;
    this.startedAt = null;
    this.connected = false;
  }

  connect(destination) {
    this.connected = destination === this.context.destination;
  }

  start(when) {
    this.startedAt = when;
    this.context.started.push(this);
  }
}

class FakeAudioContext {
  constructor() {
    this.currentTime = 10;
    this.destination = {};
    this.state = "suspended";
    this.started = [];
    this.durations = [1.25, 0.75];
  }

  async resume() {
    this.state = "running";
  }

  async decodeAudioData() {
    return {duration: this.durations.shift()};
  }

  createBufferSource() {
    return new FakeSource(this);
  }
}

test("GaplessAudioQueue schedules decoded segments back to back", async () => {
  const {GaplessAudioQueue} = await loadAudioQueueModule();
  const context = new FakeAudioContext();
  const fetched = [];
  const statuses = [];
  const queue = new GaplessAudioQueue({
    audioContext: context,
    fetchAudio: async (url) => {
      fetched.push(url);
      return new ArrayBuffer(8);
    },
    onStatus: (message) => statuses.push(message),
    leadTime: 0.05,
  });

  await queue.start();
  await queue.push("/outputs/a.wav");
  await queue.push("/outputs/b.wav");

  assert.deepEqual(fetched, ["/outputs/a.wav", "/outputs/b.wav"]);
  assert.equal(context.state, "running");
  assert.equal(context.started.length, 2);
  assert.equal(context.started[0].startedAt, 10.05);
  assert.equal(context.started[1].startedAt, 11.3);
  assert.equal(queue.lastUrl(), "/outputs/b.wav");
  assert(statuses.some((message) => message.includes("Gapless playback")));
});

test("GaplessAudioQueue falls back to audio element when Web Audio is unavailable", async () => {
  const {GaplessAudioQueue} = await loadAudioQueueModule();
  const played = [];
  const audioElement = {
    src: "",
    onended: null,
    play: async () => {
      played.push(audioElement.src);
    },
  };
  const queue = new GaplessAudioQueue({audioElement, AudioContextClass: null});

  await queue.push("/outputs/fallback.wav");

  assert.equal(played.length, 1);
  assert(audioElement.src.startsWith("/outputs/fallback.wav?t="));
  assert.equal(queue.lastUrl(), "/outputs/fallback.wav");
});
