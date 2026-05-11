import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

async function loadPcmPlayerModule(overrides = {}) {
  const source = await readFile(
    new URL("../src/kittentts_mlx_studio/static/pcm_player.js", import.meta.url),
    "utf8",
  );
  const sandbox = {
    module: {exports: {}},
    exports: {},
    Buffer,
    DataView,
    Float32Array,
    Uint8Array,
    console,
    ...overrides,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox);
  return sandbox.module.exports;
}

function float32Base64(values) {
  const bytes = Buffer.alloc(values.length * 4);
  values.forEach((value, index) => {
    bytes.writeFloatLE(value, index * 4);
  });
  return bytes.toString("base64");
}

test("decodeBase64Float32 decodes little-endian float samples", async () => {
  const {decodeBase64Float32} = await loadPcmPlayerModule();

  const samples = decodeBase64Float32(float32Base64([0.25, -0.5, 1]));

  assert(samples instanceof Float32Array);
  assert.deepEqual(Array.from(samples), [0.25, -0.5, 1]);
});

test("resampleLinear keeps equal-rate audio unchanged", async () => {
  const {resampleLinear} = await loadPcmPlayerModule();
  const input = Float32Array.from([0, 0.25, 0.5]);

  const output = resampleLinear(input, 24000, 24000);

  assert.equal(output, input);
});

test("resampleLinear stretches samples for a higher output rate", async () => {
  const {resampleLinear} = await loadPcmPlayerModule();
  const input = Float32Array.from([0, 1, 0]);

  const output = resampleLinear(input, 24000, 48000);

  assert.equal(output.length, 6);
  assert.equal(output[0], 0);
  assert(output[1] > 0 && output[1] < 1);
  assert.equal(output[2], 1);
  assert.equal(output.at(-1), 0);
});

class FakeSource {
  constructor(context) {
    this.context = context;
    this.buffer = null;
    this.startedAt = null;
  }

  connect(destination) {
    this.connected = destination === this.context.destination;
  }

  start(when) {
    this.startedAt = when;
    this.context.started.push(this);
  }
}

class FakeAudioBuffer {
  constructor(length, sampleRate) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.duration = length / sampleRate;
    this.channel = new Float32Array(length);
  }

  getChannelData() {
    return this.channel;
  }
}

class FakeScheduledAudioContext {
  constructor() {
    this.currentTime = 4;
    this.sampleRate = 24000;
    this.destination = {};
    this.state = "suspended";
    this.started = [];
  }

  async resume() {
    this.state = "running";
  }

  createBuffer(_channels, length, sampleRate) {
    return new FakeAudioBuffer(length, sampleRate);
  }

  createBufferSource() {
    return new FakeSource(this);
  }
}

class FakeAdvertisedWorkletAudioContext extends FakeScheduledAudioContext {}

test("hasRealtimePcmSupport accepts Web Audio when AudioWorklet is unavailable", async () => {
  const {createRealtimePcmPlayer, hasRealtimePcmSupport} = await loadPcmPlayerModule({
    window: {AudioContext: FakeScheduledAudioContext},
  });

  assert.equal(hasRealtimePcmSupport(), true);
  assert.equal(createRealtimePcmPlayer().mode(), "scheduled-web-audio");
});

test("ScheduledPcmPlayer schedules PCM chunks on one audio clock", async () => {
  const {ScheduledPcmPlayer} = await loadPcmPlayerModule({
    window: {AudioContext: FakeScheduledAudioContext},
  });
  const statuses = [];
  const player = new ScheduledPcmPlayer({
    AudioContextClass: FakeScheduledAudioContext,
    leadTime: 0.05,
    onStatus: (message) => statuses.push(message),
  });

  await player.start();
  player.pushBase64({pcm: float32Base64([0, 0.5, 1]), sample_rate: 24000});
  player.pushBase64({pcm: float32Base64([1, 0.5, 0]), sample_rate: 24000});

  assert.equal(player.context.state, "running");
  assert.equal(player.context.started.length, 2);
  assert.equal(player.context.started[0].startedAt, 4.05);
  assert.equal(player.context.started[1].startedAt, 4.05 + 3 / 24000);
  assert.deepEqual(Array.from(player.context.started[0].buffer.getChannelData(0)), [0, 0.5, 1]);
  assert(statuses.some((message) => message.includes("PCM buffered")));
});

test("createRealtimePcmPlayer falls back when AudioWorklet is advertised but unusable", async () => {
  const {createRealtimePcmPlayer} = await loadPcmPlayerModule({
    window: {
      AudioContext: FakeAdvertisedWorkletAudioContext,
      AudioWorkletNode: class FakeAudioWorkletNode {},
    },
  });
  const player = createRealtimePcmPlayer({
    AudioContextClass: FakeAdvertisedWorkletAudioContext,
    leadTime: 0.05,
  });

  await player.start();
  player.pushBase64({pcm: float32Base64([0, 0.5, 1]), sample_rate: 24000});

  assert.equal(player.mode(), "scheduled-web-audio");
  assert.equal(player.context.started.length, 1);
});
