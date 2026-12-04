class MicPcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.phase = 0;
    this.sum = 0;
    this.samples = 0;
    this.chunk = new Int16Array(1280);
    this.index = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const sample of channel) {
      this.sum += sample;
      this.samples++;
      this.phase++;
      if (this.phase < this.ratio) continue;
      this.phase -= this.ratio;
      const value = Math.max(-1, Math.min(1, this.sum / this.samples));
      this.sum = 0;
      this.samples = 0;
      this.chunk[this.index++] = Math.round(value < 0 ? value * 32768 : value * 32767);
      if (this.index === this.chunk.length) {
        this.port.postMessage(this.chunk.buffer, [this.chunk.buffer]);
        this.chunk = new Int16Array(1280);
        this.index = 0;
      }
    }
    return true;
  }
}

registerProcessor('jaxels-pcm', MicPcm);
