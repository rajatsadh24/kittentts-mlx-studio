class KittenPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.offset = 0;
    this.bufferedSamples = 0;
    this.ticks = 0;

    this.port.onmessage = (event) => {
      const message = event.data || {};
      if (message.type === "push" && message.samples) {
        this.queue.push(message.samples);
        this.bufferedSamples += message.samples.length;
      } else if (message.type === "reset") {
        this.queue = [];
        this.offset = 0;
        this.bufferedSamples = 0;
      }
    };
  }

  popSample() {
    while (this.queue.length) {
      const chunk = this.queue[0];
      if (this.offset < chunk.length) {
        const sample = chunk[this.offset];
        this.offset += 1;
        this.bufferedSamples = Math.max(0, this.bufferedSamples - 1);
        return sample;
      }
      this.queue.shift();
      this.offset = 0;
    }
    return 0;
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || !output.length) {
      return true;
    }

    const frames = output[0].length;
    for (let index = 0; index < frames; index += 1) {
      const sample = this.popSample();
      for (const channel of output) {
        channel[index] = sample;
      }
    }

    this.ticks += 1;
    if (this.ticks % 20 === 0) {
      this.port.postMessage({type: "buffered", samples: this.bufferedSamples});
    }
    return true;
  }
}

registerProcessor("kitten-pcm-player", KittenPcmProcessor);
