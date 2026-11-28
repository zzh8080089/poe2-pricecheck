// 雷达版：录音用的 AudioWorklet（见 src/web/assistant/voice.ts）。
// 每攒够 20 毫秒的声音就交给页面一次；页面自己算音量、判断说完没有。
class RadarRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(Math.round(sampleRate * 0.02));
    this.at = 0;
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.at++] = ch[i];
        if (this.at === this.buf.length) {
          this.port.postMessage(this.buf);
          this.buf = new Float32Array(this.buf.length);
          this.at = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor("radar-recorder", RadarRecorder);
